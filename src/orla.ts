// The geometry of a barraquinha is illustrative. Only the courts, Postos,
// rental stations and shore alignments come from the existing OSM surveys.
import type { Batch, XYZ } from './mesh'
import { Studio, resident, tau } from './rioForms'
import type { Court } from './espacos'
import { rng } from './roads'

export function rally(b: Batch, court: Court, ground: (x: number, z: number) => number) {
  const [x, z, a, l, w, sport] = court
  if (sport !== 5 || l < 10 || w < 4.6) return false
  const center = new Studio(b, [x, ground(x, z), z], a)
  const seed = Math.round(x * 253 + z * 71)
  // Four successive contacts cross the net, straight then diagonal.
  const stations = [
    [-3.15, -1.23],
    [3.15, -1.23],
    [-3.15, 1.23],
    [3.15, 1.23],
  ]
  const players = stations.map(([u, v]) => {
    const [px, , pz] = center.at(u + Math.sign(u) * 0.2, 0, v)
    return new Studio(b, [px, ground(px, pz), pz], a - (Math.sign(u) * Math.PI) / 2)
  })
  if (players.some((p) => Math.abs(p.origin[1] - center.origin[1]) > 0.31)) return false
  for (const [i, p] of players.entries()) resident(p, seed + 176387 * i, 'rally', i % 2 ? 0x108fba : 0xffbf25, i)
  center.kind = 97
  center.tag = a
  center.oval(0, 2.53, 0, 0.107, 0.107, 0.107, 0xffdf5a, 18)
  return true
}

// Closed, tapered rails. Each section changes foil thickness and rocker
// independently so that the boards read correctly from the side as well.
function board(f: Studio, x: number, color: number, lean: number) {
  const n = 16
  for (let j = 0; j <= 22; j++) {
    const t = j / 22,
      a = Math.PI * t
    const w = 0.267 * Math.pow(Math.sin(0.29 + 2.85 * t), 0.57) * (1 - 0.84 * t ** 12)
    const y = 0.051 + 1.97 * t,
      z = 0.18 + lean * t + 0.112 * t ** 5 + 0.041 * (1 - t) ** 6
    for (let k = 0; k < n; k++) {
      const c = Math.cos((tau * k) / n),
        s = Math.sin((tau * k) / n)
      const stripe = Math.abs(c) < 0.04
      f.point(
        [x + w * c, y, z + 0.036 * (0.35 + 0.65 * Math.sin(a)) * s],
        [c * 0.16, -0.03 * Math.cos(a), s],
        stripe ? 0xd2a872 : Math.abs(c) > 0.91 || j > 16 ? color : 0xfff9e4,
      )
    }
    if (j) f.join(n)
  }
  f.pipe(
    [
      [x, 0.163, 0.192],
      [x, 0.102, 0.407],
      [x + 0.23, 0.046, 0.45],
      [x + 0.267, 0.042, 0.185],
      [x + 0.197, 0.033, 0.09],
    ],
    0.009,
    0x22232a,
    5,
  )
  for (const s of [-1, 1])
    f.pipe(
      [
        [x + 0.12 * s, 0.33, 0.202],
        [x + 0.13 * s, 0.276, 0.276],
        [x + 0.14 * s, 0.232, 0.313],
      ],
      [0.044, 0.027, 0.003],
      color,
    )
}

export function rescue(b: Batch, p: XYZ, a: number, seed: number) {
  const f = new Studio(b, p, a)
  board(f, -0.47, 0xf14419, -0.28)
  f.pipe(
    [
      [-0.56, 0.15, -0.15],
      [-0.56, 2.95, -0.15],
    ],
    0.024,
    0xe6d9ba,
  )
  b.quad(
    f.at(-0.56, 2.35, -0.15),
    f.at(0.17, 2.35, -0.15),
    f.at(0.17, 2.89, -0.15),
    f.at(-0.56, 2.89, -0.15),
    0xffcb1b,
    56,
  )
  resident(new Studio(b, f.at(0.36, 0, 0.14), a), seed + 5, 'guard', 0xf2c42a)
}

export function beachSet(
  b: Batch,
  x: number,
  y: number,
  z: number,
  angle: number,
  tone: number,
  near: boolean,
  seed: number,
) {
  const f = new Studio(b, [x, y, z], angle),
    r = rng(seed)
  const h = 2.19 + 0.32 * r(),
    rad = 1.06 + 0.29 * r()
  f.pipe(
    [
      [0, -0.28, 0],
      [0, h + 0.046, 0],
    ],
    0.023,
    0xc5a878,
  )
  const cloth = (t: number, a: number, lip = 0): XYZ => {
    const drape = Math.sin(a * 4) ** 2
    const radius = t * rad * (1 - 0.047 * drape * t)
    return f.at(Math.cos(a) * radius, h - 0.16 * t - 0.31 * t * t - 0.044 * drape * t - lip, Math.sin(a) * radius)
  }
  // Eight stitched gores under tension over the ribs, with scalloped valance.
  const sub = near ? 5 : 2
  for (let j = 0; j < 8 * sub; j++) {
    const a = (tau * j) / (8 * sub),
      t = (tau * (j + 1)) / (8 * sub)
    const c = Math.floor(j / sub) % 2 || seed % 3 === 0 ? tone : 0xfff4d7
    const cuts = near ? 4 : 2
    for (let i = 0; i < cuts; i++)
      b.quad(cloth(i / cuts, a), cloth((i + 1) / cuts, a), cloth((i + 1) / cuts, t), cloth(i / cuts, t), c, 100)
    const hem = (u: number) => 0.107 + 0.063 * Math.sin(u * 4) ** 2
    b.quad(cloth(1, a), cloth(1, a, hem(a)), cloth(1, t, hem(t)), cloth(1, t), c, 100)
    if (near && j % sub === 0) b.bar(cloth(0.01, a, 0.035), cloth(1, a, 0.01), 0.012, 0xddd6bd, 3, false)
  }
  if (!near) return
  f.oval(0, h + 0.031, 0, 0.061, 0.039, 0.061, 0xf7edcf)
  for (const s of [-1, 1]) {
    const u = 0.557 * s
    for (const d of [-0.256, 0.256]) {
      const k = u + d
      f.pipe(
        [
          [k, -0.065, 0.342],
          [k, 0.326, -0.121],
          [k, 0.84, -0.323],
        ],
        0.019,
        0xbac4c4,
        6,
      )
      f.pipe(
        [
          [k, -0.06, -0.22],
          [k, 0.377, 0.291],
          [k, 0.48, 0.273],
          [k, 0.48, -0.214],
        ],
        0.018,
        0xc2cdca,
        6,
      )
    }
    for (let j = 0; j < 7; j++) {
      const a = u - 0.24 + j * 0.069,
        c = j % 2 ? tone : 0xe5e1ce
      const pts = [
        [0.379, 0.29],
        [0.293, 0.042],
        [0.33, -0.124],
        [0.532, -0.181],
        [0.846, -0.327],
      ]
      for (let t = 1; t < pts.length; t++) {
        const [h, v] = pts[t - 1],
          [l, w] = pts[t]
        b.quad(f.at(a, h, v), f.at(a + 0.069, h, v), f.at(a + 0.069, l, w), f.at(a, l, w), c, 100)
      }
    }
  }
  if (seed % 4 === 0) board(f, 0.04, seed % 8 ? 0x14aaa7 : 0xf76431, -0.54)
  else {
    f.box(0, 0.142, 0.55, 0.355, 0.301, 0.271, 0x217a9e)
    f.box(0, 0.304, 0.55, 0.373, 0.058, 0.283, 0xeeeada)
    f.pipe(
      [
        [-0.18, 0.219, 0.55],
        [-0.18, 0.385, 0.55],
        [-0.14, 0.42, 0.55],
        [0.14, 0.42, 0.55],
        [0.18, 0.383, 0.55],
        [0.18, 0.219, 0.55],
      ],
      0.012,
      0xf8ebc4,
    )
    f.loft(
      0.06,
      0.58,
      [
        [0.334, 0.029],
        [0.35, 0.037],
        [0.454, 0.037],
        [0.467, 0.03],
        [0.469, 0.001],
      ],
      0xcb4033,
    )
  }
}

// Curved pressed mudguards, hubs, rim, basket ribs and rear reflector on
// the orange hire bicycles. Attach to the survey-aligned station frame.
export function bikeDetails(b: Batch, p: XYZ, a: number) {
  const f = new Studio(b, p, a)
  for (const v of [-0.515, 0.515]) {
    const arc = (r: number, t: number): XYZ => [0, 0.335 + r * Math.cos(t), v + r * Math.sin(t)]
    const rim: XYZ[] = [],
      guard: XYZ[] = []
    for (let j = 0; j <= 24; j++) {
      rim.push(arc(0.294, (tau * j) / 24))
      if (j <= 12) guard.push(arc(0.368, Math.PI * (j / 12 - 0.5)))
    }
    f.pipe(rim, 0.012, 0xb8bcb1, 5)
    f.pipe(guard, 0.036, 0xef7320, 7)
    f.pipe(
      [
        [-0.076, 0.335, v],
        [0.076, 0.335, v],
      ],
      0.029,
      0xb3afa4,
    )
  }
  f.pipe(
    [
      [-0.075, 0.307, -0.06],
      [0.076, 0.307, -0.06],
    ],
    0.092,
    0x303337,
  )
  for (const s of [-1, 1]) {
    f.pipe(
      [
        [s * 0.271, 1.01, -0.25],
        [s * 0.251, 1.044, -0.34],
        [0, 1.04, -0.361],
      ],
      0.021,
      0x28292b,
    )
    f.pipe(
      [
        [s * 0.17, 0.744, -0.52],
        [s * 0.192, 0.976, -0.51],
        [s * 0.192, 0.976, -0.846],
        [s * 0.167, 0.744, -0.807],
      ],
      0.013,
      0x333838,
    )
  }
  f.oval(0, 0.63, 0.762, 0.052, 0.031, 0.016, 0xdb3226)
}
