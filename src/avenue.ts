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
import { Grass } from './grass'
import { Nursery } from './trees'
import { yieldFrame } from './data'
import { physical, writeSigns, writeShops } from './physical'
import { StreetMap } from './streetMap'
import { lightSize, probeSize } from './streetLight'
import type { RoadTile } from './paving.worker'
import { mapSize, paintMask } from './streetMask'
export class Avenue extends StreetMap {
  terrain(x: number, z: number) {
    return this.city.ground(x, z)
  }
  grass: Grass
  root = new T.Group()
  trees = new T.Group()
  cityDetail = new T.Group()
  roads = new Roads()
  material: T.ShaderMaterial
  pavement: T.ShaderMaterial
  nursery: Nursery
  lights: XYZ[] = []
  light?: RoadTile['light']
  private lastShopKey = ''
  private lastSignKey = ''
  // Ping-pong mask canvases: paintMask runs into the staging canvas
  // during sliced preparation; the live cut texture only swaps to it in
  // the final synchronous swap, then the old canvas becomes staging.
  private maskStaging = document.createElement('canvas')
  private maskStagingCtx: CanvasRenderingContext2D
  // Old/staging geometry awaiting disposal, drained a slice per frame
  // after the swap so buffer deletion never hitches the swap frame.
  private disposeQueue: T.Object3D[] = []
  private disposeAt = 0
  private disposing = false
  private cellList: { x: number; z: number; id: number; canBuild: boolean }[] = []
  private bitmap?: ImageBitmap
  cuts: T.Texture<HTMLCanvasElement | ImageBitmap>
  ctx: CanvasRenderingContext2D
  center = new T.Vector2(Infinity, Infinity)
  last = new T.Vector2(Infinity, Infinity)
  courts: Court[] = []
  portals: import('./metroPlan').Portal[] = []
  amenities: Facility[] = []
  propMesh?: { packet: RoadTile['scene']['props']; parts: RoadTile['scene']['propParts']; index: T.BufferAttribute }
  onPropsChanged?: () => void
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
  // already-replaced worker are ignored. busy is deliberately NOT
  // cleared here: death can arrive after the reply, during
  // rebuild()'s sliced preparation, and clearing busy then would
  // admit a second concurrent rebuild mutating the same staging
  // state. With a build pending, the reject unwinds refresh() and
  // its finally clears busy; without one, the running refresh owns
  // busy until it finishes.
  private workerDied(worker: Worker, why: string) {
    if (worker !== this.worker) return
    console.warn('paving worker failed:', why)
    worker.terminate()
    this.worker = undefined
    if (this.pendingTimer) clearTimeout(this.pendingTimer)
    this.pendingTimer = undefined
    const reject = this.pendingReject
    this.pendingReject = undefined
    reject?.(new Error(why))
    this.scheduleRespawn(why)
  }
  constructor(public city: City) {
    super()
    this.material = physical(city.shared)
    this.pavement = physical(city.shared, true)
    this.nursery = new Nursery(this.material)
    this.grass = new Grass(city)
    city.root.add(this.grass.mesh, this.grass.blades)
    this.parking = new Parking(this.material)
    this.traffic = new Traffic(this, this.parking)
    this.city.root.add(this.root, this.cityDetail, this.trees)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = mapSize
    this.ctx = canvas.getContext('2d')!
    this.maskStaging.width = this.maskStaging.height = mapSize
    this.maskStagingCtx = this.maskStaging.getContext('2d')!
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
      // Cell objects are created once in City.init and mutated in place
      // (canBuild can clear on error), so cache the object list and read
      // fields live instead of allocating a Map iterator per refresh.
      if (this.cellList.length !== this.city.cells.size) this.cellList = [...this.city.cells.values()]
      for (const { x: u, z: v, id, canBuild } of this.cellList)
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
      if (!(await this.rebuild(tile, x, z, version))) return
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
  private drainDisposal() {
    if (this.disposing || this.disposeAt >= this.disposeQueue.length) return
    this.disposing = true
    void (async () => {
      try {
        while (this.disposeAt < this.disposeQueue.length) {
          const start = performance.now()
          while (this.disposeAt < this.disposeQueue.length && performance.now() - start < 2) {
            const obj = this.disposeQueue[this.disposeAt++]!
            // One bad dispose must not strand the queue: disposing
            // stuck true would retain every later generation.
            try {
              if (obj instanceof T.InstancedMesh) obj.dispose()
              else if (obj instanceof T.Mesh) obj.geometry.dispose()
            } catch (err) {
              console.warn('disposal failed:', err)
            }
          }
          if (this.disposeAt < this.disposeQueue.length) await yieldFrame()
        }
      } finally {
        this.disposing = false
        if (this.disposeAt >= this.disposeQueue.length) {
          this.disposeQueue.length = 0
          this.disposeAt = 0
        } else this.drainDisposal()
      }
    })()
  }

  // Time-sliced preparation + prewarm, atomic swap. Expensive
  // main-thread work (geometry attach into staging groups, tree
  // planting, parked-car instancing, mask painting) runs in slices
  // across frames while the previous neighbourhood stays fully live
  // - geometry, collision, atlases and cut texture untouched. Staging
  // children then prewarm their GPU buffers/textures sliced under a
  // zero-draw hook (see below), and only then does the final
  // synchronous swap run: retire old children, restore staging
  // materials, repoint texture entries, bind collision, traffic
  // seed. The player therefore never sees a half-built tile,
  // half-swapped collision, or new props before breakables re-hide
  // broken ones. A reset() during preparation/prewarm (version
  // change) aborts before the swap: staging is disposed, parking
  // cleared, bitmap closed, and the old scene remains. Returns
  // false when aborted.
  private async rebuild(
    { segments, g, geo, scene, light, coastal, cuts, bitmap }: RoadTile,
    x: number,
    z: number,
    version: number,
  ): Promise<boolean> {
    const stagingRoot = new T.Group(),
      stagingDetail = new T.Group(),
      stagingTrees = new T.Group()
    // Parking arrays are empty after emit(); clear defensively so an
    // aborted preparation can never leak cars into the next tile.
    for (const cars of this.parking.parked) cars.length = 0
    const steps: (() => void)[] = []
    if (!bitmap) steps.push(() => paintMask(this.maskStagingCtx, x, z, segments, cuts, scene.courts, scene.lots, scene.bays))
    steps.push(() => attach(geo, this.pavement, stagingRoot, true))
    let propIndex: T.BufferAttribute | undefined
    steps.push(() => {
      propIndex = attach(scene.props, this.material, stagingRoot)
      propIndex?.setUsage(T.DynamicDrawUsage)
    })
    steps.push(() => attach(scene.facades, this.material, stagingDetail))
    for (let i = 0; i < scene.parked.length; i += 96) {
      const from = i,
        to = Math.min(scene.parked.length, i + 96)
      steps.push(() => {
        for (let j = from; j < to; j++) this.parking.add(...scene.parked[j])
      })
    }
    steps.push(() => this.parking.emit(stagingRoot))
    const planting = this.nursery.plantSteps(scene.trees, x, z, stagingTrees)
    const plantStep = () => {
      // Drain the planting generator under its own sub-budget; requeue
      // while it has more batches. Placement is per-position seeded, so
      // slicing cannot change the result.
      const start = performance.now()
      let next = planting.next()
      while (!next.done && performance.now() - start < 4) next = planting.next()
      if (!next.done) steps.push(plantStep)
    }
    steps.push(plantStep)
    // Abandon preparation without touching the live scene: close the
    // bitmap, clear partially-filled parking, queue staging geometry
    // for sliced disposal. Used by the reset-abort paths and by the
    // exception path (a throwing step must not leak staging buffers
    // or leave parking/bitmap dangling into the next tile).
    const discard = () => {
      bitmap?.close()
      for (const cars of this.parking.parked) cars.length = 0
      for (const group of [stagingRoot, stagingDetail, stagingTrees])
        for (const child of group.children) this.disposeQueue.push(child)
      this.drainDisposal()
    }
    let sliceStart = performance.now()
    try {
      for (let i = 0; i < steps.length; i++) {
        if (this.version !== version) {
          discard()
          return false
        }
        steps[i]()
        if (i + 1 < steps.length && performance.now() - sliceStart > 2.5) {
          await yieldFrame()
          sliceStart = performance.now()
        }
      }
    } catch (err) {
      discard()
      throw err
    }
    if (this.version !== version) {
      discard()
      return false
    }
    // Sliced prewarm, then atomic swap + bind. A54 log: the swap
    // frame uploaded every staging buffer at once (road + props +
    // facades + parking + trees, several MB) plus atlas repaints and
    // traffic seed - a guaranteed hitch every 68 m of driving (~2 s
    // at 130 km/h). The first sliced attempt cleared the old groups
    // and added the new children visibly before bind(), which left
    // the OLD collision standing invisibly (invisible walls) and
    // showed new props before breakables could re-hide broken ones
    // (resurrected posts). Now the old neighbourhood stays fully
    // live - visuals, collision, cut texture, atlases, lights,
    // courts, amenities - while staging children are added to the
    // live groups under a per-frame upload budget with a zero-draw
    // prewarm hook: onBeforeRender sets geometry.drawRange.count=0
    // (onAfterRender restores it), so every pass (main, shadow
    // override, wet) still runs setProgram + bindingStates.setup -
    // uploading attributes, instance buffers and sampler textures -
    // but rasterises nothing and writes no colour/depth/shadow.
    // renderer.compile() alone would NOT do this: it only prepares
    // materials, never geometry buffers. Atlas/cut replacements are
    // painted into staging textures and referenced only by prewarm
    // material clones, so their uploads also happen sliced and the
    // live signs/mask never change early; the shared uniform entries
    // are repointed (mutate .value, per the shared-uniforms
    // invariant) in the same synchronous block that retires the old
    // children, restores staging materials/hooks and bind()s the new
    // collision - no frame can observe a mix. A reset() or throw
    // mid-prewarm removes/disposes staging and leaves the old scene
    // untouched; bind never runs.
    const liveGroups = [this.root, this.cityDetail, this.trees] as const
    const oldChildren = liveGroups.map((group) => [...group.children])
    const pending: [T.Object3D, T.Group][] = []
    for (const [staging, live] of [
      [stagingRoot, this.root],
      [stagingDetail, this.cityDetail],
      [stagingTrees, this.trees],
    ] as const) {
      for (const child of staging.children) pending.push([child, live])
      staging.children.length = 0
    }
    const stagingTextures: T.Texture[] = []
    const ranges = new Map<T.Object3D, number>()
    let committed = false
    const abort = () => {
      bitmap?.close()
      for (const [child, live] of pending) {
        const range = ranges.get(child)
        if (range !== undefined) (child as T.Mesh).geometry.drawRange.count = range
        const at = live.children.indexOf(child)
        if (at >= 0) live.children.splice(at, 1)
        this.disposeQueue.push(child)
      }
      for (const tex of stagingTextures) tex.dispose()
      this.drainDisposal()
    }
    try {
      // Staging atlas/cut textures, painted in their own slices so
      // canvas paint never shares a frame with buffer uploads.
      let shopTex: T.CanvasTexture | undefined
      let signTex: T.CanvasTexture | undefined
      if (scene.namesKey !== this.lastShopKey) {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 1536
        // writeShops paints only the rows it is given and returns
        // early on an empty list; start from a copy of the live
        // canvas so untouched rows match the old in-place repaint.
        canvas
          .getContext('2d')!
          .drawImage(this.material.uniforms.localShops.value.image, 0, 0)
        shopTex = new T.CanvasTexture(canvas)
        shopTex.anisotropy = 8
        stagingTextures.push(shopTex)
        writeShops(shopTex, scene.names)
        await yieldFrame()
        if (this.version !== version) {
          abort()
          return false
        }
      }
      if (scene.signsKey !== this.lastSignKey) {
        const canvas = document.createElement('canvas')
        canvas.width = 1024
        canvas.height = 2048
        signTex = new T.CanvasTexture(canvas)
        signTex.anisotropy = 8
        stagingTextures.push(signTex)
        // Fresh texture: writeSigns paints the regulatory plates
        // into the bottom quarter itself (userData.plates unset).
        writeSigns(signTex, scene.signs, scene.captions)
        await yieldFrame()
        if (this.version !== version) {
          abort()
          return false
        }
      }
      const cutTex = new T.CanvasTexture(bitmap ?? this.maskStaging)
      cutTex.flipY = false
      cutTex.generateMipmaps = false
      cutTex.minFilter = T.LinearFilter
      const lightTex = new T.DataTexture(light.pixels, lightSize, lightSize)
      lightTex.minFilter = lightTex.magFilter = T.LinearFilter
      lightTex.needsUpdate = true
      const probeTex = new T.DataTexture(light.probe, probeSize, 2 * probeSize)
      probeTex.minFilter = probeTex.magFilter = T.LinearFilter
      probeTex.needsUpdate = true
      stagingTextures.push(cutTex, lightTex, probeTex)
      // Prewarm clones for the two physical materials: identical
      // shaders/defines (program-cache hit), shared uniform entries
      // except the staging textures, so a zero-draw pass uploads
      // those textures without touching the live ones. Trees keep
      // their material (the shadow pass swaps it by identity).
      const prewarm = new Map<T.Material, T.ShaderMaterial>()
      for (const src of [this.material, this.pavement]) {
        const clone = new T.ShaderMaterial({
          defines: { ...src.defines },
          uniforms: {
            ...src.uniforms,
            ...(shopTex ? { localShops: { value: shopTex } } : {}),
            ...(signTex ? { streetAtlas: { value: signTex } } : {}),
            cityLight: { value: lightTex },
            urbanProbe: { value: probeTex },
            cutMap: { value: cutTex },
          },
          vertexShader: src.vertexShader,
          fragmentShader: src.fragmentShader,
          side: T.DoubleSide,
        })
        prewarm.set(src, clone)
      }
      const seen = new Set<object>()
      const costs = new Map<T.Object3D, number>()
      const childCost = (child: T.Object3D) => {
        const hit = costs.get(child)
        if (hit !== undefined) return hit
        let cost = 0
        const mesh = child as T.Mesh
        const geo = mesh.geometry as T.BufferGeometry | undefined
        if (geo) {
          for (const attr of Object.values(geo.attributes))
            if (!seen.has(attr.array)) {
              seen.add(attr.array)
              cost += attr.array.byteLength
            }
          const ix = geo.index
          if (ix && !seen.has(ix.array)) {
            seen.add(ix.array)
            cost += ix.array.byteLength
          }
          if (child instanceof T.InstancedMesh) {
            cost += child.instanceMatrix.array.byteLength
            if (child.instanceColor) cost += child.instanceColor.array.byteLength
          }
        }
        costs.set(child, cost)
        return cost
      }
      const originals = new Map<T.Object3D, T.Material>()
      let at = 0
      while (at < pending.length) {
        if (this.version !== version) {
          abort()
          return false
        }
        const start = performance.now()
        let bytes = 0
        while (at < pending.length) {
          const [child, live] = pending[at]
          const cost = childCost(child)
          if (bytes && (bytes + cost > 700_000 || performance.now() - start > 2.5)) break
          bytes += cost
          const mesh = child as T.Mesh
          if (mesh.isMesh) {
            originals.set(child, mesh.material as T.Material)
            const clone = prewarm.get(mesh.material as T.Material)
            if (clone) mesh.material = clone
            const geo = mesh.geometry
            const range = geo.drawRange.count
            ranges.set(child, range)
            child.onBeforeRender = () => {
              geo.drawRange.count = 0
            }
            child.onAfterRender = () => {
              geo.drawRange.count = range
            }
          }
          child.parent = live
          live.children.push(child)
          at++
        }
        // Force a redraw so this slice actually prewarms even with a
        // stationary camera (render-on-demand would otherwise skip
        // the frame and defer every upload to the swap).
        this.city.changed = true
        if (at < pending.length) await yieldFrame()
      }
      // One last frame with every staging child present, so the
      // final slice prewarms before the swap instead of in it.
      await yieldFrame()
      if (this.version !== version) {
        abort()
        return false
      }
      committed = true
      // Atomic swap + bind: no awaits below. Retire old children,
      // restore staging materials/hooks/visibility, repoint the
      // shared texture entries, then bind collision so breakables'
      // fixed-identity signal and traffic.seed() see the new tile
      // with its final visuals already in place.
      for (let i = 0; i < liveGroups.length; i++) {
        const group = liveGroups[i]
        const old = new Set(oldChildren[i])
        group.children = group.children.filter((child) => !old.has(child))
        for (const child of oldChildren[i]) this.disposeQueue.push(child)
      }
      this.drainDisposal()
      for (const [child] of pending) {
        const mesh = child as T.Mesh
        const original = originals.get(child)
        if (mesh.isMesh && original) mesh.material = original
        const range = ranges.get(child)
        if (range !== undefined) mesh.geometry.drawRange.count = range
        child.onBeforeRender = () => {}
        child.onAfterRender = () => {}
        child.visible = true
      }
      for (const clone of prewarm.values()) clone.dispose()
      if (shopTex) {
        const entry = this.material.uniforms.localShops
        ;(entry.value as T.Texture).dispose()
        entry.value = shopTex
        this.lastShopKey = scene.namesKey
      }
      if (signTex) {
        const entry = this.material.uniforms.streetAtlas
        ;(entry.value as T.Texture).dispose()
        entry.value = signTex
        this.lastSignKey = scene.signsKey
      }
      this.coastal = coastal
      this.lights = scene.lights
      this.light = light
      this.city.shared.cityLight.value?.dispose()
      this.city.shared.cityLight.value = lightTex
      this.city.shared.urbanProbe.value?.dispose()
      this.city.shared.urbanProbe.value = probeTex
      this.bitmap?.close()
      this.bitmap = bitmap
      if (!bitmap) {
        // Ping-pong: the previously live canvas becomes the next
        // staging canvas; maskStaging is now cutTex's image.
        const oldCanvas = this.ctx.canvas,
          oldCtx = this.ctx
        this.ctx = this.maskStagingCtx
        this.maskStaging = oldCanvas
        this.maskStagingCtx = oldCtx
      }
      this.cuts.dispose()
      this.cuts = cutTex
      this.city.shared.cutMap.value = cutTex
      this.city.shared.cut.value.set(x, z, 798)
      this.bind(segments, g, scene.obstacles, scene.fixed, scene.bodies, scene.steps)
      this.grass.bind(scene.cover)
      this.courts = scene.courts
      this.amenities = scene.amenities
      this.portals = scene.portals
      this.propMesh = propIndex && { packet: scene.props, parts: scene.propParts, index: propIndex }
      this.onPropsChanged?.()
      const parking = this.city.shared.bayFrames.value as Float32Array
      parking.fill(0)
      for (const [i, [px, pz, angle, half, side]] of scene.bays.entries()) {
        parking.set([px, pz, Math.cos(angle), Math.sin(angle), half, side, 0, 0], i * 8)
      }
      const table = this.city.shared.fieldFrames.value as Float32Array
      table.fill(0)
      for (const [i, row] of scene.courts.entries()) {
        const [px, pz, angle, l, w, sport] = row
        table.set([px, pz, Math.cos(angle), Math.sin(angle), l, w, sport, courtPaint(row)], i * 8)
      }
    } catch (err) {
      // Past the commit point the old scene is already retired;
      // aborting would dispose the live staging tile instead.
      if (!committed) abort()
      throw err
    }
    this.traffic.seed(segments, x, z)
    return true
  }
}
