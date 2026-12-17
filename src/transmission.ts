import { cable, type Clear, type Fix, type Survey, type Tower } from './utilities'
import type { Batch, XYZ } from './mesh'
import { bound, nodeKey } from './roads'
import type { StreetMap } from './streetMap'

// Fingers and conductors share these dimensions so adjacent spans always
// terminate on the same crossarm even at a change of direction.
const levels = [0.63, 0.762, 0.89]
const width = (h: number) => Math.min(6, h * 0.121)
function basis([x, z, h, y]: Tower, angle: number) {
  const u = Math.cos(angle),
    v = Math.sin(angle)
  return (l: number, f: number, d = 0): XYZ => [x + u * l - v * d, y + h * f, z + v * l + u * d]
}
function lattice(b: Batch, t: Tower, angle: number, detail: boolean, fix: Fix) {
  const p = basis(t, angle),
    w = width(t[2])
  const member = (a: XYZ, c: XYZ, s: number) => b.bar(a, c, s, 0x696e6c, 3, false)
  const corners = [
    [-1, -1],
    [-1, 1],
    [1, 1],
    [1, -1],
  ]
  const foot = (j: number, h: number) => {
    const side = Math.max(0.445, w * (0.58 - 0.72 * h))
    return p(corners[j][0] * side, h, corners[j][1] * side)
  }
  for (let j = 0; j < 4; j++) {
    const v = foot(j, 0)
    b.box(...v, 0.82, 1.14, 0.82, 0xa29d93, -angle, 24)
    fix(v[0], v[2], 0.49)
    const braces = detail ? 9 : 5
    for (let k = 0; k < braces; k++) {
      const h = k / braces,
        g = (k + 1) / braces
      member(foot(j, h), foot(j, g), 0.147)
      member(foot(j, h), foot((j + 1) % 4, g), 0.083)
      if (detail) member(foot((j + 1) % 4, h), foot(j, g), 0.079)
      member(foot(j, g), foot((j + 1) % 4, g), 0.106)
    }
  }
  for (const level of levels) {
    member(p(-w, level + 0.038), p(w, level + 0.038), 0.164)
    for (const side of [-1, 1]) {
      const tip = p(w * side, level + 0.038)
      member(p(0.39 * side, level + 0.104), tip, 0.091)
      if (detail) member(p(0.45 * side, level + 0.092, 0.47), tip, 0.081)
      b.bar(tip, p(w * side, level), 0.169, 0x465e5c, 3, false)
    }
  }
}
export function transmission(
  b: Batch,
  map: StreetMap,
  survey: Survey,
  x: number,
  z: number,
  clear: Clear,
  fix: Fix,
) {
  const bearings = new Map<number, number>()
  const rejected = new Set<number>()
  const entries = survey.spans.near(x, z)
  for (const [, a, c] of entries) {
    const angle = Math.atan2(a[0] - c[0], c[1] - a[1])
    for (const t of [a, c]) {
      const key = nodeKey(t[0], t[1])
      if (bearings.has(key)) continue
      bearings.set(key, angle)
      const dist = Math.hypot(t[0] - x, t[1] - z)
      if (dist > 334) continue
      if (!clear(t[0], t[1], width(t[2]) * 0.86)) {
        rejected.add(key)
        continue
      }
      lattice(b, t, angle, dist < 124, fix)
    }
  }
  for (const [count, a, c] of entries) {
    const ka = nodeKey(a[0], a[1]),
      kc = nodeKey(c[0], c[1])
    if (rejected.has(ka) || rejected.has(kc)) continue
    const dx = c[0] - a[0],
      dz = c[1] - a[1],
      len = Math.hypot(dx, dz)
    const f = bound(((x - a[0]) * dx + (z - a[1]) * dz) / (len * len), 0, 1)
    if (Math.hypot(x - a[0] - dx * f, z - a[1] - dz * f) > 333) continue
    const u = bearings.get(ka)!,
      v = bearings.get(kc)!
    const p = basis(a, u),
      q = basis(c, v)
    const w = width(a[2]),
      r = width(c[2]) * (Math.cos(u - v) < 0 ? -1 : 1)
    const sag = Math.min(18, len * 0.033)
    // Inspect the lower pair against local surveyed roofs.
    let allowed = true
    for (let j = 5; j < len && allowed; j += 5) {
      const s = j / len,
        px = a[0] + dx * s,
        pz = a[1] + dz * s
      if ((px - x) ** 2 + (pz - z) ** 2 > 310 ** 2) continue
      const y = (a[3] + a[2] * levels[0]) * (1 - s) + (c[3] + c[2] * levels[0]) * s - 4 * sag * s * (1 - s)
      if (map.buildingAt(px, pz, Math.max(w, Math.abs(r)), undefined, y - 2)) allowed = false
    }
    if (!allowed) continue
    const slices = bound(Math.ceil(len / 14), 9, 42)
    for (let j = 0; j < levels.length; j++) {
      const level = levels[j]
      for (const side of count >= 6 ? [-1, 1] : [j % 2 ? 1 : -1])
        cable(b, p(w * side, level), q(r * side, level), sag, 0.039, slices)
    }
    cable(b, p(0, 1), q(0, 1), sag * 0.82, 0.02, slices)
  }
}
