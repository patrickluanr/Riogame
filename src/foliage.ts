import * as T from 'three'
import { rng } from './roads'
import { atmosphere } from './shaders'

// A cutout sheet for distant twigs, waxy leaves, fern-like leaflets and palms.
// Each quadrant has a transparent guard band to prevent bleeding between mipmaps.
function sprays() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1024
  const pen = canvas.getContext('2d')!
  const rand = rng(1738731)
  const pick = (a: number, b: number) => a + (b - a) * rand()
  function leaf(x: number, y: number, dx: number, dy: number, w: number, light: number) {
    const length = Math.hypot(dx, dy)
    const nx = (-dy * w) / length,
      nz = (dx * w) / length
    const bend = pick(-0.36, 0.38)
    // Red holds pigment, green modulates the veins, blue marks woody twigs.
    for (const sign of [-1, 1]) {
      pen.fillStyle = 'rgb(' + Math.round(light + sign * 11) + ',128,0)'
      pen.beginPath()
      pen.moveTo(x, y)
      pen.bezierCurveTo(
        x + dx * 0.14 + nx * sign,
        y + dy * 0.14 + nz * sign,
        x + dx * 0.58 + nx * (sign + bend),
        y + dy * 0.58 + nz * (sign + bend),
        x + dx,
        y + dy,
      )
      pen.quadraticCurveTo(x + dx * 0.55 + nx * bend, y + dy * 0.55 + nz * bend, x, y)
      pen.fill()
    }
    if (w < 6) return
    pen.lineWidth = 0.95
    pen.strokeStyle = 'rgba(238,200,0,.68)'
    pen.beginPath()
    pen.moveTo(x, y)
    pen.quadraticCurveTo(x + dx * 0.55 + nx * bend, y + dy * 0.55 + nz * bend, x + dx, y + dy)
    pen.stroke()
  }
  function line(x: number, y: number, u: number, v: number, thickness: number) {
    pen.strokeStyle = 'rgb(151,119,255)'
    pen.lineWidth = thickness
    pen.beginPath()
    pen.moveTo(x, y)
    pen.lineTo(u, v)
    pen.stroke()
  }
  for (let slot = 0; slot < 4; slot++) {
    pen.save()
    pen.translate((slot % 2) * 512, Math.floor(slot / 2) * 512)
    pen.beginPath()
    pen.rect(3, 3, 506, 506)
    pen.clip()
    if (slot === 3) {
      line(256, 4, 256, 502, 6)
      for (let j = 0; j < 53; j++)
        for (const side of [-1, 1]) {
          const t = j / 53
          const spread = (0.14 + 0.852 * Math.sin(t * Math.PI) ** 0.68) * pick(0.8, 1)
          const y = 13 + t * 470 + rand() * 3
          leaf(
            256,
            y,
            242 * side * spread,
            Math.min(501 - y, spread * pick(45, 81) + 15),
            pick(4.2, 7.6),
            pick(124, 218),
          )
        }
    } else {
      const fine = slot === 1
      const n = fine ? 13 : 9
      line(256, 2, 256, 457, 5.7)
      for (let j = 0; j < n; j++)
        for (const side of [-1, 1]) {
          const t = j / n
          const y = 17 + 394 * t + pick(0, 19)
          const dx = side * (183 - 107 * t * t) * pick(0.71, 1.03)
          const dy = pick(34, 87)
          line(256, y, 256 + dx, y + dy, 2.2)
          const count = fine ? 11 : 5
          for (let q = 0; q < count; q++)
            for (const s of [-1, 1]) {
              const f = q / count
              const x = 256 + dx * f,
                z = y + dy * f
              const len = (fine ? 44 : 72) * pick(0.63, 1.19)
              const angle = pick(0.55, 1.18) * s + 0.32
              leaf(
                x,
                z,
                Math.cos(angle) * len * side,
                Math.sin(angle) * len,
                (fine ? 5.6 : 16.4) * pick(0.66, 1.25),
                pick(123, 219),
              )
            }
          leaf(256 + dx, y + dy, side * 43, 16, 11, pick(147, 211))
          if (slot === 2 && rand() < 0.76) {
            // Dense, irregular ipê flower panicles. The green channel tags petals.
            for (let k = 0; k < 32; k++) {
              const a = rand() * Math.PI * 2,
                r = Math.sqrt(rand()) * 43
              pen.beginPath()
              pen.arc(256 + dx + Math.cos(a) * r, y + dy + Math.sin(a) * r, pick(3, 11), 0, Math.PI * 2)
              pen.fillStyle = 'rgb(' + Math.floor(pick(127, 229)) + ',255,0)'
              pen.fill()
            }
          }
        }
    }
    pen.restore()
  }
  const tex = new T.CanvasTexture(canvas)
  tex.flipY = false
  tex.premultiplyAlpha = true
  tex.anisotropy = 2
  return tex
}

const vertexShader = /*glsl*/ `
  attribute vec3 tint;
  attribute vec2 fx;
  varying vec3 N,P,dim;
  varying vec3 pigment;
  varying vec2 st;
  uniform float clock;
  uniform mediump vec3 weather;
  void main(){
    vec4 world=instanceMatrix*vec4(position,1.);
    st=uv;
    dim=vec3(fx,position.y);
    pigment=tint*instanceColor;
    N=mat3(instanceMatrix)*normal;
    if(fx.x>.5 && fx.y>0.){
      vec2 delta=world.xz-cameraPosition.xz;
      float close=1.-smoothstep(2600.,8500.,dot(delta,delta));
      float palm=1.-step(1.5,fx.x);
      float wave=clock*(1.15-.47*palm)+world.x*.193+world.z*.267;
      float gust=sin(wave);
      float flutter=close>0.?sin(clock*(3.3-palm)+world.x*1.7+world.y*2.)*close:0.;
      float strength=(.043+.042*palm)*gust+.016*flutter;
      float bend=fx.y*(1.+weather.y*.48);
      world.xz+=strength*bend*vec2(.86,-.46);
      world.y+=bend*(.019*flutter+.031*gust*palm);
    }
    P=world.xyz;
    gl_Position=projectionMatrix*viewMatrix*world;
  }
`
const clip = /*glsl*/ `
  uniform sampler2D sprays;
  varying vec2 st;
  vec3 detail(){
    vec4 leaf=texture2D(sprays,st);
    float footprint=max(length(dFdx(st)),length(dFdy(st)));
    if(leaf.a < mix(.41,.205,smoothstep(.004,.032,footprint)))discard;
    return leaf.rgb/max(.02,leaf.a);
  }
`
const fragmentShader =
  atmosphere +
  clip +
  /*glsl*/ `
  varying vec3 pigment;
  uniform sampler2D bark;
  void main(){
    vec3 norm=normalize(N);
    vec3 base=pigment;
    if(dim.x>4.5){
      if(!gl_FrontFacing)norm=-norm;
      float vein=1.-smoothstep(.004,.043,abs(st.x-.5));
      base=mix(base,vec3(.67,.759,.645),smoothstep(.05,.77,-norm.y)*.78);
      base*=.8+.31*st.y+.24*vein;
    }else if(dim.x>3.5){
      base*=.64+.51*st.y+.11*pow(max(0.,1.-abs(st.x*2.-1.)),9.);
      norm=normalize(vec3(.65*norm.x,.49+.45*abs(norm.y),.65*norm.z));
    }else if(dim.x>.5){
      vec3 sprig=detail();
      // Pull leaf pigment toward the pastel city before flowers are mixed
      // in, so ipê/quaresmeira blossom stays vivid while greens calm down.
      base=mix(vec3(dot(base,vec3(.299,.587,.114))),base,.84);
      float petal=smoothstep(.82,.97,sprig.g);
      vec3 flower=dim.x>3.2?vec3(.681,.239,.817):dim.x>2.5?vec3(.985,.681,.107):vec3(.842,.522,.797);
      if(dim.x>2.18 && dim.x<2.46)flower=mix(vec3(.89,.124,.051),vec3(1.,.451,.065),sprig.r);
      base=mix(base,flower,petal);
      base=mix(base,vec3(.266,.228,.139),sprig.b*.74);
      base*=.26+sprig.r*1.10;
      // Partial transmission through a backlit canopy, with deeper green
      // inside the crown and a lighter, translucent edge near shoot tips.
      norm=normalize(vec3(norm.x*.54,.72+.28*abs(norm.y),norm.z*.54));
      base*=.72+.33*dim.y;
    }else{
      float palm=step(-.5,dim.y);
      vec3 grain=texture2D(bark,st*vec2(1.27,.48)).rgb;
      vec3 grooves=texture2D(noiseTex,st*vec2(.89,.068)).rgb-.5;
      norm=normalize(norm+grooves*.53);
      if(dim.y< -1.5){
        float spot=texture2D(noiseTex,vec2(st.x*.78,st.y*.23)).r;
        base=mix(base*vec3(.51,.53,.47),base*1.17,smoothstep(.45,.51,spot));
      }
      float band=fract(st.y*5.1+grain.r*.35+.066*sin(st.x*6.283));
      float scar=smoothstep(.0,.12,band)*(1.-smoothstep(.69,1.,band));
      base*=.4+grain*1.24;
      base*=mix(.96+grooves.g*.23,.82+.26*scar,palm);
      base*=.69+.31*smoothstep(.0,.74,dim.z);
    }
    float shadow=occult(P,norm);
    float wood=dim.x>.5?0.:.85*(1.-smoothstep(32.,110.,length(P-cameraPosition)));
    vec2 ra=surfaceDetail(vec4(st*vec2(1.27,.48),BARK,wood),norm);
    vec3 color=materialLight(base,norm,shadow,radialLight(P),ra.x-.19*weather.y,0.,wood)*mix(1.,ra.y,.55);
    if(dim.x>.5){
      vec3 view=normalize(cameraPosition-P);
      float back=pow(max(.0,dot(-view,sunDir)),3.);
      // Calmer transmission than the pre-grade values: grade() lifts daylight,
      // so full-strength backlight would push crowns neon against the city.
      color+=day*base*vec3(.20,.28,.09)*(.10+.85*back)*(.22+.78*shadow)*(1.-weather.x*.77);
      float dew=pow(max(0.,dot(reflect(-sunDir,norm),view)),35.);
      color+=vec3(.178,.217,.149)*dew*day*shadow*(.45+.67*weather.y);
      color*=1.-.112*weather.y;
    }
    gl_FragColor=vec4(aerial(color),1.);
  }
`

export function treeMaterials(uniforms: Record<string, T.IUniform>) {
  const atlas = { value: sprays() }
  const mat = new T.ShaderMaterial({
    uniforms: { ...uniforms, sprays: atlas },
    vertexShader,
    fragmentShader,
    side: T.DoubleSide,
  })
  const shadow = new T.ShaderMaterial({
    uniforms: { clock: uniforms.clock, weather: uniforms.weather, sprays: atlas },
    vertexShader,
    fragmentShader:
      clip +
      `
    varying vec3 dim;
    void main(){
      if(dim.x>.5&&dim.x<3.5)detail();
      gl_FragColor=vec4(1.);
    }`,
    side: T.DoubleSide,
    colorWrite: false,
  })
  shadow.allowOverride = false
  return { mat, shadow }
}
