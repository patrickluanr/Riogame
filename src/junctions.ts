import { arms, at, nodeKey, type Arm } from './roads'
import type { Strip } from './surface'
type Point = readonly [number, number]
export type Corner = {
  x: number
  z: number
  radius: number
  from: number
  sweep: number
  u: number
  v: number
  a: number
  b: number
  tip: Point
}
export const pointOn = (c: Corner, t: number, inset = 0): Point => {
  const angle = c.from - c.sweep * t
  return [c.x + (c.radius - inset) * Math.cos(angle), c.z + (c.radius - inset) * Math.sin(angle)]
}
// Positive distance on the footway. Only accept points between the two
// tangencies in the original wedge. The circle continues beyond the kerb.
export function curbOffset(c: Corner, x: number, z: number) {
  const dx = x - c.x,
    dz = z - c.z
  if (dx * c.u + dz * c.v > 0.002 || dx * c.a + dz * c.b > 0.002) return Infinity
  return c.radius - Math.hypot(dx, dz)
}

// Only round between connected, at-grade approaches. Find where the two
// parallel-offset edges meet, then inscribe an arc tangent to both. Reserve
// space for the next intersection, even on short divided boulevards.
export function buildCorners(segments: Strip[]) {
  const nodes = arms(segments)
  for (const s of segments) delete s.corners
  const reach = (arm: Arm, need: number) => {
    let length = 0,
      cur = arm
    for (let k = 0; k < 12; k++) {
      length += cur.s.length
      if (length >= need) break
      const next = nodes.get(nodeKey(...at(cur.s, cur.first ? cur.s.length : 0, 0)))
      if (!next || next.length !== 2) break
      cur = next[0].s === cur.s ? next[1] : next[0]
      if (cur.x * arm.x + cur.z * arm.z < 0.989 || Math.abs(cur.s.road.width - arm.s.road.width) > 0.25) break
    }
    return length
  }
  for (const list of nodes.values()) {
    if (list.length < 3) continue
    list.sort((a, b) => Math.atan2(a.z, a.x) - Math.atan2(b.z, b.x))
    for (let i = 0; i < list.length; i++) {
      const p = list[i],
        q = list[(i + 1) % list.length],
        s = p.s as Strip
      const r = s.road,
        t = q.s.road
      if (r.tier < 1 || t.tier < 1 || r.tier === 6 || t.tier === 6) continue
      const sin = p.x * q.z - p.z * q.x,
        cos = p.x * q.x + p.z * q.z
      if (sin < 0.55 || cos > 0.63 || cos < -0.79) continue
      const [x, z] = at(s, p.first ? 0 : s.length, 0)
      const m = ((t.width + r.width * cos) * 0.5) / sin,
        n = ((r.width + t.width * cos) * 0.5) / sin
      if (Math.min(m, n) < 0.38 || Math.max(m, n) > 14) continue
      const tan = sin / (1 + cos)
      const ideal = Math.min(
        4.6,
        1.75 + 0.32 * (r.tier + t.tier),
        1.34 / (Math.sqrt(1 + 1 / (tan * tan)) - 1),
      )
      const radius = Math.min(
        ideal,
        (reach(p, (m + ideal / tan) / 0.75) * 0.75 - m) * tan,
        (reach(q, (n + ideal / tan) / 0.75) * 0.75 - n) * tan,
      )
      if (radius < 0.85) continue
      const tip: Point = [x + p.x * m - p.z * r.width * 0.5, z + p.z * m + p.x * r.width * 0.5]
      const curve: Corner = {
        x: tip[0] + (p.x * radius) / tan - p.z * radius,
        z: tip[1] + (p.z * radius) / tan + p.x * radius,
        radius,
        from: Math.atan2(-p.x, p.z),
        sweep: Math.PI - Math.atan2(sin, cos),
        tip,
        u: p.x,
        v: p.z,
        a: q.x,
        b: q.z,
      }
      ;(s.corners ??= []).push(curve)
    }
  }
}
