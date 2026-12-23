import * as T from 'three'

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
// At (near) 1:1 the present can also apply SSAO — RCAS only ever runs on an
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

// Fuse contact shading with the existing presentation triangle. Reconstruct
// view positions from the same camera that drew the retained depth attachment.
const occlusionShader = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene;
uniform highp sampler2D zScene;
uniform vec4 lens;
uniform vec2 pixel;
vec3 positionAt(vec2 uv){
  float depth=texture2D(zScene,uv).r;
  float z=-lens.w/max(.0000001,1.-depth*2.-lens.z);
  return vec3((uv*2.-1.)*lens.xy,1.)*z;
}
void main(){
  vec3 color=texture2D(tScene,vUv).rgb;
  vec2 uv=(floor(vUv/pixel)+.5)*pixel;
  vec3 p=positionAt(uv);
  if(p.z>=65.){gl_FragColor=vec4(color,1.);return;}
  // Use the continuous side of each depth derivative at silhouettes.
  vec2 x=vec2(pixel.x,0.), y=vec2(0.,pixel.y);
  vec3 l=p-positionAt(uv-x), r=positionAt(uv+x)-p;
  vec3 b=p-positionAt(uv-y), t=positionAt(uv+y)-p;
  float band=.0008*p.z;
  vec3 dx=mix(l,r,smoothstep(-band,band,abs(l.z)-abs(r.z)));
  vec3 dy=mix(b,t,smoothstep(-band,band,abs(b.z)-abs(t.z)));
  vec3 normal=cross(dx,dy);
  normal*=inversesqrt(max(dot(normal,normal),1e-18));
  if(dot(normal,p)>0.)normal=-normal;
  float radius=min(2.15,.42+.14*p.z);
  float span=clamp(radius/(2.*lens.y*p.z*pixel.y),3.,52.);
  // Deterministic opposed pairs avoid noise crawling through moving views.
  // Rotate by the golden angle between pairs, never between frames.
  vec2 axis=vec2(.92387953,.38268343);
  float sum=0.;
  for(int i=0;i<AO_TAPS;i++){
    float f=(float(i/2)+.5)/float(AO_TAPS/2);
    vec2 offset=round(axis*(1.35+span*f*f));
    vec2 q=uv+((i%2)==0?offset:-offset)*pixel;
    if(i%2==1)axis=mat2(-.737369,.675490,-.675490,-.737369)*axis;
    if(any(lessThan(q,vec2(0.)))||any(greaterThan(q,vec2(1.))))continue;
    vec3 delta=positionAt(q)-p;
    float d2=max(dot(delta,delta),.000001);
    float facing=max(0.,(dot(normal,delta)-.004)*inversesqrt(d2)-.095);
    sum+=facing*max(0.,1.-d2/(radius*radius));
  }
  float ao=min(.37,sum*(1.36/float(AO_TAPS)))*(1.-smoothstep(26.,65.,p.z));
  // Keep luminous shop signs and the sun bright.
  color*=1.-ao*(1.-smoothstep(.66,.96,dot(color,vec3(.213,.715,.072))));
  gl_FragColor=vec4(color,1.);
}`

function target(width: number, height: number, samples: number, depth: boolean, ao = false) {
  const rt = new T.WebGLRenderTarget(width, height, {
    samples,
    depthBuffer: depth,
    // Keep multisample depth for water-only draws. Only SSAO needs a resolved copy.
    resolveDepthBuffer: ao,
    depthTexture: ao ? new T.DepthTexture(width, height, T.UnsignedIntType) : null,
    stencilBuffer: false,
  })
  rt.texture.minFilter = T.LinearFilter
  rt.texture.magFilter = T.LinearFilter
  rt.texture.wrapS = rt.texture.wrapT = T.ClampToEdgeWrapping
  rt.texture.generateMipmaps = false
  return rt
}

export class FsrPipeline {
  private ao: 'off' | 'medium' | 'high' = 'off'
  private aoMat: T.ShaderMaterial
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
  private renderWidth = 0
  private renderHeight = 0
  private outputWidth = 0
  private outputHeight = 0

  readonly enabled: boolean
  constructor(enabled: boolean, samples: number) {
    this.enabled = enabled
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
    this.aoMat = make(occlusionShader, {
      tScene: { value: null },
      zScene: { value: null },
      lens: { value: new T.Vector4() },
      pixel: { value: new T.Vector2() },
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

  setMsaa(samples: number, ao = this.ao) {
    if (samples === this.samples && ao === this.ao) return
    const rebuild = samples !== this.samples || (ao === 'off') !== (this.ao === 'off')
    this.ao = ao
    this.aoMat.defines = { AO_TAPS: ao === 'high' ? 16 : 8 }
    this.aoMat.needsUpdate = true
    if (!rebuild) return
    this.samples = samples
    const old = this.sceneTarget
    this.sceneTarget = target(old.width, old.height, samples, true, ao !== 'off')
    old.dispose()
  }

  // Context restore: drop GPU allocations; three re-creates on next use,
  // but explicit dispose avoids resurrecting stale MSAA buffers.
  invalidate() {
    this.sceneTarget.dispose()
    this.easuTarget?.dispose()
    this.easuTarget = undefined // re-created lazily if upscaling resumes
    this.sceneTarget = target(
      Math.max(2, this.renderWidth),
      Math.max(2, this.renderHeight),
      this.samples,
      true,
      this.ao !== 'off',
    )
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
  present(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera) {
    // Require a real upscale factor: render size rounds (round) and
    // canvas size floors (setDrawingBufferSize), so a 1px difference at
    // nominal 1:1 must not trigger full EASU+RCAS, and a 1px downscale
    // must not go through a kernel with no downsampling antialiasing.
    const upscaling =
      this.enabled &&
      (this.outputWidth > this.renderWidth * 1.02 ||
        this.outputHeight > this.renderHeight * 1.02)
    if (!upscaling && this.sceneTarget.depthTexture) {
      const u = this.aoMat.uniforms
      const m = camera.projectionMatrix.elements
      u.lens.value.set(1 / m[0], 1 / m[5], m[10], m[14])
      u.pixel.value.set(1 / this.sceneTarget.width, 1 / this.sceneTarget.height)
      u.tScene.value = this.sceneTarget.texture
      u.zScene.value = this.sceneTarget.depthTexture
      this.mesh.material = this.aoMat
      renderer.setRenderTarget(null)
      renderer.render(this.scene, this.camera)
      return
    }
    if (!upscaling) {
      // Disabled, 1:1, or downscaling: plain (bilinear) blit. RCAS is
      // part of the upscale pipeline, not a permanent sharpening pass
      // over an image that was never upscaled.
      if (this.blitMat.uniforms.tScene.value !== this.sceneTarget.texture)
        this.blitMat.uniforms.tScene.value = this.sceneTarget.texture
      if (this.mesh.material !== this.blitMat) this.mesh.material = this.blitMat
      renderer.setRenderTarget(null)
      renderer.render(this.scene, this.camera)
      return
    }
    this.renderEasu(renderer)
    this.renderRcas(renderer)
  }
}
