// Small swept sections, spun profiles and soft forms. Local u runs along a
// frontage, +v faces the street. Transported sections also work on sloping sites.
import { Batch, type XYZ } from './mesh'
import { rng } from './roads'

export const tau = 2 * Math.PI
const unit = (x: number, y: number, z: number): XYZ => {
  const n = Math.hypot(x, y, z) || 1
  return [x / n, y / n, z / n]
}
const cross = (a: XYZ, b: XYZ) =>
  unit(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
export class Studio {
  c: number
  s: number
  kind = 95
  tag = 0
  b: Batch
  origin: XYZ
  constructor(b: Batch, origin: XYZ, a = 0) {
    this.b = b
    this.origin = origin
    this.c = Math.cos(a)
    this.s = Math.sin(a)
  }
  at(u: number, h: number, v: number): XYZ {
    return [this.origin[0] + this.c * u + this.s * v, this.origin[1] + h, this.origin[2] + this.s * u - this.c * v]
  }
  box(u: number, h: number, v: number, w: number, y: number, d: number, color: number, kind = 0, tilt = 0) {
    this.b.box(...this.at(u, h, v), w, y, d, color, -Math.atan2(this.s, this.c), kind, tilt)
  }
  // Octahedral normals use the existing UV channel. Decode per vertex so
  // triangles spanning the fold interpolate in 3D rather than in UV space.
  point(p: XYZ, normal: XYZ, color: number) {
    if (this.kind >= 101 && this.kind <= 104) {
      this.b.point(...this.at(...p), color, this.kind, p[1] - 1.397, p[2], Math.atan2(this.s, this.c))
      return
    }
    const [u, y, v] = normal
    const x = u * this.c + v * this.s,
      z = this.s * u - this.c * v
    const len = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1
    const tag = this.kind === 96 ? this.tag + Math.min(0.96, Math.max(0, p[1] * 0.51)) : this.tag
    this.b.point(
      ...this.at(...p),
      color,
      this.kind,
      z < 0 ? (x < 0 ? -1 : 1) * (1 - Math.abs(y) / len) : x / len,
      z < 0 ? (y < 0 ? -1 : 1) * (1 - Math.abs(x) / len) : y / len,
      tag,
    )
  }
  join(n: number) {
    const k = this.b.p.length / 3 - 2 * n
    for (let j = 0; j < n; j++) {
      const a = k + j,
        b = k + ((j + 1) % n)
      this.b.ix.push(a, b, a + n, b, b + n, a + n)
    }
  }
  // Radius can vary along the spline. Project the previous radial axis
  // into the next normal plane to keep bent tubes from twisting.
  pipe(path: XYZ[], radius: number | number[], color: number, n = 7) {
    let axis: XYZ = [0, 1, 0]
    for (let i = 0; i < path.length; i++) {
      const a = path[Math.max(0, i - 1)],
        b = path[Math.min(path.length - 1, i + 1)]
      const t = unit(b[0] - a[0], b[1] - a[1], b[2] - a[2])
      if (Math.abs(t[0] * axis[0] + t[1] * axis[1] + t[2] * axis[2]) > 0.97)
        axis = Math.abs(t[0]) < 0.7 ? [1, 0, 0] : [0, 0, 1]
      const side = cross(t, axis)
      axis = cross(side, t)
      const [x, y, z] = path[i],
        r = typeof radius === 'number' ? radius : radius[i]
      for (let j = 0; j < n; j++) {
        const c = Math.cos((tau * j) / n),
          s = Math.sin((tau * j) / n)
        const u = axis[0] * c + side[0] * s,
          h = axis[1] * c + side[1] * s,
          v = axis[2] * c + side[2] * s
        this.point([x + r * u, y + r * h, z + r * v], [u, h, v], color)
      }
      if (i) this.join(n)
    }
  }
  // A ring is [elevation, horizontal radius, depth radius, forward offset].
  loft(x: number, z: number, rings: number[][], color: number, n = 12) {
    for (let i = 0; i < rings.length; i++) {
      const [h, r, d = r, v = 0] = rings[i],
        a = rings[Math.max(0, i - 1)],
        b = rings[Math.min(i + 1, rings.length - 1)]
      for (let j = 0; j < n; j++) {
        const c = Math.cos((tau * j) / n),
          s = Math.sin((tau * j) / n)
        const slope = (a[1] - b[1]) * c * c + ((a[2] ?? a[1]) - (b[2] ?? b[1])) * s * s
        this.point(
          [x + r * c, h, z + v + d * s],
          unit(c, slope / Math.max(0.002, b[0] - a[0]), (s * r) / d),
          color,
        )
      }
      if (i) this.join(n)
    }
  }
  oval(x: number, h: number, z: number, w: number, y: number, d: number, col: number, n = 9) {
    const bands = Math.ceil(n * 0.55)
    for (let i = 0; i <= bands; i++) {
      const a = Math.PI * (i / bands - 0.5)
      for (let j = 0; j < n; j++) {
        const u = Math.cos(a) * Math.cos((tau * j) / n),
          v = Math.cos(a) * Math.sin((tau * j) / n),
          t = Math.sin(a)
        this.point([x + w * u, h + y * t, z + d * v], unit(u / w, t / y, v / d), col)
      }
      if (i) this.join(n)
    }
  }
}

// Clothing, face and limbs share the same local frame. The court shader
// drives each player's vertical reach by the time until their next touch.
export function resident(
  f: Studio,
  seed: number,
  pose: 'rally' | 'watch' | 'guard' | 'talk' | 'seated',
  shirt: number,
  phase = 0,
) {
  const r = rng(seed)
  const skin = [0x915437, 0xca875e, 0x693d2b, 0xae6e4a, 0xe0ab82][Math.floor(r() * 5)]
  const hair = r() > 0.8 ? 0x643f29 : 0x29211d
  const rally = pose === 'rally',
    guard = pose === 'guard'
  const shorts = guard ? 0xc6231b : [0x183141, 0x28467a, 0x283434, 0x923e2c][Math.floor(r() * 4)]
  if (rally) {
    f.kind = 96
    f.tag = phase
  }
  for (const s of [-1, 1]) {
    const x = s * (rally ? 0.204 : 0.139),
      z = s * 0.089
    if (pose === 'seated') {
      // Origin lowered by 29 cm to put the hips on a 52 cm seat.
      const drift = s * (0.1 + r() * 0.045)
      f.oval(drift, 0.345, 0.565, 0.061, 0.054, 0.136, 0x292524)
      f.pipe(
        [[drift, 0.354, 0.51], [drift, 0.46, 0.492], [x, 0.655, 0.453],
          [x, 0.805, 0.43], [x, 0.854, 0.396], [x, 0.867, 0.274], [s * 0.107, 0.898, 0.021]],
        [0.047, 0.057, 0.083, 0.085, 0.093, 0.098, 0.116], shorts, 10
      )
    } else {
      f.oval(x, 0.055, z + 0.06, 0.057, 0.053, 0.137, rally ? skin : 0x302a22)
      f.pipe(
        [
          [x, 0.055, z],
          [x, 0.137, z],
          [s * 0.17, 0.34, z * 0.7],
          [s * 0.154, 0.484, 0.077],
          [s * 0.14, 0.57, 0.065],
          [s * 0.112, 0.79, 0],
        ],
        [0.034, 0.038, 0.067, 0.055, 0.06, 0.089],
        skin,
        9,
      )
      f.pipe(
        [
          [s * 0.139, 0.574, 0.057],
          [s * 0.128, 0.713, 0.033],
          [s * 0.102, 0.855, 0],
          [s * 0.095, 0.925, 0],
        ],
        [0.101, 0.112, 0.125, 0.107],
        shorts,
        10,
      )
      f.pipe(
        [
          [s * 0.14, 0.579, 0.057],
          [s * 0.139, 0.598, 0.057],
        ],
        0.103,
        0xede6d6,
        10,
      )
    }
    if (rally) f.kind = 101 + phase
    const elbow: XYZ = rally ? [s * 0.263, 1.728, 0.184] : [s * 0.285, 1.17, 0.072]
    const hand: XYZ = rally
      ? [s * 0.086, 2.013, 0.191]
      : guard
        ? [s * 0.156, 0.984, 0.226]
        : [s * 0.115, 1.174, 0.303]
    const mid: XYZ = [(elbow[0] + hand[0]) * 0.5, (elbow[1] + hand[1]) * 0.5, (elbow[2] + hand[2]) * 0.5]
    f.pipe([[s * 0.175, 1.393, 0], elbow, mid, hand], [0.067, 0.049, 0.045, 0.031], skin, 9)
    f.pipe(
      [
        [s * 0.123, 1.397, 0],
        [s * 0.203, 1.406, 0.01],
        [s * 0.243, rally ? 1.54 : 1.264, rally ? 0.081 : 0.043],
      ],
      [0.067, 0.089, 0.077],
      shirt,
      10,
    )
    f.oval(...hand, 0.048, 0.079, 0.044, skin)
    if (rally) f.kind = 96
    f.oval(s * 0.092, 1.59, 0.016, 0.018, 0.032, 0.017, skin, 6)
  }
  f.loft(
    0,
    0,
    [
      [0.847, 0.203, 0.155],
      [0.909, 0.212, 0.151],
      [1.038, 0.164, 0.119],
      [1.28, 0.197, 0.142],
      [1.392, 0.235, 0.122],
      [1.448, 0.171, 0.1],
      [1.47, 0.072, 0.07],
    ],
    shirt,
  )
  f.loft(
    0,
    0.01,
    [
      [1.43, 0.066],
      [1.56, 0.063],
    ],
    skin,
  )
  f.loft(
    0,
    0.018,
    [
      [1.495, 0.033, 0.05, 0.036],
      [1.519, 0.067, 0.086, 0.021],
      [1.584, 0.092, 0.104],
      [1.673, 0.096, 0.108],
      [1.737, 0.072, 0.082],
      [1.75, 0.009],
    ],
    skin,
    14,
  )
  f.oval(0, 1.694, 0.003, 0.106, 0.084, 0.114, hair)
  f.oval(0, 1.594, 0.125, 0.016, 0.026, 0.018, skin, 7)
  for (const s of [-1, 1]) f.oval(s * 0.039, 1.62, 0.117, 0.017, 0.006, 0.006, hair, 6)
  f.pipe(
    [
      [-0.026, 1.557, 0.115],
      [0, 1.554, 0.12],
      [0.026, 1.557, 0.115],
    ],
    0.0036,
    0x633128,
    6,
  )
  for (const s of [-1, 1]) {
    f.pipe(
      [
        [s * 0.022, 1.635, 0.123],
        [s * 0.042, 1.639, 0.116],
        [s * 0.063, 1.633, 0.102],
      ],
      0.0041,
      hair,
      6,
    )
    f.oval(s * 0.032, 1.622, 0.122, 0.003, 0.003, 0.002, 0xffffff, 5)
  }
  if (pose === 'watch') {
    const apron = seed % 2 ? 0x336342 : 0x274978
    f.loft(
      0,
      0,
      [
        [0.68, 0.234, 0.167],
        [0.845, 0.224, 0.168],
        [0.951, 0.215, 0.161],
        [0.975, 0.212, 0.158],
      ],
      apron,
    )
    f.b.quad(
      f.at(-0.168, 0.947, 0.167),
      f.at(0.168, 0.947, 0.167),
      f.at(0.122, 1.306, 0.157),
      f.at(-0.122, 1.306, 0.157),
      apron,
      100,
    )
    for (const s of [-1, 1]) {
      f.pipe(
        [
          [s * 0.095, 1.294, 0.153],
          [s * 0.114, 1.432, 0.102],
          [s * 0.082, 1.467, 0.043],
          [s * 0.089, 1.45, -0.076],
        ],
        0.018,
        apron,
        8,
      )
    }
    f.box(0, 1.075, 0.165, 0.228, 0.103, 0.009, 0x487773)
    f.box(0, 1.125, 0.171, 0.228, 0.012, 0.008, 0xeadfbf)
  }
  if (guard || pose === 'watch' || (rally && r() > 0.4)) {
    const color = guard ? 0xd22c21 : 0xf1edde
    f.oval(0, 1.711, 0.008, 0.113, 0.081, 0.12, color)
    f.oval(0, 1.672, 0.135, 0.113, 0.012, 0.1, color)
  }
  if (guard) {
    f.oval(0, 1.62, 0.125, 0.098, 0.024, 0.012, 0x202b37)
    f.oval(0, 0.99, 0.283, 0.364, 0.1, 0.104, 0xe03b14, 16)
    f.pipe(
      [
        [-0.32, 1, 0.279],
        [-0.21, 1.41, 0.17],
        [0.18, 1.42, 0.145],
        [0.32, 1, 0.28],
      ],
      0.018,
      0x303031,
    )
  }
  f.kind = 95
  f.tag = 0
}
