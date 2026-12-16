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
  fitSlopes(g, segments)
  // Lock approaches to the globally sampled deck endpoints, even when
  // the opposite portal lies outside the active stream window.
  const seen = new Set<number>()
  for (const { road } of segments) {
    if (!road.kind || road.tier <= 0 || seen.has(road.id)) continue
    seen.add(road.id)
    const v = road.points
    for (const at of [0, v.length - 2]) {
      if (at === 0 ? road.joinStart : road.joinEnd) continue
      const x = v[at],
        z = v[at + 1],
        height = gradeAt(raw, x, z)
      const u = Math.floor((x - g.x) / 5),
        w = Math.floor((z - g.z) / 5)
      for (let j = Math.max(1, w - 5); j <= Math.min(g.n - 2, w + 5); j++)
        for (let i = Math.max(1, u - 5); i <= Math.min(g.n - 2, u + 5); i++) {
          const d = Math.hypot(g.x + 5 * i - x, g.z + 5 * j - z),
            k = j * g.n + i
          const blend = bound((road.width * 0.5 + 14 - d) / 10, 0, 1)
          g.values[k] += (height - g.values[k]) * blend
        }
    }
  }
  return raw
}

// Project each road cross-section onto the same triangle basis used by
// gradeAt. Neighbouring streets compete on one continuous surface, avoiding
// cracks that result from levelling each ribbon independently.
function fitSlopes(g: Grade, segments: Segment[]) {
  const h = g.values,
    n = g.n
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
      add(x, z, -span * s.dz, span * s.dx, span * 0.045)
      if (span > 3.4) add(x, z, -1.6 * s.dz, 1.6 * s.dx, 0.067)
      if (s.length > 4) add(x, z, s.dx * 2.3, s.dz * 2.3, s.road.tier >= 4 ? 0.51 : 0.83)
    }
  }
  for (let step = 0; step < 12; step++) {
    for (let j = 0; j < limits.length; j++) {
      const i = step % 2 ? limits.length - 1 - j : j
      const first = i * 6
      let delta = 0
      for (let k = first; k < first + 6; k++) delta += h[indices[k]] * weights[k]
      if (Math.abs(delta) <= limits[i]) continue
      const error = (delta - Math.sign(delta) * limits[i]) * 0.39
      for (let k = first; k < first + 6; k++)
        h[indices[k]] = Math.max(0.21, h[indices[k]] - weights[k] * error)
    }
  }
}
