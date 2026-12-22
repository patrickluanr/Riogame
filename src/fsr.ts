import * as T from 'three'
import { SsaoPass, type SsaoConfig } from './ssao'

export type { SsaoConfig }

// FSR 1 spatial upscaling (AMD FidelityFX Super Resolution 1.0): the scene
// renders into an MSAA target at the dynamic render resolution, then two
// fullscreen passes present it to the canvas at presentation resolution.
//
//   EASU (Edge-Adaptive Spatial Upsampling): 12-tap anisotropic Lanczos2
//   kernel whose footprint stretches along the local edge direction, with
//   the result clamped to the centre quad's min/max to suppress ringing.
//   RCAS (Robust Contrast-Adaptive Sharpening): cross-tap sharpening whose
//   negative lobe (max -3/16, as in AMD's reference) is reduced where the
//   local contrast leaves no headroom, so edges do not overshoot.
//
// Written from the published algorithm description, not copied from AMD's
// ffx_fsr1.h source. Colours are display-referred throughout (see
// docs/shaders.md): targets are plain RGBA8 with no colour-space conversion.
// At (near) 1:1 the present is a plain blit — RCAS only ever runs on an
// EASU-upscaled image, never as a permanent sharpening filter.
//
// The retained scene target also replaces preserveDrawingBuffer: the
// stationary water-only redraw shades water into this target (colour and
// depth retained) and re-presents, instead of relying on the browser
// preserving the default framebuffer.

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

const easuShader = /* glsl */ `
// Colour/weight math is mediump (plenty for RGBA8 values and kernel
// weights, and much cheaper on tile GPUs); texel coordinates stay highp
// because mediump cannot represent texel indices past ~2048 exactly.
precision mediump float;
uniform sampler2D tScene;
uniform highp vec2 inputSize;   // render-target size in texels
uniform highp vec2 texelSize;   // 1 / inputSize
varying highp vec2 vUv;

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec3 tap(highp vec2 base, vec2 off) {
  return texture2D(tScene, (base + off + 0.5) * texelSize).rgb;
}

// Lanczos2 kernel as a polynomial in r^2 (least-squares fit on [0, 4],
// max error ~0.004, exact at r = 0). The exact form costs two sin() and
// two divisions per tap — 24 transcendentals per output pixel at
// presentation resolution, which on Mali-class SFUs can exceed the
// fragment work the upscale saved. AMD's reference likewise uses a
// polynomial approximation.
float lanczos2(float r2) {
  if (r2 >= 4.0) return 0.0;
  return 1.0 + r2 * (-2.0294855 + r2 * (1.4449565 +
    r2 * (-0.4961734 + r2 * (0.0849964 - r2 * 0.0058684))));
}

void main() {
  // Sample point in input texel-centre coordinates; centre quad is
  // f(0,0) g(1,0) j(0,1) k(1,1) relative to base.
  highp vec2 ip = vUv * inputSize - 0.5;
  highp vec2 base = floor(ip);
  vec2 frac = vec2(ip - base);

  // 12 taps: the centre quad plus the ring FSR gathers for gradient
  // analysis and kernel support.
  vec3 b = tap(base, vec2(0.0, -1.0));
  vec3 c = tap(base, vec2(1.0, -1.0));
  vec3 e = tap(base, vec2(-1.0, 0.0));
  vec3 f = tap(base, vec2(0.0, 0.0));
  vec3 g = tap(base, vec2(1.0, 0.0));
  vec3 h = tap(base, vec2(2.0, 0.0));
  vec3 i = tap(base, vec2(-1.0, 1.0));
  vec3 j = tap(base, vec2(0.0, 1.0));
  vec3 k = tap(base, vec2(1.0, 1.0));
  vec3 l = tap(base, vec2(2.0, 1.0));
  vec3 n = tap(base, vec2(0.0, 2.0));
  vec3 o = tap(base, vec2(1.0, 2.0));

  // Edge direction from the luma gradient over the quad, reinforced by
  // the wider ring so diagonal edges are stable.
  float lf = luma(f), lg = luma(g), lj = luma(j), lk = luma(k);
  vec2 grad = vec2((lg - lf) + (lk - lj), (lj - lf) + (lk - lg));
  grad += 0.5 * vec2((luma(h) - luma(e)) + (luma(l) - luma(i)),
                     (luma(n) - luma(b)) + (luma(o) - luma(c)));
  float gradLen = length(grad);
  vec2 perp = gradLen > 1e-5 ? grad / gradLen : vec2(1.0, 0.0); // across edge
  vec2 dir = vec2(-perp.y, perp.x);                              // along edge
  // Coherence: how strongly directional the neighbourhood is. Flat areas
  // get an isotropic kernel; strong edges stretch it along the edge.
  float len = clamp(gradLen * 2.0, 0.0, 1.0);

  vec3 acc = vec3(0.0);
  float wSum = 0.0;
  // Anisotropic distance: decay slower along the edge, faster across it.
  #define TAP(col, ox, oy) { \
    vec2 d = vec2(ox, oy) - frac; \
    float along = dot(d, dir); \
    float across = dot(d, perp); \
    float r2 = along * along / (1.0 + 3.0 * len) + across * across * (1.0 + len); \
    float w = lanczos2(r2); \
    acc += col * w; \
    wSum += w; \
  }
  TAP(b, 0.0, -1.0) TAP(c, 1.0, -1.0)
  TAP(e, -1.0, 0.0) TAP(f, 0.0, 0.0) TAP(g, 1.0, 0.0) TAP(h, 2.0, 0.0)
  TAP(i, -1.0, 1.0) TAP(j, 0.0, 1.0) TAP(k, 1.0, 1.0) TAP(l, 2.0, 1.0)
  TAP(n, 0.0, 2.0) TAP(o, 1.0, 2.0)
  #undef TAP

  vec3 result = acc / max(wSum, 1e-5);
  // Ringing suppression: clamp to the centre quad's range (FSR does the
  // same), so the negative Lanczos lobes cannot overshoot local extremes.
  vec3 mn = min(min(f, g), min(j, k));
  vec3 mx = max(max(f, g), max(j, k));
  gl_FragColor = vec4(clamp(result, mn, mx), 1.0);
}
`

const rcasShader = /* glsl */ `
precision mediump float;
uniform sampler2D tScene;
uniform highp vec2 texelSize;   // 1 / input size
uniform float sharpness;  // 0..1 scale on the maximum lobe
varying highp vec2 vUv;

void main() {
  vec3 b = texture2D(tScene, vUv + vec2(0.0, -texelSize.y)).rgb;
  vec3 d = texture2D(tScene, vUv + vec2(-texelSize.x, 0.0)).rgb;
  vec3 e = texture2D(tScene, vUv).rgb;
  vec3 f = texture2D(tScene, vUv + vec2(texelSize.x, 0.0)).rgb;
  vec3 h = texture2D(tScene, vUv + vec2(0.0, texelSize.y)).rgb;

  vec3 mn4 = min(min(b, d), min(f, h));
  vec3 mx4 = max(max(b, d), max(f, h));
  // Contrast-adaptive lobe, bounded per channel so the result can never
  // leave the range spanned by the centre pixel and its cross
  // neighbours. With lobe magnitude L the result is
  // (e - L * sum) / (1 - 4L); requiring lo <= result <= hi (where lo/hi
  // include the centre's own excursion) gives the two limits below.
  // The centre must be in the bound: neighbours alone would grant full
  // sharpening to an isolated pixel on a flat field (e = 0.6 over 0.4
  // neighbours would overshoot to ~0.95) — exactly the haloing RCAS
  // exists to prevent. Per-channel lobes keep one saturated channel
  // from disabling sharpening in the others.
  vec3 lo = min(e, mn4);
  vec3 hi = max(e, mx4);
  vec3 sum = b + d + f + h;
  vec3 denomHi = 4.0 * hi - sum;
  vec3 denomLo = sum - 4.0 * lo;
  // A zero denominator means the neighbours already sit on that bound;
  // the other limit (or flatness) governs, so treat it as unlimited.
  vec3 limitHi = mix(vec3(1.0), (hi - e) / max(denomHi, vec3(1e-5)),
                     step(vec3(1e-5), denomHi));
  vec3 limitLo = mix(vec3(1.0), (e - lo) / max(denomLo, vec3(1e-5)),
                     step(vec3(1e-5), denomLo));
  vec3 lobe = min(vec3(0.1875 * sharpness),
                  max(min(limitHi, limitLo), vec3(0.0)));
  vec3 result = (e - lobe * sum) / (1.0 - 4.0 * lobe);
  gl_FragColor = vec4(clamp(result, 0.0, 1.0), 1.0);
}
`

const blitShader = /* glsl */ `
precision mediump float;
uniform sampler2D tScene;
varying highp vec2 vUv;
void main() {
  gl_FragColor = vec4(texture2D(tScene, vUv).rgb, 1.0);
}
`

// Present with SSAO: scene colour (already graded once in aerial())
// multiplied by blurred AO visibility. AO after grade is an occlusion
// multiplier, not a second grade (see ssao.ts). Only used while SSAO is
// active; the plain blit above remains the exact disabled path.
const compositeShader = /* glsl */ `
precision mediump float;
uniform sampler2D tScene;
uniform sampler2D tAo;
uniform float aoIntensity;
varying highp vec2 vUv;
void main() {
  float ao = texture2D(tAo, vUv).x;
  float visibility = clamp(1.0 - (1.0 - ao) * aoIntensity, 0.25, 1.0);
  gl_FragColor = vec4(texture2D(tScene, vUv).rgb * visibility, 1.0);
}
`

function target(width: number, height: number, samples: number, depth: boolean, ssao = false) {
  const rt = new T.WebGLRenderTarget(width, height, {
    samples,
    depthBuffer: depth,
    stencilBuffer: false,
  })
  rt.texture.minFilter = T.LinearFilter
  rt.texture.magFilter = T.LinearFilter
  rt.texture.wrapS = rt.texture.wrapT = T.ClampToEdgeWrapping
  rt.texture.generateMipmaps = false
  if (ssao) {
    // DepthTexture on the resolve target + multisampled depth resolve:
    // Three blits DEPTH_BUFFER_BIT from the MSAA renderbuffer into this
    // texture in updateMultisampleRenderTarget (only when
    // resolveDepthBuffer is set; it defaults false). storeMultisampled-
    // DepthBuffer keeps the MSAA depth alive instead of invalidating it,
    // which the retained-target water-only redraw depth-tests against.
    // Attached only while SSAO is enabled so the disabled path pays no
    // depth-resolve bandwidth. Nearest filtering: linear filtering of
    // depth is not meaningful and depth textures are not filterable as
    // colour in WebGL 2.
    const depthTexture = new T.DepthTexture(width, height, T.UnsignedIntType)
    depthTexture.minFilter = T.NearestFilter
    depthTexture.magFilter = T.NearestFilter
    rt.depthTexture = depthTexture
    rt.resolveDepthBuffer = true
    rt.storeMultisampledDepthBuffer = true
  }
  return rt
}

export class FsrPipeline {
  private samples: number
  // Scene renders here (MSAA, depth retained for water-only frames).
  sceneTarget: T.WebGLRenderTarget
  // Allocated lazily on the first actual upscale; at 1:1 / ?fsr=0 it
  // would otherwise sit idle at output size (6-9 MB) forever.
  private easuTarget: T.WebGLRenderTarget | undefined
  private scene = new T.Scene()
  private camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private mesh: T.Mesh
  private easuMat: T.ShaderMaterial
  private rcasMat: T.ShaderMaterial
  private blitMat: T.ShaderMaterial
  private compositeMat: T.ShaderMaterial
  private ssao = new SsaoPass()
  // Camera projection for AO depth reconstruction, pushed by world via
  // setSsao() (FOV/aspect change with viewport and speed). Scalars only,
  // copied per call: no allocation, no retained matrix reference.
  private ssaoNear = 1
  private ssaoFar = 145000
  private ssaoProjX = 1
  private ssaoProjY = 1
  private ssaoCameraReady = false
  private ssaoCameraWorld = new T.Matrix4()
  private ssaoViewProj = new T.Matrix4()
  private ssaoTmp = new T.Matrix4()
  private renderWidth = 0
  private renderHeight = 0
  private outputWidth = 0
  private outputHeight = 0

  constructor(readonly enabled: boolean, samples: number) {
    this.samples = samples
    this.sceneTarget = target(2, 2, this.samples, true)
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
    this.easuMat = make(easuShader, {
      tScene: { value: null },
      inputSize: { value: new T.Vector2(2, 2) },
      texelSize: { value: new T.Vector2(0.5, 0.5) },
    })
    this.rcasMat = make(rcasShader, {
      tScene: { value: null },
      texelSize: { value: new T.Vector2(0.5, 0.5) },
      sharpness: { value: 0.85 },
    })
    this.blitMat = make(blitShader, { tScene: { value: null } })
    this.compositeMat = make(compositeShader, {
      tScene: { value: null },
      tAo: { value: null },
      aoIntensity: { value: 1 },
    })
    this.mesh = new T.Mesh(geometry, this.blitMat)
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)
  }

  resize(renderWidth: number, renderHeight: number, outputWidth: number, outputHeight: number) {
    if (renderWidth !== this.renderWidth || renderHeight !== this.renderHeight) {
      this.renderWidth = renderWidth
      this.renderHeight = renderHeight
      this.sceneTarget.setSize(renderWidth, renderHeight)
    }
    if (outputWidth !== this.outputWidth || outputHeight !== this.outputHeight) {
      this.outputWidth = outputWidth
      this.outputHeight = outputHeight
      // Exact 1:1 (the default) never reads the EASU target. Free it
      // rather than retaining an output-sized allocation after an
      // override/resize excursion; it is recreated only for a real
      // upscale. Same-size resizes above are no-ops, so the target
      // does not reallocate on repeated resize events.
      if (outputWidth === this.renderWidth && outputHeight === this.renderHeight) {
        this.easuTarget?.dispose()
        this.easuTarget = undefined
      } else {
        this.easuTarget?.setSize(outputWidth, outputHeight)
      }
    }
  }

  setMsaa(samples: number) {
    if (samples === this.samples) return
    this.samples = samples
    const old = this.sceneTarget
    this.sceneTarget = target(old.width, old.height, samples, true, this.ssao.active)
    old.dispose()
  }

  // Context restore: drop GPU allocations; three re-creates on next use,
  // but explicit dispose avoids resurrecting stale MSAA buffers.
  invalidate() {
    this.ssao.invalidate()
    this.sceneTarget.dispose()
    this.easuTarget?.dispose()
    this.easuTarget = undefined // re-created lazily if upscaling resumes
    this.sceneTarget = target(
      Math.max(2, this.renderWidth),
      Math.max(2, this.renderHeight),
      this.samples,
      true,
      this.ssao.active,
    )
  }

  get ssaoConfig(): Readonly<SsaoConfig> {
    return this.ssao.config
  }

  get ssaoActive() {
    return this.ssao.active && this.ssaoCameraReady
  }

  /**
   * SSAO toggle/config + camera projection. World calls this on graphics
   * changes and every rendered frame (cheap scalar writes); the scene
   * target is recreated only when the enabled state actually flips, to
   * attach/detach the DepthTexture and depth-resolve flags cleanly
   * instead of mutating a live FBO's attachments. Toggling therefore
   * needs a scene redraw (world marks dirty/redraw on graphics change).
   */
  setSsao(
    config: Partial<SsaoConfig> & {
      cameraNear?: number
      cameraFar?: number
      projectionMatrix?: T.Matrix4
      inverseProjectionMatrix?: T.Matrix4
      cameraWorldMatrix?: T.Matrix4
    },
  ) {
    if (config.cameraNear !== undefined && Number.isFinite(config.cameraNear))
      this.ssaoNear = config.cameraNear
    if (config.cameraFar !== undefined && Number.isFinite(config.cameraFar))
      this.ssaoFar = config.cameraFar
    if (config.projectionMatrix) {
      const e = config.projectionMatrix.elements
      if (Number.isFinite(e[0]) && Number.isFinite(e[5]) && e[0] !== 0 && e[5] !== 0) {
        this.ssaoProjX = e[0]
        this.ssaoProjY = e[5]
        this.ssaoCameraReady = true
      }
    }
    if (config.cameraWorldMatrix && config.projectionMatrix) {
      this.ssaoCameraWorld.copy(config.cameraWorldMatrix)
      this.ssaoViewProj.copy(config.projectionMatrix)
        .multiply(this.ssaoTmp.copy(config.cameraWorldMatrix).invert())
    }
    const wasActive = this.ssao.active
    this.ssao.setConfig(config)
    if (this.ssao.active !== wasActive) {
      const old = this.sceneTarget
      this.sceneTarget = target(old.width, old.height, this.samples, true, this.ssao.active)
      old.dispose()
    }
  }


  private renderEasu(renderer: T.WebGLRenderer) {
    if (!this.easuTarget)
      this.easuTarget = target(
        Math.max(2, this.outputWidth),
        Math.max(2, this.outputHeight),
        0,
        false,
      )
    this.easuMat.uniforms.tScene.value = this.sceneTarget.texture
    ;(this.easuMat.uniforms.inputSize.value as T.Vector2).set(
      this.renderWidth,
      this.renderHeight,
    )
    ;(this.easuMat.uniforms.texelSize.value as T.Vector2).set(
      1 / this.renderWidth,
      1 / this.renderHeight,
    )
    this.mesh.material = this.easuMat
    renderer.setRenderTarget(this.easuTarget)
    renderer.render(this.scene, this.camera)
  }

  private renderRcas(renderer: T.WebGLRenderer) {
    if (!this.easuTarget) return
    this.rcasMat.uniforms.tScene.value = this.easuTarget.texture
    ;(this.rcasMat.uniforms.texelSize.value as T.Vector2).set(
      1 / this.outputWidth,
      1 / this.outputHeight,
    )
    this.mesh.material = this.rcasMat
    renderer.setRenderTarget(null)
    renderer.render(this.scene, this.camera)
  }

  // Present the retained scene target to the canvas (render target null).
  // Optional camera argument refreshes the SSAO projection scalars;
  // world normally pushes them via setSsao() every frame instead.
  present(renderer: T.WebGLRenderer, camera?: T.PerspectiveCamera) {
    if (camera) {
      const e = camera.projectionMatrix.elements
      this.ssaoNear = camera.near
      this.ssaoFar = camera.far
      this.ssaoProjX = e[0]
      this.ssaoProjY = e[5]
      this.ssaoCameraReady = true
      camera.updateMatrixWorld()
      this.ssaoCameraWorld.copy(camera.matrixWorld)
      this.ssaoViewProj.copy(camera.projectionMatrix)
        .multiply(this.ssaoTmp.copy(camera.matrixWorld).invert())
    }
    // SSAO compute runs before present proper, reading the resolved
    // depth texture. Any missing piece (no camera pushed yet, depth
    // texture detached by an MSAA/context recreate race) falls back to
    // the plain present below — never a black screen.
    let ao: T.Texture | undefined
    if (this.ssaoActive && this.sceneTarget.depthTexture) {
      ao = this.ssao.compute(
        renderer,
        this.sceneTarget.depthTexture,
        this.renderWidth,
        this.renderHeight,
        this.ssaoNear,
        this.ssaoFar,
        this.ssaoProjX,
        this.ssaoProjY,
        this.ssaoCameraWorld,
        this.ssaoViewProj,
      )
    }
    // Require a real upscale factor: render size rounds (round) and
    // canvas size floors (setDrawingBufferSize), so a 1px difference at
    // nominal 1:1 must not trigger full EASU+RCAS, and a 1px downscale
    // must not go through a kernel with no downsampling antialiasing.
    const upscaling =
      this.enabled &&
      (this.outputWidth > this.renderWidth * 1.02 ||
        this.outputHeight > this.renderHeight * 1.02)
    if (!upscaling) {
      if (ao) {
        const u = this.compositeMat.uniforms
        u.tScene.value = this.sceneTarget.texture
        u.tAo.value = ao
        u.aoIntensity.value = this.ssao.config.intensity
        if (this.mesh.material !== this.compositeMat) this.mesh.material = this.compositeMat
      } else {
        // Disabled, 1:1, or downscaling: plain (bilinear) blit. RCAS is
        // part of the upscale pipeline, not a permanent sharpening pass
        // over an image that was never upscaled.
        if (this.blitMat.uniforms.tScene.value !== this.sceneTarget.texture)
          this.blitMat.uniforms.tScene.value = this.sceneTarget.texture
        if (this.mesh.material !== this.blitMat) this.mesh.material = this.blitMat
      }
      renderer.setRenderTarget(null)
      renderer.render(this.scene, this.camera)
      return
    }
    this.renderEasu(renderer)
    if (ao) {
      // Composite AO over the upscaled image instead of RCAS: AO is
      // half-res and bilinear, sharpening it would ring. The composite
      // shader samples scene (EASU output) and AO at the same vUv.
      const u = this.compositeMat.uniforms
      u.tScene.value = this.easuTarget?.texture ?? this.sceneTarget.texture
      u.tAo.value = ao
      u.aoIntensity.value = this.ssao.config.intensity
      if (this.mesh.material !== this.compositeMat) this.mesh.material = this.compositeMat
      renderer.setRenderTarget(null)
      renderer.render(this.scene, this.camera)
      return
    }
    this.renderRcas(renderer)
  }
}
