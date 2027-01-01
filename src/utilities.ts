import type { RecordProp } from './packets'
import { read } from './data'
import { Bucket, walkWidth, waterfront, type Strip } from './surface'
import { appendSegments, nodeKey, type Segment, along, lanePoint, bound } from './roads'
import type { Batch, XYZ } from './mesh'
import type { StreetMap } from './streetMap'

type XY = [number, number]
type Site = [number, number, string]
type Path = ['wire' | 'steps' | 'vlt' | 'bonde' | 'corcovado' | 'electric' | 'track', number, XY[]]
export type Tower = [x: number, z: number, h: number, ground: number]
type Post = [name: string, levels: number, outline: number[]]
type Walk = [id: number, width: number, surface: number, points: number[], tactile?: number]
type Span = [conductors: number, a: Tower, b: Tower]
export async function streetsurvey() {
  const [points, paths, grid, walkways, posts, overrides = []]: [
    Site[], Path[], Span[], Walk[], Post[], [number, number, number][]?,
  ] = JSON.parse(
    new TextDecoder().decode(await read('data/ruas.bin')),
  )
  const nodes = new Bucket<Site>(256),
    lines = new Bucket<Path>(256)
  for (const p of points) nodes.add(p, p[0] - 285, p[1] - 285, p[0] + 285, p[1] + 285)
  for (const p of paths) {
    const x = p[2].map((a) => a[0]),
      z = p[2].map((a) => a[1])
    lines.add(p, Math.min(...x) - 260, Math.min(...z) - 260, Math.max(...x) + 260, Math.max(...z) + 260)
  }
  const spans = new Bucket<Span>(256)
  for (const entry of grid) {
    const [, a, b] = entry
    spans.add(
      entry,
      Math.min(a[0], b[0]) - 340,
      Math.min(a[1], b[1]) - 340,
      Math.max(a[0], b[0]) + 340,
      Math.max(a[1], b[1]) + 340,
    )
  }
  const walks = new Bucket<Walk>(256)
  for (const row of walkways) {
    const v = row[3]
    let x = Infinity,
      z = Infinity,
      r = -Infinity,
      t = -Infinity
    for (let i = 0; i < v.length; i += 2) {
      x = Math.min(x, v[i])
      r = Math.max(r, v[i])
      z = Math.min(z, v[i + 1])
      t = Math.max(t, v[i + 1])
    }
    walks.add(row, x - 222, z - 222, r + 222, t + 222)
  }
  const crossings = new Map<number, number>()
  for (const [x, z, flags] of overrides) crossings.set(nodeKey(x, z), flags)
  return { nodes, lines, spans, walks, posts, crossings }
}
export type Survey = Awaited<ReturnType<typeof streetsurvey>>
// Add only paths excluded by the driving graph. Keep their lane width,
// grade and clipping in the same pipeline as the rest of the street mesh.
export function footways(segments: Segment[], survey: Survey, x: number, z: number) {
  for (const [id, width, surface, points, tactile] of survey.walks.near(x, z)) {
    // These are the separately mapped beach walks along Vieira Souto
    // and Delfim Moreira. Their centre lines are surveyed, widths inferred.
    const beach = id === 962063464 || id === 962063447
    appendSegments(
      segments,
      {
        id, width: beach && width === 1.68 ? 5.4 : width,
        surface, points, footway: true, tactile: !!tactile,
        name: '', tier: -2, lanes: 1, one: false, kind: 0,
      },
      x,
      z,
      222,
    )
  }
}
type Pole = { x: number; y: number; z: number; angle: number; source: boolean; links: number; ends: number }
export type Fix = (x: number, z: number, r: number) => void
export type Clear = (x: number, z: number, r: number, s?: Strip) => boolean
const point = (p: Pole, h: number, l = 0): XYZ => [
  p.x + Math.cos(p.angle) * l,
  p.y + h,
  p.z + Math.sin(p.angle) * l,
]

// Two vertices per station. The vertex shader faces the ribbon toward the
// viewer, keeping thin wires visible without cylinder meshes or extra draws.
export function cable(b: Batch, a: XYZ, c: XYZ, sag: number, width: number, n: number) {
  const dx = c[0] - a[0],
    dy = c[1] - a[1],
    dz = c[2] - a[2],
    len = Math.hypot(dx, dz)
  if (len < 0.01) return
  for (let j = 0; j <= n; j++) {
    const t = j / n,
      y = a[1] + dy * t - 4 * sag * t * (1 - t),
      k = b.p.length / 3
    for (const side of [-1, 1])
      b.point(
        a[0] + dx * t,
        y,
        a[2] + dz * t,
        0x222325,
        47,
        side * width,
        (dy - 4 * sag * (1 - 2 * t)) / len,
        Math.atan2(dx, dz),
      )
    if (j) b.ix.push(k - 2, k - 1, k, k, k - 1, k + 1)
  }
}
function hardware(b: Batch, p: Pole, detail: boolean) {
  const { x, z, angle } = p
  const seed = Math.abs(Math.round(x * 10) * 13 + Math.round(z * 10) * 7)
  b.bar(point(p, -0.4), point(p, 9.43), 0.138, 0xb6b3a8, 48)
  b.box(...point(p, 9.02), 1.55, 0.105, 0.142, 0x625347, -angle, 5)
  for (const l of [-0.64, 0, 0.64]) {
    b.box(...point(p, 9.18, l), 0.094, 0.29, 0.096, 0x424943, -angle)
    if (detail) b.box(...point(p, 9.25, l), 0.164, 0.061, 0.165, 0x6d8685, -angle, 3)
  }
  for (const h of [6.4, 7.15]) b.box(...point(p, h), 0.43, 0.102, 0.28, 0x404544, -angle)
  if (!detail) return
  b.box(...point(p, 6.01, -0.21), 0.262, 0.47, 0.392, 0x333333, -angle)
  if (seed % 4 === 0) {
    b.box(...point(p, 7.69, 0.29), 0.792, 0.114, 0.53, 0x484b49, -angle)
    b.bar(point(p, 7.72, 0.44), point(p, 8.52, 0.44), 0.303, 0x848f90, 3)
    b.bar(point(p, 8.49, 0.44), point(p, 8.56, 0.44), 0.341, 0x566468, 3)
    // Glazed transformer bushings, jumper loops and an angled cutout.
    for (const l of [0.28, 0.6]) {
      b.bar(point(p, 8.56, l), point(p, 8.745, l), 0.044, 0x35302c)
      for (const h of [8.61, 8.68]) b.box(...point(p, h, l), 0.132, 0.029, 0.13, 0x8f9a92, -angle, 3)
      cable(b, point(p, 8.745, l), point(p, 9.26, l > .5 ? .64 : 0), .156, .012, 4)
    }
    b.bar(point(p, 8.28), point(p, 8.28, -.43), .032, 0x666461, 3, false)
    b.bar(point(p, 8.09, -.32), point(p, 8.61, -.45), .049, 0xd1cdb7, 3, false)
    cable(b, point(p, 8.61, -.45), point(p, 9.27, -.64), .12, .011, 4)
  } else if (seed % 3 === 0) {
    const at = (i: number) =>
      point(p, 6.25 + 0.324 * Math.sin((i * Math.PI) / 6), 0.369 + 0.31 * Math.cos((i * Math.PI) / 6))
    for (let i = 0; i < 12; i++) b.bar(at(i), at(i + 1), 0.047, 0x25272b, 0, false)
  }
  if (seed % 3 !== 1) {
    // Galvanized service riser with stainless fastening bands.
    b.bar(point(p, -.1, -.156), point(p, 5.83, -.156), .031, 0x737974, 3, false)
    for (const h of [.62, 2.51, 4.42, 5.94])
      b.box(...point(p, h, -.027), .344, .043, .305, 0x838788, -angle, 3)
  }
  b.box(...point(p, 1.89, 0.13), 0.077, 0.31, 0.157, 0xc4b368, -angle)
}
export function utilities(
  b: Batch,
  map: StreetMap,
  ways: Map<number, Strip[]>,
  survey: Survey,
  cx: number,
  cz: number,
  clear: Clear,
  fix: Fix,
  record?: RecordProp,
) {
  const poles: Pole[] = []
  const distance = (x: number, z: number) => Math.hypot(x - cx, z - cz)
  const add = (x: number, z: number, angle: number, source: boolean, s?: Strip) => {
    if (distance(x, z) > 233) return
    const neighbor = poles.find((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < (source ? 2 : 13) ** 2)
    if (neighbor) return source ? neighbor : undefined
    if (!clear(x, z, 0.33, s) || map.buildingAt(x, z, 0.91)) return
    const ground = map.locate(x, z, false)
    if (ground.nearest?.road.kind || ground.off < 0.31 || ground.ground < 0.18) return
    const p = { x, z, y: ground.ground, angle, source, links: 0, ends: 0 }
    poles.push(p)
    return p
  }
  const join = (p: Pole, q: Pole, mapped = false) => {
    const len = Math.hypot(p.x - q.x, p.z - q.z)
    if (len < 4 || len > (mapped ? 99 : 47) || Math.abs(p.y - q.y) > len * 0.29) return
    const alignment = Math.cos(p.angle - q.angle)
    if (Math.abs(alignment) < 0.71 && !mapped) return
    const direction = (a: Pole, b: Pole) =>
      (b.x - a.x) * Math.sin(a.angle) - (b.z - a.z) * Math.cos(a.angle) > 0 ? 1 : 2
    const start = direction(p, q),
      end = direction(q, p)
    if (!mapped && (p.ends & start || q.ends & end)) return
    const orientation = alignment < 0 ? -1 : 1
    const sag = Math.min(1.23, len * 0.022)
    for (let j = 1; j < len; j += 1.6) {
      const t = j / len,
        a = p.x + (q.x - p.x) * t,
        v = p.z + (q.z - p.z) * t
      const h = p.y + (q.y - p.y) * t + 6.4 - 4 * sag * 1.28 * t * (1 - t)
      if (h - map.terrain(a, v) < 5.1 || map.buildingAt(a, v, 0.78, undefined, h - 0.3)) return
      const road = map.locate(a, v, true, h - 6.4)
      if (road.nearest?.road.kind === 1 || (road.off < 0 && h - road.ground < 5.15)) return
    }
    const detail = Math.min(distance(p.x, p.z), distance(q.x, q.z)) < 103
    const n = detail ? 10 : 6
    for (const l of [-0.64, 0, 0.64])
      cable(b, point(p, 9.32, l), point(q, 9.32, l * orientation), sag * 0.52, 0.013, n)
    cable(b, point(p, 6.4), point(q, 6.4), sag, 0.037, n)
    cable(b, point(p, 7.15), point(q, 7.15), sag * 0.8, 0.023, n)
    if (detail) cable(b, point(p, 6.42, -0.09), point(q, 6.42, -0.09 * orientation), sag * 1.28, 0.016, n)
    p.links++
    q.links++
    p.ends |= start
    q.ends |= end
  }
  for (const [kind, , pts] of survey.lines.near(cx, cz)) {
    if (kind !== 'wire') continue
    let prev: Pole | undefined
    for (let i = 0; i < pts.length; i++) {
      const [x, z] = pts[i],
        a = pts[Math.max(i - 1, 0)],
        c = pts[Math.min(i + 1, pts.length - 1)]
      const p = add(x, z, Math.atan2(c[0] - a[0], a[1] - c[1]), true)
      if (prev && p) join(prev, p, true)
      prev = p
    }
  }
  for (const [x, z, k] of survey.nodes.near(cx, cz)) {
    if (k !== 'pole') continue
    const s = map.locate(x, z, true).nearest
    add(x, z, s ? along(s) : 0, true)
  }
  // Only infer spans on small streets with nearby low-rise development.
  // Stable chainage and one curb per road prevent zig-zags after streaming.
  for (const list of ways.values()) {
    const r = list[0].road
    if (r.kind || r.tier < 1 || r.tier > 3 || r.width > 12 || waterfront(list[0])) continue
    // Prefer a consistent world side on adjacent pieces of a split street,
    // including ways digitized in reverse.
    const first = list[0]
    const positive = Math.abs(first.dx) > Math.abs(first.dz) ? first.dx > 0 : first.dz > 0
    const side = r.walks === 1 ? 1 : r.walks === 2 ? -1 : positive ? 1 : -1
    if (!walkWidth(list[0], side)) continue
    let previous: Pole | undefined
    for (const s of list) {
      const gap = (r.width < 7 && r.tier === 1 ? 24 : 29) + Math.abs(r.id % 5)
      for (let pos = gap * Math.ceil((s.offset - 9) / gap) + 9; pos < s.offset + s.length; pos += gap) {
        let next: Pole | undefined
        for (const shift of [0, -2.3, 2.3]) {
          const d = pos - s.offset + shift
          if (d < 0 || d > s.length) continue
          const [x, z] = lanePoint(s, d, side * (r.width * 0.5 + 0.65))
          if (distance(x, z) > 227) continue
          let residential = false
          for (const l of [2.2, 5.8, 10, 16, -r.width - 5.5]) {
            const f = map.buildingAt(x - s.dz * l * side, z + s.dx * l * side, 0.24)
            if (!f) continue
            if (f.h < 17 && [1, 5, 6, 7, 11, 13].includes(f.profile ?? 0)) residential = true
            break
          }
          if (!residential) continue
          next = add(x, z, along(s), false, s)
          if (next) break
        }
        if (previous && next) join(previous, next)
        previous = next
      }
    }
  }
  // OSM sometimes splits a single block into several short ways. Continue
  // only across a short gap with both poles on the same curb tangent. The
  // directional flags prevent a duplicated bundle on the return pass.
  const adjacent = new Bucket<Pole>(40)
  for (const p of poles) adjacent.add(p, p.x - 44, p.z - 44, p.x + 44, p.z + 44)
  for (const p of poles) {
    if (p.ends === 3) continue
    const candidates = adjacent.near(p.x, p.z).filter((q) => {
      if (p === q || q.ends === 3) return false
      const x = q.x - p.x,
        z = q.z - p.z
      if (x * x + z * z > 43.5 ** 2 || Math.abs(Math.cos(p.angle - q.angle)) < 0.946) return false
      return (
        Math.abs(x * Math.cos(p.angle) + z * Math.sin(p.angle)) < 2.17 &&
        Math.abs(x * Math.cos(q.angle) + z * Math.sin(q.angle)) < 2.17
      )
    })
    const dist = (q: Pole) => (q.x - p.x) ** 2 + (q.z - p.z) ** 2
    candidates.sort((a, b) => dist(a) - dist(b))
    for (const q of candidates) {
      if (p.ends === 3) break
      join(p, q)
    }
  }
  // End a service drop on the first wall along a sidewalk normal.
  for (const p of poles) {
    const detail = distance(p.x, p.z) < 105
    if (detail && (p.source || p.links))
      for (const side of [-1, 1]) {
        const u = side * Math.cos(p.angle),
          v = side * Math.sin(p.angle)
        let low = 0
        for (let d = 0.45; d < 13; d += 0.45) {
          const x = p.x + u * d,
            z = p.z + v * d
          const f = map.buildingAt(x, z, 0)
          if (!f) {
            low = d
            continue
          }
          if (d < 1.9 || f.h < 2.8 || f.h > 18) break
          let hi = d
          for (let i = 0; i < 7; i++) {
            const mid = (hi + low) * 0.5
            if (map.buildingAt(p.x + u * mid, p.z + v * mid, 0)) hi = mid
            else low = mid
          }
          const h = Math.min(f.y + (f.eave ?? f.h) - 0.38, p.y + 5.61)
          if (h < p.y + 2.8 || h < f.y + 2.2) break
          const end: XYZ = [p.x + u * low, h, p.z + v * low]
          let safe = true
          for (let j = 1; j < low; j += 0.8) {
            const t = j / low,
              a = p.x + u * j,
              b = p.z + v * j
            const road = map.locate(a, b, true)
            const floor = road.off < 0 ? road.ground : map.terrain(a, b)
            if (p.y + 6.4 + (h - p.y - 6.4) * t - 1.12 * t * (1 - t) - floor < (road.off < 0 ? 5.25 : 2.55)) {
              safe = false
              break
            }
          }
          if (safe) {
            cable(b, point(p, 6.4), end, 0.28, 0.019, 5)
            b.box(...end, 0.178, 0.206, 0.18, 0x434444, -p.angle)
            p.links++
          }
          break
        }
      }
    if (p.source || p.links) {
      const emit = () => {
        hardware(b, p, detail)
        fix(p.x, p.z, 0.149)
      }
      if (record) record('electricPole', p.x, p.y, p.z, emit)
      else emit()
    }
  }
}

// Tread collision uses the same center, direction and depth as the visible step.
export type Step = [
  x: number,
  z: number,
  y: number,
  dx: number,
  dz: number,
  halfLength: number,
  halfWidth: number,
]
export function stairways(
  b: Batch,
  map: StreetMap,
  survey: Survey,
  cx: number,
  cz: number,
  clear: Clear,
  fix: Fix,
) {
  const steps: Step[] = []
  const rails: XYZ[] = []
  for (const [kind, width, pts] of survey.lines.near(cx, cz)) {
    if (kind !== 'steps') continue
    for (let i = 1; i < pts.length; i++) {
      const [x, z] = pts[i - 1],
        [u, v] = pts[i],
        len = Math.hypot(u - x, v - z)
      if (len < 0.5 || len > 180 || Math.hypot(x - cx, z - cz) > 170 + len) continue
      const dx = (u - x) / len,
        dz = (v - z) / len
      const level = (x: number, z: number) => map.locate(x, z, false, map.terrain(x, z)).ground
      const grade = Math.abs(level(x, z) - level(u, v)) / len
      const n = Math.ceil(len / bound(0.159 / Math.max(0.02, grade), 0.228, 0.55))
      const run = len / n
      const point = (d: number, l: number, y: number): XYZ => [x + d * dx - l * dz, y, z + d * dz + l * dx]
      let previous: XYZ | undefined
      let last = 0
      let back: [XYZ, XYZ, number] | undefined
      function cap() {
        if (!back) return
        const [p, q, y] = back
        b.quad(p, q, [q[0], y, q[2]], [p[0], y, p[2]], 0x938b7b, 24)
        back = undefined
        previous = undefined
      }
      // Keep a consistent width along a flight, even in narrow becos.
      let w = width * 0.5
      for (let k = 0; k < n && w > 0.45; k += 3) {
        const [a, , c] = point(run * (k + 0.5), 0, 0)
        if (!clear(a, c, w + 0.03) && clear(a, c, 0.48)) w = 0.45
      }
      for (let j = 0; j < n; j++) {
        const d = run * (j + 0.5),
          [a, , c] = point(d, 0, 0)
        if (Math.hypot(a - cx, c - cz) > 175 || !clear(a, c, w + 0.03)) {
          cap()
          continue
        }
        const left = j * run,
          right = (j + 1) * run
        const corners = [point(left, -w, 0), point(left, w, 0), point(right, w, 0), point(right, -w, 0)]
        const levels = corners.map(([x, , z]) => level(x, z))
        const hi = Math.max(...levels, level(a, c)),
          lo = Math.min(...levels)
        if (lo < 0.16 || hi - lo > 0.82) {
          cap()
          continue
        }
        const y = hi + 0.063
        if (steps.length && steps.at(-1)![0] === a && steps.at(-1)![1] === c) continue
        steps.push([a, c, y, dx, dz, run * 0.5, w])
        for (const p of corners) p[1] = y
        b.quad(corners[0], corners[1], corners[2], corners[3], 0xafa799, 49, w * 2, run)
        for (const k of [1, 3, 0, 2]) {
          const p = corners[k],
            q = corners[(k + 1) % 4]
          // Only the newly exposed part of an internal riser is visible.
          if (k === 0 && previous) {
            if (Math.abs(y - last) > 0.002) b.quad(p, q, [q[0], last, q[2]], [p[0], last, p[2]], 0x867f73, 24)
            continue
          }
          if (k === 2) {
            back = [p, q, lo - 0.16]
            continue
          }
          b.quad(p, q, [q[0], lo - 0.16, q[2]], [p[0], lo - 0.16, p[2]], 0x938b7b, 24)
        }
        last = y
        const next = point(d, w - 0.09, y + 0.88)
        // In a narrow beco the other side of the flight is often used for
        // a continuous surface-mounted blue water line. Follow every step.
        if (w < 1.21 && grade > 0.09 && Math.hypot(a - cx, c - cz) < 65) {
          const hose = point(d, -w + 0.052, y + 0.135)
          if (previous) {
            b.bar(
              [previous[0] + dz * (w * 2 - 0.142), previous[1] - 0.745, previous[2] - dx * (w * 2 - 0.142)],
              hose,
              0.024,
              0x356582,
              3,
            )
          }
          if (j % 4 === 0) b.bar(point(d, -w + 0.052, y - 0.05), hose, 0.018, 0x676a69, 3)
          b.bar(
            point(left + 0.032, -w + 0.08, y + 0.006),
            point(left + 0.032, w - 0.08, y + 0.006),
            0.019,
            0xceb68b,
            24,
            false,
          )
        }
        if (w >= 0.61 && grade > 0.08) {
          if (previous) b.bar(previous, next, 0.031, 0x506a77, 3)
          if (!previous || j % 5 === 0 || j === n - 1) {
            b.bar([next[0], y - 0.04, next[2]], next, 0.046, 0x596a72, 3, false)
            rails.push(next)
          }
        }
        previous = next
      }
      cap()
    }
  }
  for (const [x, , z] of rails) fix(x, z, 0.055)
  return steps
}
