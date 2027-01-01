// Main-thread streaming host: owns the 2 km terrain cells, ranks them in
// refresh(), and schedules work in stream() across two workers -
// blocks.worker.ts (buildings) and relief.worker.ts (terrain). Street
// masks and colour tiles load here. ground() is the shared height query.
import * as T from 'three'
import { asset, elevation, fetchJson, file, readView, yieldFrame } from './data'
import { cutWells } from './metroCuts'
import { grid } from './relief'
import { vertex, earth, facade } from './shaders'
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js'

type Terrain = T.Mesh<T.BufferGeometry, T.ShaderMaterial>
interface Cell {
  id: number
  x: number
  z: number
  distance: number
  priority: number
  visible: boolean
  surface: Terrain
  base: T.BufferGeometry
  bases?: Map<number, T.BufferGeometry>
  limits: T.Box3
  data?: Int16Array
  bandRevision?: Map<number, symbol>
  threshold: number
  tolerance: number
  buildings?: T.Group
  street?: T.Texture
  image?: T.Texture
  goal: number
  precision: number
  canRoad: boolean
  canBuild: boolean
  landBusy?: boolean
  cityBusy?: boolean
  streetBusy?: boolean
  // Terrain request itself errored: tolerance is pinned to 0 and must
  // never retry, even across dropLand()/unload(). Distinct from a cell
  // merely settled by worker death, whose tolerance is preserved so
  // stream() retries it once a respawned worker is available.
  landError?: boolean
  // Earliest time a failed colour tile may be retried (bounded retry).
  imageRetry?: number
  imageBusy?: boolean
  lastSeen: number
}
// One streaming worker plus its respawn discipline. worker is undefined
// while dead (backing off or cooling down) so stream() never posts to
// a corpse; generation increments on every death so replies from a
// previous incarnation can never settle current requests.
interface WorkerSlot {
  worker?: Worker
  generation: number
  respawns: number
  timer?: ReturnType<typeof setTimeout>
  respawnAfter: number
}
function geometry({ p, normal, ix }: ReturnType<typeof grid>) {
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(p, 3))
  g.setAttribute('normal', new T.BufferAttribute(normal, 3))
  g.setIndex(new T.BufferAttribute(ix, 1))
  return g
}
function sample(a: Int16Array, x: number, z: number, w: number) {
  const i = x | 0,
    j = z | 0,
    idx = i + j * w,
    dx = x - i,
    dz = z - j
  return (
    0.25 *
    ((a[idx] * (1 - dx) + a[idx + 1] * dx) * (1 - dz) + (a[idx + w] * (1 - dx) + a[idx + w + 1] * dx) * dz)
  )
}
const load = new T.TextureLoader()
// KTX2 (Basis) variant of a data texture, falling back to the WebP.
// Compressed textures cannot use UNPACK_FLIP_Y and the earth shader
// samples the atlas with 1-uv.y (TextureLoader flipY=true semantics),
// so the .ktx2 files are encoded vertically flipped to match (as are
// all material .ktx2 files — see scripts/encodeKtx2.mjs).
// City has no renderer handle, so probe compressed-format support on
// a throwaway WebGL2 context and hand KTX2Loader the same
// extensions interface detectSupport() reads from a renderer.
let ktx2: KTX2Loader | undefined
let ktx2Probed = false
function ktx2Loader(): KTX2Loader | undefined {
  if (ktx2Probed) return ktx2
  ktx2Probed = true
  const gl = document.createElement('canvas').getContext('webgl2')
  // Without ASTC/ETC2/BC7 the transcoder would silently produce RGBA32
  // (full VRAM + transcode CPU); the WebP original is strictly better.
  const compressed =
    gl?.getExtension('WEBGL_compressed_texture_astc') ||
    gl?.getExtension('WEBGL_compressed_texture_etc') ||
    gl?.getExtension('EXT_texture_compression_bptc')
  if (!gl || !compressed) {
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return undefined
  }
  // No setTranscoderPath: three r187 resolves basis_transcoder.js/.wasm
  // via new URL(..., import.meta.url), which Vite emits as hashed
  // assets beside the bundle (same as physical.ts).
  ktx2 = new KTX2Loader()
  const shim = {
    extensions: {
      has: (name: string) => !!gl.getExtension(name),
      get: (name: string) => gl.getExtension(name),
    },
  }
  ktx2.detectSupport(shim as unknown as T.WebGLRenderer)
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  return ktx2
}
async function loadAtlas(name: string) {
  const loader = ktx2Loader()
  if (loader) {
    try {
      // loadAtlas('city') sits on init's critical path: a hung
      // transcoder fetch/worker must not stall startup forever, so
      // race it against a timeout and fall back to the WebP. (The
      // losing load may still complete later; its texture is simply
      // never used or uploaded.)
      return await Promise.race([
        loader.loadAsync(asset(`data/${name}.ktx2`)),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('ktx2 load timeout')), 8000),
        ),
      ])
    } catch {
      // fall through to the WebP original
    }
  }
  return load.loadAsync(asset(`data/${name}.webp`))
}
export class City {
  root = new T.Group()
  blocks = new T.Group()
  cells = new Map<number, Cell>()
  heights!: Int16Array
  cityBusy = 0
  // Building builds in flight: one worker, but builds interleave at
  // the parcel-fetch await, so a deeper queue overlaps network with
  // extrusion on many-core devices. Classifier aligned with the
  // blocks worker's constrained test (cores <= 4 or deviceMemory
  // <= 4): an 8-core phone reporting 4 GB is constrained there, so
  // it must not get the desktop queue depth here either - deeper
  // queueing also bunches geometry-attach replies onto one frame.
  // deviceMemory unknown (Safari/Firefox) counts as desktop.
  private buildingCap = (() => {
    if (typeof navigator === 'undefined') return 2
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
    return navigator.hardwareConcurrency >= 8 && (memory === undefined || memory > 4) ? 4 : 2
  })()
  landBusy = 0
  streetBusy = 0
  ready = false
  changed = true
  sequence = 0
  // Detached geometry/textures awaiting GPU disposal, drained in
  // ~2 ms slices. Removal from the scene is immediate (identical
  // visuals); only the GL delete calls move off the eviction frame,
  // where a whole cell's bands + terrain + masks used to dispose
  // synchronously inside refresh().
  private disposeQueue: { dispose(): void }[] = []
  private disposeAt = 0
  private disposing = false
  private colourBusy = 0
  // Worker-reply integration queue. A54 log (130 km/h drive): p95 frame
  // 83 ms, 44% of frames >25 ms, ~10 s of long tasks in 22 s - while
  // mean CPU frame was only ~13 ms. The spikes are integration frames:
  // building chunks, terrain geometry, street masks and colour tiles
  // all attached the moment their async work landed, so their first
  // render uploaded every buffer/texture (plus mip generation) in one
  // frame, often several cells at once. Replies now enqueue an attach
  // job with a byte cost; a drain loop runs jobs under a per-frame
  // budget (~2 ms CPU and ~1.2 MB of uploads, always at least one job
  // so progress is guaranteed), nearest cell first. Steady-state
  // visuals are identical; detail lands a few frames later instead of
  // hitching. Jobs re-validate their cell at run time (visibility,
  // threshold, slot identity) and dispose anything superseded.
  private integrateQueue: { cost: number; cell: Cell; queuedAt: number; seq: number; run: () => void }[] = []
  private integrating = false
  private integrateSeq = 0
  private queuedBytes = 0
  private enqueueIntegrate(cost: number, cell: Cell, run: () => void) {
    this.queuedBytes += cost
    this.integrateQueue.push({ cost, cell, queuedAt: performance.now(), seq: this.integrateSeq++, run })
    if (this.integrating) return
    this.integrating = true
    void (async () => {
      try {
        // Batch the first job too. Otherwise each worker message drains
        // synchronously and starts a fresh budget in the very same frame.
        await yieldFrame()
        while (this.integrateQueue.length) {
          // Nearest first, recomputed at drain time: the priority a
          // job was enqueued with is stale within a second at speed
          // (the cell behind was near when its reply landed, the cell
          // ahead is near now), so rank by the cell's CURRENT
          // refresh() priority - invisible cells sink below every
          // visible one. Aging (200 priority units/s, capped at
          // 3000) keeps a far cell's job from being overtaken forever
          // by a stream of nearer replies while driving; seq breaks
          // ties FIFO so same-cell chunks attach in reply order.
          // Queue is short (tens), sorting per frame is cheaper than
          // the uploads it paces.
          const now = performance.now()
          const rank = (job: (typeof this.integrateQueue)[number]) =>
            (job.cell.visible ? job.cell.priority : 1_000_000 + job.cell.distance) -
            Math.min(3000, (now - job.queuedAt) * 0.2)
          this.integrateQueue.sort((a, b) => rank(a) - rank(b) || a.seq - b.seq)
          const start = performance.now()
          const small = this.buildingCap === 2
          const allowance = small ? 900_000 : 1_200_000
          let bytes = 0, jobs = 0
          while (this.integrateQueue.length) {
            const job = this.integrateQueue[0]!
            if (jobs && (bytes + job.cost > allowance || jobs >= 12 ||
                performance.now() - start > (small ? 1.35 : 2))) break
            jobs++
            this.queuedBytes -= job.cost
            this.integrateQueue.shift()
            bytes += job.cost
            try {
              job.run()
            } catch (err) {
              console.warn('integration failed:', err)
            }
          }
          if (this.integrateQueue.length) await yieldFrame()
        }
      } finally {
        this.integrating = false
        this.stream()
      }
    })()
  }
  private groundCell?: Cell
  private queueDispose(item: { dispose(): void }) {
    this.disposeQueue.push(item)
    if (this.disposing) return
    this.disposing = true
    void (async () => {
      try {
        while (this.disposeAt < this.disposeQueue.length) {
          const start = performance.now()
          while (this.disposeAt < this.disposeQueue.length && performance.now() - start < 2) {
            try {
              this.disposeQueue[this.disposeAt++]!.dispose()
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
        }
      }
    })()
  }
  roads = true
  atlas!: T.Texture
  shared: Record<string, T.IUniform>
  buildingMat: T.ShaderMaterial
  surveyMat: T.ShaderMaterial
  distantMat: T.ShaderMaterial
  private buildingSlot: WorkerSlot = { generation: 0, respawns: 0, respawnAfter: 0 }
  private terrainSlot: WorkerSlot = { generation: 0, respawns: 0, respawnAfter: 0 }
  // Respawn discipline, shared with avenue.ts: at most 5 consecutive
  // respawns without a successful reply, backing off 1 s, 2 s, 4 s,
  // 8 s, 16 s (30 s cap). A worker chunk that fails to load errors on
  // every spawn; unbounded respawn would loop for the page lifetime.
  // After exhaustion the slot stays dead for a 30 s cooldown, then the
  // next stream() that needs it retries with a fresh budget. Any valid
  // reply (even a per-cell error reply: the worker is alive) resets
  // the counter.
  private static readonly maxRespawns = 5
  private static readonly respawnCooldownMs = 30_000
  // Worker death (script-load failure, uncaught handler exception, or
  // message error): terminate it, settle outstanding requests via the
  // caller's settle(), and schedule a bounded-backoff respawn. The
  // generation bump makes any late reply from this incarnation inert,
  // and the dead slot stops stream() posting until the respawn lands,
  // so caps can never refill with requests nobody will answer.
  private workerDied(
    slot: WorkerSlot,
    worker: Worker,
    why: string,
    settle: () => void,
    respawn: () => void,
  ) {
    if (worker !== slot.worker) return
    console.warn('streaming worker failed:', why)
    worker.terminate()
    slot.worker = undefined
    slot.generation++
    settle()
    this.scheduleRespawn(slot, respawn)
  }
  private scheduleRespawn(slot: WorkerSlot, respawn: () => void) {
    if (slot.respawns >= City.maxRespawns) {
      slot.respawnAfter = Date.now() + City.respawnCooldownMs
      console.warn('streaming worker respawn budget exhausted; cooling down')
      return
    }
    const delay = Math.min(1000 * 2 ** slot.respawns, 30_000)
    slot.respawns++
    slot.timer = setTimeout(() => {
      slot.timer = undefined
      if (!slot.worker) {
        respawn()
        if (slot.worker) this.stream()
      }
    }, delay)
  }
  // Synchronous Worker construction failure: same bounded budget, no
  // escape into stream() callers, no frame-rate retry.
  private spawnFailed(slot: WorkerSlot, err: unknown, respawn: () => void) {
    console.warn('streaming worker failed to start:', err)
    slot.worker = undefined
    slot.generation++
    this.scheduleRespawn(slot, respawn)
  }
  // True when the slot has a live worker. When the respawn budget was
  // exhausted and the cooldown has passed, this explicit need retries
  // with a fresh budget; while backing off it stays dead.
  private ensureWorker(slot: WorkerSlot, respawn: () => void) {
    if (slot.worker) return true
    if (slot.timer || Date.now() < slot.respawnAfter) return false
    slot.respawns = 0
    slot.respawnAfter = 0
    respawn()
    return !!slot.worker
  }
  // Per-cell failures degrade for the session and never retry: a building
  // error clears canBuild, a terrain error pins tolerance to 0 via
  // landError (the base mesh stays), a street error clears canRoad.
  // Worker death is different: settle() only clears busy flags/counters
  // and preserves canBuild/tolerance, so cells settled by a death are
  // retried by stream() once the respawned worker is available.
  // Replies that arrive after the cell moved on are dropped by the
  // visible/threshold checks, but the busy counters must still settle
  // (clamped at zero) so stream() keeps scheduling.
  constructor(uniforms: Record<string, T.IUniform>) {
    this.shared = uniforms
    this.root.add(this.blocks)
    // Only the viaduct shader needs to discard pixels under local road
    // meshes. Survey geometry stays eligible for early depth rejection.
    const material = (defines: Record<string, number>) =>
      new T.ShaderMaterial({
        vertexShader: vertex,
        fragmentShader: facade,
        defines: { BUILDINGS: 1, ...defines },
        uniforms: { ...uniforms },
        side: T.FrontSide,
      })
    this.buildingMat = material({ INFRASTRUCTURE: 1 })
    this.surveyMat = material({})
    this.distantMat = material({ DISTANT: 1 })
    this.spawnBuildingWorker()
    this.spawnTerrainWorker()
  }
  private spawnBuildingWorker() {
    try {
      this.spawnBuildingInner()
    } catch (err) {
      this.spawnFailed(this.buildingSlot, err, () => this.spawnBuildingWorker())
    }
  }
  private spawnBuildingInner() {
    const slot = this.buildingSlot
    const worker = new Worker(new URL('./blocks.worker.ts', import.meta.url), { type: 'module' })
    slot.worker = worker
    const generation = slot.generation
    worker.onerror = (e) =>
      this.workerDied(slot, worker, e.message, () => this.settleBuildings(), () =>
        this.spawnBuildingWorker(),
      )
    worker.onmessageerror = () =>
      this.workerDied(slot, worker, 'message error', () => this.settleBuildings(), () =>
        this.spawnBuildingWorker(),
      )
    worker.onmessage = (e) => {
      if (worker !== slot.worker || generation !== slot.generation) return
      slot.respawns = 0
      const { id, threshold, ceiling, chunks, error } = e.data
      this.cityBusy = Math.max(0, this.cityBusy - 1)
      queueMicrotask(() => this.stream())
      const c = this.cells.get(id)!
      c.cityBusy = false
      if (error) {
        console.warn(error)
        c.canBuild = false
        return
      }
      if (!c.visible || ceiling !== c.threshold || c.goal === Infinity) return
      const m = c.buildings ?? new T.Group()
      m.position.set(c.x, 0, c.z)
      m.scale.setScalar(0.1)
      if (!c.buildings) this.blocks.add(m)
      c.buildings = m
      c.threshold = threshold
      // Attach chunks through the integration queue: each chunk's
      // buffers upload on its first render, and a whole cell landing
      // at once was a multi-MB upload in one frame. A chunk whose
      // band was evicted (threshold rose past it) or whose group was
      // dropped before its turn is discarded before allocating a mesh.
      // A fast return can request the same band again on the SAME group
      // before the earlier reply drains. Threshold alone misses that case.
      const revisions = c.bandRevision ??= new Map<number, symbol>()
      const revision = Symbol()
      let pending = chunks.length
      for (const { axis, p, u, ix, band, bounds, spans } of chunks) {
        revisions.set(band, revision)
        const cost = p.byteLength + axis.byteLength + u.byteLength + ix.byteLength
        this.enqueueIntegrate(cost, c, () => {
          if (--pending === 0) queueMicrotask(() => this.stream())
          // A teleport may have evicted the band while this reply waited.
          // Delay even the JS object creation and span conversion until now.
          if (c.buildings !== m || band < c.threshold || revisions.get(band) !== revision) return
          const g = new T.BufferGeometry()
          g.setAttribute('position', new T.BufferAttribute(p, 3))
          g.setAttribute('axis', new T.BufferAttribute(axis, 2))
          g.setAttribute('metrics', new T.BufferAttribute(u, 3))
          g.setIndex(new T.BufferAttribute(ix, 1))
          g.boundingBox = new T.Box3(
            new T.Vector3(bounds[0], bounds[1], bounds[2]),
            new T.Vector3(bounds[3], bounds[4], bounds[5]),
          )
          g.boundingSphere = g.boundingBox.getBoundingSphere(new T.Sphere())
          const chunk = new T.Mesh(g, this.surveyMat)
          chunk.userData.band = band
          if (spans.length) {
            // World decimetres. No per-frame transforms or new GPU attributes.
            for (let k = 0; k < spans.length; k += 7) {
              spans[k + 1] += c.x * 10
              spans[k + 3] += c.z * 10
              spans[k + 4] += c.x * 10
              spans[k + 6] += c.z * 10
            }
            chunk.userData.spans = spans
          }
          // World bounds = decimetre bounds scaled x0.1, translated to the
          // cell origin; written directly instead of clone+Matrix4+Vector3
          // temporaries per chunk on the reply frame.
          chunk.userData.bounds = new T.Box3(
            new T.Vector3(bounds[0] * 0.1 + c.x, bounds[1] * 0.1, bounds[2] * 0.1 + c.z),
            new T.Vector3(bounds[3] * 0.1 + c.x, bounds[4] * 0.1, bounds[5] * 0.1 + c.z),
          )
          m.add(chunk)
          this.changed = true
        })
      }
      if (!pending) queueMicrotask(() => this.stream())
      this.changed = true
    }
  }
  private spawnTerrainWorker() {
    try {
      this.spawnTerrainInner()
    } catch (err) {
      this.spawnFailed(this.terrainSlot, err, () => this.spawnTerrainWorker())
    }
  }
  private spawnTerrainInner() {
    const slot = this.terrainSlot
    const worker = new Worker(new URL('./relief.worker.ts', import.meta.url), { type: 'module' })
    slot.worker = worker
    const generation = slot.generation
    worker.onerror = (e) =>
      this.workerDied(slot, worker, e.message, () => this.settleTerrain(), () =>
        this.spawnTerrainWorker(),
      )
    worker.onmessageerror = () =>
      this.workerDied(slot, worker, 'message error', () => this.settleTerrain(), () =>
        this.spawnTerrainWorker(),
      )
    worker.onmessage = (e) => {
      if (worker !== slot.worker || generation !== slot.generation) return
      slot.respawns = 0
      const { id, tolerance, heights, error } = e.data
      this.landBusy = Math.max(0, this.landBusy - 1)
      queueMicrotask(() => this.stream())
      const c = this.cells.get(id)!
      c.landBusy = false
      if (error) {
        console.warn(error)
        c.landError = true
        c.tolerance = 0
        return
      }
      if (!c.visible) return
      // Height data is CPU-side and ground() wants it now; only the
      // geometry swap (GPU upload on next render) goes through the
      // integration queue. Tolerance settles immediately so stream()
      // does not re-post the cell while the swap waits its turn.
      c.tolerance = tolerance
      c.data = heights
      const data = e.data
      const cost =
        (e.data.p?.byteLength ?? 0) + (e.data.normal?.byteLength ?? 0) + (e.data.ix?.byteLength ?? 0)
      this.enqueueIntegrate(cost, c, () => {
        // A turn can hide a still-resident tile. Keep its geometry paired
        // with its committed tolerance until dropLand clears c.data.
        if (c.data !== heights) return
        const geo = geometry(cutWells(data, c.x, c.z, 2000))
        if (c.surface.geometry !== c.base) this.queueDispose(c.surface.geometry)
        c.surface.geometry = geo
        this.changed = true
      })
      this.changed = true
    }
  }
  // Settle outstanding requests after worker death: clear busy flags and
  // counters only. canBuild/tolerance are preserved (unlike per-cell
  // error replies), so stream() retries these cells once the respawned
  // worker is available instead of degrading them for the session.
  private settleBuildings() {
    this.cityBusy = 0
    for (const c of this.cells.values()) if (c.cityBusy) c.cityBusy = false
  }
  private settleTerrain() {
    this.landBusy = 0
    for (const c of this.cells.values()) if (c.landBusy) c.landBusy = false
  }
  mat(x: number, z: number, outer = 0) {
    const uniforms = {
      ...this.shared,
      corner: { value: new T.Vector2(x, z) },
      isOuter: { value: outer },
      detail: { value: 0 },
      roads: { value: 0 },
      tileColor: { value: this.atlas },
      streets: { value: null },
      atlas: { value: this.atlas },
    }
    return new T.ShaderMaterial({ vertexShader: vertex, fragmentShader: earth, uniforms, side: T.DoubleSide })
  }
  async init() {
    const [region, horizon, land, building, streets, atlas] = await Promise.all([
      elevation('data/region.bin', 2001),
      elevation('data/horizon.bin', 1101),
      fetchJson<Record<string, number>>('data/region.json'),
      fetchJson<{ cells: Record<string, unknown> }>('data/buildings.json'),
      fetchJson<number[]>('data/streets.json'),
      loadAtlas('city'),
    ])
    this.heights = region
    this.atlas = atlas
    const streetTiles = new Set(streets)
    for (const key in land) {
      const id = +key,
        col = id % 40,
        row = (id / 40) | 0,
        x = col * 2000 - 40000,
        z = row * 2000 - 24000
      const base = geometry(cutWells(grid(region, 2001, row * 50 * 2001 + col * 50, 5, 50, 40), x, z, 2000))
      const surface = new T.Mesh(base, this.mat(x, z))
      surface.position.set(x, 0, z)
      surface.frustumCulled = true
      surface.visible = false
      this.root.add(surface)
      this.cells.set(id, {
        id,
        x,
        z,
        base,
        surface,
        limits: new T.Box3(new T.Vector3(x, -4, z), new T.Vector3(x + 2000, land[key] + 210, z + 2000)),
        distance: 1e6,
        priority: 1e6,
        threshold: Infinity,
        goal: Infinity,
        precision: Infinity,
        tolerance: Infinity,
        visible: false,
        lastSeen: 0,
        canRoad: streetTiles.has(id),
        canBuild: !!building.cells[id],
      })
    }
    const mat = this.mat(0, 0, 1)
    // Placeholder atlas until surrounds arrives (KTX2, WebP fallback);
    // the uniform entry is mutated, never replaced.
    mat.uniforms.atlas.value = this.atlas
    loadAtlas('surrounds').then(
      (tex) => {
        mat.uniforms.atlas.value = tex
        this.changed = true
      },
      (err) => console.warn('surrounds texture failed', err),
    )
    for (let i = 0; i < 11; i++)
      for (let j = 0; j < 9; j++) {
        if (i >= 3 && i < 8 && j >= 3 && j < 6) continue
        const outer = new T.Mesh(geometry(grid(horizon, 1101, j * 100 * 1101 + i * 100, 2, 100, 160)), mat)
        outer.position.set(-88000 + i * 16000, 0, -72000 + j * 16000)
        this.root.add(outer)
      }
    for (const c of this.cells.values()) c.surface.userData.bounds = c.limits
    this.ready = true
    this.changed = true
  }
  ground(x: number, z: number) {
    if (!this.heights) return 0
    x += 40000
    z += 24000
    if (x < 0 || z < 0 || x >= 80000 || z >= 48000) return 0
    // Height queries cluster inside one cell (physics/AI substeps);
    // cache the cell object (its data field mutates in place on
    // stream/drop, so the cached reference stays truthful).
    const id = Math.floor(x / 2000) + 40 * Math.floor(z / 2000)
    const c = this.groundCell?.id === id ? this.groundCell : (this.groundCell = this.cells.get(id))
    return Math.max(
      0,
      c?.data
        ? sample(c.data, (x % 2000) / 5, (z % 2000) / 5, 401)
        : sample(this.heights, x / 40, z / 40, 2001),
    )
  }
  active: Cell[] = []
  private lastScan = new T.Vector3(Infinity, Infinity, Infinity)
  private lastDirection = new T.Vector3()
  private lastAspect = 0
  private lastFov = 0
  // Eviction-side SSE scale (see refresh): expands with sse at once,
  // shrinks toward it slowly. 0 = uninitialized, snaps on first scan.
  private evictSse = 0
  private evictSseAt = 0
  private scanDirection = new T.Vector3()
  private scanMatrix = new T.Matrix4()
  private scanFrustum = new T.Frustum()
  refresh(camera: T.PerspectiveCamera) {
    const pos = camera.position
    const looking = camera.getWorldDirection(this.scanDirection)
    // The render frustum is still updated every frame. Only re-rank the
    // multi-kilometre streaming cells after meaningful camera motion.
    // FOV is quantized to 2 degrees: flight FOV lerps continuously with
    // speed, and an exact-float comparison would defeat this gate and
    // re-scan every cell every frame while it moves. Gates shift <4%
    // per 2 degrees, and lastFov only updates on a scan, so cumulative
    // drift past 2 degrees still re-ranks.
    // 9 m gate (was 2 m): at 130 km/h the old gate re-scanned every
    // cell essentially every frame - frustum tests, stride checks and
    // unload sweeps over the whole map at 60 Hz. Streaming ranks are
    // kilometre-scale; 9 m of travel (0.25 s at 130 km/h, far less in
    // flight where gates are wider) cannot change a correct decision,
    // and direction/aspect/FOV changes still re-scan immediately.
    if (
      pos.distanceToSquared(this.lastScan) < 81 &&
      this.lastDirection.dot(looking) > 0.99991 &&
      camera.aspect === this.lastAspect &&
      Math.abs(camera.fov - this.lastFov) <= 2
    )
      return
    this.lastScan.copy(pos)
    this.lastDirection.copy(looking)
    this.lastAspect = camera.aspect
    this.lastFov = camera.fov
    const street = pos.y - this.ground(pos.x, pos.z) < 48
    // Screen-space-error LOD: the band gates below were tuned as
    // missing-height/distance ratios (8 m at 690 m, 15 at 1350,
    // 32 at 2800), i.e. constant projected size at the reference
    // 50 degree FOV. Scale every gate by tan(ref/2)/tan(fov/2) so
    // zooming in (flight FOV 50-82, portrait 62) loads detail at the
    // same projected error instead of the same distance. Rank caps
    // (i < 6/12/20/40) stay as the hard budget ceiling.
    const sse = Math.min(1.8, Math.max(0.6, Math.tan((25 * Math.PI) / 180) / Math.tan((camera.fov * Math.PI) / 360)))
    // Eviction gates use an asymmetric copy of sse. Loading follows
    // sse immediately (zoom in, detail arrives at once), but the
    // eviction scale only expands fast and shrinks with an ~8 s time
    // constant: flight FOV widening with speed would otherwise shrink
    // keep-gates ~23% and evict bands that deceleration then reloads,
    // a build/evict cycle distance hysteresis cannot prevent.
    // evictSse >= sse always, so keep-gates are never nearer than the
    // load gates they guard.
    const now = performance.now()
    if (!this.evictSse || sse >= this.evictSse) this.evictSse = sse
    else this.evictSse += (sse - this.evictSse) * (1 - Math.exp(-(now - this.evictSseAt) / 8000))
    this.evictSseAt = now
    const evict = this.evictSse
    // Keep a thin peripheral strip resident between streaming scans. The
    // render pass still culls to the exact projection on every frame.
    const padded = this.scanMatrix.copy(camera.projectionMatrix)
    padded.elements[0] *= 0.92
    padded.elements[5] *= 0.94
    const view = this.scanFrustum.setFromProjectionMatrix(padded.multiply(camera.matrixWorldInverse))
    const active = this.active
    active.length = 0
    this.sequence++
    for (const c of this.cells.values()) {
      // Exact AABB distance (same value as Box3.distanceToPoint) inline;
      // the frustum test only runs when it can change the answer:
      // d < 640 gets the near priority with no frame penalty, d < 3200
      // is visible regardless, d >= 46000 at low altitude is hidden
      // regardless. From 640 the priority formula reads inFrame, so
      // the gate must start there or every 640-3200 m cell took the
      // +2500 out-of-frame penalty even dead ahead.
      const lo = c.limits.min,
        hi = c.limits.max,
        ex = Math.max(lo.x - pos.x, 0, pos.x - hi.x),
        ey = Math.max(lo.y - pos.y, 0, pos.y - hi.y),
        ez = Math.max(lo.z - pos.z, 0, pos.z - hi.z),
        d = Math.sqrt(ex * ex + ey * ey + ez * ez)
      const inFrame = d >= 640 && (d < 46000 || pos.y > 8000) ? view.intersectsBox(c.limits) : false
      const visible = (d < 46000 || pos.y > 8000) && (inFrame || d < 3200)
      c.surface.visible = visible
      if (c.buildings) c.buildings.visible = visible
      c.visible = visible
      c.distance = d
      if (visible) {
        const dx = c.x + 1000 - pos.x,
          dz = c.z + 1000 - pos.z
        const dot = (dx * looking.x + dz * looking.z) / Math.max(1, Math.hypot(dx, dz))
        c.priority = d < 640 ? d * 0.65 : d + 1200 * (1 - dot) + (inFrame ? 0 : 2500)
        c.lastSeen = this.sequence
        const stride = d < 7400 ? 1 : d < 14800 ? 2 : 5
        const current = c.base.userData.stride ?? 5
        if (stride !== current) {
          // Cache the three stride geometries per cell: crossing a
          // stride ring used to rebuild + dispose a grid synchronously
          // in refresh(), and crossing back rebuilt it again. The
          // cached geometry is byte-identical (same grid() inputs).
          const old = c.base
          c.bases ??= new Map([[current, old]])
          const cached = c.bases.get(stride)
          if (cached) {
            c.base = cached
            if (c.surface.geometry === old) c.surface.geometry = c.base
          } else {
            // First build of this stride: grid() CPU plus upload on
            // next render go through the integration queue instead of
            // landing inside refresh() - a ring crossing at speed used
            // to build several cells' grids in one scan. Placeholder
            // entry stops later scans re-queueing it.
            const placeholder = old
            c.bases.set(stride, placeholder)
            this.enqueueIntegrate(200_000, c, () => {
              if (c.bases?.get(stride) !== placeholder) return
              // Desired-check at run time: the queue can lag several
              // frames behind refresh(), by which time the camera may
              // have crossed back over the stride ring (or the cell
              // left the frustum). Building/swapping the obsolete
              // stride would waste the upload and then need undoing;
              // drop the placeholder so the next scan re-queues
              // whatever stride is actually wanted then.
              const desired = c.distance < 7400 ? 1 : c.distance < 14800 ? 2 : 5
              if (!c.visible || desired !== stride) {
                c.bases.delete(stride)
                return
              }
              const next = geometry(
                cutWells(grid(this.heights, 2001, ((c.id / 40) | 0) * 50 * 2001 + (c.id % 40) * 50, stride, 50, 40), c.x, c.z, 2000),
              )
              next.userData.stride = stride
              c.bases.set(stride, next)
              const prev = c.base
              c.base = next
              if (c.surface.geometry === prev) c.surface.geometry = next
              this.changed = true
            })
          }
        }
        active.push(c)
      }
      if (
        ((!visible && this.sequence - c.lastSeen > 6) || d > 10000) &&
        (c.buildings || c.street || c.image || c.data || c.bases)
      )
        this.unload(c)
      else {
        if (d > 4150 && c.street) this.dropStreets(c)
        if (d > 6700 && c.data) this.dropLand(c)
        if (c.buildings && !c.cityBusy) {
          // Evict only the lower bands. Hysteresis keeps the skyline intact
          // during a U-turn or while looking across a tile boundary.
          const keep = street
            ? d > 6350 * evict
              ? Infinity
              : d > 3570 * evict
                ? 32
                : d > 1920 * evict
                  ? 15
                  : d > 1120 * evict
                    ? 8
                    : 0
            : d > 9450 * evict
              ? Infinity
              : d > 6110 * evict
                ? 32
                : d > 3510 * evict
                  ? 15
                  : d > 1980 * evict
                    ? 8
                    : 0
          if (keep === Infinity) this.dropBuildings(c)
          else if (keep > c.threshold) {
            const m = c.buildings
            for (let j = m.children.length - 1; j >= 0; j--) {
              const o = m.children[j] as T.Mesh
              if (o.userData.band < keep) {
                m.remove(o)
                this.queueDispose(o.geometry)
              }
            }
            c.threshold = keep
          }
        }
      }
    }
    active.sort((a, b) => a.priority - b.priority)
    for (let i = 0; i < active.length; i++) {
      const c = active[i],
        d = c.distance
      c.precision =
        d < (street ? 1250 : 2500) * sse && i < 8 ? 3 : d < (street ? 3200 : 5500) * sse && i < 22 ? 8 : Infinity
      // Goal bands 0/8/15/32 m must match blocks.worker.ts band edges and
      // the eviction keep values above. Load distances are nearer than
      // evict distances on purpose: that gap is the hysteresis.
      c.goal =
        d < (street ? 690 : 1300) * sse && i < 6
          ? 0
          : d < (street ? 1350 : 2800) * sse && i < 12
            ? 8
            : d < (street ? 2800 : 4800) * sse && i < 20
              ? 15
              : d < (street ? 4900 : 8600) * sse && i < 40
                ? 32
                : Infinity
    }
  }
  dropStreets(c: Cell) {
    if (c.street) {
      this.queueDispose(c.street)
      c.street = undefined
      c.surface.material.uniforms.streets.value = null
      c.surface.material.uniforms.roads.value = 0
    }
  }
  dropLand(c: Cell) {
    if (c.image) {
      this.queueDispose(c.image)
      c.image = undefined
      c.surface.material.uniforms.tileColor.value = this.atlas
      c.surface.material.uniforms.detail.value = 0
    }

    if (c.surface.geometry !== c.base) {
      this.queueDispose(c.surface.geometry)
      c.surface.geometry = c.base
    }
    // Reset so re-approach re-streams detailed terrain, unless the
    // terrain request itself errored: that pin (landError) is
    // never-retry and survives unload, so a permanently failing cell
    // is not re-posted on every return.
    c.tolerance = c.landError ? 0 : Infinity
    // c.data is the fine (5 m) height lattice ground() samples, gated on
    // by trees.ts and reported by the game API, so it cannot be dropped
    // while the cell is resident without degrading height queries to the
    // 40 m region grid. Clear it unconditionally here (not only when the
    // detailed geometry was resident) so dropLand always releases it.
    c.data = undefined
  }
  dropBuildings(c: Cell) {
    if (c.buildings) {
      this.blocks.remove(c.buildings)
      for (const b of c.buildings.children) this.queueDispose((b as T.Mesh).geometry)
      c.buildings = undefined
      c.bandRevision = undefined
      c.threshold = Infinity
    }
  }
  unload(c: Cell) {
    this.dropLand(c)
    this.dropStreets(c)
    this.dropBuildings(c)
    // Evict the cached stride geometries: the cache exists to avoid
    // rebuild churn while a cell is resident, but holding up to three
    // terrain grids per cell forever defeats unloading. Keep only the
    // current base (surface geometry after dropLand); a returning cell
    // rebuilds other strides on demand. queueDispose spreads the GL
    // deletes off this frame, and clearing the map makes repeat
    // unload() calls (every scan while far) no-ops here.
    if (c.bases) {
      for (const g of c.bases.values()) if (g !== c.base) this.queueDispose(g)
      c.bases = undefined
    }
  }
  async street(c: Cell) {
    this.streetBusy++
    c.streetBusy = true
    try {
      const src = new Uint8Array(await readView(file('streets', c.id)))
      if (!c.visible) return
      // Validate before indexing: a truncated tile would otherwise
      // read undefined past the end and silently produce a black
      // mask (NaN >> 2 === 0) instead of failing into canRoad=false.
      if (src.length !== 2000 * 2000) throw new Error(`street mask ${c.id}: ${src.length} bytes`)
      // Source mask is 2000x2000 (1 m/px coverage); box-average to
      // 1000x1000 (2 m/px). The shader samples by tile UV
      // ((P-corner)/2000), so alignment is unchanged; averaging
      // preserves total road coverage, edges soften by ~1 m.
      // Resident cost per cell: 5.3 -> 1.3 MB with mips. The 1M-px
      // filter is time-sliced in row blocks (~2 ms slices, two masks
      // may slice concurrently) so it cannot hitch the frame the
      // fetch lands on.
      const pixels = new Uint8Array(1000 * 1000)
      let sliceStart = performance.now()
      for (let y = 0; y < 1000; y++) {
        if (y && y % 64 === 0 && performance.now() - sliceStart > 2) {
          await yieldFrame()
          sliceStart = performance.now()
        }
        const row = y * 4000
        for (let x = 0; x < 1000; x++) {
          const i = row + x * 2
          pixels[y * 1000 + x] = (src[i] + src[i + 1] + src[i + 2000] + src[i + 2001] + 2) >> 2
        }
      }
      // Slicing widens the async gap: the cell may have left range
      // (dropStreets only acts on a resident texture, so it cannot
      // cancel this load). Discard rather than resurrect a far mask.
      if (!c.visible || c.distance > 4150) return
      const t = (c.street = new T.DataTexture(pixels, 1000, 1000, T.RedFormat))
      t.magFilter = T.LinearFilter
      t.minFilter = T.LinearMipmapLinearFilter
      t.generateMipmaps = true
      t.anisotropy = 4
      t.needsUpdate = true
      // Bind through the queue: 1 MB upload + mip chain generation on
      // first render must not share a frame with building uploads.
      this.enqueueIntegrate(pixels.byteLength, c, () => {
        if (c.street !== t) {
          this.queueDispose(t)
          return
        }
        c.surface.material.uniforms.streets.value = t
        c.surface.material.uniforms.roads.value = 1
        this.changed = true
      })
    } catch {
      c.canRoad = false
    } finally {
      c.streetBusy = false
      this.streetBusy--
      queueMicrotask(() => this.stream())
    }
  }
  // Colour tile for a precision cell. Deliberately not nested inside
  // the terrain request: tolerance <= precision (terrain resident, or
  // pinned by landError) must not make a failed tile's retry
  // unreachable. Failure clears the slot and arms a 30 s retry bound
  // so a missing tile cannot refetch at stream() rate.
  private loadColour(c: Cell) {
    c.imageBusy = true
    this.colourBusy++
    // TextureLoader has no timeout: a hung fetch would hold one of the
    // two colour slots (and this cell's image slot) forever, starving
    // every later tile. Bound it like the atlas load; on timeout the
    // slot is released, a bounded retry is armed, and a late callback
    // is inert (settled) apart from disposing its texture.
    let settled = false
    const release = () => {
      c.imageBusy = false
      this.colourBusy--
      queueMicrotask(() => this.stream())
    }
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      release()
      console.warn('color tile timed out', c.id)
      if (c.image === img) {
        c.image = undefined
        c.imageRetry = Date.now() + 30_000
      }
      img.dispose()
    }, 15_000)
    const img = load.load(
      file('color', c.id, 'webp'),
      (tex) => {
        if (settled) {
          tex.dispose()
          return
        }
        settled = true
        clearTimeout(timer)
        release()
        // Cell unloaded (or slot replaced) while loading: the
        // texture is not resident anywhere, so dispose it.
        if (c.image !== tex) {
          tex.dispose()
          return
        }
        tex.anisotropy = 4
        // Same pacing as street masks: decode finished off-thread, but
        // the upload + mips happen on first render in this frame.
        const img = tex.image as { width?: number; height?: number } | undefined
        this.enqueueIntegrate((img?.width ?? 512) * (img?.height ?? 512) * 4, c, () => {
          if (c.image !== tex) {
            this.queueDispose(tex)
            return
          }
          c.surface.material.uniforms.tileColor.value = tex
          c.surface.material.uniforms.detail.value = 1
          this.changed = true
        })
      },
      undefined,
      (err) => {
        if (settled) {
          img.dispose()
          return
        }
        settled = true
        clearTimeout(timer)
        release()
        console.warn('color tile failed', c.id, err)
        if (c.image === img) {
          c.image = undefined
          c.imageRetry = Date.now() + 30_000
        }
        img.dispose()
      },
    )
    c.image = img
  }
  stream() {
    // Start budget: stream() runs every frame, but a cell entering
    // range used to start terrain + colour + street + buildings for
    // several cells in the same frame, and their completions then
    // bunched. At most two new starts per call (loop order is
    // priority order); next frame starts the next pair, staggering
    // worker replies and uploads naturally.
    // Let the GPU catch up before requesting distant detail. Reserve the
    // two nearest cells for immediate work after a jump or fast turn.
    const busy = this.queuedBytes > (this.buildingCap === 2 ? 3_600_000 : 7_200_000)
    let starts = 0
    for (let i = 0; i < Math.min(busy ? 2 : 42, this.active.length) && starts < 2; i++) {
      const c = this.active[i]
      if (
        starts < 2 &&
        !c.landBusy &&
        this.landBusy < 3 &&
        c.tolerance > c.precision &&
        this.ensureWorker(this.terrainSlot, () => this.spawnTerrainWorker())
      ) {
        c.landBusy = true
        this.landBusy++
        starts++
        this.terrainSlot.worker!.postMessage({ id: c.id, tolerance: c.precision })
      }
      // Cap concurrent colour tiles at 2: each completion uploads a
      // texture on its first render, and a teleport used to land a
      // dozen uploads on one frame. stream() re-runs on completion,
      // so queued cells load in priority order, just staggered.
      if (
        starts < 2 &&
        c.precision < Infinity &&
        !c.image &&
        this.colourBusy < 2 &&
        Date.now() >= (c.imageRetry ?? 0)
      ) {
        starts++
        this.loadColour(c)
      }
      if (
        this.roads &&
        i < 10 &&
        c.distance < 3400 &&
        c.canRoad &&
        !c.street &&
        !c.streetBusy &&
        // One mask slicing at a time: two concurrent 2 ms slices plus
        // the frame's own work was a measurable slice of the hitch.
        this.streetBusy < 1 &&
        starts < 2
      ) {
        starts++
        this.street(c)
      }
      if (
        starts < 2 &&
        this.blocks.visible &&
        c.canBuild &&
        !c.cityBusy &&
        this.cityBusy < this.buildingCap &&
        c.threshold > c.goal &&
        this.ensureWorker(this.buildingSlot, () => this.spawnBuildingWorker())
      ) {
        c.cityBusy = true
        this.cityBusy++
        starts++
        // The worker returns only [goal, current threshold): resident
        // bands are kept and approaching appends the lower bands.
        this.buildingSlot.worker!.postMessage({ id: c.id, threshold: c.goal, ceiling: c.threshold })
      }
    }
  }
}
