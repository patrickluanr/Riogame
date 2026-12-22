import * as T from 'three'

// Screen-space ambient occlusion for the retained scene target.
//
// Pipeline (all WebGL 2, no compute): the scene target carries a
// DepthTexture (attached by FsrPipeline only while SSAO is enabled, with
// Three's multisampled depth resolve turned on — see fsr.ts), this pass
// reconstructs view-space positions from that depth at half resolution,
// estimates occlusion with a 16-tap hemisphere kernel rotated by a 4x4
// noise texture, bilateral-blurs the result (depth-weighted, separable),
// and FsrPipeline's present multiplies the graded scene colour by the
// blurred AO. AO is an occlusion multiplier applied after the single
// display-referred grade() in aerial() (docs/shaders.md grade-once
// contract): multiplying by a [0,1] visibility term is not a second
// grade, it darkens exactly where geometry blocks ambient light.
//
// Normals come from depth finite differences (neighbour taps, choosing
// the closer side per axis so silhouettes do not smear a phantom normal
// across the background). Sky/far pixels and anything beyond the
// distance fade return AO = 1 untouched, so the horizon, sea and sky
// dome never darken. Radius is in metres: this is contact occlusion for
// street corners, facade reveals, under-canopy and prop bases, not a
// city-scale shadow — it fades out by ~110 m where a 1-2 m kernel would
// be sub-pixel anyway.
//
// Cost at the A54's 360x629: AO + two blur passes at 180x315, 16 kernel
// taps + ~13 blur taps per AO texel. When disabled the pass allocates
// nothing and present is the exact previous blit.

export interface SsaoConfig {
  enabled: boolean
  /** Occlusion strength multiplier, 0..2 (1 = authored). */
  intensity: number
  /** Hemisphere radius in metres. */
  radius: number
}

export const SSAO_DEFAULTS: Readonly<SsaoConfig> = {
  enabled: false,
  intensity: 1,
  radius: 1.5,
}

const KERNEL_SIZE = 16
// AO is meaningless (and the kernel sub-pixel) past this range; fade to
// 1 between the two distances. Also excludes sky/far by construction.
const FADE_START = 50
const FADE_END = 110

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

// Shared depth reconstruction. Depth is the standard perspective depth
// from a camera with near=1, far=145000 (world.ts): the huge far plane
// is fine here because reconstruction is exact in highp and AO only
// reads the nearest ~110 m, where 24-bit depth resolution is sub-mm.
const depthChunk = /* glsl */ `
uniform sampler2D tDepth;
uniform highp vec2 projScale; // projectionMatrix elements [0], [5]
uniform highp vec2 nearFar;   // camera near, far

float linearDepth(float d) {
  // Positive view distance. d=0 -> near, d=1 -> far.
  return (nearFar.x * nearFar.y) / (nearFar.y - d * (nearFar.y - nearFar.x));
}
vec3 viewPos(vec2 uv, float dist) {
  vec2 ndc = uv * 2.0 - 1.0;
  return vec3(ndc / projScale, -1.0) * dist;
}
vec3 viewPosAt(vec2 uv) {
  return viewPos(uv, linearDepth(texture2D(tDepth, uv).x));
}
`

const ssaoShader = /* glsl */ `
precision highp float;
${depthChunk}
uniform sampler2D tNoise;
uniform vec3 kernel[${KERNEL_SIZE}];
uniform highp vec2 depthTexel; // 1 / full-res depth size
uniform highp vec2 noiseScale; // ao size / noise size
uniform float radius;
uniform float bias;
varying highp vec2 vUv;

void main() {
  float depth = texture2D(tDepth, vUv).x;
  float dist = linearDepth(depth);
  // Sky (125 km dome), far terrain and anything past the fade: no AO.
  if (depth >= 0.99999 || dist >= ${FADE_END}.0) {
    gl_FragColor = vec4(1.0);
    return;
  }
  vec3 pos = viewPos(vUv, dist);

  // Normal from depth finite differences. One AO texel is two depth
  // texels; step that far and keep the closer side per axis so a
  // foreground edge does not tilt the background's normal (and vice
  // versa). View space: camera looks down -Z, visible normals have
  // positive Z; flip to guarantee that against degenerate taps.
  vec2 stepUv = depthTexel * 2.0;
  vec3 px = viewPosAt(vUv + vec2(stepUv.x, 0.0)) - pos;
  vec3 nx = pos - viewPosAt(vUv - vec2(stepUv.x, 0.0));
  vec3 py = viewPosAt(vUv + vec2(0.0, stepUv.y)) - pos;
  vec3 ny = pos - viewPosAt(vUv - vec2(0.0, stepUv.y));
  vec3 dx = abs(px.z) < abs(nx.z) ? px : nx;
  vec3 dy = abs(py.z) < abs(ny.z) ? py : ny;
  vec3 normal = normalize(cross(dx, dy));
  if (normal.z < 0.0) normal = -normal;

  // Tangent frame from the tiling noise rotation (Gram-Schmidt).
  vec3 random = texture2D(tNoise, vUv * noiseScale).xyz * 2.0 - 1.0;
  vec3 tangent = normalize(random - normal * dot(random, normal));
  vec3 bitangent = cross(normal, tangent);
  mat3 tbn = mat3(tangent, bitangent, normal);

  // Offset the origin along the normal and use a small depth bias:
  // together they stop flat facades/roads from occluding themselves
  // (acne) without detaching contact shadows from corners.
  vec3 origin = pos + normal * 0.05;
  float occlusion = 0.0;
  for (int i = 0; i < ${KERNEL_SIZE}; i++) {
    vec3 samplePos = origin + tbn * kernel[i] * radius;
    float sampleDist = -samplePos.z;
    if (sampleDist <= 0.0) continue;
    vec2 sampleUv = (projScale * samplePos.xy / sampleDist) * 0.5 + 0.5;
    if (sampleUv.x < 0.0 || sampleUv.x > 1.0 ||
        sampleUv.y < 0.0 || sampleUv.y > 1.0) continue;
    float sceneDist = linearDepth(texture2D(tDepth, sampleUv).x);
    // Range check: an occluder far behind the sample sphere (a wall
    // across the street) must not count just for being in front of the
    // sample point along the view ray.
    float range = smoothstep(0.0, 1.0, radius / max(abs(dist - sceneDist), 1e-4));
    occlusion += (sceneDist < sampleDist - bias ? 1.0 : 0.0) * range;
  }
  float ao = 1.0 - occlusion / float(${KERNEL_SIZE});
  float fade = 1.0 - smoothstep(${FADE_START}.0, ${FADE_END}.0, dist);
  gl_FragColor = vec4(mix(1.0, ao, fade));
}
`

const blurShader = /* glsl */ `
precision highp float;
uniform sampler2D tAo;
${depthChunk}
uniform highp vec2 direction; // texel step for this pass (x or y)
varying highp vec2 vUv;

void main() {
  float centerDepth = texture2D(tDepth, vUv).x;
  float centerDist = linearDepth(centerDepth);
  // Depth sigma grows with distance: depth reconstruction and the
  // half-res footprint both coarsen, and a fixed sigma would either
  // leak across near silhouettes or refuse to blur far noise.
  float sigma = 0.35 + centerDist * 0.02;
  float sum = 0.0;
  float weightSum = 0.0;
  // 9-tap separable bilateral blur. Two passes (H then V) replace the
  // classic 4x4 box that only hides the noise pattern; depth weights
  // keep AO from bleeding across building silhouettes.
  for (int i = -4; i <= 4; i++) {
    vec2 uv = vUv + direction * float(i);
    float ao = texture2D(tAo, uv).x;
    float dist = linearDepth(texture2D(tDepth, uv).x);
    float dz = (dist - centerDist) / sigma;
    float w = exp(-float(i * i) / 8.0) / (1.0 + dz * dz);
    sum += ao * w;
    weightSum += w;
  }
  gl_FragColor = vec4(sum / max(weightSum, 1e-5));
}
`

function aoTarget(width: number, height: number) {
  const rt = new T.WebGLRenderTarget(width, height, {
    // Single-channel AO. R8 is colour-renderable in WebGL 2 core and
    // quarters the blur bandwidth vs RGBA8 on tile GPUs.
    format: T.RedFormat,
    type: T.UnsignedByteType,
    depthBuffer: false,
    stencilBuffer: false,
  })
  rt.texture.minFilter = T.LinearFilter
  rt.texture.magFilter = T.LinearFilter
  rt.texture.wrapS = rt.texture.wrapT = T.ClampToEdgeWrapping
  rt.texture.generateMipmaps = false
  return rt
}

// Deterministic hemisphere kernel (no Math.random: content determinism
// invariant). Seeded LCG, samples clustered toward the origin so
// contact detail dominates over distant blockers.
function makeKernel(): T.Vector3[] {
  let state = 0x2f6e2b1
  const rand = () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 4294967296
  }
  const kernel: T.Vector3[] = []
  for (let i = 0; i < KERNEL_SIZE; i++) {
    const v = new T.Vector3(rand() * 2 - 1, rand() * 2 - 1, rand())
    v.normalize()
    const scale = i / KERNEL_SIZE
    v.multiplyScalar(0.1 + 0.9 * scale * scale)
    kernel.push(v)
  }
  return kernel
}

function makeNoise(): T.DataTexture {
  const size = 4
  const data = new Uint8Array(size * size * 4)
  let state = 0x9e3779b9
  const rand = () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 4294967296
  }
  for (let i = 0; i < size * size; i++) {
    const angle = rand() * Math.PI * 2
    data[i * 4] = Math.round((Math.cos(angle) * 0.5 + 0.5) * 255)
    data[i * 4 + 1] = Math.round((Math.sin(angle) * 0.5 + 0.5) * 255)
    data[i * 4 + 2] = 128
    data[i * 4 + 3] = 255
  }
  const tex = new T.DataTexture(data, size, size)
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.minFilter = tex.magFilter = T.NearestFilter
  tex.needsUpdate = true
  return tex
}

export class SsaoPass {
  readonly config: SsaoConfig = { ...SSAO_DEFAULTS }
  private scene = new T.Scene()
  private camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private mesh: T.Mesh
  private ssaoMat: T.ShaderMaterial
  private blurMat: T.ShaderMaterial
  private noise = makeNoise()
  private ao: T.WebGLRenderTarget | undefined
  private blur: T.WebGLRenderTarget | undefined
  private width = 0
  private height = 0

  constructor() {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute(
      'position',
      new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
    )
    geometry.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2))
    const make = (fragmentShader: string, uniforms: Record<string, T.IUniform>) =>
      new T.ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms,
        depthTest: false,
        depthWrite: false,
      })
    this.ssaoMat = make(ssaoShader, {
      tDepth: { value: null },
      tNoise: { value: this.noise },
      kernel: { value: makeKernel() },
      projScale: { value: new T.Vector2(1, 1) },
      nearFar: { value: new T.Vector2(1, 145000) },
      depthTexel: { value: new T.Vector2(0.5, 0.5) },
      noiseScale: { value: new T.Vector2(1, 1) },
      radius: { value: SSAO_DEFAULTS.radius },
      // ~3 cm plus normal offset above; scaled up slightly with radius
      // in compute() so large-radius settings do not acne.
      bias: { value: 0.03 },
    })
    this.blurMat = make(blurShader, {
      tAo: { value: null },
      tDepth: { value: null },
      projScale: { value: new T.Vector2(1, 1) },
      nearFar: { value: new T.Vector2(1, 145000) },
      direction: { value: new T.Vector2(0, 0) },
    })
    this.mesh = new T.Mesh(geometry, this.ssaoMat)
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)
  }

  get active() {
    return this.config.enabled && this.config.intensity > 0
  }

  setConfig(config: Partial<SsaoConfig>) {
    if (config.enabled !== undefined) this.config.enabled = config.enabled
    if (config.intensity !== undefined && Number.isFinite(config.intensity))
      this.config.intensity = Math.min(2, Math.max(0, config.intensity))
    if (config.radius !== undefined && Number.isFinite(config.radius))
      this.config.radius = Math.min(8, Math.max(0.1, config.radius))
    if (!this.active) this.free()
  }

  private free() {
    this.ao?.dispose()
    this.blur?.dispose()
    this.ao = this.blur = undefined
    this.width = this.height = 0
  }

  // Context restore: drop GPU allocations; recreated lazily on the next
  // compute(). The noise texture re-uploads from its CPU copy.
  invalidate() {
    this.free()
    this.noise.needsUpdate = true
  }

  /**
   * Compute blurred AO for a depth texture of the given full-res size.
   * Returns the AO texture (half resolution, .r = visibility), or
   * undefined when inactive. No allocation in steady state.
   */
  compute(
    renderer: T.WebGLRenderer,
    depth: T.Texture,
    width: number,
    height: number,
    near: number,
    far: number,
    projX: number,
    projY: number,
  ): T.Texture | undefined {
    if (!this.active || width < 4 || height < 4) return undefined
    const aoWidth = Math.max(2, Math.floor(width / 2))
    const aoHeight = Math.max(2, Math.floor(height / 2))
    if (!this.ao || !this.blur) {
      this.ao = aoTarget(aoWidth, aoHeight)
      this.blur = aoTarget(aoWidth, aoHeight)
      this.width = aoWidth
      this.height = aoHeight
    } else if (aoWidth !== this.width || aoHeight !== this.height) {
      this.ao.setSize(aoWidth, aoHeight)
      this.blur.setSize(aoWidth, aoHeight)
      this.width = aoWidth
      this.height = aoHeight
    }

    const su = this.ssaoMat.uniforms
    su.tDepth.value = depth
    ;(su.projScale.value as T.Vector2).set(projX, projY)
    ;(su.nearFar.value as T.Vector2).set(near, far)
    ;(su.depthTexel.value as T.Vector2).set(1 / width, 1 / height)
    ;(su.noiseScale.value as T.Vector2).set(aoWidth / 4, aoHeight / 4)
    su.radius.value = this.config.radius
    su.bias.value = 0.02 + this.config.radius * 0.01

    this.mesh.material = this.ssaoMat
    renderer.setRenderTarget(this.ao)
    renderer.render(this.scene, this.camera)

    const bu = this.blurMat.uniforms
    bu.tDepth.value = depth
    ;(bu.projScale.value as T.Vector2).set(projX, projY)
    ;(bu.nearFar.value as T.Vector2).set(near, far)
    this.mesh.material = this.blurMat
    // Horizontal: ao -> blur. Vertical: blur -> ao (final in ao).
    bu.tAo.value = this.ao.texture
    ;(bu.direction.value as T.Vector2).set(1 / aoWidth, 0)
    renderer.setRenderTarget(this.blur)
    renderer.render(this.scene, this.camera)
    bu.tAo.value = this.blur.texture
    ;(bu.direction.value as T.Vector2).set(0, 1 / aoHeight)
    renderer.setRenderTarget(this.ao)
    renderer.render(this.scene, this.camera)
    return this.ao.texture
  }
}
