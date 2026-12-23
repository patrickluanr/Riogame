import * as T from 'three'
import { Batch, type XYZ } from './mesh'
import type { Ground } from './ground'
import { Channel, Hull, launches } from './hydrodynamics'
import { swellGLSL } from './swell'
import { sharedAudio } from './audio'

const white = 0xf6f5e9,
  navy = 0x11243a,
  teak = 0xb47643,
  seat = 0xe6cda7,
  chrome = 0xc4cbce
// Stations run from the pointed bow (-Z) to the transom. Separate chine,
// boot stripe, topsides, gunwales and recessed cockpit on a deep V hull.
export function runabout() {
  const b = new Batch()
  const sections = [
    [-4.25, 0.045, 1.19],
    [-3.54, 0.79, 1.09],
    [-2.39, 1.26, 0.99],
    [-1.22, 1.39, 0.9],
    [0.4, 1.44, 0.84],
    [2.44, 1.4, 0.77],
    [3.42, 1.3, 0.71],
  ]
  const station = (i: number, s: number): XYZ[] => {
    const [z, w, h] = sections[i]
    return [
      [0, -0.64 + Math.max(0, -z - 2.4) * 0.69, z + (i === 0 ? 0.47 : 0)],
      [s * w * 0.87, -0.19 + 0.52 * (h - 0.72), z + (i === 0 ? 0.25 : 0)],
      [s * w * 0.97, 0.32 + (h - 0.72), z],
      [s * w * 0.98, 0.4 + (h - 0.72), z],
      [s * w, h - 0.11, z],
      [s * w, h, z],
      [s * w * 0.84, h, z],
      [s * w * 0.84, 0.34, z],
    ]
  }
  for (const s of [-1, 1])
    for (let i = 1; i < sections.length; i++) {
      const a = station(i - 1, s),
        c = station(i, s)
      const colors = [navy, 0x134856, 0xf49c37, white, navy, white, white]
      for (let j = 0; j < 7; j++) b.quad(a[j], c[j], c[j + 1], a[j + 1], colors[j], 1)
      if (i <= 3) {
        b.quad(a[6], c[6], [0, c[6][1], c[6][2]], [0, a[6][1], a[6][2]], white, 1)
        b.bar(a[5], c[5], 0.024, chrome, 3)
      }
    }
  for (const i of [0, 6]) {
    const a = station(i, 1),
      c = station(i, -1)
    for (let j = 1; j <= 5; j++) b.quad(a[j], c[j], c[j + 1], a[j + 1], white, 1)
    b.quad(a[1], c[1], a[0], [0, a[0][1] + 0.01, a[0][2]], navy)
  }
  b.box(0, 1.05, -2.67, 0.91, 0.08, 0.79, chrome, 0, 3, 0.091)
  b.box(0, 1.094, -2.67, 0.79, 0.035, 0.66, navy, 0, 2, 0.091)
  for (const s of [-1, 1]) {
    for (const [x, y, z] of [
      [1.19, 1.01, -2.12],
      [0.79, 1.139, -3.38],
    ]) {
      b.bar([s * x, y, z], [s * x, y + 0.19, z], 0.028, chrome, 3)
    }
    b.bar([s * 1.19, 1.2, -2.12], [s * 0.79, 1.329, -3.38], 0.03, chrome, 3)
    b.bar([s * 0.79, 1.329, -3.38], [0, 1.37, -4.06], 0.03, chrome, 3)
    for (const z of [0.45, 2.89]) b.box(s * 1.28, 0.91 - 0.044 * z, z, 0.074, 0.048, 0.32, chrome, 0, 3)
  }
  for (let i = -8; i <= 8; i++) b.box(i * 0.137, 0.355, 1, 0.129, 0.072, 4.7, teak)
  b.box(0, 0.59, -1.32, 2.3, 0.69, 0.34, white)
  b.box(0, 0.93, -1.21, 2.32, 0.11, 0.46, navy)
  b.box(0.55, 0.9, -0.95, 0.57, 0.29, 0.09, 0x102f37)
  b.box(0.55, 0.94, -0.897, 0.41, 0.14, 0.016, 0x79dbdc, 0, 4)
  b.quad([-1.19, 0.91, -1.58], [1.19, 0.91, -1.58], [1.13, 1.51, -0.96], [-1.13, 1.51, -0.96], 0x5e919b, 2)
  b.bar([-1.13, 1.51, -0.96], [1.13, 1.51, -0.96], 0.033, chrome, 3)
  for (const s of [-1, 1]) {
    b.quad(
      [s * 1.19, 0.91, -1.58],
      [s * 1.13, 1.51, -0.96],
      [s * 1.23, 1.02, 0.34],
      [s * 1.23, 0.84, 0.34],
      0x446a70,
      2,
    )
    b.bar([s * 1.13, 1.51, -0.96], [s * 1.23, 1.02, 0.34], 0.035, chrome, 3)
    b.bar([s * 1.13, 1.51, -0.96], [s * 1.19, 0.91, -1.58], 0.035, chrome, 3)
    b.box(s * 1.33, 0.945, -0.76, 0.086, 0.086, 0.24, s > 0 ? 0x37e691 : 0xf34337, 0, 4)
    for (const z of [0.13, 1.79]) {
      b.box(s * 0.59, 0.55, z, 0.89, 0.33, 0.73, white)
      b.box(s * 0.59, 0.75, z, 0.94, 0.17, 0.76, seat)
      b.box(s * 0.59, 1.02, z + 0.31, 0.94, 0.74, 0.23, white, 0, 0, 0.13)
      b.box(s * 0.59, 1.08, z + 0.19, 0.75, 0.54, 0.12, seat, 0, 0, 0.13)
      b.box(s * 0.59, 1.18, z + 0.123, 0.74, 0.07, 0.047, navy)
    }
    b.box(s * 0.59, 0.64, 2.89, 1.15, 0.42, 0.98, seat)
    b.box(s * 0.97, 0.28, 3.66, 0.69, 0.14, 0.54, teak)
    // Twin outboards and cowling stripes.
    const x = s * 0.395
    b.box(x, 0.13, 3.73, 0.31, 1.18, 0.38, navy)
    b.box(x, 0.81, 3.85, 0.61, 0.83, 0.79, 0x202933, 0, 1, -0.11)
    b.box(x, 0.88, 4.257, 0.59, 0.087, 0.028, 0xff9d36)
    b.box(x, 0.77, 4.27, 0.43, 0.034, 0.03, white)
    b.box(x, -0.28, 3.81, 0.46, 0.08, 0.61, navy)
  }
  const wheel = (a: number): XYZ => [
    0.55 + 0.21 * Math.cos(a),
    1.06 + 0.21 * Math.sin(a),
    -0.63 + 0.06 * Math.sin(a),
  ]
  for (let i = 0; i < 16; i++) b.bar(wheel((i * Math.PI) / 8), wheel(((i + 1) * Math.PI) / 8), 0.022, navy)
  for (let i = 0; i < 3; i++) b.bar([0.55, 1.06, -0.63], wheel((i * 2 * Math.PI) / 3), 0.018, chrome)
  b.bar([0.55, 1.06, -0.63], [0.55, 0.86, -1], 0.06, iron)
  const hullIndices = b.ix.length
  // Seated pilot.
  b.box(0.55, 1.09, -0.04, 0.51, 0.66, 0.34, 0x194661)
  b.sphere(0.55, 1.61, -0.09, 0.157, 0.205, 0.172, 0xa76343)
  b.sphere(0.55, 1.73, -0.09, 0.171, 0.116, 0.19, navy)
  b.box(0.55, 1.71, -0.27, 0.31, 0.036, 0.19, navy)
  for (const s of [-1, 1]) {
    b.bar([0.55 + s * 0.22, 1.32, -0.08], [0.55 + s * 0.29, 1.07, -0.29], 0.091, 0x194661)
    b.bar([0.55 + s * 0.29, 1.07, -0.29], [0.55 + s * 0.185, 1.12, -0.63], 0.061, 0xa76343)
  }
  const geometry = b.geo()
  geometry.userData.hullIndices = hullIndices
  return geometry
}
const iron = 0x384353
const count = 55,
  columns = 13
// Store past stern poses, not a camera-aligned decal. Expand each wake
// cross-section in world space and drape it over the same moving sea.
class Wake {
  private path = new Float32Array(count * 5)
  private positions = new T.BufferAttribute(new Float32Array(count * columns * 3), 3).setUsage(
    T.DynamicDrawUsage,
  )
  private foam = new T.BufferAttribute(new Float32Array(count * columns * 3), 3).setUsage(T.DynamicDrawUsage)
  private size = 0
  mesh: T.Mesh
  constructor(shared: Record<string, T.IUniform>) {
    const geo = new T.BufferGeometry(),
      ix: number[] = []
    for (let i = 1; i < count; i++)
      for (let j = 1; j < columns; j++) {
        const k = i * columns + j
        ix.push(k - columns - 1, k - 1, k, k, k - columns, k - columns - 1)
      }
    geo.setAttribute('position', this.positions)
    geo.setAttribute('foam', this.foam)
    geo.setIndex(ix)
    this.mesh = new T.Mesh(
      geo,
      new T.ShaderMaterial({
        uniforms: shared,
        side: T.DoubleSide,
        transparent: true,
        depthWrite: false,
        vertexShader:
          swellGLSL +
          `
    attribute vec3 foam;
    varying vec3 trail;
    varying vec2 pos;
    void main(){
      trail=foam;pos=position.xz;
      float h=swell(pos).x*(1.-smoothstep(41.,155.,length(pos-cameraPosition.xz)));
      gl_Position=projectionMatrix*viewMatrix*vec4(pos.x,h+position.y,pos.y,1.);
    }`,
        fragmentShader: `
    uniform mediump sampler2D noiseTex;
    uniform mediump float day;
    uniform highp float swellTime;
    varying vec3 trail;
    varying vec2 pos;
    void main(){
      float age=trail.y;
      vec2 noise=texture2D(noiseTex,pos*.072+swellTime*vec2(.014,.007)).rg;
      float u=abs(trail.x)+(noise.x-.5)*.25;
      float ridge=1.-smoothstep(.03,.19,abs(u-.8));
      float wash=1.-smoothstep(.13,.66,u);
      float alpha=(ridge+.88*wash)*trail.z*(1.-smoothstep(.04,1.,age))*smoothstep(.14,.78,noise.y+.24*noise.x);
      gl_FragColor=vec4(mix(vec3(.23,.67,.69),vec3(.92,.98,1.),noise.x)*(.28+.72*day),alpha);
    }`,
      }),
    )
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 4
    this.clear()
  }
  clear() {
    this.size = 0
    this.mesh.visible = false
  }
  update(b: Hull, t: number) {
    const p = this.path
    if (b.speed > 1.2) {
      const x = b.x - 3.1 * Math.sin(b.yaw),
        z = b.z + 3.1 * Math.cos(b.yaw)
      if (!this.size || t - p[3] > 0.074) {
        p.copyWithin(5, 0, p.length - 5)
        this.size = Math.min(count, this.size + 1)
        p[3] = t
      }
      p[0] = x
      p[1] = z
      p[2] = b.yaw
      p[4] = Math.min(1, b.speed / 11)
    }
    while (this.size && t - p[this.size * 5 - 2] > 3.85) this.size--
    this.mesh.visible = this.size > 1
    if (!this.mesh.visible) return
    for (let i = 0; i < this.size; i++) {
      const k = i * 5,
        age = Math.max(0, (t - p[k + 3]) / 3.85),
        width = 1.68 + age * (4 + 10 * p[k + 4])
      const c = Math.cos(p[k + 2]),
        s = Math.sin(p[k + 2])
      for (let j = 0; j < columns; j++) {
        const u = (2 * j) / (columns - 1) - 1,
          n = i * columns + j
        const peak = Math.max(0, 1 - Math.abs(Math.abs(u) - 0.82) * 6)
        this.positions.setXYZ(
          n,
          p[k] + u * width * c,
          0.042 + 0.235 * peak * (1 - age) * p[k + 4],
          p[k + 1] + u * width * s,
        )
        this.foam.setXYZ(n, u, age, p[k + 4])
      }
    }
    this.mesh.geometry.setDrawRange(0, (this.size - 1) * (columns - 1) * 6)
    this.positions.needsUpdate = this.foam.needsUpdate = true
  }
}
// Analytic ballistic droplets in the boat frame. Each droplet has a stable
// launch phase. Its aft travel accounts for the hull outrunning the splash.
function spray(shared: Record<string, T.IUniform>) {
  const geometry = new T.BufferGeometry()
  const particles = new Float32Array(480 * 3)
  for (let i = 0; i < 480; i++) {
    particles[3 * i] = i % 2 ? 1 : -1
    particles[3 * i + 1] = (i * 0.61803399) % 1
    particles[3 * i + 2] = (i * 0.41421356) % 1
  }
  geometry.setAttribute('position', new T.BufferAttribute(particles, 3))
  const material = new T.ShaderMaterial({
    uniforms: shared,
    transparent: true,
    depthWrite: false,
    vertexShader: `
   uniform vec4 skiff;
   uniform float swellTime;
   varying float alpha;
   void main(){
    float power=smoothstep(3.,24.,skiff.w);
    float phase=fract(position.y+swellTime*(1.65+.69*position.z));
    float t=phase*.61;
    float y=.01+t*(1.73+power*1.92*position.z)-4.905*t*t;
    float x=position.x*(1.23+t*(1.79+2.46*position.z)*power);
    float z=-1.63+1.84*position.z+t*(4.+power*11.);
    vec4 p=modelViewMatrix*vec4(x,y,z,1.);
    gl_Position=projectionMatrix*p;
    gl_PointSize=clamp((16.+58.*position.z)/max(.1,-p.z),1.,13.);
    alpha=power*(1.-phase)*smoothstep(-.02,.14,y);
   }`,
    fragmentShader: `
   uniform mediump float day;
   varying float alpha;
   void main(){
    vec2 v=gl_PointCoord-.5;
    gl_FragColor=vec4(vec3(.86,.97,1.)*(.23+.77*day),alpha*(1.-smoothstep(.025,.25,dot(v,v))));
   }`,
  })
  const points = new T.Points(geometry, material)
  points.frustumCulled = false
  points.renderOrder = 5
  return points
}

export class Speedboat {
  hull = new Hull()
  channel: Channel
  mesh?: T.Mesh
  wake?: Wake
  motion = 1
  helm = false
  launch = 0
  private lookHold = 0
  private alert = 0
  private g: Ground
  constructor(g: Ground) {
    this.g = g
    this.channel = new Channel((x, z) => g.avenue.city.ground(x, z))
  }
  hide() {
    if (this.mesh) this.mesh.visible = false
    this.wake?.clear()
    this.helm = false
  }
  spawn(x?: number, z?: number, yaw?: number) {
    const g = this.g,
      city = g.avenue.city
    if (!this.mesh) {
      this.mesh = new T.Mesh(runabout(), g.avenue.material)
      this.mesh.add(spray(city.shared))
      this.mesh.name = 'Lancha · Rio'
      this.wake = new Wake(city.shared)
      city.root.add(this.mesh, this.wake.mesh)
    }
    this.mesh.visible = true
    this.wake!.clear()
    this.lookHold = 0
    this.alert = 0
    if (x !== undefined && z !== undefined) {
      const distance = (p: (typeof launches)[number]) => Math.hypot(x - p.x, z - p.z)
      for (let i = 0; i < launches.length; i++)
        if (distance(launches[i]) < distance(launches[this.launch])) this.launch = i
    }
    const loc = launches[this.launch]
    const valid = x !== undefined && z !== undefined && this.channel.fits(x, z, yaw ?? loc.yaw)
    this.hull.reset(
      valid ? x : loc.x,
      valid ? z : loc.z,
      valid ? (yaw ?? loc.yaw) : loc.yaw,
      city.shared.swellTime.value,
      city.shared.weather.value.z,
    )
    this.update(0, 0, 0, false, false)
  }
  look() {
    this.lookHold = 1.55
  }
  update(dt: number, throttle: number, steer: number, slow: boolean, rear: boolean) {
    const g = this.g,
      b = this.hull,
      city = g.avenue.city
    const time = city.shared.swellTime.value,
      storm = city.shared.weather.value.z
    const hit = b.advance(this.channel, dt, time, storm, throttle, steer, slow)
    g.speed = b.speed
    g.yaw = b.yaw
    g.steer = b.steer
    g.engine = b.rpm
    g.gear = b.speed < -0.1 ? -1 : 1
    g.pos.set(b.x, b.y, b.z)
    const mesh = this.mesh!
    mesh.children[0].visible = b.speed > 2
    mesh.position.copy(g.pos)
    mesh.rotation.set(b.pitch, -b.yaw, b.roll, 'YXZ')
    mesh.updateMatrixWorld()
    this.wake!.update(b, time)
    const cam = g.p.camera
    this.lookHold -= dt
    if (this.lookHold <= 0 && Math.abs(b.speed) > 1) g.look *= Math.exp(-dt * 3.2)
    const yaw = b.yaw + g.look + (rear ? Math.PI : 0),
      sn = Math.sin(yaw),
      cs = Math.cos(yaw)
    mesh.geometry.setDrawRange(0, this.helm && !rear ? mesh.geometry.userData.hullIndices : Infinity)
    if (this.helm && !rear) {
      cam.position.set(0.55, 1.71, -0.12).applyMatrix4(mesh.matrixWorld)
      cam.rotation.set(
        -0.092 - g.pitch + b.pitch * 0.46 * this.motion,
        -yaw,
        b.roll * 0.42 * this.motion,
        'YXZ',
      )
    } else {
      const range = g.chase + 4 + Math.abs(b.speed) * 0.093
      const elevation = 0.245 + g.pitch
      const span = range * Math.cos(elevation)
      const x = b.x - sn * span,
        z = b.z + cs * span
      const bob = b.y * (0.17 + 0.68 * this.motion)
      cam.position.set(x, Math.max(1.5, city.ground(x, z) + 1.2, bob + 1.46 + range * Math.sin(elevation)), z)
      cam.lookAt(b.x + sn * 3.7, bob + 0.85, b.z - cs * 3.7)
    }
    const fov = (cam.aspect < 1 ? 78 : 64) + Math.abs(b.speed) * 0.36
    if (Math.abs(cam.fov - fov) > 0.01 || cam.near !== 0.22) {
      cam.near = 0.22
      cam.fov = fov
      cam.updateProjectionMatrix()
    }
    cam.updateMatrixWorld()
    const v = g.p.view
    v.x = b.x
    v.y = b.y
    v.z = b.z
    v.distance = 18
    v.bearing = (yaw * 180) / Math.PI
    v.tilt = 12
    this.alert = hit ? 1.15 : Math.max(0, this.alert - dt)
    g.street = this.alert > 0 ? 'Obstacle · Back away' : launches[this.launch].name
    g.streetText()
    sharedAudio.update(0.15 + 0.77 * b.rpm, Math.abs(b.speed), 0, 'boat', true)
  }
}
