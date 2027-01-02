import { fuelRoof } from './fuelRoofs'
import { serviceIndex, services } from './servicos'
import { localPoint, portals, streetPoint } from './metroPlan'
import network from './metroNetwork'
import { business, corridor, districtIndex, median, siteLife, type District } from './districtLife'
import { Studio } from './rioForms'
import { forestFloor } from './mata'
import {
  entrance,
  esplanada,
  feira,
  fruit,
  garage,
  hangingService,
  laje,
  scaffold,
  shopping,
  sobrados,
  yard,
} from './casario'
import { beachSet, rally } from './orla'
import { canopyCell } from './canopy'
import { streetLitter } from './litter'
import { loadCover, plantCover } from './groundcover'
import { caption, type Caption, loadFrontages, type Frontages, worksFences, frontage, portaria } from './frontages'
import { type Lot, type Bay, maxBays } from './streetMask'
import {
  bespoke,
  deckY,
  fixturesNear,
  landmarksNear,
  onPier,
  pier,
  squareSeats,
  trees as quayTrees,
} from './landmarkSites'
import { loadFixtures, localFixtures, loadPracas, furnishPracas, inRing, curbDetail, groundCover, narrowCurb, shopTerrace, rosette, treeBed, understory } from './pracas'
import { Form, parcelStyle } from './typology'
import earcut from 'earcut'
import { transmission } from './transmission'
import { railway, RightsOfWay } from './rail'
import { receiver, flag } from './aerials'
import { junctionSigns } from './regulation'
import { streetsurvey, utilities, stairways } from './utilities'
import { hipRoof } from './roof'
import { body, carBody } from './collision'
import { aperture, ipanemaWalk } from './showroom'
import {
  type Facility,
  type Court,
  publicSpaces,
  footprint,
  equipment,
  furnishPoint,
  inCourt,
  maxCourts,
} from './espacos'
import { lineTunnel } from './tunnels'
import { branding, interior, type Shop } from './lojas'
import { Bucket } from './surface'
import { Batch, type XYZ } from './mesh'
import { closest, along, at, chainage, nodeKey, lanePoint, rng, bound, type Fixture } from './roads'
import {
  carrinho,
  posto,
  bench,
  bin,
  lamp,
  kiosk,
  planter,
  bollard,
  shelter,
  streetSign,
  speedPlate,
  trafficPlate,
} from './furniture'
import type { Tree } from './trees'
import { fetchJson, file, read, retryable, urbanParcels } from './data'
import {
  type Strip,
  type Grade,
  cornerDistance,
  walkWidth,
  waterfront,
  promenade,
  roadHeight,
} from './surface'
import { StreetMap, type Footprint } from './streetMap'
import { packets, type PropPart, type RecordProp } from './packets'
import type { BreakableKind } from './breakableMath'

const facilityProps: Partial<Record<Facility[2], BreakableKind>> = {
  bench: 'bench', rack: 'bikeRack', bike: 'bikeRack', gym: 'gymBar',
  phone: 'phoneBooth', hydrant: 'hydrant', bin: 'trashBin',
}
export type CellRef = { id: number; canBuild: boolean; x: number; z: number }
// Content key for the shop/sign atlases, computed here in the worker so
// the main thread compares two short strings instead of JSON.stringify-ing
// every name on each rebuild. Two independent 32-bit hashes (FNV-1a and
// djb2) plus the item count make an accidental collision negligible; the
// hashed fields are exactly what writeShops/writeSigns read (name + kind
// for shops, the label and address strip for signs), in slot order.
function atlasKey(parts: Iterable<string>, count: number) {
  let fnv = 0x811c9dc5,
    djb = 5381
  for (const part of parts) {
    for (let i = 0; i < part.length; i++) {
      const c = part.charCodeAt(i)
      fnv = Math.imul(fnv ^ c, 0x01000193)
      djb = (Math.imul(djb, 33) ^ c) | 0
    }
    // Part separator so field boundaries cannot alias ("ab"+"c" vs "a"+"bc").
    fnv = Math.imul(fnv ^ 0, 0x01000193)
    djb = Math.imul(djb, 33) | 0
  }
  return count + ':' + (fnv >>> 0).toString(36) + ':' + (djb >>> 0).toString(36)
}
type Parked = [number, number, number, number, number, number]
export class Streetscape extends StreetMap {
  cells = new Map<number, CellRef>()
  lights: XYZ[] = []
  terrain!: (x: number, z: number) => number
  private tracks = new RightsOfWay()
  private fields = new Bucket<Court>()
  private parkingLots = retryable(async () => {
    const lots = JSON.parse(new TextDecoder().decode(await read('data/parking.bin'))) as Lot[]
    const index = new Bucket<Lot>(160)
    for (const lot of lots) {
      const [, x, z, , [ring]] = lot
      let reach = 0
      for (let i = 0; i < ring.length; i += 2)
        reach = Math.max(reach, Math.abs(ring[i] - x), Math.abs(ring[i + 1] - z))
      reach += 275
      index.add(lot, x - reach, z - reach, x + reach, z + reach)
    }
    return index
  })
  private services = retryable(serviceIndex)
  private frontages = retryable(loadFrontages)
  private outdoorFixtures = retryable(loadFixtures)
  private pracas = retryable(loadPracas)
  private spaces = retryable(() => publicSpaces())
  private free(x: number, z: number, r: number, permit?: Strip, stairs = false) {
    if (onPier(x, z) || this.tracks.covers(x, z, r)) return false
    for (const [u, v, , dx, dz, l, w] of this.steps.near(x, z)) {
      if (Math.abs((x - u) * dx + (z - v) * dz) < l + r && Math.abs((z - v) * dx - (x - u) * dz) < w + r)
        return false
    }
    for (const q of this.fields.near(x, z)) if (inCourt(q, x, z, r)) return false
    if (this.blocked(x, z, r) || cornerDistance(this.index, x, z) < r + 0.12) return false
    for (const s of this.index.near(x, z)) {
      if (s.drives) {
        const along = (x - s.a) * s.dx + (z - s.b) * s.dz
        const lateral = (z - s.b) * s.dx - (x - s.a) * s.dz
        if (Math.abs(lateral) < s.road.width / 2 + 5 + r &&
            s.drives.some(([d, side]) => side * lateral > 0 && Math.abs(chainage(s, along, lateral) - d) < 2.32 + r)) return false
      }
      if (s.road.kind < 0 || s === permit || (stairs && s.road.tier === -2)) continue
      const d = closest(s, x, z).dist - s.road.width * 0.5
      if (d < r) return false
    }
    return true
  }
  private parcelsPending = new Map<number, Promise<Footprint[]>>()
  private footprints(id: number): Promise<Footprint[]> {
    const hit = this.parcels.get(id)
    if (hit) {
      this.parcels.delete(id)
      this.parcels.set(id, hit)
      return Promise.resolve(hit)
    }
    let pending = this.parcelsPending.get(id)
    if (!pending) {
      pending = this.loadFootprints(id).finally(() => this.parcelsPending.delete(id))
      this.parcelsPending.set(id, pending)
    }
    return pending
  }
  private async loadFootprints(id: number) {
    const list: Footprint[] = []
    const c = this.cells.get(id)
    if (!c?.canBuild) return list
    const src = await urbanParcels(id)
    let i = 0
    while (i < src.length) {
      const rings = src[i++],
        y = src[i++] / 10,
        h = src[i++] / 10,
        profile = src[i++] >> 2
      if (bespoke(id, src, i) || fuelRoof(id, src, i)) {
        for (let j = 0; j < rings; j++) i += 1 + 2 * src[i]
        continue
      }
      const facade = parcelStyle(src, i, id, profile, src[i - 2])
      const holes: number[][] = []
      for (let r = 0; r < rings; r++) {
        const n = src[i++],
          v = []
        let x = 0,
          z = 0
        for (let k = 0; k < n; k++) {
          const a = src[i++] / 10 + c.x,
            b = src[i++] / 10 + c.z
          v.push(a, b)
          x += a
          z += b
        }
        if (r) {
          holes.push(v)
          continue
        }
        if (n < 3 || h < 0.5) continue
        x /= n
        z /= n
        let radius = 0
        for (let j = 0; j < v.length; j += 2) radius = Math.max(radius, Math.hypot(x - v[j], z - v[j + 1]))
        const hip = rings === 1 && hipRoof(profile, Math.round(h * 10), v, 10)
        list.push({
          x,
          z,
          y,
          h,
          radius,
          v,
          holes,
          profile,
          facade,
          eave: hip ? h - hip.drop / 10 : undefined,
        })
      }
    }
    if (this.parcels.size > 7) this.parcels.delete(this.parcels.keys().next().value!)
    this.parcels.set(id, list)
    return list
  }
  private coverIds = retryable(() => fetchJson<number[]>('data/trees.json').then((ids) => new Set(ids)))
  private cover = new Map<number, Uint8Array>()
  private coverPending = new Map<number, Promise<Uint8Array>>()
  private async canopy(x: number, z: number) {
    const points: [number, number, number][] = []
    // retryable: reset-on-reject with negative-cache cooldown.
    const valid = await this.coverIds()
    // Start every needed cell fetch before awaiting any: the cells
    // were fetched strictly sequentially, so a cold neighbourhood
    // paid one round trip per cell. Processing below stays in the
    // original cell order, so point order is unchanged.
    const jobs: { cell: CellRef; pixels: Promise<Uint8Array> }[] = []
    for (const cell of this.cells.values()) {
      if (Math.abs(cell.x + 1000 - x) > 1180 || Math.abs(cell.z + 1000 - z) > 1180 || !valid.has(cell.id))
        continue
      const hit = this.cover.get(cell.id)
      if (hit) {
        this.cover.delete(cell.id)
        this.cover.set(cell.id, hit)
        jobs.push({ cell, pixels: Promise.resolve(hit) })
      } else {
        let pending = this.coverPending.get(cell.id)
        if (!pending) {
          pending = read(file('trees', cell.id))
            .then((buf) => new Uint8Array(buf))
            .finally(() => this.coverPending.delete(cell.id))
          this.coverPending.set(cell.id, pending)
        }
        jobs.push({ cell, pixels: pending })
      }
    }
    const collect = (u: number, v: number, size: number) => {
      if ((u - x) ** 2 + (v - z) ** 2 < 166 ** 2) points.push([u, v, size])
    }
    for (const { cell, pixels: loading } of jobs) {
      const pixels = await loading
      if (!this.cover.has(cell.id)) {
        if (this.cover.size > 9) this.cover.delete(this.cover.keys().next().value!)
        this.cover.set(cell.id, pixels)
      }
      for (
        let j = Math.max(0, Math.floor((z - 175 - cell.z) / 10));
        j < Math.min(200, (z + 175 - cell.z) / 10);
        j++
      ) {
        for (
          let i = Math.max(0, Math.floor((x - 175 - cell.x) / 10));
          i < Math.min(200, (x + 175 - cell.x) / 10);
          i++
        ) {
          canopyCell(pixels, cell.id, j * 200 + i, cell.x, cell.z, collect)
        }
      }
    }
    return points
  }
  private parcels = new Map<number, Footprint[]>()

  private districts = retryable(districtIndex)
  private streetsurvey = retryable(() => streetsurvey())
  private shopIndex = retryable(() => this.loadShops())
  private async loadShops() {
    const grid = new Bucket<Shop>(32)
    const rows: Shop[] = JSON.parse(new TextDecoder().decode(await read('data/lojas.bin')))
    for (const row of rows) {
      const [x, z] = row
      grid.add(row, x - 23, z - 23, x + 23, z + 23)
    }
    return grid
  }
  async prepare(cells: CellRef[], x: number, z: number) {
    this.cells = new Map(cells.map((c) => [c.id, c]))
    const [canopy, cover, buildings, shops, spaces, survey, pracas, parking, frontages, furniture, district, civic] = await Promise.all([
      this.canopy(x, z),
      loadCover(x, z),
      Promise.all(cells.filter((c) => c.canBuild).map((c) => this.footprints(c.id))),
      // Singleton catalogues: retryable() reset-on-reject with a 10 s
      // negative-cache cooldown (no session-long disable, no storm).
      this.shopIndex(),
      this.spaces(),
      this.streetsurvey(),
      this.pracas().catch(() => undefined),
      this.parkingLots().catch(() => undefined),
      this.frontages().catch(() => undefined),
      this.outdoorFixtures().catch(() => undefined),
      this.districts().catch(() => undefined),
      this.services().catch(() => undefined),
    ])
    return {
      canopy,
      cover,
      district,
      civic: civic?.near(x, z) ?? [],
      lots: parking?.near(x, z) ?? [],
      furniture: furniture?.near(x, z) ?? [],
      frontages,
      pracas,
      survey,
      shops,
      spaces,
      obstacles: (() => {
        const out: Footprint[] = []
        landmarksNear(x, z, out)
        for (const list of buildings)
          for (const f of list) if ((f.x - x) ** 2 + (f.z - z) ** 2 < (f.radius + 353) ** 2) out.push(f)
        return out
      })(),
    }
  }
  build(
    x: number,
    z: number,
    segments: Strip[],
    items: Fixture[],
    g: Grade,
    geo: Pick<ReturnType<typeof import('./paving').pave>, 'crossings' | 'markStop'>,
    {
      canopy,
      cover,
      district,
      obstacles,
      shops,
      spaces,
      survey,
      pracas,
      lots,
      frontages,
      civic = [],
      furniture = [],
    }: Awaited<ReturnType<Streetscape['prepare']>>,
  ) {
    this.fields = new Bucket<Court>()
    this.tracks = new RightsOfWay()
    this.bind(segments, g, obstacles)
    const props = new Batch(),
      balconies = new Batch()
    const propParts: PropPart[] = []
    const record: RecordProp = (kind, x, y, z, emit) => {
      const vertex = props.p.length / 3
      const first = props.ix.length
      const fixed = this.fixed.length
      const bodies = this.bodies.length
      emit()
      if (props.ix.length === first || (fixed === this.fixed.length && bodies === this.bodies.length)) return
      propParts.push({
        kind, x, y, z, vertex, vertices: props.p.length / 3 - vertex, first,
        faces: new Uint32Array((props.ix.length - first) / 3),
        circles: [fixed, this.fixed.length], bodies: [bodies, this.bodies.length],
      })
    }
    const parked: Parked[] = []
    const signs: string[] = []
    const captions: (Caption | undefined)[] = []
    const signSlots = new Map<string, number>()
    const posts = new Map<Footprint, number>()
    let added = false
    for (const [u, v, name] of survey.nodes.near(x, z)) {
      if (!name.startsWith('posto') || (x - u) ** 2 + (z - v) ** 2 > 254 ** 2) continue
      let best: Footprint | undefined
      for (const f of obstacles) {
        if (f.radius > 8.6 || f.h < 4.9 || f.h > 11 || f.eave || (u - f.x) ** 2 + (v - f.z) ** 2 > 4.9 ** 2)
          continue
        if (!best || f.y + f.h > best.y + best.h) best = f
      }
      if (!best) {
        // Some Barra posts have OSM footprints and levels but no municipal
        // shell. Only fill an empty site. Do not stack either source.
        const record = survey.posts.find(
          ([id, , ring]) => id === name && (ring[0] - u) ** 2 + (ring[1] - v) ** 2 < 24 ** 2,
        )
        if (!record) continue
        const [, levels, ring] = record
        let a = 0,
          c = 0,
          radius = 0
        for (let i = 0; i < ring.length; i += 2) {
          a += (ring[i] * 2) / ring.length
          c += (ring[i + 1] * 2) / ring.length
        }
        let valid = true
        for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
          radius = Math.max(radius, Math.hypot(ring[i] - a, ring[i + 1] - c))
          const n = Math.ceil(Math.hypot(ring[i] - ring[j], ring[i + 1] - ring[j + 1]))
          for (let t = 0; t < n; t++) {
            const x = ring[j] + ((ring[i] - ring[j]) * t) / n,
              z = ring[j + 1] + ((ring[i + 1] - ring[j + 1]) * t) / n
            if (!this.free(x, z, 0.51)) valid = false
          }
        }
        const ground = this.terrain(a, c)
        if (!valid || ground < 0.35 || this.buildingAt(a, c, radius + 0.1)) continue
        const h = 3.32 * levels,
          top = ground + h
        const k = balconies.p.length / 3
        for (let i = 0; i < ring.length; i += 2) balconies.point(ring[i], top, ring[i + 1], 0xe5dfd0, 24)
        for (const t of earcut(ring)) balconies.ix.push(k + t)
        for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
          const p = (t: number, y: number): XYZ => [ring[t], y, ring[t + 1]]
          balconies.quad(p(i, ground - 1.7), p(j, ground - 1.7), p(j, top), p(i, top), 0xeedec4, 23)
        }
        best = { x: a, z: c, v: ring, holes: [], radius, y: ground, h, profile: 3 }
        obstacles.push(best)
        added = true
      }
      if (posts.has(best)) continue
      const label = 'POSTO ' + name.slice(5)
      posts.set(best, signs.push(label) - 1)
    }
    if (added) this.bind(segments, g, obstacles)
    const gates=portals.filter(g=>Math.hypot(g.x-x,g.z-z)<232)
    for(const gate of gates){
      const mid=streetPoint(gate,0,-3.87)
      // Grass sprays span their entire two-metre cell. Remove roots along
      // the retaining walls as well as in the actual stair opening.
      const col = Math.round((mid.x - cover.x) / 2)
      const row = Math.round((mid.z - cover.z) / 2)
      for (let j = Math.max(0, row - 4); j <= Math.min(127, row + 4); j++)
        for (let i = Math.max(0, col - 4); i <= Math.min(127, col + 4); i++) {
          const q = localPoint(gate, cover.x + i * 2, cover.z + j * 2)
          if (Math.abs(q.x) < 2.68 && q.z < 1.54 && q.z > -8.91) cover.pixels[i + 128 * j] = 0
        }
      this.registerBody(body(mid.x,mid.z,gate.yaw,1.28,3.5))
      for(const s of [-1,1]){
        const p=streetPoint(gate,1.15*s,0)
        this.register(p.x,p.z,.17)
      }
    }
    fixturesNear(x, z, (item) => this.registerBody(item))
    const sign = (s: Strip, u: number, h: number, v: number) => {
      if (!s.road.name) return
      const attach = (line: Strip, toward?: Strip) => {
        const name = line.road.name!
        const info = frontages && caption(frontages, line, u, v)
        const key = name + JSON.stringify(info)
        let slot = signSlots.get(key)
        if (slot === undefined) {
          if (signs.length >= 48) return
          slot = signs.push(name) - 1
          captions[slot] = info
          signSlots.set(key, slot)
        }
        // Project away from the intersecting carriageway.
        const dir = toward && closest(toward, u, v)
        const flip = dir && (u - dir.x) * line.dx + (v - dir.z) * line.dz < 0
        streetSign(props, u, h, v, Math.atan2(line.dz, line.dx) + (flip ? Math.PI : 0), slot)
      }
      let cross: Strip | undefined, gap = 4
      for (const line of this.index.near(u, v)) {
        const r = line.road
        if (r.kind || !r.name || r.name === s.road.name || r.tier < 1 || r.tier >= 5) continue
        if (Math.abs(s.dx * line.dx + s.dz * line.dz) > .42) continue
        const hit = closest(line, u, v)
        const edge = hit.dist - r.width * .5
        if (edge > gap || edge < 0 || Math.abs(hit.lateral) < r.width * .42) continue
        cross = line
        gap = edge
      }
      attach(s, cross)
      if (cross) attach(cross, s)
    }

    const trees: Tree[] = []
    this.lights = []
    if (Math.hypot(x - 26749, z + 3060) < 540) {
      for (const [u, v] of quayTrees) {
        const [a, c] = pier.point(u, v)
        if (Math.hypot(a - x, c - z) < 304)
          trees.push([a, deckY, c, v > 40 ? 0.75 : 0.84, true, v < 0 ? 103 : 101])
      }
      for (let i = 0; i < 14; i++) {
        const [a, c] = pier.point(12 + i * 25, 27.67 + (i > 3 ? 1.35 : 0))
        if (Math.hypot(a - x, c - z) < 247) this.lights.push([a, deckY + 6.39, c])
      }
    }
    const light = (props: Batch, x: number, y: number, z: number, heading: number) => {
      lamp(props, x, y, z, heading)
      this.lights.push([x + Math.cos(heading) * 3.22, y + 8.89, z + Math.sin(heading) * 3.22])
    }
    const ground = (a: number, b: number) => this.terrain(a, b)
    const height = (s: Strip, a: number, b: number) => roadHeight(g, s, a, b, closest(s, a, b).t)
    const crossing = (a: number, b: number, r: number) =>
      geo.crossings.some(([u, v]) => (u - a) ** 2 + (v - b) ** 2 < r * r)
    const inParking = (u: number, v: number) => {
      for (const lot of lots) {
        const rings = lot[4]
        if (!inRing(rings[0], u, v)) continue
        if (!rings.some((ring, i) => i > 0 && inRing(ring, u, v))) return true
      }
      return false
    }
    const streetTree = (a: number, b: number, h: number, size: number, palm: boolean, strip?: Strip, narrow = false) => {
      if (inParking(a, b)) return
      const key = Math.abs(Math.imul(Math.round(a * 10), 173827) ^ Math.imul(Math.round(b * 10), 518427))
      const species = !palm ? [14, 15, 16, 4, 7, 8, 0, 11, 10, 2, 6, 3][key % 12] : undefined
      trees.push([a, h, b, size, palm, species])
      this.register(a, b, (species === 14 ? 0.415 : 0.235) * size)
      if (Math.hypot(a - x, b - z) < 126) {
        const tone = palm ? 0x665540 : 0x57452d
        if (!strip || narrow || !treeBed(props, a, h, b, strip, size, key, (u, v) => this.locate(u, v, false).ground)) {
          const radius = strip ? .376 : .56 * size
          props.bar([a, h - 0.045, b], [a, h + 0.022, b], radius, tone, 5)
          props.bar([a, h - 0.048, b], [a, h + 0.01, b], radius + .056, 0xb3aaa0, 15)
        }
        const seed = Math.imul(Math.round(a * 10), 7837) ^ Math.imul(Math.round(b * 10), 743)
        if (!palm && (a - x) ** 2 + (b - z) ** 2 < 84 ** 2) {
          const flower = species === 15 ? 0xd95527 : species === 16 ? 0xd890be : species === 4 ? 0xe9b731 : undefined
          groundCover(props, a, b, seed,
            (u, v) => this.locate(u, v, false).ground, (u, v, r) => this.free(u, v, r), true, flower)
        }
        if (!palm && (seed & 3) !== 0 && (a - x) ** 2 + (b - z) ** 2 < 74 ** 2) {
          for (let j = 0; j < 3; j++) {
            const phase = (seed % 79) + j * 2.094
            rosette(
              props,
              a + Math.cos(phase) * 0.339 * size,
              h + 0.016,
              b + Math.sin(phase) * 0.339 * size,
              0.266 * size,
              seed + j,
              j % 2,
            )
          }
        }
      }
    }
    const clear = this.free.bind(this),
      fix = this.register.bind(this)
    this.tracks = railway(props, this, survey, x, z, clear, fix)
    if (Math.hypot(x - 26586, z + 2815) < 385) {
      for (const [a, c] of squareSeats) {
        const angle = a > 26600 ? -1.195 : 0.368
        if (Math.hypot(a - x, c - z) > 185 || !this.free(a, c, 1.06)) continue
        const y = ground(a, c)
        record('bench', a, y, c, () => {
          bench(props, a, y, c, angle)
          this.registerBody(body(a, c, angle, 1.04, 0.33))
        })
      }
    }
    transmission(props, this, survey, x, z, clear, fix)
    let matches = 0
    const courts: Court[] = [],
      amenities: Facility[] = gates.map(g => [g.x, g.z, 'metro', network.stations[g.station].name])
    const nearby = spaces.fields.near(x, z).map((row) => ({ row, d: Math.hypot(row[0] - x, row[1] - z) }))
    for (const { row, d } of nearby.sort((a, b) => a.d - b.d)) {
      if (d > 260 || courts.length >= maxCourts) break
      const [u, v, a, l, w] = row
      const c = Math.cos(a),
        s = Math.sin(a)
      let usable = true,
        lo = Infinity,
        hi = -Infinity
      for (const i of [-0.47, 0, 0.47])
        for (const j of [-0.47, 0, 0.47]) {
          const px = u + c * i * l - s * j * w,
            pz = v + s * i * l + c * j * w
          const h = ground(px, pz)
          lo = Math.min(lo, h)
          hi = Math.max(hi, h)
          if (h < 0.15 || !this.free(px, pz, 0.13)) usable = false
        }
      if (!usable || hi - lo > Math.max(1.42, l * 0.054)) continue
      const r = Math.hypot(l, w) * 0.5 + 6
      this.fields.add(row, u - r, v - r, u + r, v + r)
      courts.push(row)
      if (d < 86 && matches < 2 && rally(props, row, ground)) matches++
      equipment(props, row, ground, (x, z, r) => this.register(x, z, r), d < 119 + l * 0.5)
    }
    const entrances = services(props, this, civic, x, z, signs,
      q => this.registerBody(q), (a, b, r) => this.free(a, b, r), this.lights)
    const sites = spaces.nodes.near(x, z)
    // Keep the imperial palms in their surveyed rows at Jardim Botânico.
    for (const [px, pz, kind] of sites) {
      if (kind !== 'imperial' || (x - px) ** 2 + (z - pz) ** 2 > 220 ** 2 || !this.free(px, pz, 0.46))
        continue
      const size = 0.93 + 0.15 * rng(Math.floor(px * 1537))()
      trees.push([px, ground(px, pz), pz, size, true, 107])
      this.register(px, pz, 0.39 * size)
    }
    // Map fixtures have priority. Snap signal poles and bus shelters to the
    // correct side of the lane instead of placing them at the centerline.
    for (const [u, v, kind] of items) {
      if (kind === 1 || (x - u) ** 2 + (z - v) ** 2 > 218 ** 2) continue
      if (kind === 4) {
        if (this.free(u, v, 1.85)) streetTree(u, v, this.locate(u, v, false).ground, 0.81, false)
        continue
      }
      let best = 14,
        s: Strip | undefined,
        d = 0,
        side = 1
      for (const line of this.index.near(u, v)) {
        if (line.road.tier < 1 || line.road.kind) continue
        const t = closest(line, u, v)
        if (t.dist - line.road.tier * 0.3 < best) {
          s = line
          d = t.t * line.length
          best = t.dist - s.road.tier * 0.3
          side = t.lateral > 0 ? 1 : -1
        }
      }
      if (!s) continue
      const w = s.road.width / 2,
        angle = along(s)
      for (const shift of kind === 2 ? [0, -3.4, -6.6, -9.7, 5.4] : [0, 4, -4]) {
        const [px, pz] = at(s, d + shift, side * (w + (kind === 2 ? 0.57 : 1.31)))
        if (!this.free(px, pz, kind === 2 ? 0.44 : 1.68, s)) continue
        const h = height(s, px, pz) + 0.135
        if (kind === 2) {
          const axis = Number(Math.abs(s.dx) > Math.abs(s.dz))
          record('signalPost', px, h, pz, () => {
            lamp(props, px, h, pz, angle + (side > 0 ? Math.PI : 0), true, axis, -side)
            sign(s, px, h, pz)
            this.register(px, pz, 0.17)
          })
          if (!s.signals) s.signals = []
          s.signals.push({ d: d + s.offset, axis })
        } else {
          record('busShelter', px, h, pz, () => {
            shelter(props, px, h, pz, angle, side)
            this.registerBody(body(px, pz, angle, 0.55, 1.76))
          })
        }
        break
      }
    }
    // Test the whole footprint against lanes, other furniture and building edges.
    // Small offsets let curbside points clear the estimated road width.
    for (const feature of sites) {
      const [u, v, kind, label] = feature
      const dist = Math.hypot(u - x, v - z)
      if (kind === 'imperial' || dist > 207) continue
      const [half, depth] = footprint[kind]
      let angle = 0,
        nearest = Infinity
      for (const s of this.index.near(u, v)) {
        if (s.road.kind) continue
        const p = closest(s, u, v),
          off = p.dist - s.road.width * 0.5
        if (off >= nearest) continue
        nearest = off
        angle = Math.atan2(s.dz, s.dx) + (p.lateral > 0 ? Math.PI : 0)
      }
      const c = Math.cos(angle),
        sn = Math.sin(angle)
      const pad = Math.min(depth, half)
      const steps = Math.ceil((half - pad) / pad)
      const options = [[0, 0]]
      if (nearest <= 2.5) options.push([0.64, 0], [1.28, 0], [1.85, 0])
      for (const [shift, along] of options) {
        const px = u + sn * shift + c * along,
          pz = v - c * shift + sn * along
        const h = this.locate(px, pz, false).ground
        if (h < 0.22 || crossing(px, pz, half + 1.35)) continue
        const circles: XYZ[] = []
        for (let i = -steps; i <= steps; i++) {
          const du = ((half - pad) * i) / Math.max(steps, 1)
          const a = px + c * du,
            b = pz + sn * du
          if (!this.free(a, b, pad + 0.08) || Math.abs(this.locate(a, b, false).ground - h) > 0.17) break
          circles.push([a, b, pad])
        }
        if (circles.length !== 2 * steps + 1) continue
        const emit = () => {
          furnishPoint(props, feature, px, h, pz, angle, dist < 70, signs)
          for (const [a, b, r] of circles) this.register(a, b, r)
        }
        const breakable = facilityProps[kind]
        if (breakable) record(breakable, px, h, pz, emit)
        else emit()
        amenities.push([px, pz, kind, label])
        break
      }
    }
    const plates: [number, number, number][] = []
    // Snap along the owning way. Following chainage across its bends keeps a
    // sign in advance of the hazard without projecting the tangent off a curve.
    const ways = new Map<number, Strip[]>()
    for (const s of segments) {
      if (s.road.kind || s.road.tier < 0) continue
      const list = ways.get(s.road.id)
      if (list) list.push(s)
      else ways.set(s.road.id, [s])
    }
    const post = (list: Strip[], station: number, side: number, kind: number, lead: number) => {
      for (const delta of lead < 0 ? [lead, lead - 2] : [lead, lead + 2.35, lead * 0.52, 1, 0]) {
        const wanted = station - side * delta
        const s = list.find((q) => wanted >= q.offset - 0.01 && wanted <= q.offset + q.length + 0.01)
        if (!s) continue
        const d = bound(wanted - s.offset, 0, s.length)
        const [a, b] = lanePoint(s, d, side * (s.road.width * 0.5 + 0.58))
        if (
          Math.hypot(a - x, b - z) > 266 ||
          plates.some(
            ([u, v, k]) =>
              Math.hypot(u - a, v - b) <
              (kind === k
                ? kind === 4
                  ? 66
                  : [8, 9, 10, 11, 12, 13, 18].includes(kind)
                    ? 80
                    : kind === 0
                      ? 11
                      : 18
                : 4),
          )
        )
          continue
        if (!this.free(a, b, 0.41, s) || !this.open(a, b, 0.67)) continue
        const surface = this.locate(a, b, false)
        if (surface.off < 0.24 || surface.ground < 0.15) continue
        const y = surface.ground
        record('signPost', a, y, b, () => {
          trafficPlate(
          props,
          a,
          y,
          b,
          along(s) + (side < 0 && (!s.road.one || kind === 14) ? Math.PI : 0),
          kind,
        )
          this.register(a, b, 0.076)
        })
        plates.push([a, b, kind])
        if (kind === 0 && s.road.tier >= 1) {
          // If a zebra already has a line, place the text behind that same line.
          let line = wanted
          for (const q of list)
            for (const t of q.crossings ?? []) {
              const zebra = q.offset + t
              const d = (zebra - wanted) * side
              if (d > -4.7 && d < 3.6) line = wanted + side * (d - 2.86)
            }
          geo.markStop(list, line, side)
          return line
        }
        return wanted
      }
    }
    for (const list of ways.values()) {
      const r = list[0].road
      for (const [u, v, k, dir] of r.controls ?? []) {
        let best = 2.5,
          pos = -1
        for (const s of list) {
          const p = closest(s, u, v)
          if (p.dist < best) {
            best = p.dist
            pos = s.offset + p.t * s.length
          }
        }
        if (pos < 0) continue
        const lead = k === 2 ? 14 : k === 7 ? 28 : k === 3 ? 11 : 3
        const station = post(list, pos, dir, k, lead)
        if (k === 0 && station !== undefined) {
          ;(list[0].rules ??= []).push({ station, dir, kind: k, id: nodeKey(u, v) })
        }
        if (!r.one && (k === 2 || k === 3)) post(list, pos, -dir, k, lead)
      }
      if (r.noPark) {
        for (const s of list) {
          const pos = Math.ceil((s.offset - 12) / 103) * 103 + 12
          if (pos >= s.offset + s.length) continue
          if (r.noPark & 1) post(list, pos, 1, 4, 0)
          if (r.noPark & 2) post(list, pos, -1, 4, 0)
        }
      }
    }
    junctionSigns(segments, ways, this.index, items, survey, x, z, post)
    // Curve and grade warnings are illustrative. Derive the direction
    // from the tangent change, with Z increasing toward the south.
    for (const list of ways.values()) {
      const r = list[0].road
      if (r.tier < 1 || r.tier > 4) continue
      for (let i = 0; i < list.length; i++) {
        const s = list[i]
        if (s.length > 11) {
          const a = height(s, s.a, s.b),
            b = height(s, ...at(s, s.length, 0))
          if (Math.abs(a - b) > 0.118 * s.length) {
            post(list, s.offset, 1, b > a ? 8 : 9, 14)
            if (!r.one) post(list, s.offset + s.length, -1, b > a ? 9 : 8, 14)
          }
        }
        const prev = list[i - 1]
        if (!prev || Math.abs(prev.offset + prev.length - s.offset) > 0.02) continue
        const dot = prev.dx * s.dx + prev.dz * s.dz
        if (dot < 0.25 || dot > 0.756) continue
        const right = prev.dx * s.dz - prev.dz * s.dx > 0
        post(list, s.offset, 1, right ? 10 : 11, 18)
        if (!r.one) post(list, s.offset, -1, right ? 11 : 10, 18)
      }
    }
    for (const [u, v, k] of items) {
      if ((k !== 1 && k !== 2) || (u - x) ** 2 + (v - z) ** 2 > 269 ** 2) continue
      let dist = 6,
        axis: Strip | undefined,
        pos = 0
      for (const s of this.index.near(u, v)) {
        if (s.road.tier < 1 || s.road.kind || s.road.tier > 4) continue
        const p = closest(s, u, v)
        if (p.dist < dist) {
          axis = s
          dist = p.dist
          pos = s.offset + s.length * p.t
        }
      }
      if (!axis) continue
      const list = ways.get(axis.road.id)!
      post(list, pos, 1, k === 1 ? 5 : 6, k === 1 ? 12 : 22)
      if (!axis.road.one) post(list, pos, -1, k === 1 ? 5 : 6, k === 1 ? 12 : 22)
    }
    for (const [a, b, k] of survey.nodes.near(x, z)) {
      if ((a - x) ** 2 + (b - z) ** 2 > 219 ** 2 || !['lamp', 'bollard', 'post', 'cabinet'].includes(k))
        continue
      const surface = this.locate(a, b, false)
      if (surface.ground < 0.18 || surface.nearest?.road.kind || surface.off < 0.23 || !this.free(a, b, 0.24))
        continue
      const y = surface.ground
      if (k === 'lamp') {
        if (!this.open(a, b, 1.45)) continue
        const road = this.locate(a, b, true).nearest
        if (!road) continue
        const p = closest(road, a, b)
        record('lampPost', a, y, b, () => {
          light(props, a, y, b, along(road) + (p.lateral > 0 ? Math.PI : 0))
          this.register(a, b, 0.16)
        })
      } else if (k === 'cabinet') {
        props.box(a, y + 0.59, b, 0.73, 1.18, 0.434, 0xa1a49e)
        props.box(a, y + 1.204, b, 0.77, 0.07, 0.47, 0x686e68, 0, 3)
        for (const side of [-1, 1]) {
          props.box(a + side * .29, y + .611, b + .221, .03, .123, .031, 0x383f3d, 0, 3)
          for (const h of [.22, .284, .348, .995, 1.059])
            props.box(a + side * .164, y + h, b + .223, .217, .021, .018, 0x545956, 0, 3)
        }
        props.box(a, y + .59, b + .22, .014, 1.16, .012, 0x595f5f, 0, 3)
        this.register(a, b, 0.423)
      } else if (k === 'bollard') {
        record('bollard', a, y, b, () => {
          bollard(props, a, y, b)
          this.register(a, b, 0.16)
        })
      } else record('mailbox', a, y, b, () => {
        props.box(a, y + 0.43, b, 0.12, 0.96, 0.12, 0x444d50)
        props.box(a, y + 1.13, b, 0.58, 0.64, 0.43, 0xe8b326)
        props.box(a, y + 1.23, b, 0.43, 0.061, 0.46, 0x1c3953)
        this.register(a, b, 0.32)
      })
    }
    const steps = stairways(props, this, survey, x, z, (u, v, r) => this.free(u, v, r, undefined, true), fix)
    this.setSteps(steps)
    localFixtures(props, furniture, x, z, this.index,
      (u, v, r) => !inParking(u, v) && !crossing(u, v, r + 3) && this.free(u, v, r),
      (u, v) => this.locate(u, v, false).ground,
      hit => this.registerBody(hit), record)
    utilities(props, this, ways, survey, x, z, clear, fix, record)
    // Reserve the seaward rescue equipment before filling the sand.
    const stations = survey.nodes.near(x, z).filter((p) => p[2].startsWith('posto'))
    const features = district?.places.near(x, z) ?? []
    siteLife(
      props,
      [
        ...stations.map(([u, v]): [number, number, 'guard', string, number] => [u, v, 'guard', '', 0]),
        ...features.filter(
          ([u, v, k]) => k === 'guard' && !stations.some((p) => Math.hypot(u - p[0], v - p[1]) < 26),
        ),
      ],
      x,
      z,
      ground,
      (u, v, r) => !inParking(u, v) && clear(u, v, r),
      (hit) => this.registerBody(hit),
      [],
    )

    for (const s of segments) {
      const r = s.road,
        w = r.width / 2,
        heading = along(s),
        sidewalk = walkWidth(s)
      const furnish = (step: number, offset: number, callback: (d: number, i: number) => void) => {
        const first = Math.ceil((s.offset - offset) / step)
        for (let i = first; i * step + offset < s.offset + s.length; i++) {
          const d = i * step + offset - s.offset
          if ((s.a + s.dx * d - x) ** 2 + (s.b + s.dz * d - z) ** 2 < 294 ** 2) callback(d, i)
        }
      }
      if (r.kind < 0) {
        lineTunnel(props, g, s)
        continue
      }
      if (!r.kind && r.tier >= 5 && !sidewalk && s.length > 2) {
        // Corrugated steel crash barriers along exposed expressway shoulders.
        // Sample the drop outside the roadbed and skip flat verges, junctions,
        // paths, buildings and elevated decks crossing a second carriageway.
        const count = Math.ceil(s.length / 4.2)
        for (const side of [-1, 1]) {
          for (let j = 0; j < count; j++) {
            const d = (j + .5) * s.length / count
            const [u, v] = lanePoint(s, d, side * (w + .48))
            if ((u - x) ** 2 + (v - z) ** 2 > 188 ** 2) continue
            const [a, c] = lanePoint(s, d, side * (w + 5.2))
            const y = ground(u, v)
            if (y < .8 || y - ground(a, c) < 1.45 || crossing(u, v, w + 4)) continue
            const [p, q] = lanePoint(s, j * s.length / count, side * (w + .48))
            const [m, n] = lanePoint(s, (j + 1) * s.length / count, side * (w + .48))
            const h = ground(p, q), k = ground(m, n)
            const span = Math.hypot(m - p, n - q)
            if (span < 1.8 || span > 5.2 || Math.abs(h - k) > span * .19 || Math.abs((h + k) / 2 - y) > .13) continue
            const dx = (m - p) / span, dz = (n - q) / span
            let safe = true
            for (let t = .28; t < span; t += .52)
              if (!clear(p + t * dx, q + t * dz, .29)) { safe = false; break }
            if (!safe) continue
            record('fence', u, y, v, () => {
              for (const height of [.497, .644])
                props.bar([p, h + height, q], [m, k + height, n], .101, 0x989e9c, 3, false)
              props.box(u, y + .30, v, .112, .91, .142, 0x767e7d, -heading, 3)
              if (Math.floor((s.offset + d) / 4) % 3 === 0)
                props.box(u, y + .746, v, .112, .098, .144, 0xf4aa39, -heading, 4)
              this.registerBody(body(u, v, heading, .11, span * .5 - .06))
            })
          }
        }
      }
      if (r.kind === 1 && r.tier > 0 && r.width > 3.6) {
        // Railings are anchored to the deck. Keep them out of the 2D
        // obstacle grid, or they would block streets passing underneath.
        const count = Math.ceil(s.length / 4)
        for (const side of [-1, 1]) {
          const rail = (t: number, level: number): XYZ => {
            const [u, v] = lanePoint(s, s.length * t, side * (w - 0.11))
            return [u, roadHeight(g, s, u, v, t) + level, v]
          }
          for (let j = 0; j < count; j++) {
            const t = j / count,
              to = (j + 1) / count
            const [u, , v] = rail((t + to) * 0.5, 0)
            if (
              this.index
                .near(u, v)
                .some(
                  (q) =>
                    q.road.kind === 1 &&
                    q.road.id !== r.id &&
                    Math.abs(roadHeight(g, q, u, v, closest(q, u, v).t) - rail((t + to) / 2, 0)[1]) < 1.8 &&
                    closest(q, u, v).dist < q.road.width * 0.5 + 0.1,
                )
            )
              continue
            props.bar(rail(t, 0.68), rail(to, 0.68), 0.107, 0xadb2b1, 3, false)
            props.bar(rail(t, 0.33), rail(to, 0.33), 0.082, 0x858981, 3, false)
            props.bar(rail(t, -0.08), rail(t, 0.756), 0.13, 0x989894, 3, false)
            if (Math.floor((s.offset + s.length * t) / 4) % 3 === 0) {
              props.box(...rail(t, 0.75), 0.16, 0.092, 0.15, 0xf8ac48, -heading, 4)
            }
          }
        }
      }
      if (r.one && r.tier >= 3 && !r.kind && x < 15200 && z > 2900)
        furnish(2.48, 1, (d, i) => {
          if ((s.a + d * s.dx - x) ** 2 + (s.b + d * s.dz - z) ** 2 < 109 ** 2)
            median(props, s, d, this.index, (a, b, r) => !inParking(a, b) && clear(a, b, r), ground, i + s.road.id)
        })
      if (sidewalk) {
        if (district && !r.kind && r.tier >= 2)
          furnish(84, 16, (d) => {
            const side = walkWidth(s, 1) ? 1 : -1
            const [u, v] = at(s, d, side * (w + 0.62))
            if (
              !inParking(u, v) &&
              !crossing(u, v, w + 2) &&
              this.free(u, v, 0.52, s) &&
              this.open(u, v, 1.39) &&
              corridor(props, district, s, d, height(s, u, v) + 0.135, side, w + 0.62)
            )
              fix(u, v, 0.11)
          })
        const beach = waterfront(s)
        if (r.speedLimit)
          furnish(235, 27, (d, i) => {
            const side = r.one || i % 2 === 0 ? 1 : -1
            if (!walkWidth(s, side)) return
            const [px, pz] = at(s, d, side * (w + 0.58))
            if (!this.free(px, pz, 0.51, s) || !this.open(px, pz, 1.62) || crossing(px, pz, w + 4)) return
            if (plates.some(([u, v, k]) => k === r.speedLimit && (u - px) ** 2 + (v - pz) ** 2 < 112 ** 2))
              return
            const y = height(s, px, pz) + 0.135
            record('signPost', px, y, pz, () => {
              speedPlate(
              props,
              px,
              height(s, px, pz) + 0.135,
              pz,
              heading + (side > 0 ? 0 : Math.PI),
              r.speedLimit!,
            )
              this.register(px, pz, 0.109)
            })
            plates.push([px, pz, r.speedLimit!])
          })
        furnish(beach ? 29 : 39, 6, (d, i) => {
          const side = r.one ? 1 : i % 2 ? 1 : -1
          if (!walkWidth(s, side)) return
          const [px, pz] = at(s, d, side * (w + 0.55))
          if (
            !this.lights.some(([a, , b]) => (px - a) ** 2 + (pz - b) ** 2 < 144) &&
            this.free(px, pz, 0.47, s) &&
            this.open(px, pz, 2.1) &&
            !crossing(px, pz, w + 1.1)
          ) {
            const y = height(s, px, pz) + 0.135
            record('lampPost', px, y, pz, () => {
              light(props, px, y, pz, heading + (side > 0 ? Math.PI : 0))
              if (i % 3 === 0 || crossing(px, pz, w + 11)) sign(s, px, y, pz)
              this.register(px, pz, 0.14)
            })
          }
        })
        // Stagger the two kerbs along road chainage. Give constrained
        // sidewalks smaller trees and leave the narrowest footways clear.
        for (const side of [1, -1]) {
          const width = walkWidth(s, side)
          if (width < 1.6) continue
          const palm = beach && side === 1
          const spacing = palm ? 7.4 : width >= 2.1 ? 8.2 : 9.6
          furnish(spacing, side === 1 ? 3.25 : 3.25 + spacing * .5, (d, i) => {
            const [px, pz] = at(s, d, side * (w + (width < 2.1 ? .63 : .912)))
            if (!this.free(px, pz, .68, s) || !this.open(px, pz, 2.3) ||
                this.buildingAt(px, pz, 1.34) || crossing(px, pz, w + 1.26)) return
            const vigor = Math.abs(Math.sin(i * 23.21 + side * 1.7))
            const size = width < 2.1 ? .69 + .19 * vigor : .78 + .38 * vigor
            streetTree(px, pz, height(s, px, pz) + .135, size, palm, s, width < 2.1)
          })
        }
        if (beach || r.tier < 4)
          furnish(beach ? 8.2 : 23, 4, (d, i) => {
            const side = beach ? -1 : i % 2 === 0 ? 1 : -1
            if ((r.noPark ?? 0) & (side > 0 ? 1 : 2) || !walkWidth(s, side) || r.tier === 0) return
            const dist = w + (beach ? 1.32 : walkWidth(s, side) + 1.17)
            const [px, pz] = at(s, d, side * dist)
            if ((x - px) ** 2 + (z - pz) ** 2 > 168 ** 2 || crossing(px, pz, w + 5)) return
            const direction = side === -1 && !r.one ? -1 : 1
            const canPark = [-1.45, 0, 1.45].every((t) => this.free(px + s.dx * t, pz + s.dz * t, 1.025, s))
            if (!canPark || inParking(px, pz)) return
            const y = beach ? height(s, px, pz) : ground(px, pz)
            if (y < 0.51) return
            const level = (k: number) =>
              beach ? height(s, px + k * s.dx, pz + k * s.dz) : ground(px + k * s.dx, pz + k * s.dz)
            const tilt = Math.atan2(level(1.42) - level(-1.42), 2.84)
            if (Math.abs(tilt) > 0.16) return
            parked.push([
              px,
              y + 0.025,
              pz,
              heading + (direction < 0 ? Math.PI : 0),
              direction * tilt,
              Math.abs(Math.imul(r.id, 8039) ^ Math.imul(i + 731, 87277)),
            ])
            const placed = parked[parked.length - 1]
            this.registerBody(carBody(px, pz, placed[3], placed[5], true))
          })
        furnish(beach ? 31 : 49, 17, (d, i) => {
          const side = r.one ? 1 : i % 2 ? -1 : 1
          if (!walkWidth(s, side)) return
          const [px, pz] = at(s, d, side * (w + 0.63))
          if (
            (px - x) ** 2 + (pz - z) ** 2 > 100 ** 2 ||
            !this.free(px, pz, 0.59, s) ||
            !this.open(px, pz, 1.32) ||
            crossing(px, pz, w + 2)
          )
            return
          const h = height(s, px, pz) + 0.135
          const kind = i % 3 === 0 ? 'planter' : i % 3 === 1 ? 'trashBin' : 'bollard'
          record(kind, px, h, pz, () => {
            if (kind === 'planter') planter(props, px, h, pz, heading)
            else if (kind === 'trashBin') bin(props, px, h, pz)
            else bollard(props, px, h, pz)
            if (kind === 'planter') this.registerBody(body(px, pz, heading, 0.37, 0.655))
            else this.register(px, pz, 0.21)
          })
        })
      }
      if (promenade(s)) {
        furnish(9.7, 5.7, (d, i) => {
          const [px, pz] = at(s, d, 2.85)
          if (!this.free(px, pz, 0.82, s) || !this.open(px, pz, 2.3)) return
          const h = height(s, px, pz)
          if (i % 7 === 2) {
            record('lampPost', px, h, pz, () => {
              light(props, px, h, pz, heading + Math.PI)
              this.register(px, pz, 0.17)
            })
          } else streetTree(px, pz, h, 0.84 + 0.36 * Math.abs(Math.sin(i * 17.69)), true)
        })
        furnish(42, 10, (d) => {
          const [px, pz] = at(s, d, -2.54)
          if (!this.free(px, pz, 1.32, s)) return
          const h = height(s, px, pz)
          record('bench', px, h, pz, () => {
            bench(props, px, h, pz, heading - Math.PI / 2)
            this.registerBody(body(px, pz, heading, 0.315, 1.04))
          })
          const a = px + s.dx * 1.7,
            b = pz + s.dz * 1.7
          if (this.free(a, b, 0.43, s)) {
            const y = height(s, a, b)
            record('trashBin', a, y, b, () => {
              bin(props, a, y, b)
              this.register(a, b, 0.26)
            })
          }
        })
        furnish(61, 17, (d, i) => {
          const [u, v] = at(s, d, -3.75)
          const h = ground(u, v)
          if (h > 0.8 && this.free(u, v, 1.26, s) && (x - u) ** 2 + (z - v) ** 2 < 185 ** 2) {
            carrinho(props, u, h, v, heading + Math.PI / 2, i % 2 === 0)
            this.registerBody(body(u, v, heading, 0.43, 0.79))
          }
        })
        furnish(9.3, 3, (d, i) => {
          const [px, pz] = at(s, d, -3.04)
          if (this.free(px, pz, 2.18, s))
            streetTree(px, pz, height(s, px, pz), 0.74 + 0.39 * Math.abs(Math.sin(i * 15)), true)
        })
        furnish(119, 30, (d, i) => {
          const [px, pz] = at(s, d, -7.3)
          if (!this.free(px, pz, 3.1, s)) return
          const y = ground(px, pz)
          record('kiosk', px, y, pz, () => {
            kiosk(props, px, y, pz, heading + Math.PI / 2, i % 2 ? 0x168188 : 0x426d38)
            this.registerBody(body(px, pz, heading + Math.PI / 2, 2.28, 1.87))
          })
        })
        furnish(5.2, 1, (d, i) => {
          const gen = rng(i * 903 + 44)
          for (let j = 0; j < 5; j++) {
            const [px, pz] = at(s, d + gen() * 2.28, -12 - j * 4.32 - gen() * 1.37)
            const h = ground(px, pz)
            if (h > 1.4 && (px - x) ** 2 + (pz - z) ** 2 < 137 ** 2 && this.free(px, pz, 1.38)) {
              const key = Math.abs(Math.imul(Math.round(px * 10), 337) ^ Math.imul(Math.round(pz * 10), 7189))
              const facing = heading - Math.PI / 2 + (gen() - 0.5) * 0.86
              beachSet(
                props,
                px,
                h,
                pz,
                facing,
                [0x167cb2, 0xd93b32, 0xf7ad16, 0x388753, 0xf27523, 0x18a8bb][key % 6],
                (px - x) ** 2 + (pz - z) ** 2 < 45 ** 2,
                key,
              )
              this.registerBody(body(px, pz, facing, 0.88, 0.43))
            }
          }
        })
      }
    }
    const names: Shop[] = []
    const solid = (a: ReturnType<typeof body>) => this.registerBody(a)
    const clearPlaza = (u: number, v: number, r: number) => !inParking(u, v) && clear(u, v, r)
    const dry = pracas && furnishPracas(props, pracas, x, z, clearPlaza, ground, this.index, solid, names, record)
    const clearLand = dry ? (u: number, v: number, r: number) => dry(u, v) && clear(u, v, r) : clear
    if (district) siteLife(
      props, features.filter(row => row[2] !== 'guard'), x, z, ground,
      (u, v, r) => !inParking(u, v) && !crossing(u, v, r + 1) && clearLand(u, v, r), solid, names,
    )
    if (frontages) worksFences(props, frontages.works.near(x, z), x, z, record, (u, v) => {
      if (!clearLand(u, v, 0.2) || inParking(u, v)) return false
      for (const road of this.index.near(u, v)) {
        const hit = closest(road, u, v)
        if (hit.dist < road.road.width / 2 + walkWidth(road, hit.lateral) + 0.5) return false
      }
      return true
    }, ground, solid)
    // Test the nearest rows first, using the same collision map as driving.
    // Break the paint run at every rejected space, even when it would be empty.
    const bays: Bay[] = []
    const rows = []
    for (const lot of lots) {
      const [, ox, oz, a] = lot
      const c = Math.cos(a), s = Math.sin(a)
      for (const row of lot[5]) {
        const [u, v, , n] = row
        const du = (x - ox) * c + (z - oz) * s - u
        const dv = (z - oz) * c - (x - ox) * s - v
        const distance = dv ** 2 + Math.max(0, -du, du - n * 2.6) ** 2
        if (distance < 185 ** 2) rows.push({ lot, row, distance })
      }
    }
    rows.sort((a, b) => a.distance - b.distance)
    const cars: Parked[] = []
    const vacant = (px: number, pz: number) => {
      if (!clearLand(px, pz, 1.17)) return false
      for (const road of this.index.near(px, pz)) {
        if (road.road.kind < 0) continue
        const { dist, lateral } = closest(road, px, pz)
        if (dist < 1.17 + road.road.width / 2 + walkWidth(road, lateral)) return false
      }
      return true
    }
    for (const { lot, row } of rows) {
      const [id, ox, oz, angle, , , gravel] = lot
      const [u, v, side, n] = row
      const c = Math.cos(angle), s = Math.sin(angle)
      let run = 0
      for (let i = 0; i <= n; i++) {
        const t = u + (i + 0.5) * 2.6
        const px = ox + c * t - s * v, pz = oz + s * t + c * v
        const range = (px - x) ** 2 + (pz - z) ** 2
        const y = ground(px, pz)
        const front = ground(px + s * 1.5, pz - c * 1.5)
        const back = ground(px - s * 1.5, pz + c * 1.5)
        if (i < n && range < 185 ** 2 && y > 0.32 && Math.abs(front - back) < 0.31 &&
            Math.abs(front + back - 2 * y) < 0.12 &&
            Math.abs(ground(px + c, pz + s) - ground(px - c, pz - s)) < 0.105 &&
            vacant(px, pz) && vacant(px + s * 1.46, pz - c * 1.46) && vacant(px - s * 1.46, pz + c * 1.46)) {
          run++
          const seed = Math.abs(id ^ Math.imul(Math.round(t * 100), 19349663) ^ Math.imul(Math.round(v * 100), 73856093))
          const random = rng(seed)
          if (range < 156 ** 2 && random() < 0.48 + (id % 13) * 0.021) {
            const dir = random() < 0.73 ? -side : side
            const offset = (random() - 0.5) * 0.22
            cars.push([px + c * offset, y + 0.025, pz + s * offset, angle + (dir < 0 ? Math.PI : 0),
              dir * Math.atan2(front - back, 3), seed])
          }
        } else if (run) {
          const half = 1.3 * run
          if (!gravel && bays.length < maxBays)
            bays.push([px - c * (half + 1.3), pz - s * (half + 1.3), angle, half, side])
          run = 0
        }
      }
    }
    const distanceToCar = ([u, , v]: Parked) => (u - x) ** 2 + (v - z) ** 2
    cars.sort((a, b) => distanceToCar(a) - distanceToCar(b))
    for (const car of cars.slice(0, 64)) {
      const hitbox = carBody(car[0], car[2], car[3], car[5], true)
      if (this.vehicleBlocked(hitbox)) continue
      parked.push(car)
      solid(hitbox)
    }
    // Reserve the inside of sidewalks as an uninterrupted walking strip.
    // Test both ends, the centre, and the pedestrian lane behind the object.
    for (const s of segments) {
      if (walkWidth(s) < 1.68 || s.road.kind || s.road.tier < 1) continue
      for (const side of [1, -1]) {
        if (walkWidth(s, side) < 1.68 || (side < 0 && waterfront(s))) continue
        const narrow = walkWidth(s, side) < 2.08
        const edge = narrow ? 0.31 : 0.52
        const step = 11.7 + (Math.abs(s.road.id) % 42) * 0.1,
          start = side > 0 ? 10.2 : 4.4
        for (let j = Math.ceil((s.offset - start) / step); j * step + start < s.offset + s.length; j++) {
          const d = j * step + start - s.offset
          const w = s.road.width * 0.5
          const [u, v] = at(s, d, (w + edge) * side)
          if (
            Math.hypot(u - x, v - z) > 125 ||
            crossing(u, v, w + 4.4) ||
            !this.open(u, v, 2.2) ||
            (dry && !dry(u, v))
          )
            continue
          const y = height(s, u, v)
          const ok = [-0.61, 0, 0.61].every((t) => {
            const [a, b] = at(s, d + t, (w + edge) * side)
            const [c, e] = at(s, d + t, (w + (narrow ? 1.08 : 1.46)) * side)
            return this.free(a, b, narrow ? 0.234 : 0.361) && this.free(c, e, 0.563) && Math.abs(height(s, a, b) - y) < 0.05
          })
          if (!ok) continue
          const seed = Math.abs(Math.imul(s.road.id, 672451) ^ Math.imul(j * 7 + side, 15823))
          if (narrow) {
            const shop = shops.near(u, v).find(([px, pz]) =>
              (px - u) ** 2 + (pz - v) ** 2 < 13 ** 2 && ((pz - v) * s.dx - (px - u) * s.dz) * side > 0)
            narrowCurb(props, u, y + 0.135, v, along(s) - side * Math.PI * 0.5, seed, shop, record, solid)
            continue
          }
          const kind = seed % 5 < 3 ? 'planter' : seed % 5 === 3 ? 'bikeRack' : 'trashBin'
          record(kind, u, y + 0.135, v,
            () => curbDetail(props, u, y + 0.135, v, along(s) - Math.PI * 0.5, seed, solid))
        }
      }
    }
    for (const [px, pz, size] of canopy) {
      if ((dry && !dry(px, pz)) || inParking(px, pz)) continue
      const h = ground(px, pz)
      if (h < 0.86 || !this.free(px, pz, 2.28) || !this.open(px, pz, size < 1 ? 3.05 : 3.4)) continue
      // Reject overhangs at building and lane edges.
      trees.push([px, h - 0.06, pz, size, false])
      this.register(px, pz, 0.22 * size)
      const d2 = (px - x) ** 2 + (pz - z) ** 2
      if (d2 < 54 ** 2) {
        const i = Math.round((px - cover.x) / 2),
          j = Math.round((pz - cover.z) / 2)
        if (cover.pixels[i + 128 * j] === 255 && ((Math.floor(px * 11) ^ Math.floor(pz * 27)) & 3) === 0)
          forestFloor(props, px, h, pz, size, ground, (u, v, r) => !inParking(u, v) && clearLand(u, v, r))
      }
      if (d2 < 43 ** 2)
        groundCover(props, px, pz, Math.round(px * 8001 + pz * 781), ground, clearPlaza, false)
      if (d2 < 86 ** 2) understory(props, px, h, pz, ground,
        (u, v, r) => !inParking(u, v) && clearLand(u, v, r), d2 < 52 ** 2)
    }
    const windows: XYZ[] = []
    this.addFacades(balconies, x, z, shops, names, windows, posts, entrances, frontages, district, (px, pz, a, seed, market, cafe) => {
      if (crossing(px, pz, 5) || (dry && !dry(px, pz)) || inParking(px, pz)) return
      const c = Math.cos(a), s = Math.sin(a)
      const base = this.locate(px, pz, false)
      if (base.ground < 0.28 || base.nearest?.road.kind || base.off < 1.75) return
      const extent = market ? 0.37 : 0.59
      for (const u of [-extent, 0, extent]) {
        const tx = px + u * c, tz = pz + u * s
        if (!this.free(tx, tz, 0.386) || !this.free(tx + s * 0.99, tz - c * 0.99, 0.61)) return
        for (const v of [-0.25, 0.25])
          if (Math.abs(this.locate(tx + s * v, tz - c * v, false).ground - base.ground) > 0.062) return
      }
      if (cafe && (px - x) ** 2 + (pz - z) ** 2 < 76 ** 2 &&
          [-0.87, 0.87].every(t => this.free(px + c * t, pz + s * t, 0.385))) {
        esplanada(new Studio(props, [px, base.ground, pz], a), seed)
        solid(body(px, pz, a, 0.94, 0.34))
      } else shopTerrace(props, px, base.ground, pz, a, seed, market, record, solid)
    })

    streetLitter(props, segments, propParts, x, z, (u, v) => this.locate(u, v, false).ground,
      (u, v, r) => !this.blocked(u, v, r) && !inParking(u, v) && (!dry || dry(u, v)), crossing)
    plantCover(cover, props, this.index, ground, (u, v, r) => !inParking(u, v) && clearLand(u, v, r))
    return {
      cover,
      trees,
      lots,
      bays,
      courts,
      portals: gates,
      amenities,
      parked,
      signs,
      captions,
      names,
      signsKey: atlasKey(signs.map((name, i) => name + JSON.stringify(captions[i])), signs.length),
      namesKey: atlasKey(
        (function* () {
          for (const [, , name, kind] of names) yield* [name, kind]
        })(),
        names.length,
      ),
      lights: this.lights,
      windows,
      fixed: this.fixed,
      bodies: this.bodies,
      steps,
      obstacles,
      propParts,
      props: packets(props, 76, propParts),
      facades: packets(balconies, 48),
    }
  }
  private addFacades(
    b: Batch,
    x: number,
    z: number,
    shops: Bucket<Shop>,
    names: Shop[],
    windows: XYZ[],
    posts: Map<Footprint, number>,
    entrances: Map<Footprint, number>,
    frontages: Frontages | undefined,
    district: District | undefined,
    terrace: (px: number, pz: number, a: number, seed: number, market: boolean, cafe: boolean) => void,
  ) {
    const prism = [
      0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7, 4, 5, 6, 4, 6, 7, 0, 3, 2, 0, 2,
      1,
    ]
    // Keep rooftop equipment on a single, measured roof tier, including on
    // buildings with courtyards. Reject the center when it falls in a recess.
    const cameraX = x,
      cameraZ = z
    const fits = (f: Footprint, clearance: number, cx = f.x, cz = f.z) => {
      if (this.buildingAt(cx, cz, 0) !== f) return false
      for (const ring of [f.v, ...f.holes]) {
        for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
          const u = ring[j] - cx,
            v = ring[j + 1] - cz,
            a = ring[i] - ring[j],
            c = ring[i + 1] - ring[j + 1]
          const t = bound(-(u * a + v * c) / (a * a + c * c + 0.0001), 0, 1)
          if ((u + t * a) ** 2 + (v + t * c) ** 2 < clearance * clearance) return false
        }
      }
      return true
    }
    let groups = 0
    const roofDetail = (f: Footprint, seed: number) => {
      const slab =
        (f.profile === 1 || ((f.facade ?? 0) & 7) === Form.infill) &&
        f.h < 17 &&
        ((f.facade ?? 0) & 7) !== Form.conjunto
      if (f.h < (slab ? 2.55 : 3.85) || f.radius < (slab ? 2.1 : 4.1)) return
      const choice = seed % 19
      const x = f.x,
        y = f.y + f.h,
        z = f.z
      if (
        slab &&
        groups < 5 &&
        choice % 4 === 1 &&
        (x - cameraX) ** 2 + (z - cameraZ) ** 2 < 66 ** 2 &&
        fits(f, 1.74)
      ) {
        groups++
        laje(new Studio(b, [x, y, z], seed % 6), seed)
        return
      }
      if (
        (slab || [5, 6, 7, 11].includes(f.profile ?? 0)) &&
        f.h < 18 &&
        seed % 13 < 7 &&
        (f.x - cameraX) ** 2 + (f.z - cameraZ) ** 2 < 112 ** 2
      ) {
        // The central zone is reserved for tanks, racks or a laundry terrace.
        // Test the full mounting pad against courtyards and roof edges.
        const offset = choice < 8 && !slab && choice >= 4 ? 2.94 : 1.98
        for (let j = 0; j < 4; j++) {
          const a = (((seed % 4) + j) * Math.PI) / 2
          const u = x + Math.cos(a) * offset,
            v = z + Math.sin(a) * offset
          if (!fits(f, 0.66, u, v)) continue
          receiver(b, u, y, v, seed)
          break
        }
      }
      if (slab && choice >= 8 && fits(f, 1.75)) {
        // A covered part of the terrace or clothes pegged across the open laje.
        const pole = choice < 13 ? 2.19 : 1.86
        for (const a of [-1.27, 1.27]) {
          b.box(x + a, y + pole / 2, z, 0.061, pole, 0.061, 0x52554d, 0, 3)
          if (choice < 13) b.box(x + a, y + pole / 2, z + 0.88, 0.066, pole, 0.066, 0x655854)
        }
        if (choice < 13) {
          b.box(x, y + pole, z + 0.43, 2.81, 0.089, 1.23, choice % 2 ? 0x938b7d : 0xbbbaa9, 0, 24, -0.092)
          b.box(x, y + 0.42, z + 0.83, 2.64, 0.86, 0.15, 0xab694f, 0, 24)
        } else {
          b.box(x, y + pole - 0.015, z, 2.58, 0.018, 0.018, 0x413b33)
          for (let j = 0; j < 4; j++) {
            const left = x - 1.19 + j * 0.62,
              h = 0.46 + ((seed >> j) & 7) * 0.061
            b.quad(
              [left, y + pole - h, z - 0.08],
              [left + 0.48, y + pole - h + 0.04, z - 0.06],
              [left + 0.48, y + pole, z],
              [left, y + pole, z],
              [0xf3eddb, 0x537da1, 0xa74336, 0x35837e, 0xddd0bb][(seed + j * 3) % 5],
              66, 1, 1, (seed + j) % 3,
            )
            for (const end of [.042, .437])
              b.box(left + end, y + pole, z, .024, .084, .032, 0xd4a264)
          }
        }
      } else if ((choice < 4 || slab) && f.h < 32 && fits(f, 1.28)) {
        // Water cisterns, common on Rio's lower rooftops.
        const blue = [0x396b94, 0x295881, 0x5d8385, 0x5c6268][choice % 4]
        b.box(x, y + 0.087, z, 1.64, 0.19, 1.64, 0x9c988e, 0, 24)
        b.bar([x, y + 0.173, z], [x, y + 1.21, z], 0.688, blue)
        for (const lift of [0.37, 0.68, 0.95])
          b.bar([x, y + lift, z], [x, y + lift + 0.048, z], 0.702, 0x28486b)
        b.bar([x, y + 1.198, z], [x, y + 1.31, z], 0.747, 0x324551)
        // Float valve supply, inspection lid and painted shutoff handle.
        b.box(x - .78, y + .538, z, .055, 1.08, .055, 0xc6c1b3)
        b.box(x - .717, y + 1.056, z, .181, .061, .061, 0xc6c1b3)
        b.box(x - .79, y + .585, z, .105, .052, .131, 0x994839)
        b.bar([x, y + 1.3, z], [x, y + 1.359, z], .224, 0x253d49)
      } else if (choice < 8 && f.h >= 6 && fits(f, 2.67)) {
        // A slightly inclined, north-facing solar rack.
        b.box(x, y + 0.136, z, 3.81, 0.294, 1.27, 0x444c4d)
        b.box(x, y + 0.413, z, 4.35, 0.115, 2.12, 0xb8b9b0, 0, 3, -0.241)
        for (let k = -2; k <= 2; k++) {
          const left = x + k * 0.855 - 0.408,
            right = left + 0.816
          b.quad(
            [left, y + 0.242, z - 0.983],
            [right, y + 0.242, z - 0.983],
            [right, y + 0.725, z + 0.983],
            [left, y + 0.725, z + 0.983],
            0x20374b,
            2,
          )
        }
      } else if (choice < 15 && f.h > 11 && fits(f, 2.41)) {
        b.box(x, y + 0.134, z, 3.71, 0.28, 2.53, 0x74736b)
        for (const a of [-0.89, 0.89]) {
          b.box(x + a, y + 0.683, z, 1.53, 0.95, 2.036, 0xb6b8ac, 0, 24)
          b.box(x + a, y + 1.189, z, 1.27, 0.095, 1.48, 0x373f40)
          for (const dir of [-1, 1]) {
            const v = z + dir * 1.025, u = dir * .683
            b.quad([x+a-u, y+.33, v], [x+a+u, y+.33, v], [x+a+u, y+1.11, v],
              [x+a-u, y+1.11, v], 0xadaea5, 60)
          }
          for (let k = -2; k <= 2; k++)
            b.quad(
              [x + a - 0.644, y + 1.25, z + k * 0.28],
              [x + a + 0.644, y + 1.25, z + k * 0.28],
              [x + a + 0.644, y + 1.246, z + k * 0.28 + 0.053],
              [x + a - 0.644, y + 1.246, z + k * 0.28 + 0.053],
              0x9ca1a3,
              3,
            )
        }
      }
    }
    const coating = [0x859992, 0xf8ebd0, 0xe5ddcd, 0xe6e2d8, 0x9f8b79, 0xb8cfcd, 0xeadbc8, 0xf1f0eb]
    const sites = district?.places.near(x, z) ?? []
    const used = new Set<(typeof sites)[number]>()
    let scaffolds = 0,
      garages = 0
    const accents = [0x176a65, 0x315273, 0xac4828, 0xc37e22, 0x3a6442, 0x1b3b47, 0x9d2f39, 0x3b4856, 0x706053]
    const rail = [0x62787c, 0x325357, 0x445366, 0x8b9384, 0x446a69, 0x655f54]
    for (const f of this.obstacles) {
      if (f.landmark) continue
      if (f.h === 25.4 && f.v.length === 744 && f.v[0] === 21644.4 && f.v[1] === -1191.5) continue
      const range = Math.hypot(x - f.x, z - f.z)
      if (range > f.radius + 260 || (f.radius < 3.1 && !posts.has(f)) || f.h < 2.37) continue
      const v = f.v
      // Derive the seed independently for each elevation and edge so detail
      // does not change when the viewer moves from one stream center to another.
      const seed = Math.abs(
        Math.imul(Math.round(v[0] * 10), 198491317) ^
          Math.imul(Math.round(v[1] * 10), 6542989) ^
          Math.imul(Math.round(f.h * 10), 16061),
      )
      if (posts.has(f)) {
        posto(b, v, f.y + f.h, posts.get(f)!)
        flag(b, f.x, f.y + f.h, f.z, true)
        continue
      }
      if (!f.eave && f.profile === 10 && f.radius > 7 && range < 152 && seed % 3 === 1 && fits(f, 1.86))
        flag(b, f.x, f.y + f.h, f.z, false)
      else if (!f.eave && range < (f.h > 22 ? 259 : 172)) roofDetail(f, seed)
      const wallHeight = f.eave ?? f.h
      if (range > f.radius + 133) continue
      const mapped = business(sites, f.x, f.z, f.radius, f.profile ?? 0)
      let feature = false
      const form = (f.facade ?? 0) & 7
      const slab = (f.profile === 1 || form === Form.infill) && wallHeight < 17 && form !== Form.conjunto
      const shed = f.profile === 8 || f.profile === 13
      const house =
        slab ||
        form === Form.tiled ||
        (form === Form.mixed &&
          (f.profile === 0 || f.profile === 5 || f.profile === 6 || f.profile === 11 || f.profile === 7))
      const school = f.profile === 10
      const floor = wallHeight / Math.max(1, Math.round(wallHeight / (slab ? 2.78 : 3.12)))
      const baseColor = coating[seed % coating.length]
      const trim = accents[Math.floor(seed / 71) % accents.length]
      const historic = form === Form.sobrado
      const coastal = f.profile === 3 || f.profile === 4 || f.profile === 12 || f.profile === 14 || f.profile === 15
      const style = Math.floor((((f.facade ?? 0) + 1) / 513) * 11)
      const balcony =
        form === Form.varanda ||
        ((form === Form.mixed || slab) &&
          !school &&
          !shed &&
          wallHeight > (slab ? 5.4 : 8.6) &&
          style < (coastal ? 7 : 4))
      const bars = slab || (form !== Form.varanda && (style === 0 || style === 3))
      const railTone = rail[Math.floor(seed / 19) % rail.length]
      for (let i = 0; i < v.length; i += 2) {
        if (entrances.get(f) === i) continue
        const j = (i + 2) % v.length,
          x1 = v[i],
          z1 = v[i + 1],
          x2 = v[j],
          z2 = v[j + 1]
        const len = Math.hypot(x2 - x1, z2 - z1)
        if (len < (house ? 3.42 : 4.38)) continue
        const c = (x2 + x1) * 0.5,
          d = (z2 + z1) * 0.5
        const distance = Math.hypot(c - x, d - z)
        if (distance > 139) continue
        const ux = (x2 - x1) / len,
          uz = (z2 - z1) / len
        const rng0 = rng(seed ^ Math.imul(i + 7, 5647103))
        const base = this.buildingAt(c + uz * 0.14, d - ux * 0.14, 0.035, f)
        const exposed = base ? base.h + base.y - f.y : 0
        if (exposed >= wallHeight - 0.68) continue
        const reach = Math.min(len * 0.435, 10)
        const clearLane = (u: number) => {
          const a = c + ux * u + uz * 1.22,
            b = d + uz * u - ux * 1.22
          for (const strip of this.index.near(a, b)) {
            if (strip.road.kind || strip.road.tier < 0) continue
            if (closest(strip, a, b).dist < strip.road.width * 0.5 + 0.26) return false
          }
          return true
        }
        const roomForProjection =
          clearLane(0) &&
          clearLane(-reach) &&
          clearLane(reach) &&
          !this.buildingAt(c + uz * 1.15, d - ux * 1.15, 0.18, f, f.y + exposed + 0.6) &&
          !this.buildingAt(
            c + ux * reach + uz * 1.15,
            d + uz * reach - ux * 1.15,
            0.18,
            f,
            f.y + exposed + 0.6,
          ) &&
          !this.buildingAt(
            c - ux * reach + uz * 1.15,
            d - uz * reach - ux * 1.15,
            0.18,
            f,
            f.y + exposed + 0.6,
          )
        const street =
          exposed < 0.66 && roomForProjection && len > (house ? 3.88 : 5.45)
            ? this.locate(c + uz * 1.2, d - ux * 1.2, false)
            : undefined
        const axis = street?.nearest
        const curb = axis && closest(axis, c, d)
        const facesStreet =
          axis &&
          curb &&
          Math.abs(axis.dx * ux + axis.dz * uz) > 0.69 &&
          (curb.x - c) * uz - (curb.z - d) * ux > 0
        const door = bound(this.terrain(c + uz * 0.45, d - ux * 0.45) - f.y, -2.25, 1.38)
        const streetFront =
          wallHeight - door > 2.95 && street && street.off < 14 && street.off > 0.41 && facesStreet
        // Only attach mapped names to a nearby street-facing wall on the same
        // side of the road. An OSM point may lie inside the shop or by its door.
        let local: Shop | undefined
        let score = 14
        if (streetFront && wallHeight > 3.14 && names.length < 48) {
          for (const row of shops.near(c, d)) {
            const dx = row[0] - c,
              dz = row[1] - d
            const depth = dx * uz - dz * ux,
              offset = Math.abs(dx * ux + dz * uz)
            if (
              depth > Math.min(street.off + 1, 3.6) ||
              offset > Math.min(10, len * 0.5) + 2 ||
              names.includes(row)
            )
              continue
            const cost = Math.abs(depth) + 0.48 * offset
            if (cost < score) {
              score = cost
              local = row
            }
          }
        }
        // Height alone cannot distinguish apartment blocks from shops.
        // Keep matched businesses. Unmapped commerce favours arterial streets.
        const apartment = !school && !shed && !historic && !house && !slab &&
          f.profile !== 9 && f.profile !== 2 && wallHeight >= 6.1
        const residential = apartment || (!school && !shed && f.profile !== 9 &&
          ((house && wallHeight < 13) || (wallHeight < 10 && !historic && (!axis || axis.road.tier < 3))))
        const avenue = (axis?.road.tier ?? 0) >= 3
        const chance = form === Form.conjunto ? .035 : apartment
          ? (avenue ? (f.profile === 14 ? .32 : .17) : .047)
          : residential ? (avenue ? .12 : .038) : .68
        // Preserve the curated bakery opposite the Ipanema shop walk.
        const bakery = Math.abs(c - ipanemaWalk.x) < 8 && Math.abs(d - ipanemaWalk.z) < 3 &&
          Math.abs(Math.atan2(c - ipanemaWalk.x, ipanemaWalk.z - d) - ipanemaWalk.yaw) < .05
        const shop = !school && !shed && len > 5.45 && streetFront && wallHeight > 3.14 &&
          (rng0() < chance || local || bakery)
        const enclosed = apartment && !shop && streetFront && roomForProjection && exposed < .27 &&
          len >= 5.72 && distance < 121
        const accent = local ? branding(local)[0] : trim
        const pier = historic ? 0xf0e5cb : baseColor
        const pt = (u: number, out: number, h: number): XYZ => [
          c + ux * u + uz * out,
          f.y + h,
          d + uz * u - ux * out,
        ]
        function wallBox(
          u: number,
          out: number,
          h: number,
          sx: number,
          sy: number,
          depth: number,
          color: number,
          type = 0,
        ) {
          // Opaque details share eight corners. Azulejos use local metres
          // around each return to avoid jitter from projecting world XZ
          // onto a derivative normal tens of kilometres from the origin.
          const k = b.p.length / 3
          const centerX = c + ux * u + uz * out,
            centerZ = d + uz * u - ux * out
          const ax = ux * sx * 0.5,
            az = uz * sx * 0.5,
            bx = uz * depth * 0.5,
            bz = -ux * depth * 0.5
          for (let j = 0; j < 2; j++) {
            const y = f.y + h + (j - 0.5) * sy
            const v = type === 38 ? sy * j : 0
            b.point(centerX - ax - bx, y, centerZ - az - bz, color, type, 0, v)
            b.point(centerX + ax - bx, y, centerZ + az - bz, color, type, type === 38 ? sx : 0, v)
            b.point(centerX + ax + bx, y, centerZ + az + bz, color, type, type === 38 ? sx + depth : 0, v)
            b.point(centerX - ax + bx, y, centerZ - az + bz, color, type, type === 38 ? depth : 0, v)
          }
          for (let j = 0; j < prism.length; j++) b.ix.push(k + prism[j])
        }
        function skin(
          u: number,
          out: number,
          h: number,
          width: number,
          height: number,
          color: number,
          type = 0,
          sub = 0,
        ) {
          const l = u - width * 0.5,
            r = u + width * 0.5,
            y0 = h - height * 0.5,
            y1 = h + height * 0.5
          b.quad(
            pt(r, out, y0),
            pt(l, out, y0),
            pt(l, out, y1),
            pt(r, out, y1),
            color,
            type,
            type === 38 ? width : 1,
            type === 38 ? height : 1,
            sub,
          )
        }
        // Metric UVs keep the screen modules and paint motifs at a fixed pitch.
        function screen(
          u: number,
          out: number,
          h: number,
          sx: number,
          sy: number,
          tone: number,
          type: number,
          pattern = 0,
        ) {
          const l = u - sx * 0.5,
            r = u + sx * 0.5,
            low = h - sy * 0.5,
            high = h + sy * 0.5
          b.quad(
            pt(r, out, low),
            pt(l, out, low),
            pt(l, out, high),
            pt(r, out, high),
            tone,
            type,
            sx,
            sy,
            pattern,
          )
        }
        const face = new Studio(b, pt(0, 0, door), Math.atan2(uz, ux))
        const suburban = [0, 5, 6, 11].includes(f.profile ?? 0)
        const south = [3, 4, 7, 12, 14, 15].includes(f.profile ?? 0)
        const space = (u: number, v: number, r: number) => {
          const [a, , z] = pt(u, v, door)
          return this.free(a, z, r) && Math.abs(this.locate(a, z, false).ground - (f.y + door)) < 0.34
        }
        const hh = wallHeight - door
        if (
          !feature && mapped?.[2] === 'mall' && !used.has(mapped) && len > 11 && distance < 119 &&
          hh > 5.4 && exposed < 0.38 && roomForProjection && names.length < 48
        ) {
          const w = Math.min(len - 0.42, 32)
          shopping(face, w, Math.min(13, hh - 0.32))
          const h = Math.min(4.8, hh - 1.05)
          const label = names.push([mapped[0], mapped[1], mapped[3], 'mall']) - 1
          skin(0, 2.26, h + 0.27, Math.min(w * 0.55, 7.2), 0.71, trim, 37, label)
          used.add(mapped)
          feature = true
          continue
        }
        if (distance < 55 && slab && hh > 3.86 && roomForProjection && (seed + i) % 3 !== 0)
          hangingService(face, len, Math.min(hh, 11), seed + i)
        if (
          (historic || (f.profile === 2 && hh < 14 && seed % 3 === 0)) &&
          roomForProjection &&
          hh > 5.7 &&
          distance < 93 &&
          len > 4.6 &&
          len < 20
        )
          sobrados(face, len, hh, seed)
        if (
          !feature &&
          f.profile === 2 &&
          streetFront &&
          distance < 93 &&
          scaffolds < 2 &&
          len > 6 &&
          hh > 6 &&
          seed % 7 === 1 &&
          [-2.56, 0, 2.56].every((u) => space(u, 1.21, 0.47))
        ) {
          scaffold(face, 5.19, Math.min(hh - 0.8, 11))
          for (let j = 0; j <= 2; j++)
            for (const depth of [0.236, 1.17]) {
              const [px, , pz] = face.at(j * 2.595 - 2.595, 0, depth)
              this.register(px, pz, 0.048)
            }
          feature = true
          scaffolds++
        }
        if (
          !feature &&
          suburban &&
          !slab &&
          house &&
          !facesStreet &&
          distance < 62 &&
          seed % 4 === 0 &&
          len > 4.6 &&
          hh > 3.21 &&
          roomForProjection &&
          [-1.36, 0, 1.36].every((u) => space(u, 1.22, 0.61) && space(u, 0.47, 0.32))
        ) {
          yard(face, 3.16)
          for (const u of [-1.477, 1.477, 0]) {
            const [px, , pz] = face.at(u, 0, u ? 1.31 : 0.38)
            this.register(px, pz, u ? 0.07 : 0.406)
          }
          feature = true
        }
        if (
          !feature &&
          roomForProjection &&
          streetFront &&
          distance < 84 &&
          len > 5.7 &&
          hh > 3.2 &&
          mapped?.[2] === 'workshop' &&
          !used.has(mapped) &&
          names.length < 48 &&
          space(0, 0.63, 0.44)
        ) {
          garage(face, 4.71, 2.53, true)
          for (const side of [-1, 1]) {
            const [u, , v] = face.at(side * 1.932, 0, 0.46)
            this.register(u, v, 0.32)
          }
          skin(
            0,
            0.252,
            2.846,
            4.94,
            0.516,
            trim,
            37,
            names.push([mapped[0], mapped[1], mapped[3] || 'OFICINA', 'car_repair']) - 1,
          )
          used.add(mapped)
          feature = true
          continue
        }
        const pattern = Math.floor(seed / 41) % 3
        const screenTone = [0xe2ce9f, 0xebeadc, 0xbc6042, 0x629fa0, 0xebd5ba][Math.floor(seed / 193) % 5]
        if (
          house &&
          !streetFront &&
          exposed < 0.3 &&
          distance < 65 &&
          len > 3.65 &&
          wallHeight - door > 2.45 &&
          !this.buildingAt(c + uz * 0.46, d - ux * 0.46, 0.26, f) &&
          !this.buildingAt(c + uz * 0.89, d - ux * 0.89, 0.19, f)
        ) {
          // Low projection entrances for the narrow pedestrian alleys.
          const gate = slab ? 1.09 : Math.min(len * 0.49, 2.56)
          wallBox(0, 0.026, door + 1.09, gate + 0.17, 2.19, 0.066, 0xede4d5)
          skin(0, 0.067, door + 1.052, gate, 2.094, railTone, 45, seed % 3)
          wallBox(gate * 0.37, 0.078, door + 1.036, 0.058, 0.26, 0.041, 0xc3bda5, 3)
          skin(0, 0.072, door + 2.294, gate, 0.192, 0xd1b599, 46)
          wallBox(-gate * 0.5 - 0.32, 0.045, door + 1.47, 0.25, 0.32, 0.111, 0x8d9593, 3)
        }
        if (slab && !f.eave) {
          const parapet = seed % 3 === 1 ? 0.72 : 0.32
          wallBox(
            0,
            -0.052,
            wallHeight + parapet * 0.49,
            len - 0.04,
            parapet,
            0.147,
            seed % 2 ? 0xaa6048 : 0xa79e8f,
            24,
          )
          if (!f.eave && seed % 5 === 0 && distance < 79) {
            for (const k of [-0.04, 0.04])
              wallBox(len * 0.38 + k, -0.032, wallHeight + parapet + 0.265, 0.022, 0.58, 0.022, 0x76432b, 3)
          }
        } else if (f.eave) wallBox(0, 0.055, wallHeight - 0.06, len - 0.025, 0.14, 0.156, 0x743f2c)
        else wallBox(0, 0.026, wallHeight + 0.1, len - 0.12, 0.225, 0.181, pier)
        if (historic || style === 6 || style === 8)
          wallBox(0, 0.104, wallHeight - 0.181, len - 0.045, 0.171, 0.32, pier, 23)
        if (shed) {
          if (
            !streetFront &&
            roomForProjection &&
            distance < 91 &&
            len > 6.8 &&
            wallHeight - exposed > 4.2 &&
            seed % 3 !== 0
          ) {
            // Leave the clerestory and plinth exposed on long blank side walls.
            const bottom = Math.max(door + 0.52, exposed + 0.41)
            const panel = Math.min(wallHeight * 0.57 - bottom, 4.16)
            if (panel > 1.35) screen(0, 0.047, bottom + panel * 0.5, len - 0.43, panel, trim, 61, pattern)
          }
          if (streetFront && wallHeight - door > 4 && len > 5.55) {
            const n = Math.min(5, Math.floor(len / 5.55)),
              width = Math.min(len / n - 1, 4.7),
              height = Math.min(wallHeight - door - 1, 4.51)
            for (let k = 0; k < n; k++) {
              const u = len * ((k + 0.5) / n - 0.5)
              wallBox(u, 0.08, door + height * 0.5, width + 0.2, height + 0.22, 0.15, 0x353c3e, 3)
              skin(u, 0.175, door + height * 0.5, width, height, 0x969b9a, 29)
              wallBox(u, 0.56, door + height + 0.27, width + 0.52, 0.12, 1.15, trim, 3)
              for (const sign of [-1, 1])
                wallBox(u + sign * width * 0.52, 0.24, door + 0.48, 0.12, 0.96, 0.14, 0xe4aa32)
            }
          }
          continue
        }
        if (school && roomForProjection && len > 5.2) {
          for (let y = 3.2; y < wallHeight - 0.36; y += floor) {
            if (y < exposed + 0.2) continue
            for (const tier of [0, 0.33, 0.66]) wallBox(0, 0.298, y - tier, len - 0.2, 0.095, 0.65, 0xd9d6c2)
          }
        }
        let number: number | undefined
        let best = 12
        if (streetFront && roomForProjection && distance < 49 && !shop && frontages) {
          for (const [a, b, value] of frontages.number.near(c, d)) {
            const off = (a - c) * uz - (b - d) * ux
            const lateral = Math.abs((a - c) * ux + (b - d) * uz)
            if (off > 1.1 || lateral > len / 2 || (off < -0.26 && !inRing(f.v, a, b))) continue
            const score = Math.abs(off) + lateral * 0.54
            if (score < best) {
              number = value
              best = score
            }
          }
        }
        const tiledPorch =
          house &&
          residential &&
          !shop &&
          roomForProjection &&
          distance < 76 &&
          style % 3 === 2 &&
          !slab &&
          wallHeight > door + 3.5 &&
          len > 6
        if (enclosed) {
          const width = Math.min(len - .36, 22)
          const { center: booth, entry, drive, garageCenter } = portaria(
            wallBox, skin, screen, width, door,
            Math.min(3.16, Math.max(2.63, floor)), f.profile ?? 0, seed ^ i, distance < 57, number,
            south ? (u, y, key) => rosette(b, ...pt(u, 0.219, y - 0.02), 0.39 + 0.087 * (key % 3), key, key % 2) : undefined,
          )
          if (south && width > 6.3 && distance < 66 && hh > 4.15 && street.off > 1.35) {
            entrance(face, width, seed, f.profile === 4, booth, entry, drive, garageCenter)
            for (const u of [booth, -width / 2 + 0.431, width / 2 - 0.431]) {
              const [px, , pz] = face.at(u, 0, 0.51)
              this.register(px, pz, 0.255)
            }
          }
        } else if (streetFront && wallHeight > (house ? 2.95 : 3.14)) {
          const top = Math.min(wallHeight - 0.26, Math.max(3.17, door + 2.78))
          const ht = top - door
          const width = Math.min(len - 0.22, 19.8)
          const shade = rng0()
          const canopy = shop && roomForProjection && shade < 0.34 && width < 16
          const fascia = shop ? accent : style < 4 ? 0x758b82 : pier
          if (canopy) {
            // Individual canvas stripes have folded hems. No coincident boxes.
            const n = Math.ceil(width / 0.471)
            for (let k = 0; k < n; k++) {
              const l = (k * width) / n - width / 2,
                r = l + width / n,
                tone = k % 2 ? accent : 0xfff2d9
              b.quad(
                pt(l, 0.014, top + 0.528),
                pt(r, 0.014, top + 0.528),
                pt(r, 1.37, top - 0.046),
                pt(l, 1.37, top - 0.046),
                tone,
                5,
              )
              skin((l + r) * 0.5, 1.37, top - 0.162, r - l, 0.232, tone, 5)
            }
          } else if (!tiledPorch) {
            const depth = roomForProjection ? (shop ? 1.29 : 0.67) : 0.26
            wallBox(0, depth * 0.475, top, width, 0.166, depth, fascia)
            wallBox(0, depth - 0.031, top - 0.092, width - 0.052, 0.213, 0.085, 0x2e3639)
            if (shade > 0.67 && shop) {
              for (let u = -width * 0.41; u < width * 0.46; u += 2.52)
                skin(u, depth + 0.02, top - 0.061, 0.67, 0.053, 0xffdcad, 4)
            }
          }
          if (shop) {
            const w = Math.min(7.4, width * 0.86),
              out = canopy ? 0.098 : roomForProjection ? 1.26 : 0.25
            const h = canopy ? top - 0.478 : top + 0.166
            wallBox(0, out, h, w, 0.68, 0.131, fascia)
            const category = Math.floor(rng0() * 16)
            if (local) skin(0, out + 0.078, h, w - 0.094, 0.614, accent, 37, names.push(local) - 1)
            else skin(0, out + 0.078, h, w - 0.094, 0.614, trim, 28, category)
            // Recess a lit shopfront behind the physical window frames. Restrict
            // each projection to a single storefront instead of tiling the photo.
            const opening = bound(ht - (canopy ? 0.88 : 0.25), 1.28, 3.82)
            const roomWidth = Math.min(width - 0.72, opening * 2.02)
            const slot = interior(local, category)
            const market = slot === 7 || slot === 10
            if (distance < 47 && opening > 2.12 && [4, 9, 10].includes(slot)) fruit(face, seed)
            if (
              f.profile === 2 &&
              !feature &&
              distance < 59 &&
              street.off > 3.16 &&
              seed % 3 !== 0 &&
              [-1.1, 0, 1.1].every((u) => space(u, 0.89, 0.54) && space(u, 1.94, 0.46))
            ) {
              const stall = new Studio(b, face.at(0, 0.01, 0.89), Math.atan2(uz, ux))
              feira(stall, seed, !canopy && ht > 3.04)
              this.registerBody(body(stall.origin[0], stall.origin[2], Math.atan2(uz, ux), 1.14, 0.48))
              feature = true
            }
            if (distance < 78 && roomForProjection && width > 5.7 &&
                (market || [0, 2, 4, 5, 6, 9, 11, 12, 14].includes(slot))) {
              for (const side of [-1, 1]) {
                if (side === 1 && (seed & 1) && width < 9) continue
                const [px, , pz] = pt(side * Math.min(width * 0.5 - 1, 3.83), 0.747, door)
                terrace(px, pz, Math.atan2(uz, ux), seed, market, south && [0, 2, 5, 6, 9, 12, 14].includes(slot))
              }
            }
            if (distance < 60 && roomForProjection && [4, 9, 10, 12, 0, 7].includes(slot)) {
              // Produce, juice and bakery displays stay within the facade reveal.
              const level = door + 0.12 + opening - 0.15
              for (const side of [-1, 1]) {
                const u = side * (roomWidth * 0.5 - 0.317)
                wallBox(u, 0.203, door + 0.852, 0.461, 1.42, 0.159, 0xe9e0cc, 23)
                for (let j = 0; j < 3; j++)
                  skin(u, 0.294, door + 0.484 + j * 0.43, 0.424, 0.375, accent, 67, (slot + j) % 4)
              }
              if ((slot === 4 || slot === 9 || slot === 10) && opening > 1.95) {
                for (let j = 0; j < 6; j++) {
                  const u = (j - 2.5) * roomWidth * 0.125
                  b.bar(pt(u, 0.204, level + 0.146), pt(u, 0.204, level - 0.074), 0.009, 0x40532a, 5, false)
                  b.sphere(
                    ...pt(u, 0.202, level - 0.122),
                    0.103,
                    0.14,
                    0.098,
                    [0xf59b15, 0x9eb824, 0xf0cb23][(j + slot) % 3],
                  )
                }
              }
            }
            const cold = slot === 1 || slot === 7 || slot === 16 || slot === 24
            // Storefront spill on the pavement uses the existing city light map.
            for (const offset of [-0.31, 0, 0.31]) {
              const [a, , b] = pt(roomWidth * offset, 1.13, door)
              windows.push([a, Number(cold), b])
            }
            skin(
              0,
              0.053,
              door + 0.12 + opening * 0.5,
              roomWidth,
              opening,
              aperture(roomWidth, opening, Math.imul(seed ^ Math.imul(i + 1, 0x9e3779b1), 0x85ebca6b) >>> 24),
              39,
              slot,
            )
            for (const sign of [-1, 1]) {
              wallBox(
                sign * roomWidth * 0.5,
                0.08,
                door + 0.12 + opening * 0.5,
                0.082,
                opening,
                0.14,
                0x323839,
                3,
              )
            }
            wallBox(0, 0.084, door + 0.12 + opening, roomWidth, 0.082, 0.17, 0x394244, 3)
            // Solid shop returns cover unrelated facade windows outside the aperture.
            const panel = (width - roomWidth) * 0.5
            for (const sign of [-1, 1]) {
              const u = sign * (roomWidth + panel) * 0.5
              wallBox(u, 0.025, door + opening * 0.5 + 0.115, panel, opening + 0.19, 0.067, pier, 23)
              if (panel > 1.04)
                wallBox(u, 0.068, door + opening * 0.51, panel - 0.27, opening * 0.83, 0.068, accent, 38)
            }
            // Split display panes, a low tiled plinth and metal kick plates.
            for (const side of [-1, 1]) {
              const span = (width - 2.45) * 0.5
              const u = side * (1.16 + span * 0.5)
              wallBox(u, 0.093, door + 0.21, span, 0.42, 0.14, accent, 23)
              wallBox(u, 0.095, door + ht * 0.71, span, 0.063, 0.145, 0x434642, 3)
              wallBox(u, 0.096, door + ht * 0.5, 0.045, ht * 0.94, 0.146, 0x373d3c, 3)
            }
          } else if (residential && width > 5.53 && seed % 4 !== 0) {
            // Sliding steel garage gate beside a separate pedestrian door.
            const span = Math.min(width - 2.24, 4.68),
              height = Math.min(ht - 0.19, 2.41)
            const center = (width - span) * 0.5 - 0.31
            wallBox(center, 0.076, door + height / 2, span + 0.14, height + 0.12, 0.16, 0x474f4f, 3)
            if (suburban && !slab && distance < 72 && seed % 3 !== 1 && garages < 8 && span > 2.99) {
              const workshop =
                seed % 5 === 0 &&
                space(center - span * 0.5 + 0.42, 0.49, 0.34) &&
                space(center + span * 0.5 - 0.42, 0.49, 0.34)
              garage(new Studio(b, pt(center, 0, door), Math.atan2(uz, ux)), span, height, workshop)
              if (workshop)
                for (const s of [-1, 1]) {
                  const [u, , v] = face.at(center + s * (span * 0.5 - 0.425), 0, 0.46)
                  this.register(u, v, 0.32)
                }
              garages++
            } else skin(center, 0.171, door + height / 2, span, height, railTone, 45, seed % 3)
            const entry = center - span * 0.5 - 0.84
            wallBox(entry, 0.09, door + 1.071, 1.12, 2.14, 0.16, trim, 3)
            wallBox(entry + 0.37, 0.19, door + 1.03, 0.065, 0.29, 0.087, 0xada78a, 3)
            wallBox(entry - 0.715, 0.116, door + 1.48, 0.239, 0.31, 0.14, 0xb7bcbc, 3)
            if (ht > 2.52) skin(entry, 0.178, door + 2.33, 1.15, 0.32, 0xd0ae81, 46)
          } else if (residential) {
            // Glazed ceramic surround, sliding steel grille, and a letter slot.
            const tone = [0xb5dfdc, 0x7faac0, 0xf2d3b3, 0x97b5a1, 0xd1cbac][seed % 5]
            for (const sign of [-1, 1]) {
              const u = sign * (width * 0.25 + 0.5)
              wallBox(u, 0.052, door + 1.21, width * 0.5 - 1.06, 2.42, 0.095, tone, 38)
              wallBox(u, 0.109, door + 2.45, width * 0.5 - 1, 0.096, 0.164, 0xebe5d7)
            }
            for (let k = -5; k <= 5; k++)
              wallBox(k * 0.154, 0.21, door + 1.12, 0.031, 2.1, 0.031, railTone, 3)
            for (const k of [0.16, 1.85, 2.16]) wallBox(0, 0.214, door + k, 1.68, 0.044, 0.044, railTone, 3)
            wallBox(1.35, 0.146, door + 1.31, 0.42, 0.31, 0.088, 0x42494b, 3)
            wallBox(1.35, 0.197, door + 1.34, 0.29, 0.041, 0.012, 0x161717)
          }
          // Slim extrusions over the parallax glazing leave display windows visible.
          if (!(residential && width > 5.53 && seed % 4 !== 0)) {
            const glazing = shop ? 1.126 : 0.872
            for (const k of [-glazing, 0, glazing])
              wallBox(k, 0.076, door + ht * 0.47, 0.072, ht * 0.94, 0.176, 0x374045, 3)
            for (const k of [-0.146, 0.146]) wallBox(k, 0.177, door + 1.06, 0.035, 0.46, 0.067, 0xccc6b4, 3)
            wallBox(0, 0.087, door + 0.075, 2 * glazing + 0.14, 0.168, 0.213, 0x7e7d76, 24)
          }
          for (const t of [-1, 1]) {
            const u = t * (width * 0.5 - 0.183)
            wallBox(u, 0.142, door + ht * 0.5, 0.26, ht, 0.344, pier, 23)
            if (historic) wallBox(u, 0.184, top - 0.34, 0.408, 0.251, 0.401, 0xede8d2)
          }
          if (
            residential &&
            !shop &&
            roomForProjection &&
            distance < 78 &&
            width > 5.4 &&
            ht > 2.83 &&
            !historic
          ) {
            // Ventilated transoms over the gate, capped by a drip edge.
            const run = Math.min(width - 0.94, 7.5)
            if (seed % 3 !== 0) {
              screen(0, 0.159, door + 2.661, run, 0.25, screenTone, 58, pattern)
              wallBox(0, 0.13, door + 2.812, run + 0.1, 0.063, 0.33, pier)
            }
          }
          if (shop && width > 12 && rng0() < 0.33) {
            const u = -width * 0.383
            wallBox(
              u,
              0.099,
              door + ht * 0.426,
              Math.min(width * 0.182, 3.58),
              0.827 * ht,
              0.125,
              0x8d918d,
              29,
            )
          }
        }
        if (streetFront && roomForProjection && !school && !shed && distance < 92 && exposed < 0.27) {
          frontage(b, pt, wallBox, skin, screen, f.profile ?? 0, Math.min(len - 0.34, 19.6),
            floor, wallHeight, door, seed + i, !!shop, historic, slab && !f.eave, balcony, distance < 49, number, enclosed)
        }
        // Slender split-level entrance canopies, Deco fins, and the heavy
        // cornice lines of the older downtown sobrados. Keep service access
        // clear and avoid adding projection meshes to a shared party wall.
        if (roomForProjection && distance < 104 && len > 4.5) {
          if (historic && exposed < wallHeight - 0.88) {
            const cap = wallHeight - 0.34
            wallBox(0, 0.123, cap, len - 0.11, 0.113, 0.302, 0xefe2c4)
            wallBox(0, 0.068, cap - 0.21, len - 0.18, 0.087, 0.16, 0xe6d5b4)
            if (seed % 3 !== 0 && distance < 73) {
              const n = Math.min(27, Math.floor(len / 0.42))
              for (let k = 0; k < n; k++)
                wallBox((k + 0.5 - n / 2) * 0.42, 0.122, cap - 0.117, 0.142, 0.146, 0.166, 0xf3e5c9)
            }
          } else if ((f.profile === 3 || f.profile === 14) && style >= 6 && style < 10 && wallHeight > 10 && len > 7) {
            const low = Math.max(3.65, door + 3.6, exposed + 0.35)
            if (low < wallHeight - 0.9) {
              for (const t of [-1, 1])
                for (let k = 0; k < 3; k++) {
                  const high = wallHeight + 0.8 - k * 0.37
                  wallBox(
                    t * (len * 0.5 - 0.37 - 0.193 * k),
                    0.102,
                    (low + high) * 0.5,
                    0.134,
                    high - low,
                    0.37 - 0.069 * k,
                    k === 1 ? 0xb6bdb1 : 0xf0e9d6,
                    23,
                  )
                }
            }
          } else if (house && streetFront && residential && !shop && distance < 76 && len > 5.2) {
            const u = -Math.min(len * 0.5 - 0.82, 8.95),
              h = door + 1.47
            wallBox(u, 0.198, h, 0.365, 0.511, 0.18, 0x727373, 3)
            skin(u, 0.293, h, 0.31, 0.45, 0x616867, 51)
            wallBox(u, 0.132, (h - 0.26 + door) * 0.5, 0.055, h - 0.26 - door, 0.072, 0x64605a, 3)
            if (tiledPorch) {
              const top = door + 2.81,
                w = 1.69
              b.quad(
                pt(w, 1.03, top - 0.27),
                pt(-w, 1.03, top - 0.27),
                pt(-w, 0, top),
                pt(w, 0, top),
                0xbb6443,
                52,
                2 * w,
                1.06,
              )
              wallBox(0, 1.025, top - 0.32, w * 2, 0.102, 0.109, 0x7e4934)
              for (const k of [-1.37, 1.37])
                b.bar(pt(k, 0.02, top - 0.68), pt(k, 0.94, top - 0.295), 0.058, 0x623720, 0, false)
            }
          }
        }
        // Details are fitted to complete bays on clear wall segments. Keep
        // them above shop signs, the adjacent roof and the pedestrian path.
        if (roomForProjection && distance < 99 && len >= 4.3) {
          const high = wallHeight - 0.27
          const low = Math.max(exposed + 0.21, door + 3.78, floor + 0.24)
          const cream = 0xf1e6ce
          if (historic && streetFront && high > low + 1.5) {
            // Botafogo townhouses and Santa Teresa sobrados: deep cornices,
            // inset pilasters, corbels and a shallow cast iron Juliet railing.
            const count = Math.max(1, Math.round(len / 2.74))
            const bay = len / count
            for (const side of [-1, 1]) {
              const u = side * (len * 0.5 - 0.223)
              wallBox(u, 0.092, (low + high) / 2, 0.228, high - low, 0.238, cream, 23)
              wallBox(u, 0.142, high - 0.593, 0.41, 0.172, 0.309, cream)
              wallBox(u, 0.138, low + 0.137, 0.331, 0.234, 0.319, cream)
            }
            if (!f.eave && seed % 3 !== 0) {
              const span = Math.min(3.48, len * 0.55)
              wallBox(0, 0.016, wallHeight + 0.348, span, 0.51, 0.261, cream, 23)
              wallBox(0, 0.027, wallHeight + 0.636, span + 0.189, 0.111, 0.347, cream)
              for (const s of [-1, 1]) {
                const u = s * span * 0.462
                wallBox(u, 0.034, wallHeight + 0.411, 0.224, 0.861, 0.303, cream)
                b.bar(pt(u, 0.041, wallHeight + 0.836), pt(u, 0.041, wallHeight + 1.04), 0.101, cream)
              }
              skin(0, 0.155, wallHeight + 0.373, span - 0.55, 0.343, 0x55888a, 38)
            }
            if (distance < 67) {
              for (let j = 0; j < count && j < 7; j++) {
                const u = bay * (j + 0.5 - count * 0.5)
                const sill = floor * 1.14
                if (sill < low || sill + 1.27 > high) continue
                const span = bay * 0.63
                wallBox(u, 0.196, sill, span + 0.118, 0.117, 0.545, cream, 23)
                screen(u, 0.439, sill + 0.43, span, 0.766, 0x343b3c, 65, 1)
                wallBox(u, 0.436, sill + 0.824, span + 0.065, 0.062, 0.062, 0x262924, 3)
                for (const side of [-1, 1]) {
                  wallBox(u + side * 0.354 * span, 0.115, sill - 0.159, 0.114, 0.234, 0.292, cream)
                  wallBox(u + side * 0.5 * span, 0.229, sill + 0.824, 0.059, 0.055, 0.445, 0x262924, 3)
                }
              }
            }
          } else if (form === Form.conjunto && high > low + 2.3) {
            // Recessed ventilation blocks along shared stairs, with concrete
            // landings and a continuous vertical drain stack.
            const count = Math.max(1, Math.round(len / 3.15))
            const u = len * ((Math.floor(count * 0.5) + 0.5) / count - 0.5)
            const width = Math.min(1.57, (len / count) * 0.68)
            screen(u, 0.237, (high + low) * 0.5, width, high - low, 0xe3dfcf, 58, 1)
            for (let h = low + 1; h < high; h += floor)
              wallBox(u, 0.139, h, width + 0.1, 0.109, 0.405, cream, 23)
            b.bar(pt(len * 0.5 - 0.24, 0.137, low), pt(len * 0.5 - 0.24, 0.137, high), 0.051, 0xb0aea3)
          } else if (form === Form.glass && high > low + 2.4 && len > 6.2) {
            // Vertical aluminium caps on larger commercial curtain walls.
            const n = Math.max(1, Math.round(len / 1.67))
            for (let j = 0; j <= n; j += n > 14 ? 3 : 2) {
              wallBox(
                (len - 0.15) * (j / n - 0.5),
                0.081,
                (low + high) * 0.5,
                0.094,
                high - low,
                0.216,
                style < 6 ? 0x91a6ad : 0x343c47,
                3,
              )
            }
            if (streetFront && !shop) {
              wallBox(0, 0.477, low - 0.201, Math.min(len - 0.3, 6.03), 0.115, 1.016, 0x40818c, 2)
              for (const sign of [-1, 1])
                b.bar(
                  pt(sign * 1.81, 0.058, low + 0.636),
                  pt(sign * 1.81, 0.92, low - 0.153),
                  0.019,
                  0xafbbbb,
                  3,
                )
            }
          } else if (form === Form.tiled && !slab && high > low + 1.626 && streetFront) {
            // Glazed verandas and screened upper floors in Méier and Vila Isabel.
            const bottom = Math.max(low, floor * 1.193)
            const run = Math.min(8.15, len - 0.63)
            const span = Math.min(1.77, high - bottom - 0.131)
            if (span > 1.09) {
              wallBox(0, 0.182, bottom, run + 0.116, 0.123, 0.435, cream, 23)
              screen(0, 0.357, bottom + span * 0.5, run, span, 0xf4eee2, 65, seed % 2 ? 0 : 2)
              wallBox(0, 0.177, bottom + span, run + 0.171, 0.102, 0.51, 0xc1bfb2, 23)
              for (const sign of [-1, 1])
                wallBox(sign * run * 0.5, 0.204, bottom + span * 0.5, 0.069, span, 0.369, cream)
              if (distance < 52 && seed % 3 === 1) {
                wallBox(0, 0.429, bottom + 0.098, 1.61, 0.246, 0.28, 0xad6342, 23)
                for (const n of [-1, 0, 1])
                  rosette(b, ...pt(0.49 * n, 0.448, bottom + 0.198), 0.338, seed + n, 0)
              }
            }
          } else if (slab && high > low + 1.01 && distance < 72) {
            // Built-up roof edges, exposed framing, rain pipes, and clothes
            // on an external drying line like the one in the Rocinha reference.
            const right = len * 0.5 - 0.286
            b.bar(pt(right, 0.14, low), pt(right, 0.14, high), 0.078, 0xa5a59f, 3, false)
            b.bar(pt(right, 0.14, high), pt(right, 0.014, high + 0.14), 0.079, 0xafaea1, 3, false)
            if (distance < 51 && (i + seed) % 5 === 1) {
              const span = Math.min(len - 0.85, 3.77)
              const level = low + Math.min(1.35, high - low - 0.16)
              for (const sign of [-1, 1])
                b.bar(
                  pt(sign * 0.5 * span, 0.037, level + 0.086),
                  pt(sign * 0.5 * span, 0.512, level),
                  0.035,
                  0x495058,
                  3,
                  false,
                )
              b.bar(pt(-0.5 * span, 0.504, level), pt(0.5 * span, 0.504, level), 0.009, 0x2c3532, 3, false)
              const n = Math.floor(span / 0.636)
              for (let j = 0; j < n; j++) {
                const u = (j + 0.5 - n * 0.5) * 0.636
                const h = 0.448 + ((seed >> j) & 3) * 0.088
                skin(
                  u,
                  0.506,
                  level - 0.5 * h,
                  0.542,
                  h,
                  [0x99bccc, 0xe6dccc, 0x436395, 0xc54732, 0x642f43][(seed + 3 * j) % 5],
                  66,
                  (seed + j) % 3,
                )
              }
            }
          }
        }
        const w = Math.min(len - 0.48, 19)
        if (
          roomForProjection &&
          distance < 97 &&
          !balcony &&
          !historic &&
          !shed &&
          len > 6.1 &&
          (school || style === 5 || style === 7) &&
          wallHeight - Math.max(3.82, exposed) > 3.31
        ) {
          // A vertical service bay of cobogós with a deep return on either edge.
          const low = Math.max(3.82, exposed + 0.16),
            height = wallHeight - low - 0.33
          const run = Math.min(2.25, Math.floor(len * 0.8) * 0.25)
          const u = (seed % 2 ? 1 : -1) * (len * 0.5 - run * 0.5 - 0.28)
          screen(u, 0.36, low + height * 0.5, run, height, screenTone, 58, pattern)
          for (const k of [-1, 1])
            wallBox(u + k * run * 0.5, 0.197, low + height * 0.5, 0.096, height + 0.06, 0.411, pier, 23)
        }
        if (
          form === Form.mixed &&
          !school &&
          roomForProjection &&
          style === 10 &&
          wallHeight > 13 &&
          len > 8 &&
          exposed < wallHeight - 0.5
        ) {
          const n = Math.min(14, Math.ceil(w / 1.69))
          const low = Math.max(4.03, exposed + 0.17)
          const high = wallHeight - 0.27
          for (let k = 0; k < n; k++)
            wallBox(((k + 0.5) / n - 0.5) * w, 0.156, (high + low) / 2, 0.136, high - low, 0.429, pier)
        }
        for (
          let h = floor * Math.max(slab && !streetFront ? 1 : 2, Math.ceil((exposed + 0.52) / floor));
          h < wallHeight - 0.15;
          h += floor
        ) {
          if (balcony && roomForProjection) {
            const depth = bars ? 0.701 : form === Form.varanda && seed % 3 === 0 ? 0.927 : 1.11
            wallBox(0, depth * 0.482, h, w, 0.164, depth + 0.08, baseColor)
            if (bars) {
              skin(0, depth, h + 0.49, w, 0.056, 0x333a3a, 3)
              for (let k = -0.5 * w; k < 0.5 * w; k += 0.522)
                skin(k, depth + 0.011, h + 0.528, 0.038, 0.93, 0x303738, 3)
            } else {
              if (form === Form.varanda && seed % 5 < 2) {
                // Solid tiled parapet, clear windscreen, or open painted railing.
                wallBox(0, depth - 0.039, h + 0.299, w, 0.457, 0.092, seed % 2 ? 0xe5e4d7 : 0x608788, 23)
                screen(0, depth, h + 0.734, w, 0.47, 0x344541, 65, 2)
              } else skin(0, depth, h + 0.516, w, 0.864, form === Form.varanda ? 0x337579 : railTone, 2)
              for (let k = -0.5 * w; k < 0.5 * w; k += 2.41)
                skin(k, depth + 0.021, h + 0.541, 0.056, 0.932, 0xb8bebd, 3)
              for (const sign of [-1, 1]) {
                const u = sign * 0.5 * w
                b.quad(
                  pt(u, 0.02, h + 0.082),
                  pt(u, depth, h + 0.082),
                  pt(u, depth, h + 0.96),
                  pt(u, 0.02, h + 0.96),
                  railTone,
                  2,
                )
              }
            }
            wallBox(0, depth, h + 0.986, w, 0.066, 0.076, bars ? 0x303536 : 0xece5d8, 3)
            if (form === Form.varanda && w > 5.4 && distance < 87 && h + floor < wallHeight - 0.1) {
              const run = Math.min(4.2, w * 0.5)
              for (const sign of [-1, 1]) {
                const u = sign * (w * 0.5 - 0.137)
                wallBox(u, depth * 0.382, h + floor * 0.5, 0.128, floor - 0.151, depth * 0.821, 0xeeeade, 23)
              }
              if (seed % 3 === 1)
                wallBox(0, depth * 0.391, h + floor * 0.5, 0.125, floor - 0.164, depth * 0.83, 0xe8e5dd, 23)
              if (distance < 43 && Math.round(h / floor) % 3 === 2) {
                const u = run * 0.417
                b.bar(pt(u, 0.427, h + 0.075), pt(u, 0.427, h + 0.597), 0.049, 0xa6a29c, 3)
                b.bar(pt(u, 0.427, h + 0.597), pt(u, 0.427, h + 0.655), 0.311, 0xa1643e)
              }
            }
            if (f.profile === 15 && distance < 79 && w > 5.1 && h + floor < wallHeight && h < 32) {
              // Timber privacy screens wrap alternating ends of glazed balconies.
              const u = ((seed + Math.round(h / floor / 2)) % 2 ? 1 : -1) * (w * 0.5 - 0.68)
              for (let k = -3; k <= 3; k++)
                wallBox(u + k * 0.151, depth + 0.031, h + floor / 2, 0.067, floor - 0.149, 0.079, 0x805038, 5)
              if (distance < 48 && Math.round(h / floor) % 2 === 0) {
                wallBox(-u, depth - 0.203, h + 0.255, 1.08, 0.332, 0.33, 0xd8cfb9, 23)
                for (const k of [-1, 0, 1])
                  rosette(b, ...pt(-u + 0.314 * k, depth - 0.216, h + 0.403), 0.36, seed + k, 1)
              }
            }
            // Independently varied sun protection without consuming the stream RNG.
            const shade = Math.imul(seed ^ Math.imul(i + 17, 197), Math.round(h / floor) * 2654435761) >>> 24
            if (distance < 85 && w > 3.2 && h + floor < wallHeight - 0.14 && shade < 96) {
              const run = Math.min(w * 0.44, 3.31)
              const u = (shade % 2 ? 1 : -1) * (0.47 * w - run * 0.5)
              const drop = Math.min(floor - 1.23, 0.62 + ((shade >> 1) % 8) * 0.18)
              const y = h + floor - 0.083
              const tone = pattern === 1 ? 0xb68a58 : pattern === 2 ? pier : screenTone
              screen(u, depth - 0.085, y - drop * 0.5, run, drop, tone, 59, pattern)
              wallBox(u, depth - 0.085, y - drop, run + 0.031, 0.057, 0.074, railTone, 3)
            }
            if (rng0() < 0.352 && distance < 95 && w > 4.24) {
              const u = w * (rng0() > 0.5 ? 0.314 : -0.314)
              wallBox(u, depth - 0.243, h + 0.268, 1.13, 0.355, 0.324, 0xb47652)
              for (const k of [-0.344, 0, 0.344]) {
                const size = 0.271 + rng0() * 0.259
                skin(u + k, depth - 0.201, h + 0.44 + size * 0.47, 0.582, size, k ? 0x4a6c36 : 0x758445, 26)
              }
            }
          } else if (style !== 10) {
            wallBox(0, 0.05, h, len - 0.078, 0.102, 0.135, pier)
            if (rng0() > 0.696 && roomForProjection && distance < 98 && len > 5.9) {
              const u = len * 0.266
              wallBox(u, 0.219, h - 0.555, 0.868, 0.535, 0.418, 0xc3c1aa, 24)
              skin(u, 0.444, h - 0.555, 0.846, 0.507, 0xd1d2bf, 60)
              if (distance < 54) {
                for (const leg of [-0.277, 0.277])
                  wallBox(u + leg, 0.211, h - 0.851, 0.061, 0.061, 0.456, 0x434a4b, 3)
                wallBox(u + 0.468, 0.081, h - 0.335, 0.044, 0.65, 0.091, 0xd9d7c9)
                wallBox(u + 0.422, 0.081, h - 0.646, 0.118, 0.048, 0.089, 0xd9d7c9)
              }
            }
          }
        }
      }
    }
  }
}
