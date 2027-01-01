// Small OSM frontage catalogue. Work in projected metres throughout.
import { inRing } from './pracas'
import { readView } from './data'
import { closest, chainage } from './roads'
import { Bucket, roadIndex, walkWidth, waterfront, type Strip } from './surface'
import { body, type Body } from './collision'
import type { Batch, XYZ } from './mesh'
import type { RecordProp } from './packets'

type Address = [x: number, z: number, number: number]
type Drive = [x: number, z: number, nextX: number, nextZ: number]
type Site = [id: number, outline: number[]]
type District = [string, number[][]]
type StreetAddresses = Record<string, [number, number, number, string][]>
type Postal = Record<number, string>
export type Caption = { bairro: string; cep: string; first: number; last: number }

export async function loadFrontages() {
  const [addresses, drives, sites, streets = {}, codes = {}, polygons = []]:
    [Address[], Drive[], Site[], StreetAddresses?, Postal?, District[]?] =
    JSON.parse(new TextDecoder().decode(await readView('data/frontages.bin')))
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
  const districts = new Bucket<District>(512)
  for (const district of polygons) {
    const ring = district[1][0]
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity
    for (let i = 0; i < ring.length; i += 2) {
      l = Math.min(l, ring[i])
      t = Math.min(t, ring[i + 1])
      r = Math.max(r, ring[i])
      b = Math.max(b, ring[i + 1])
    }
    districts.add(district, l, t, r, b)
  }
  return { number, drive, works, streets, codes, districts }
}
export type Frontages = Awaited<ReturnType<typeof loadFrontages>>

// Match the named frontage on this side of the pole. The extract is
// sparse, so never extrapolate a run of numbers or a postal code.
export function caption(data: Frontages, s: Strip, x: number, z: number): Caption {
  const district = data.districts.near(x, z).find(([, rings]) =>
    rings.every((ring, i) => inRing(ring, x, z) === (i === 0)))
  const side = Math.sign((z - s.b) * s.dx - (x - s.a) * s.dz)
  let nearest = Infinity, postcode = '', first = Infinity, last = 0
  const name = s.road.name
  if (name && Object.hasOwn(data.streets, name)) for (const [u, v, n, code] of data.streets[name]) {
    const d2 = (u - x) ** 2 + (v - z) ** 2
    if (d2 > 85 ** 2) continue
    const across = ((v - s.b) * s.dx - (u - s.a) * s.dz) * side
    if (across < 1 || across > s.road.width / 2 + 26) continue
    if (code && d2 < nearest) {
      postcode = code
      nearest = d2
    }
    if (n) {
      first = Math.min(first, n)
      last = Math.max(last, n)
    }
  }
  const cep = (data.codes[s.road.id] || postcode).replace(/^(.....)(...)$/, '$1-$2')
  // Reject mismatched sides and suspicious jumps in sparse data.
  const pair = first < last && last - first <= 160 && (last - first) % 2 === 0
  return { bairro: district?.[0] ?? '', cep, first: pair ? first : 0, last: pair ? last : 0 }
}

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
  shop: boolean, historic: boolean, slab: boolean, balcony: boolean, near: boolean, address?: number, enclosed = false,
) {
  const cream = 0xede7d6, aluminium = 0x879297, bronze = 0x685747
  const copa = profile === 14
  const garden = profile === 15
  const barra = profile === 4
  const side = seed & 4 ? 1 : -1
  const sill = door + 1.55
  const end = width * 0.5 - 0.385
  const trim = [0x475b58, 0x554742, 0x334654, 0x364443][seed % 4]
  if (!enclosed && near && width > 4.25 && !shop) {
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
    if (!enclosed && !shop && width > 6.1 && roof > door + 4) {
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
  if (!enclosed && !shop && roof < 11.6 && (profile === 0 || profile === 5 || profile === 6 || profile === 11)) {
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

// Model the enclosure within the checked facade projection. The measured
// building line remains the collision boundary. All widths are in metres.
export function portaria(box: Box, panel: Panel, screen: Panel, width: number, door: number,
  height: number, profile: number, seed: number, near: boolean, address?: number,
  plant?: (u: number, y: number, seed: number) => void) {
  const modern = profile === 4 || profile === 15
  const classic = profile === 14 || profile === 3
  const frame = (modern ? [0x383739, 0x494744, 0x927054, 0x303c41]
    : classic ? [0x796048, 0xb29a66, 0x40494a, 0x71604c]
    : [0xe1e0d7, 0x316056, 0x394141, 0x797d75])[seed % 4]
  const stone = [0xd2c8b6, 0xbdb6a4, 0x867972, 0x646662, 0xe8e4ce][Math.floor(seed / 7) % 5]
  const dark = 0x25292a
  const side = seed & 32 ? 1 : -1
  const h = Math.min(2.55, height - .16)
  const half = width / 2
  const garage = width > 7.35 && seed % (classic ? 3 : 5) !== 0
  const drive = garage ? Math.min(width * .44, modern ? 5.12 : 4.22) : 0
  const end = half - .19
  const lobby = end - (garage ? drive + .24 : 0)
  const gate = lobby - 1.3
  const booth = Math.min(1.84, (gate + end) * .43)
  const start = gate - booth - .32
  const pattern = modern && (seed & 128) ? 2 : (seed >> 4) % 2
  const pier = (u: number) => {
    box(side * u, .161, door + height / 2, .214, height, .346, stone, 23)
    box(side * u, .178, door + .126, .248, .273, .368, dark, 23)
  }
  // Shadowed pilotis behind the gates, stone lintel and entrance canopy.
  box(0, .033, door + height / 2, width, height, .078, stone, 23)
  box(0, .091, door + h / 2, width - .28, h, .065, dark, 3)
  box(0, .212, door + height, width + .08, .207, .493, stone, 23)
  box(side * (gate + .62), .42, door + h + .065, garage ? 1.91 : 1.68, .128, .89, frame, 3)
  box(side * (gate + .62), .61, door + h - .013, .61, .03, .18, 0xffebbe, 4)
  pier(-end)
  pier(end)
  if (garage) {
    const mid = side * (end - drive / 2)
    if (seed & 8) panel(mid, .211, door + h / 2, drive - .17, h, frame, 45, seed % 3)
    else {
      screen(mid, .242, door + h / 2, drive - .17, h, frame, 86, pattern)
      box(mid, .253, door + h / 2, .064, h, .069, frame, 3)
      for (const y of [.13, h - .14]) box(mid, .243, door + y, drive - .17, .09, .06, frame, 3)
    }
    if (near) {
      const plaque = mid + side * drive * .218
      box(plaque, .28, door + 1.54, .662, .203, .036, 0xe0ded4, 3)
      panel(plaque, .302, door + 1.54, .634, .175, seed & 16 ? 0x394653 : 0x98281f, 89, seed & 16 ? 19 : 20)
      // Amber vehicle exit beacon, mounted on the gatepost.
      box(side * (lobby + .12), .37, door + 2.296, .097, .078, .068, 0xfc9132, 4)
    }
    pier(lobby + .12)
    box(side * (lobby + .12), .37, door + 2.21, .14, .095, .087, 0xca5427, 3)
  }
  // Separate locked pedestrian gate and a porter window with a deep sill.
  pier(gate)
  const entry = side * (gate + .65)
  screen(entry, .254, door + h / 2, 1.08, h, frame, 86, pattern)
  for (const y of [.16, 1.05, h - .09]) box(entry, .26, door + y, 1.09, .072, .068, frame, 3)
  box(entry - side * .39, .319, door + 1.11, .036, .48, .063, 0xc7bfae, 3)
  const center = side * (gate - .16 - booth / 2)
  box(center, .166, door + .481, booth, .989, .326, stone, classic ? 38 : 23)
  box(center, .183, door + 1.52, booth, 1.105, .187, frame, 3)
  panel(center, .283, door + 1.52, booth - .128, .972, 0x384746, 87, seed % 3)
  box(center, .313, door + 1.52, .048, .997, .067, frame, 3)
  box(center, .29, door + .993, booth + .075, .076, .29, dark, 23)
  box(center, .167, door + (height + 2.08) / 2, booth, height - 2.08, .31, stone, 23)
  if (near) {
    const u = side * gate
    box(u, .362, door + 1.38, .164, .323, .065, dark, 3)
    panel(u, .397, door + 1.44, .112, .076, 0x939699, 3)
    panel(u, .398, door + 1.31, .051, .043, 0x92c785, 4)
    // Letter slot below the number plate, parcel shelf and CCTV under the canopy.
    box(center, .35, door + .436, .407, .109, .046, frame, 3)
    panel(center, .377, door + .436, .34, .043, 0x191b1c, 3)
    if (seed & 4) panel(center, .336, door + .298, .319, .089, dark, 89, 22)
    if (modern || seed % 3 === 0) {
      const cam = u + side * .126
      box(cam, .603, door + h - .063, .078, .122, .072, frame, 3)
      box(cam, .643, door + h - .155, .144, .113, .231, 0xdedcd1, 3)
      panel(cam, .764, door + h - .164, .093, .078, 0x202426, 3)
    }
    const sign = Math.min(.853, booth - .06)
    box(center, .348, door + 2.235, sign + .032, .211, .062, 0x9b8765, 3)
    panel(center, .383, door + 2.235, sign, .183, 0x2b302e, 88)
    if (address) panel(center, .341, door + .739, .495, .201, 0x203345, 83, address)
  }
  // Narrow planting bed and ironwork behind the low perimeter wall.
  const run = start + end - .11
  const mid = side * (start - run / 2)
  const base = modern ? .49 : .79
  box(mid, .161, door + base / 2, run, base, .374, stone, classic ? 38 : 23)
  box(mid, .182, door + base, run, .07, .412, frame, 23)
  screen(mid, .296, door + (base + h) / 2, run, h - base, frame, 86, pattern)
  box(mid, .294, door + h, run, .067, .08, frame, 3)
  const count = Math.ceil(run / 2.33)
  for (let j = 0; j < count; j++) {
    const x = mid + (j - count / 2) * run / count
    box(x, .294, door + (h + base) / 2, .063, h - base, .086, frame, 3)
    if (near && run > 1.2) {
      if (plant) {
        const n = Math.ceil(run / count / .46)
        for (let k = 0; k < n; k++) plant(x + (k + .5) * run / count / n, door + base, seed + j * 7 + k)
      } else for (let k = 0; k < 5; k++) {
        const rise = .22 + .085 * ((j * 3 + k + seed) % 5)
        box(x + (k + .5) * run / count / 5, .18, door + base + rise / 2,
          run / count * .206, rise, .107, [0x375431, 0x627744, 0x4d6738][(seed + k) % 3], 5)
      }
    }
  }
  return { center, entry, drive, garageCenter: side * (end - drive * 0.5) }
}
