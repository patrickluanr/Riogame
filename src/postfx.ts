import * as T from 'three'

/** Optional display effects. The authored scene grade is always applied
 * upstream; this module never changes scene exposure or tone maps. */
export interface DisplayEffects {
  bloom: number
  vignette: number
}
export const NEUTRAL_EFFECTS: Readonly<DisplayEffects> = Object.freeze({ bloom: 0, vignette: 0 })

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
varying vec2 vUv;
${transfer}
vec3 bright(vec2 offset) {
  vec3 c = toLight(texture2D(image, vUv + offset * extent).rgb);
  float peak = max(c.r, max(c.g, c.b));
  return c * smoothstep(0.56, 0.95, peak);
}
void main() {
  vec3 light = (bright(vec2(-1.0, -1.0)) + bright(vec2(1.0, -1.0)) +
                bright(vec2(-1.0,  1.0)) + bright(vec2(1.0,  1.0))) * 0.25;
  gl_FragColor = vec4(light, 1.0);
}
`

// Separable nine-tap Gaussian using five bilinear samples per direction.
const gaussian = /* glsl */ `
uniform sampler2D image;
uniform vec2 delta;
varying vec2 vUv;
void main() {
  vec3 v = texture2D(image, vUv).rgb * 0.227027;
  v += (texture2D(image, vUv + delta * 1.384615).rgb +
        texture2D(image, vUv - delta * 1.384615).rgb) * 0.316216;
  v += (texture2D(image, vUv + delta * 3.230769).rgb +
        texture2D(image, vUv - delta * 3.230769).rgb) * 0.070270;
  gl_FragColor = vec4(v, 1.0);
}
`

const composite = /* glsl */ `
uniform sampler2D image;
uniform sampler2D glow;
uniform vec2 amount;
varying vec2 vUv;
${transfer}
void main() {
  vec3 c = texture2D(image, vUv).rgb;
  if (amount.x > 0.0) {
    vec3 base = toLight(c);
    // Bounded optical halo: lighter pixels have less headroom. No hard
    // saturation, second grade, or darken/re-expose of the source.
    c = toDisplay(base + (1.0 - base) * texture2D(glow, vUv).rgb * amount.x * 0.48);
  }
  // Ellipse in normalized viewport space: consistent at any orientation
  // and darkens only the edge, never the centre or DOM overlays.
  if (amount.y > 0.0) {
    vec2 p = abs(vUv * 2.0 - 1.0);
    c *= 1.0 - amount.y * 0.32 * smoothstep(0.62, 1.38, length(p));
  }
  gl_FragColor = vec4(c, 1.0);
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
 * and a composite replacing the normal present. Vignette alone needs no
 * targets or prepasses. Disabled never enters this path. */
export class DisplayPass {
  readonly settings: DisplayEffects = { ...NEUTRAL_EFFECTS }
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
  private extract = this.material(extract, { image: { value: null }, extent: { value: new T.Vector2() } })
  private blur = this.material(gaussian, { image: { value: null }, delta: { value: new T.Vector2() } })
  private finish = this.material(composite, {
    image: { value: null }, glow: { value: null }, amount: { value: new T.Vector2() },
  })

  constructor() {
    const triangle = new T.BufferGeometry()
    triangle.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
    triangle.setAttribute('uv', new T.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2))
    this.mesh = new T.Mesh(triangle, this.finish)
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)
  }

  get active() {
    return !this.faulted && (this.settings.bloom > 0 || this.settings.vignette > 0)
  }

  get intermediatePixels() {
    return this.targets ? 2 * this.targets[0].width * this.targets[0].height : 0
  }

  setEffects({ bloom, vignette }: Readonly<DisplayEffects>) {
    const sane = (n: number) => Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0
    const b = sane(bloom), v = sane(vignette)
    if (b === this.settings.bloom && v === this.settings.vignette) return
    this.settings.bloom = b
    this.settings.vignette = v
    // Do not retry a broken cached program on the next slider edit.
    // Context restoration clears the latch and WebGL program cache.
    if (b === 0) this.releaseBloom()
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
    const { bloom, vignette } = this.settings
    try {
      // Every draw overwrites its entire target; never sample the
      // currently bound target or rely on the previous frame's colour.
      r.autoClear = false
      let glow: T.Texture | null = null
      if (bloom > 0) {
        const [a, b] = this.targetsFor(width, height)
        this.extract.uniforms.image.value = source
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
      this.finish.uniforms.amount.value.set(glow ? bloom : 0, vignette)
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
