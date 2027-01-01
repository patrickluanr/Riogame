import { read } from './data'
import { Bucket, walkWidth, type Strip } from './surface'
import { type Batch } from './mesh'
import { at, closest, rng } from './roads'
import { type Shop } from './lojas'
import { Studio, resident } from './rioForms'
import { feira } from './casario'
import { beachSet, rescue } from './orla'
import { cascade } from './mata'
import { rosette } from './pracas'
import { body, type Body } from './collision'

type Site = [number, number, 'market' | 'workshop' | 'mall' | 'falls' | 'guard' | 'bus' | 'sand', string, number]
export async function districtIndex() {
  const rows: Site[] = JSON.parse(new TextDecoder().decode(await read('data/districts.bin')))
  const roads = new Bucket<Site>(40),
    places = new Bucket<Site>(190)
  for (const row of rows) {
    const [x, z, k] = row
    if (k === 'bus') roads.add(row, x - 13, z - 13, x + 13, z + 13)
    else places.add(row, x - 315, z - 315, x + 315, z + 315)
  }
  return { roads, places }
}
export type District = Awaited<ReturnType<typeof districtIndex>>
type Free = (x: number, z: number, r: number) => boolean
type Terrain = (x: number, z: number) => number

// Match only by the original OSM position (and radius for polygon sites).
// A mall centroid can be deep inside a complex of separate survey shells.
export function business(sites: Site[], x: number, z: number, radius: number, profile: number) {
  let chosen: Site | undefined,
    best = Infinity
  for (const site of sites) {
    const [u, v, k, , r] = site
    if (k !== 'workshop' && k !== 'mall') continue
    if (k === 'mall' && (profile !== 4 || radius < 11)) continue
    const d = Math.hypot(u - x, v - z)
    if (d < best && d < Math.min(k === 'mall' ? 156 : 24, Math.max(7, radius * 0.87 + r * 0.71))) {
      chosen = site
      best = d
    }
  }
  return chosen
}

export function siteLife(
  b: Batch,
  sites: Site[],
  x: number,
  z: number,
  ground: Terrain,
  free: Free,
  solid: (a: Body) => void,
  labels: Shop[],
) {
  for (const [u, v, k, name, span] of sites) {
    const seed = Math.abs(Math.imul(Math.floor(u), 78911) ^ Math.imul(Math.floor(v), 38131))
    if (k === 'sand') {
      for (let col = Math.ceil(u / 5); col * 5 < u + span; col++) {
        const key = Math.abs(Math.imul(col, 398923) ^ Math.imul(v, 89371))
        const random = rng(key)
        if (random() > 0.59) continue
        const px = col * 5 + random() * 1.66 - 0.83,
          pz = v + random() * 1.58 - 0.79
        const dist = Math.hypot(px - x, pz - z)
        if (dist > 122 || !free(px, pz, 1.55)) continue
        const h = ground(px, pz)
        if (
          h < 1.27 ||
          Math.abs(ground(px + 1, pz) - ground(px - 1, pz)) > 0.34 ||
          Math.abs(ground(px, pz + 1) - ground(px, pz - 1)) > 0.34
        )
          continue
        const facing = Math.PI + random() * 0.94 - 0.47
        beachSet(
          b,
          px,
          h,
          pz,
          facing,
          [0x14749e, 0xd42b13, 0xeaae20, 0x2e956f, 0xfa7229, 0x20a9b1][key % 6],
          dist < 45,
          key,
        )
        solid(body(px, pz, facing, 0.88, 0.43))
      }
      continue
    }
    if (Math.hypot(x - u, z - v) > 119) continue
    if (k === 'falls') {
      if (cascade(b, u, v, ground, free)) solid(body(u, v, 0, 1.4, 1.4))
    } else if (k === 'guard' && v > 4000 && u < 30000) {
      // Seaward of the post, facing the local Atlantic shore.
      const a = u > 25300 ? 2.16 : 3.03
      for (const step of [6, 8, 10, 12, 14, 16, 18]) {
        const px = u + Math.sin(a) * step,
          pz = v - Math.cos(a) * step,
          h = ground(px, pz)
        if (h < 0.55 || !free(px, pz, 1.26)) continue
        rescue(b, [px, h, pz], a, seed)
        solid(body(px, pz, a, 0.79, 0.43))
        break
      }
    } else if (k === 'market') {
      let placed = 0
      for (let i = 0; i < 22 && placed < 5; i++) {
        const a = (seed % 7) * 0.47
        const along = ((i % 7) - 3) * 2.81,
          depth = Math.floor(i / 7) * 3.7 - 3.7
        const px = u + Math.cos(a) * along + Math.sin(a) * depth,
          pz = v + Math.sin(a) * along - Math.cos(a) * depth
        const h = ground(px, pz)
        if (!free(px, pz, 1.61) || h < 0.45) continue
        const f = new Studio(b, [px, h, pz], a)
        if ([-1, 1].some((s) => Math.abs(ground(px + Math.cos(a) * s, pz + Math.sin(a) * s) - h) > 0.145)) continue
        feira(f, seed + i)
        if (!placed && name && labels.length < 48) {
          b.quad(
            f.at(1, 1.93, 0.799),
            f.at(-1, 1.93, 0.799),
            f.at(-1, 2.157, 0.799),
            f.at(1, 2.157, 0.799),
            0xffffff,
            37,
            1,
            1,
            labels.push([u, v, name, 'greengrocer']) - 1,
          )
        }
        if (placed % 2 === 0) resident(new Studio(b, f.at(0, 0, -0.752), a), seed + i, 'watch', 0xe4dfbd)
        placed++
        solid(body(px, pz, a, 1.16, 0.86))
      }
    }
  }
}

// Use a parallel OSM busway within the current carriageway, avoiding
// conjectural lane paint on adjacent streets. Overhead signs face traffic.
export function corridor(b: Batch, sites: District, s: Strip, d: number, h: number, side: number, offset: number) {
  const [x, z] = at(s, d, 0)
  if (
    !sites.roads
      .near(x, z)
      .some(
        ([u, v, , , a]) =>
          Math.hypot(x - u, z - v) < 12 &&
          Math.abs(Math.sin(a) * s.dx - Math.cos(a) * s.dz) < 0.19 &&
          Math.abs((u - x) * s.dz - (v - z) * s.dx) < s.road.width * 0.5,
      )
  )
    return false
  const [px, pz] = at(s, d, side * offset)
  const f = new Studio(b, [px, h, pz], Math.atan2(s.dx * side, -s.dz * side))
  f.pipe(
    [
      [0, -0.15, 0],
      [0, 4.06, 0],
      [-side * 0.04, 4.23, 0],
      [-side * 0.19, 4.36, 0],
      [-side * 0.34, 4.39, 0],
      [-side * 0.72, 4.39, 0],
    ],
    0.051,
    0x60747a,
    9,
  )
  f.box(-side * 0.71, 3.884, 0, 1.177, 0.893, 0.063, 0x18558a, 3)
  for (const v of [-0.04, 0.04]) {
    const u = -side * 0.71
    f.b.quad(
      f.at(u + 0.552, 3.474, v),
      f.at(u - 0.552, 3.474, v),
      f.at(u - 0.552, 4.29, v),
      f.at(u + 0.552, 4.29, v),
      0xffffff,
      107,
    )
  }
  return true
}

// Divided boulevards: find a real, unused gap between parallel one-way
// carriageways. Keep the plantings outside both fitted sidewalk profiles.
export function median(
  b: Batch,
  s: Strip,
  d: number,
  index: Bucket<Strip>,
  free: Free,
  ground: Terrain,
  seed: number,
) {
  if (!s.road.one || s.road.tier < 3 || s.road.kind) return false
  const [x, z] = at(s, d, 0)
  if (x < 1300 || x > 14800 || z < 3300 || z > 11000) return false
  // On Avenida das Américas the opposing lane can lie outside the
  // centreline bucket. In right-hand traffic the median is on the left.
  const [searchX, searchZ] = at(s, d, -18)
  for (const t of index.near(searchX, searchZ)) {
    if (
      t === s ||
      !t.road.one ||
      t.road.kind ||
      t.road.tier < 3 ||
      t.road.id <= s.road.id ||
      s.dx * t.dx + s.dz * t.dz > -0.95
    )
      continue
    const p = closest(t, x, z)
    const dir = -1
    if ((p.z - z) * s.dx - (p.x - x) * s.dz >= 0 || Math.abs((p.x - x) * s.dx + (p.z - z) * s.dz) > 2.3) continue
    const inner = s.road.width * 0.5 + walkWidth(s, dir),
      outer = p.dist - t.road.width * 0.5 - walkWidth(t, dir)
    if (outer - inner < 1.7 || outer - inner > 28) continue
    const [u, v] = at(s, d, dir * (outer + inner) * 0.5)
    if (!free(u, v, 0.88)) continue
    const h = ground(u, v)
    if (h < 0.8) continue
    for (const k of [-1, 0, 1]) {
      const a = u + k * 0.631 * s.dx,
        c = v + k * 0.631 * s.dz
      if (free(a, c, 0.59))
        rosette(b, a, ground(a, c) - 0.072, c, k === 0 ? 0.94 : 0.66, seed + k, k === 0 ? 0 : 2)
    }
    return true
  }
  return false
}
