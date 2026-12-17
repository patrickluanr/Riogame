import { bound, closest } from './roads'
import { Bucket } from './surface'
import type { Batch, XYZ } from './mesh'
import type { StreetMap } from './streetMap'
import { cable, type Clear, type Fix, type Survey } from './utilities'

type Run = { x: number; z: number; length: number; dx: number; dz: number; half: number }
// Keep inferred trees, parked cars and street furniture out of the permanent
// way. A track is not a collision wall for pedestrians or road vehicles.
export class RightsOfWay {
  private strips = new Bucket<Run>(16)
  add(s: Run) {
    const d = s.half + 3.2,
      u = s.x + s.dx * s.length,
      v = s.z + s.dz * s.length
    this.strips.add(s, Math.min(s.x, u) - d, Math.min(s.z, v) - d, Math.max(s.x, u) + d, Math.max(s.z, v) + d)
  }
  covers(x: number, z: number, r: number) {
    for (const t of this.strips.near(x, z)) {
      const u = x - t.x,
        v = z - t.z,
        d = bound(t.dx * u + t.dz * v, 0, t.length)
      if ((u - t.dx * d) ** 2 + (v - t.dz * d) ** 2 < (r + t.half) ** 2) return true
    }
    return false
  }
}
type Section = { x: number; z: number; y: number; u: number; v: number; station: number; street: boolean }
export function railway(
  b: Batch,
  map: StreetMap,
  survey: Survey,
  cx: number,
  cz: number,
  clear: Clear,
  fix: Fix,
) {
  const rightOfWay = new RightsOfWay()
  const ground = (x: number, z: number) => {
    const raw = map.terrain(x, z)
    const surface = map.locate(x, z, false, raw)
    return surface.nearest?.road.kind ? raw : surface.ground
  }
  const paths = survey.lines.near(cx, cz)
  for (const [kind, gauge, pts] of paths) {
    if (kind === 'steps' || kind === 'wire') continue
    for (let j = 1; j < pts.length; j++) {
      const [x, z] = pts[j - 1],
        [a, c] = pts[j],
        length = Math.hypot(a - x, c - z)
      if (length < 0.15) continue
      rightOfWay.add({ x, z, length, dx: (a - x) / length, dz: (c - z) / length, half: gauge * 0.5 + 0.72 })
    }
  }
  for (const [kind, gauge, pts] of paths) {
    if (kind === 'steps' || kind === 'wire') continue
    const tram = kind === 'vlt' || kind === 'bonde'
    const electrified = kind === 'electric' || kind === 'bonde' || kind === 'corcovado'
    let prev: Section | undefined
    let mount: XYZ | undefined
    let station = 0,
      nextMast = 8
    for (let i = 1; i < pts.length; i++) {
      const [x, z] = pts[i - 1],
        [a, c] = pts[i],
        length = Math.hypot(a - x, c - z)
      if (length < 0.15) continue
      const dx = (a - x) / length,
        dz = (c - z) / length
      const nearest = bound((cx - x) * dx + (cz - z) * dz, 0, length)
      if ((x + dx * nearest - cx) ** 2 + (z + dz * nearest - cz) ** 2 > 252 ** 2) {
        station += length
        prev = undefined
        mount = undefined
        continue
      }
      // The two sections at a shared bend use the same miter, including
      // the embedded rail grooves. Gauge is expressed in meters.
      const normal = (j: number) => {
        if (j < 0 || j >= pts.length) return [-dz, dx]
        const [u, v] = pts[j],
          first = j < i
        const tx = first ? x - u : u - a,
          tz = first ? z - v : v - c
        const r = Math.hypot(tx, tz)
        if (r < 0.1) return [-dz, dx]
        const k = 1 / Math.max(1.15, 1 + (tx * dx + tz * dz) / r)
        return [(-dz - tz / r) * k, (dx + tx / r) * k]
      }
      const start = normal(i - 2),
        end = normal(i + 1)
      const n = Math.ceil(length / (tram ? 1.65 : 2.7))
      for (let j = prev ? 1 : 0; j <= n; j++) {
        const t = j / n,
          d = length * t,
          px = x + d * dx,
          pz = z + d * dz
        const range = Math.hypot(px - cx, pz - cz)
        if (range > 251 || map.buildingAt(px, pz, 0.19)) {
          prev = undefined
          mount = undefined
          continue
        }
        const u = start[0] * (1 - t) + end[0] * t,
          v = start[1] * (1 - t) + end[1] * t
        const y = ground(px, pz)
        if (y < 0.15) {
          prev = undefined
          mount = undefined
          continue
        }
        const road = map.locate(px, pz, true, y)
        const street = !!road.nearest && !road.nearest.road.kind && road.off < 1.4
        const section = { x: px, z: pz, y, u, v, station: station + d, street }
        if (prev && Math.abs(y - prev.y) < 0.42 + (section.station - prev.station) * 0.33) {
          const embedded = tram || street || prev.street
          const half = gauge * 0.5 + 0.62
          const vertex = (s: Section, lateral: number) => {
            const a = s.x + s.u * lateral,
              c = s.z + s.v * lateral
            const h = lateral === 0 ? s.y : ground(a, c)
            b.point(
              a,
              h + (embedded ? 0.028 : 0.065),
              c,
              0x82766b,
              kind === 'vlt' ? 54 : kind === 'corcovado' ? 55 : 53,
              lateral,
              s.station,
              embedded ? -gauge : gauge,
            )
          }
          const k = b.p.length / 3
          for (const row of [prev, section]) for (const l of [-half, 0, half]) vertex(row, l)
          for (let m = k; m < k + 2; m++) b.ix.push(m, m + 3, m + 1, m + 1, m + 3, m + 4)
        }
        prev = section
        // The modern VLT uses ground-level power. Only model a contact wire
        // on the historical bonde, Corcovado rack line and electrified rail.
        if (!electrified || range > 203 || station + d < nextMast) continue
        nextMast = station + d + 4
        for (const side of [1, -1]) {
          let offset = 2.21 * side
          if (street && road.nearest) {
            const s = road.nearest
            if (Math.abs(dx * s.dx + dz * s.dz) < 0.88) continue
            const lateral = closest(s, px, pz).lateral * Math.sign(dx * s.dx + dz * s.dz)
            offset = side * (s.road.width * 0.5 + 0.64) - lateral
            if (Math.abs(offset) > 5.81 || Math.abs(offset) < 1.86) continue
          }
          const a = px - dz * offset,
            c = pz + dx * offset
          if (rightOfWay.covers(a, c, 0.28) || !clear(a, c, 0.29)) continue
          const h = ground(a, c)
          if (h < 0.18 || Math.abs(h - y) > 0.85) continue
          const anchor: XYZ = [px, y + 5.64, pz]
          b.bar([a, h - 0.34, c], [a, y + 6.29, c], 0.152, 0x59635e, 3, false)
          b.bar([a, y + 5.88, c], [px, y + 5.88, pz], 0.095, 0x66716a, 3, false)
          b.bar([a, y + 4.98, c], [(a + px) * 0.5, y + 5.88, (c + pz) * 0.5], 0.067, 0x60625d, 3, false)
          b.bar([px, y + 5.91, pz], anchor, 0.11, 0x404a44, 3, false)
          fix(a, c, 0.113)
          if (mount) {
            const [x0, y0, z0] = mount
            const span = Math.hypot(px - x0, pz - z0)
            let safe = span > 6 && span < 44
            for (let i = 2; safe && i < span; i += 2) {
              const t = i / span,
                ax = x0 + t * (px - x0),
                az = z0 + t * (pz - z0)
              if (map.buildingAt(ax, az, 0.32) || y0 + t * (anchor[1] - y0) - ground(ax, az) < 4.94)
                safe = false
            }
            if (safe) cable(b, mount, anchor, 0.061, 0.019, 5)
          }
          mount = anchor
          nextMast = station + d + (tram ? 21 : 29)
          break
        }
      }
      station += length
    }
  }
  return rightOfWay
}
