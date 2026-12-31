import { buildCorners, pointOn } from './junctions'
import { lanePoint, nodeKey, at, bound, closest, cap, chainage, type Fixture } from './roads'
import {
  type Strip,
  type Grade,
  gradeAt,
  roadHeight,
  nearestCrossing,
  cornerDistance,
  curbBevel,
  crossingInfo,
  parkingWidth,
  parkingLip,
  curbHeight,
  walkWidth,
  promenade,
  waterfront,
  roadIndex,
  Bucket,
} from './surface'
import { Batch } from './mesh'

type V = readonly [number, number]
type Polygon = V[]
type Patch = {
  s: Strip
  shape: Polygon
  material: number
  top: number
  order: number
  limit: number[]
  corner?: boolean
  seen?: number
}
const dot = (p: V, x: number, z: number) => p[0] * x + p[1] * z
// Sutherland-Hodgman clipping with both sides retained. All patch pieces stay convex.
function split(poly: Polygon, x: number, z: number, c: number) {
  const inside: Polygon = [],
    outside: Polygon = []
  let p = poly[poly.length - 1],
    a = dot(p, x, z) - c
  for (const q of poly) {
    const b = dot(q, x, z) - c
    if ((a < 0 && b > 0) || (a > 0 && b < 0)) {
      const m = a / (a - b)
      const r: V = [p[0] + (q[0] - p[0]) * m, p[1] + (q[1] - p[1]) * m]
      inside.push(r)
      outside.push(r)
    }
    if (b >= 0) inside.push(q)
    if (b <= 0) outside.push(q)
    a = b
    p = q
  }
  return [inside, outside]
}
function difference(poly: Polygon, clip: Polygon) {
  const original = poly,
    kept: Polygon[] = []
  for (let i = 0; i < clip.length; i++) {
    const p = clip[i],
      q = clip[(i + 1) % clip.length]
    const x = p[1] - q[1],
      z = q[0] - p[0]
    if (Math.abs(x) + Math.abs(z) < 0.00001) continue
    const c = dot(p, x, z)
    let allIn = true,
      allOut = true
    for (const v of poly) {
      const d = dot(v, x, z)
      if (d > c + 0.000001) allIn = false
      if (d < c - 0.000001) allOut = false
      if (!allIn && !allOut) break
    }
    if (allIn) return [original]
    if (allOut) continue
    const [inside, outside] = split(poly, x, z, c)
    if (outside.length >= 3) kept.push(outside)
    if (inside.length < 3) return kept
    poly = inside
  }
  return kept
}
function bounds(poly: Polygon) {
  let x = Infinity,
    z = Infinity,
    u = -Infinity,
    v = -Infinity
  for (const [a, b] of poly) {
    x = Math.min(x, a)
    z = Math.min(z, b)
    u = Math.max(u, a)
    v = Math.max(v, b)
  }
  return [x, z, u, v]
}
function partition(poly: Polygon, f: (p: Polygon) => void) {
  // Split only at grade break lines. Unrelated roads never share a depth offset.
  const [a, b, u, v] = bounds(poly)
  const slice = (p: Polygon) => {
    if (p.length < 3) return
    const [x, z, r, s] = bounds(p)
    const c = (Math.floor((x + r) * 0.1) + Math.floor((z + s) * 0.1) + 1) * 5
    if (x + z >= c || r + s <= c) {
      f(p)
      return
    }
    for (const q of split(p, 1, 1, c)) if (q.length >= 3) f(q)
  }
  function rows(p: Polygon) {
    if (p.length < 3) return
    for (let z = (Math.floor(b / 5) + 1) * 5; z < v; z += 5) {
      const [after, before] = split(p, 0, 1, z)
      slice(before)
      p = after
      if (!p.length) return
    }
    slice(p)
  }
  for (let x = (Math.floor(a / 5) + 1) * 5; x < u; x += 5) {
    const [after, before] = split(poly, 1, 0, x)
    rows(before)
    poly = after
    if (!poly.length) return
  }
  rows(poly)
}
// Estimate the public walking strip from repeated street-facing building edges.
// One isolated wall, an alley, a vacant lot or a steep cut cannot widen a street.
// Store the result on the strip so walk/drive contacts and props use the same edge.
type Outline = { x: number; z: number; radius: number; v: number[] }
export function fitSidewalks(segments: Strip[], buildings: Outline[], grid: Grade, raw: Grade) {
  const walls = new Bucket<Outline>(32)
  for (const f of buildings) {
    const r = f.radius + 8.2
    walls.add(f, f.x - r, f.z - r, f.x + r, f.z + r)
  }
  for (const s of segments) {
    const r = s.road
    if (!r.name || r.kind || r.tier < 1 || r.tier > 4 || s.length < 6 || waterfront(s)) continue
    const count = Math.max(3, Math.ceil(s.length / 5))
    const spans: [number, number] = [walkWidth(s, -1), walkWidth(s, 1)]
    const limit = r.tier >= 3 ? 5.1 : 4.35
    let changed = false
    for (const side of [-1, 1]) {
      const slot = side < 0 ? 0 : 1
      const initial = spans[slot]
      if (!initial) continue
      const widths: number[] = []
      for (let j = 0; j < count; j++) {
        const [x, z] = lanePoint(s, (j + .5) * s.length / count, side * r.width * .5)
        let stop = Infinity
        for (const f of walls.near(x, z)) {
          if ((f.x - x) ** 2 + (f.z - z) ** 2 > (f.radius + 8.2) ** 2) continue
          const p = f.v
          for (let i = 0, k = p.length - 2; i < p.length; k = i, i += 2) {
            const dx = p[i] - p[k], dz = p[i + 1] - p[k + 1]
            const along = dx * s.dx + dz * s.dz
            if (along * along < .56 * (dx * dx + dz * dz) || Math.abs(along) < .12) continue
            const t = ((x - p[k]) * s.dx + (z - p[k + 1]) * s.dz) / along
            if (t < 0 || t > 1) continue
            const reach = ((p[k + 1] + t * dz - z) * s.dx - (p[k] + t * dx - x) * s.dz) * side
            if (reach > 0 && reach < stop) stop = reach
          }
        }
        if (stop > 8.2) continue
        // A deep setback generally includes a private entry court. Only
        // claim the kerb-side portion for pedestrians.
        stop = Math.min(stop, limit, 1.48 + stop * .45)
        const u = x - s.dz * side * stop, v = z + s.dx * side * stop
        if (Math.abs(gradeAt(grid, u, v) - gradeAt(raw, u, v)) < .32) widths.push(stop)
      }
      if (widths.length < count * .54) continue
      widths.sort((a, b) => a - b)
      // Lower quartile resists recessed gates and driveways. Quantise to
      // decimetres to avoid sawtooth edges along a nearly parallel facade.
      const width = Math.min(limit, Math.ceil(widths[Math.floor(widths.length * .25)] * 10) / 10)
      if (width > initial + .28) {
        spans[slot] = width
        changed = true
      }
    }
    if (changed) s.walkSpan = spans
  }
  // Short junction stubs often have no wall directly opposite them. Carry
  // the fitted edge up to the intersection, once, without spreading it
  // down an unbuilt block or across a change of road or sidewalk tags.
  const ends = new Map<number, Strip[]>()
  for (const s of segments) {
    if (!s.walkSpan) continue
    for (const end of [0, s.length]) {
      const key = nodeKey(...at(s, end, 0))
      const list = ends.get(key)
      if (list) list.push(s)
      else ends.set(key, [s])
    }
  }
  for (const s of segments) {
    if (s.length > 16 || s.walkSpan || !s.road.name || s.road.kind || s.road.tier < 1) continue
    for (const end of [0, s.length]) {
      const match = ends.get(nodeKey(...at(s, end, 0)))?.find(q =>
        q.road.id === s.road.id && s.dx * q.dx + s.dz * q.dz > .97)
      if (!match?.walkSpan) continue
      const widths: [number, number] = [walkWidth(s, -1), walkWidth(s, 1)]
      for (const side of [-1, 1]) {
        const slot = side < 0 ? 0 : 1
        if (!widths[slot] || match.walkSpan[slot] <= widths[slot]) continue
        const [x, z] = lanePoint(s, s.length * .5, side * (s.road.width * .5 + match.walkSpan[slot]))
        if (Math.abs(gradeAt(grid, x, z) - gradeAt(raw, x, z)) < .32) widths[slot] = match.walkSpan[slot]
      }
      s.walkSpan = widths
      break
    }
  }
}

// 0–5 are the OSM material classes in ruas.py. Additional motifs use the
// same 1/16 material slot, so there is no new texture or per-vertex stream.
export function sidewalkFinish(s: Strip, side: number) {
  const { road: r } = s
  if (r.tier === -2 && r.surface) return r.surface
  if (promenade(s) || r.name === 'Avenida Atlântica') return 11
  if (r.id === 962063464 || r.id === 962063447 || /^Avenida (Vieira Souto|Delfim Moreira)$/.test(r.name)) return 10
  if (r.name === 'Boulevard 28 de Setembro') return 9
  if (r.name === 'Avenida Ataulfo de Paiva') return 7
  if (r.name === 'Rua Lopes Quintas') return 6
  if (r.name === 'Rua Vinícius de Moraes' || r.name === 'Rua Visconde de Pirajá') return 8
  // Use a street name rather than an OSM way id, so the finish survives
  // intersection splits. Different sides can have different owners.
  if (!r.name && !r.footway) return 0
  let hash = r.name ? 5381 : r.id
  for (let i = 0; i < r.name.length; i++) hash = Math.imul(hash, 33) ^ r.name.charCodeAt(i)
  const seed = (Math.imul(hash, 2654435761) >>> 16) + (side < 0 ? 5 : 0)
  const x = r.points[0] ?? s.a, z = r.points[1] ?? s.b
  const south = x > 20500 && x < 28600 && z > 2450 && z < 7600
  const centro = x > 25200 && x < 27800 && z > -3100 && z < 650
  if (centro && r.tier === -2) return 3
  if (south || centro) return [6, 7, 1, 6, 8, 7, 2, 6, 12, 8][seed % 10]
  return [0, 1, 2, 0, 12, 1, 6, 0, 1, 2, 0, 8][seed % 12]
}

function patches(segments: Strip[]) {
  const patches: Patch[] = []
  for (const s of segments) {
    const w = s.road.width / 2,
      sidewalk = walkWidth(s)
    for (const c of s.corners ?? []) {
      const count = Math.ceil(c.sweep / 0.235)
      const add = (shape: Polygon, material: number, top: number, order: number) =>
        patches.push({ s, shape, material, top, order, limit: bounds(shape), corner: true })
      for (let j = 0; j < count; j++) {
        const a = j / count,
          b = (j + 1) / count
        const p = pointOn(c, a),
          q = pointOn(c, b)
        add([c.tip, p, q], 10, 0, 11)
        add([p, pointOn(c, a, 0.18), pointOn(c, b, 0.18), q], 15, 0.135, 17)
      }
    }
    function patch(l: number, r: number, material: number, top: number, order: number, a = 0, b = s.length) {
      const shape = [lanePoint(s, a, l), lanePoint(s, b, l), lanePoint(s, b, r), lanePoint(s, a, r)]
      patches.push({ s, shape, material, top, order, limit: bounds(shape) })
    }
    const type = s.road.tier
    patch(
      -w,
      w,
      type === -1 ? 12 : type === -2 ? (promenade(s) ? 14 : 13) : 10,
      0,
      type >= 0 ? 10 - type : type === -1 ? 15 : 16,
    )
    if (sidewalk) {
      for (const side of [-1, 1]) {
        const width = walkWidth(s, side)
        if (!width) continue
        if (side === -1 && waterfront(s)) {
          patch(-w - parkingWidth, -w, 11, 0, 18)
          patch(-w - parkingWidth - parkingLip, -w - parkingWidth, 15, 0.135, 19)
        } else {
          // A side street's wide walk can overlap the end of a zebra.
          // Give the exact ramp interval first claim on the common area
          // before clipping ordinary sidewalks in road-class order.
          const ramps: [number, number][] = []
          if (s.crossings) for (const d of s.crossings) ramps.push([d - 1.94, d + 1.94])
          if (s.drives) for (const [d, k] of s.drives) if (k * side > 0) ramps.push([d - 2.32, d + 2.32])
          const span = (a: number, b: number, order: number) => {
            if (b - a < 1e-6) return
            const l = side * w, lip = side * (w + .18), edge = side * (w + width)
            patch(Math.min(l, lip), Math.max(l, lip), 15, .135, order, a, b)
            patch(Math.min(lip, edge), Math.max(lip, edge), waterfront(s) ? 14 : 13, .135, order, a, b)
          }
          let cursor = 0
          for (const [start, end] of ramps.sort((a, b) => a[0] - b[0])) {
            if (end <= cursor || start >= s.length) continue
            span(cursor, start, 25 - type)
            span(Math.max(start, cursor), Math.min(end, s.length), 19.5)
            cursor = Math.min(end, s.length)
          }
          span(cursor, s.length, 25 - type)
        }
      }
    }
  }
  return patches.sort((a, b) => a.order - b.order || a.s.road.id - b.s.road.id || a.s.offset - b.s.offset)
}
export function pave(segments: Strip[], items: Fixture[], grid: Grade, raw?: Grade, overrides?: Map<number, number>) {
  buildCorners(segments)
  for (const s of segments) {
    delete s.crossings
    delete s.crossingFlags
  }
  const batch = new Batch(),
    used = new Bucket<Patch>(40),
    index = roadIndex(segments.filter((s) => s.road.tier >= 0))

  const approaches = new Map<Strip, number[]>()
  const recorded: V[] = []
  // Dedupe radius sqrt(12) ~ 3.46 m: bucket recorded crossings on a
  // 4 m grid and check the 3x3 neighbourhood instead of scanning
  // every recorded crossing per fixture (O(n^2) in dense Centro).
  const recordedGrid = new Map<string, V[]>()
  const alreadyRecorded = (x: number, z: number) => {
    const gx = Math.floor(x / 4),
      gz = Math.floor(z / 4)
    for (let i = gx - 1; i <= gx + 1; i++)
      for (let j = gz - 1; j <= gz + 1; j++)
        for (const [a, b] of recordedGrid.get(i + ':' + j) ?? [])
          if ((a - x) ** 2 + (b - z) ** 2 < 12) return true
    return false
  }
  for (const [x, z, kind] of items) {
    if (kind !== 1 || alreadyRecorded(x, z)) continue
    const flags = overrides?.get(nodeKey(x, z)) ?? 0
    if (flags & 8) continue
    let dist = 4,
      hit: Strip | undefined,
      station = 0
    for (const s of index.near(x, z)) {
      const p = closest(s, x, z)
      if (!s.road.kind && s.road.tier > 0 && p.dist < dist) {
        dist = p.dist
        hit = s
        station = p.t * s.length
      }
    }
    if (!hit) continue
    recorded.push([x, z])
    const cell = Math.floor(x / 4) + ':' + Math.floor(z / 4)
    const bucket = recordedGrid.get(cell)
    if (bucket) bucket.push([x, z])
    else recordedGrid.set(cell, [[x, z]])
    for (const s of index.near(x, z)) {
      if (s.road.kind || !s.road.tier || closest(s, x, z).dist > 7) continue
      let d = station + hit.offset - s.offset
      if (s.road.id !== hit.road.id) {
        // A fixture right at a way split must cut both halves of the ramp.
        // Never propagate through an unrelated parallel or crossing road.
        const dot = hit.dx * s.dx + hit.dz * s.dz
        if (Math.abs(dot) < .92 || Math.abs(s.road.width - hit.road.width) > .25) continue
        const first = station < hit.length * .5
        const otherFirst = dot < 0 ? first : !first
        const gap = first ? station : hit.length - station
        if (gap > 4 || nodeKey(...at(s, otherFirst ? 0 : s.length, 0)) !==
            nodeKey(...at(hit, first ? 0 : hit.length, 0))) continue
        d = otherFirst ? -gap : s.length + gap
      }
      ;(s.crossings ??= []).push(d)
      if (flags) (s.crossingFlags ??= new Map()).set(d, flags)
    }
  }
  const cuts: number[] = []
  const edgeCuts: number[] = []
  let patchStamp = 0
  function level(s: Strip, x: number, z: number) {
    return roadHeight(grid, s, x, z, closest(s, x, z).t)
  }
  for (const patch of patches(segments)) {
    const { s, material, top, shape } = patch,
      r = s.road
    const [a, b, u, v] = patch.limit
    if (r.kind === 0) {
      cuts.push(shape.length)
      for (const [x, z] of shape) cuts.push(x, z)
    }
    let pieces = [shape]
    // Stamp-dedupe in bucket order (same visit order the Set gave,
    // so clipped piece order is unchanged) without a Set allocation
    // per patch.
    const stamp = ++patchStamp
    const candidates: Patch[] = []
    for (let i = Math.floor(a / 40); i <= Math.floor(u / 40); i++)
      for (let j = Math.floor(b / 40); j <= Math.floor(v / 40); j++)
        for (const p of used.near(i * 40, j * 40))
          if (p.seen !== stamp) {
            p.seen = stamp
            candidates.push(p)
          }
    for (const q of candidates) {
      const [x, z, c, d] = q.limit
      if (x >= u || c <= a || z >= v || d <= b || q.s.road.kind !== r.kind) continue
      if (r.kind && s.road.id !== q.s.road.id) {
        const u0 = (Math.max(a, x) + Math.min(u, c)) * 0.5,
          v0 = (Math.max(b, z) + Math.min(v, d)) * 0.5
        if (Math.abs(level(s, u0, v0) - level(q.s, u0, v0)) > 1.8) continue
      }
      pieces = pieces.flatMap((p) => difference(p, q.shape))
      if (!pieces.length) break
    }
    used.add(patch, a, b, u, v)
    const nearby: Strip[] = []
    if (material === 10 && !patch.corner) {
      const seen = new Set<Strip>()
      for (const list of [
        index.near(s.a, s.b),
        index.near((a + u) / 2, (b + v) / 2),
        index.near(s.a + s.dx * s.length, s.b + s.dz * s.length),
      ])
        for (const t of list)
          if (!seen.has(t)) {
            seen.add(t)
            if (t.road.id !== r.id && t.road.kind === r.kind && Math.abs(t.dx * s.dx + t.dz * s.dz) < 0.92)
              nearby.push(t)
          }
    }
    const lines = !patch.corner ? s.crossings : undefined
    const side = Math.sign((shape[0][1] - s.b) * s.dx - (shape[0][0] - s.a) * s.dz)
    const drives = top && !patch.corner ? s.drives?.filter(([, k]) => side * k > 0) : undefined
    const parking = side < 0 && waterfront(s) && (material === 11 || material === 15) && !patch.corner
    const lane = Math.round(r.lanes * 25.5) << 16
    const value = r.one ? r.width : -r.width
    const station = (x: number, z: number) => (x - s.a) * s.dx + (z - s.b) * s.dz
    const across = (x: number, z: number) => (z - s.b) * s.dx - (x - s.a) * s.dz
    const y = (x: number, z: number) => {
      const d = station(x, z),
        l = across(x, z)
      const step = top && !patch.corner && (lines || drives || material === 15)
        ? curbHeight(s, chainage(s, d, l), Math.abs(l) - r.width * 0.5, l)
        : top
      return roadHeight(grid, s, x, z, d / s.length) + step
    }
    // Split exactly at both ramp shoulders and wherever the nearest crossing
    // changes. A signed distance must never interpolate across that jump.
    if ((lines || drives?.length) && r.tier >= 0) {
      lines?.sort((a, b) => a - b)
      const cuts: number[] = []
      for (let j = 0; lines && j < lines.length; j++) {
        const k = lines[j]
        if (j) cuts.push((lines[j - 1] + k) * 0.5)
        if (top) cuts.push(k - 1.94, k - 1.12, k + 1.12, k + 1.94)
      }
      let last: number | undefined
      if (drives)
        for (const [d] of drives.sort((a, b) => a[0] - b[0])) {
          if (last !== undefined) cuts.push((last + d) * .5)
          cuts.push(d - 2.32, d - 1.52, d + 1.52, d + 2.32)
          last = d
        }
      for (const d of cuts)
        if (d > 0.01 && d < s.length - 0.01) {
          // Follow the mitred cross-section, as chainage() does in the
          // collision sampler. A perpendicular cut slides on tight bends.
          const left = lanePoint(s, d, across(...shape[0]))
          const right = lanePoint(s, d, across(...shape[2]))
          const nx = right[1] - left[1], nz = left[0] - right[0]
          const cut = dot(left, nx, nz)
          pieces = pieces.flatMap((p) => {
            if (p.every((q) => dot(q, nx, nz) >= cut - 1e-6) ||
                p.every((q) => dot(q, nx, nz) <= cut + 1e-6)) return [p]
            return split(p, nx, nz, cut).filter((v) => v.length >= 3)
          })
        }
    }
    const zebra = (d: number, center: number) => Math.round(bound(0.5 + (d - center) / 20, 0, 1) * 255)
    const paint = (d: number, center: number, flags: number) => {
      if (patch.corner) return lane
      let coverage = 1
      for (const other of nearby) {
        const px = s.a + d * s.dx,
          pz = s.b + d * s.dz
        coverage = Math.min(
          coverage,
          bound((closest(other, px, pz).dist - other.road.width * 0.5 - 1.85) * 0.48, 0, 1),
        )
        if (!coverage) break
      }
      const cross = lines && !(flags & 1) ? zebra(d, center) : 0
      return lane + (Math.round(coverage * 255) << 8) + cross
    }
    // The integer part still orders the patch. The remaining bits select
    // the pavement in the same draw, without extra attributes or textures.
    const finish =
      material === 10
        ? (r.surface ?? 0)
        : material === 13 || material === 14 ? sidewalkFinish(s, side) : 0
    const walk = top ? Math.round(walkWidth(s, side) * 32) : r.tactile ? 255 : 0
    const approach =
      !patch.corner && material === 10 && !r.kind && r.tier > 0 && r.surface !== 4
        ? ([] as number[])
        : undefined
    if (approach) approaches.set(s, approach)
    const face = (p: Polygon) => {
      const base = batch.p.length / 3
      approach?.push(base, p.length)
      let mid = 0
      if (lines || drives) {
        for (const [x, z] of p) mid += chainage(s, station(x, z), across(x, z))
        mid /= p.length
      }
      const center = lines ? mid - nearestCrossing(s, mid) : 0
      const flags = lines ? crossingInfo(s, center) : 0
      let drive = Infinity
      if (drives) for (const [d] of drives)
        if (Math.abs(mid - d) < Math.abs(mid - drive)) drive = d
      for (const [x, z] of p) {
        const l = (z - s.b) * s.dx - (x - s.a) * s.dz,
          d = patch.corner ? station(x, z) : chainage(s, station(x, z), l)
        batch.point(
          x,
          y(x, z),
          z,
          material === 10
            ? paint(d, center, flags)
            : material >= 11 && material < 15
              ? (walk << 16) + (Number.isFinite(drive) ? zebra(d, drive) << 8 : 0) +
                (lines && !(flags & (material === 11 ? 1 : 2)) ? zebra(d, center) : 0)
              : 0xffffff,
          // Reserve the material sign for covered road surfaces. A tunnel
          // and the street above it can occupy the exact same XZ.
          (material + finish / 16) * (r.kind === -1 ? -1 : 1),
          l,
          d + s.offset + (s.phase ?? 0),
          value,
        )
      }
      for (let i = 2; i < p.length; i++) batch.ix.push(base, base + i - 1, base + i)
    }
    for (const p of pieces) {
      if (r.kind && s.heights.length > 1 && s.length <= 5.01 * (s.heights.length - 1)) {
        // A bridge is a profile along the road, not a DTM. Split at its own
        // cross sections, including the miter offset at both lane edges.
        let rest = p
        for (let j = 1; j < s.heights.length - 1 && rest.length >= 3; j++) {
          const station = (j * s.length) / (s.heights.length - 1)
          const a = lanePoint(s, station, -r.width / 2),
            b = lanePoint(s, station, r.width / 2)
          const dx = b[1] - a[1],
            dz = a[0] - b[0]
          const [after, before] = split(rest, dx, dz, dot(a, dx, dz))
          if (before.length >= 3) face(before)
          rest = after
        }
        if (rest.length >= 3) face(rest)
      } else if (material === 15 && !patch.corner) {
        // Split after clipping so adjacent roads still see one continuous curb.
        const axisX = -side * s.dz, axisZ = side * s.dx
        const lip = s.a * axisX + s.b * axisZ + r.width * .5 + (parking ? parkingWidth : 0)
        for (const part of split(p, axisX, axisZ, lip + curbBevel))
          if (part.length >= 3) partition(part, face)
      } else if ((material === 13 || material === 14) && top && (lines || drives?.length)) {
        // The ramp and each side flare are distinct planes. Cut their
        // diagonal crease before the terrain grid so triangle fans don't
        // bridge the low edge, especially on the mirrored side.
        const nx = -side * s.dz, nz = side * s.dx
        const [back, apron] = split(p, nx, nz, s.a * nx + s.b * nz + r.width * .5 + 1.53)
        if (back.length >= 3) partition(back, face)
        if (apron.length >= 3) {
          let panels = [apron]
          const flare = (d: number, half: number, span: number) => {
            for (const sign of [-1, 1]) {
              const start = d + sign * half, end = start + sign * span
              if (Math.min(start, end) >= s.length || Math.max(start, end) <= 0) continue
              // Extrapolate over a strip boundary if only part of the
              // flare lies on this segment (lanePoint clamps to the cap).
              const point = (station: number, inset: number) => {
                const l = side * (r.width * .5 + inset)
                const a = cap(s, true, l), b = cap(s, false, l)
                return at(s, a + (b - a) * station / s.length, l)
              }
              const a = point(start, .18), b = point(end, 1.53)
              const u = b[1] - a[1], v = a[0] - b[0], c = dot(a, u, v)
              panels = panels.flatMap(poly => {
                if (poly.every(q => dot(q, u, v) >= c - 1e-6) ||
                    poly.every(q => dot(q, u, v) <= c + 1e-6)) return [poly]
                return split(poly, u, v, c).filter(q => q.length >= 3)
              })
            }
          }
          if (lines) for (const d of lines) if (!(crossingInfo(s, d) & 4)) flare(d, 1.12, .82)
          if (drives) for (const [d] of drives) flare(d, 1.52, .8)
          for (const panel of panels) partition(panel, face)
        }
      } else partition(p, face)
      // Only exposed boundaries receive a retaining face. Skip longitudinal
      // seams and clipped edges shared with pavement at exactly this height.
      for (let i = 0; i < p.length; i++) {
        const [x, z] = p[i],
          [c, d] = p[(i + 1) % p.length]
        const dx = c - x,
          dz = d - z,
          len = Math.hypot(dx, dz)
        if (len < 0.05) continue
        const px = (x + c) / 2 + (dz * 0.026) / len,
          pz = (z + d) / 2 - (dx * 0.026) / len
        let out = -2
        for (const q of index.near(px, pz)) {
          if (q.road.kind !== r.kind || (r.kind && Math.abs(level(s, px, pz) - level(q, px, pz)) > 1.8))
            continue
          const near = closest(q, px, pz)
          // closest() clamps to a circular endpoint. A neighbouring cap
          // only masks this retaining face inside its actual mitred ends.
          const rawD = (px - q.a) * q.dx + (pz - q.b) * q.dz
          if (rawD < cap(q, true, near.lateral) || rawD > cap(q, false, near.lateral)) continue
          const off = Math.abs(near.lateral) - q.road.width * .5
          if (off < 0) {
            out = 0
            break
          }
          const width = walkWidth(q, near.lateral)
          if (!width) continue
          const edge = near.lateral < 0 && waterfront(q) ? parkingWidth + parkingLip : width
          if (off < edge)
            out = Math.max(out, curbHeight(q, chainage(q, rawD, near.lateral), off, near.lateral))
        }
        if (!r.kind && cornerDistance(index, px, pz) <= 0) out = 0
        const surface = top ? y((x + c) * .5, (z + d) * .5) - level(s, (x + c) * .5, (z + d) * .5) : 0
        const diff = out - (surface + (r.tier < 0 ? 0.115 : 0))
        if (diff >= -0.005) continue
        // Split retaining faces on the SAME x, z and diagonal grade planes
        // as their caps. An arbitrary 2 m sampling step left daylight slits
        // between the kerb and the street on slopes.
        edgeCuts.length = 0
        const breaks = (a: number, b: number) => {
          for (let k = (Math.floor(Math.min(a, b) / 5) + 1) * 5; k < Math.max(a, b); k += 5)
            edgeCuts.push((k - a) / (b - a))
        }
        if (!r.kind) {
          breaks(x, c)
          breaks(z, d)
          breaks(x + z, c + d)
        } else {
          const n = Math.ceil(len / 2)
          for (let j = 1; j < n; j++) edgeCuts.push(j / n)
        }
        edgeCuts.push(1)
        edgeCuts.sort((a, b) => a - b)
        let start = 0
        const run = (u: number, v: number) =>
          (patch.corner ? station(u, v) : chainage(s, station(u, v), across(u, v))) + s.offset + (s.phase ?? 0)
        for (const end of edgeCuts) {
          if (len * (end - start) < .0001) continue
          const x0 = x + dx * start,
            z0 = z + dz * start,
            x1 = x + dx * end,
            z1 = z + dz * end,
            h0 = y(x0, z0),
            h1 = y(x1, z1)
          const bottom = (x: number, z: number, h: number) =>
            out === -2 && raw && !r.kind
              ? gradeAt(raw, x, z) > h + 0.4
                ? gradeAt(raw, x, z) + 0.8
                : Math.min(h + diff, gradeAt(raw, x, z) - 1.2)
              : out >= 0 && top
                ? roadHeight(grid, s, x, z, station(x, z) / s.length) + out
                : h + diff
          const u0 = run(x0, z0), u1 = run(x1, z1)
          const b0 = bottom(x0, z0, h0), b1 = bottom(x1, z1, h1)
          const base = batch.p.length / 3
          batch.point(x0, h0, z0, 0xc0bdb1, 15, u0, 0)
          batch.point(x1, h1, z1, 0xc0bdb1, 15, u1, 0)
          batch.point(x1, b1, z1, 0xc0bdb1, 15, u1, h1 - b1)
          batch.point(x0, b0, z0, 0xc0bdb1, 15, u0, h0 - b0)
          batch.ix.push(base, base + 1, base + 2, base, base + 2, base + 3)
          start = end
        }
      }
    }
  }
  const uv = new Float32Array(batch.uv)
  return {
    ...stopPaint(approaches, uv),
    p: new Float32Array(batch.p),
    fx: new Float32Array(batch.fx),
    uv,
    rgb: new Uint8Array(batch.rgb),
    ix: batch.p.length < 3 * 65535 ? new Uint16Array(batch.ix) : new Uint32Array(batch.ix),
    cuts: new Float32Array(cuts),
    crossings: recorded,
  }
}

// Retain only typed UVs and face ranges while placing roadside signs. Do not
// capture the full geometry builder through this callback. Both directions
// store signed distances in cm. The same line must own an entire clipped
// polygon or interpolation between consecutive signs paints a third stop.
function stopPaint(approaches: Map<Strip, number[]>, uv: Float32Array) {
  const stops = new Int16Array(uv.length).fill(20000)
  // Face centres are fixed once uv exists; markStop runs per sign per
  // strip, so cache each range list's centres instead of re-summing
  // uv for every sign.
  const centres = new Map<number[], Float64Array>()
  const centreOf = (ranges: number[], i: number) => {
    let list = centres.get(ranges)
    if (!list) centres.set(ranges, (list = new Float64Array(ranges.length / 2).fill(NaN)))
    const slot = i / 2
    if (Number.isNaN(list[slot])) {
      const start = 2 * ranges[i],
        end = start + 2 * ranges[i + 1]
      let sum = 0
      for (let j = start; j < end; j += 2) sum += uv[j + 1]
      list[slot] = sum / ranges[i + 1]
    }
    return list[slot]
  }
  function markStop(list: Strip[], station: number, dir: number) {
    for (const s of list) {
      const ranges = approaches.get(s)
      const delta = station - s.offset
      if (!ranges || delta < -6 || delta > s.length + 6) continue
      const line = station + (s.phase ?? 0)
      const lane = dir < 0 ? 1 : 0
      for (let i = 0; i < ranges.length; i += 2) {
        const start = 2 * ranges[i],
          end = start + 2 * ranges[i + 1]
        const center = centreOf(ranges, i)
        const old = stops[start + lane] * 0.01 * dir + uv[start + 1]
        if (Math.abs(old - center) <= Math.abs(line - center)) continue
        for (let j = start; j < end; j += 2) stops[j + lane] = Math.round(100 * dir * (line - uv[j + 1]))
      }
    }
  }
  return { stops, markStop }
}
