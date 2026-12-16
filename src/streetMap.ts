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
} from './surface'
import type { XYZ } from './mesh'
export type Footprint = {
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
  private fixtures = new Bucket<XYZ>()
  protected bind(segments: Strip[], g: Grade, buildings: Footprint[], fixed: XYZ[] = []) {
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
    this.fixed = []
    this.fixtures = new Bucket()
    for (const [x, z, r] of fixed) this.register(x, z, r)
  }
  protected open(x: number, z: number, r: number) {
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
    const edge = p.nearest && waterfront(p.nearest) ? 2.83 : p.nearest ? walkWidth(p.nearest) : 0
    if (!p.nearest || p.off > edge + 0.01) p.ground = this.terrain(x, z)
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
