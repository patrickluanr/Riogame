import * as T from 'three'
import { Batch, type XYZ } from './mesh'
import type { Ground } from './ground'

const { clamp } = T.MathUtils
// Local nose -Z. Fuselage loft, fixed tricycle gear and braced high wing.
function skyhawk(material: T.Material) {
  const b = new Batch(),
    white = 0xf7f6ef,
    blue = 0x103457,
    red = 0xd33d26,
    dark = 0x25262a
  const sections = [
    [-3.2, 0.37, -0.38, 0.23],
    [-2.85, 0.52, -0.49, 0.32],
    [-1.49, 0.6, -0.56, 0.36],
    [-0.91, 0.64, -0.56, 0.98],
    [0.64, 0.64, -0.49, 0.97],
    [1.55, 0.49, -0.34, 0.6],
    [4.54, 0.115, 0.08, 0.35],
    [4.92, 0.045, 0.13, 0.31],
  ]
  function point(i: number, s: number, u: number): XYZ {
    const [z, r, lo, hi] = sections[i]
    return [s * r * (u > 0.86 ? 0.82 : u < 0.09 ? 0.72 : 1), lo + (hi - lo) * u, z]
  }
  const bands = [0, 0.1, 0.28, 0.32, 0.36, 0.425, 0.86, 1]
  for (let i = 0; i < sections.length - 1; i++) {
    for (const s of [-1, 1]) {
      for (let j = 0; j < bands.length - 1; j++) {
        const lo = bands[j],
          hi = bands[j + 1],
          glass = j === 5 && i >= 3 && i <= 4
        b.quad(
          point(i, s, lo),
          point(i + 1, s, lo),
          point(i + 1, s, hi),
          point(i, s, hi),
          glass ? 0x436677 : j === 2 ? red : j === 4 ? blue : white,
          glass ? 2 : 3,
        )
      }
      if (i >= 3 && i <= 4) b.bar(point(i, s, 0.425), point(i, s, 0.86), 0.035, white)
    }
    for (const u of [0, 1]) {
      const glass = u === 1 && (i === 2 || i === 4)
      b.quad(
        point(i, -1, u),
        point(i, 1, u),
        point(i + 1, 1, u),
        point(i + 1, -1, u),
        glass ? 0x385774 : white,
        glass ? 2 : 3,
      )
    }
  }
  // Close both bulkheads and add the cowling intake.
  for (const i of [0, sections.length - 1]) {
    for (let j = 0; j < bands.length - 1; j++)
      b.quad(
        point(i, -1, bands[j]),
        point(i, 1, bands[j]),
        point(i, 1, bands[j + 1]),
        point(i, -1, bands[j + 1]),
        white,
        3,
      )
  }
  b.sphere(0, -0.08, -3.16, 0.42, 0.35, 0.24, white, 3)
  b.sphere(0, -0.06, -3.46, 0.14, 0.14, 0.28, blue, 3)
  for (const s of [-1, 1]) {
    b.sphere(0.254 * s, -0.125, -3.351, 0.102, 0.065, 0.027, dark)
    b.box(s * 2.76, 1.02, -0.23, 5.56, 0.146, 1.49, white, 0, 3, 0, s * 0.028)
    b.bar([0, 1, -0.965], [s * 5.51, 1.154, -0.965], 0.082, white)
    b.bar([s * 0.54, -0.39, -0.8], [s * 3.35, 1.04, -0.57], 0.055, white)
    b.box(s * 5.36, 1.172, -0.23, 0.32, 0.158, 1.5, red, 0, 3)
    b.box(s * 4.97, 1.17, -0.23, 0.155, 0.157, 1.5, blue, 0, 3)
    b.sphere(s * 5.53, 1.17, -0.79, 0.057, 0.066, 0.109, s < 0 ? 0xff1e17 : 0x10ff80, 4)
    // Flap and aileron hinge lines follow the wing dihedral.
    b.box(s * 2.89, 1.175, 0.21, 4.1, 0.009, 0.022, 0x65707b, 0, 3, 0, s * 0.028)
    b.box(s * 3.25, 1.19, 0.363, 0.024, 0.012, 0.303, blue, 0, 3)
    b.box(s * 3.74, 1.214, -0.215, 0.083, 0.009, 1.47, red, 0, 3, 0, s * 0.028)
    b.box(s * 3.91, 1.219, -0.215, 0.18, 0.009, 1.47, blue, 0, 3, 0, s * 0.028)
    b.bar([s * 0.47, -0.34, 0.19], [s * 1.23, -1.02, 0.28], 0.067, white)
    b.box(s * 1.52, 0.29, 4.2, 0.18, 0.085, 0.93, red, 0, 3)
    b.box(s * 0.65, 0.12, -0.44, 0.028, 0.037, 0.22, dark)
  }
  b.box(0, 0.275, 4.19, 3.38, 0.091, 0.92, white, 0, 3)
  b.box(0, 0.291, 4.48, 3.37, 0.089, 0.045, blue)
  for (const s of [-1, 1]) {
    b.quad(
      [s * 0.057, 0.27, 3.18],
      [s * 0.057, 0.27, 4.92],
      [s * 0.036, 1.84, 5.09],
      [s * 0.036, 1.84, 4.35],
      white,
      3,
    )
    for (const [y, color] of [
      [0.79, blue],
      [1.13, red],
    ]) {
      b.quad(
        [s * 0.06, y, 3.2 + 0.75 * (y - 0.27)],
        [s * 0.06, y + 0.29, 4.98],
        [s * 0.06, y + 0.46, 5],
        [s * 0.06, y + 0.17, 3.33 + 0.75 * (y - 0.27)],
        color,
        3,
      )
    }
  }
  b.bar([0, 0.3, 3.21], [0, 1.84, 4.36], 0.062, white)
  b.bar([0, 0.24, 4.89], [0, 1.84, 5.07], 0.058, white)
  b.box(0, 1.84, 4.72, 0.112, 0.07, 0.77, blue)
  b.sphere(0, 1.91, 4.57, 0.05, 0.05, 0.06, red, 4)
  b.bar([0, -0.32, -2.58], [0, -1.05, -2.58], 0.043, white)
  for (const x of [-1.23, 0, 1.23]) {
    const z = x ? 0.28 : -2.58
    b.bar([x - 0.087, -1.05, z], [x + 0.087, -1.05, z], 0.225, dark)
    b.sphere(x, -0.96, z, 0.126, 0.149, 0.355, white, 3)
  }
  b.bar([0, 0.91, 0.56], [0, 1.36, 0.71], 0.017, dark)
  const plane = new T.Mesh(b.geo(), material)
  plane.name = 'Cessna 172'
  const blades = new Batch()
  for (const s of [-1, 1]) {
    blades.sphere(0, s * 0.48, 0, 0.055, 0.47, 0.025, dark)
    blades.box(0, s * 0.901, 0, 0.06, 0.087, 0.03, white)
  }
  const prop = new T.Mesh(blades.geo(), material)
  prop.position.set(0, -0.06, -3.36)
  plane.add(prop)
  return { plane, prop }
}

export class Flight {
  model?: ReturnType<typeof skyhawk>
  bank = 0
  climb = 0
  nose = false
  range = 16
  private hold = 0
  private turning = false
  spawn(g: Ground, x: number, z: number) {
    if (!this.model) {
      this.model = skyhawk(g.avenue.material)
      g.avenue.city.root.add(this.model.plane)
    }
    this.model.plane.visible = true
    this.bank = this.climb = this.hold = 0
    this.turning = this.nose = false
    g.pos.set(x, Math.max(570, g.p.city.ground(x, z) + 390), z)
    g.yaw = -1.15
    g.speed = 58
    this.update(g, 0, 0, 0, 0, false)
  }
  look() {
    this.hold = 1.45
  }
  update(g: Ground, dt: number, turn: number, lift: number, power: number, rear: boolean) {
    const { p, pos } = g,
      { camera, city } = p
    const { plane, prop } = this.model!
    const smooth = (rate: number) => 1 - Math.exp(-dt * rate)
    g.speed = clamp(g.speed + power * dt * 18, 31, 91)
    // Begin the turn with room for a full arc at top speed.
    const margin = Math.min(40000 - Math.abs(pos.x), 24000 - Math.abs(pos.z))
    if (margin < 1150) this.turning = true
    if (margin > 1350) this.turning = false
    if (this.turning) {
      const delta = Math.atan2(-pos.x, pos.z) - g.yaw
      turn = clamp(Math.atan2(Math.sin(delta), Math.cos(delta)) * 2, -1, 1)
    }
    this.bank += (turn * 0.94 - this.bank) * smooth(4)
    g.yaw += (Math.sin(this.bank) * dt * 31) / g.speed
    const s = Math.sin(g.yaw),
      c = Math.cos(g.yaw)
    // Look ahead across the elevation grid. Reserve space for the skyline.
    let floor = 0
    for (let d = 0; d <= 400; d += 40)
      floor = Math.max(floor, city.ground(pos.x + s * d, pos.z - c * d) + 250 - d * 0.32)
    const assist = clamp((floor + 46 - pos.y) / 78, 0, 1)
    this.climb += (Math.max(0.55 * lift, assist > 0 ? assist * 0.51 : -1) - this.climb) * smooth(3.7)
    if (pos.y > 2350) this.climb = Math.min(this.climb, (2400 - pos.y) * 0.01)
    pos.y = clamp(pos.y + Math.sin(this.climb) * g.speed * dt, floor, 2400)
    const travel = Math.cos(this.climb) * g.speed * dt
    pos.x = clamp(pos.x + s * travel, -39980, 39980)
    pos.z = clamp(pos.z - c * travel, -23980, 23980)
    plane.position.copy(pos)
    plane.rotation.set(this.climb, -g.yaw, -this.bank, 'YXZ')
    plane.visible = !this.nose || rear
    prop.rotation.z += dt * (34 + 0.46 * g.speed)
    this.hold -= dt
    if (this.hold <= 0 && !p.pointers.size) {
      g.look *= 1 - smooth(3)
      g.pitch *= 1 - smooth(3)
    }
    const yaw = g.yaw + g.look + (rear ? Math.PI : 0)
    const tilt = clamp(g.pitch + 0.295 - this.climb * 0.63, -1.18, 1.42)
    if (plane.visible) {
      const r = this.range * Math.max(1, 0.93 / camera.aspect)
      camera.position.set(
        pos.x - Math.sin(yaw) * r * Math.cos(tilt),
        pos.y + r * Math.sin(tilt),
        pos.z + Math.cos(yaw) * r * Math.cos(tilt),
      )
      camera.rotation.set(-tilt + 0.087, -yaw, -this.bank * 0.16, 'YXZ')
    } else {
      camera.position.copy(pos)
      camera.rotation.set(this.climb - 0.105 - g.pitch, -yaw, -this.bank * 0.49, 'YXZ')
    }
    camera.fov = 62 + g.speed * 0.107
    camera.near = 1
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    Object.assign(p.view, {
      x: pos.x,
      y: pos.y,
      z: pos.z,
      distance: pos.y,
      bearing: T.MathUtils.radToDeg(yaw),
      tilt: T.MathUtils.radToDeg(tilt),
    })
    g.street = this.turning ? 'Returning to Rio' : assist > 0 ? 'Terrain assist' : 'Cessna 172'
    g.streetText()
  }
}
