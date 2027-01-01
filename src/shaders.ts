import { Form } from './typology'
import { fixtureBox } from './showroom'
import * as T from 'three'

// Integrate single scattering in kilometres along curved-Earth sightlines.
// Rows concentrate near the horizon, columns near the solar aureole.
// Three observer heights cover street, mountain and aircraft views.
const skyWidth = 32, skyRows = 48
// The sky LUT and 64 slices of a periodic 3D cellular field share a sampler.
// Each 64² tile repeats the first column and row at the far edge. Hardware
// bilinear filtering stays inside that tile even when a cloud wraps.
const skyStride = 512, skyOffset = skyRows * 3
function cloudCells(data: Uint8Array) {
  let state = 28471
  const random = () => (state = state * 16807 % 2147483647) / 2147483647
  for (let channel = 0; channel < 3; channel++) {
    const n = 4 << channel
    const cells = Float32Array.from({ length: n ** 3 * 3 }, () => .08 + .84 * random())
    for (let k = 0; k < 64; k++) {
      const tile = (skyOffset + (k >> 3) * 64) * skyStride + (k & 7) * 64
      const z = k * n / 64
      for (let j = 0; j < 64; j++) {
        const y = (j % 63) * n / 63
        for (let i = 0; i < 64; i++) {
          const x = (i % 63) * n / 63
          let closest = 1
          for (let c = Math.floor(z) - 1; c <= Math.floor(z) + 1; c++)
            for (let b = Math.floor(y) - 1; b <= Math.floor(y) + 1; b++)
              for (let a = Math.floor(x) - 1; a <= Math.floor(x) + 1; a++) {
                const index = 3 * (((c & (n - 1)) * n + (b & (n - 1))) * n + (a & (n - 1)))
                const dx = x - a - cells[index], dy = y - b - cells[index + 1], dz = z - c - cells[index + 2]
                closest = Math.min(closest, dx * dx + dy * dy + dz * dz)
              }
          data[(tile + j * skyStride + i) * 4 + channel] = Math.round(255 * (1 - Math.sqrt(closest)))
        }
      }
    }
  }
}

export function scatteringTexture() {
  const pixels = new Uint8Array(skyStride * (skyOffset + 512) * 4)
  cloudCells(pixels)
  const texture = new T.DataTexture(pixels, skyStride, skyOffset + 512)
  texture.minFilter = texture.magFilter = T.LinearFilter
  return texture
}

export function scatterSunlight(texture: T.DataTexture, sunY: number, moisture: number) {
  const pixels = texture.image.data!
  const radius = 6371, steps = 20
  const aerosol = .004 + .015 * moisture
  const sunHorizontal = Math.sqrt(Math.max(0, 1 - sunY * sunY))
  const rayleigh = [.0058, .0135, .0331]
  const energy = new Float64Array(3)
  let offset = 0
  for (const height of [0, 1.6, 3.2]) {
    const eye = radius + height
    for (let row = 0; row < skyRows; row++) {
      const elevation = (row / (skyRows - 1)) ** 2
      const horizontal = Math.sqrt(1 - elevation * elevation)
      const up = eye * elevation
      const path = Math.sqrt(up * up + (radius + 80) ** 2 - eye * eye) - up
      for (let column = 0; column < skyWidth; column++) {
        const azimuthCos = 1 - 2 * (column / (skyWidth - 1)) ** 2
        const mu = elevation * sunY + horizontal * sunHorizontal * azimuthCos
        const molecularPhase = .05968 * (1 + mu * mu)
        const hazePhase = .07958 * (1 - .78 ** 2) / (1 + .78 ** 2 - 1.56 * mu) ** 1.5
        energy.fill(0)
        let air = 0, mist = 0, start = 0
        for (let i = 1; i <= steps; i++) {
          const end = path * (i / steps) ** 2
          const distance = (start + end) * .5
          const length = end - start
          start = end
          const radial = Math.sqrt(eye * eye + distance * (distance + 2 * up))
          const altitude = radial - radius
          const molecules = Math.exp(-altitude / 8) * length
          const particles = Math.exp(-altitude / 1.2) * length
          const cosine = (eye * sunY + distance * mu) / radial
          // Earth shadow and spherical grazing paths through exponential layers.
          const tangent = cosine < 0 ? radial * Math.sqrt(1 - cosine * cosine) - radius : altitude
          if (tangent >= 0) {
            const slant = Math.max(0, cosine)
            let solarAir = 8 * molecules / length / Math.sqrt(slant * slant + .0008)
            let solarMist = 1.2 * particles / length / Math.sqrt(slant * slant + .00012)
            if (cosine < 0) {
              solarAir += -2 * radial * cosine * Math.exp(-(altitude + 2 * tangent) / 24)
              solarMist += -2 * radial * cosine * Math.exp(-(altitude + 2 * tangent) / 3.6)
            }
            const opticalAir = air + molecules * .5 + solarAir
            const extinction = (mist + particles * .5 + solarMist) * aerosol * 1.12
            for (let band = 0; band < 3; band++) {
              const beta = rayleigh[band]
              const source = molecularPhase * molecules * beta + hazePhase * particles * aerosol
              energy[band] += Math.exp(-beta * opticalAir - extinction) * source
            }
          }
          air += molecules
          mist += particles
        }
        // Compress radiance into the renderer's display-referred working space.
        for (let band = 0; band < 3; band++)
          pixels[offset++] = Math.round(255 * Math.sqrt(1 - Math.exp(-energy[band] * 23)))
        pixels[offset++] = 255
      }
      offset += 4 * (skyStride - skyWidth)
    }
  }
  texture.needsUpdate = true
}

// Four independent, seamless fields used for optical texture only.
export function noiseMap() {
  const n = 512,
    pixels = new Uint8Array(n * n * 4)
  let seed = 123
  function rand() {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  for (let channel = 0; channel < 4; channel++) {
    const values = new Float32Array(n * n)
    let sum = 0
    for (let k = 0; k < 8; k++) {
      const size = 4 << k
      const grid = Float32Array.from({ length: size * size }, rand)
      const gain = Math.pow([0.66, 0.8, 0.91, 1.15][channel], k)
      sum += gain
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const u = (i * size) / n,
            v = (j * size) / n,
            x = u | 0,
            y = v | 0,
            a = u - x,
            b = v - y,
            x1 = (x + 1) % size,
            o = y * size,
            t = ((y + 1) % size) * size
          values[j * n + i] +=
            gain *
            ((grid[x + o] * (1 - a) + grid[x1 + o] * a) * (1 - b) +
              (grid[x + t] * (1 - a) + grid[x1 + t] * a) * b)
        }
    }
    for (let i = 0; i < n * n; i++)
      pixels[i * 4 + channel] = Math.min(255, Math.max(0, 128 + (values[i] / sum - 0.5) * 490))
  }
  const tex = new T.DataTexture(pixels, n, n)
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.magFilter = T.LinearFilter
  tex.generateMipmaps = true
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.needsUpdate = true
  return tex
}
export const vertex = /*glsl*/ `
varying vec3 P;
varying vec3 N;
varying vec3 dim;
#ifdef BUILDINGS
attribute vec3 metrics;
attribute vec2 axis;
flat out vec2 direction;
flat out vec2 wallStart;
flat out float variant;
flat out float profile;
#endif
void main(){
  P=(modelMatrix*vec4(position,1.)).xyz;
  N=normal;
  #ifdef BUILDINGS
    dim=metrics*vec3(.1,.1,1.);
    float code=max(0.,floor(metrics.z*.25)-3.);
    variant=metrics.z>8.?(mod(code,512.)+1.)/513.:0.;
    profile=floor(code/512.);
    if(variant>0.)dim.z=mod(metrics.z,4.);
    direction=axis;
    // Both wall triangles end on the same lower start vertex.
    wallStart=P.xz;
    N=(viewMatrix*vec4(P,1.)).xyz;
  #endif
  gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
}`
export const atmosphere = /*glsl*/ `
// Precision policy (A54/Mali fragment cost): world-space varyings and
// coordinate uniforms stay highp; bounded colour/lighting math is mediump
// (fp16 ALU + half the register pressure on tile GPUs). Values here are
// display-referred colours and unit vectors, so fp16 error stays well
// under 1 LSB of the RGBA8 target. The shadow sampler stays highp: its
// depth compare relies on sub-0.001 bias steps fp16 cannot represent.
varying highp vec3 P;
varying highp vec3 N;
varying highp vec3 dim;
uniform highp vec3 sunDir; // highp: also declared in a vertex shader (pedestrians.ts)
uniform mediump float day;
uniform mediump float warmth;
uniform mediump float haze;
uniform mediump vec3 weather;
uniform highp vec3 streetUV;
uniform mediump sampler2D cityLight;
uniform highp vec4 lantern;
uniform mediump float nightDrive;
mediump vec4 radialLight(highp vec3 pos){
  if(streetUV.z<.1)return vec4(0.);
  highp vec2 q=(pos.xz-streetUV.xy)/streetUV.z+.5;
  mediump float rim=float(max(abs(q.x-.5),abs(q.y-.5)));
  if(rim>=.5)return vec4(0.);
  return texture2D(cityLight,q)*(1.-smoothstep(.4,.5,rim));
}
mediump float afterDark(){return 1.-smoothstep(.1,.85,day-weather.x*.32);}
mediump vec3 lampColor(mediump vec3 lux){
  return vec3(1.,.65,.305)*lux.r+vec3(.63,.79,1.)*lux.g;
}
// Local coordinates of a point relative to the coupe headlights and tail lights.
mediump vec3 beams(highp vec3 pos){
  if(nightDrive<.5)return vec3(0.);
  highp vec2 r=pos.xz-lantern.xy;
  highp float z=dot(r,vec2(sin(lantern.z),-cos(lantern.z)));
  highp float x=abs(dot(r,vec2(cos(lantern.z),sin(lantern.z))));
  highp float y=pos.y-lantern.w;
  mediump float reach=smoothstep(1.5,4.5,float(z))*(1.-smoothstep(10.,43.,float(z)));
  mediump float width=(1.-smoothstep(.14,.36,float(abs(x-.68)/(1.+max(z,0.)))));
  mediump float height=1.-smoothstep(.46,.96+.033*float(max(z,0.)),float(y));
  mediump float rear=(1.-smoothstep(.0,3.5,float(abs(z+2.3))))*(1.-smoothstep(.0,1.,float(abs(x-.7))))*(1.-smoothstep(.4,.94,float(y)));
  return reach*width*height*vec3(.773,.842,1.)+rear*vec3(.8,.044,.016);
}
uniform mediump sampler2D noiseTex;
uniform mediump sampler2D skyTex;
uniform highp float skySeconds;

uniform highp vec3 moonDir;
uniform mediump vec3 skyFill;
uniform mediump vec3 groundFill;
uniform mediump vec3 beamColor;
// Sample by relative solar azimuth without an azimuth seam at north.
mediump vec3 skySample(highp vec3 dir){
  highp float elev=clamp(dir.y,0.,1.);
  highp float az=dot(dir.xz,sunDir.xz)*inversesqrt(max(1.e-10,dot(dir.xz,dir.xz)*dot(sunDir.xz,sunDir.xz)));
  highp float height=clamp(cameraPosition.y/1600.,0.,2.);
  highp float slice=min(1.,floor(height));
  highp vec2 uv=(vec2(31.*sqrt(clamp(.5-.5*az,0.,1.)),47.*sqrt(elev)+48.*slice)+.5)/vec2(512.,656.);
  vec3 air=textureLod(skyTex,uv,0.).rgb;
  if(height>slice)air=mix(air,textureLod(skyTex,uv+vec2(0.,48./656.),0.).rgb,height-slice);
  vec3 night=mix(vec3(.013,.023,.063),vec3(.089,.137,.212),exp(-elev*5.));
  air*=mix(vec3(1.),vec3(1.,.83,.94),warmth);
  air+=night*(1.-day);
  vec3 grey=mix(vec3(.084,.11,.158),vec3(.61,.675,.735)-.18*elev,day);
  return mix(air,grey,.84*weather.x);
}
// The receiving surface grades the reflected composite only once.
uniform mediump float grading;
uniform mediump float wideRange;
uniform mediump float streetReflections;
uniform highp sampler2D urbanProbe;
// Trace a short, rough reflected ray through the local survey. The grid
// contains static opaque footprints only. Missing data keeps the sky sample.
// Each step skips the empty space to the next possible wall, bounded to six
// taps in the near field on High. No extra scene capture or history buffer.
mediump vec3 streetReflection(highp vec3 ray, highp vec3 normal, highp float dist, mediump vec3 sky, bool windowRay){
  if(streetReflections<.5||dist>72.||streetUV.z<.1||grading<.5||ray.y<(windowRay?-.86:-.29)||ray.y>.88)return sky;
  highp vec2 origin=(P.xz-streetUV.xy+normal.xz*1.64)/streetUV.z+.5;
  highp float t=2.32;
  // Looking down into a window from above, terminate at the local grade
  // before tracing through the pavement to the building behind it.
  highp float limit=58.;
  if(windowRay&&ray.y<-.04&&max(abs(origin.x-.5),abs(origin.y-.5))<.49){
    highp float gradeRoot=34.*textureLod(urbanProbe,vec2(origin.x,.5+.5*origin.y),0.).a;
    limit=clamp((P.y-gradeRoot*gradeRoot)/-ray.y,0.,58.);
    highp vec2 at=origin+ray.xz*(limit/streetUV.z);
    highp float rim=max(abs(at.x-.5),abs(at.y-.5));
    if(rim<.49&&limit<58.){
      mediump vec3 bounce=textureLod(urbanProbe,vec2(at.x,.5+.5*at.y),0.).rgb;
      mediump vec3 lamps=lampColor(textureLod(cityLight,at,0.).rgb)*afterDark();
      mediump float fade=(1.-smoothstep(.4,.49,rim))*(1.-smoothstep(33.,58.,limit))
        *(1.-smoothstep(34.,72.,dist))*smoothstep(.04,.19,-ray.y);
      sky=mix(sky,clamp(.09+2.1*bounce,.11,.53)*day+.51*lamps,fade);
    }
  }
  for(int i=0;i<6;i++){
    highp vec2 uv=origin+ray.xz*(t/streetUV.z);
    if(t>limit||max(abs(uv.x-.5),abs(uv.y-.5))>.49)break;
    highp vec4 sampleRoof=textureLod(urbanProbe,uv*vec2(1.,.5),0.);
    highp float roof=dot(sampleRoof.rg,vec2(16320.,63.75))/max(.01,sampleRoof.b);
    highp float ht=P.y+ray.y*t;
    if(sampleRoof.b>.24 && roof>ht-.85){
      mediump float occlusion=smoothstep(.24,.78,sampleRoof.b)*smoothstep(-.85,1.05,roof-ht);
      occlusion*=1.-smoothstep(33.,58.,t);
      highp float floorNo=(roof-ht)*.319;
      mediump float pane=smoothstep(.095,.28,fract(floorNo))*(1.-smoothstep(.73,.96,fract(floorNo)));
      mediump float variation=textureLod(noiseTex,(P.xz+ray.xz*t)*.047,2.).r;
      mediump vec3 masonry=mix(vec3(.356,.342,.318),vec3(.723,.685,.621),variation);
      mediump vec3 opposite=mix(masonry,vec3(.139,.215,.26)+.15*variation,pane*.79);
      opposite*=mix(vec3(.73,.81,.96),vec3(1.,.87,.69),warmth);
      if(windowRay){
        // Resolve bays on the surveyed roof silhouette. Warm rooms stay
        // locked to the opposite wall as the observer moves past the pane.
        highp vec2 hit=P.xz+normal.xz*1.64+ray.xz*t;
        highp float bay=dot(hit,vec2(normal.z,-normal.x))*.34;
        mediump float sash=1.-smoothstep(.29,.46,abs(fract(bay)-.5));
        mediump float lit=step(.69,fract(sin(dot(floor(vec2(bay,floorNo)),vec2(4.37,8.91)))*137.));
        opposite=mix(masonry,opposite,sash)*(.14+.86*day);
        opposite+=vec3(1.,.754,.461)*pane*sash*lit*afterDark();
        occlusion*=smoothstep(0.,1.5,limit-t);
        occlusion*=1.-smoothstep(.4,.49,max(abs(uv.x-.5),abs(uv.y-.5)));
      }
      return mix(sky,opposite,occlusion*.84*(1.-smoothstep(34.,72.,dist)));
    }
    t+=max(2.1,sampleRoof.a*120.-.87);
  }
  return sky;
}
uniform highp sampler2DShadow shadowMapRio;
uniform highp mat4 sunVP,actorVP;
uniform mediump float bias;
uniform mediump float reflecting;
mediump vec3 horizon(mediump vec3 dir){
  return skySample(dir);
}
// Shared low-altitude emission for the dome and distant haze. Keep it
// outside the shoulder so the warm horizon stays visible at twilight.
mediump vec3 horizonGlow(mediump float elev){
  mediump float twilight=(1.-smoothstep(.02,.32,abs(sunDir.y)))*warmth;
  return vec3(.147,.062,.028)*twilight*exp(-elev*6.)*(1.-weather.x)
       +vec3(.21,.103,.031)*exp(-elev*14.)*(1.-day)*.875;
}
// The single display-referred tone grade for every opaque path. All terms
// scale with day, so it is the identity at night (except the soft shoulder)
// and the night-rain mood is preserved. skySample()/horizon() stay ungraded:
// reflections are graded once by the receiving surface, and the sky dome
// grades itself. Do not enable renderer tone mapping or sRGB output instead:
// raw ShaderMaterials ignore the former, and the palette is authored for
// this display-referred pipeline (see docs/shaders.md).
mediump vec3 grade(mediump vec3 c){
  mediump float amt=day*(1.-.45*weather.x);
  mediump float clear=day*(1.-weather.x);
  c*=1.+.045*amt+.02*warmth*day;
  mediump float lum0=dot(c,vec3(.299,.587,.114));
  // Faint split tone: cool shadows, warm highlights. Kept tiny because the
  // hemisphere fill in lit() already blues shadows.
  c+=amt*(vec3(-.006,.004,.010)*(1.-smoothstep(0.,.42,lum0))
         +vec3(.014,.004,-.012)*smoothstep(.55,.95,lum0));
  mediump vec3 toe=1.-clamp(c,vec3(0.),vec3(1.));
  c+=.030*amt*toe*toe;
  // Clamp before the S-curve: the polynomial inverts above 1, and HDR sun
  // glint/specular peaks must reach the soft shoulder intact, not go black.
  mediump vec3 s=clamp(c,vec3(0.),vec3(1.));
  c=mix(c,s*s*(3.-2.*s),.15*amt);
  mediump float lum=dot(c,vec3(.299,.587,.114));
  mediump float sat=1.-.12*clear-.05*weather.x*day
           -.08*amt*smoothstep(.65,1.,lum)
           -.05*amt*(1.-smoothstep(0.,.25,lum))
           +.04*warmth*day;
  c=mix(vec3(lum),c,sat);
  // Soft shoulder preserves cloud, whitewash and specular highlight detail.
  if(wideRange>.5)return max(c,vec3(0.));
  mediump vec3 hot=max(c-.80,vec3(0.));
  return min(c,vec3(.80))+.20*hot/(hot+.20);
}
// Both receivers and clouds sample the same wind, vertical shear and
// humidity. Keep the broad density cheap enough for a single shadow tap.
highp vec2 cloudWind(){
  return skySeconds*vec2(-.00074,.00031);
}
vec3 cloudSlice(vec2 pos,float layer){
  vec2 tile=vec2(mod(layer,8.),floor(mod(layer,64.)*.125));
  return textureLod(skyTex,(tile*64.+pos+vec2(.5,144.5))/vec2(512.,656.),0.).rgb;
}
vec3 cellular(vec3 p){
  vec3 q=fract(p)*vec3(63.,63.,64.);
  return mix(cloudSlice(q.xy,floor(q.z)),cloudSlice(q.xy,floor(q.z)+1.),fract(q.z));
}
// 7.7 km weather pattern, 400 m billows, wind shear and fine erosion.
float cloudDensity(vec2 uv,float h,float lod,bool detail){
  if(h<=0.||h>=1.)return 0.;
  uv+=vec2(.021,-.009)*h;
  vec2 field=textureLod(noiseTex,uv,lod+1.).rg;
  float cover=.79*field.r+.21*field.g-.493+.257*weather.x;
  float crown=smoothstep(.25,.99,h);
  float shape=cover-.176*crown-.105*(1.-smoothstep(.0,.18,h));
  if(shape<-.15)return 0.;
  vec3 cell=vec3(uv*4.6,h*(.38+.24*weather.x)+skySeconds*.00049);
  // Filter out individual octaves when the distance between integration
  // points exceeds their diameter. Otherwise the tops form concentric bands.
  if(lod<4.3){
    vec3 billows=cellular(cell);
    vec3 footprint=1.-smoothstep(vec3(2.2,1.2,.2),vec3(4.3,3.3,2.3),vec3(lod));
    shape+=dot(billows-.46,vec3(.29,.104,.044)*footprint)*(1.-.58*weather.x);
  }
  if(detail&&lod<2.9&&shape>-.084&&shape<.24){
    vec3 erosion=cellular(cell*3.47+vec3(.7,-.24,.11)*skySeconds*.003);
    shape+=dot(erosion-.49,vec3(.085,.04,.025))*(1.-smoothstep(.85,2.9,lod));
  }
  return smoothstep(-.014,.18,shape)*smoothstep(.0,.12,h)*(1.-smoothstep(.73,1.,h));
}
// Clip the cloud segment at the first visible surface on high-altitude
// views so the same bank can be flown under, through and over.
highp vec3 throughClouds(highp vec3 ray,highp float maxRange,highp vec3 background,
                        highp vec3 air,int samples,out highp float transmittance){
  float moisture=weather.x;
  float toward=max(0.,dot(ray,sunDir));
  vec3 sunColor=mix(vec3(1.,.969,.905),vec3(1.,.486,.195),warmth);
  float base=1550.-650.*moisture;
  float depth=820.+520.*moisture;
  float invY=1./max(.00001,abs(ray.y));
  float direction=ray.y>=0.?1.:-1.;
  float edge=(ray.y>=0.?base:base+depth)-cameraPosition.y;
  float entry=max(0.,direction*edge*invY);
  float exitDist=min(maxRange,(direction*edge+depth)*invY);
  transmittance=1.;
  vec3 cloud=vec3(0.);
  vec2 wind=cloudWind();
  // Forward scattering peaks on the thin sunward edges of clouds.
  float aureole=.023/(1.023-toward);
  float direct=(1.-moisture)*smoothstep(-.06,.12,sunDir.y);
  float moonlight=(1.-day)*max(0.,moonDir.y)*(.5-.5*dot(moonDir,sunDir));
  if(exitDist>entry){
    // Concentrate samples near the eye on long paths inside a cloud.
    // Uniform steps there can skip over a kilometre before the first tap.
    float span=exitDist-entry;
    float nearLayer=1.-smoothstep(0.,1600.,entry);
    // Long horizontal rays need a stable local integration length. Ease
    // into a haze limit to avoid a hard stripe where the ray exits the bank.
    float excess=max(0.,span-2000.);
    span-=nearLayer*excess*excess/(excess+2600.);
    float biasNear=nearLayer*smoothstep(900.,5200.,span);
    // Anchor the step offset to the drifting layer so the sample planes
    // break up at grazing angles without screen-space noise or flicker.
    vec2 anchor=(cameraPosition.xz+ray.xz*(entry+.4*span))*.00013+wind;
    float jitter=(textureLod(noiseTex,anchor*1.7,1.3).g-.5)*(.68-.52*nearLayer);
    float distant=smoothstep(6900.,18000.,entry);
    // Long grazing paths require a finer partition than vertical crossings.
    int count=samples+int(float(samples)*smoothstep(1900.,7500.,span));
    float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))))-.5;
    jitter+=grain*.24*smoothstep(3100.,9600.,span);
    float start=entry;
    for(int i=0;i<count;i++){
      float u=float(i+1)/float(count);
      float end=entry+span*mix(u,u*u*u,biasNear);
      float stride=end-start;
      float t=start+stride*(.5+jitter);
      start=end;
      vec3 p=cameraPosition+ray*t;
      float h=clamp((p.y-base)/depth,0.,1.);
      // Collapse distant slices toward a common layer before their spacing
      // exceeds the width of individual clouds.
      vec2 uv=mix(p.xz*.00013+wind,anchor,distant);
      float lod=.3+4.1*smoothstep(1600.,14500.,t);
      // Match the filtered footprint to the horizontal distance covered by
      // one step. Undersampling grazing paths creates parallel stripes.
      lod=max(lod,log2(max(1.,stride*.025*length(ray.xz)*(1.-distant))));
      float density=cloudDensity(uv,h,lod,samples>=12);
      if(density<.001)continue;
      float opacity=1.-exp(-density*stride*.008);
      // Integrate extinction along the light ray, sampling more closely at
      // the current surface. The second, softer lobe models in-cloud fill.
      float path=min(1350.,depth*(1.-h)/max(.055,sunDir.y));
      float opticalDepth=0.;
      if(direct>.002){
        int probes=samples>=12?5:2;
        float last=0.;
        for(int j=1;j<=5;j++){
          if(j>probes)break;
          float f=float(j)/float(probes);
          float endLight=path*f*f;
          float ds=mix(last,endLight,.44);
          float blocker=cloudDensity(uv+sunDir.xz*(.00013*ds),h+ds*sunDir.y/depth,lod+.55,false);
          opticalDepth+=blocker*(endLight-last)*.008;
          last=endLight;
        }
      }
      float light=exp(-opticalDepth);
      float diffuse=exp(-.24*opticalDepth);
      vec3 fill=mix(vec3(.343,.417,.536),vec3(.815,.878,.98),smoothstep(.02,.93,h))*(1.-.49*moisture);
      float rim=aureole*transmittance*(1.-density*.74)*(.28+.72*diffuse);
      float powder=1.-exp(-density*3.);
      vec3 litCloud=fill*(1.-.52*warmth)+sunColor*direct*
        (.465*light+.235*diffuse*(.48+.52*powder)+1.38*rim);
      vec3 nightCloud=vec3(.049,.069,.111)+.1*(1.-h)*vec3(1.,.55,.27);
      nightCloud+=moonlight*vec3(.16,.21,.3)*(.25+.75*h);
      litCloud=mix(nightCloud,litCloud,day);
      litCloud=mix(air,litCloud,exp(-t*(.000049+.000058*moisture))*(1.-smoothstep(13000.,27000.,t)));
      cloud+=transmittance*opacity*litCloud;
      transmittance*=1.-opacity;
      if(transmittance<.015)break;
    }
  }
  return cloud+transmittance*background;
}
mediump vec3 aerial(mediump vec3 color){
  highp vec3 delta=P-cameraPosition;
  highp float dist=length(delta);
  // Nearby fragments skip horizon evaluation. A fog weight under .002
  // moves an ordinary display-referred colour by about half a code value.
  color=mix(color,mix(vec3(.18,.21,.235),color,.91),weather.x*mix(.52,.34,day));
  if(dist<=60.)return grading>.5?grade(color):color;
  mediump float high=smoothstep(1700.,18800.,abs(float(cameraPosition.y)));
  highp float density=mix(.000098,.0000036,high)*mix(.78,1.,day);
  mediump float moisture=1.+.61*weather.x;
  // exp(-x) via 1/(1+x+x^2/2): altitude only scales the fog exponent by
  // .73+.34*altitude, so the <=2% exponent error moves fog by <0.5%.
  highp float ax=max(0.,P.y+cameraPosition.y)*.00086;
  mediump float altitude=float(1./(1.+ax+.5*ax*ax));
  highp float depth=max(dist-60.,0.)*density*haze;
  // Salt haze pools in the lowlands and clears above the coastal massifs.
  if(weather.x>.2){
    highp float layer=1.-smoothstep(35.,470.,max(0.,P.y+cameraPosition.y)*.5);
    depth*=mix(.68,1.43,layer);
  }
  mediump float fog=1.-exp(-pow(float(depth),1.37)*moisture*(.73+.34*altitude));
  bool cloudView=cameraPosition.y>1550.-650.*weather.x && P.y<2370.-130.*weather.x;
  if(!cloudView&&fog<.002)return grading>.5?grade(color):color;
  mediump vec3 dir=vec3(delta/max(.01,dist));
  mediump vec3 atm=horizon(dir);
  mediump float sunDot=max(0.,dot(dir,vec3(sunDir)));mediump float sun2=sunDot*sunDot;mediump float sun4=sun2*sun2;
  mediump vec3 composite=mix(color,atm,fog);
  if(cloudView){
    float transmission;
    composite=throughClouds(delta/dist,min(dist,27000.),composite,atm,28,transmission);
  }
  if(grading>.5)composite=grade(composite);
  mediump vec3 glow=horizonGlow(max(0.,dir.y));
  glow+=vec3(.087,.066,.036)*(sun4*sun4*sunDot)*day*(1.-weather.x);
  return composite+glow*fog;
}
// Four overlapping bilinear comparison footprints, padded at atlas seams.
mediump float softSun(highp vec3 q){
  highp vec2 d=vec2(.65/4096.,.65/3072.);
  return .25*(texture(shadowMapRio,q+vec3(d,0.))+texture(shadowMapRio,q-vec3(d,0.))
             +texture(shadowMapRio,q+vec3(d.x,-d.y,0.))+texture(shadowMapRio,q+vec3(-d.x,d.y,0.)));
}
mediump float occult(highp vec3 pos,mediump vec3 normal){
  if(bias<=0.||reflecting>.5)return 1.;
  // Offset receivers in shadow texels. Perpendicular surfaces need only a
  // depth epsilon, grazing ones need room for the hardware PCF footprint.
  mediump float facing=clamp(dot(normal,vec3(sunDir)),0.,1.);
  mediump float slope=sqrt(max(0.,1.-facing*facing));
  highp vec3 q=(sunVP*vec4(pos+vec3(normal)*bias*(.14+1.14*slope),1.)).xyz*.5+.5;
  highp float edge=max(abs(q.x-.5),abs(q.y-.5));
  if(edge>=.5||q.z<=0.||q.z>=1.)return 1.;
  q.z-=(.026+bias*(.16+.29*slope))/17970.;
  if(textureSize(shadowMapRio,0).x==4096){
    q.x*=.75;
    mediump float lit=mix(softSun(q),1.,smoothstep(.42,.499,edge));
    highp vec3 m=(actorVP*vec4(pos+vec3(normal)*(.012+.084*slope),1.)).xyz*.5+.5;
    highp float rim=max(abs(m.x-.5),abs(m.y-.5));
    if(rim<.496&&m.z>0.&&m.z<1.){
      m.xy=m.xy*vec2(.25,1./3.)+vec2(.75,0.);
      m.z-=(.018+.035*slope)/600.;
      lit=min(lit,mix(softSun(m),1.,smoothstep(.39,.496,rim)));
    }
    return lit;
  }
  // WebGL2 linear comparison filtering interpolates four depth tests.
  return mix(texture(shadowMapRio,q),1.,smoothstep(.42,.5,edge));
}
mediump float cloudShadow(){
  highp float layer=1550.-650.*weather.x+.37*(820.+520.*weather.x);
  if(sunDir.y<=.06||weather.x>.85||P.y>=layer)return 1.;
  highp vec3 offset=P-cameraPosition;
  highp float d2=dot(offset,offset);
  if(d2>=3240000.)return 1.;
  mediump float fade=(1.-smoothstep(810000.,3240000.,d2))*smoothstep(.06,.28,sunDir.y);
  highp vec2 uv=(P.xz+sunDir.xz*((layer-P.y)/sunDir.y))*.00013+cloudWind();
  mediump float cover=cloudDensity(uv,.37,1.4,false);
  return 1.-.46*cover*fade;
}
// Architectural glazing. The detailed and distant passes share the same
// Fresnel response. Use display-space squared radiance before the final grade.
// Alpha carries the remaining screen-space reflection weight, not opacity.
vec4 windowGlass(vec3 base, vec3 normal, vec3 viewRay, float dist, float coverage,
                 float coating, float shadow){
  vec3 ray=reflect(viewRay,normal);
  float edge=1.-clamp(abs(dot(viewRay,normal)),0.,1.);
  float edge2=edge*edge;
  float fresnel=mix(.105+.245*coating,.89,edge2*edge2*edge);
  vec3 sky=skySample(ray)+horizonGlow(max(0.,ray.y));
  // Project onto the same wind advected cloud layer used for sunlight.
  // One filtered density slice avoids a volumetric march per window.
  if(ray.y>.035&&dist<750.&&day>.01){
    float layer=1550.-650.*weather.x+.37*(820.+520.*weather.x);
    float reach=max(0.,layer-P.y)/ray.y;
    vec2 uv=(P.xz+ray.xz*reach)*.00013+cloudWind();
    float cloud=cloudDensity(uv,.37,1.55+1.8*smoothstep(80.,750.,dist),false);
    float weight=smoothstep(.035,.17,ray.y)*(1.-smoothstep(340.,750.,dist));
    vec3 white=mix(vec3(.98,.972,.957),vec3(1.,.709,.516),warmth);
    sky=mix(sky,white*day*(1.-.46*weather.x),weight*cloud*.87);
  }
  vec3 ground=mix(vec3(.046,.064,.094),vec3(.315,.344,.345),day);
  vec3 environment=mix(ground,sky,smoothstep(-.19,.105,ray.y));
  #ifndef DISTANT
  environment=streetReflection(ray,normal,dist,environment,true);
  #endif
  float sun=max(0.,dot(ray,sunDir));
  if(sun>.96){
    float intensity=day*shadow*(1.-weather.x)*cloudShadow();
    environment+=vec3(1.,.884,.694)*intensity*(.42*pow(sun,126.)+2.6*pow(sun,1750.));
  }
  environment*=mix(vec3(.966,.99,1.),vec3(.739,.923,1.),coating);
  float amount=coverage*fresnel;
  return vec4(sqrt(mix(base*base,environment*environment,amount)),coverage*(.105+.46*fresnel));
}
mediump vec3 surfaceLight(mediump vec3 base,mediump vec3 normal,mediump float shadow,mediump vec4 lux,out highp float sun){
  mediump vec3 sd=vec3(sunDir);
  mediump float facing=clamp(.5+.5*normal.y,.0,1.);
  mediump float wall=1.-abs(normal.y);
  mediump vec3 indirect=mix(groundFill,skyFill,facing);
  mediump float ground=0.;
  mediump vec3 transfer=vec3(0.);
  if(streetUV.z>.1){
    // Offset wall receivers into their visible half-space. Keep filtering
    // inside the lower half of the atlas, including at tile boundaries.
    highp vec2 uv=(P.xz-streetUV.xy+normal.xz*1.36*wall)/streetUV.z+.5;
    highp float rim=max(abs(uv.x-.5),abs(uv.y-.5));
    if(rim<.497){
      highp vec4 localGI=textureLod(urbanProbe,vec2(uv.x,.5+.5*uv.y),0.);
      highp float y=localGI.a*34.;
      ground=1.-smoothstep(2.5,12.,abs(P.y-y*y));
      transfer=localGI.rgb*ground*(1.-smoothstep(.4,.497,rim));
    }
  }
  mediump float canyon=lux.a*ground*day;
  indirect*=1.-canyon*vec3(.46,.49,.54);
  // Convert display-referred rig values to squared energy for a single
  // coloured diffuse bounce. A smaller share reaches upward-facing ground.
  mediump vec3 incoming=skyFill*skyFill+beamColor*beamColor*(.48-.31*weather.x);
  mediump float receive=.22+.61*wall+.28*max(0.,-normal.y);
  indirect=sqrt(max(vec3(0.),indirect*indirect+incoming*transfer*receive*day));
  mediump float wrap=clamp((dot(normal,sd)+.058)/1.058,.0,1.);
  mediump vec3 light=indirect;
  sun=0.;
  if(beamColor.r*wrap*shadow>.001){
    sun=shadow*cloudShadow();
    light+=beamColor*wrap*sun;
  }
  highp vec3 localDelta=P-cameraPosition;
  if(streetUV.z>.1&&dot(localDelta,localDelta)<83521.){
    // Occlusion is strongest where a foot, tyre or wall meets the ground.
    // Preserve albedo on upright receivers and avoid a dark band on roofs.
    mediump float contact=lux.b*ground*(.52+.48*max(0.,normal.y));
    light*=1.-contact*mix(.43,.60,day*(1.-weather.x*.5));
    mediump float dark=afterDark();
    if(dark>.001){
      // Downward luminaires favour the road. Let the two colour channels
      // overlap without clipping pale walls to saturated yellow or white.
      mediump float strength=.95+.46*max(0.,normal.y);
      mediump vec3 pools=lampColor(lux.rgb)*strength/(1.+.31*min(lux.r,lux.g));
      light+=dark*(ground*pools+beams(P)*1.88);
    }
  }
  return base*light;
}
// Poly Haven tangent XY, perceptual roughness, cavity AO. The tile order
// matches scripts/surface_maps.py. Evaluate gradients before wrapping UVs.
uniform sampler2D surfaceAtlas;
const float TAR=0., PAVER=1., PLASTER=2., BRICK=3., TILE=4., CLAY=5.;
const float STONE=6., SAND=7., TURF=8., BARK=9.;
vec2 surfaceGrad(vec4 mapping,inout vec3 n,vec2 dx,vec2 dy,vec3 px,vec3 py){
  vec2 uv=mapping.xy;
  float footprint=max(dot(dx,dx),dot(dy,dy))*495616.;
  // Stop before mip footprints can extend beyond the 32 texel border.
  float weight=mapping.w*(1.-smoothstep(144.,900.,footprint));
  if(weight<=.001)return vec2(.76,1.);
  vec2 cell=vec2(mod(mapping.z,5.),floor(mapping.z*.2));
  vec2 coord=(cell*768.+32.+704.*fract(uv))/vec2(3840.,1536.);
  vec4 data=textureLod(surfaceAtlas,coord,.5*log2(max(1.,footprint)));
  // Cotangent frame handles sloping terrain, rotated roofs and mirrored UVs.
  vec3 a=cross(py,n),b=cross(n,px);
  vec3 t=a*dx.x+b*dy.x,bt=a*dx.y+b*dy.y;
  float scale=inversesqrt(max(1.e-20,max(dot(t,t),dot(bt,bt))));
  vec2 xy=(data.rg*2.-1.)*weight;
  n=normalize(n*sqrt(max(.12,1.-dot(xy,xy)))+(t*xy.x+bt*xy.y)*scale);
  return mix(vec2(.76,1.),data.ba,weight);
}
vec2 surfaceDetail(vec4 mapping,inout vec3 n){
  return surfaceGrad(mapping,n,dFdx(mapping.xy),dFdy(mapping.xy),dFdx(P-cameraPosition),dFdy(P-cameraPosition));
}
// GGX with height-correlated Smith visibility. The existing light rig and
// albedo are display-referred, so combine reflected energies in gamma-2 linear space.
vec3 materialLight(vec3 base,vec3 n,float shadow,vec4 lux,float rough,float metal,float amount){
  float sun;
  vec3 diffuse=surfaceLight(base,n,shadow,lux,sun);
  if(amount<.001)return diffuse;
  vec3 v=normalize(cameraPosition-P);
  float nv=clamp(dot(n,v),.035,1.);
  float nl=max(dot(n,sunDir),0.);
  float r=clamp(rough,.15,.98);
  vec3 f0=mix(vec3(.04),clamp(base*base,.0,1.),metal);
  vec3 reflected=vec3(0.);
  if(sun*nl>.001){
    vec3 h=normalize(sunDir+v+vec3(.00001));
    float nh=clamp(dot(n,h),0.,1.);
    float a2=r*r*r*r;
    float den=1.+nh*nh*(a2-1.);
    float vis=.5/max(.0001,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
    vec3 f=f0+(1.-f0)*pow(clamp(1.-dot(v,h),0.,1.),5.);
    vec3 key=beamColor*sun;
    reflected=key*key*f*(nl*a2*vis/(den*den));
    reflected/=1.+reflected;
  }
  // Lamp pools have no directional data. Use their local colour as a
  // broad reflection, modulated by the perturbed normal and surface finish.
  if(day<.95&&streetUV.z>.1){
    vec3 pool=lampColor(lux.rgb)*afterDark();
    reflected+=pool*pool*f0*(.2+.8*max(0.,n.y))*(1.-.82*r);
  }
  vec3 env=mix(groundFill,skyFill,smoothstep(-.42,.6,reflect(-v,n).y));
  vec3 grazing=f0+(max(vec3(1.-r),f0)-f0)*pow(1.-nv,5.);
  reflected+=env*env*grazing*(1.-.74*r)*(1.-.63*lux.a);
  vec3 energy=diffuse*diffuse*(1.-metal)*(1.-f0)+reflected;
  return mix(diffuse,sqrt(max(energy,vec3(0.))),clamp(amount,0.,1.));
}
mediump vec3 lit(mediump vec3 base,mediump vec3 normal,mediump float shadow){
  float sun;
  return surfaceLight(base,normal,shadow,radialLight(P),sun);
}`
export const sky =
  atmosphere +
  /*glsl*/ `
void main(){
  vec3 ray=normalize(P-cameraPosition);
  float elev=max(0.,ray.y);
  float toward=max(0.,dot(ray,sunDir));
  vec3 air=skySample(ray);
  float moisture=weather.x;
  vec3 sunColor=mix(vec3(1.,.969,.905),vec3(1.,.486,.195),warmth);
  float transmittance;
  // Thin ice clouds ride faster upper winds, well above the trade cumulus.
  // Stretch the noise across the wind and warp it into fine filaments.
  vec3 upper=air;
  float ice=0.;
  if(elev>.045 && moisture<1.){
    vec2 q=ray.xz*((8800.-cameraPosition.y)/elev)*.000023
           +cameraPosition.xz*.000023+skySeconds*vec2(-.00051,.00006);
    vec2 shear=textureLod(noiseTex,q,1.8).rg;
    vec2 streak=vec2(q.x*.61,q.y*3.8+.21*shear.x+.17*q.x);
    float fibre=textureLod(noiseTex,streak,1.+3.*(1.-smoothstep(.05,.32,elev))).g;
    ice=.34*smoothstep(.47,.85,.53*shear.y+.47*fibre)*smoothstep(.045,.31,elev)*(1.-moisture);
    vec3 iceLight=mix(vec3(.15,.19,.28),sunColor*(.89+.25*toward),smoothstep(-.105,.04,sunDir.y));
    upper=mix(air,iceLight,ice);
  }
  vec3 color=throughClouds(ray,27000.,upper,air,reflecting>.5?12:32,transmittance);
  transmittance*=1.-ice;
  float coverage=1.-transmittance;
  // Grade the dome like the scene; twilight, stars and the sun disc added
  // below stay ungraded emissives, matching lamp sprites and rain.
  if(grading>.5)color=grade(color);
  color+=horizonGlow(elev);
  // Stable stars, attenuated by cloud cover and humidity.
  if(day<.46&&elev>.04){
    vec2 grid=ray.xz/(ray.y+1.)*340.;
    float seed=fract(sin(dot(floor(grid),vec2(.748,27.234)))*4828.);
    vec2 spot=fract(grid)-.5;
    color+=(1.-moisture)*(1.-coverage)*smoothstep(.04,.4,elev)*(.46-day)*step(.994,seed)*(1.-smoothstep(.0,.26,length(spot)));
  }
  if(moonDir.y>-.015&&day<.92&&elev>0.){
    vec3 off=ray-moonDir;
    float angle=length(off);
    float phase=.5-.5*dot(sunDir,moonDir);
    float clear=(1.-coverage)*(1.-moisture)*(1.-day)*smoothstep(0.,.066,elev);
    color+=vec3(.188,.26,.415)*clear*phase*exp(-angle*13.);
    if(angle<.007){
      vec3 tangent=off/.00455;
      vec3 sphere=tangent-moonDir*sqrt(max(0.,1.-dot(tangent,tangent)));
      float limb=1.-smoothstep(.00355,.0057,angle);
      float light=smoothstep(-.08,.065,dot(sphere,sunDir));
      color+=clear*limb*vec3(.914,.921,.856)*(.061+.939*light);
    }
  }
  float separation=length(sunDir-ray);
  float pixel=max(.00045,.55*fwidth(separation));
  float disk=1.-smoothstep(.00465-pixel,.00465+pixel,separation);
  float veil=(1.-moisture)*transmittance*smoothstep(-.013,.033,sunDir.y);
  float glow=.042*exp(-120.*separation*separation)+.22*exp(-850.*separation*separation);
  color+=veil*sunColor*glow;
  color=mix(color,vec3(1.,.993,.913)*(1.+2.8*wideRange),veil*disk);
  gl_FragColor=vec4(color,1.);
}`
export const earth =
  atmosphere +
  /*glsl*/ `
uniform sampler2D atlas;
uniform sampler2D cliffMap;
uniform sampler2D sand;
uniform sampler2D grass;
uniform sampler2D meadow;
uniform vec2 meadowOrigin;
uniform sampler2D paving;
uniform sampler2D cutMap;
uniform vec3 cut;
uniform sampler2D leaves;
uniform sampler2D tileColor;
uniform sampler2D streets;
uniform vec2 corner;
uniform float detail;
uniform float roads;
uniform float showRoads;
uniform float imagery;
uniform float isOuter;
// The green channel below the deck mask indexes a compact table of local
// playing surfaces. Evaluate markings on the terrain itself to avoid z fighting.
uniform vec4 fieldFrames[88];
uniform vec4 bayFrames[40];
float courtLine(float d,float aa,float w){
 return (1.-smoothstep(max(0.,w-aa),w+aa,abs(d)))*min(1.,w/aa);
}
vec3 playingSurface(int id,vec3 under,vec3 grain,float aa){
 vec4 f=fieldFrames[id*2], metrics=fieldFrames[id*2+1];
 vec2 axis=f.zw, v=P.xz-f.xy;
 vec2 local=vec2(dot(v,axis),dot(v,vec2(-axis.y,axis.x)));
 vec2 size=metrics.xy;
 if(size.x<=0. || size.y<=0.)return under;
 vec2 q=abs(local)/size;
 if(max(q.x,q.y)>.5)return under;
 float sport=metrics.z,material=metrics.w;
 vec3 col;
 if(material<.5){
   float bands=sin(local.x/size.x*37.6991);
   col=vec3(.235,.441,.208)*(.94+.053*smoothstep(-.06,.06,bands));
 }else if(material<1.5){
   col=mix(vec3(.81,.711,.551),under,.32);
 }else if(material<2.5){
   col=vec3(.655,.345,.212);
 }else if(material<3.5){
   col=vec3(.377,.412,.42);
 }else if(material<4.5){
   col=vec3(.125,.39,.31);
 }else{
   col=vec3(.151,.398,.437);
 }
 vec2 halfSize=size*.48;
 bool tennis=sport==2.;
 if(tennis)halfSize=min(halfSize,vec2(11.885,5.485));
 vec2 p=abs(local), edge=halfSize-p;
 float stroke=clamp(.0023*size.y,.04,.072);
 float line=courtLine(min(edge.x,edge.y),aa,stroke);
 if(tennis){
   if(min(edge.x,edge.y)>0.){
     if(material==4.)col=vec3(.176,.394,.537);
     line=max(line,courtLine(p.y-.75*halfSize.y,aa,.038));
     float service=halfSize.x*.538;
     if(p.y<.75*halfSize.y)line=max(line,courtLine(p.x-service,aa,.038));
     if(p.x<service)line=max(line,courtLine(p.y,aa,.038));
   }
 }else if(sport==3.){
   vec2 b=p/halfSize*vec2(14.,7.5);
   float dist=length(b-vec2(12.425,0.));
   float mark=min(abs(length(b)-1.8),b.x);
   mark=min(mark,abs(length(b-vec2(8.2,0.))-1.8));
   mark=min(mark,abs(max(8.2-b.x,b.y-2.45)));
   mark=min(mark,b.x>12.4?abs(b.y-6.6):abs(dist-6.6));
   if(min(edge.x,edge.y)>0.){
     if(dist>6.6|| (b.x>8.2&&b.y<2.45))col=mix(col,vec3(.68,.284,.153),.73);
     line=max(line,courtLine(mark,aa*15./size.y,.055));
   }
 }else if(sport==4.||sport==5.){
   if(edge.y>0.&&sport==4.)line=max(line,courtLine(p.x-halfSize.x*.333,aa,.053));
 }else if(min(edge.x,edge.y)>0.){
   float mid=min(halfSize.x*.185,halfSize.y*.32);
   float mark=min(p.x,abs(length(p)-mid));
   mark=min(mark,abs(max(edge.x-halfSize.x*.317,p.y-halfSize.y*.598)));
   if(size.x>46.)mark=min(mark,abs(max(edge.x-halfSize.x*.105,p.y-halfSize.y*.272)));
   vec2 penalty=vec2(edge.x-halfSize.x*.21,p.y);
   if(edge.x>halfSize.x*.317)mark=min(mark,abs(length(penalty)-mid));
   mark=min(mark,abs(length(edge)-min(1.,mid*.17)));
   line=max(line,courtLine(mark,aa,stroke));
   line=max(line,courtLine(length(penalty),aa,stroke*2.));
 }
 vec3 chalk=sport==5.?vec3(.055,.17,.49):vec3(.945,.934,.862);
 col=mix(col,chalk,line*.966);
 return col*(.79+grain.g*.47)*(1.-weather.y*.13);
}

// Accumulate in one common frame. Gradients come from continuous world
// coordinates before material selection, including on a three-way boundary.
void terrainLayer(vec4 mapping,float weight,vec2 dx,vec2 dy,vec3 px,vec3 py,vec3 basis,
                  inout vec3 normalSum,inout vec2 material){
  if(weight<.001)return;
  vec3 n=basis;
  material+=weight*surfaceGrad(mapping,n,dx,dy,px,py);
  normalSum+=weight*n;
}
void main(){
  if(P.y<0.05)discard;
  int field=-1;
  float lotMask=0.;
  float aaField=clamp(max(fwidth(P.x),fwidth(P.z))*.52,.004,.54);
  vec2 groundUV=(P.xz-cut.xy)/max(1.,cut.z)+.5;
  if(cut.z>0.&&all(greaterThan(groundUV,vec2(0.)))&&all(lessThan(groundUV,vec2(1.)))){
    vec3 mask=texture2D(cutMap,groundUV).rgb;
    if(mask.g>.01 && mask.g<.32){
      ivec2 cell=ivec2(groundUV*vec2(textureSize(cutMap,0)));
      field=int(floor(texelFetch(cutMap,cell,0).g*255.+.5))-12;
      // A row edge blends into asphalt through every intermediate green
      // value. Never allocate any of those values to a different material.
      if(field>=48 && field<70)lotMask=smoothstep(.092,.222,mask.g);
      if(field==-5)lotMask=smoothstep(.012,.027,mask.g);
    }
    // Keep a narrow overlap beneath the raised walk. The bilinear
    // transition otherwise cuts through the outside of convex corners
    // and exposes the sea plane behind the retaining face.
    if(mask.r>.76 || (mask.b>.001 && P.y<mask.b*255.))discard;
  }
  vec2 uv=(P.xz-corner)/2000.;
  vec2 region=P.xz/vec2(80000.,48000.)+.5;
  vec3 a=vec3(0.);
  if(isOuter<=.5)a=detail>.5?texture2D(tileColor,vec2(uv.x,1.-uv.y)).rgb:texture2D(atlas,vec2(region.x,1.-region.y)).rgb;
  vec3 norm=normalize(N);
  vec2 st=P.xz+vec2(.57,.7)*P.y;
  vec4 micro=texture2D(noiseTex,st*.009);
  vec4 large=texture2D(noiseTex,st*.0015);
  float green=smoothstep(.004,.084,a.g-a.r);
  if(isOuter>.5){
    vec3 farColor=texture2D(atlas,P.xz/vec2(176000.,-144000.)+.5).rgb;
    float gain=clamp((.54-farColor.g)*.24,0.,.136);
    a=farColor*.86+gain+vec3(.027,.033,.028);
    green=smoothstep(.002,.066,a.g-a.r);
  }
  a=mix(mix(vec3(.64,.65,.59),vec3(.25,.48,.28),green),a,imagery);
  float rough=large.a*.45+micro.a*.55-.5;
  float ridge=smoothstep(.32,.62,1.-norm.y+large.a*.23);
  float rock=max(ridge,smoothstep(.28,.57,1.-norm.y)*(1.-green)*.86);
  rock=max(rock,(1.-smoothstep(5.,16.,P.y))*smoothstep(.10,.26,1.-norm.y));
  vec2 cliff=P.xz*.0028+P.y*vec2(.0009,.00072);
  // Granite only enters through mix(...,rock) below; on flat urban/beach
  // fragments rock==0 and both noise fetches are pure waste.
  vec4 stone=vec4(.5);
  vec3 granite=vec3(.4);
  if(rock>.001){
    stone=texture2D(noiseTex,cliff);
    granite=mix(vec3(.22,.205,.188),vec3(.59,.545,.495),stone.g+.4*(stone.a-.5));
    granite*=.76+.43*texture2D(noiseTex,cliff*4.).g+rough*.52+micro.a*.18;
  }
  vec3 plant=mix(vec3(.075,.13,.085),vec3(.28,.39,.20),large.g*.65+micro.b*.35);
  a=mix(a,plant,green*.72);
  a*=1.+rough*(.27+green*.99);
  float leaf=green*(1.-rock);
  vec3 canopy=vec3(.5);
  if(leaf>.001){
  canopy=texture2D(leaves,(P.xz+P.y*vec2(.49,.32)+large.rg*5.)/175.).rgb;
  vec3 sub=texture2D(leaves,(P.xz+P.y*vec2(-.39,.18))/89.).rgb;
  a*=mix(1.,.38+canopy.b*.87+sub.b*.24,leaf);
  }
  a=mix(a,granite*(.78+.34*stone.a),rock);
  float beach=smoothstep(.55,.72,a.g)*smoothstep(.025,.078,a.r-a.g);
  float cliffDetail=smoothstep(.21,.64,rock);
  if(cliffDetail>.001){
  vec2 rockUV=vec2(dot(P.xz,vec2(.85,.46))*.005,P.y*.0048+P.x*.00089);
  float runoff=texture2D(noiseTex,rockUV*vec2(1.42,.224)+stone.ga*.017).g;
  float strata=texture2D(noiseTex,rockUV*vec2(.46,1.08)).b;
  a*=1.+cliffDetail*(.289*(runoff-.52)+.19*(strata-.5));
  }
  a=mix(a,vec3(.96,.836,.64)*(1.+rough*.13),beach*.89);
  norm=normalize(norm+vec3(canopy.r-.5,0.,canopy.g-.5)*leaf*1.6);
  float camDist=length(cameraPosition-P);
  // Break up classification boundaries with local aggregate. The same
  // blend factors drive albedo, tangent details, roughness and cavity AO.
  float mottling=(micro.g-.5)*.93+(large.b-.5)*.39;
  green=clamp(green+mottling*green*(1.-green),0.,1.);
  beach=clamp(beach+mottling*beach*(1.-beach),0.,1.);
  rock=clamp(rock+(stone.g-.5)*rock*(1.-rock),0.,1.);
  float turf=0.;
  if(cut.z>0.&&camDist<58.&&isOuter<.5){
    vec2 plot=(P.xz-meadowOrigin+1.)/256.;
    if(all(greaterThan(plot,vec2(0.)))&&all(lessThan(plot,vec2(1.)))){
      float coverValue=texture2D(meadow,plot).r;
      turf=smoothstep(.035,.305,coverValue)*(1.-smoothstep(38.,58.,camDist));
      green=mix(green,1.,turf);
      beach*=1.-turf;
    }
  }
  float nearFade=1.-smoothstep(120.,6200.,camDist);
  if(nearFade>0.){
    if(rock>.001){
    vec3 crag=texture2D(cliffMap,cliff*4.).rgb;
    a*=mix(vec3(1.),.62+crag*1.8,rock*nearFade);
    }
    float groundDetail=1.-smoothstep(70.,460.,camDist);
    if(groundDetail>0.){
      vec2 tex=P.xz*.27;
      // green is spatially coherent; fetch only the side that contributes.
      vec3 floorColor=green<.001?texture2D(paving,tex).rgb*.9
        :green>.999?texture2D(grass,tex*.58).rgb*vec3(.82,.98,.72)
        :mix(texture2D(paving,tex).rgb*.9,texture2D(grass,tex*.58).rgb*vec3(.82,.98,.72),green);
      if(turf>.001){
        // Interleaved patches of growth and exposed, drier thatch.
        vec3 patchColor=texture2D(grass,mat2(.68,-.71,.71,.68)*tex*1.37).rgb;
        vec3 castTint=mix(vec3(.86,1.09,.64),vec3(1.04,.91,.67),smoothstep(.39,.71,micro.r));
        float fibres=texture2D(leaves,P.xz*.437).a;
        vec3 thatch=mix(floorColor,patchColor*castTint,.44)*(.84+.31*micro.b);
        thatch*=vec3(.85,1.02,.84)*(.67+.72*fibres);
        floorColor=mix(floorColor,thatch,turf);
      }
      floorColor*=1.-weather.y*(.24-.11*micro.g);
      if(beach>.001){
      vec3 beachSand=texture2D(sand,tex).rgb;
      floorColor=mix(floorColor,beachSand*vec3(1.77,1.77,1.80),beach);
      }
      a=mix(a,floorColor,groundDetail*(1.-rock)*.91);
    }
  }
  float cover=0.;
  vec4 overlay=vec4(0.);
  float route=0.;
  if(roads>.5 && showRoads>.5){
    route=texture2D(streets,uv).r;
    // Fade satellite-scale markings where the full street mesh is active.
    if(cut.z>0.)route*=smoothstep(265.,350.,length(P.xz-cut.xy));
    vec3 pavement=mix(vec3(.42,.425,.41),vec3(.66,.64,.56),smoothstep(.885,.989,route));
    a=mix(a,pavement,smoothstep(.04,.57,route)*.89);
  }
  norm=normalize(norm+(micro.abg-.5)*(.09+.8*green+.73*rock));
  if(field>=0 && field<44){
    vec3 paint=playingSurface(field,a,texture2D(noiseTex,P.xz*.55).rgb,aaField);
    a=mix(a,paint,1.-smoothstep(200.,255.,camDist));
  }
  if(lotMask>0.){
    bool gravel=field==-5;
    cover=lotMask*(1.-smoothstep(190.,262.,camDist));
    vec3 grain=texture2D(noiseTex,P.xz*.42).rgb;
    vec3 lot=gravel ? vec3(.53,.455,.353) : vec3(.317,.324,.329);
    lot*=.58+.31*micro.r+.29*large.g+.26*grain.r;
    if(field>=50){
      int row=(field-50)*2;
      vec4 frame=bayFrames[row];
      vec2 bounds=bayFrames[row+1].xy;
      vec2 rel=P.xz-frame.xy;
      float u=dot(rel,frame.zw);
      float v=dot(rel,vec2(-frame.w,frame.z))*bounds.y;
      if(abs(u)<bounds.x+.07 && abs(v)<2.6){
        float t=mod(u+bounds.x,2.6)-1.3;
        float wear=clamp(.44+.77*grain.g-.35*micro.g,.2,1.);
        float line=courtLine(abs(t)-1.3,aaField,.056);
        float head=courtLine(v-2.44,aaField,.064);
        float cap=courtLine(v+2.39,aaField,.057)*smoothstep(.93,1.05,abs(t));
        float oil=1.-smoothstep(.04,.77,length(vec2(t,(v-.94)*.79))+.45*(grain.b-.5));
        lot*=1.-.29*oil-.12*courtLine(abs(t)-.77,aaField,.19);
        lot=mix(lot,vec3(.95,.914,.805),wear*max(max(line,cap),head));
      }
    }
    a=mix(a,lot,cover);
    norm=normalize(mix(norm,normalize(N)+(micro.abg-.5)*.07,cover));
    overlay=vec4(P.xz*.22,gravel?SAND:TAR,.83);
  }
  // Praça Mauá. Follow the existing terrain surface so that the pale
  // stone and dark concentric inlays never intersect trams or footpaths.
  if(abs(P.x-26589.)<112.&&abs(P.z+2815.)<102.&&P.y>.24&&P.y<6.){
    vec2 p=P.xz-vec2(26585.6,-2814.7);
    vec2 q=vec2(dot(p,vec2(.9334,.3587)),dot(p,vec2(-.3587,.9334)));
    float path=max(abs(q.x-63.)-38.,abs(q.y+66.)-42.);
    float square=max(abs(q.x)-59.,abs(q.y+13.)-64.);
    float mask=1.-smoothstep(-.65,.0,min(square,path));
    vec2 seam=abs(fract(q*vec2(.66,.89))-.5);
    float ring=length(p);
    float band=1.-smoothstep(.08,.165,min(abs(ring-10.48),abs(ring-13.17)));
    vec3 stone=vec3(.822,.796,.735)*(.77+.4*texture2D(paving,q*.21).g);
    stone*=1.-.29*smoothstep(.483,.499,max(seam.x,seam.y))*(1.-smoothstep(15.,80.,camDist));
    if(mask>.001){overlay=vec4(q*.21,PAVER,.72);cover=mask;}
    a=mix(a,stone*(1.-.56*band)*(1.-.21*weather.y),mask);
  }
  float fadePBR=1.-smoothstep(100.,420.,camDist);
  float groundShadow=occult(P,norm);
  vec3 px=dFdx(P-cameraPosition),py=dFdy(P-cameraPosition);
  vec2 ra=vec2(.76,1.);
  if(fadePBR>.001){
    vec3 sum=vec3(0.);
    ra=vec2(0.);
    float soil=(1.-cover)*(1.-rock);
    float land=soil*(1.-beach);
    terrainLayer(vec4(P.xz*.27,PAVER,.82*fadePBR),land*(1.-green),px.xz*.27,py.xz*.27,px,py,norm,sum,ra);
    terrainLayer(vec4(P.xz*.1566,TURF,.68*fadePBR),land*green,px.xz*.1566,py.xz*.1566,px,py,norm,sum,ra);
    terrainLayer(vec4(P.xz*.27,SAND,.62*fadePBR),soil*beach,px.xz*.27,py.xz*.27,px,py,norm,sum,ra);
    vec2 slope=vec2(.0036,.00288);
    terrainLayer(vec4(cliff*4.,STONE,.84*fadePBR),rock*(1.-cover),
                 px.xz*.0112+px.y*slope,py.xz*.0112+py.y*slope,px,py,norm,sum,ra);
    if(cover>.001){
      mat2 axes=overlay.z==PAVER?mat2(.9334,-.3587,.3587,.9334)*.21:mat2(.22);
      overlay.w*=fadePBR;
      terrainLayer(overlay,cover,axes*px.xz,axes*py.xz,px,py,norm,sum,ra);
    }
    norm=normalize(sum);
  }
  vec3 result=materialLight(a,norm,groundShadow,radialLight(P),ra.x-.36*weather.y,0.,fadePBR)*mix(1.,ra.y,.54);
  result+=vec3(.99,.58,.245)*route*.67*(1.-day);
  gl_FragColor=vec4(aerial(result),1.);
}`
export const facade =
  atmosphere +
  /*glsl*/ `
flat in vec2 direction;
flat in vec2 wallStart;
flat in float variant;
flat in float profile;
uniform sampler2D cutMap;
uniform vec3 cut;
uniform sampler2D wall;
uniform sampler2D tiles;
uniform sampler2D brick;
uniform sampler2D terracotta;
float hash(vec2 x){vec3 p=fract(x.xyx*vec3(.1031,.1030,.0973));p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
uniform sampler2D apartments;
uniform sampler2D shopRooms;
uniform sampler2D shopAlt;
${fixtureBox}
// All dimensions are in metres. Each window has a stable fit-out. The
// cell contains only the far wall, never a view pasted on the glass.
vec3 roomArt(float id, vec2 q, float lod){
  vec2 cell=vec2(mod(id,4.),3.-mod(floor(id*.25),4.));
  float gap=.021+.003*exp2(lod);
  vec2 uv=(cell+clamp(q,gap,1.-gap))*.25;
  if(id<16.)return textureLod(apartments,uv,lod).rgb;
  return id<32.?textureLod(shopRooms,uv,lod).rgb:textureLod(shopAlt,uv,lod).rgb;
}
vec3 insetRoom(vec2 uv, vec2 size, vec3 ray, float seed, bool shop, bool office, float dist){
  vec4 plan=fract(seed*vec4(97.73,53.17,29.89,71.39));
  float choice=fract(seed*13.81);
  float id=floor(choice*12.);
  if(profile==1.||profile==5.||profile==6.)id=floor(choice*8.);
  if(profile==3.||profile==4.||profile>=14.)id=4.+floor(choice*8.);
  if(profile==7.)id=3.+floor(choice*5.);
  if(office)id=choice<.67?12.:13.;
  if(profile==10.)id=choice<.66?14.:12.;
  if(shop)id=plan.w<(office?.78:.24)?15.:16.+floor(choice*32.);
  // Use the same handedness as the shop quads. Signs read left to right.
  uv.x=1.-uv.x;
  ray.x=-ray.x;
  float depth=(shop?2.37:1.69)+plan.z*1.49;
  vec3 origin=vec3(uv*size,0.);
  vec3 inv=mix(vec3(-1.),vec3(1.),step(vec3(0.),ray))/max(vec3(.0001),abs(ray));
  vec3 endT=(mix(vec3(0.),vec3(size,depth),step(vec3(0.),ray))-origin)*inv;
  float t=min(endT.x,min(endT.y,endT.z));
  vec3 p=origin+ray*t;
  float lod=clamp(log2(1.+dist*.112),0.,3.);
  vec3 finish=mix(vec3(.48,.253,.139),vec3(.12,.306,.324),plan.x);
  vec3 light=mix(vec3(1.06,.885,.74),vec3(.928,.993,1.04),plan.w);
  float side=plan.x>.5?1.:-1.;
  float width=size.x*(.28+plan.w*.27);
  float x=size.x*.5+side*((size.x-width)*.5-.12);
  float z=.53+plan.y*.69;
  float h=(shop?.87:.58)+.23*plan.z;
  float visibility=1.-smoothstep(39.,57.,dist);
  bool merchandise=shop&&id>=16.&&plan.y<.69;
  bool openDesk=!merchandise&&(office||plan.w<.35);
  if(merchandise)h+=.33*plan.x;
  vec3 room;
  if(t==endT.z){
    vec2 q=p.xy/size;
    if(!shop && plan.x>.52)q.x=1.-q.x;
    q=mix(q,vec2(plan.y,.48),.18*plan.z);
    room=roomArt(id,q,lod)*(.73+.27*smoothstep(0.,.19,min(p.x,size.x-p.x)));
  }else if(t==endT.y){
    vec2 grid=p.xz;
    if(ray.y<0.){
      bool wood=!shop&&plan.y<.55;
      vec2 cell=abs(fract(grid*(wood?vec2(5.5,.76):vec2(1.8)))-.5);
      float seam=smoothstep(.47,.5,max(cell.x,cell.y));
      vec3 floorTone=wood?vec3(.47,.29,.178):vec3(.648,.63,.552);
      room=floorTone*(.62+.55*textureLod(noiseTex,grid*vec2(.8,.09),lod).g-.14*seam);
      room=mix(room,roomArt(id,vec2(p.x/size.x,.18+.27*(depth-p.z)),3.),.19);
      vec2 base=abs(grid-vec2(x,z))-vec2(width*.5,.251);
      room*=1.-(openDesk?.33:.65)*visibility*exp(-length(max(base,vec2(0.)))*6.);
      room*=.55+.45*smoothstep(0.,.41,min(min(p.x,size.x-p.x),depth-p.z));
    }else{
      vec2 spot=fract(grid/vec2(size.x*.5,1.45))-.5;
      float r=length(spot);
      room=light*(.48+.18*exp(-r*r*13.)+.79*(1.-smoothstep(.043,.087,r)));
      room*=.76+.24*smoothstep(.0,.22,min(p.x,size.x-p.x));
    }
  }else{
    vec2 q=vec2(ray.x<0.?1.-p.z/depth:p.z/depth,p.y/size.y);
    // Furnish the returns independently so a side view never duplicates the far wall.
    float decor=fract(plan.y+step(0.,ray.x)*.47);
    room=mix(finish,vec3(.837,.797,.733),smoothstep(.288,.299,q.y));
    if(p.y<.11||size.y-p.y<.083)room=finish*.8;
    if((shop&&id>=16.)||decor<.32){
      vec2 inset=abs(q-vec2(.5,.47))-vec2(.383,.342);
      if(max(inset.x,inset.y)<0.){
        // Crop to product stock or book spines, with shelf lips and uprights.
        vec2 art=vec2(.04+.21*q.x,.24+.51*q.y);
        if(!shop||id==15.)art=vec2(.064+.39*q.x,.332+.61*q.y);
        else if(ray.x>0.)art.x=1.-art.x;
        room=roomArt(shop&&id>=16.?id:6.,art,lod);
        vec2 cell=fract((q-vec2(.117,.128))*vec2(5.22,7.31));
        room*=.97-.49*cell.y;
        if(cell.y<.082||cell.x<.037)room=finish*1.29;
      }
    }else if(decor<.58){
      // Reeded wardrobe doors, a small brass pull and a recessed toe kick.
      vec2 delta=abs(q-vec2(.5,.43));
      if(delta.x<.32&&delta.y<.398){
        float slat=fract(p.z*13.);
        room=mix(finish,vec3(.555,.361,.221),.58)*(.65+.39*slat);
        if(delta.x<.035&&abs(q.y-.384)<.052)room=vec3(.849,.691,.432);
        if(delta.x<.006||q.y<.074)room*=.38;
      }
    }else{
      vec2 art=(q-vec2(.5,.574))*vec2(1.8,2.36);
      float edge=max(abs(art.x),abs(art.y));
      if(edge<.5){
        vec2 center=decor<.78?vec2(.473,.601):vec2(.614,.65);
        vec2 crop=decor<.78?vec2(.472,.35):vec2(.326,.263);
        room=edge>.466?vec3(.164,.116,.091):edge>.421?vec3(.914,.899,.829):
             roomArt(decor<.78?13.:11.,center+art*crop,lod);
      }
    }
    room*=(.58+.33*smoothstep(.0,.51,p.z))*(.64+.36*smoothstep(0.,.19,depth-p.z));
  }
  // A freestanding console or writing desk with a separate lit shade.
  // Occlusion uses the nearest positive intersection, including end caps.
  if(dist<57.&&size.y>1.83){
    float fade=visibility;
    vec3 n;
    float halfH=openDesk?.039:h*.5;
    if(openDesk){
      // Continuous side supports leave a clear line of sight below the top.
      for(int j=0;j<2;j++){
        float leg=x+(float(j)-.5)*(width-.096);
        float d=fixtureBoxHit(origin,inv,vec3(leg,h*.5,z),vec3(.033,h*.5,.219),n);
        if(d<t){t=d;room=mix(room,finish*(.67+.31*abs(n.z)),fade);}
      }
    }
    float hit=fixtureBoxHit(origin,inv,vec3(x,h-halfH,z),vec3(width*.5,halfH,.251),n);
    if(hit<t){
      t=hit;
      vec3 a=origin+t*ray;
      vec3 face=finish*(.81+.19*abs(n.z));
      float grain=textureLod(noiseTex,vec2(a.x+a.z,a.y*12.),lod).g;
      face*=.73+.54*grain;
      if(openDesk||a.y>h-.049)face=vec3(.738,.61,.441)*(.75+.25*n.y);
      else if(a.y<.088)face*=.33;
      else if(merchandise&&n.z<-.5){
        float u=(a.x-x)/width+.5;
        float row=fract(a.y/h*3.);
        face=roomArt(id,vec2(.044+u*.426,.143+.47*a.y/h),lod);
        face*=.71+.36*(1.-row);
        if(row<.076||u<.022||u>.978)face=mix(finish,vec3(.74),.42);
      }
      else if(n.z<-.5){
        vec2 drawer=fract(vec2((a.x-x)/width*2.,a.y/h*3.)+vec2(0.,.02))-.5;
        if(plan.x<.42){
          drawer.x=fract((a.x-x)/width*3.)-.5;
          drawer.y=a.y/h-.5;
          face*=.72+.27*fract(a.x*21.);
        }
        face*=1.-.41*smoothstep(.455,.494,max(abs(drawer.x),abs(drawer.y)));
        if(abs(drawer.x)<.149&&abs(drawer.y-.18)<.037)face=vec3(.815,.733,.586);
      }
      room=mix(room,face,fade);
    }
    if(!merchandise&&(plan.z>.42||office)){
      // Different silhouettes for monitors, table lamps and shop displays.
      bool screen=office||(shop&&plan.x>.58)||id==0.;
      float radius=screen?.28:.147;
      float top=h+(screen?.32:.419);
      float stand=fixtureBoxHit(origin,inv,vec3(x,(top+h)*.5,z),vec3(.027,(top-h)*.5,.032),n);
      if(stand<t){t=stand;room=mix(room,vec3(.174,.132,.094),fade);}
      float shade=fixtureBoxHit(origin,inv,vec3(x,top,z),vec3(radius,.147,screen?.04:radius),n);
      if(shade<t){
        vec2 a=(origin+ray*shade).xy-vec2(x,top);
        vec3 surface=light*(1.01-.27*abs(n.x)-a.y);
        if(screen){
          surface=vec3(.076,.088,.097);
          if(n.z<-.5&&abs(a.x)<.262&&abs(a.y)<.13){
            surface=vec3(.091,.236,.347)+vec3(.067,.177,.26)*(.54+a.x+a.y);
            if(a.x<-.16||a.y>.102)surface=vec3(.65,.721,.774);
            else if(fract(a.y*38.)<.45&&a.x<.15+.1*sin(floor(a.y*38.)*3.3))surface+=.29;
          }
        }
        room=mix(room,surface,fade);
      }
    }
  }
  return room*light*(.87+.22*plan.y);
}
void main(){
  vec3 norm=normalize(cross(dFdx(P),dFdy(P)));
  float h=dim.x;
  float kind=dim.z;
  #ifdef INFRASTRUCTURE
  // Green is the footprint of active street-level bridge strips. Suppress
  // just the approximate aerial deck here, preserving the separate piers.
  if(abs(kind-5.25)<.01&&cut.z>0.&&norm.y>.6){
    vec2 uv=(P.xz-cut.xy)/cut.z+.5;
    if(all(greaterThan(uv,vec2(0.)))&&all(lessThan(uv,vec2(1.)))&&texture2D(cutMap,uv).g>.35)discard;
  }
  float dist=length(cameraPosition-P);
  float close=1.-smoothstep(150.,800.,dist);
  vec3 color;
  vec4 concreteMap=vec4(0.);
    color=kind>7.5?vec3(.22,.42,.49):kind>6.5?vec3(.16):kind>5.5?vec3(.94,.94,.88):vec3(.60,.605,.585);
    if(kind<5.51 && close>.0){
      // Formwork seams, aggregate, rain streaks and salt deposits on viaducts.
      vec2 plane=abs(norm.y)>.68?P.xz:vec2(dot(P.xz,vec2(norm.z,-norm.x)),P.y);
      vec2 joints=abs(fract(plane/vec2(2.44,1.22))-.5);
      concreteMap=vec4(plane*.35,PLASTER,.84*(1.-smoothstep(85.,245.,dist)));
      vec3 concrete=texture2D(wall,plane*.35).rgb;
      float weep=texture2D(noiseTex,plane*vec2(.31,.021)).r;
      float seam=1.-smoothstep(.002,.01+min(.1,dist*.00023),min(joints.x,joints.y));
      color*=mix(vec3(1.),(.64+.72*concrete)*(.9+.23*weep)*(1.-.16*seam),close);
      color*=1.-.247*(1.-smoothstep(.1,2.4,P.y));
    }
  float bridgeShadow=occult(P,norm);
  vec2 ra=surfaceDetail(concreteMap,norm);
  color=materialLight(color,norm,bridgeShadow,radialLight(P),ra.x-.28*weather.y,0.,concreteMap.w);
  gl_FragColor=vec4(aerial(color*mix(1.,ra.y,.6)),1.);
  #else
  float v=variant;
  float style=floor(v*11.);
  vec3 paint=mix(vec3(.87,.81,.675),vec3(1.,1.,.965),v);
  vec3 trim=vec3(.385,.505,.498);
  if(style<1.){paint=vec3(.956,.81,.655);trim=vec3(.62,.249,.162);}
  else if(style<2.){paint=vec3(.64,.698,.732);trim=vec3(.825,.824,.804);}
  else if(style<3.){paint=vec3(.861,.893,.824);trim=vec3(.168,.345,.342);}
  else if(style<4.){paint=vec3(.959,.943,.912);trim=vec3(.243,.282,.30);}
  else if(style<5.){paint=vec3(.885,.758,.647);trim=vec3(.89,.88,.796);}
  else if(style<6.){paint=vec3(.78,.825,.826);trim=vec3(.182,.266,.352);}
  else if(style<7.){paint=vec3(.837,.837,.803);trim=vec3(.612,.54,.43);}
  else if(style<8.){paint=vec3(.965,.942,.87);trim=vec3(.585,.427,.31);}
  else if(style<9.){paint=vec3(.918,.914,.86);trim=vec3(.407,.503,.548);}
  else if(style<10.){paint=vec3(.72,.778,.77);trim=vec3(.832,.855,.871);}
  else{paint=vec3(.91,.852,.755);trim=vec3(.362,.32,.29);}
  // Local tendencies only. Surveyed dimensions always control the shape.
  float form=mod(floor(v*513.+.5)-1.,8.);
  bool raw=form==${Form.infill}.;
  bool tiled=form==${Form.tiled}.;
  bool conjunto=form==${Form.conjunto}.;
  bool oldQuarter=form==${Form.sobrado}.;
  bool ribbon=form==${Form.ribbon}.;
  bool curtainWall=form==${Form.glass}.;
  bool varanda=form==${Form.varanda}.;
  bool laje=(profile==1.||raw)&&h<17.&&!conjunto;
  bool house=tiled||form==0.&&(profile==0.||profile==5.||profile==6.||profile==11.||profile==7.)&&h<11.5;
  bool shed=profile==8.||profile==13.;
  bool beach=(profile==3.||profile==4.||profile==12.||profile>=14.)&&h>8.;
  bool school=profile==10.;
  bool lowRise=h<11.5;
  float materialSeed=fract(v*76.516);
  if(lowRise||oldQuarter){
    vec3 limewash=mix(vec3(.929,.724,.437),vec3(.909,.505,.359),materialSeed);
    if(materialSeed>.52)limewash=mix(vec3(.358,.634,.672),vec3(.688,.835,.654),materialSeed);
    if(style==3.||style==4.||style==7.||style==9.)paint=mix(paint,limewash,oldQuarter?.88:.69);
    if(oldQuarter)trim=vec3(.961,.935,.818);
  }
  float story=max(h,.1)/max(1.,floor(h/(laje?2.78:3.12)+.5));
  // Upper additions can be unfinished above a rendered ground floor.
  float layer=hash(vec2(floor(dim.y/story),floor(v*513.)));
  bool masonry=laje&&!tiled&&(raw?(layer>.31||dim.y>story&&materialSeed<.52):layer>.76);
  if(laje){
    trim=vec3(.586,.558,.496);
    if(masonry)paint=mix(vec3(.564,.267,.164),vec3(.817,.445,.285),fract(v*34.1));
    else if(style==1.||style==6.)paint=mix(vec3(.18,.517,.695),vec3(.655,.822,.679),materialSeed);
    else if(style==4.)paint=vec3(.946,.714,.303);
  }
  if(shed){paint=mix(vec3(.593,.653,.677),vec3(.846,.827,.736),v); trim=mix(vec3(.153,.324,.423),vec3(.55,.279,.18),step(.8,v));}
  if(school){paint=vec3(.87,.859,.799);trim=vec3(.169,.335,.534);}
  if(beach)paint=mix(paint,vec3(.958,.954,.922),profile==4.?.67:.38);
  if(tiled){
    paint=mix(paint,mix(vec3(.198,.477,.733),vec3(.869,.314,.178),step(.55,v)),.64);
    trim=mix(vec3(.115,.235,.417),vec3(.926,.877,.768),step(.39,materialSeed));
  }
  if(oldQuarter){
    paint=mix(vec3(.93,.807,.583),vec3(.599,.751,.719),materialSeed);
    trim=vec3(.983,.932,.819);
  }
  if(conjunto){
    paint=mix(vec3(.914,.824,.548),vec3(.641,.789,.74),materialSeed);
    trim=vec3(.935,.921,.87);
  }
  if(ribbon||varanda)paint=mix(paint,vec3(.968,.956,.903),.62);
  if(beach&&profile==14.){
    // Copacabana and Leme. Sun-aged mosaic facings, darker ceramic bands.
    paint=mix(paint,mix(vec3(.75,.816,.771),vec3(.953,.854,.713),v),.56);
    trim=mix(vec3(.203,.359,.349),vec3(.473,.326,.227),step(.62,materialSeed));
  }
  if(beach&&profile==15.){
    paint=mix(paint,vec3(.938,.925,.872),.63);
    trim=mix(vec3(.152,.281,.265),vec3(.428,.337,.27),step(.67,v));
  }
  if(curtainWall)trim=mix(vec3(.091,.268,.407),vec3(.183,.209,.214),materialSeed);
  vec3 color=paint;
  float dist=length(cameraPosition-P);
  #ifdef DISTANT
  const float close=0.;
  #else
  float close=1.-smoothstep(150.,800.,dist);
  #endif
  vec3 reflections=vec3(0.);
  float glassAmount=0.;
  float coating=0.;
  vec3 windowNormal=norm;
  if(kind<4.){
    if(length(direction)<.001){
      norm=kind>2.5?normalize(cross(dFdx(N),dFdy(N)))*mat3(viewMatrix):vec3(0.,1.,0.);
    }
    else{
      // The prepared rings are consistently wound, including courtyards.
      norm=normalize(vec3(direction.y,0.,-direction.x));
    }
  }
  float shadow=occult(P,norm);
  vec4 mapping=vec4(0.);
  float metalness=0.;
  float glow=0.;
  vec3 transmitted=vec3(0.);
  if(abs(norm.y)>.72){
    bool clay=kind>2.5||varanda&&profile==4.&&v<.44||!shed&&!laje&&(h<13.||oldQuarter)&&v<(profile==6.||profile==7.?.76:.53)&&kind<1.5;
    bool metal=shed||(!laje&&!clay&&(kind>1.5||v>.85));
    vec2 roofGrid=(materialSeed<.5?P.xz:P.zx);
    if(kind>2.5)roofGrid.y+=P.y*.2;
    vec3 roof=mix(vec3(.50,.48,.45),vec3(.911,.898,.829),materialSeed);
    if(laje)roof=mix(vec3(.452,.429,.397),vec3(.727,.682,.616),v);
    if(clay)roof=mix(vec3(.508,.261,.175),vec3(.833,.534,.366),materialSeed);
    if(metal)roof=mix(vec3(.406,.465,.498),vec3(.81,.818,.81),materialSeed);
    float dirt=texture2D(noiseTex,P.xz*.034).a;
    color=roof*(.816+.346*dirt);
    if(close>0.){
      vec2 uv=roofGrid*(clay?.293:.19);
      mapping=vec4(uv,clay?CLAY:PLASTER,metal?.24:.94);
      metalness=metal?.56:0.;
      vec3 grain=clay?texture2D(terracotta,uv).rgb:texture2D(wall,uv).rgb;
      float runoff=texture2D(noiseTex,roofGrid*vec2(.21,.062)).b;
      vec2 st=roofGrid*vec2(metal?2.3:.292,.24);
      vec2 line=abs(fract(st)-.5);
      vec2 aa=max(fwidth(st),vec2(.002));
      vec2 seam=(1.-smoothstep(vec2(.008),.026+aa,line))*(1.-smoothstep(vec2(.03),vec2(.54),aa));
      float ridge=clay?1.:1.-max(seam.x,seam.y)*(metal?.278:.126);
      vec3 tex=clay?.638+.92*grain:.763+.624*grain;
      color*=mix(vec3(1.),tex*(.871+runoff*.21)*ridge,close);
      // Corrugated roof laps, translucent shed skylights and mottled
      // clay courses. Filter by footprint to avoid shimmer in flight.
      if(clay){
        vec2 course=roofGrid*vec2(5.35,3.44);
        vec2 fade=1.-smoothstep(vec2(.14),vec2(.56),fwidth(course));
        color*=1.+close*(.119*cos(course.x*6.283)*fade.x-.188*smoothstep(.79,.98,fract(course.y))*fade.y);
      }else if(shed){
        vec2 roofCell=abs(fract(roofGrid/vec2(7.4,4.28))-.5);
        float lightStrip=(1.-smoothstep(.066,.079,roofCell.x))*(1.-smoothstep(.43,.47,roofCell.y));
        color=mix(color,vec3(.756,.835,.849),lightStrip*.68*close);
      }else if(laje){
        float repair=hash(floor(roofGrid*vec2(.33,.21)));
        color*=1.+(repair-.5)*.182*close;
      }
      if(weather.y>.001){
        float wet=weather.y*close*smoothstep(.16,.71,dirt*.69+runoff*.31);
        color*=1.-.28*wet;
        vec3 roofRay=normalize(P-cameraPosition);
        float sheen=clamp(1.+roofRay.y,.0,1.);sheen*=sheen*sheen;
        reflections=skySample(reflect(roofRay,norm))*(.092+.41*sheen);
        glassAmount=wet*(clay?.46:.94);
      }
    }
  }else{
    vec2 tangent=normalize(direction);
    float x=dot(P.xz-wallStart,tangent);
    float run=length(direction)*.1;
    float spacing=curtainWall?1.67:ribbon?1.48:conjunto?3.15:oldQuarter?2.74:varanda?3.21:2.32+fract(v*38.)*1.36;
    if(beach&&profile==14.)spacing=ribbon?1.42:2.39;
    if(beach&&profile==15.)spacing=varanda?3.84:1.94;
    if(laje)spacing=1.97+materialSeed*.94;
    if(shed)spacing=4.8;
    float floorHt=shed?h:story;
    // Street meshes own shop displays. Reserve automatic storefronts
    // for commercial cores, including in the distant building pass.
    bool groundFloor=dim.y<floorHt&&h>2.4&&!shed&&!school;
    bool store=groundFloor&&(profile==9.||profile==2.&&v<.62);
    bool podium=groundFloor&&!store&&!house&&!laje&&!oldQuarter&&h>=6.1;
    float bays=max(1.,floor(run/(store?2.441:spacing)+.5));
    vec2 span=vec2(max(.65,run/bays),max(.65,floorHt));
    vec2 q=vec2(x,dim.y)/span;
    // Small offsets stay inside the bay instead of wrapping cut windows
    // onto the next corner. Alternate short infill walls are left blind.
    if(laje&&!store)q.x+=(layer-.5)*.155;
    float baySeed=hash(floor(q)+floor(wallStart*.37)+floor(v*511.));
    bool sealed=!store&&raw&&baySeed<.237;
    bool blank=run<1.24||sealed||(!store&&laje&&run<4.55&&layer<.17);
    if(shed)q.y-=.292;
    float aa=clamp(max(length(dFdx(q)),length(dFdy(q)))*.635,.003,1.);
    vec2 m=abs(fract(q)-.5);
    vec2 rect=1.-smoothstep(vec2(.28,.24)-aa*.5,vec2(.28,.24)+aa*.5,m);
    float win=mix(rect.x*rect.y,.32,aa);
    float strip=1.-smoothstep(.056,.09+aa*.15,m.y);
    if(curtainWall||ribbon)win=mix(win,1.-smoothstep(ribbon?.19:.32,ribbon?.28:.46,m.y),.9);
    if(beach&&profile==15.&&varanda)
      win=mix(win,(1.-smoothstep(.394,.429+aa,m.x))*(1.-smoothstep(.346,.378+aa,m.y)),.89);
    if(conjunto)win*=.66;
    if(podium)win*=.21;
    if(blank)win=0.;
    // Two bays share a single shop volume. Keep individual window mullions.
    vec2 roomGrid=store?vec2(q.x*.5,q.y):q;
    float room=hash(floor(roomGrid)+floor(wallStart*.39)+vec2(floor(v*4093.),floor(materialSeed*719.)+profile*29.));
    vec3 glass=mix(vec3(.134,.205,.234),vec3(.535,.601,.614),room*.64+v*.3);
    win*=smoothstep(-.08,.08,dim.y);
    // Carry the low-detail opening through the LOD crossfade, including
    // the DISTANT shader where close is constant zero.
    glassAmount=win*(1.-close);
    coating=curtainWall?.94:ribbon?.68:store?.19:.18+.22*v;
    color=mix(paint,glass,win);
    color*=.935+.065*strip;
    color*=.62+.38*smoothstep(-1.,min(12.,h*.87),dim.y);
    glow=win*step(store?.34:.69,room)*(1.-day);
    if(close>0.){
      vec2 wallUV=vec2(x,P.y)*.3;
      bool ceramic=tiled||!laje&&!shed&&!conjunto&&(style==2.||style==8.||style==10.||beach||school);
      vec3 surface=ceramic?texture2D(tiles,wallUV).rgb*3.4:
        (style==0.&&h<18.&&!laje&&!shed?texture2D(brick,wallUV*.7).rgb*1.57:texture2D(wall,wallUV).rgb*1.9);
      vec3 plaster=paint*(.38+surface*.62);
      float age=texture2D(noiseTex,wallUV*vec2(.13,.023)).b;
      plaster*=.87+age*.21;
      float patina=1.-smoothstep(18.,115.,dist);
      if(patina>0.){
        // Small vitreous pastilhas are common on apartment towers in Zona Sul.
        bool tesserae=ceramic&&h>8.;
        vec2 grain=vec2(x,P.y)*(tesserae?16.:2.7);
        vec2 tile=abs(fract(grain)-.5);
        float mortar=smoothstep(.443,.493,max(tile.x,tile.y));
        float fine=1.-smoothstep(.18,.79,max(fwidth(grain.x),fwidth(grain.y)));
        float shift=fract(sin(dot(floor(grain),vec2(17.781,6.018)))*612.73);
        if(tesserae){
          vec3 glaze=plaster*(.871+.228*shift);
          glaze=mix(glaze,vec3(.54,.551,.51),mortar*.69);
          plaster=mix(plaster,glaze,fine*patina);
        }else{
          float sunBleach=smoothstep(.41,.85,age)*(.17+.12*norm.x);
          plaster=mix(plaster,vec3(.865,.789,.633),sunBleach*patina);
        }
      }
      if(laje){
        // Staggered ceramic infill between reinforced concrete posts. The
        // exposed band belongs to each slab, including later additions.
        if(masonry){
          vec2 block=vec2(x*3.42,dim.y*5.);
          block.x+=.5*mod(floor(block.y),2.);
          float filterWidth=max(aa*12.,.023);
          vec2 grout=smoothstep(vec2(.46-filterWidth),vec2(.49+filterWidth),abs(fract(block)-.5));
          vec3 brickTone=plaster*(.85+.287*hash(floor(block)));
          brickTone=mix(brickTone,trim,max(grout.x,grout.y)*.86);
          plaster=mix(plaster,brickTone,1.-smoothstep(.15,.8,filterWidth));
        }
        float slab=smoothstep(.447,.472+aa*.35,m.y);
        float post=smoothstep(.444,.472+aa*.36,abs(fract(x/span.x)-.5));
        if(!masonry&&!tiled){
          // Uneven render wearing away to the red block below.
          float edge=texture2D(noiseTex,vec2(x,dim.y)*.41).a;
          float spall=smoothstep(.596,.697,edge*.53+age*.34+.26*slab);
          plaster=mix(plaster,vec3(.59,.352,.24)*(.713+.52*edge),spall*patina);
        }
        plaster=mix(plaster,trim*(.828+.241*age),max(slab,post*float(masonry)));
      }else if(shed){
        float corrugation=.92+.08*cos(x*39.)*(1.-smoothstep(.003,.032,aa));
        plaster*=corrugation;
        plaster=mix(plaster,trim,smoothstep(.45,.47+aa,m.x));
      }else if(school||beach){
        float band=smoothstep(school?.33:.403,.447+aa*.13,m.y);
        plaster=mix(plaster,trim,band*.82);
      }else{
        if(style==4.||style==7.)plaster=mix(plaster,trim,.8*smoothstep(.39,.408+aa*.3,m.x));
        if(style==2.||style==8.||style==3.)plaster=mix(plaster,trim,.87*smoothstep(.394,.433+aa*.2,m.y));
      }
      if(!store&&beach&&profile>=14.){
        float band=profile==14.?abs(m.y-.342):abs(m.y-.443);
        float edge=1.-smoothstep(.024,.044+aa,band);
        plaster=mix(plaster,trim,edge*(profile==14.?.75:.48));
        if(profile==14.){
          float reveal=smoothstep(.451,.485+aa,m.x);
          plaster=mix(plaster,trim,.41*reveal);
        }
      }
      // Wind-driven rain accumulates under sills, and at the junction
      // between the ground and mineral finishes. Stop it at the glazing.
      if(patina>0.&&!curtainWall){
        vec2 flow=vec2(x*.81,dim.y*.042)+vec2(v,layer);
        vec3 streak=texture2D(noiseTex,flow).rgb;
        float ledge=(1.-smoothstep(.02,.34,abs(fract(q.y)-.183)))*smoothstep(.17,.274,m.x);
        float waterline=1.-smoothstep(.035,.57+.48*streak.g,dim.y);
        float stain=clamp(.61*waterline+.43*ledge+.27*weather.y,0.,1.)*smoothstep(.24,.74,streak.r);
        float exposed=profile==15.||profile==4.?.49:1.;
        plaster*=1.-vec3(.42,.366,.311)*stain*patina*exposed;
      }
      if(patina>0.&&!store){
        if(oldQuarter){
          // Painted timber shutters flank tall sash windows in sobrados.
          float panel=max(abs(m.x-.356)-.089,m.y-.351);
          float louver=q.y*38.;
          float slat=fract(louver)*(1.-smoothstep(.24,.86,fwidth(louver)));
          vec3 wood=mix(vec3(.127,.295,.257),vec3(.293,.168,.101),step(.5,v));
          float bevel=smoothstep(-.024,.0,panel);
          wood*=.67+slat*.49+bevel*.51;
          plaster=mix(plaster,wood,patina*(1.-smoothstep(-aa,aa,panel)));
        }else if((house||laje&&!masonry)&&materialSeed>.29&&dim.y<1.13){
          // Repeating two-tone azulejos below the street-facing windows.
          vec2 tile=vec2(x,dim.y)*4.95;
          vec2 cell=abs(fract(tile)-.5);
          float fade=1.-smoothstep(.14,.64,max(fwidth(tile.x),fwidth(tile.y)));
          float petal=abs(length(cell-.5)-.382);
          float joint=smoothstep(.459,.499,max(cell.x,cell.y));
          vec3 ink=mix(vec3(.09,.255,.432),vec3(.086,.382,.32),step(.64,materialSeed));
          vec3 glaze=mix(ink,vec3(.85,.834,.733),smoothstep(.045,.089,petal)*smoothstep(.064,.144,length(cell)));
          glaze=mix(glaze,vec3(.52,.53,.474),joint);
          plaster=mix(plaster,glaze,patina*fade*(.84+.15*age));
        }else if(beach&&(profile==3.||profile==14.)&&style>=5.){
          float flute=q.x*25.;
          float striation=cos(flute*6.283)*(1.-smoothstep(.13,.64,fwidth(flute)));
          plaster*=1.+.162*striation*patina*smoothstep(.412,.44,m.x);
        }
      }
      if(curtainWall){
        plaster=mix(trim,vec3(.109,.125,.132),.35+.31*step(.43,m.y));
      }else if(conjunto){
        // Alternating pale vertical spandrels on repeated walk-up blocks.
        float spine=1.-smoothstep(.206,.226+aa,m.x);
        plaster=mix(plaster,trim*(.842+.223*age),spine);
        plaster*=1.-.19*(1.-smoothstep(.006,.023+aa,abs(m.x-.225)));
        if(dim.y<.69)plaster*=.67;
      }else if(tiled){
        vec2 tile=abs(fract(vec2(x,dim.y)*(materialSeed<.52?6.65:10.))-.5);
        float glaze=1.-smoothstep(.011,.044,aa);
        float joint=smoothstep(.426,.48,max(tile.x,tile.y));
        plaster=mix(plaster,vec3(.733,.754,.73),glaze*joint*.53);
        plaster=mix(plaster,trim,.91*smoothstep(.44,.466+aa,m.y));
      }else if(ribbon||varanda){
        float apron=smoothstep(.243,.269+aa,m.y);
        plaster=mix(plaster,paint*(.838+.196*age),apron);
        plaster*=1.-smoothstep(.409,.46+aa,m.y)*(varanda?.28:.146);
      }
      if(oldQuarter&&!store){
        // Quoins, inset panels and dentils above the tall paired sash.
        float corner=min(x,run-x);
        float edge=1.-smoothstep(.24,.27,corner);
        float joint=smoothstep(.446,.495,abs(fract(dim.y*2.7)-.5));
        plaster=mix(plaster,trim*(.93-.31*joint),edge*patina);
        float crown=step(.89,fract(q.y))*step(.27,fract(x*3.7));
        plaster+=.088*crown*patina;
      }
      // Mildew streaks below sills and chalky bands at the top of the wall.
      float spill=texture2D(noiseTex,wallUV*vec2(1.62,.111)).a;
      plaster*=1.-(.18+.21*weather.y)*smoothstep(.473,.868,spill)*(1.-smoothstep(.0,.77,fract(q.y)));
      plaster*=1.-weather.y*(.047+.196*spill*(1.-smoothstep(0.,2.88,dim.y)));
      plaster*=1.-.15*(1.-smoothstep(.0,.418,h-dim.y));
      if(oldQuarter&&!store)plaster=mix(plaster,trim*(.92+.08*age),.77*smoothstep(.389,.42+aa,m.y));
      vec2 size=store?vec2(.445,.42):vec2(.32+.074*v,.273+.08*v);
      if(!store){
        if(curtainWall)size=vec2(.496,.431);
        else if(style==0.||style==4.)size=vec2(.258,.335);
        else if(style==6.||style==8.)size=vec2(.464,.246);
        else if(style==7.)size=vec2(.33,.397);
      }
      if(oldQuarter&&!store)size=vec2(.238,.354);
      if(laje&&!store)size=vec2(.229+.113*v,.208+.052*room);
      if(school||beach&&!store)size=vec2(.432,.255);
      if(!store){
        if(conjunto)size=vec2(.196,.214+.069*step(.46,room));
        if(curtainWall)size=vec2(.496,.442);
        if(ribbon)size=vec2(.498,.249);
        if(varanda)size=vec2(.432,.392);
        if(tiled)size=vec2(.346,.267);
        if(oldQuarter)size=vec2(.224,.359);
      }
      if(shed)size=vec2(.436,.097);
      if(sealed){
        vec2 face=abs(fract(q)-.5);
        float grille=step(.681,fract(q.y))*step(fract(q.y),.805)*step(face.x,.261);
        vec2 vent=abs(fract(vec2(q.x*10.,.5+(fract(q.y)-.742)*8.))-.5);
        float voidMask=1.-smoothstep(.21,.41,max(vent.x,vent.y));
        plaster=mix(plaster,mix(trim,vec3(.143,.115,.102),voidMask),grille*patina);
      }
      if(podium){
        // High ventilation slots and a washable masonry base on ungated bays.
        size=vec2(.268,.071);
        q.y-=.252;
        plaster=mix(plaster,trim,.22);
        plaster*=.69+.31*smoothstep(.28,.34,dim.y);
      }
      if(blank)size=vec2(-1.);
      vec2 coords=fract(q);
      float arch=0.;
      if(oldQuarter&&style>3.&&!store)arch=max(0.,coords.y-.67)*1.17;
      float frameEdge=max(length(vec2(m.x,arch))-size.x,m.y-size.y);
      float border=1.-smoothstep(-aa,aa,frameEdge);
      float pane=1.-smoothstep(-aa,aa,frameEdge+.035);
      float crossbar=1.-smoothstep(.007,.016+aa,min(m.x,abs(coords.y-.717)));
      if(curtainWall||ribbon)crossbar=0.;
      if(conjunto)crossbar=max(crossbar,1.-smoothstep(.009,.018+aa,abs(coords.y-.46)));
      if(oldQuarter&&!store){
        float radial=abs(abs(coords.x-.5)-max(0.,coords.y-.65));
        crossbar=max(crossbar,step(.65,coords.y)*(1.-smoothstep(.005,.013+aa,radial)));
      }
      if((house||laje||school)&&!store){
        float slats=1.-smoothstep(.05,.085+aa*12.,abs(fract(q.x*18.)-.5));
        crossbar=max(crossbar,slats*(1.-smoothstep(.008,.032,aa))*step(.42,room));
      }
      float recess=.45+.55*smoothstep(0.,.174,size.y+.5-coords.y);
      float reveal=(1.-border)*(1.-smoothstep(.004,.029+aa,frameEdge));
      if(oldQuarter&&!store){
        float surround=1.-smoothstep(.042,.054+aa,frameEdge);
        plaster=mix(plaster,trim*(.831+.159*smoothstep(.0,.027,frameEdge)),surround*patina);
      }
      plaster*=1.-.28*reveal;
      vec3 frame=mix(vec3(.824,.814,.766),vec3(.112,.129,.14),step(.45,v));
      if(oldQuarter)frame=mix(vec3(.24,.11,.066),vec3(.063,.276,.237),step(.51,v));
      vec3 ray=normalize(P-cameraPosition);
      float facing=max(.001,-dot(ray,norm));
      vec3 tint=mix(vec3(.042,.095,.117),vec3(.176,.241,.246),room);
      float detail=1.-smoothstep(41.,159.,dist);
      float drape=0.,blind=0.;
      if(detail>0.&&pane>.001&&!shed){
        vec3 localRay=vec3(dot(ray.xz,tangent),ray.y,facing);
        vec2 roomSize=store?vec2(span.x*2.,span.y):span;
        vec3 roomColor=insetRoom(fract(roomGrid),roomSize,localRay,room,store,curtainWall||profile==9.,dist);
        tint=mix(tint,roomColor*vec3(.864,.955,.987),detail);
        if(!store){
          float variation=fract(room*27.39);
          float curtain=step(.585,fract(room*18.17))*smoothstep(.046+variation*.203,.125+variation*.237,m.x);
          float folds=.71+.181*cos(q.x*66.)+.078*cos(q.x*142.);
          if(variation>.84){
            curtain=smoothstep(room*.81,room*.81+.013,coords.y);
            folds=.772+.12*cos(q.y*132.);
          }
          drape=curtain*detail;
          tint=mix(tint,mix(vec3(.743,.674,.523),vec3(.643,.736,.759),variation)*folds,drape);
        }
      }
      float edge=step(.937,coords.y);
      plaster*=.923+.077*edge;
      plaster*=.856+.144*smoothstep(.0,.166,coords.y);
      if(profile==4.&&beach&&!store){
        // Solar-control glazing and selectively lowered exterior blinds.
        tint=mix(tint,vec3(.051,.224,.21),.26);
        if(room>.58&&patina>0.){
          float slat=q.y*52.;
          float shutter=smoothstep(.34+.39*fract(room*24.),.36+.39*fract(room*24.),coords.y);
          float fold=cos(6.283*slat)*(1.-smoothstep(.14,.78,fwidth(slat)));
          blind=shutter*patina;
          tint=mix(tint,vec3(.723,.744,.711)*(.85+.147*fold),shutter*patina);
        }
      }
      if(curtainWall){
        tint=mix(tint,trim,.56)*(.83+.25*fract(room*17.));
        if(!store)tint*=.88+.12*smoothstep(.08,.16,coords.y);
      }
      if(store)tint+=vec3(.065,.036,.016)*step(.421,room);
      vec3 wallColor=mix(plaster,frame,border);
      float opening=pane*(1.-crossbar);
      glassAmount+=opening*(1.-blind)*close;
      wallColor=mix(wallColor,tint*recess,opening);
      float lamplit=step(store?.34:.69,room);
      // Room lighting carries the colour and contrast of the furnishings.
      glow=mix(glow,opening*lamplit*(1.-day)*(1.-detail)*.76,close);
      vec3 bulb=mix(vec3(1.23,.93,.7),vec3(.93,1.,1.076),fract(room*37.));
      transmitted=tint*detail*(bulb*lamplit*(1.-day)*mix(1.23,.63,drape)+.21*day);
      if(h<4.&&!house&&!laje&&!shed&&dim.y>h-.5){
        wallColor=mix(vec3(.9,.86,.798),vec3(.133,.344,.37),step(.25,v));
        glassAmount=0.;
        glow=0.;
      }
      if(dim.y<.06){
        vec2 baseUV=vec2(x,P.y)*.74;
        float joint=step(.97,fract(P.y*2.64));
        wallColor=mix(vec3(.235,.218,.192),vec3(.63,.614,.564),texture2D(wall,baseUV).g);
        wallColor*=1.-.16*joint;
        glassAmount=0.;
        glow=0.;
      }
      color=mix(color,wallColor*mix(.59,1.,smoothstep(.0,1.72,dim.y)),close);
      // Small installation tilt and pane bow fade before a bay becomes subpixel.
      vec2 bow=(fract(q)-.5)*.009+vec2(room-.5,fract(room*19.)-.5)*.012;
      windowNormal=normalize(norm+(vec3(norm.z,0.,-norm.x)*bow.x+vec3(0.,bow.y,0.))*detail);
      bool masonry=style==0.&&h<18.&&!laje&&!shed&&!ceramic;
      mapping=vec4(wallUV*(masonry?.7:1.),ceramic?TILE:masonry?BRICK:PLASTER,.92*(1.-glassAmount));
    }
  }
  vec4 lightField=radialLight(P);
  // Suppress ground-level contact shading on roofs and higher floors.
  lightField.ba*=1.-smoothstep(2.,11.,dim.y);
  float detailFade=1.-smoothstep(115.,345.,dist);
  mapping.w*=detailFade;
  vec2 ra=surfaceDetail(mapping,norm);
  float finish=mix(ra.x,.39,metalness*1.65)-weather.y*(abs(norm.y)>.72?.38:.16);
  color=materialLight(color,norm,shadow,lightField,finish,metalness,max(mapping.w,metalness*detailFade))*mix(1.,ra.y,.63);
  color+=vec3(.055,.053,.047)*day*smoothstep(.0,12.,h)*(1.-lightField.a);
  color+=(reflections*day+transmitted)*glassAmount;
  color+=glow*mix(vec3(1.34,.845,.465),vec3(.848,.984,1.122),step(.72,materialSeed));
  float sheen=.24*glassAmount;
  if(abs(norm.y)<=.72&&glassAmount>.001){
    vec4 pane=windowGlass(color,windowNormal,normalize(P-cameraPosition),dist,glassAmount,coating,shadow);
    color=pane.rgb;
    sheen=pane.a;
  }
  gl_FragColor=vec4(aerial(color),1.-sheen);
  #endif
}`
export const ocean =
  atmosphere +
  /*glsl*/ `
uniform sampler2D mirror;
uniform sampler2D shore;
uniform mat4 mirrorVP;
uniform float mirrorReady;
uniform vec4 skiff;
uniform float clock;
void main(){
  vec3 ray=normalize(P-cameraPosition);
  float dist=length(P-cameraPosition);
  vec2 uv=P.xz/vec2(80000.,48000.)+.5;
  float depth=texture2D(shore,vec2(uv.x,1.-uv.y)).r;
  if(depth<.001 && all(greaterThan(uv,vec2(0.))) && all(lessThan(uv,vec2(1.))) && distance(cameraPosition.xz,P.xz)<18.)discard;
  if(any(lessThan(uv,vec2(.0)))||any(greaterThan(uv,vec2(1.))))depth=1.;
  vec2 t=clock*vec2(.006,.004);
  vec4 n=texture2D(noiseTex,P.xz*vec2(.0013,.0024)+t*.43);
  vec4 n2=texture2D(noiseTex,P.xz*vec2(.005,.009)-t.yx);
  vec4 n3=texture2D(noiseTex,P.xz*vec2(.010,.026)+t*2.);
  vec2 ripples=(n.ga-.5)*.34+(n2.ba-.5)*.64+(n3.rg-.5)*.67;
  // The Atlantic has a longer swell than the sheltered lagoon and bay.
  float oceanExposure=clamp(smoothstep(3400.,5200.,P.z)*smoothstep(24400.,28200.,P.x)+smoothstep(7000.,8400.,P.z),0.,1.);
  vec2 crest=N.xz;
  ripples*=.68+.43*oceanExposure+.29*weather.z;
  // Fade subpixel capillary waves toward the horizon, retaining long swell.
  float chop=1.-smoothstep(120.,1750.,dist);
  ripples=mix((n.ga-.5)*.39+.21*ripples,ripples,chop);
  vec2 slope=crest+ripples*vec2(.13,.16);
  if(dist<135.){
    vec4 capillary=texture2D(noiseTex,vec2(.119*P.x+.053*P.z,.24*P.z-.038*P.x)+t.yx*3.);
    slope+=(capillary.ba-.5)*(.074+.035*weather.z)*(1.-smoothstep(25.,135.,dist));
  }
  vec3 normal=normalize(vec3(slope.x,1.,slope.y));
  vec3 r=reflect(ray,normal);
  float grazing=clamp(1.+dot(ray,normal),0.,1.);
  float g2=grazing*grazing;
  float fresnel=.0204+.9796*g2*g2*grazing;
  // Reflections Off (or a cold capture) uses the existing procedural
  // horizon, keeping water shading intact without sampling a stale FBO.
  vec3 reflected=horizon(r);
  if(mirrorReady>.5){
    vec4 projected=mirrorVP*vec4(P,1.);
    vec2 coord=projected.xy/max(.001,projected.w)*.5+.5;
    vec2 frameEdge=min(coord,1.-coord);
    float capture=step(.01,projected.w)*smoothstep(.0,.073,min(frameEdge.x,frameEdge.y));
    vec3 planar=texture2D(mirror,clamp(coord+slope*vec2(.136,.39),.003,.997)).rgb;
    reflected=mix(reflected,planar,capture);
  }
  float shelf=1.-smoothstep(.0,.43,depth+.04*(n.r-.5));
  // Smaller protected ripples and a greener attenuation in the inner bay.
  float openSea=oceanExposure;
  // Sunlight through the steep, thin windward faces of the swell.
  float transmission=smoothstep(.06,.43,P.y)*max(0.,dot(-ray,sunDir));
  vec3 deep=mix(vec3(.032,.237,.282),vec3(.016,.214,.353),openSea);
  vec3 shallows=mix(vec3(.107,.474,.438),vec3(.064,.587,.567),openSea);
  vec3 base=mix(deep,shallows,shelf);
  base=mix(base,vec3(.148,.254,.291),weather.x*.67);
  base+=vec3(.04,.28,.22)*transmission*(1.-weather.x);
  base+=vec3(.016,.054,.046)*P.y;
  base+=vec3(.031,.102,.118)*((n.r-.5)+ripples.r*.74)*(1.-smoothstep(6500.,22500.,dist));
  float sun=max(dot(r,sunDir),0.);
  vec3 lights=vec3(1.,.89,.63)*day*(.10*pow(sun,21.)+1.4*pow(sun,340.)+1.6*chop*pow(sun,1100.));
  float shadow=occult(P,vec3(.0,1.,.0));
  float foam=(1.-smoothstep(.025,.086,depth))*smoothstep(.29,.68,n2.a+n3.a*.20);
  foam+=smoothstep(.38,.68,P.y+.48*length(crest))*smoothstep(.29,.69,n3.g+.13*n2.a);
  float wave=depth*39.+clock*1.13+(n2.g-.5)*2.12;
  float breaker=smoothstep(.81,.995,sin(wave))*(1.-smoothstep(.06,.29,depth));
  foam+=breaker*openSea*smoothstep(.125,.73,n3.b)*.84;
  // Break up the glitter path. Away from the sun only whitecaps shine.
  float glitter=smoothstep(.56,.88,n3.a+abs(slope.y)*.46);
  lights+=vec3(1.,.93,.79)*glitter*day*pow(sun,37.)*1.65;
  vec2 rel=P.xz-skiff.xy;
  if(skiff.w>.5&&dot(rel,rel)<100.){
    vec2 side=vec2(cos(skiff.z),sin(skiff.z));
    vec2 local=vec2(abs(dot(rel,side)),dot(rel,vec2(-side.y,side.x)));
    float power=smoothstep(1.4,19.,skiff.w);
    float width=1.36-.39*max(0.,-local.y-1.1);
    float contact=length(max(vec2(local.x-width,abs(local.y)-3.44),0.));
    base*=.53+.47*smoothstep(.0,1.39,contact);
    float flow=smoothstep(-3.7,-1.,local.y)*(1.-smoothstep(2.3,5.1,local.y));
    float bow=1.-smoothstep(.07,.77,abs(local.x-width-.23-.16*local.y));
    float jets=(1.-smoothstep(.09,.71,abs(local.x-.43)))*smoothstep(3.,4.,local.y)*(1.-smoothstep(5.,8.8,local.y));
    foam+=power*(bow*flow+jets)*(.36+1.36*n3.b);
  }
  base=mix(base,vec3(.836,.948,.901),min(1.,foam*.9)*(1.-smoothstep(6500.,19500.,dist)));
  base*=mix(.68,1.,shadow)*(.25+.75*day);
  // Diffuse sky return on the wave faces, independent of planar capture.
  base+=day*vec3(.08,.134,.143)*clamp(dot(slope,vec2(.81,.59))+.19,0.,.56);
  vec3 col=mix(base,reflected,(.069+.87*fresnel)*(1.-.69*clamp(foam,0.,1.)));
  col+=lights*shadow*(1.-weather.x*.94)*(1.-smoothstep(4800.,21000.,dist));
  gl_FragColor=vec4(aerial(col),1.);
}`

// Seamless micro-normal and self-occlusion texture for forest and treetops.
// It changes only the shading of existing vegetation.
export function leafMap() {
  const w = 512
  const heights = new Float32Array(w * w)
  let seed = 1605
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  function lobe(cx: number, cy: number, r: number, h: number) {
    for (let j = -Math.ceil(r); j <= r; j++)
      for (let i = -Math.ceil(r); i <= r; i++) {
        if (i * i + j * j > r * r) continue
        const idx = ((Math.round(cy + j) + w) & 511) * w + ((Math.round(cx + i) + w) & 511)
        heights[idx] = Math.max(heights[idx], h + Math.sqrt(r * r - i * i - j * j) + random() * 0.95)
      }
  }
  for (let i = 0; i < 2048; i++) {
    const x = random() * w,
      y = random() * w,
      r = 4 + random() * 7,
      h = random() * 11
    lobe(x, y, r, h)
    for (let j = 0; j < 12; j++) {
      const angle = random() * 6.28,
        d = random() * r
      lobe(x + Math.cos(angle) * d, y + Math.sin(angle) * d, 1 + r * 0.34, h + r - d * 0.62 + random() * 2)
    }
  }
  const data = new Uint8Array(w * w * 4)
  for (let j = 0; j < w; j++)
    for (let i = 0; i < w; i++) {
      const idx = j * w + i
      const x = heights[j * w + ((i - 1) & 511)] - heights[j * w + ((i + 1) & 511)]
      const z = heights[((j - 1) & 511) * w + i] - heights[((j + 1) & 511) * w + i]
      const d = Math.hypot(x, z, 2.5)
      data.set([128 + (x * 127) / d, 128 + (z * 127) / d, Math.min(255, heights[idx] * 10), 255], idx * 4)
    }
  // A seamless mat of short, overlapping cuttings in the unused alpha
  // channel. No extra sampler for the terrain material on 16-unit GPUs.
  for (let i = 3; i < data.length; i += 4) data[i] = 62
  for (let blade = 0; blade < 27000; blade++) {
    const x = random() * w, z = random() * w, angle = random() * 6.283
    const dx = Math.cos(angle), dz = Math.sin(angle)
    const length = 4 + random() * 19, brightness = 84 + random() * 164
    for (let j = 0; j < length; j++) {
      const turn = j * j * .013
      const u = (Math.floor(x + dx * j - dz * turn) & 511)
      const v = (Math.floor(z + dz * j + dx * turn) & 511)
      data[(v * w + u) * 4 + 3] = brightness * (.61 + .39 * j / length)
    }
  }
  const tex = new T.DataTexture(data, w, w)
  tex.magFilter = T.LinearFilter
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.needsUpdate = true
  return tex
}
