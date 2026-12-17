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
  private pendingReject?: (err: unknown) => void
  private pendingTimer?: ReturnType<typeof setTimeout>
  private worker?: Worker
  // Consecutive respawns since the last successful build, the pending
  // backoff timer, and the earliest time an exhausted worker may be
  // retried by an explicit refresh().
  private respawns = 0
  private respawnTimer?: ReturnType<typeof setTimeout>
  private respawnAfter = 0
  // Watchdog: a build that has not replied in 75 s is treated as a hung
  // worker. Normal builds are well under a second, but a cold build may
  // wait on catalogue fetches whose retry bound alone is ~46 s
  // (3 x 15 s timeouts + backoff in data.ts), so the watchdog must sit
  // above that or it kills slow-but-progressing builds and the respawn
  // restarts them cold forever. The worker is terminated and respawned
  // (bounded, below) so a later refresh starts from a clean slate; its
  // caches are reconstructible and the previous scene stays live.
  private static readonly buildTimeoutMs = 75_000
  // Respawn discipline: at most 5 consecutive respawns without a
  // successful build, backing off 1 s, 2 s, 4 s, 8 s, 16 s (30 s cap).
  // A worker chunk that fails to load (stale cache, 404, CSP) errors on
  // every spawn; without this cap that is an unbounded respawn loop
  // hammering network/CPU for the page lifetime, even while idle. After
  // exhaustion the worker stays dead for a 30 s cooldown, then the next
  // explicit refresh() may try again with a fresh budget. A successful
  // build resets the counter.
  private static readonly maxRespawns = 5
  private static readonly respawnCooldownMs = 30_000
  private spawnWorker() {
    try {
      const worker = new Worker(new URL('./paving.worker.ts', import.meta.url), { type: 'module' })
      worker.onerror = (e) => this.workerDied(worker, e.message)
      worker.onmessageerror = () => this.workerDied(worker, 'message error')
      this.worker = worker
      return worker
    } catch (err) {
      // Synchronous construction failure counts against the same
      // bounded respawn budget; it must not escape into refresh()
      // callers or retry at frame rate.
      this.worker = undefined
      this.scheduleRespawn(err instanceof Error ? err.message : String(err))
      return undefined
    }
  }
  private scheduleRespawn(why: string) {
    if (this.respawns >= Avenue.maxRespawns) {
      this.respawnAfter = Date.now() + Avenue.respawnCooldownMs
      console.warn('paving worker respawn budget exhausted; cooling down:', why)
      return
    }
    const delay = Math.min(1000 * 2 ** this.respawns, 30_000)
    this.respawns++
    this.respawnTimer = setTimeout(() => {
      this.respawnTimer = undefined
      if (!this.worker) this.spawnWorker()
    }, delay)
  }
  // Worker death/timeout: terminate, reject any in-flight build
  // (refresh's finally clears busy, previous scene stays live), and
  // schedule a bounded-backoff respawn. Events from an
  // already-replaced worker are ignored.
  private workerDied(worker: Worker, why: string) {
    if (worker !== this.worker) return
    console.warn('paving worker failed:', why)
    worker.terminate()
    this.worker = undefined
    if (this.pendingTimer) clearTimeout(this.pendingTimer)
    this.pendingTimer = undefined
    const reject = this.pendingReject
    this.pendingReject = undefined
    this.busy = false
    reject?.(new Error(why))
    this.scheduleRespawn(why)
  }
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
    this.worker = this.spawnWorker()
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
    if (!this.worker) {
      // Dead worker: a backoff respawn is already scheduled, or the
      // respawn budget is exhausted and cooling down. Callers re-ask
      // every frame, so dropping is fine; once the cooldown has passed
      // this explicit refresh retries with a fresh budget.
      if (this.respawnTimer || Date.now() < this.respawnAfter) return
      this.respawns = 0
      this.respawnAfter = 0
      this.spawnWorker()
      if (!this.worker) return
    }
    this.busy = true
    const version = this.version
    try {
      const cells: import('./streetscape').CellRef[] = []
      for (const { x: u, z: v, id, canBuild } of this.city.cells.values())
        if (Math.abs(u + 1000 - x) < 1520 && Math.abs(v + 1000 - z) < 1520)
          cells.push({ x: u, z: v, id, canBuild })
      const worker = this.worker!
      const tile = await new Promise<RoadTile>((ok, bad) => {
        this.pendingReject = bad
        this.pendingTimer = setTimeout(
          () => this.workerDied(worker, `build timed out after ${Avenue.buildTimeoutMs} ms`),
          Avenue.buildTimeoutMs,
        )
        worker.onmessage = (e) => {
          // A reply from a terminated/replaced worker must never settle
          // a build it no longer owns.
          if (worker !== this.worker) return
          if (this.pendingTimer) clearTimeout(this.pendingTimer)
          this.pendingTimer = undefined
          this.pendingReject = undefined
          if (e.data.error) bad(e.data.error)
          else ok(e.data)
        }
        worker.postMessage({ x, z, cells })
      })
      this.respawns = 0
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
      if (this.pendingTimer) clearTimeout(this.pendingTimer)
      this.pendingTimer = undefined
      this.pendingReject = undefined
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
