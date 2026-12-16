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
  // Lock approaches to the globally sampled deck endpoints, even when
  // the opposite portal lies outside the active stream window.
  const seen = new Set<number>()
  for (const { road } of segments) {
    if (!road.kind || road.tier <= 0 || seen.has(road.id)) continue
    seen.add(road.id)
    const v = road.points
    for (const at of [0, v.length - 2]) {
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
