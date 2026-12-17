import { bound, closest, type Segment } from './roads'
import { gradeAt, roadIndex, type Grade } from './surface'

// Resample the DEM along the street axis instead of draping the entire
// carriageway over hillside contours. Shared grid nodes keep junctions welded.
export function roadbed(g: Grade, segments: Segment[]) {
  const raw = { ...g, values: g.values.slice() }
  const index = roadIndex(
    segments.filter((s) => s.road.tier > 0 && !s.road.kind),
    12,
  )
  const active: number[] = []
  const corridor = new Uint8Array(g.values.length)
  for (let j = 1; j < g.n - 1; j++)
    for (let i = 1; i < g.n - 1; i++) {
      const x = g.x + i * 5,
        z = g.z + j * 5,
        k = j * g.n + i
      let best = Infinity,
        height = 0
      for (const s of index.near(x, z)) {
        const p = closest(s, x, z),
          off = p.dist - s.road.width * 0.5
        if (off > 10 || off >= best) continue
        best = off
        height = gradeAt(raw, p.x, p.z)
      }
      if (best > 10) continue
      const change = height - raw.values[k]
      g.values[k] += change * bound((10 - best) / 3, 0, 1) * bound(Math.abs(change) * 3, 0, 1)
      if (best < 7) {
        active.push(k)
        corridor[k] = 1
      }
    }
  // Symmetric relaxation only where grades are abrupt. Each pass reads
  // an immutable grid so tile order cannot introduce directional bias.
  for (let pass = 0; pass < 5; pass++) {
    const h = g.values.slice()
    for (const k of active) {
      let delta = 0
      for (const n of [k - 1, k + 1, k - g.n, k + g.n]) {
        if (!corridor[n]) continue
        const d = h[n] - h[k]
        delta += d - bound(d, -0.84, 0.84)
      }
      g.values[k] = h[k] + delta * 0.21
    }
  }
  fitSlopes(g, segments, raw)
  // Lock approaches to the globally sampled deck endpoints, even when
  // the opposite portal lies outside the active stream window.
  const locks = new Map<number, { weight: number; sum: number; blend: number; anchor: boolean }>()
  const seen = new Set<number>()
  for (const { road } of segments) {
    if (!road.kind || road.tier <= 0 || seen.has(road.id)) continue
    seen.add(road.id)
    const v = road.points
    for (const at of [0, v.length - 2]) {
      if (at === 0 ? road.joinStart : road.joinEnd) continue
      const x = v[at],
        z = v[at + 1],
        height = road.portals?.[at === 0 ? 0 : 1] ?? gradeAt(raw, x, z)
      const u = Math.floor((x - g.x) / 5),
        w = Math.floor((z - g.z) / 5)
      for (let j = Math.max(1, w - 5); j <= Math.min(g.n - 2, w + 5); j++)
        for (let i = Math.max(1, u - 5); i <= Math.min(g.n - 2, u + 5); i++) {
          const d = Math.hypot(g.x + 5 * i - x, g.z + 5 * j - z),
            k = j * g.n + i
          // Only flatten the carriageway entering the structure. The former
          // wide radius also raised adjacent streets under a nearby viaduct.
          const onAnchor = (i === u || i === u + 1) && (j === w || j === w + 1)
          const tunnel = road.kind < 0
          const falloff = onAnchor
            ? 0
            : bound((d - 5.05) / Math.max(tunnel ? 8.6 : 4.5, road.width * 0.58), 0, 1)
          const blend = 1 - falloff * falloff * (3 - 2 * falloff)
          if (blend <= 0) continue
          const prior = locks.get(k)
          if (prior?.anchor && !onAnchor) continue
          const weight = blend / Math.max(0.01, d * d)
          if (!prior || (onAnchor && !prior.anchor))
            locks.set(k, { weight, sum: weight * height, blend, anchor: onAnchor })
          else {
            prior.sum += height * weight
            prior.weight += weight
            prior.blend = Math.max(prior.blend, blend)
          }
        }
    }
  }
  // Opposed ramps can share a grid node. Blend the constraints once so
  // swapping road tile order does not move a bridge approach.
  for (const [i, lock] of locks) g.values[i] += (lock.sum / lock.weight - g.values[i]) * lock.blend
  return raw
}

// Project each road cross-section onto the same triangle basis used by
// gradeAt. Neighbouring streets compete on one continuous surface, avoiding
// cracks that result from levelling each ribbon independently.
function fitSlopes(g: Grade, segments: Segment[], raw: Grade) {
  const h = g.values,
    n = g.n
  const samples: number[] = [],
    reference: number[] = []
  const indices: number[] = [],
    weights: number[] = [],
    limits: number[] = []
  const corners = (x: number, z: number, scale: number) => {
    const a = (x - g.x) / 5,
      b = (z - g.z) / 5,
      i = Math.floor(a),
      j = Math.floor(b),
      k = i + j * n
    const u = a - i,
      v = b - j
    if (u + v <= 1) {
      indices.push(k, k + 1, k + n)
      weights.push((1 - u - v) * scale, u * scale, v * scale)
    } else {
      indices.push(k + n + 1, k + 1, k + n)
      weights.push((u + v - 1) * scale, (1 - v) * scale, (1 - u) * scale)
    }
  }
  const add = (x: number, z: number, dx: number, dz: number, limit: number) => {
    if (Math.min(x - g.x, z - g.z, g.x + (n - 1) * 5 - x, g.z + (n - 1) * 5 - z) < Math.hypot(dx, dz) + 0.01)
      return
    corners(x - dx, z - dz, -1)
    corners(x + dx, z + dz, 1)
    limits.push(limit)
  }
  for (const s of segments) {
    if (s.road.tier < 1 || s.road.kind) continue
    const count = Math.ceil(s.length / 3)
    for (let j = 0; j < count; j++) {
      const d = ((j + 0.5) * s.length) / count,
        x = s.a + d * s.dx,
        z = s.b + d * s.dz
      const span = Math.min(s.road.width * 0.48, 6)
      // Anchor the lane axis to the measured vertical profile. Give some
      // freedom for the 25 cm quantization and the superelevation of bends.
      if (x > g.x + 5 && z > g.z + 5 && x < g.x + (n - 2) * 5 && z < g.z + (n - 2) * 5) {
        samples.push(x, z)
        reference.push(gradeAt(raw, x, z))
      }
      add(x, z, -span * s.dz, span * s.dx, span * 0.036)
      if (span > 2.5) add(x, z, -1.6 * s.dz, 1.6 * s.dx, 0.067)
      if (s.length > 4) add(x, z, s.dx * 2.3, s.dz * 2.3, s.road.tier >= 4 ? 0.51 : 0.83)
    }
  }
  // Distribute center height error on the same barycentric basis as
  // gradeAt. Limit the influence of one DEM outlier on the adjacent lane.
  for (let step = 0; step < 19; step++) {
    if (step < 9)
      for (let i = 0; i < reference.length; i++) {
        const x = samples[2 * i],
          z = samples[2 * i + 1]
        const diff = gradeAt(g, x, z) - reference[i]
        if (Math.abs(diff) < 0.25) continue
        const correction = bound(diff - bound(diff, -0.44, 0.25), -1.15, 1.4) * 0.245
        const sx = (x - g.x) / 5,
          sz = (z - g.z) / 5
        const a = Math.floor(sx),
          b = Math.floor(sz)
        const u = sx - a,
          v = sz - b,
          k = a + b * n
        const diagonal = u + v > 1
        h[diagonal ? k + n + 1 : k] -= Math.abs(1 - u - v) * correction
        h[k + 1] -= (diagonal ? 1 - v : u) * correction
        h[k + n] -= (diagonal ? 1 - u : v) * correction
      }
    for (let j = 0; j < limits.length; j++) {
      const i = step % 2 ? limits.length - 1 - j : j
      const first = i * 6
      let delta = 0
      for (let k = first; k < first + 6; k++) delta += h[indices[k]] * weights[k]
      if (Math.abs(delta) <= limits[i]) continue
      const error = (delta - Math.sign(delta) * limits[i]) * 0.39
      for (let k = first; k < first + 6; k++)
        h[indices[k]] = Math.max(0.09, h[indices[k]] - weights[k] * error)
    }
  }
}
