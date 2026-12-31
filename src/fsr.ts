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

// Isolate bright highlights before the final shoulder. Soft extraction before
// spreading them so a broad midtone sky cannot wash out the street.
const scatterShader = /* glsl */ `
varying highp vec2 vUv;
uniform sampler2D source;
uniform vec2 stepUV;
#ifdef VOLUME
uniform highp sampler2D viewDepth;
uniform highp sampler2DShadow sunlight;
uniform highp mat4 viewToShadow;
uniform highp vec4 projection;
uniform highp vec4 sunView;
uniform int steps;
float scattering(){
  // Reconstruct the end of the ray in eye space. A single CPU-side matrix
  // product keeps the 40 km world origin out of the per-sample arithmetic.
  vec3 ray=vec3((vUv*2.-1.)*projection.xy,-1.);
  float z=-projection.w/max(.0000001,1.-2.*texture2D(viewDepth,vUv).r-projection.z);
  float distanceM=min(112.,z*length(ray));
  if(distanceM<1.)return 0.;
  ray=normalize(ray);
  float mu=max(0.,dot(ray,sunView.xyz));
  float phase=.12+.88*pow(mu,5.);
  vec3 origin=viewToShadow[3].xyz*.5+.5;
  vec3 delta=mat3(viewToShadow)*ray*(.5*distanceM/float(steps));
  // Stable stratified sampling avoids temporal trails on mobile.
  float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
  vec3 p=origin+delta*(.15+.7*jitter);
  float sum=0.;
  float atlas=textureSize(sunlight,0).x==4096?.75:1.;
  for(int i=0;i<12;i++){
    if(i>=steps)break;
    vec2 edge=abs(p.xy-.5);
    float valid=1.-smoothstep(.41,.495,max(edge.x,edge.y));
    float lit=texture(sunlight,vec3(p.x*atlas,p.yz));
    sum+=valid*lit;
    p+=delta;
  }
  float fog=1.-exp(-distanceM*sunView.w);
  float volume=phase*fog*sum/float(steps);
  // Radial sun shafts. Sample the sky mask toward the projected sun.
  // Gaps between silhouettes light the haze, solid rooflines cut it off.
  if(mu>.76&&sunView.z<-.15&&distanceM>3.){
    vec2 disc=.5-.5*sunView.xy/(sunView.z*projection.xy);
    vec2 towards=disc-vUv;
    float gate=1.-smoothstep(.48,.62,max(abs(disc.x-.5),abs(disc.y-.5)));
    float rays=0.;
    for(int j=0;j<9;j++){
      vec2 uv=vUv+towards*((float(j)+jitter)*.102);
      float sky=texture2D(viewDepth,clamp(uv,0.,1.)).r;
      rays+=smoothstep(.99982,.99997,sky)*(1.-float(j)*.087);
    }
    volume+=gate*smoothstep(.76,.985,mu)*rays*.116*sqrt(fog);
  }
  return volume;
}
#endif
vec3 tap(vec2 offset){
  vec3 c=texture2D(source,vUv+offset*stepUV).rgb;
#ifdef EXTRACT
  float l=dot(c,vec3(.213,.715,.072));
  float peak=max(c.r,max(c.g,c.b));
  float key=mix(l,peak,.32);
  c*=smoothstep(.76,1.02,key);
  c/=1.+.37*max(0.,peak-1.);
#endif
  return c;
}
void main(){
#ifdef EXTRACT
  vec3 sum=tap(vec2(-1,-1))+tap(vec2(1,-1))+tap(vec2(-1,1))+tap(vec2(1,1));
  float light=0.;
#ifdef VOLUME
  light=scattering();
#endif
  gl_FragColor=vec4(sum*.25,light);
#else
  vec3 sum=vec3(0.);
  for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++)
    sum+=tap(vec2(i,j))*float((2-abs(i))*(2-abs(j)));
  gl_FragColor=vec4(sum*.0625,1.);
#endif
}`

const lensFinish = /* glsl */ `
uniform sampler2D halo;
uniform float lensAmount;
// Albedos and light in Rio are gamma-2 authored. Fit a smooth toe and
// shoulder in squared energy, retaining hue with a common gain on RGB.
// A soft gamut knee handles saturated paints and emissive signage.
vec3 filmic(vec3 source){
  vec3 rgb=clamp(source,0.,8.);
  float lum=dot(rgb,vec3(.213,.715,.072));
  float key=mix(lum,max(rgb.r,max(rgb.g,rgb.b)),.32);
  float e=key*key;
  float toe=.27+.187*(1.-smoothstep(.02,.29,e));
  float gain=sqrt((3.*e+toe)/(e*(3.*e+.62)+.55));
  vec3 color=rgb*gain;
  float y=lum*gain;
  color=mix(vec3(y),color,1.026-.14*smoothstep(.64,.97,y));
  float peak=max(color.r,max(color.g,color.b));
  if(peak>.9){
    float knee=.9+.1*(peak-.9)/(peak-.8);
    color=mix(vec3(y),color,clamp((max(knee,y)-y)/max(.0001,peak-y),0.,1.));
  }
  return max(vec3(0.),color);
}
vec4 finishLens(vec3 c,highp vec2 uv){
  // Lens scatter has a bright core and a much broader low-energy skirt.
  vec3 scatter=textureLod(halo,uv,0.).rgb+.32*textureLod(halo,uv,1.6).rgb
                                      +.16*textureLod(halo,uv,3.1).rgb;
  vec3 lit=filmic(c);
  lit+=scatter*(1.-lit)*.101;
  // Sub-code-value triangular dither suppresses banding on evening skies.
  highp vec2 seed=fract(gl_FragCoord.xy*vec2(.75487766,.56984029));
  lit+=(seed.x+seed.y-1.)/255.;
  vec2 q=uv-.5;
  float r=dot(q,q);
  lit*=1.-.064*r*r;
  return vec4(mix(c,lit,lensAmount),1.);
}`

const rcasShader = /* glsl */ `
precision mediump float;
uniform sampler2D tScene;
${lensFinish}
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
  gl_FragColor = finishLens(clamp(result, 0.0, 1.0), vUv);
}
`

const blitShader = /* glsl */ `
precision mediump float;
uniform sampler2D tScene;
${lensFinish}
varying highp vec2 vUv;
void main() {
  gl_FragColor = finishLens(texture2D(tScene, vUv).rgb, vUv);
}
`

// Fuse contact shading with the existing presentation triangle. Reconstruct
// view positions from the same camera that drew the retained depth attachment.
const occlusionShader = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene;
${lensFinish}
uniform highp sampler2D zScene;
uniform sampler2D airLight;
uniform vec3 shaftColor;
vec4 finishAir(vec3 color,vec2 coord,float rangeM){
  // Limit the coarse field by the full-resolution surface distance. Dark
  // foreground railings must not inherit a distant shaft behind them.
  if(shaftColor.r>0.){
    float light=min(texture2D(airLight,coord).a,rangeM*.019);
    color+=shaftColor*light*(1.-color)*smoothstep(.7,4.,rangeM)*lensAmount;
  }
  return finishLens(color,coord);
}
uniform vec4 lens;
uniform vec2 pixel;
vec3 positionAt(vec2 uv){
  float depth=texture2D(zScene,uv).r;
  float z=-lens.w/max(.0000001,1.-depth*2.-lens.z);
  return vec3((uv*2.-1.)*lens.xy,1.)*z;
}
#if AO_TAPS >= 16
uniform float ssr;
vec2 projectRay(vec3 p){return .5+.5*p.xy/(p.z*lens.xy);}
// In view metres, with positive Z pointing into the picture. Only replace
// existing environment lighting when the depth buffer confirms a local hit.
vec3 reflectStreet(vec3 base,vec3 p,vec3 normal,float weight){
  vec3 ray=reflect(normalize(p),normal);
  vec3 origin=p+normal*max(.036,.0018*p.z);
  float advance=.085+.006*p.z;
  float previous=0.;
  for(int i=0;i<32;i++){
    float distanceM=previous+advance;
    vec3 probe=origin+ray*distanceM;
    if(probe.z<.15)break;
    vec2 uv=projectRay(probe);
    if(any(greaterThan(abs(uv-.5),vec2(.5))))break;
    float gap=probe.z-positionAt(uv).z;
    if(gap>=0.){
      if(i==0||gap>advance+1.2)break;
      float lo=previous,hi=distanceM;
      for(int j=0;j<5;j++){
        float mid=(lo+hi)*.5;
        vec3 q=origin+ray*mid;
        if(q.z<positionAt(projectRay(q)).z)lo=mid;
        else hi=mid;
      }
      probe=origin+ray*hi;
      uv=projectRay(probe);
      gap=probe.z-positionAt(uv).z;
      vec2 border=min(uv,1.-uv);
      float valid=smoothstep(.005,.09,min(border.x,border.y))*
        (1.-smoothstep(.05,.26+.005*probe.z,gap))*smoothstep(.13,.55,hi)*
        (1.-smoothstep(12.,28.,hi));
      vec3 source=texture2D(tScene,uv).rgb;
      return sqrt(mix(base*base,source*source,weight*valid));
    }
    previous=distanceM;
    if(previous>28.)break;
    advance*=1.135;
  }
  return base;
}
// Low-amplitude local contrast on textured surfaces. Reject hard boundaries
// so poles, railings and the horizon do not pick up a sharpening fringe.
vec3 textureDetail(vec3 c,vec2 uv,vec2 x,vec2 y){
  vec3 l=texture2D(tScene,uv-x).rgb,r=texture2D(tScene,uv+x).rgb;
  vec3 b=texture2D(tScene,uv-y).rgb,t=texture2D(tScene,uv+y).rgb;
  vec3 lo=min(min(l,r),min(t,b)), hi=max(max(l,r),max(t,b));
  vec3 detail=c-.25*(l+r+b+t);
  float range=dot(max(hi,c)-min(lo,c),vec3(.213,.715,.072));
  return c+clamp(.31*detail,-.023,.023)*(1.-smoothstep(.13,.38,range));
}
#endif
void main(){
  vec4 surface=texture2D(tScene,vUv);
  vec3 color=surface.rgb;
  vec2 uv=(floor(vUv/pixel)+.5)*pixel;
  vec3 p=positionAt(uv);
  if(p.z>=65.){gl_FragColor=finishAir(color,vUv,length(p));return;}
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
  vec3 bounce=vec3(0.);
  float radius2=radius*radius;
  for(int i=0;i<AO_TAPS/2;i++){
    float f=(float(i)+.5)/float(AO_TAPS/2);
    vec2 offset=round(axis*(1.35+span*f*f));
    axis=mat2(-.737369,.675490,-.675490,-.737369)*axis;
    vec2 stepUV=offset*pixel;
    for(int side=1;side>=-1;side-=2){
      vec2 q=uv+float(side)*stepUV;
      if(any(lessThan(q,vec2(0.)))||any(greaterThan(q,vec2(1.))))continue;
      vec3 delta=positionAt(q)-p;
      float d2=max(dot(delta,delta),.000001);
      // Exactly zero contribution outside the kernel or behind the tangent.
      float projected=dot(normal,delta)-.004;
      if(d2>=radius2||projected<=0.)continue;
      float facing=max(0.,projected*inversesqrt(d2)-.095);
      float form=facing*(1.-d2/radius2);
      sum+=form;
#if AO_TAPS >= 16
      if(form>.015){
        // Gather approximate diffuse radiance in linear light. Reject samples
        // hidden by an intervening foreground surface along the segment.
        vec3 mid=p+.5*delta;
        float clearPath=smoothstep(-.14,-.02,positionAt(projectRay(mid)).z-mid.z);
        vec3 light=texture2D(tScene,q).rgb;
        bounce+=light*light*form*clearPath;
      }
#endif
    }
  }
  float ao=min(.37,sum*(1.36/float(AO_TAPS)))*(1.-smoothstep(26.,65.,p.z));
#if AO_TAPS >= 16
  float fade=1.-smoothstep(28.,65.,p.z);
  color=max(vec3(0.),mix(color,textureDetail(color,uv,x,y),fade));
  bounce*=fade*(1.45/float(AO_TAPS));
  color=sqrt(color*color+bounce*color*max(vec3(0.),1.-color));
  // Inverse reflectance travels in unused opaque alpha, so MSAA naturally
  // reduces the contribution at the edges of windows and vehicle panels.
  float weight=ssr*(1.-surface.a)*fade;
  if(weight>.018)color=reflectStreet(color,p,normal,weight);
#endif
  // Keep luminous shop signs and the sun bright.
  color*=1.-ao*(1.-smoothstep(.66,.96,dot(color,vec3(.213,.715,.072))));
  gl_FragColor=finishAir(color,vUv,length(p));
}`

function target(width: number, height: number, samples: number, depth: boolean, ao = false, wide = false) {
  const rt = new T.WebGLRenderTarget(width, height, {
    samples,
    type: wide ? T.HalfFloatType : T.UnsignedByteType,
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

// Store just the dynamic exceptions. Static velocity comes from the resolved
// depth and the previous camera, including rotation of the sky at infinity.
const actorVertex = /* glsl */ `
uniform mat4 previousClip;
varying vec4 oldClip;
void main(){
  oldClip=previousClip*vec4(position,1.);
  // Match the world-space path in physical.ts at large map coordinates.
  vec4 world=modelMatrix*vec4(position,1.);
  gl_Position=projectionMatrix*vec4((viewMatrix*world).xyz,1.);
}`
const actorFragment = /* glsl */ `
uniform highp sampler2D sceneDepth;
uniform vec2 size;
uniform float exposure;
varying vec4 oldClip;
void main(){
  float z=texelFetch(sceneDepth,ivec2(gl_FragCoord.xy),0).r;
  // MSAA can resolve depth from a sample off pixel centre. Allow a
  // pixel of depth slope plus a centimetre of world-space roundoff.
  float margin=.000001+.012*gl_FragCoord.w*gl_FragCoord.w+fwidth(gl_FragCoord.z);
  if(abs(z-gl_FragCoord.z)>margin)discard;
  vec2 before=(oldClip.xy/max(.001,oldClip.w)*.5+.5)*size;
  vec2 travel=(gl_FragCoord.xy-before)*exposure;
  travel*=min(1.,31./max(.001,length(travel)));
  gl_FragColor=vec4((128.+travel*4.)/255.,1.,1.);
}`
const motionFragment = /* glsl */ `
uniform sampler2D source;
uniform highp sampler2D sceneDepth;
uniform sampler2D actors;
uniform bool hasActors;
uniform mat4 previousFromClip;
uniform vec2 size;
uniform vec2 depthParams;
uniform float exposure;
varying vec2 vUv;
float eyeZ(float z){return -depthParams.y/max(.0000001,1.-z*2.-depthParams.x);}
void main(){
  float depth=texture2D(sceneDepth,vUv).r;
  vec4 prior=previousFromClip*vec4(vUv*2.-1.,depth*2.-1.,1.);
  vec2 travel=(vUv-.5-.5*prior.xy/max(.001,prior.w))*size*exposure;
  vec3 moving=hasActors?texture2D(actors,vUv).rgb:vec3(0.);
  if(moving.b>.5)travel=(moving.rg*255.-128.)*.25;
  float len=length(travel);
  vec3 center=texture2D(source,vUv).rgb;
  if(len<.8){gl_FragColor=vec4(center,1.);return;}
  // A symmetric shutter avoids delayed response to steering. Reject taps
  // across occluders and across the tracked subject's silhouette.
  float extent=min(len,min(30.,size.y*.033));
  vec2 stride=travel*(extent/len)/size;
  int taps=int(clamp(ceil(extent*.34),2.,10.));
  vec3 sum=center*center;
  float total=1.;
  float z=eyeZ(depth);
  for(int i=1;i<=10;i++){
    if(i>taps)break;
    float t=float(i)/(float(taps)+.5);
    for(int side=-1;side<=1;side+=2){
      vec2 uv=vUv+stride*(float(side)*t*.5);
      float other=eyeZ(texture2D(sceneDepth,uv).r);
      float matchDepth=1.-smoothstep(.04,.22,abs(other-z)/max(.1,z));
      if(matchDepth<=0.)continue;
      float same=hasActors?1.-abs(texture2D(actors,uv).b-moving.b):1.;
      float w=matchDepth*same*(1.-.52*t*t);
      vec3 c=texture2D(source,uv).rgb;
      sum+=w*c*c;
      total+=w;
    }
  }
  gl_FragColor=vec4(mix(center,sqrt(sum/total),smoothstep(.8,3.,extent)),1.);
}`

// Exposure is measured in seconds, independent of frame cadence. Keep two
// consecutive transforms per subject, keyed by identity rather than draw slot.
export class Shutter {
  private last = -Infinity
  private sequence = 0
  private view = new T.Matrix4()
  private projection = new T.Matrix4()
  private previousVP = new T.Matrix4()
  private previousRotation = new T.Quaternion()
  private previousPosition = new T.Vector3()
  private history = new WeakMap<object, { pose: T.Matrix4; frame: number }>()
  private proxies: T.Mesh<T.BufferGeometry, T.ShaderMaterial>[] = []
  private count = 0
  private scene = new T.Scene()
  private velocity?: T.WebGLRenderTarget
  private exposure = { value: 0 }
  private size = { value: new T.Vector2() }
  private sceneDepth: T.IUniform<T.Texture | null> = { value: null }
  private frustum = new T.Frustum()
  private sphere = new T.Sphere()
  private pending = false
  private valid = false
  readonly composite = new T.ShaderMaterial({
    vertexShader, fragmentShader: motionFragment, depthTest: false, depthWrite: false,
    uniforms: {
      exposure: this.exposure, size: this.size, sceneDepth: this.sceneDepth,
      source: { value: null }, actors: { value: null }, hasActors: { value: false },
      depthParams: { value: new T.Vector2() },
      previousFromClip: { value: new T.Matrix4() },
    },
  })

  reset() {
    this.last = -Infinity
    this.pending = this.valid = false
  }

  get allocated() { return !!this.velocity }

  release() {
    this.reset()
    this.velocity?.dispose()
    this.velocity = undefined
    this.composite.uniforms.source.value = this.composite.uniforms.actors.value = this.sceneDepth.value = null
  }

  begin(camera: T.PerspectiveCamera, now: number, strength = 1) {
    const dt = (now - this.last) * .001
    this.sequence++
    this.count = 0
    this.valid = dt > 0 && dt < .125 && camera.position.distanceToSquared(this.previousPosition) < 225 &&
      Math.abs(camera.quaternion.dot(this.previousRotation)) > .976 && camera.projectionMatrix.equals(this.projection)
    this.pending = this.valid && !camera.matrixWorld.equals(this.view)
    this.exposure.value = this.valid ? Math.min(1.25, .0105 * strength / dt) : 0
    if (this.valid) {
      this.frustum.setFromProjectionMatrix(this.previousVP.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
      this.previousVP.copy(this.view).invert().premultiply(this.projection)
      this.composite.uniforms.previousFromClip.value.copy(this.previousVP)
        .multiply(camera.matrixWorld).multiply(camera.projectionMatrixInverse)
    }
    this.last = now
    this.view.copy(camera.matrixWorld)
    this.projection.copy(camera.projectionMatrix)
    this.previousRotation.copy(camera.quaternion)
    this.previousPosition.copy(camera.position)
  }

  track(key: object, geometry: T.BufferGeometry, pose: T.Matrix4) {
    let state = this.history.get(key)
    if (!state) {
      state = { pose: new T.Matrix4(), frame: -1 }
      this.history.set(key, state)
    }
    // Keep history while offscreen, but do not start a full-resolution
    // velocity pass just because an unseen driver moved.
    if (this.valid && !geometry.boundingSphere) geometry.computeBoundingSphere()
    if (this.valid && this.frustum.intersectsSphere(this.sphere.copy(geometry.boundingSphere!).applyMatrix4(pose))) {
      const known = state.frame === this.sequence - 1
      if (known && !pose.equals(state.pose)) this.pending = true
      let proxy = this.proxies[this.count++]
      if (!proxy) {
        const material = new T.ShaderMaterial({
          vertexShader: actorVertex, fragmentShader: actorFragment,
          side: T.DoubleSide, depthTest: true, depthWrite: true,
          uniforms: { previousClip: { value: new T.Matrix4() }, exposure: this.exposure,
            size: this.size, sceneDepth: this.sceneDepth },
        })
        proxy = new T.Mesh(geometry, material)
        proxy.matrixAutoUpdate = false
        this.proxies.push(proxy)
        this.scene.add(proxy)
      }
      proxy.geometry = geometry
      proxy.matrix.copy(pose)
      proxy.matrixWorldNeedsUpdate = true
      proxy.visible = true
      proxy.material.uniforms.previousClip.value.multiplyMatrices(this.previousVP, known ? state.pose : pose)
    }
    state.frame = this.sequence
    state.pose.copy(pose)
  }

  trackGroup(root?: T.Object3D) {
    root?.traverseVisible(node => {
      if (node instanceof T.Mesh && !(node instanceof T.InstancedMesh) && !node.material.transparent)
        this.track(node, node.geometry, node.matrixWorld)
    })
  }

  capture(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera, source: T.WebGLRenderTarget) {
    if (!this.pending || !source.depthTexture) return false
    this.pending = false
    this.size.value.set(source.width, source.height)
    this.sceneDepth.value = source.depthTexture
    const m = camera.projectionMatrix.elements
    this.composite.uniforms.depthParams.value.set(m[10], m[14])
    this.composite.uniforms.hasActors.value = this.count > 0
    if (!this.count) return true
    this.velocity ??= target(source.width, source.height, 0, true)
    this.velocity.setSize(source.width, source.height)
    this.velocity.texture.minFilter = this.velocity.texture.magFilter = T.NearestFilter
    this.composite.uniforms.actors.value = this.velocity.texture
    for (let i = this.count; i < this.proxies.length; i++) this.proxies[i].visible = false
    renderer.setRenderTarget(this.velocity)
    renderer.render(this.scene, camera)
    return true
  }
}

export class FsrPipeline {
  readonly shutter = new Shutter()
  private motionTarget?: T.WebGLRenderTarget
  private bright = target(1, 1, 0, false)
  private glow = target(1, 1, 0, false)
  private volume: T.ShaderMaterial
  private extract: T.ShaderMaterial
  private blur: T.ShaderMaterial
  private ao: 'off' | 'medium' | 'high' = 'off'
  screenReflections = false
  private aoMat: T.ShaderMaterial
  private shadedTarget?: T.WebGLRenderTarget
  private samples: number
  private wide = false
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
    const lens = { halo: { value: this.glow.texture }, lensAmount: { value: 1 } }
    this.rcasMat = make(rcasShader, {
      ...lens,
      lensAmount: { value: 1 },
      tScene: { value: null },
      texelSize: { value: new T.Vector2(0.5, 0.5) },
      sharpness: { value: 0.85 },
    })
    this.blitMat = make(blitShader, { ...lens, tScene: { value: null } })
    this.aoMat = make(occlusionShader, {
      ssr: { value: 0 },
      ...lens,
      tScene: { value: null },
      zScene: { value: null },
      airLight: { value: this.bright.texture },
      shaftColor: { value: new T.Vector3() },
      lens: { value: new T.Vector4() },
      pixel: { value: new T.Vector2() },
    })
    const scatter = () => make(scatterShader, {
      source: { value: null },
      stepUV: { value: new T.Vector2() },
    })
    this.extract = scatter()
    this.extract.defines = { EXTRACT: 1 }
    this.volume = make(scatterShader, {
      ...this.extract.uniforms,
      viewDepth: { value: null },
      sunlight: { value: null },
      viewToShadow: { value: new T.Matrix4() },
      projection: this.aoMat.uniforms.lens,
      sunView: { value: new T.Vector4() },
      steps: { value: 8 },
    })
    this.volume.defines = { EXTRACT: 1, VOLUME: 1 }
    this.glow.texture.generateMipmaps = true
    this.glow.texture.minFilter = T.LinearMipmapLinearFilter
    this.blur = scatter()
    this.mesh = new T.Mesh(geometry, this.blitMat)
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)
  }

  resize(renderWidth: number, renderHeight: number, outputWidth: number, outputHeight: number) {
    if (renderWidth !== this.renderWidth || renderHeight !== this.renderHeight) {
      this.shutter.reset()
      this.renderWidth = renderWidth
      this.renderHeight = renderHeight
      this.sceneTarget.setSize(renderWidth, renderHeight)
      this.bright.setSize(Math.ceil(renderWidth / 4), Math.ceil(renderHeight / 4))
      this.glow.setSize(Math.ceil(renderWidth / 8), Math.ceil(renderHeight / 8))
      this.extract.uniforms.stepUV.value.set(1 / renderWidth, 1 / renderHeight)
      this.blur.uniforms.stepUV.value.set(1.5 / this.bright.width, 1.5 / this.bright.height)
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

  setMsaa(samples: number, ao = this.ao, wide = this.wide) {
    if (samples === this.samples && ao === this.ao && wide === this.wide) return
    const rebuild = wide !== this.wide || samples !== this.samples || (ao === 'off') !== (this.ao === 'off')
    this.releaseMotion()
    this.wide = wide
    this.ao = ao
    this.aoMat.defines = { AO_TAPS: ao === 'high' ? 16 : 8 }
    this.aoMat.needsUpdate = true
    if (!rebuild) return
    this.samples = samples
    const old = this.sceneTarget
    this.sceneTarget = target(old.width, old.height, samples, true, ao !== 'off', wide)
    old.dispose()
  }

  // Context restore: drop GPU allocations; three re-creates on next use,
  // but explicit dispose avoids resurrecting stale MSAA buffers.
  releaseMotion() {
    this.shutter.release()
    this.motionTarget?.dispose()
    this.motionTarget = undefined
  }

  invalidate() {
    this.releaseMotion()
    this.bright.dispose()
    this.glow.dispose()
    this.shadedTarget?.dispose()
    this.shadedTarget = undefined
    this.sceneTarget.dispose()
    this.easuTarget?.dispose()
    this.easuTarget = undefined // re-created lazily if upscaling resumes
    this.sceneTarget = target(
      Math.max(2, this.renderWidth),
      Math.max(2, this.renderHeight),
      this.samples,
      true,
      this.ao !== 'off',
      this.wide,
    )
  }

  private renderEasu(renderer: T.WebGLRenderer, source: T.Texture) {
    if (!this.easuTarget)
      this.easuTarget = target(
        Math.max(2, this.outputWidth),
        Math.max(2, this.outputHeight),
        0,
        false,
      )
    this.easuMat.uniforms.tScene.value = source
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
  present(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera, sun?: {
    shadowMapRio: T.IUniform<T.Texture | null>
    sunDir: T.IUniform<T.Vector3>
    sunVP: T.IUniform<T.Matrix4>
    weather: T.IUniform<T.Vector3>
    warmth: T.IUniform<number>
  }) {
    // Read the resolved scene without changing its colour or depth history.
    this.extract.uniforms.source.value = this.sceneTarget.texture
    this.mesh.material = this.extract
    const tint = this.aoMat.uniforms.shaftColor.value as T.Vector3
    tint.setScalar(0)
    const depth = this.sceneTarget.depthTexture
    if (depth) {
      const m = camera.projectionMatrix.elements
      this.aoMat.uniforms.lens.value.set(1 / m[0], 1 / m[5], m[10], m[14])
    }
    if (depth && sun?.shadowMapRio.value && sun.sunDir.value.y > 0 && sun.weather.value.x < .95) {
      const u = this.volume.uniforms
      const cover = sun.weather.value.x, warm = sun.warmth.value
      u.sunlight.value = sun.shadowMapRio.value
      u.viewDepth.value = depth
      u.viewToShadow.value.multiplyMatrices(sun.sunVP.value, camera.matrixWorld)
      u.sunView.value.copy(sun.sunDir.value).setW(0).applyMatrix4(camera.matrixWorldInverse)
      u.sunView.value.w = .012 + .02 * cover + .008 * sun.weather.value.y
      u.steps.value = this.ao === 'high' ? 12 : 7
      const amount = .156 * (1 - cover) * Math.min(1, sun.sunDir.value.y * 9)
      tint.set(1, .967 - warm * .172, .91 - warm * .37).multiplyScalar(amount)
      this.mesh.material = this.volume
    }
    renderer.setRenderTarget(this.bright)
    renderer.render(this.scene, this.camera)
    this.blur.uniforms.source.value = this.bright.texture
    this.mesh.material = this.blur
    renderer.setRenderTarget(this.glow)
    renderer.render(this.scene, this.camera)
    // Require a real upscale factor: render size rounds (round) and
    // canvas size floors (setDrawingBufferSize), so a 1px difference at
    // nominal 1:1 must not trigger full EASU+RCAS, and a 1px downscale
    // must not go through a kernel with no downsampling antialiasing.
    const upscaling =
      this.enabled &&
      (this.outputWidth > this.renderWidth * 1.02 ||
        this.outputHeight > this.renderHeight * 1.02)
    const moving = this.shutter.capture(renderer, camera, this.sceneTarget)
    let input = this.sceneTarget.texture
    if (!moving && (!upscaling || !depth) && this.shadedTarget && !this.shutter.allocated) {
      this.shadedTarget.dispose()
      this.shadedTarget = undefined
    }
    if (depth) {
      const u = this.aoMat.uniforms
      u.ssr.value = this.screenReflections ? 1 : 0
      u.pixel.value.set(1 / this.sceneTarget.width, 1 / this.sceneTarget.height)
      u.tScene.value = this.sceneTarget.texture
      u.zScene.value = this.sceneTarget.depthTexture
      this.mesh.material = this.aoMat
      if (upscaling || moving) {
        this.shadedTarget ??= target(this.renderWidth, this.renderHeight, 0, false)
        this.shadedTarget.setSize(this.renderWidth, this.renderHeight)
        input = this.shadedTarget.texture
      }
      renderer.setRenderTarget(upscaling || moving ? this.shadedTarget! : null)
      renderer.render(this.scene, this.camera)
      if (moving) {
        this.shutter.composite.uniforms.source.value = input
        this.mesh.material = this.shutter.composite
        if (upscaling) {
          this.motionTarget ??= target(this.renderWidth, this.renderHeight, 0, false)
          this.motionTarget.setSize(this.renderWidth, this.renderHeight)
          input = this.motionTarget.texture
        }
        renderer.setRenderTarget(upscaling ? this.motionTarget! : null)
        renderer.render(this.scene, this.camera)
      }
      if (!upscaling) return
    }
    if (!upscaling) {
      // Disabled, 1:1, or downscaling: bilinear presentation with lens effects. RCAS is
      // part of the upscale pipeline, not a permanent sharpening pass
      // over an image that was never upscaled.
      if (this.blitMat.uniforms.tScene.value !== this.sceneTarget.texture)
        this.blitMat.uniforms.tScene.value = this.sceneTarget.texture
      if (this.mesh.material !== this.blitMat) this.mesh.material = this.blitMat
      renderer.setRenderTarget(null)
      renderer.render(this.scene, this.camera)
      return
    }
    // Apply the lens exactly once. With resolved depth it ran before EASU.
    this.rcasMat.uniforms.lensAmount.value = depth ? 0 : 1
    this.renderEasu(renderer, input)
    this.renderRcas(renderer)
  }
}
