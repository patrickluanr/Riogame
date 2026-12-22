import * as T from 'three'

import { NEUTRAL_EFFECTS, hasDisplayEffects, mergeDisplay, sameDisplay, type DisplayEffects } from './settings'

const vertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

// The retained scene contains display code values. Use a ~2.2 transfer
// approximation only for optical mixing, then return to display values.
const transfer = /* glsl */ `
vec3 toLight(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }
vec3 toDisplay(vec3 c) { return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)); }
`

const extract = /* glsl */ `
uniform sampler2D image;
uniform vec2 extent;
uniform float threshold;
varying vec2 vUv;
${transfer}
vec3 bright(vec2 offset) {
  vec3 c = texture2D(image, vUv + offset * extent).rgb;
  // Threshold is shown in familiar display brightness units. Only
  // the selected highlights feed the light-space blur.
  float peak = max(c.r, max(c.g, c.b));
  return toLight(c) * smoothstep(threshold - 0.07, threshold + 0.12, peak);
}
void main() {
  vec3 light = (bright(vec2(-1.0, -1.0)) + bright(vec2(1.0, -1.0)) +
                bright(vec2(-1.0,  1.0)) + bright(vec2(1.0,  1.0))) * 0.25;
  gl_FragColor = vec4(light, 1.0);
}
`

// A contiguous 17-tap separable Gaussian. Each of four adjacent
// texel pairs per side shares one bilinear fetch; variable spread
// changes the weights and pair interpolation, not the texel spacing.
const gaussian = /* glsl */ `
uniform sampler2D image;
uniform vec2 delta;
uniform vec4 pairs;
uniform vec4 offsets;
uniform float centerWeight;
varying vec2 vUv;
vec3 pair(float offset, float weight) {
  vec2 o = delta * offset;
  return (texture2D(image, vUv + o).rgb + texture2D(image, vUv - o).rgb) * weight;
}
void main() {
  vec3 v = texture2D(image, vUv).rgb * centerWeight;
  v += pair(offsets.x, pairs.x) + pair(offsets.y, pairs.y) +
       pair(offsets.z, pairs.z) + pair(offsets.w, pairs.w);
  gl_FragColor = vec4(v, 1.0);
}
`

const composite = /* glsl */ `
uniform sampler2D image;
uniform sampler2D glow;
uniform vec2 sourceTexel;
uniform vec4 lens; // bloom, vignette, chromatic aberration, sharpness
uniform vec4 display; // brightness, contrast, saturation, grain
varying vec2 vUv;
${transfer}

float value(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

float grainAt(vec2 p) {
  // Stable for each screen pixel; not clock-driven, even at full strength.
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

void main() {
  vec3 original = texture2D(image, vUv).rgb;
  vec3 c = original;
  if (lens.w > 0.0) {
    vec3 n = texture2D(image, vUv + vec2(0.0, sourceTexel.y)).rgb;
    vec3 s = texture2D(image, vUv - vec2(0.0, sourceTexel.y)).rgb;
    vec3 e = texture2D(image, vUv + vec2(sourceTexel.x, 0.0)).rgb;
    vec3 w = texture2D(image, vUv - vec2(sourceTexel.x, 0.0)).rgb;
    vec3 lo = min(c, min(min(n, s), min(e, w)));
    vec3 hi = max(c, max(max(n, s), max(e, w)));
    c = clamp(c + (c - (n + s + e + w) * 0.25) * lens.w * 2.0, lo, hi);
  }
  vec2 offset = vUv * 2.0 - 1.0;
  if (lens.z > 0.0) {
    vec2 rays = offset * sourceTexel * (15.0 * lens.z) * min(1.0, dot(offset, offset) * 0.69);
    vec3 shifted = vec3(texture2D(image, vUv + rays).r, c.g, texture2D(image, vUv - rays).b);
    // Shift chroma without washing out the sharpening from the centre sample.
    c.rb += shifted.rb - original.rb;
    c = clamp(c, 0.0, 1.0);
  }
  if (lens.x > 0.0) {
    // Combine in light space without multiplying the halo by the base
    // pixel's headroom. A soft knee limits the addition well before the
    // final display clamp; brighter presets can still visibly bloom.
    vec3 halo = texture2D(glow, vUv).rgb * lens.x;
    c = toDisplay(toLight(c) + halo / (1.0 + halo * 0.6));
  }
  // Optional display adjustments, not scene exposure or a lighting/tone mapper.
  if (display.z != 1.0) c = mix(vec3(value(c)), c, display.z);
  if (display.y != 1.0) c = (c - 0.5) * display.y + 0.5;
  if (display.x != 0.0) c += display.x * (display.x > 0.0 ? 1.0 - c : c);
  c = clamp(c, 0.0, 1.0);
  if (lens.y > 0.0) c *= 1.0 - lens.y * 0.80 * smoothstep(0.42, 1.38, length(offset));
  if (display.w > 0.0) {
    float weight = 0.40 + 0.60 * (1.0 - abs(value(c) * 2.0 - 1.0));
    c += (grainAt(gl_FragCoord.xy) - 0.5) * (0.20 * display.w * weight);
  }
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`

type BloomTargets = [T.WebGLRenderTarget, T.WebGLRenderTarget]
const CAP = 480
const target = (width: number, height: number) =>
  new T.WebGLRenderTarget(width, height, {
    depthBuffer: false, stencilBuffer: false,
    type: T.UnsignedByteType, minFilter: T.LinearFilter, magFilter: T.LinearFilter,
  })

/** Two colour-only RGBA8 targets: one extraction, two tiny blur passes,
 * and a composite replacing the normal present. Other effects need no
 * targets or prepasses. Disabled or neutral never enters this path. */
export class DisplayPass {
  settings: Readonly<DisplayEffects> = NEUTRAL_EFFECTS
  private targets?: BloomTargets
  private faulted = false
  private shaderFailed = false
  private previousShaderError: T.WebGLRenderer['debug']['onShaderError'] = null
  private readonly onShaderError: NonNullable<T.WebGLRenderer['debug']['onShaderError']> =
    (gl, program, vertexShader, fragmentShader) => {
      this.shaderFailed = true
      if (this.previousShaderError) this.previousShaderError(gl, program, vertexShader, fragmentShader)
      else console.warn('Graphics effects shader failed; using the unprocessed scene.',
        gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertexShader), gl.getShaderInfoLog(fragmentShader))
    }
  private scene = new T.Scene()
  private camera = new T.Camera()
  private mesh: T.Mesh
  private material = (fragmentShader: string, uniforms: Record<string, T.IUniform>) =>
    new T.ShaderMaterial({
      vertexShader: vertex, fragmentShader, uniforms,
      depthTest: false, depthWrite: false, blending: T.NoBlending, toneMapped: false,
    })
  private extract = this.material(extract, {
    image: { value: null }, extent: { value: new T.Vector2() }, threshold: { value: .72 },
  })
  private blur = this.material(gaussian, {
    image: { value: null }, delta: { value: new T.Vector2() },
    pairs: { value: new T.Vector4() }, offsets: { value: new T.Vector4() },
    centerWeight: { value: 1 },
  })
  private finish = this.material(composite, {
    image: { value: null }, glow: { value: null }, sourceTexel: { value: new T.Vector2() },
    lens: { value: new T.Vector4() }, display: { value: new T.Vector4() },
  })

  constructor() {
    const triangle = new T.BufferGeometry()
    triangle.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
    triangle.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2))
    this.mesh = new T.Mesh(triangle, this.finish)
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)
    this.setBloomKernel(this.settings.bloomRadius)
  }

  get active() {
    return !this.faulted && hasDisplayEffects(this.settings)
  }

  get intermediatePixels() {
    return this.targets ? 2 * this.targets[0].width * this.targets[0].height : 0
  }

  private setBloomKernel(radius: number) {
    const sigma = 0.55 + 1.56 * radius
    const coefficient = -0.5 / (sigma * sigma)
    const blur = this.blur.uniforms
    let energy = 1
    for (let i = 0; i < 4; i++) {
      const x = 2 * i + 1
      const a = Math.exp(coefficient * x * x)
      const b = Math.exp(coefficient * (x + 1) * (x + 1))
      const weight = a + b
      blur.pairs.value.setComponent(i, weight)
      blur.offsets.value.setComponent(i, x + b / weight)
      energy += 2 * weight
    }
    blur.centerWeight.value = 1 / energy
    blur.pairs.value.multiplyScalar(1 / energy)
  }

  setEffects(effects: Readonly<DisplayEffects>) {
    const next = mergeDisplay(NEUTRAL_EFFECTS, effects)
    if (sameDisplay(next, this.settings)) return
    if (next.bloomRadius !== this.settings.bloomRadius) this.setBloomKernel(next.bloomRadius)
    this.settings = next
    if (!next.postEnabled || next.bloom === 0) this.releaseBloom()
    // Keep a failed program bypassed until the WebGL cache is restored.
  }

  invalidate() {
    this.releaseBloom()
    this.faulted = false
  }

  private releaseBloom() {
    if (this.targets) for (const t of this.targets) t.dispose()
    this.targets = undefined
    this.extract.uniforms.image.value = null
    this.blur.uniforms.image.value = null
    this.finish.uniforms.glow.value = null
  }

  private targetsFor(width: number, height: number): BloomTargets {
    const scale = Math.min(0.25, CAP / Math.max(width, height))
    const w = Math.max(1, Math.ceil(width * scale))
    const h = Math.max(1, Math.ceil(height * scale))
    if (!this.targets || this.targets[0].width !== w || this.targets[0].height !== h) {
      this.releaseBloom()
      this.targets = [target(w, h), target(w, h)]
    }
    return this.targets
  }

  private draw(r: T.WebGLRenderer, material: T.ShaderMaterial, dst: T.WebGLRenderTarget | null) {
    this.mesh.material = material
    r.setRenderTarget(dst)
    r.render(this.scene, this.camera)
  }

  /** False asks the caller to present the original image. */
  render(r: T.WebGLRenderer, source: T.Texture, width: number, height: number): boolean {
    if (!this.active) return false
    const previousClear = r.autoClear
    const debug = r.debug
    const previousCheck = debug.checkShaderErrors
    this.shaderFailed = false
    this.previousShaderError = debug.onShaderError
    debug.checkShaderErrors = true
    debug.onShaderError = this.onShaderError
    const fx = this.settings
    try {
      // Every draw overwrites its entire target; never sample the
      // currently bound target or rely on the previous frame's colour.
      r.autoClear = false
      let glow: T.Texture | null = null
      if (fx.bloom > 0) {
        const [a, b] = this.targetsFor(width, height)
        this.extract.uniforms.image.value = source
        this.extract.uniforms.threshold.value = fx.bloomThreshold
        this.extract.uniforms.extent.value.set(0.24 / a.width, 0.24 / a.height)
        this.draw(r, this.extract, a)
        this.blur.uniforms.image.value = a.texture
        this.blur.uniforms.delta.value.set(1 / a.width, 0)
        this.draw(r, this.blur, b)
        this.blur.uniforms.image.value = b.texture
        this.blur.uniforms.delta.value.set(0, 1 / b.height)
        this.draw(r, this.blur, a)
        glow = a.texture
      }
      this.finish.uniforms.image.value = source
      this.finish.uniforms.glow.value = glow
      this.finish.uniforms.sourceTexel.value.set(1 / Math.max(1, width), 1 / Math.max(1, height))
      const gain = glow ? fx.bloom * (1.20 + 1.60 * fx.bloom) : 0
      this.finish.uniforms.lens.value.set(gain, fx.vignette, fx.chromaticAberration, fx.sharpen)
      this.finish.uniforms.display.value.set(fx.brightness, fx.contrast, fx.saturation, fx.grain)
      this.draw(r, this.finish, null)
      // Three reports link failures through the debug callback rather
      // than throwing. In either mode, immediately use the plain path.
      if (this.shaderFailed) {
        this.faulted = true
        this.releaseBloom()
        return false
      }
      return true
    } catch {
      this.faulted = true
      this.releaseBloom()
      return false
    } finally {
      debug.onShaderError = this.previousShaderError
      debug.checkShaderErrors = previousCheck
      this.previousShaderError = null
      this.finish.uniforms.image.value = null
      this.extract.uniforms.image.value = null
      r.autoClear = previousClear
    }
  }
}
