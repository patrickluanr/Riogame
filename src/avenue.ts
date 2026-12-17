// Main-thread host for the near-field street scene. refresh() asks
// paving.worker.ts to build a RoadTile around a point and rebuild()
// swaps it in atomically; reset() invalidates an in-flight tile.
import { type Court, type Facility, courtPaint } from './espacos'
import { Traffic } from './traffic'
import * as T from 'three'
import type { City } from './city'
import { attach, type XYZ } from './mesh'
import { Roads } from './roads'
import { Parking } from './vehicle'
import { Nursery } from './trees'
import { physical, writeSigns, writeShops } from './physical'
import { type Strip } from './surface'
import { StreetMap } from './streetMap'
import type { RoadTile } from './paving.worker'
import { mapSize, paintMask } from './streetMask'
export class Avenue extends StreetMap {
  terrain(x: number, z: number) {
    return this.city.ground(x, z)
  }
  root = new T.Group()
  trees = new T.Group()
  cityDetail = new T.Group()
  roads = new Roads()
  material: T.ShaderMaterial
  pavement: T.ShaderMaterial
  nursery: Nursery
  lights: XYZ[] = []
  windows: XYZ[] = []
  private lastShopNames = ''
  private lastSigns = ''
  private bitmap?: ImageBitmap
  cuts: T.Texture<HTMLCanvasElement | ImageBitmap>
  ctx: CanvasRenderingContext2D
  center = new T.Vector2(Infinity, Infinity)
  last = new T.Vector2(Infinity, Infinity)
  courts: Court[] = []
  amenities: Facility[] = []
  coastal = true
  ready = false
  busy = false
  traffic: Traffic
  private parking: Parking
  private version = 0
  private worker = new Worker(new URL('./paving.worker.ts', import.meta.url), { type: 'module' })
  constructor(public city: City) {
    super()
    this.material = physical(city.shared)
    this.pavement = physical(city.shared, true)
    this.nursery = new Nursery(this.material)
    this.parking = new Parking(this.material)
    this.traffic = new Traffic(this, this.parking)
    this.city.root.add(this.root, this.cityDetail, this.trees)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = mapSize
    this.ctx = canvas.getContext('2d')!
    this.cuts = new T.CanvasTexture(canvas)
    this.cuts.flipY = false
    this.cuts.generateMipmaps = false
    this.cuts.minFilter = T.LinearFilter
    city.shared.cutMap.value = this.cuts
  }
  visibility(value: boolean) {
    this.root.visible = value && this.city.roads
    this.traffic.root.visible = this.ready && this.root.visible && this.traffic.enabled
    this.trees.visible = value && this.trees.userData.on !== false
    this.cityDetail.visible = value && this.city.blocks.visible
    this.city.shared.cut.value.z = this.root.visible && this.ready ? 798 : 0
  }
  // One build at a time: requests while busy or within 68 m of the
  // current centre are dropped, not queued (callers re-ask every frame).
  // A reset() during the await makes the reply stale - its bitmap is
  // closed and nothing swaps. On failure the previous scene stays live
  // and centre is unchanged, so a later refresh retries.
  async refresh(x: number, z: number) {
    if (this.busy || Math.hypot(x - this.center.x, z - this.center.y) < 68) return
    this.busy = true
    const version = this.version
    try {
      const cells: import('./streetscape').CellRef[] = []
      for (const { x: u, z: v, id, canBuild } of this.city.cells.values())
        if (Math.abs(u + 1000 - x) < 1520 && Math.abs(v + 1000 - z) < 1520)
          cells.push({ x: u, z: v, id, canBuild })
      const tile = await new Promise<RoadTile>((ok, bad) => {
        this.worker.onmessage = (e) => (e.data.error ? bad(e.data.error) : ok(e.data))
        this.worker.onerror = (e) => bad(e.message)
        this.worker.postMessage({ x, z, cells })
      })
      if (this.version !== version) {
        tile.bitmap?.close()
        return
      }
      this.rebuild(tile, x, z)
      this.center.set(x, z)
      this.ready = true
      this.city.changed = true
    } catch (err) {
      console.warn(err)
    } finally {
      this.busy = false
    }
  }
  reset() {
    this.version++
    this.center.set(Infinity, Infinity)
    this.ready = false
  }
  private clear() {
    for (const group of [this.root, this.cityDetail, this.trees]) {
      for (const obj of group.children) {
        if (obj instanceof T.InstancedMesh) obj.dispose()
        else if (obj instanceof T.Mesh) obj.geometry.dispose()
      }
      group.clear()
    }
  }

  rebuild({ segments, g, geo, scene, coastal, cuts, bitmap }: RoadTile, x: number, z: number) {
    // Swap collision, textures and geometry in the same animation frame. All
    // clipping, placement, facade modelling and triangle sorting is complete.
    // Order matters: clear() disposes the old groups before attach() adds
    // the new ranges; bind() swaps collision before traffic.seed() tests
    // blocked(); parking.add() must precede parking.emit(root); the cut
    // texture image and centre update with the geometry, not before it.
    this.clear()
    this.coastal = coastal
    this.lights = scene.lights
    this.windows = scene.windows
    const text = JSON.stringify(scene.names),
      signage = JSON.stringify(scene.signs)
    if (text !== this.lastShopNames) writeShops(this.material.uniforms.localShops.value, scene.names)
    if (signage !== this.lastSigns) writeSigns(this.material.uniforms.streetAtlas.value, scene.signs)
    this.lastShopNames = text
    this.lastSigns = signage
    this.bind(segments, g, scene.obstacles, scene.fixed, scene.bodies, scene.steps)
    this.courts = scene.courts
    this.amenities = scene.amenities
    const table = this.city.shared.fieldFrames.value as Float32Array
    table.fill(0)
    for (const [i, row] of scene.courts.entries()) {
      const [px, pz, angle, l, w, sport] = row
      table.set([px, pz, Math.cos(angle), Math.sin(angle), l, w, sport, courtPaint(row)], i * 8)
    }
    this.bitmap?.close()
    this.bitmap = bitmap
    if (bitmap) this.cuts.image = bitmap
    else {
      paintMask(this.ctx, x, z, segments, cuts, scene.courts)
      this.cuts.image = this.ctx.canvas
    }
    for (const car of scene.parked) this.parking.add(...car)
    this.nursery.plant(scene.trees, x, z, this.trees)
    this.parking.emit(this.root)
    this.traffic.seed(segments, x, z)
    this.cuts.needsUpdate = true
    this.city.shared.cut.value.set(x, z, 798)

    attach(geo, this.pavement, this.root, true)
    attach(scene.props, this.material, this.root)
    attach(scene.facades, this.material, this.cityDetail)
  }
}
