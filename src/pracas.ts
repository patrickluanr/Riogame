import type { RecordProp } from './packets'
// Rio public space and ground-level water details, emitted in the paving worker.
import type { Shop } from './lojas'
import earcut from 'earcut'
import { read } from './data'
import { Bucket, type Strip } from './surface'
import { body, type Body } from './collision'
import { rng, closest, along } from './roads'
import type { Batch, XYZ } from './mesh'

type Site = [
  number,
  number,
  'park' | 'garden' | 'square' | 'table' | 'play' | 'banca' | 'pool' | 'fountain',
  number,
  number[]?,
]
export async function loadPracas() {
  const sites: Site[] = JSON.parse(new TextDecoder().decode(await read('data/pracas.bin')))
  const grid = new Bucket<Site>(180)
  for (const site of sites) {
    const [x, z] = site
    grid.add(site, x - 171, z - 171, x + 171, z + 171)
  }
  return grid
}
type Free = (x: number, z: number, r: number) => boolean
type Height = (x: number, z: number) => number
type Solid = (value: Body) => void
function frame(x: number, y: number, z: number, a: number) {
  const c = Math.cos(a),
    s = Math.sin(a)
  return (u: number, h: number, v: number): XYZ => [x + c * u - s * v, y + h, z + s * u + c * v]
}

// Split blades, fan palms and bromeliad rosettes. Two bent surfaces per
// leaf share the prop batch. The fragment shader cuts the outline and veins.
export function rosette(b: Batch, x: number, y: number, z: number, size: number, seed: number, type: number) {
  const random = rng(seed)
  const count = type === 1 ? 7 : 10
  const phase = random() * Math.PI
  const hue = [0x467237, 0x326338, 0x648139, 0x698c46, 0x3b7939][Math.abs(seed) % 5]
  for (let i = 0; i < count; i++) {
    const p = frame(x, y, z, phase + i * 2.4)
    const reach = size * (0.38 + 0.59 * random()),
      rise = size * (1.05 - (reach / size) * 0.52 + 0.22 * random()) * (type === 1 ? 1.42 : 0.78)
    const w = size * (type === 1 ? 0.177 : type === 2 ? 0.144 : 0.094)
    const tip = rise * (type === 1 ? 1.26 : 0.64 + random() * 0.61)
    const tone = i % 3 === 1 ? 0x829e3c : hue
    const v = b.p.length / 3
    for (const [d, h, r, t] of [
      [0, 0, 0.13, 0],
      [reach * 0.49, rise, 1, 0.54],
      [reach, tip, 0.62, 1],
    ]) {
      for (const s of [-1, 1]) b.point(...p(w * s * r, h, d), tone, 62, (s + 1) * 0.5, t, type)
    }
    b.ix.push(v, v + 1, v + 2, v + 2, v + 1, v + 3, v + 2, v + 3, v + 4, v + 4, v + 3, v + 5)
  }
  if (type === 0 && random() < 0.61) {
    for (let j = 0; j < 3; j++) {
      const p = frame(x, y, z, phase + j * 2.1)
      b.quad(
        p(-0.06, 0.31 * size, 0),
        p(0.06, 0.31 * size, 0),
        p(0.04, 0.79 * size, 0.14),
        p(-0.04, 0.79 * size, 0.14),
        j === 1 ? 0xf89922 : 0xdb3520,
        62,
      )
    }
  }
}

// Street-aligned planting beds. Conform each corner to the pavement and
// avoid spanning a ramp or the raised end of a walk. The rim is flush
// enough to step over; only the living trunk is a collision obstacle.
export function treeBed(
  b: Batch, x: number, y: number, z: number, s: Strip, size: number, seed: number, height: Height,
) {
  const width = Math.min(.605, .535 * size)
  const length = Math.min(.94, width * (1.37 + .09 * (seed % 4)))
  const point = (u: number, v: number, h: number): XYZ => {
    const a = x + u * s.dx - v * s.dz
    const c = z + u * s.dz + v * s.dx
    return [a, height(a, c) + h, c]
  }
  const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]]
  const loop = (inset: number, h: number) =>
    corners.map(([u, v]) => point(u * (length - inset), v * (width - inset), h))
  const h = seed % 3 === 0 ? .067 : .044
  const top = loop(0, h)
  if (top.some(p => Math.abs(p[1] - h - y) > .091)) return false
  const soil = loop(.079, .019), lip = loop(.079, h), base = loop(0, -.027)
  const ring = seed % 5 === 0 ? 0x978272 : 0xb5b1a5
  const center = b.p.length / 3
  b.point(x, y + .022, z, 0x594637, 5)
  for (const p of soil) b.point(...p, 0x594637, 5)
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4
    b.quad(top[i], top[j], lip[j], lip[i], ring, 24)
    b.quad(base[i], base[j], top[j], top[i], ring, 24)
    b.quad(lip[i], lip[j], soil[j], soil[i], 0x87796a, 24)
    b.ix.push(center, center + i + 1, center + j + 1)
  }
  // Root flares just above the soil, entirely inside the rim.
  for (let i = 0; i < 4; i++) {
    const a = seed % 121 + i * 1.571
    const u = Math.cos(a), v = Math.sin(a)
    const tip = point(u * (length - .12), v * (width - .12), .019)
    b.quad(point(u * .17 - v * .06, v * .17 + u * .06, .026),
      point(u * .14, v * .14, .148), tip, point(u * .17 + v * .06, v * .17 - u * .06, .026), 0x514032, 5)
  }
  return true
}

// Narrow cast-concrete troughs like the planted sidewalks at Jardim Botânico.
// The long axis points along the kerb.
export function trough(b: Batch, x: number, y: number, z: number, a: number, seed: number) {
  const p = frame(x, y, z, a)
  const stone = seed % 2 ? 0xb8afa1 : 0x90877b
  b.box(...p(0, 0.107, 0), 1.46, 0.33, 0.49, stone, -a, 24)
  b.box(...p(0, 0.276, 0), 1.54, 0.117, 0.553, stone, -a, 23)
  b.box(...p(0, 0.34, 0), 1.375, 0.035, 0.43, 0x493929, -a)
  for (let i = -1; i <= 1; i++)
    rosette(b, ...p(0.467 * i, 0.33, 0), i ? 0.322 : 0.42, seed + i, Math.abs(seed + i) % 2)
}

function table(b: Batch, x: number, y: number, z: number, a: number, picnic: boolean, solid: Solid) {
  const p = frame(x, y, z, a),
    concrete = 0xb0a99c
  if (picnic) {
    for (let j = -2; j <= 2; j++) b.box(...p(0, 0.782, j * 0.152), 1.88, 0.084, 0.145, 0x995836, -a)
    for (const s of [-1, 1]) {
      b.box(...p(0.586 * s, 0.397, 0), 0.147, 0.78, 0.715, concrete, -a, 24)
      b.box(...p(0, 0.44, 0.734 * s), 1.86, 0.083, 0.326, 0xa5673e, -a)
      for (const k of [-1, 1]) b.box(...p(0.59 * k, 0.17, 0.732 * s), 0.148, 0.49, 0.29, concrete, -a)
    }
    solid(body(x, z, a, 0.959, 0.919))
    return
  }
  b.bar(p(0, -0.14, 0), p(0, 0.739, 0), 0.158, concrete, 24)
  b.box(...p(0, 0.772, 0), 0.846, 0.124, 0.846, 0xd9cdb4, -a, 23)
  b.quad(
    p(-0.345, 0.838, -0.345),
    p(0.345, 0.838, -0.345),
    p(0.345, 0.838, 0.345),
    p(-0.345, 0.838, 0.345),
    0xf5dcad,
    63,
  )
  // A game of damas in progress. Pieces sit on the dark inlaid squares.
  if (Math.floor(x + z) & 1) {
    for (const square of [2, 6, 9, 13, 16, 20, 34, 45, 47, 50, 59, 63]) {
      const u = ((square & 7) - 3.5) * .08625
      const v = ((square >> 3) - 3.5) * .08625
      b.bar(p(u, .837, v), p(u, .858, v), .032, square < 32 ? 0xcc4326 : 0xefe0be, 3, false)
    }
  }
  solid(body(x, z, a, 0.43, 0.43))
  for (let j = 0; j < 4; j++) {
    const u = 0.794 * Math.cos(j * Math.PI * 0.5),
      v = 0.794 * Math.sin(j * Math.PI * 0.5)
    b.bar(p(u, -0.14, v), p(u, 0.424, v), 0.089, concrete, 24)
    b.bar(p(u, 0.39, v), p(u, 0.486, v), 0.204, 0xd3c3ac, 24)
    const [sx, , sz] = p(u, 0, v)
    solid(body(sx, sz, a, 0.185, 0.185))
  }
}

function playground(b: Batch, x: number, y: number, z: number, a: number, blue: boolean, solid: Solid) {
  const p = frame(x, y, z, a),
    rail = blue ? 0x197bba : 0x22a56f,
    bright = 0xf1bb20
  for (const s of [-1, 1]) {
    b.bar(p(-0.79, -0.24, s * 0.39), p(-0.79, 1.95, s * 0.39), 0.046, rail, 3)
    b.bar(p(-1.53, -0.21, s * 0.39), p(-0.79, 1.22, s * 0.39), 0.046, rail, 3)
    b.bar(p(-0.81, 1.46, s * 0.325), p(1.16, 0.366, s * 0.325), 0.067, bright)
    b.bar(p(-0.79, 1.94, s * 0.39), p(-0.27, 1.56, s * 0.35), 0.045, rail, 3)
  }
  for (let j = 0; j < 5; j++)
    b.box(...p(-1.39 + 0.136 * j, 0.19 + 0.243 * j, 0), 0.182, 0.062, 0.791, bright, -a, 3)
  b.box(...p(-0.805, 1.226, 0), 0.44, 0.09, 0.862, rail, -a)
  b.bar(p(-0.652, 1.239, 0), p(1.18, 0.185, 0), 0.09, 0xe74b22, 3, false)
  for (const sign of [-1, 1]) {
    b.quad(
      p(-0.672, 1.279, 0),
      p(-0.672, 1.279, 0.34 * sign),
      p(1.2, 0.204, 0.34 * sign),
      p(1.2, 0.204, 0),
      0xef4928,
      3,
    )
  }
  b.box(...p(1.336, 0.164, 0), 0.353, 0.091, 0.705, 0xe64b2e, -a)
  b.box(...p(1.31, -0.006, 0), 0.16, 0.31, 0.45, rail, -a)
  solid(body(x, z, a, 1.56, 0.451))
}

// Reject conflicts across the interior as well as around the perimeter.
// Horizontal water must not cut through a sloping lawn or a building.
function basin(b: Batch, ring: number[], fountain: boolean, free: Free, ground: Height, solid: Solid) {
  let lo = Infinity,
    hi = -Infinity,
    x0 = Infinity,
    x1 = -Infinity
  const edges: [number, number, number, number][] = []
  const probe = (x: number, z: number, r: number) => {
    const h = ground(x, z)
    lo = Math.min(lo, h)
    hi = Math.max(hi, h)
    return lo > 0.28 && hi - lo < 0.47 && free(x, z, r)
  }
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const x = ring[i],
      z = ring[i + 1],
      dx = ring[j] - x,
      dz = ring[j + 1] - z
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.94))
    for (let k = 0; k < n; k++) if (!probe(x + (dx * k) / n, z + (dz * k) / n, 0.62)) return
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    edges.push([x, z, dx, dz])
  }
  for (let a = x0 + 0.6; a < x1; a += 1.2) {
    const hits: number[] = []
    for (const [x, z, dx, dz] of edges) if (x > a !== x + dx > a) hits.push(z + (dz * (a - x)) / dx)
    hits.sort((u, v) => u - v)
    for (let i = 0; i + 1 < hits.length; i += 2) {
      for (let v = hits[i]; v < hits[i + 1]; v += 1.2) if (!probe(a, v, 0.88)) return
    }
  }
  const y = hi + (fountain ? 0.335 : 0.101)
  const k = b.p.length / 3
  for (const [x, z] of edges) b.point(x, y, z, 0x168f9d, 64, x - x0, z - edges[0][1], Number(fountain))
  for (const i of earcut(ring)) b.ix.push(k + i)
  for (const [x, z, dx, dz] of edges) {
    const angle = Math.atan2(dz, dx),
      width = Math.hypot(dx, dz)
    const u = x + dx * 0.5,
      v = z + dz * 0.5
    b.box(u, (y + lo) * 0.5, v, width + 0.04, y - lo + 0.126, 0.211, 0xddd4bc, -angle, 23)
    solid(body(u, v, angle, width * 0.5 + 0.025, 0.124))
  }
  return true
}

// Folded shutters, illustrated newspaper racks and a shallow green canopy.
function banca(
  b: Batch,
  x: number,
  y: number,
  z: number,
  a: number,
  side: number,
  slot: number,
  solid: Solid,
) {
  const p = frame(x, y, z, a)
  const green = 0x145546
  b.box(...p(0, 1.13, 0), 2.84, 2.39, 1.192, green, -a, 3)
  b.box(...p(0, 2.42, side * 0.081), 3.18, 0.175, 1.62, 0xbcbfb6, -a, 3)
  b.box(...p(0, 2.156, side * 0.618), 2.94, 0.329, 0.13, 0x183c36, -a, 3)
  const face = (u: number, offset: number, h: number, w: number, height: number, k: number, tag: number) => {
    const v = offset * side
    const d = side * w * 0.5
    b.quad(
      p(u - d, h, v),
      p(u + d, h, v),
      p(u + d, h + height, v),
      p(u - d, h + height, v),
      0xe7d9b9,
      k,
      1,
      1,
      tag,
    )
  }
  face(0, 0.696, 2.023, 2.817, 0.259, 37, slot)
  face(0, 0.606, 0.39, 2.692, 1.59, 68, 0)
  for (let i = 0; i < 4; i++)
    b.box(...p(0, 0.404 + i * 0.404, side * 0.649), 2.76, 0.041, 0.142, 0xa5b8b5, -a, 3)
  for (const k of [-1, 1]) {
    b.box(...p(k * 1.422, 1.17, 0), 0.027, 1.61, 1.11, 0x8e9d95, -a, 29)
    b.box(...p(k * 0.467, 1.166, 0.622 * side), 0.042, 1.64, 0.06, green, -a)
  }
  solid(body(x, z, a, 1.445, 0.727))
}

export function furnishPracas(
  b: Batch,
  sites: Bucket<Site>,
  x: number,
  z: number,
  free: Free,
  ground: Height,
  roads: Bucket<Strip>,
  solid: Solid,
  names: Shop[],
  record?: RecordProp,
) {
  const water: number[][] = []
  const dry = (u: number, v: number) => {
    for (const ring of water) {
      if (inRing(ring, u, v)) return false
    }
    return true
  }
  const local = sites.near(x, z)
  for (const [u, v, kind, , ring] of local) {
    if (!ring || Math.hypot(u - x, v - z) > 168) continue
    if (dry(u, v) && basin(b, ring, kind === 'fountain', free, ground, solid)) water.push(ring)
  }
  for (const [u, v, kind, id, ring] of local) {
    if (ring || Math.hypot(u - x, v - z) > 133) continue
    let a = (id % 61) * 0.1,
      gap = Infinity,
      side = 1
    for (const s of roads.near(u, v)) {
      if (s.road.kind) continue
      const hit = closest(s, u, v),
        off = hit.dist - s.road.width * 0.5
      if (off < gap) {
        gap = off
        a = along(s) - Math.PI * 0.5
        side = hit.lateral > 0 ? -1 : 1
      }
    }
    if (kind === 'banca') {
      if (names.length >= 46 || !dry(u, v) || gap < 1.03 || !free(u, v, 1.68)) continue
      const y = ground(u, v)
      const p = frame(u, y, v, a)
      if (
        y < 0.57 ||
        [-1.37, 1.37].some((t) => {
          const [px, , pz] = p(t, 0, 0)
          return Math.abs(ground(px, pz) - y) > 0.126
        })
      )
        continue
      const slot = names.push([u, v, 'JORNAIS  •  REVISTAS', 'newsagent']) - 1
      const emit = () => banca(b, u, y, v, a, side, slot, solid)
      if (record) record('kiosk', u, y, v, emit)
      else emit()
      continue
    }
    const seed = Math.imul(Math.round(u * 10) ^ id, 48271) ^ Math.imul(Math.round(v * 10), 17957)
    const plant = kind === 'garden' || ((kind === 'park' || kind === 'square') && Math.abs(seed) % 3 !== 0)
    if ((kind === 'park' || kind === 'square') && gap > 9.5) continue
    const r = kind === 'play' ? 1.76 : plant ? 0.96 : kind === 'table' ? 1.41 : 1.08
    if (!dry(u, v) || gap < r + 0.65 || !free(u, v, r)) continue
    const h = ground(u, v)
    if (
      h < 0.55 ||
      [ground(u - r, v), ground(u + r, v), ground(u, v - r), ground(u, v + r)].some(
        (t) => Math.abs(t - h) > 0.136,
      )
    )
      continue
    if (plant) {
      if (kind === 'square') {
        const emit = () => {
          trough(b, u, h, v, a, seed)
          solid(body(u, v, a, 0.77, 0.28))
        }
        if (record) record('planter', u, h, v, emit)
        else emit()
      } else {
        for (let i = 0; i < 4; i++) {
          const px = u + 0.395 * Math.cos(i * 2.4),
            pz = v + 0.395 * Math.sin(i * 2.4)
          rosette(b, px, ground(px, pz) - 0.035, pz, i ? 0.47 : 0.58, seed + i, i % 3)
        }
      }
    } else if (kind === 'play') playground(b, u, h, v, a, !!(seed & 1), solid)
    else table(b, u, h, v, a, kind === 'table', solid)
  }
  return dry
}

export function curbDetail(b: Batch, x: number, y: number, z: number, a: number, seed: number, solid: Solid) {
  const p = frame(x, y, z, a)
  if (seed % 5 < 3) {
    trough(b, x, y, z, a, seed)
    solid(body(x, z, a, 0.773, 0.28))
  } else if (seed % 5 === 3) {
    // Paired galvanised bicycle stands.
    for (const u of [-0.43, 0.43]) {
      for (const v of [-0.19, 0.19]) {
        b.bar(p(u, -0.05, v), p(u, 0.689, v), 0.029, 0x767e80, 3)
        b.bar(p(u, 0.689, v), p(u, 0.77, v * 0.63), 0.029, 0x767e80, 3)
      }
      b.bar(p(u, 0.77, -0.121), p(u, 0.77, 0.121), 0.029, 0x767e80, 3)
      solid(body(x + Math.cos(a) * u, z + Math.sin(a) * u, a, 0.052, 0.217))
    }
  } else {
    // Raised metal lixeira with an open mesh basket.
    b.bar(p(0, -0.12, 0), p(0, 0.71, 0), 0.046, 0x343f40, 3)
    for (const h of [0.69, 1.07]) {
      for (const k of [-1, 1]) {
        b.bar(p(-0.424, h, k * 0.214), p(0.424, h, k * 0.214), 0.024, 0x3e6660, 3, false)
        b.bar(p(0.42 * k, h, -0.213), p(0.42 * k, h, 0.213), 0.024, 0x3e6660, 3, false)
      }
    }
    for (let j = -4; j <= 4; j++) {
      const u = j * 0.103
      for (const v of [-0.21, 0.21]) b.bar(p(u, 0.69, v), p(u, 1.065, v), 0.016, 0x607472, 3, false)
      b.bar(p(u, 0.695, -0.21), p(u, 0.695, 0.21), 0.016, 0x607472, 3, false)
    }
    solid(body(x, z, a, 0.449, 0.24))
  }
}

// The understorey is keyed to the actual nearby trunk coordinates, and
// remains independent of canopy streaming order and the viewer's heading.
export function understory(
  b: Batch,
  x: number,
  y: number,
  z: number,
  ground: Height,
  free: Free,
  near: boolean,
) {
  const seed = Math.imul(Math.round(x * 100), 73856093) ^ Math.imul(Math.round(z * 100), 19349663)
  const random = rng(seed)
  const n = near ? 4 : 2
  for (let j = 0; j < n; j++) {
    const a = random() * 6.28,
      r = 0.72 + random() * 2.52
    const u = x + Math.cos(a) * r,
      v = z + Math.sin(a) * r
    const size = 0.47 + random() * 0.69
    const h = ground(u, v)
    if (h < 0.65 || Math.abs(h - y) > r * 0.82 || !free(u, v, size)) continue
    rosette(b, u, h - 0.084, v, size, seed + j, ((seed + j) >>> 0) % 3)
  }
  if (!near) return
  if (random() < 0.49) {
    // Hanging epiphytes at the trunk rather than a new tree.
    rosette(b, x + 0.12, y + 1.33 + random() * 1.1, z, 0.48, seed, 0)
  } else {
    for (let j = 0; j < 3; j++) {
      const p = frame(x, y, z, random() * 6.28)
      const [u, , v] = p(0.86, 0, 0)
      const h = ground(u, v)
      if (Math.abs(h - y) < 0.57) b.bar(p(0.07, 0.39, 0), [u, h - 0.038, v], 0.088, 0x574837, 5, false)
    }
  }
}

// Furniture for the 48 cm service strip on ordinary residential streets.
// +v faces the walking route. All parts share a single destructible owner.
export function narrowCurb(
  b: Batch, x: number, y: number, z: number, a: number, seed: number,
  shop: Shop | undefined, record: RecordProp, solid: Solid,
) {
  const p = frame(x, y, z, a)
  const box = (u: number, h: number, v: number, w: number, l: number, d: number, color: number) =>
    b.box(...p(u, h, v), w, l, d, color, -a, 3)
  const steel = 0x3d4848
  const variant = seed % 9
  if (shop && variant < 5) {
    const food = /^(restaurant|bar|cafe|bakery|fast_food|ice_cream|convenience|supermarket|greengrocer)$/.test(shop[3])
    if (food && variant < 3) {
      // Stackable vented beverage crates and coloured bottle necks.
      record('trashBin', x, y, z, () => {
        const paint = [0xb43320, 0xe7a924, 0x24724d, 0x236598][seed % 4]
        for (const i of [-1, 1]) {
          const u = i * 0.245
          const count = i === 1 ? 1 : 2 + (seed & 1)
          for (let j = 0; j < count; j++) {
            const h = j * 0.268
            box(u, h + 0.12, 0, 0.45, 0.258, 0.302, paint)
            box(u, h + 0.23, 0, 0.468, 0.045, 0.32, paint)
            box(u, h + 0.177, 0, 0.144, 0.042, 0.308, 0x382d20)
          }
          box(u, count * 0.268 - 0.013, 0, 0.401, 0.01, 0.256, 0x312d22)
          for (let j = -2; j <= 2; j++)
            b.bar(p(u + j * 0.076, count * 0.268 - 0.016, 0.058),
              p(u + j * 0.076, count * 0.268 + 0.054, 0.058), 0.022, 0x375239, 3)
        }
        solid(body(x, z, a, 0.48, 0.16))
      })
    } else {
      // Two-sided hand-lettered cavalete with a timber frame.
      record('newspaperBox', x, y, z, () => {
        for (const i of [-1, 1]) {
          for (const j of [-1, 1])
            b.bar(p(j * 0.31, -0.022, i * 0.15), p(j * 0.31, 1.05, i * 0.023), 0.033, 0x996036, 3, false)
          box(0, i === 1 ? 1.01 : 0.256, 0, 0.65, 0.044, 0.136, 0xb78450)
        }
        box(0, 0.63, 0, 0.592, 0.746, 0.071, 0x203637)
        for (const dir of [-1, 1]) {
          const w = dir * .274, v = dir * .041
          b.quad(p(-w, .813, v), p(w, .813, v), p(w, .965, v), p(-w, .965, v),
            seed & 16 ? 0x293d34 : 0x864123, 89, 1, 1, seed & 16 ? 30 : 31)
        }
        for (let i = 1; i < 6; i++)
          box(0, .882 - .089 * i, 0, .27 + ((seed >> i) % 16) / 100, .014, .076, 0xe8e3cd)
        solid(body(x, z, a, 0.35, 0.17))
      })
    }
  } else if (variant < 4) {
    record('planter', x, y, z, () => {
      const clay = [0xb66442, 0x965033, 0xbaaca0, 0x77857a][(seed >> 5) & 3]
      for (const i of [-1, 1]) {
        const h = i < 0 ? 0.38 : 0.28
        const [u, , v] = p(i * 0.221, 0, 0)
        b.bar([u, y - 0.025, v], [u, y + h, v], 0.138, clay, 7)
        b.bar([u, y + h - 0.061, v], [u, y + h + 0.012, v], 0.162, clay, 7)
        b.bar([u, y + h, v], [u, y + h + 0.017, v], 0.128, 0x412d1c, 7)
        rosette(b, u, y + h, v, 0.237, seed + i, i < 0 ? 1 : seed % 3)
      }
      solid(body(x, z, a, 0.39, 0.16))
    })
  } else if (variant < 6) {
    record('trashBin', x, y, z, () => {
      const color = seed & 1 ? 0xec621f : 0x317d64
      box(0, 0.51, -0.124, 0.072, 1.13, 0.066, steel)
      box(0, 0.624, 0.028, 0.41, 0.59, 0.233, color)
      box(0, 0.891, 0.021, 0.438, 0.086, 0.277, color)
      box(0, 0.914, 0.026, 0.336, 0.047, 0.204, 0x242d2e)
      box(0, 1.052, 0, 0.454, 0.064, 0.308, color)
      b.quad(p(-.172, .584, .148), p(.172, .584, .148), p(.172, .691, .148), p(-.172, .691, .148),
        color, 89, 1, 1, seed & 1 ? 8 : 27)
      for (const u of [-.145, .145]) box(u, 1.002, -.08, .025, .141, .03, steel)
      solid(body(x, z, a, 0.226, 0.16))
    })
  } else {
    record('bollard', x, y, z, () => {
      const color = variant === 6 ? 0x807e75 : variant === 7 ? 0x345950 : 0x393f43
      const radius = variant === 6 ? 0.116 : 0.071
      for (const u of [-0.48, 0.48]) {
        b.bar(p(u, -0.06, 0), p(u, 0.71, 0), radius, color, 6)
        b.bar(p(u, 0.55, 0), p(u, 0.618, 0), radius + 0.005, seed & 1 ? 0xeab339 : 0xe6e0ca, 6)
        b.bar(p(u, -0.054, 0), p(u, 0.09, 0), radius + 0.039, color, 6)
        const [px, , pz] = p(u, 0, 0)
        solid(body(px, pz, a, radius, radius))
      }
    })
  }
}

// Set back against a shop window, with the door and through route left clear.
export function shopTerrace(
  b: Batch, x: number, y: number, z: number, a: number, seed: number, market: boolean,
  record: RecordProp, solid: Solid,
) {
  const p = frame(x, y, z, a)
  const box = (u: number, h: number, v: number, w: number, l: number, d: number, color: number, mat = 3) =>
    b.box(...p(u, h, v), w, l, d, color, -a, mat)
  if (market) {
    record('planter', x, y, z, () => {
      for (const u of [-0.44, 0.44])
        for (const v of [-0.18, 0.18]) box(u, 0.336, v, 0.055, 0.745, 0.055, 0x6d4e32)
      const rand = rng(seed)
      for (let i = -1; i <= 1; i++) {
        const wood = i ? 0xc4945b : 0x886139
        box(i * 0.356, 0.734, 0, 0.341, 0.122, 0.497, wood, 24)
        box(i * 0.356, 0.788, 0, 0.311, 0.03, 0.459, 0x4e3c27)
        box(i * 0.356, 0.738, -0.25, 0.15, 0.054, 0.008, 0xe5d59d)
        for (let j = 0; j < 8; j++) {
          const tone = [0xe49b26, 0x81a339, 0xc33119][i + 1]
          const u = i * 0.356 + (j % 2 - 0.5) * 0.139
          const v = (Math.floor(j / 2) - 1.5) * 0.114
          b.bar(p(u, 0.789, v), p(u + 0.027, 0.861 + rand() * 0.053, v), 0.053, tone, 3)
        }
      }
      solid(body(x, z, a, 0.532, 0.25))
    })
    return
  }
  record('bench', x, y, z, () => {
    const paint = [0xbf3522, 0xe6b134, 0xe5dcc9, 0x237965, 0x98532e][seed % 5]
    const plastic = seed % 5 !== 4
    box(0, 0.751, 0, 0.613, 0.068, 0.577, paint)
    for (const side of [-1, 1]) {
      const u = side * 0.612
      box(u, 0.431, 0, 0.398, 0.06, 0.41, paint)
      for (const v of [-0.161, 0.161]) {
        box(side * 0.24, 0.35, v, 0.052, 0.77, 0.052, paint)
        box(u - side * 0.15, 0.201, v, 0.043, 0.462, 0.043, paint)
        box(u + side * 0.16, 0.41, v, 0.043, 0.898, 0.043, paint)
      }
      for (const h of [0.665, 0.803])
        box(u + side * 0.16, h, 0, 0.046, plastic ? 0.109 : 0.081, 0.392, paint)
      b.bar(p(side * 0.178, 0.784, 0.047), p(side * 0.178, 0.908, 0.047), 0.037, 0xe5dfcc, 3)
    }
    // A boteco setting with a bottle in a cooler or a pair of condiment bottles.
    if (seed & 8) {
      b.bar(p(0, .785, .095), p(0, .968, .095), .061, seed & 16 ? 0xc54c26 : 0xeeb838)
      b.bar(p(0, .966, .095), p(0, 1.012, .095), .042, 0x5b3a1d)
      b.bar(p(0, 1.01, .095), p(0, 1.098, .095), .019, 0x53311c)
    } else {
      for (const k of [-1, 1]) {
        b.bar(p(k*.039, .785, -.057), p(k*.039, .911, -.057), .028, k > 0 ? 0xe4aa29 : 0xb02c22)
        b.bar(p(k*.039, .911, -.057), p(k*.039, .949, -.057), .013, 0xf1e9d1)
      }
    }
    box(0, 0.845, -0.15, 0.127, 0.12, 0.053, 0x454442)
    box(0, 0.884, -0.15, 0.097, 0.11, 0.028, 0xf1ebdd)
    solid(body(x, z, a, 0.812, 0.296))
  })
}

export function inRing(ring: number[], u: number, v: number) {
  let inside = false
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    if (
      ring[i + 1] > v !== ring[j + 1] > v &&
      u < ring[i] + ((v - ring[i + 1]) * (ring[j] - ring[i])) / (ring[j + 1] - ring[i + 1])
    )
      inside = !inside
  }
  return inside
}

// Fine debris stays near its parent tree. Grade-sample each cluster so
// steep forest trails do not acquire floating patches of grass.
export function groundCover(b: Batch, x: number, z: number, seed: number, ground: Height,
  clear: Free, pit: boolean, blossom?: number) {
  const random = rng(seed)
  const tones = [0x986632, 0x876c34, 0xc28c46, 0x565c25, 0x965533]
  for (let i = 0; i < (pit ? 11 : 15); i++) {
    const a = random() * Math.PI * 2
    const radius = pit ? 0.43 + random() * 0.82 : 0.73 + random() * 2.03
    const u = x + Math.cos(a) * radius, v = z + Math.sin(a) * radius
    const h = ground(u, v)
    if (!clear(u, v, 0.09) || h < 0.3 || Math.abs(ground(u + 0.1, v) - h) > 0.05) continue
    const p = frame(u, h + 0.014, v, random() * Math.PI * 2)
    if (i < (pit ? 2 : 5)) {
      for (let j = 0; j < 7; j++) {
        const lean = (random() - 0.5) * 0.32
        const y = (0.16 + random() * 0.36) * (pit ? 0.38 : 1)
        const idx = b.p.length / 3
        const color = j % 2 ? 0x739446 : 0x597434
        b.point(...p(lean * 0.4 - 0.022, -0.057, 0), 0x394526, 5)
        b.point(...p(lean * 0.4 + 0.022, -0.057, 0), 0x394526, 5)
        b.point(...p(lean, y, lean * Math.sin(j * 4)), color, 5)
        b.ix.push(idx, idx + 1, idx + 2)
      }
    } else {
      const petal = blossom && i % 3 !== 0
      const color = petal ? blossom : tones[Math.floor(random() * tones.length)]
      const r = petal ? 0.039 : 0.049 + random() * 0.047
      b.quad(p(-r, 0, 0), p(0, 0.013, r * 0.46), p(r, 0.006, 0), p(0, 0, -r * 0.43), color, 5)
    }
  }
}

// Public OSM points, separate from the much larger search-only gazetteer.
type FixtureKind =
  | 'info'
  | 'recycle'
  | 'dumpster'
  | 'shower'
  | 'taxi'
  | 'camera'
  | 'vending'
  | 'chicane'
  | 'repair'
  | 'charger'
type FixturePoint = [number, number, FixtureKind]
export async function loadFixtures() {
  const points: FixturePoint[] = JSON.parse(new TextDecoder().decode(await read('data/fixtures.bin')))
  const grid = new Bucket<FixturePoint>(160)
  for (const item of points) grid.add(item, item[0] - 152, item[1] - 152, item[0] + 152, item[1] + 152)
  return grid
}

// Clearance envelopes include caps, mirror brackets and protruding handles.
const envelopes: Record<FixtureKind, [number, number, Parameters<RecordProp>[0]]> = {
  taxi: [0.37, 0.12, 'signPost'],
  info: [0.65, 0.17, 'signPost'],
  camera: [0.18, 0.18, 'lampPost'],
  recycle: [1.11, 0.32, 'trashBin'],
  dumpster: [0.74, 0.51, 'trashBin'],
  vending: [0.5, 0.48, 'kiosk'],
  chicane: [0.69, 0.09, 'fence'],
  shower: [0.34, 0.34, 'lampPost'],
  charger: [0.32, 0.28, 'mailbox'],
  repair: [0.36, 0.28, 'bikeRack'],
}
export function localFixtures(
  b: Batch,
  points: FixturePoint[],
  x: number,
  z: number,
  index: Bucket<Strip>,
  free: Free,
  height: Height,
  solid: Solid,
  record: RecordProp,
) {
  for (const [px, pz, kind] of points) {
    if ((px - x) ** 2 + (pz - z) ** 2 > 150 ** 2) continue
    let nearest: Strip | undefined,
      distance = 24,
      side = 1
    for (const s of index.near(px, pz)) {
      if (s.road.kind || s.road.tier < 1) continue
      const hit = closest(s, px, pz)
      if (hit.dist >= distance) continue
      nearest = s
      distance = hit.dist
      side = hit.lateral > 0 ? 1 : -1
    }
    const angle = nearest ? along(nearest) + (side * Math.PI) / 2 : 0
    const [w, depth, prop] = envelopes[kind]
    // Try the surveyed anchor first. Only nudge a point out of an estimated
    // carriageway at the same station, never longitudinally along the street.
    const shift = nearest ? nearest.road.width / 2 + depth + 0.34 - distance : 0
    for (const offset of shift > 0 && shift < 3 ? [0, shift] : [0]) {
      const u = px + Math.sin(angle) * offset,
        v = pz - Math.cos(angle) * offset
      const y = height(u, v)
      if (y < 0.24) continue
      const p = frame(u, y, v, angle)
      const r = Math.hypot(depth, w / 3)
      if (
        ![(-2 * w) / 3, 0, (2 * w) / 3].every((t) => {
          const [a, , c] = p(t, 0, 0)
          if (!free(a, c, r)) return false
          for (const edge of [-depth, depth]) {
            const [i, , j] = p(t, 0, edge)
            if (Math.abs(height(i, j) - y) > 0.095) return false
          }
          return true
        })
      )
        continue
      record(prop, u, y, v, () => {
        fixtureModel(b, u, y, v, angle, kind)
        solid(body(u, v, angle, w, depth))
      })
      break
    }
  }
}

export function fixtureModel(b: Batch, x: number, y: number, z: number, a: number, kind: FixtureKind) {
  const p = frame(x, y, z, a)
  const box = (u: number, h: number, v: number, w: number, l: number, d: number, c: number, k = 3) =>
    b.box(...p(u, h, v), w, l, d, c, -a, k)
  const sign = (u: number, h: number, v: number, w: number, l: number, c: number, id: number, k = 89) =>
    b.quad(
      p(u - w / 2, h - l / 2, v),
      p(u + w / 2, h - l / 2, v),
      p(u + w / 2, h + l / 2, v),
      p(u - w / 2, h + l / 2, v),
      c,
      k,
      1,
      1,
      id,
    )
  const steel = 0x7c8585,
    dark = 0x30393e,
    white = 0xe9e5d8,
    blue = 0x155781,
    yellow = 0xf6bc34
  if (kind === 'taxi') {
    b.bar(p(0, -0.13, 0), p(0, 2.69, 0), 0.045, steel, 3)
    box(0, 2.38, 0.048, 0.7, 0.56, 0.049, white)
    sign(0, 2.46, 0.075, 0.65, 0.345, blue, 0)
    sign(0, 2.211, 0.076, 0.659, 0.113, dark, 1)
    for (const h of [2.17, 2.57]) box(0, h, -0.036, 0.34, 0.041, 0.054, steel)
    for (const h of [0.51, 0.74]) box(0, h, 0, 0.102, 0.106, 0.105, yellow)
  } else if (kind === 'info') {
    for (const u of [-0.556, 0.556]) box(u, 1.057, 0, 0.096, 2.31, 0.113, dark)
    box(0, 1.37, 0, 1.09, 1.56, 0.077, blue)
    box(0, 2.18, 0, 1.28, 0.091, 0.316, steel)
    sign(0, 1.99, 0.042, 1.025, 0.221, blue, 2)
    sign(0, 1.334, 0.043, 0.974, 1.018, blue, 1, 90)
    sign(0, 0.712, 0.045, 0.832, 0.156, blue, 3)
  } else if (kind === 'recycle') {
    for (let j = 0; j < 4; j++) {
      const u = (j - 1.5) * 0.55,
        paint = [0x2263ad, 0xb3362a, 0x228352, 0xd2911b][j]
      box(u, 0.44, 0, 0.486, 0.94, 0.524, paint)
      box(u, 0.94, 0, 0.526, 0.194, 0.569, paint)
      box(u, 0.905, 0.292, 0.32, 0.089, 0.031, dark)
      sign(u, 0.56, 0.266, 0.445, 0.182, paint, 4 + j)
      for (const k of [-1, 1]) box(u + 0.17 * k, 0.41, 0.266, 0.023, 0.69, 0.029, paint)
    }
  } else if (kind === 'dumpster') {
    box(0, 0.579, 0, 1.327, 0.913, 0.925, 0xdf6425)
    box(0, 1.064, 0, 1.445, 0.132, 0.984, dark)
    for (const i of [-1, 1]) {
      box(i * 0.67, 0.768, 0, 0.084, 0.098, 0.453, steel)
      for (const k of [-1, 1]) box(i * 0.533, 0.075, k * 0.341, 0.127, 0.225, 0.155, dark)
      box(0.556 * i, 0.677, 0.466, 0.093, 0.396, 0.026, white)
    }
    for (let j = -3; j <= 3; j++) box(j * 0.18, 1.14, 0, 0.031, 0.047, 0.916, steel)
    sign(0, 0.69, 0.467, 0.731, 0.252, 0xc04b12, 8)
    sign(0, 0.405, 0.467, 0.855, 0.126, dark, 26)
  } else if (kind === 'vending') {
    box(0, 0.933, 0, 0.96, 1.945, 0.816, 0x176581)
    box(-0.101, 1.087, 0.414, 0.654, 0.985, 0.034, dark)
    for (let j = 0; j < 4; j++) {
      for (let k = 0; k < 6; k++)
        box(
          k * 0.101 - 0.355,
          0.764 + j * 0.226,
          0.438,
          0.078,
          0.157,
          0.057,
          [0x468fb4, 0xd29320, 0xa64136, 0x61a855][(j + k) % 4],
        )
      box(-0.101, 0.664 + j * 0.226, 0.44, 0.642, 0.032, 0.046, white)
    }
    box(0.34, 1.315, 0.415, 0.166, 0.238, 0.035, dark)
    sign(0.34, 1.09, 0.417, 0.137, 0.077, 0x146153, 30)
    box(0, 0.337, 0.415, 0.666, 0.218, 0.03, dark)
    sign(0, 1.744, 0.416, 0.844, 0.223, blue, 10)
  } else if (kind === 'camera') {
    b.bar(p(0, -0.18, 0), p(0, 5.54, 0), 0.083, steel, 3)
    box(0, 4.26, 0, 0.288, 0.524, 0.25, white)
    box(0, 5.41, 0.24, 0.104, 0.08, 0.583, dark)
    box(0, 5.33, 0.471, 0.256, 0.227, 0.426, white)
    box(0, 5.31, 0.699, 0.167, 0.124, 0.033, dark)
    sign(0, 4.26, 0.13, 0.26, 0.13, blue, 14)
  } else if (kind === 'chicane') {
    for (const u of [-0.625, 0.625]) box(u, 0.441, 0, 0.086, 1.04, 0.083, yellow)
    for (const h of [0.946, 0.441]) box(0, h, 0, 1.303, 0.086, 0.083, yellow)
    for (const u of [-0.44, 0, 0.44]) box(u, 0.946, 0, 0.155, 0.089, 0.087, white)
  } else if (kind === 'shower') {
    b.bar(p(0, -0.19, 0), p(0, 2.55, 0), 0.052, steel, 3)
    b.bar(p(0, 2.53, 0), p(0, 2.48, 0.413), 0.033, steel, 3)
    b.bar(p(0, 2.48, 0.413), p(0, 2.42, 0.413), 0.106, dark, 3)
    box(0, 1.121, 0.054, 0.125, 0.091, 0.126, blue)
    sign(0, 1.75, 0.068, 0.456, 0.148, blue, 12)
  } else {
    box(0, 0.735, 0, 0.457, 1.55, 0.394, kind === 'charger' ? 0x248066 : 0xc35625)
    box(0, 0.948, 0.207, 0.273, 0.216, 0.044, dark)
    sign(0, 1.329, 0.205, 0.409, 0.126, blue, kind === 'charger' ? 11 : 13)
    for (const side of [-1, 1]) {
      b.bar(p(side * 0.191, 1.136, 0.02), p(side * 0.29, 0.37, 0.111), 0.016, dark, 3, false)
      b.bar(p(side * 0.29, 0.37, 0.111), p(side * 0.189, 0.823, 0.171), 0.016, dark, 3, false)
    }
  }
}
