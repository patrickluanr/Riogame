// Small OSM frontage catalogue. Work in projected metres throughout.
import { read } from './data'
import { closest, chainage } from './roads'
import { Bucket, roadIndex, walkWidth, waterfront, type Strip } from './surface'
import { body, type Body } from './collision'
import type { Batch, XYZ } from './mesh'
import type { RecordProp } from './packets'

type Address = [x: number, z: number, number: number]
type Drive = [x: number, z: number, nextX: number, nextZ: number]
type Site = [id: number, outline: number[]]
export async function loadFrontages() {
  const [addresses, drives, sites]: [Address[], Drive[], Site[]] =
    JSON.parse(new TextDecoder().decode(await read('data/frontages.bin')))
  const number = new Bucket<Address>(24)
  const drive = new Bucket<Drive>(180)
  const works = new Bucket<Site>(180)
  for (const item of addresses) {
    const [x, z] = item
    number.add(item, x - 18, z - 18, x + 18, z + 18)
  }
  for (const item of drives) {
    const [x, z] = item
    drive.add(item, x - 325, z - 325, x + 325, z + 325)
  }
  for (const item of sites) {
    const ring = item[1]
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity
    for (let i = 0; i < ring.length; i += 2) {
      l = Math.min(l, ring[i])
      r = Math.max(r, ring[i])
      t = Math.min(t, ring[i + 1])
      b = Math.max(b, ring[i + 1])
    }
    works.add(item, l - 140, t - 140, r + 140, b + 140)
  }
  return { number, drive, works }
}
export type Frontages = Awaited<ReturnType<typeof loadFrontages>>

// Only assign an endpoint that departs a surface road toward a sidewalk.
// Propagate cuts across short survey segments on the same side of one way.
export function drivewayCuts(segments: Strip[], candidates: Drive[]) {
  if (!candidates.length) return
  const index = roadIndex(segments.filter((s) =>
    !s.road.kind && s.road.tier > 0 && s.road.tier < 5 && walkWidth(s) > 0 && !waterfront(s)))
  for (const [x, z, u, v] of candidates) {
    const dx = u - x, dz = v - z
    let score = Infinity, best: Strip | undefined, station = 0, side = 0
    for (const s of index.near(x, z)) {
      const across = dz * s.dx - dx * s.dz
      if (!across || Math.abs(across) < 0.6 * Math.hypot(dx, dz) || !walkWidth(s, across)) continue
      const hit = closest(s, x, z)
      const w = s.road.width / 2
      if (hit.dist > w + 0.65 || hit.lateral * Math.sign(across) < -1.2) continue
      const reach = (w * Math.sign(across) - hit.lateral) / across
      const d = (x + reach * dx - s.a) * s.dx + (z + reach * dz - s.b) * s.dz
      if (d < 0 || d >= s.length) continue
      const cost = hit.dist + Math.abs(dx * s.dx + dz * s.dz) / Math.abs(across)
      if (cost >= score) continue
      best = s
      score = cost
      side = Math.sign(across)
      station = s.offset + chainage(s, d, w * side)
    }
    if (!best) continue
    for (const s of index.near(x, z)) {
      if (s.road.id !== best.road.id) continue
      const d = station - s.offset
      if (d <= -2.32 || d >= s.length + 2.32) continue
      const cuts = s.drives ??= []
      if (!cuts.some(([at, k]) => side === k && Math.abs(at - d) < 0.5)) cuts.push([d, side])
    }
  }
}

// Place short runs along surveyed construction boundaries. Each panel is
// a separate breakable object, with support points checked at both ends.
export function worksFences(
  b: Batch, sites: Site[], x: number, z: number, record: RecordProp,
  clear: (u: number, v: number) => boolean, ground: (u: number, v: number) => number,
  solid: (hit: Body) => void,
) {
  let count = 0
  for (const [id, ring] of sites) {
    for (let j = 2; j < ring.length; j += 2) {
      const dx = ring[j] - ring[j - 2], dz = ring[j + 1] - ring[j - 1]
      const length = Math.hypot(dx, dz)
      if (length < 2.5) continue
      const a = Math.atan2(dz, dx), c = dx / length, s = dz / length
      const start = (x - ring[j - 2]) * c + (z - ring[j - 1]) * s
      for (let i = Math.max(0, Math.floor((start - 132) / 2.56)); i * 2.56 + 2.5 <= Math.min(length, start + 132); i++) {
        const u = ring[j - 2] + c * (i * 2.56 + 1.25), v = ring[j - 1] + s * (i * 2.56 + 1.25)
        if ((u - x) ** 2 + (v - z) ** 2 > 130 ** 2) continue
        const y = ground(u, v)
        if (y < 0.45 || ![-1.04, -0.7, -0.35, 0, 0.35, 0.7, 1.04].every((t) =>
          clear(u + t * c, v + t * s) && Math.abs(ground(u + t * c, v + t * s) - y) < 0.155)) continue
        const p = (t: number, h: number, depth = 0): XYZ => [u + t * c - s * depth, y + h, v + t * s + c * depth]
        const color = [0x335265, 0x567468, 0xbcc3c2, 0x335987][id % 4]
        record('fence', u, y, v, () => {
          b.box(...p(0, 1), 2.406, 2.267, 0.056, color, -a, 3)
          for (const end of [-1, 1]) {
            b.box(...p(end * 1.19, 1), 0.093, 2.39, 0.12, 0x7e7362, -a, 3)
            b.quad(p(-end * 1.152, -0.11, end * 0.035), p(end * 1.152, -0.11, end * 0.035),
              p(end * 1.152, 2.126, end * 0.035), p(-end * 1.152, 2.126, end * 0.035), color, 84, 1, 1, (id + i) % 5)
          }
          solid(body(u, v, a, 1.22, 0.065))
        })
        if (++count >= 48) return
      }
    }
  }
}

// All dimensions are in the current facade frame. Wall projections are
// emitted only after the street worker has checked neighbouring roofs.
type Box = (u: number, out: number, h: number, w: number, height: number, depth: number,
  color: number, kind?: number) => void
type Panel = (u: number, out: number, h: number, w: number, height: number,
  color: number, kind: number, sub?: number) => void
type Point = (u: number, out: number, h: number) => XYZ
export function frontage(
  b: Batch, pt: Point, box: Box, panel: Panel, screen: Panel,
  profile: number, width: number, floor: number, roof: number, door: number, seed: number,
  shop: boolean, historic: boolean, slab: boolean, balcony: boolean, near: boolean, address?: number,
) {
  const cream = 0xede7d6, aluminium = 0x879297, bronze = 0x685747
  const copa = profile === 14
  const garden = profile === 15
  const barra = profile === 4
  const side = seed & 4 ? 1 : -1
  const sill = door + 1.55
  const end = width * 0.5 - 0.385
  const trim = [0x475b58, 0x554742, 0x334654, 0x364443][seed % 4]
  if (near && width > 4.25 && !shop) {
    const u = side * Math.min(end, 1.565)
    // Cast call panel with speaker, key pad and illuminated access button.
    box(u, 0.277, sill - 0.09, 0.174, 0.353, 0.096, trim, 3)
    for (let j = 0; j < 3; j++) panel(u, 0.328, sill - j * 0.024, 0.119, 0.009, 0x191b1d, 3)
    panel(u, 0.329, sill - 0.166, 0.044, 0.043, 0x82bb89, 4)
    if (address) {
      box(u, 0.263, sill + 0.31, 0.427, 0.213, 0.088, cream, 23)
      panel(u, 0.31, sill + 0.31, 0.405, 0.19, 0x143b60, 83, address)
    }
  }
  if (width < 4.85) return
  if (slab) {
    // Unfinished bloco walls and iron starter bars above the last laje.
    if (near && seed % 4 !== 0 && roof < 16) {
      const span = Math.min(2.14, width * 0.38)
      const center = side * (end - span / 2)
      for (let j = 0; j < 2; j++) {
        const count = j ? 3 : 4
        for (let m = 0; m < count; m++)
          box(center + (m - (count - 1) * 0.5) * span / 4, 0.018, roof + 0.086 + j * 0.173,
            span / 4 - 0.013, 0.166, 0.144, [0xa35136, 0xb9633d, 0x91462d][(m + seed) % 3], 24)
      }
      box(side * end, 0.016, roof + 0.169, 0.18, 0.362, 0.175, 0x978e82, 23)
      for (const k of [-1, 1]) box(side * end + k * 0.053, 0.038, roof + 0.614, 0.017, 0.588, 0.017, 0x69422c, 3)
    }
    if (near && roof > door + 4.9 && !balcony && seed % 3 !== 0) {
      // Inclined corrugated sheet shade with cantilevered steel brackets.
      const h = Math.min(roof - 0.21, door + 5.33), span = Math.min(width * 0.37, 2.66)
      b.quad(pt(-span / 2, 0.064, h), pt(span / 2, 0.064, h),
        pt(span / 2, 0.875, h - 0.163), pt(-span / 2, 0.875, h - 0.163), 0x9b9c94, 84, 1, 1, 1)
      for (const k of [-1, 1])
        b.bar(pt(k * span * 0.42, 0.026, h - 0.66), pt(k * span * 0.42, 0.83, h - 0.17), 0.036, trim, 3, false)
    }
    return
  }
  if (historic) {
    // Centro: moulded lintels and keystones over the upper sashes.
    const count = Math.max(1, Math.round(width / 2.74))
    const bay = width / count
    for (let j = 0; j < count; j++) {
      const u = (j + 0.5 - count / 2) * bay
      const h = floor * 1.81
      if (h > roof - 0.43 || h < door + 4.01) continue
      box(u, 0.16, h, bay * 0.704, 0.106, 0.365, cream, 23)
      box(u, 0.13, h + 0.09, bay * 0.78, 0.069, 0.401, 0xe2d2ad, 23)
      box(u, 0.203, h - 0.042, 0.192, 0.256, 0.338, 0xf2e6ca, 23)
    }
    return
  }
  if (copa || garden || barra) {
    if (!shop && width > 6.1 && roof > door + 4) {
      // Recessed apartment lobby sides, grille doors and polished stone plinths.
      const stone = copa ? 0x756861 : barra ? 0xb8b9b2 : 0x6d7065
      for (const k of [-1, 1]) {
        box(k * 1.928, 0.119, door + 1.284, 0.413, 2.698, 0.339, stone, 23)
        box(k * 1.928, 0.16, door + 0.163, 0.486, 0.395, 0.405, trim, 23)
        panel(k * 1.928, 0.294, door + 2.237, 0.159, 0.236, 0xe9cf98, 4)
        if (garden) {
          const u = k * 2.543
          for (let j = -2; j <= 2; j++)
            box(u + j * 0.113, 0.204, door + 1.328, 0.068, 2.707, 0.183, 0x825037, 5)
        }
      }
      if (copa) screen(0, 0.239, door + 2.354, 3.35, 0.376, bronze, 65, 1)
    }
    if (roof < door + 7 || width < 6.6) return
    if (copa && !balcony) {
      // Older horizontal janela corrida bays with a tiled rounded return.
      const tone = [0x49756e, 0x7b6554, 0x415672][seed % 3]
      for (let h = 2 * floor; h < Math.min(roof - 0.3, 36); h += floor) {
        box(0, 0.132, h, width - 0.3, 0.178, 0.316, cream, 23)
        box(0, 0.183, h - 0.176, width - 0.42, 0.165, 0.115, tone, 24)
        if (near && h < 19 && (Math.round(h / floor) + seed) % 3 === 0)
          screen(0, 0.329, h + 0.53, width - 0.66, 0.752, trim, 65, 1)
      }
    } else if (barra) {
      // Paired vertical sun fins at the ends of broad condominium slabs.
      const low = door + 3.7
      for (const k of [-1, 1])
        for (const du of [0, 0.276])
          box(k * (end - du), 0.361, (roof + low) / 2, 0.094, roof - low, 0.783,
            du ? aluminium : cream, 23)
    } else if (garden && !balcony) {
      const bottom = door + 3.8
      const u = side * (end - 0.67)
      for (let j = -3; j <= 3; j++)
        box(u + j * 0.161, 0.175, (bottom + roof) / 2, 0.082, roof - bottom, 0.39, 0x875737, 5)
    }
    return
  }
  if (!shop && roof < 11.6 && (profile === 0 || profile === 5 || profile === 6 || profile === 11)) {
    // North and West Zone garages: sloped tiled eaves and ceramic gate piers.
    const h = door + 2.69
    if (h > roof - 0.27) return
    for (const k of [-1, 1]) {
      box(k * end, 0.179, door + 1.26, 0.26, 2.68, 0.39, cream, 23)
      panel(k * end, 0.378, door + 1.286, 0.229, 2.53, 0x578381, 38)
      box(k * end, 0.17, h - 0.035, 0.355, 0.088, 0.535, 0xc7b08b, 23)
    }
    if ((seed & 1) && width > 5.65) {
      const half = width * 0.47
      b.quad(pt(half, 0.85, h - 0.174), pt(-half, 0.85, h - 0.174),
        pt(-half, 0.01, h), pt(half, 0.01, h), 0xb2643e, 52, half * 2, 0.86)
      box(0, 0.84, h - 0.21, half * 2, 0.085, 0.126, bronze, 5)
    }
  }
}
