import { waterHeight } from './swell'
import type { Marine } from './marina'
import { onPier } from './landmarkSites'

export const launches = [
  { name: 'Baía de Guanabara', x: 28100, z: 1600, yaw: 2.76 },
  { name: 'Copacabana', x: 26900, z: 5580, yaw: -1.18 },
  { name: 'Lagoa Rodrigo de Freitas', x: 23340, z: 5300, yaw: Math.PI },
]

type Barrier = { x: number; z: number; dx: number; dz: number; len2: number; r: number }
export class Channel {
  private bins = new Map<number, Barrier[]>()
  shore?: Uint8Array
  private height: (x: number, z: number) => number
  constructor(height: (x: number, z: number) => number) {
    this.height = height
  }
  private line(x: number, z: number, a: number, b: number, r: number) {
    const dx = a - x,
      dz = b - z
    const edge = { x, z, dx, dz, len2: Math.max(0.000001, dx * dx + dz * dz), r }
    for (let i = Math.floor((Math.min(x, a) - r) / 64); i <= Math.floor((Math.max(x, a) + r) / 64); i++)
      for (let j = Math.floor((Math.min(z, b) - r) / 64); j <= Math.floor((Math.max(z, b) + r) / 64); j++) {
        const key = i + 2048 * j
        if (!this.bins.has(key)) this.bins.set(key, [])
        this.bins.get(key)!.push(edge)
      }
  }
  index(data: Marine) {
    this.bins.clear()
    for (const [, rings] of data.piers)
      for (const p of rings) {
        for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2)
          this.line(p[j], p[j + 1], p[i], p[i + 1], 1.35)
      }
    for (const [x, z, kind, length, yaw] of data.boats) {
      const r = length * (kind === 3 ? 0.112 : 0.16)
      const dx = Math.sin(yaw) * (length * 0.5 - r),
        dz = -Math.cos(yaw) * (length * 0.5 - r)
      this.line(x - dx, z - dz, x + dx, z + dz, r + 1.4)
    }
    for (const [x, z] of data.buoys) this.line(x, z, x, z, 1.85)
  }
  blocked(x: number, z: number) {
    if (Math.abs(x) > 39990 || Math.abs(z) > 23990 || onPier(x, z) || this.height(x, z) > 0.055) return true
    // shore.png is a vertically flipped distance field at 20 m spacing.
    // Resolve the zero contour continuously instead of snapping to pixels.
    if (this.shore) {
      const u = 2000 + x / 20,
        v = 1200 - z / 20,
        i = Math.floor(u),
        j = Math.floor(v),
        k = i + j * 4001
      const s = this.shore,
        fx = u - i,
        fz = v - j
      if (
        ((1 - fx) * s[k] + fx * s[k + 1]) * (1 - fz) + ((1 - fx) * s[k + 4001] + fx * s[k + 4002]) * fz <
        1.15
      )
        return true
    }
    const edges = this.bins.get(Math.floor(x / 64) + 2048 * Math.floor(z / 64))
    if (edges)
      for (const e of edges) {
        const a = x - e.x,
          b = z - e.z,
          t = Math.max(0, Math.min(1, (a * e.dx + b * e.dz) / e.len2))
        if ((a - t * e.dx) ** 2 + (b - t * e.dz) ** 2 < e.r * e.r) return true
      }
    return false
  }
  fits(x: number, z: number, yaw: number) {
    const dx = 3.35 * Math.sin(yaw),
      dz = -3.35 * Math.cos(yaw)
    return !this.blocked(x, z) && !this.blocked(x + dx, z + dz) && !this.blocked(x - dx, z - dz)
  }
}

export class Hull {
  x = 0
  z = 0
  y = 0
  yaw = 0
  pitch = 0
  roll = 0
  speed = 0
  drift = 0
  steer = 0
  rpm = 0
  private heave = 0
  private pitchRate = 0
  private rollRate = 0
  private turn = 0
  reset(x: number, z: number, yaw: number, t: number, storm: number) {
    this.x = x
    this.z = z
    this.yaw = yaw
    this.y = waterHeight(x, z, t, storm)
    this.heave = this.pitch = this.roll = this.pitchRate = this.rollRate = this.turn = 0
    this.speed = this.drift = this.steer = this.rpm = 0
  }
  advance(
    channel: Channel,
    dt: number,
    t: number,
    storm: number,
    thrust: number,
    helm: number,
    slow: boolean,
  ) {
    const steps = Math.max(1, Math.ceil(dt * 120)),
      h = dt / steps
    let hit = false
    for (let i = 1; i <= steps; i++) {
      const time = t - dt + i * h
      const v = this.speed,
        abs = Math.abs(v),
        plane = Math.min(1, abs / 13)
      this.steer += (helm - this.steer) * (1 - Math.exp(-6 * h))
      this.rpm += (Math.abs(thrust) - this.rpm) * (1 - Math.exp(-4 * h))
      // Forward thrust, reverse bucket, quadratic hull drag and keel grip.
      const power = slow ? 0 : thrust * (v * thrust < 0 ? 9 : thrust > 0 ? 6.9 : 3.7)
      this.speed +=
        h * (power - v * (0.23 - 0.17 * plane + abs * (v < 0 ? 0.081 : 0.0067) + (slow ? 1.05 : 0)))
      this.turn += (this.steer * Math.tanh(v * 0.29) * (1.13 - 0.017 * abs) - this.turn) * h * 4.1
      this.drift += h * (-v * this.turn - this.drift * (4.6 - 1.83 * plane))
      const yaw = this.yaw + h * this.turn,
        s = Math.sin(yaw),
        c = Math.cos(yaw)
      const x = this.x + h * (s * this.speed + c * this.drift),
        z = this.z + h * (-c * this.speed + s * this.drift)
      if (channel.fits(x, z, yaw)) {
        this.x = x
        this.z = z
        this.yaw = yaw
      } else {
        hit = true
        this.speed = -0.12 * v
        this.turn = this.drift = 0
      }
      // Four sprung buoyancy stations. Average displacement drives heave,
      // fore/aft and port/starboard differences drive pitch and roll.
      let level = 0,
        trim = 0,
        heel = 0
      for (let a = -1; a <= 1; a += 2)
        for (let b = -1; b <= 1; b += 2) {
          const water = waterHeight(
            this.x + 2.73 * a * s + 1.06 * b * c,
            this.z - 2.73 * a * c + 1.06 * b * s,
            time,
            storm,
          )
          level += water
          trim += water * a
          heel += water * b
        }
      const lift = 0.16 * plane
      const buoyancy = 69 * (level * 0.25 + lift - this.y) - 11 * this.heave
      this.heave += h * Math.max(-9.81, buoyancy)
      this.y += this.heave * h
      this.pitchRate +=
        h * (50 * (trim / 10.92 + 0.05 * plane + 0.011 * power - this.pitch) - 10 * this.pitchRate)
      this.rollRate += h * (42 * (heel / 4.24 - 0.018 * this.turn * v - this.roll) - 8 * this.rollRate)
      this.pitch += h * this.pitchRate
      this.roll += h * this.rollRate
    }
    return hit
  }
}
