import * as T from 'three'

// Screen-space ambient occlusion for the retained scene target.
//
// Pipeline (all WebGL 2, no compute): the scene target carries a
// DepthTexture (attached by FsrPipeline only while SSAO is enabled, with
// Three's multisampled depth resolve turned on — see fsr.ts), this pass
// reconstructs view-space positions from that depth at half resolution,
// estimates occlusion with a 24-tap hemisphere kernel, bilateral-blurs
// the result at two scales, temporally accumulates it with depth-checked
// reprojection, and FsrPipeline's present multiplies the graded scene
// colour by the accumulated AO. AO is an occlusion multiplier applied
// after the single display-referred grade() in aerial() (docs/shaders.md
// grade-once contract): multiplying by a [0,1] visibility term is not a
// second grade, it darkens exactly where geometry blocks ambient light.
//
// Temporal stability (the first version shimmered badly in motion on a
// real A54 while barely darkening anything):
//  - Kernel rotation is anchored to a world-space cell hash, not a
//    screen-space noise tile. A screen-fixed rotation pattern crawls
//    across surfaces as the camera moves; a world-fixed one moves with
//    the surface it shades.
//  - Occlusion is soft (smoothstep on the depth difference) instead of
//    binary, so a sample crossing the occluder threshold fades in
//    rather than popping by 1/16 of full strength.
//  - Normals blend the closer depth-difference side continuously (the
//    hard closer-side choice flipped frame to frame at silhouettes)
//    and average two tap scales.
//  - The bilateral blur runs at two à-trous scales, wide enough to
//    actually dissolve the half-res kernel pattern at 180x315.
//  - A history buffer reprojects last frame's AO by world position and
//    blends it in (depth-checked, so teleports/moving occluders reject
//    instead of ghosting). Repeated presents of a retained frame
//    converge to the current AO, never past it.
// Strength: radius 2.6 m with a power curve on the result. The original
// 1.5 m origin-clustered kernel at 0.7 intensity was nearly invisible
// from a driving camera; contact occlusion has to read at 5-40 m.
//
// Normals come from depth finite differences. Sky/far pixels and
// anything beyond the distance fade return AO = 1 untouched, so the
// horizon, sea and sky dome never darken.
//
// Cost at the A54's 360x629: AO + blur + temporal at 180x315, 24 kernel
// taps + ~36 blur taps per AO texel. When disabled the pass allocates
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
  radius: 2.6,
}

const KERNEL_SIZE = 24
// AO is meaningless (and the kernel sub-pixel) past this range; fade to
// 1 between the two distances. Also excludes sky/far by construction.
const FADE_START = 60
const FADE_END = 130
// History depth is stored normalised by this in the G channel.
const HISTORY_DEPTH_SCALE = 160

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
// reads the nearest ~130 m, where 24-bit depth resolution is sub-mm.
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
uniform vec3 kernel[${KERNEL_SIZE}];
uniform highp vec2 depthTexel; // 1 / full-res depth size
uniform mat4 cameraWorld;
uniform float radius;
uniform float bias;
varying highp vec2 vUv;

// Continuous closer-side blend: a hard choice between the two
// depth-difference sides flips as the camera moves and the normal (and
// with it the whole kernel) pops. Weighting by relative depth jump
// keeps the silhouette protection without the discontinuity.
vec3 depthNormal(vec3 pos, vec2 stepUv) {
  vec3 px = viewPosAt(vUv + vec2(stepUv.x, 0.0)) - pos;
  vec3 nx = pos - viewPosAt(vUv - vec2(stepUv.x, 0.0));
  vec3 py = viewPosAt(vUv + vec2(0.0, stepUv.y)) - pos;
  vec3 ny = pos - viewPosAt(vUv - vec2(0.0, stepUv.y));
  vec3 dx = mix(px, nx, abs(px.z) / (abs(px.z) + abs(nx.z) + 1e-5));
  vec3 dy = mix(py, ny, abs(py.z) / (abs(py.z) + abs(ny.z) + 1e-5));
  vec3 n = cross(dx, dy);
  float len = length(n);
  return len > 1e-6 ? n / len : vec3(0.0, 0.0, 1.0);
}

// World-anchored rotation hash: the kernel orientation is a function of
// where the surface is, not where it lands on screen, so it does not
// crawl across facades/roads as the camera moves. 0.4 m cells are below
// the blur footprint at driving distances, so cell boundaries dissolve
// in the blur while the pattern itself stays glued to the world.
float worldHash(vec3 worldPos) {
  vec3 cell = floor(worldPos / 0.4);
  vec3 p = fract(cell * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

void main() {
  float depth = texture2D(tDepth, vUv).x;
  float dist = linearDepth(depth);
  // Sky (125 km dome), far terrain and anything past the fade: no AO.
  if (depth >= 0.99999 || dist >= ${FADE_END}.0) {
    gl_FragColor = vec4(1.0);
    return;
  }
  vec3 pos = viewPos(vUv, dist);

  // Normal from depth finite differences at two scales, averaged: the
  // wide tap is stable on flat facades/roads, the narrow tap keeps
  // reveals and prop edges. View space: camera looks down -Z, visible
  // normals have positive Z; flip to guarantee that.
  vec3 normal = normalize(
    depthNormal(pos, depthTexel * 2.0) +
    depthNormal(pos, depthTexel * 5.0));
  if (normal.z < 0.0) normal = -normal;

  // Tangent frame: arbitrary stable basis, kernel rotated around the
  // normal by the world-anchored angle.
  vec3 helper = abs(normal.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  vec3 tangent = normalize(cross(helper, normal));
  vec3 bitangent = cross(normal, tangent);
  vec3 worldPos = (cameraWorld * vec4(pos, 1.0)).xyz;
  float angle = worldHash(worldPos) * 6.2831853;
  float ca = cos(angle), sa = sin(angle);

  // Offset the origin along the normal and use a small depth bias:
  // together they stop flat facades/roads from occluding themselves
  // (acne) without detaching contact shadows from corners.
  vec3 origin = pos + normal * 0.06;
  float occlusion = 0.0;
  for (int i = 0; i < ${KERNEL_SIZE}; i++) {
    vec3 k = kernel[i];
    vec3 rotated = vec3(k.x * ca - k.y * sa, k.x * sa + k.y * ca, k.z);
    vec3 samplePos = origin + (tangent * rotated.x +
      bitangent * rotated.y + normal * rotated.z) * radius;
    float sampleDist = -samplePos.z;
    if (sampleDist <= 0.0) continue;
    vec2 sampleUv = (projScale * samplePos.xy / sampleDist) * 0.5 + 0.5;
    if (sampleUv.x < 0.0 || sampleUv.x > 1.0 ||
        sampleUv.y < 0.0 || sampleUv.y > 1.0) continue;
    float sceneDist = linearDepth(texture2D(tDepth, sampleUv).x);
    // Soft occlusion: fade in over 0.45 m of depth difference instead
    // of a binary step, so samples crossing the threshold in motion
    // do not pop.
    float occ = smoothstep(0.0, 0.45, sampleDist - bias - sceneDist);
    // Range check: an occluder far from the centre depth (a pole in
    // front of a facade, a wall across the street) must not count
    // just for being in front of the sample point along the view ray.
    float range = 1.0 - smoothstep(radius * 0.8, radius * 2.2,
      abs(dist - sceneDist));
    occlusion += occ * range;
  }
  float ao = 1.0 - occlusion / float(${KERNEL_SIZE});
  // Power curve: raw hemisphere visibility is too gentle to read as
  // contact shadow at driving distance; this is the authored strength.
  ao = pow(clamp(ao, 0.0, 1.0), 1.7);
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
  float sigma = 0.6 + centerDist * 0.03;
  float sum = 0.0;
  float weightSum = 0.0;
  // 9-tap separable bilateral blur, run at two a-trous scales (step 1
  // then step 2) by compute(): one narrow pass only hid the noise
  // pattern at desktop resolution; at 180x315 it shimmered. Depth
  // weights keep AO from bleeding across building silhouettes.
  for (int i = -4; i <= 4; i++) {
    vec2 uv = vUv + direction * float(i);
    float ao = texture2D(tAo, uv).x;
    float dist = linearDepth(texture2D(tDepth, uv).x);
    float dz = (dist - centerDist) / sigma;
    float w = exp(-float(i * i) / 18.0) / (1.0 + dz * dz);
    sum += ao * w;
    weightSum += w;
  }
  gl_FragColor = vec4(sum / max(weightSum, 1e-5));
}
`

// Temporal accumulation: reproject the world position into last frame
// and blend its AO in. Depth-checked rejection (stored history depth
// vs current) keeps teleports, disocclusions and moving occluders from
// ghosting; rejected texels take the current frame outright.
const temporalShader = /* glsl */ `
precision highp float;
uniform sampler2D tAo;
${depthChunk}
uniform sampler2D tHistory;
uniform mat4 cameraWorld;
uniform mat4 prevViewProj;
uniform float historyValid;
varying highp vec2 vUv;

void main() {
  float ao = texture2D(tAo, vUv).x;
  float dist = linearDepth(texture2D(tDepth, vUv).x);
  float result = ao;
  if (historyValid > 0.5 && dist < ${FADE_END}.0) {
    vec3 worldPos = (cameraWorld * vec4(viewPos(vUv, dist), 1.0)).xyz;
    vec4 prevClip = prevViewProj * vec4(worldPos, 1.0);
    if (prevClip.w > 0.0) {
      vec2 prevUv = (prevClip.xy / prevClip.w) * 0.5 + 0.5;
      if (prevUv.x >= 0.0 && prevUv.x <= 1.0 &&
          prevUv.y >= 0.0 && prevUv.y <= 1.0) {
        vec2 history = texture2D(tHistory, prevUv).xy;
        float prevDist = history.y * ${HISTORY_DEPTH_SCALE}.0;
        if (abs(prevDist - dist) <= max(1.5, dist * 0.08))
          result = mix(history.x, ao, 0.35);
      }
    }
  }
  gl_FragColor = vec4(result, min(dist, ${HISTORY_DEPTH_SCALE}.0) /
    ${HISTORY_DEPTH_SCALE}.0, 0.0, 1.0);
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

function historyTarget(width: number, height: number) {
  // RGBA8: R = accumulated AO, G = normalised linear depth for the
  // reprojection rejection test. Half-res, so still small.
  const rt = new T.WebGLRenderTarget(width, height, {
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
// invariant). Golden-angle spiral directions with decorrelated lengths:
// even coverage without the clumping (and origin-clustered weakness) of
// the original random kernel.
function makeKernel(): T.Vector3[] {
  const kernel: T.Vector3[] = []
  for (let i = 0; i < KERNEL_SIZE; i++) {
    const frac = (i + 0.5) / KERNEL_SIZE
    const z = 1 - frac * 0.95
    const r = Math.sqrt(Math.max(0, 1 - z * z))
    const phi = i * 2.39996323
    const v = new T.Vector3(r * Math.cos(phi), r * Math.sin(phi), z)
    const lengthFrac = (i * 0.754877666) % 1
    v.multiplyScalar(0.3 + 0.7 * lengthFrac)
    kernel.push(v)
  }
  return kernel
}

export class SsaoPass {
  readonly config: SsaoConfig = { ...SSAO_DEFAULTS }
  private scene = new T.Scene()
  private camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private mesh: T.Mesh
  private ssaoMat: T.ShaderMaterial
  private blurMat: T.ShaderMaterial
  private temporalMat: T.ShaderMaterial
  private ao: T.WebGLRenderTarget | undefined
  private blur: T.WebGLRenderTarget | undefined
  private history: (T.WebGLRenderTarget | undefined)[] = [undefined, undefined]
  private historyIndex = 0
  private historyValid = false
  private prevViewProj = new T.Matrix4()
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
      kernel: { value: makeKernel() },
      projScale: { value: new T.Vector2(1, 1) },
      nearFar: { value: new T.Vector2(1, 145000) },
      depthTexel: { value: new T.Vector2(0.5, 0.5) },
      cameraWorld: { value: new T.Matrix4() },
      radius: { value: SSAO_DEFAULTS.radius },
      bias: { value: 0.05 },
    })
    this.blurMat = make(blurShader, {
      tAo: { value: null },
      tDepth: { value: null },
      projScale: { value: new T.Vector2(1, 1) },
      nearFar: { value: new T.Vector2(1, 145000) },
      direction: { value: new T.Vector2(0, 0) },
    })
    this.temporalMat = make(temporalShader, {
      tAo: { value: null },
      tDepth: { value: null },
      tHistory: { value: null },
      projScale: { value: new T.Vector2(1, 1) },
      nearFar: { value: new T.Vector2(1, 145000) },
      cameraWorld: { value: new T.Matrix4() },
      prevViewProj: { value: new T.Matrix4() },
      historyValid: { value: 0 },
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
    this.history[0]?.dispose()
    this.history[1]?.dispose()
    this.ao = this.blur = undefined
    this.history = [undefined, undefined]
    this.historyValid = false
    this.width = this.height = 0
  }

  // Context restore: drop GPU allocations; recreated lazily on the next
  // compute().
  invalidate() {
    this.free()
  }

  /**
   * Compute accumulated AO for a depth texture of the given full-res
   * size. cameraWorld/viewProj describe the frame that produced the
   * depth; they anchor the kernel rotation in the world and reproject
   * the temporal history. Returns the AO texture (half resolution,
   * .r = visibility), or undefined when inactive. No allocation in
   * steady state.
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
    cameraWorld: T.Matrix4,
    viewProj: T.Matrix4,
  ): T.Texture | undefined {
    if (!this.active || width < 4 || height < 4) return undefined
    const aoWidth = Math.max(2, Math.floor(width / 2))
    const aoHeight = Math.max(2, Math.floor(height / 2))
    if (!this.ao || !this.blur || !this.history[0] || !this.history[1]) {
      this.ao = aoTarget(aoWidth, aoHeight)
      this.blur = aoTarget(aoWidth, aoHeight)
      this.history = [historyTarget(aoWidth, aoHeight), historyTarget(aoWidth, aoHeight)]
      this.historyValid = false
      this.width = aoWidth
      this.height = aoHeight
    } else if (aoWidth !== this.width || aoHeight !== this.height) {
      this.ao.setSize(aoWidth, aoHeight)
      this.blur.setSize(aoWidth, aoHeight)
      this.history[0].setSize(aoWidth, aoHeight)
      this.history[1].setSize(aoWidth, aoHeight)
      this.historyValid = false
      this.width = aoWidth
      this.height = aoHeight
    }

    const su = this.ssaoMat.uniforms
    su.tDepth.value = depth
    ;(su.projScale.value as T.Vector2).set(projX, projY)
    ;(su.nearFar.value as T.Vector2).set(near, far)
    ;(su.depthTexel.value as T.Vector2).set(1 / width, 1 / height)
    ;(su.cameraWorld.value as T.Matrix4).copy(cameraWorld)
    su.radius.value = this.config.radius
    su.bias.value = 0.03 + this.config.radius * 0.008

    this.mesh.material = this.ssaoMat
    renderer.setRenderTarget(this.ao)
    renderer.render(this.scene, this.camera)

    const bu = this.blurMat.uniforms
    bu.tDepth.value = depth
    ;(bu.projScale.value as T.Vector2).set(projX, projY)
    ;(bu.nearFar.value as T.Vector2).set(near, far)
    this.mesh.material = this.blurMat
    // Two a-trous scales: H/V at step 1, then H/V at step 2. Final
    // blurred AO lands back in this.ao.
    for (const step of [1, 2]) {
      bu.tAo.value = this.ao.texture
      ;(bu.direction.value as T.Vector2).set(step / aoWidth, 0)
      renderer.setRenderTarget(this.blur)
      renderer.render(this.scene, this.camera)
      bu.tAo.value = this.blur.texture
      ;(bu.direction.value as T.Vector2).set(0, step / aoHeight)
      renderer.setRenderTarget(this.ao)
      renderer.render(this.scene, this.camera)
    }

    // Temporal accumulation into the other history buffer.
    const read = this.history[this.historyIndex]!
    const write = this.history[1 - this.historyIndex]!
    const tu = this.temporalMat.uniforms
    tu.tAo.value = this.ao.texture
    tu.tDepth.value = depth
    tu.tHistory.value = read.texture
    ;(tu.projScale.value as T.Vector2).set(projX, projY)
    ;(tu.nearFar.value as T.Vector2).set(near, far)
    ;(tu.cameraWorld.value as T.Matrix4).copy(cameraWorld)
    ;(tu.prevViewProj.value as T.Matrix4).copy(this.prevViewProj)
    tu.historyValid.value = this.historyValid ? 1 : 0
    this.mesh.material = this.temporalMat
    renderer.setRenderTarget(write)
    renderer.render(this.scene, this.camera)
    this.historyIndex = 1 - this.historyIndex
    this.prevViewProj.copy(viewProj)
    this.historyValid = true
    return write.texture
  }
}
