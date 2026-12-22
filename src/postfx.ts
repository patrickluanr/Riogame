import * as T from 'three'

// Post-FX chain for the present path (src/fsr.ts).
//
// Colour contract (AGENTS.md, grade-once): the scene target is already
// graded display-referred by grade() inside aerial() (src/shaders.ts).
// This chain operates strictly AFTER that grade — bloom thresholding,
// vignette, grain, chromatic aberration, sharpening and a final
// exposure/saturation/contrast trim. It never tone-maps or re-grades:
// exposure here is a plain multiplier on graded values (default 1),
// not a second filmic curve. If a future HDR pipeline removes grade()
// from aerial(), this chain's threshold/exposure semantics must be
// revisited in the same change.
//
// Chain shape (industry-standard mip bloom, cf. COD / Unity URP):
//   prefilter (soft-knee bright pass) + 13-tap downsample into a mip
//   chain starting at half resolution (capped, see below), tent-filter
//   upsample with additive blending back up the chain, then ONE
//   composite pass: chromatic aberration + contrast-clamped unsharp +
//   bloom add + exposure/saturation/contrast + vignette + film grain.
// Bloom targets are half-float where the GPU renders to them (less
// banding in the wide, faint halo), RGBA8 otherwise — the image is
// LDR display-referred either way, so this is precision, not HDR.
//
// Cost shape: bloom base is half resolution and capped at 1280 px on
// the long edge, so a 4K window does not bloom at 1920x1080; on the
// A54 (360x629 at fixed 1x) the whole chain is ~180x315 and down —
// a handful of tiny passes plus one full-res composite. When disabled
// (or every effect is neutral) render() is never called by fsr.ts and
// present stays the exact plain blit; targets are freed on disable so
// the bypass costs no memory either. No per-frame allocation: config,
// uniforms, level records and the fullscreen triangle are all reused;
// targets reallocate only on output-size change or re-enable.

export interface PostFxConfig {
  enabled: boolean
  /** Bloom strength multiplier, 0..2 (0 = off). */
  bloom: number
  /** Vignette strength, 0..1 (0 = off). */
  vignette: number
  /** Film grain strength, 0..1 (0 = off). */
  grain: number
  /** Chromatic aberration strength, 0..1 (0 = off, edge-weighted). */
  ca: number
  /** Composite sharpening, 0..1 (0 = off). */
  sharpen: number
  /** Exposure multiplier on graded values, 0.25..4 (1 = neutral). */
  exposure: number
  /** Saturation, 0..2 (1 = neutral). */
  saturation: number
  /** Contrast around mid-grey, 0.5..1.5 (1 = neutral). */
  contrast: number
}

// "High" preset defaults: tasteful, on, and A54-safe (half-res bloom).
// Thresholding is tuned for a graded LDR image: only sun disc, sky
// highlights, lamps, speculars and lit signage clear the soft knee;
// ordinary sky/walls stay below it so the frame does not wash out.
export const POST_FX_DEFAULTS: Readonly<PostFxConfig> = {
  enabled: true,
  bloom: 0.45,
  vignette: 0.22,
  grain: 0.035,
  ca: 0.3,
  sharpen: 0.3,
  exposure: 1,
  saturation: 1.04,
  contrast: 1.03,
}

const RANGES: Record<keyof Omit<PostFxConfig, 'enabled'>, readonly [number, number]> = {
  bloom: [0, 2],
  vignette: [0, 1],
  grain: [0, 1],
  ca: [0, 1],
  sharpen: [0, 1],
  exposure: [0.25, 4],
  saturation: [0, 2],
  contrast: [0.5, 1.5],
}

function clampFinite(value: number | undefined, fallback: number, range: readonly [number, number]) {
  if (value === undefined || !Number.isFinite(value)) return fallback
  return Math.min(range[1], Math.max(range[0], value))
}

/** Merge a partial config over `base`, clamping every field to its
 * documented range; non-finite values keep the base value. Pure. */
export function normalizePostFxConfig(
  partial: Partial<PostFxConfig>,
  base: Readonly<PostFxConfig> = POST_FX_DEFAULTS,
): PostFxConfig {
  return {
    enabled: partial.enabled ?? base.enabled,
    bloom: clampFinite(partial.bloom, base.bloom, RANGES.bloom),
    vignette: clampFinite(partial.vignette, base.vignette, RANGES.vignette),
    grain: clampFinite(partial.grain, base.grain, RANGES.grain),
    ca: clampFinite(partial.ca, base.ca, RANGES.ca),
    sharpen: clampFinite(partial.sharpen, base.sharpen, RANGES.sharpen),
    exposure: clampFinite(partial.exposure, base.exposure, RANGES.exposure),
    saturation: clampFinite(partial.saturation, base.saturation, RANGES.saturation),
    contrast: clampFinite(partial.contrast, base.contrast, RANGES.contrast),
  }
}

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

// 13-tap downsample (COD mip bloom weights). On the first level the
// prefilter applies a soft-knee bright pass per tap: contribution
// ramps in over [threshold-knee, threshold+knee] so highlights bloom
// without a hard threshold edge popping as the camera moves.
const downsampleShader = /* glsl */ `
precision mediump float;
uniform sampler2D tSrc;
uniform highp vec2 texelSize; // 1 / source size
uniform vec3 thresholdParams; // x threshold, y knee, z prefilter on/off
varying highp vec2 vUv;

vec3 prefilter(vec3 c) {
  float brightness = max(c.r, max(c.g, c.b));
  float knee = thresholdParams.y;
  float soft = clamp(brightness - thresholdParams.x + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-5);
  float contribution = max(soft, brightness - thresholdParams.x) /
    max(brightness, 1e-5);
  return c * contribution;
}

vec3 tap(vec2 offset) {
  vec3 c = texture2D(tSrc, vUv + offset * texelSize).rgb;
  return thresholdParams.z > 0.5 ? prefilter(c) : c;
}

void main() {
  vec3 a = tap(vec2(-2.0,  2.0));
  vec3 b = tap(vec2( 0.0,  2.0));
  vec3 c = tap(vec2( 2.0,  2.0));
  vec3 d = tap(vec2(-2.0,  0.0));
  vec3 e = tap(vec2( 0.0,  0.0));
  vec3 f = tap(vec2( 2.0,  0.0));
  vec3 g = tap(vec2(-2.0, -2.0));
  vec3 h = tap(vec2( 0.0, -2.0));
  vec3 i = tap(vec2( 2.0, -2.0));
  vec3 j = tap(vec2(-1.0,  1.0));
  vec3 k = tap(vec2( 1.0,  1.0));
  vec3 l = tap(vec2(-1.0, -1.0));
  vec3 m = tap(vec2( 1.0, -1.0));
  vec3 result = e * 0.125
    + (a + c + g + i) * 0.03125
    + (b + d + f + h) * 0.0625
    + (j + k + l + m) * 0.125;
  gl_FragColor = vec4(result, 1.0);
}
`

// Tent upsample, rendered additively into the next-larger mip level so
// each level accumulates its own downsample plus everything below it.
const upsampleShader = /* glsl */ `
precision mediump float;
uniform sampler2D tSrc;
uniform highp vec2 texelSize; // 1 / source (smaller level) size
varying highp vec2 vUv;

void main() {
  vec2 o = texelSize;
  vec3 result =
      texture2D(tSrc, vUv + vec2(-o.x,  o.y)).rgb
    + texture2D(tSrc, vUv + vec2( 0.0,  o.y)).rgb * 2.0
    + texture2D(tSrc, vUv + vec2( o.x,  o.y)).rgb
    + texture2D(tSrc, vUv + vec2(-o.x,  0.0)).rgb * 2.0
    + texture2D(tSrc, vUv).rgb * 4.0
    + texture2D(tSrc, vUv + vec2( o.x,  0.0)).rgb * 2.0
    + texture2D(tSrc, vUv + vec2(-o.x, -o.y)).rgb
    + texture2D(tSrc, vUv + vec2( 0.0, -o.y)).rgb * 2.0
    + texture2D(tSrc, vUv + vec2( o.x, -o.y)).rgb;
  gl_FragColor = vec4(result / 16.0, 1.0);
}
`

const compositeShader = /* glsl */ `
precision mediump float;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform highp vec2 texelSize; // 1 / output size
uniform vec4 fxA; // bloom strength, vignette, grain, ca
uniform vec4 fxB; // sharpen, exposure, saturation, contrast
uniform vec2 grainSeed;
uniform float aspect;
varying highp vec2 vUv;

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// Cheap integer-style hash (no sin): stable per pixel, reseeded per
// frame by grainSeed so the grain animates instead of sticking to
// the glass.
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 centred = vUv - 0.5;
  float r2 = dot(centred, centred) * 4.0; // 0 centre, ~1 at corners

  // Chromatic aberration: radial, quadratic in radius so the centre
  // (HUD-adjacent gameplay area) stays clean and only edges fringe.
  // Max offset ~2.5 output px at ca = 1.
  vec2 caOffset = centred * (fxA.w * r2 * 5.0) * texelSize;
  vec3 colour;
  colour.r = texture2D(tScene, vUv + caOffset).r;
  colour.g = texture2D(tScene, vUv).g;
  colour.b = texture2D(tScene, vUv - caOffset).b;

  // Contrast-clamped unsharp: neighbours sampled on green-centred
  // cross (no CA on the taps, they only estimate local average).
  // Clamping to the cross min/max keeps halos off hard edges.
  if (fxB.x > 0.001) {
    vec3 n = texture2D(tScene, vUv + vec2(0.0,  texelSize.y)).rgb;
    vec3 s = texture2D(tScene, vUv + vec2(0.0, -texelSize.y)).rgb;
    vec3 w = texture2D(tScene, vUv + vec2(-texelSize.x, 0.0)).rgb;
    vec3 e = texture2D(tScene, vUv + vec2( texelSize.x, 0.0)).rgb;
    vec3 avg = (n + s + w + e) * 0.25;
    vec3 lo = min(colour, min(min(n, s), min(w, e)));
    vec3 hi = max(colour, max(max(n, s), max(w, e)));
    colour = clamp(colour + (colour - avg) * (fxB.x * 0.8), lo, hi);
  }

  // Bloom add (already thresholded/blurred; strength is the config).
  if (fxA.x > 0.001)
    colour += texture2D(tBloom, vUv).rgb * fxA.x;

  // Final trim on graded values: exposure, saturation, contrast.
  colour *= fxB.y;
  colour = mix(vec3(luma(colour)), colour, fxB.z);
  colour = (colour - 0.5) * fxB.w + 0.5;

  // Vignette: aspect-corrected radius, smooth shoulder.
  vec2 v = centred * vec2(aspect, 1.0);
  float dist = length(v) * 1.4142;
  colour *= 1.0 - fxA.y * smoothstep(0.55, 1.25, dist);

  // Film grain: luminance-weighted (strongest in shadows/mids,
  // near-invisible in blown highlights), monochrome.
  if (fxA.z > 0.001) {
    float g = hash(vUv / texelSize + grainSeed) - 0.5;
    float weight = 1.0 - clamp(luma(colour), 0.0, 1.0);
    colour += g * fxA.z * (0.35 + 0.65 * weight);
  }

  gl_FragColor = vec4(clamp(colour, 0.0, 1.0), 1.0);
}
`

const MAX_BLOOM_EDGE = 1280
const MAX_LEVELS = 5
const BLOOM_THRESHOLD = 0.75
const BLOOM_KNEE = 0.15

interface BloomLevel {
  target: T.WebGLRenderTarget
  width: number
  height: number
}

export class PostFxChain {
  readonly config: PostFxConfig = { ...POST_FX_DEFAULTS }
  private scene = new T.Scene()
  private camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private mesh: T.Mesh
  private downMat: T.ShaderMaterial
  private upMat: T.ShaderMaterial
  private compositeMat: T.ShaderMaterial
  private levels: BloomLevel[] = []
  private outputWidth = 0
  private outputHeight = 0
  private targetsDirty = true
  // null = not probed yet; probed once on first bloom render.
  private halfFloat: boolean | null = null

  constructor() {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute(
      'position',
      new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
    )
    geometry.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2))
    const make = (
      fragmentShader: string,
      uniforms: Record<string, T.IUniform>,
      blending?: T.Blending,
    ) =>
      new T.ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms,
        depthTest: false,
        depthWrite: false,
        blending,
        transparent: blending !== undefined,
      })
    this.downMat = make(downsampleShader, {
      tSrc: { value: null },
      texelSize: { value: new T.Vector2(0.5, 0.5) },
      thresholdParams: { value: new T.Vector3(BLOOM_THRESHOLD, BLOOM_KNEE, 1) },
    })
    this.upMat = make(
      upsampleShader,
      {
        tSrc: { value: null },
        texelSize: { value: new T.Vector2(0.5, 0.5) },
      },
      T.AdditiveBlending,
    )
    this.compositeMat = make(compositeShader, {
      tScene: { value: null },
      tBloom: { value: null },
      texelSize: { value: new T.Vector2(0.5, 0.5) },
      fxA: { value: new T.Vector4() },
      fxB: { value: new T.Vector4() },
      grainSeed: { value: new T.Vector2() },
      aspect: { value: 1 },
    })
    this.mesh = new T.Mesh(geometry, this.compositeMat)
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)
  }

  /** True when present must run the chain instead of the plain blit. */
  get active(): boolean {
    const c = this.config
    return (
      c.enabled &&
      (c.bloom > 0.001 ||
        c.vignette > 0.001 ||
        c.grain > 0.001 ||
        c.ca > 0.001 ||
        c.sharpen > 0.001 ||
        Math.abs(c.exposure - 1) > 0.001 ||
        Math.abs(c.saturation - 1) > 0.001 ||
        Math.abs(c.contrast - 1) > 0.001)
    )
  }

  setConfig(partial: Partial<PostFxConfig>) {
    Object.assign(this.config, normalizePostFxConfig(partial, this.config))
    // Bypass is zero-cost in memory too: dropping to inactive (or to
    // bloom-free) frees the mip chain immediately.
    if (!this.active || this.config.bloom <= 0.001) this.disposeLevels()
  }

  /** Record output size; allocation is lazy (next active render), so
   * resizing while disabled allocates nothing. */
  resize(outputWidth: number, outputHeight: number) {
    if (outputWidth === this.outputWidth && outputHeight === this.outputHeight) return
    this.outputWidth = outputWidth
    this.outputHeight = outputHeight
    this.targetsDirty = true
  }

  /** Context restore: drop GPU targets; recreated lazily if still
   * active. Materials/geometry are re-uploaded by three on next use. */
  invalidate() {
    this.disposeLevels()
    this.targetsDirty = true
    this.halfFloat = null
  }

  private disposeLevels() {
    for (const level of this.levels) level.target.dispose()
    this.levels.length = 0
    this.targetsDirty = true
  }

  private ensureLevels(renderer: T.WebGLRenderer) {
    if (!this.targetsDirty && this.levels.length > 0) return
    this.disposeLevels()
    if (this.halfFloat === null)
      this.halfFloat =
        renderer.extensions.has('EXT_color_buffer_float') ||
        renderer.extensions.has('EXT_color_buffer_half_float')
    const scale = Math.min(
      0.5,
      MAX_BLOOM_EDGE / Math.max(this.outputWidth, this.outputHeight, 1),
    )
    let width = Math.max(2, Math.round(this.outputWidth * scale))
    let height = Math.max(2, Math.round(this.outputHeight * scale))
    for (let i = 0; i < MAX_LEVELS; i++) {
      const target = new T.WebGLRenderTarget(width, height, {
        depthBuffer: false,
        stencilBuffer: false,
        type: this.halfFloat ? T.HalfFloatType : T.UnsignedByteType,
      })
      target.texture.minFilter = T.LinearFilter
      target.texture.magFilter = T.LinearFilter
      target.texture.wrapS = target.texture.wrapT = T.ClampToEdgeWrapping
      target.texture.generateMipmaps = false
      this.levels.push({ target, width, height })
      if (width <= 8 || height <= 8) break
      width = Math.max(2, Math.floor(width / 2))
      height = Math.max(2, Math.floor(height / 2))
    }
    this.targetsDirty = false
  }

  /**
   * Run the chain: `source` (graded scene, or FSR-upscaled image) in,
   * composite to the canvas (render target null) out. Caller must
   * have checked `active`. `timeSeconds` seeds the grain.
   */
  render(renderer: T.WebGLRenderer, source: T.Texture, timeSeconds: number) {
    const c = this.config
    const autoClear = renderer.autoClear
    try {
      let bloomTexture: T.Texture | null = null
      if (c.bloom > 0.001) {
        this.ensureLevels(renderer)
        // Downsample chain: level 0 prefilters from the source, each
        // deeper level reads the previous one.
        this.mesh.material = this.downMat
        const threshold = this.downMat.uniforms.thresholdParams.value as T.Vector3
        let srcTexture = source
        let srcWidth = this.outputWidth
        let srcHeight = this.outputHeight
        for (let i = 0; i < this.levels.length; i++) {
          const level = this.levels[i]
          this.downMat.uniforms.tSrc.value = srcTexture
          ;(this.downMat.uniforms.texelSize.value as T.Vector2).set(
            1 / srcWidth,
            1 / srcHeight,
          )
          threshold.z = i === 0 ? 1 : 0
          renderer.autoClear = true
          renderer.setRenderTarget(level.target)
          renderer.render(this.scene, this.camera)
          srcTexture = level.target.texture
          srcWidth = level.width
          srcHeight = level.height
        }
        // Tent upsample, additive into each larger level.
        this.mesh.material = this.upMat
        renderer.autoClear = false
        for (let i = this.levels.length - 2; i >= 0; i--) {
          const from = this.levels[i + 1]
          const into = this.levels[i]
          this.upMat.uniforms.tSrc.value = from.target.texture
          ;(this.upMat.uniforms.texelSize.value as T.Vector2).set(
            1 / from.width,
            1 / from.height,
          )
          renderer.setRenderTarget(into.target)
          renderer.render(this.scene, this.camera)
        }
        bloomTexture = this.levels[0].target.texture
      }

      const u = this.compositeMat.uniforms
      u.tScene.value = source
      u.tBloom.value = bloomTexture
      ;(u.texelSize.value as T.Vector2).set(
        1 / Math.max(1, this.outputWidth),
        1 / Math.max(1, this.outputHeight),
      )
      ;(u.fxA.value as T.Vector4).set(
        bloomTexture ? c.bloom : 0,
        c.vignette,
        c.grain,
        c.ca,
      )
      ;(u.fxB.value as T.Vector4).set(c.sharpen, c.exposure, c.saturation, c.contrast)
      // Reseed grain per frame; wrapped so float precision in the
      // hash never degrades over a long session.
      const seed = (timeSeconds * 60) % 997
      ;(u.grainSeed.value as T.Vector2).set(seed * 17.13, seed * 29.71)
      u.aspect.value = this.outputWidth / Math.max(1, this.outputHeight)
      this.mesh.material = this.compositeMat
      renderer.autoClear = true
      renderer.setRenderTarget(null)
      renderer.render(this.scene, this.camera)
    } finally {
      renderer.autoClear = autoClear
    }
  }
}
