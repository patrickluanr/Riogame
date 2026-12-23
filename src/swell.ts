import * as T from 'three'

// Wave vectors in radians/metre. Deep-water dispersion gives each component
// its own phase speed. The same coefficients drive buoyancy and the GPU.
const waves = [
  [0.115, 0.195, 0.32],
  [-0.18, 0.346, 0.16],
  [0.525, 0.36, 0.082],
  [-0.74, 0.84, 0.047],
  [0.32, 1.65, 0.024],
].map(([x, z, height]) => ({ x, z, height, omega: Math.sqrt(9.81 * Math.hypot(x, z)) }))
function smooth(lo: number, hi: number, v: number) {
  const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)))
  return t * t * (3 - 2 * t)
}
export function exposure(x: number, z: number) {
  return Math.min(1, smooth(3400, 5200, z) * smooth(24400, 28200, x) + smooth(7000, 8400, z))
}
export function waterHeight(x: number, z: number, time: number, storm: number) {
  let h = 0
  for (const w of waves) h += w.height * Math.sin(x * w.x + z * w.z + time * w.omega)
  return h * (0.24 + 0.76 * exposure(x, z)) * (1 + 0.65 * storm)
}

export const swellGLSL = /*glsl*/ `
uniform highp float swellTime;
uniform mediump vec3 weather;
vec3 swell(vec2 p){
 float sea=min(1.,smoothstep(3400.,5200.,p.y)*smoothstep(24400.,28200.,p.x)+smoothstep(7000.,8400.,p.y));
 float gain=(.24+.76*sea)*(1.+.65*weather.z);
 vec3 v=vec3(0.);
 float phase;
 ${waves
   .map(
     ({ x, z, height, omega }) => `
 phase=dot(p,vec2(${x},${z}))+swellTime*${omega.toFixed(8)};
 v+=${height}*vec3(sin(phase),vec2(${x},${z})*cos(phase));`,
   )
   .join('\n')}
 return v*gain;
}
`
// One continuous grid, dense inside the player's wake. Outer cells stretch
// geometrically to the horizon. Snapping keeps the near samples world-locked.
export function waterGrid() {
  const grid = new T.PlaneGeometry(2, 2, 192, 192)
  const p = grid.attributes.position
  const axis = (v: number) => {
    const n = Math.round(Math.abs(v) * 96)
    return Math.sign(v) * (n <= 64 ? n * 0.625 : 40 + 3 * (Math.pow(1.405, n - 64) - 1))
  }
  for (let i = 0; i < p.count; i++) p.setXYZ(i, axis(p.getX(i)), 0, -axis(p.getY(i)))
  return grid
}
export const seaVertex =
  swellGLSL +
  /*glsl*/ `
varying highp vec3 P,N,dim;
void main(){
 vec2 p=position.xz+floor(cameraPosition.xz/.625)*.625;
 float range=length(position.xz);
 vec3 v=vec3(0.);
 if(range<155.)v=swell(p)*(1.-smoothstep(41.,155.,range));
 P=vec3(p.x,v.x,p.y);
 N=vec3(-v.y,1.,-v.z);
 dim=vec3(0.);
 gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
}`
