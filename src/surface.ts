import { curbOffset, type Corner } from './junctions'
import { isPromenade, bound, closestInto, chainage, type Closest, type Road, type Segment } from './roads'

// Name-derived flags are fixed for a road's lifetime (tiles are cached and
// names never mutate), so resolve the regexes once per Road instead of on
// every locate()/walkWidth() candidate. WeakMap: evicted tiles collect.
const waterfrontRoads = new WeakMap<Road, boolean>()
const promenadeRoads = new WeakMap<Road, boolean>()
export function waterfront(s: Segment) {
  let hit = waterfrontRoads.get(s.road)
  if (hit === undefined)
    waterfrontRoads.set(
      s.road,
      (hit = /^Avenida (Atlântica|Delfim Moreira|Vieira Souto|Lúcio Costa)$/.test(s.road.name)),
    )
  return hit
}
export function promenade(s: Segment) {
  let hit = promenadeRoads.get(s.road)
  if (hit === undefined) promenadeRoads.set(s.road, (hit = isPromenade(s.road.name)))
  return hit
}
// Walk width depends only on the road and the side sign; cache all three
// signs per strip (strips are rebuilt per neighbourhood, hence WeakMap).
const walkWidths = new WeakMap<Segment, [negative: number, centre: number, positive: number]>()
export function walkWidth(s: Segment, side = 0) {
  if (s.walkSpan) return side ? s.walkSpan[side > 0 ? 1 : 0] : Math.max(...s.walkSpan)
  const slot = side > 0 ? 2 : side < 0 ? 0 : 1
  let widths = walkWidths.get(s)
  if (!widths) walkWidths.set(s, (widths = [NaN, NaN, NaN]))
  if (!Number.isNaN(widths[slot])) return widths[slot]
  const r = s.road,
    bits = r.walks ?? 0
  return (widths[slot] =
    r.kind || r.tier < 0 || r.tier === 6 || bits === 4 || (!bits && !r.tier)
      ? 0
      : bits && side && !(bits & (side > 0 ? 1 : 2))
        ? 0
        : waterfront(s)
          ? 2.16
          : r.tier === 0
            ? 1.27
            : bits === 3 && r.tier > 2
              ? 2.12
              : 1.69)
}
export const rise = (s: Segment) => (s.road.tier < 0 ? 0.115 : 0)
export type Grade = { x: number; z: number; n: number; values: Float32Array }
export type Strip = Segment & {
  heights: number[]
  rules?: { station: number; dir: number; kind: number; id: number }[]
  signals?: { d: number; axis: number }[]
  corners?: Corner[]
  crossings?: number[]
  crossingFlags?: Map<number, number>
  drives?: [station: number, side: number][]
}
const key = (x: number, z: number) => x + 10000 * z
export class Bucket<T> {
  corners?: Bucket<Corner>
  bins = new Map<number, T[]>()
  size: number
  constructor(size = 24) {
    this.size = size
  }
  add(item: T, x: number, z: number, u: number, v: number) {
    for (let i = Math.floor(x / this.size); i <= Math.floor(u / this.size); i++)
      for (let j = Math.floor(z / this.size); j <= Math.floor(v / this.size); j++) {
        const k = key(i, j)
        if (!this.bins.has(k)) this.bins.set(k, [])
        this.bins.get(k)!.push(item)
      }
  }
  near(x: number, z: number) {
    return this.bins.get(key(Math.floor(x / this.size), Math.floor(z / this.size))) ?? []
  }
}
export function roadIndex<T extends Segment>(roads: T[], margin = 17) {
  const index = new Bucket<T>()
  for (const s of roads) {
    const x = s.a + s.dx * s.length,
      z = s.b + s.dz * s.length,
      w = margin + s.road.width * 0.5
    for (const c of (s as Segment & { corners?: Corner[] }).corners ?? []) {
      const radius = c.radius + 2
      if (!index.corners) index.corners = new Bucket()
      index.corners.add(c, c.x - radius, c.z - radius, c.x + radius, c.z + radius)
    }
    index.add(s, Math.min(x, s.a) - w, Math.min(z, s.b) - w, Math.max(x, s.a) + w, Math.max(z, s.b) + w)
  }
  return index
}

export function cornerDistance<T>(index: Bucket<T>, x: number, z: number) {
  let off = Infinity
  if (index.corners)
    for (const c of index.corners.near(x, z)) {
      const dist = curbOffset(c, x, z)
      if (dist >= -2 && dist < off) off = dist
    }
  return off
}
export function nearestCrossing(s: Strip, station: number) {
  let ds = Infinity
  if (s.crossings) for (const k of s.crossings) if (Math.abs(station - k) < Math.abs(ds)) ds = station - k
  return ds
}
// A 13.5 cm sidewalk descends over the outer 1.35 m at a mapped crossing.
export const curbBevel = 0.039
export const parkingWidth = 2.61
export const parkingLip = 0.22
export function crossingInfo(s: Strip, station: number) {
  if (!s.crossingFlags) return 0
  // Subtracting the interpolated distance can change a station's low bits.
  for (const [d, flags] of s.crossingFlags) if (Math.abs(d - station) < .001) return flags
  return 0
}
export function curbHeight(s: Strip, d: number, off: number, side = 0) {
  if (side < 0 && waterfront(s)) {
    off -= parkingWidth
    if (off < -1e-6) return 0
  }
  const bevel = bound(curbBevel - off, 0, curbBevel) * 0.64
  let ramp = 1
  if (s.crossings) {
    const delta = nearestCrossing(s, d)
    if (!(crossingInfo(s, d - delta) & 4))
      ramp = bound(Math.max((Math.abs(delta) - 1.12) / 0.82, (off - 0.18) / 1.35), 0, 1)
  }
  if (s.drives)
    for (const [station, k] of s.drives)
      if (side * k > 0)
        ramp = Math.min(ramp, bound(Math.max((Math.abs(d - station) - 1.52) / 0.8, (off - 0.18) / 1.35), 0, 1))
  return (0.135 - bevel) * ramp
}

// Shared, globally aligned grade. Kernels preserve the plane of a sustained climb.
// Interpolate on the very same diagonal as the rendered pavement.
export function gradeAt(g: Grade, x: number, z: number) {
  const a = bound((x - g.x) * 0.2, 0, g.n - 1.0001),
    b = bound((z - g.z) * 0.2, 0, g.n - 1.0001)
  const i = Math.floor(a),
    j = Math.floor(b),
    u = a - i,
    v = b - j,
    n = g.n,
    k = i + j * n,
    h = g.values
  return u + v <= 1
    ? h[k] * (1 - u - v) + h[k + 1] * u + h[k + n] * v
    : h[k + n + 1] * (u + v - 1) + h[k + 1] * (1 - v) + h[k + n] * (1 - u)
}
export function roadHeight(g: Grade, s: Strip, x: number, z: number, _t: number) {
  if (!s.road.kind) return gradeAt(g, x, z) + rise(s)
  const lateral = (z - s.b) * s.dx - (x - s.a) * s.dz
  const station = chainage(s, (x - s.a) * s.dx + (z - s.b) * s.dz, lateral)
  if (s.heights.length < 2) return s.heights[0] ?? gradeAt(g, x, z)
  const u = bound(station / s.length, 0, 1) * (s.heights.length - 1),
    i = Math.min(s.heights.length - 2, Math.floor(u))
  return s.heights[i] + (s.heights[i + 1] - s.heights[i]) * (u - i)
}
export function locate(g: Grade, index: Bucket<Strip>, x: number, z: number, car: boolean, reference = NaN) {
  let best = Infinity,
    ground = 0,
    name = '',
    nearest: Strip | undefined,
    d = Infinity
  const p: Closest = { dist: 0, t: 0, x: 0, z: 0, lateral: 0 }
  for (const s of index.near(x, z)) {
    if (car && s.road.tier < 0) continue
    closestInto(s, x, z, p)
    const off = p.dist - s.road.width / 2
    // Every remaining score term is >= 0 except the final -1/0.15, so a
    // candidate already at best + 1 cannot win; skip its height lookup.
    if (off - 1 >= best) continue
    const h = roadHeight(g, s, x, z, p.t)
    // Keep drivers on their own deck at a grade-separated crossing.
    const penalty = Number.isFinite(reference)
      ? Math.max(0, Math.abs(h - reference) - 0.55) * 8
      : s.road.kind
        ? 1.5
        : 0
    const beyond = Math.max(
      0,
      Math.abs((x - s.a) * s.dx + (z - s.b) * s.dz - s.length * 0.5) - s.length * 0.5,
    )
    const score =
      (s.road.kind < 0 && !Number.isFinite(reference) ? 1 : 0) +
      penalty +
      Math.min(3, beyond) * 0.68 +
      off +
      (off > 0 ? 0 : s.road.tier < 0 ? 0.15 : -1)
    if (score >= best) continue
    best = score
    d = p.dist
    nearest = s
    name = s.road.name
    const width = walkWidth(s, p.lateral)
    const extent = width && p.lateral < 0 && waterfront(s) ? parkingWidth + parkingLip : width
    ground = h
    if (off > 0 && off <= extent) {
      const along = (x - s.a) * s.dx + (z - s.b) * s.dz
      ground += curbHeight(s, chainage(s, along, p.lateral), off, p.lateral)
    }
  }
  let off = d - (nearest?.road.width ?? 0) * 0.5
  if (off > 0 && nearest && !nearest.road.kind && nearest.road.tier > 0) {
    const corner = cornerDistance(index, x, z)
    if (corner < off) {
      off = corner
      if (off <= 0.0001) ground = gradeAt(g, x, z)
    }
  }
  return { ground, off, name, nearest, d }
}
