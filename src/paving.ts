import { buildCorners, pointOn } from './junctions'
import { lanePoint, at, bound, closest, cap, chainage, type Fixture } from './roads'
import {
  type Strip,
  type Grade,
  gradeAt,
  roadHeight,
  nearestCrossing,
  cornerDistance,
  curbBevel,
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
function patches(segments: Strip[]) {
  const patches: Patch[] = []
  for (const s of segments) {
    const w = s.road.width / 2,
      sidewalk = walkWidth(s),
      half = w + sidewalk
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
    function patch(l: number, r: number, material: number, top: number, order: number) {
      const shape = [
        at(s, cap(s, true, l), l),
        at(s, cap(s, false, l), l),
        at(s, cap(s, false, r), r),
        at(s, cap(s, true, r), r),
      ]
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
        if (!walkWidth(s, side)) continue
        function strip(start: number, end: number, mat: number) {
          patch(side < 0 ? -end : start, side < 0 ? -start : end, mat, 0.135, 25 - type)
        }
        if (side === -1 && waterfront(s)) {
          patch(-w - 2.61, -w, 11, 0, 18)
          patch(-w - 2.83, -w - 2.61, 15, 0.135, 19)
        } else {
          strip(w, w + 0.18, 15)
          strip(w + 0.18, half, waterfront(s) ? 14 : 13)
        }
      }
    }
  }
  return patches.sort((a, b) => a.order - b.order || a.s.road.id - b.s.road.id || a.s.offset - b.s.offset)
}
export function pave(segments: Strip[], items: Fixture[], grid: Grade, raw?: Grade) {
  buildCorners(segments)
  for (const s of segments) delete s.crossings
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
    let dist = 4,
      hit: Strip | undefined,
      station = 0
    for (const s of index.near(x, z)) {
      const p = closest(s, x, z)
      if (s.road.tier > 0 && p.dist < dist) {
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
      if (s.road.id !== hit.road.id || closest(s, x, z).dist > 7) continue
      if (!s.crossings) s.crossings = []
      s.crossings.push(station + hit.offset - s.offset)
    }
  }
  const cuts: number[] = []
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
    const drives = top && !patch.corner ? s.drives : undefined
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
    if ((lines || drives) && r.tier > 0) {
      lines?.sort((a, b) => a - b)
      const cuts: number[] = []
      for (let j = 0; lines && j < lines.length; j++) {
        const k = lines[j]
        if (j) cuts.push((lines[j - 1] + k) * 0.5)
        if (top) cuts.push(k - 1.94, k - 1.12, k + 1.12, k + 1.94)
      }
      if (drives)
        for (const [d, side] of drives)
          if (side * across(...patch.shape[0]) > 0) cuts.push(d - 2.32, d - 1.52, d + 1.52, d + 2.32)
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
    const paint = (d: number, center: number) => {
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
      const cross = lines ? zebra(d, center) : 0
      return lane + (Math.round(coverage * 255) << 8) + cross
    }
    // The integer part still orders the patch. The remaining bits select
    // the pavement in the same draw, without extra attributes or textures.
    const finish =
      material === 10
        ? (r.surface ?? 0)
        : material === 13 && r.footway
          ? (r.surface ?? 0)
          : material === 13 && r.name
            ? r.surface === 3
              ? 3
              : r.surface === 2
                ? 2
                : Math.abs(Math.imul(r.id, 15973) >>> 8) % 4
            : 0
    const approach =
      !patch.corner && material === 10 && !r.kind && r.tier > 0 && r.surface !== 4
        ? ([] as number[])
        : undefined
    if (approach) approaches.set(s, approach)
    const face = (p: Polygon) => {
      const base = batch.p.length / 3
      approach?.push(base, p.length)
      let mid = 0
      if (lines) {
        for (const [x, z] of p) mid += chainage(s, station(x, z), across(x, z))
        mid /= p.length
      }
      const center = lines ? mid - nearestCrossing(s, mid) : 0
      for (const [x, z] of p) {
        const l = (z - s.b) * s.dx - (x - s.a) * s.dz,
          d = patch.corner ? station(x, z) : chainage(s, station(x, z), l)
        batch.point(
          x,
          y(x, z),
          z,
          material === 10
            ? paint(d, center)
            : lines && material === 13
              ? 0xffff00 + zebra(d, center)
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
        const side = Math.sign(across(...p[0]))
        const axisX = -side * s.dz, axisZ = side * s.dx
        for (const part of split(p, axisX, axisZ, s.a * axisX + s.b * axisZ + r.width * 0.5 + curbBevel))
          if (part.length >= 3) partition(part, face)
      } else if (material === 13 && top && (lines || drives)) {
        // End the apron exactly where the walking surface levels out.
        const side = Math.sign(across(...p[0]))
        const nx = -side * s.dz, nz = side * s.dx
        for (const part of split(p, nx, nz, s.a * nx + s.b * nz + r.width * .5 + 1.53))
          if (part.length >= 3) partition(part, face)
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
          const near = closest(q, px, pz),
            off = near.dist - q.road.width * 0.5
          if (off < 0) {
            out = 0
            break
          }
          if (off < walkWidth(q, near.lateral)) out = 0.135
        }
        if (!r.kind && cornerDistance(index, px, pz) <= 0) out = 0
        const diff = out - (top + (r.tier < 0 ? 0.115 : 0))
        if (diff >= -0.005) continue
        const n = Math.ceil(len / 2)
        for (let j = 0; j < n; j++) {
          const x0 = x + (dx * j) / n,
            z0 = z + (dz * j) / n,
            x1 = x + (dx * (j + 1)) / n,
            z1 = z + (dz * (j + 1)) / n,
            h0 = y(x0, z0),
            h1 = y(x1, z1)
          const bottom = (x: number, z: number, h: number) =>
            out === -2 && raw && !r.kind
              ? gradeAt(raw, x, z) > h + 0.4
                ? gradeAt(raw, x, z) + 0.8
                : Math.min(h + diff, gradeAt(raw, x, z) - 1.2)
              : out === 0 && top && (lines || drives)
                ? roadHeight(grid, s, x, z, station(x, z) / s.length)
                : h + diff
          batch.quad(
            [x0, h0, z0],
            [x1, h1, z1],
            [x1, bottom(x1, z1, h1), z1],
            [x0, bottom(x0, z0, h0), z0],
            0xc0bdb1,
            15,
          )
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
