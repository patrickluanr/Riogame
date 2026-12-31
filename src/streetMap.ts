import { deckY, landmarkFloor, onPier } from './landmarkSites'
import type { Step } from './utilities'
import { type Body, type Contact, overlaps, touches, crosses, boxContact, circleContact } from './collision'
import { bound, closest } from './roads'
import {
  type Strip,
  type Grade,
  Bucket,
  roadIndex,
  roadHeight,
  locate,
  walkWidth,
  waterfront,
  parkingWidth,
  parkingLip,
} from './surface'
import type { XYZ } from './mesh'
export type Footprint = {
  landmark?: boolean
  profile?: number
  facade?: number
  eave?: number
  x: number
  z: number
  h: number
  y: number
  v: number[]
  holes: number[][]
  radius: number
}

// Shared spatial queries for streaming, obstacle placement and simulation.
export abstract class StreetMap {
  abstract terrain(x: number, z: number): number
  hasTunnels = false
  profiles: Strip[] = []
  obstacles: Footprint[] = []
  fixed: XYZ[] = []
  protected grade?: Grade
  protected index = new Bucket<Strip>()
  private buildings = new Bucket<Footprint>()
  bodies: Body[] = []
  readonly wrecks = new Map<Body, number>()
  private solids = new Bucket<Body>()
  protected steps = new Bucket<Step>(4)
  private fixtures = new Bucket<XYZ>()
  protected bind(
    segments: Strip[],
    g: Grade,
    buildings: Footprint[],
    fixed: XYZ[] = [],
    bodies: Body[] = [],
    steps: Step[] = [],
  ) {
    this.setSteps(steps)
    this.profiles = segments
    this.hasTunnels = segments.some((s) => s.road.kind === -1)
    this.grade = g
    this.index = roadIndex(segments)
    this.obstacles = buildings
    this.buildings = new Bucket()
    for (const f of buildings) {
      const m = f.radius + 5
      this.buildings.add(f, f.x - m, f.z - m, f.x + m, f.z + m)
    }
    this.bodies = []
    this.solids = new Bucket()
    for (const a of bodies) this.registerBody(a)
    this.fixed = []
    this.fixtures = new Bucket()
    for (const [x, z, r] of fixed) this.register(x, z, r)
  }
  protected registerBody(a: Body) {
    this.bodies.push(a)
    const reach = 6 + Math.hypot(a.halfWidth, a.halfLength)
    this.solids.add(a, a.x - reach, a.z - reach, a.x + reach, a.z + reach)
  }
  vehicleBlocked(a: Body, contact?: Contact, height?: number) {
    const { x, z } = a
    for (const b of this.solids.near(x, z))
      if (contact ? boxContact(a, b, contact) : overlaps(a, b)) return true
    for (const [u, v, r] of this.fixtures.near(x, z))
      if (contact ? circleContact(a, u, v, r, contact) : touches(a, u, v, r)) return true
    for (const [b, y] of this.wrecks)
      if ((height === undefined || Math.abs(y - height) < 1.6) &&
        (contact ? boxContact(a, b, contact) : overlaps(a, b))) return true
    const reach = Math.hypot(a.halfWidth, a.halfLength)
    for (const f of this.buildings.near(x, z)) {
      if ((f.x - x) ** 2 + (f.z - z) ** 2 > (reach + f.radius) ** 2) continue
      if (crosses(a, f.v, contact)) return true
      for (const hole of f.holes) if (crosses(a, hole, contact)) return true
    }
    return !!this.buildingAt(x, z, 0)
  }
  protected open(x: number, z: number, r: number) {
    for (const [b, y] of this.wrecks)
      if (touches(b, x, z, r) && Math.abs(y - this.terrain(x, z)) < 1.6) return false
    for (const a of this.solids.near(x, z)) if (touches(a, x, z, r)) return false
    for (const [u, v, d] of this.fixtures.near(x, z))
      if ((u - x) ** 2 + (v - z) ** 2 < (d + r) ** 2) return false
    return true
  }
  protected register(x: number, z: number, r: number) {
    const f: [number, number, number] = [x, z, r]
    this.fixed.push(f)
    const d = 6 + r
    this.fixtures.add(f, x - d, z - d, x + d, z + d)
  }
  protected setSteps(steps: Step[]) {
    this.steps = new Bucket<Step>(4)
    for (const s of steps) this.steps.add(s, s[0] - 2.5, s[1] - 2.5, s[0] + 2.5, s[1] + 2.5)
  }
  trackHeight(s: Strip, x: number, z: number) {
    return roadHeight(this.grade!, s, x, z, closest(s, x, z).t)
  }
  spawnHeight(x: number, z: number, id: number) {
    let best = Infinity,
      h
    for (const s of this.index.near(x, z))
      if (s.road.id === id) {
        const p = closest(s, x, z)
        if (p.dist < best) {
          best = p.dist
          h = roadHeight(this.grade!, s, x, z, p.t)
        }
      }
    return h
  }
  locate(x: number, z: number, car: boolean, reference = NaN) {
    const p = locate(this.grade!, this.index, x, z, car, reference)
    // The projected footprint of a suspended span is traversable underneath.
    // A hillside above a tunnel should likewise keep its natural surface.
    if (p.nearest?.road.kind && Number.isFinite(reference) && Math.abs(reference - p.ground) > 1.65) {
      const terrain = this.terrain(x, z)
      if (Math.abs(terrain - reference) + 0.5 < Math.abs(p.ground - reference)) {
        p.ground = terrain
        p.nearest = undefined
        p.name = ''
        p.off = p.d = Infinity
        return p
      }
    }
    const side = p.nearest ? (z - p.nearest.b) * p.nearest.dx - (x - p.nearest.a) * p.nearest.dz : 0
    const width = p.nearest ? walkWidth(p.nearest, side) : 0
    const edge = width && side < 0 && p.nearest && waterfront(p.nearest) ? parkingWidth + parkingLip : width
    if (!p.nearest || p.off > edge + 0.01) p.ground = this.terrain(x, z)
    if (!car && !p.nearest?.road.kind)
      for (const [u, v, h, dx, dz, l, w] of this.steps.near(x, z)) {
        if (Math.abs((x - u) * dx + (z - v) * dz) <= l + 0.0001 && Math.abs((z - v) * dx - (x - u) * dz) <= w)
          p.ground = Math.max(p.ground, h)
      }
    if (onPier(x, z)) p.ground = deckY
    else if (!car) p.ground = landmarkFloor(x,z,p.ground)
    return p
  }
  buildingAt(x: number, z: number, margin: number, except?: Footprint, minimumTop = -Infinity) {
    for (const f of this.buildings.near(x, z)) {
      if (
        f === except ||
        f.y + f.h < minimumTop ||
        Math.abs(x - f.x) > f.radius + margin ||
        Math.abs(z - f.z) > f.radius + margin
      )
        continue
      let inside = false
      for (const pts of [f.v, ...f.holes]) {
        for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
          const x1 = pts[j],
            z1 = pts[j + 1],
            dx = pts[i] - x1,
            dz = pts[i + 1] - z1
          if (z1 > z !== pts[i + 1] > z && x < (dx * (z - z1)) / dz + x1) inside = !inside
          const t = bound(((x - x1) * dx + (z - z1) * dz) / (dx * dx + dz * dz + 0.000001), 0, 1)
          if ((x - x1 - t * dx) ** 2 + (z - z1 - t * dz) ** 2 < margin * margin) return f
        }
      }
      if (inside) return f
    }
  }
  blocked(x: number, z: number, margin: number) {
    return !this.open(x, z, margin) || !!this.buildingAt(x, z, margin)
  }
}
