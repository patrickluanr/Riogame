// Main-thread streaming host: owns the 2 km terrain cells, ranks them in
// refresh(), and schedules work in stream() across two workers -
// blocks.worker.ts (buildings) and relief.worker.ts (terrain). Street
// masks and colour tiles load here. ground() is the shared height query.
import * as T from 'three'
import { asset, elevation, fetchJson, file, read } from './data'
import { grid } from './relief'
import { vertex, earth, facade } from './shaders'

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
  limits: T.Box3
  data?: Int16Array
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
  lastSeen: number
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
export class City {
  root = new T.Group()
  blocks = new T.Group()
  cells = new Map<number, Cell>()
  heights!: Int16Array
  cityBusy = 0
  landBusy = 0
  streetBusy = 0
  ready = false
  changed = true
  sequence = 0
  roads = true
  atlas!: T.Texture
  shared: Record<string, T.IUniform>
  buildingMat: T.ShaderMaterial
  buildingWorker = new Worker(new URL('./blocks.worker.ts', import.meta.url), { type: 'module' })
  terrainWorker = new Worker(new URL('./relief.worker.ts', import.meta.url), { type: 'module' })
  // Failures degrade per cell for the session and never retry: a building
  // error clears canBuild, a terrain error pins tolerance to 0 (the base
  // mesh stays), a street error clears canRoad. Replies that arrive after
  // the cell moved on are dropped by the visible/threshold checks, but
  // the busy counters must still settle so stream() keeps scheduling.
  constructor(uniforms: Record<string, T.IUniform>) {
    this.shared = uniforms
    this.root.add(this.blocks)
    this.buildingMat = new T.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: facade,
      defines: { BUILDINGS: 1 },
      uniforms: { ...uniforms },
      side: T.FrontSide,
    })
    this.buildingWorker.onmessage = (e) => {
      const { id, threshold, ceiling, chunks, error } = e.data
      this.cityBusy--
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
      for (const { axis, p, u, ix, band, bounds } of chunks) {
        const g = new T.BufferGeometry()
        g.setAttribute('position', new T.BufferAttribute(p, 3))
        g.setAttribute('axis', new T.BufferAttribute(axis, 2))
        g.setAttribute('metrics', new T.BufferAttribute(u, 3))
        g.setIndex(new T.BufferAttribute(ix, 1))
        g.boundingBox = new T.Box3(new T.Vector3().fromArray(bounds), new T.Vector3().fromArray(bounds, 3))
        g.boundingSphere = g.boundingBox.getBoundingSphere(new T.Sphere())
        const chunk = new T.Mesh(g, this.buildingMat)
        chunk.userData.band = band
        chunk.userData.bounds = g
          .boundingBox!.clone()
          .applyMatrix4(new T.Matrix4().makeScale(0.1, 0.1, 0.1))
          .translate(new T.Vector3(c.x, 0, c.z))
        m.add(chunk)
      }
      m.position.set(c.x, 0, c.z)
      m.scale.setScalar(0.1)
      if (!c.buildings) this.blocks.add(m)
      c.buildings = m
      c.threshold = threshold
      this.changed = true
    }
    this.terrainWorker.onmessage = (e) => {
      const { id, tolerance, heights, error } = e.data
      this.landBusy--
      queueMicrotask(() => this.stream())
      const c = this.cells.get(id)!
      c.landBusy = false
      if (error) {
        console.warn(error)
        c.tolerance = 0
        return
      }
      if (!c.visible) return
      if (c.surface.geometry !== c.base) c.surface.geometry.dispose()
      c.surface.geometry = geometry(e.data)
      c.tolerance = tolerance
      c.data = heights
      this.changed = true
    }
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
      load.loadAsync(asset('data/city.webp')),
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
      const base = geometry(grid(region, 2001, row * 50 * 2001 + col * 50, 5, 50, 40))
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
    mat.uniforms.atlas.value = load.load(asset('data/surrounds.webp'), () => (this.changed = true))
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
    const c = this.cells.get(Math.floor(x / 2000) + 40 * Math.floor(z / 2000))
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
  refresh(camera: T.PerspectiveCamera) {
    const pos = camera.position
    const looking = camera.getWorldDirection(new T.Vector3())
    // The render frustum is still updated every frame. Only re-rank the
    // multi-kilometre streaming cells after meaningful camera motion.
    if (
      pos.distanceToSquared(this.lastScan) < 4 &&
      this.lastDirection.dot(looking) > 0.99991 &&
      camera.aspect === this.lastAspect
    )
      return
    this.lastScan.copy(pos)
    this.lastDirection.copy(looking)
    this.lastAspect = camera.aspect
    const street = pos.y - this.ground(pos.x, pos.z) < 48
    // Keep a thin peripheral strip resident between streaming scans. The
    // render pass still culls to the exact projection on every frame.
    const padded = camera.projectionMatrix.clone()
    padded.elements[0] *= 0.92
    padded.elements[5] *= 0.94
    const view = new T.Frustum().setFromProjectionMatrix(padded.multiply(camera.matrixWorldInverse))
    const active = []
    this.sequence++
    for (const c of this.cells.values()) {
      const d = c.limits.distanceToPoint(pos)
      const inFrame = view.intersectsBox(c.limits)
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
          const old = c.base
          c.base = geometry(
            grid(this.heights, 2001, ((c.id / 40) | 0) * 50 * 2001 + (c.id % 40) * 50, stride, 50, 40),
          )
          c.base.userData.stride = stride
          if (c.surface.geometry === old) c.surface.geometry = c.base
          old.dispose()
        }
        active.push(c)
      }
      if ((!visible && this.sequence - c.lastSeen > 6) || d > 10000) this.unload(c)
      else {
        if (d > 4150 && c.street) this.dropStreets(c)
        if (d > 6700 && c.data) this.dropLand(c)
        if (c.buildings && !c.cityBusy) {
          // Evict only the lower bands. Hysteresis keeps the skyline intact
          // during a U-turn or while looking across a tile boundary.
          const keep = street
            ? d > 6350
              ? Infinity
              : d > 3570
                ? 32
                : d > 1920
                  ? 15
                  : d > 1120
                    ? 8
                    : 0
            : d > 9450
              ? Infinity
              : d > 6110
                ? 32
                : d > 3510
                  ? 15
                  : d > 1980
                    ? 8
                    : 0
          if (keep === Infinity) this.dropBuildings(c)
          else if (keep > c.threshold) {
            const m = c.buildings
            for (let j = m.children.length - 1; j >= 0; j--) {
              const o = m.children[j] as T.Mesh
              if (o.userData.band < keep) {
                m.remove(o)
                o.geometry.dispose()
              }
            }
            c.threshold = keep
          }
        }
      }
    }
    this.active = active.sort((a, b) => a.priority - b.priority)
    for (let i = 0; i < active.length; i++) {
      const c = active[i],
        d = c.distance
      c.precision =
        d < (street ? 1250 : 2500) && i < 8 ? 3 : d < (street ? 3200 : 5500) && i < 22 ? 8 : Infinity
      // Goal bands 0/8/15/32 m must match blocks.worker.ts band edges and
      // the eviction keep values above. Load distances are nearer than
      // evict distances on purpose: that gap is the hysteresis.
      c.goal =
        d < (street ? 690 : 1300) && i < 6
          ? 0
          : d < (street ? 1350 : 2800) && i < 12
            ? 8
            : d < (street ? 2800 : 4800) && i < 20
              ? 15
              : d < (street ? 4900 : 8600) && i < 40
                ? 32
                : Infinity
    }
  }
  dropStreets(c: Cell) {
    if (c.street) {
      c.street.dispose()
      c.street = undefined
      c.surface.material.uniforms.streets.value = null
      c.surface.material.uniforms.roads.value = 0
    }
  }
  dropLand(c: Cell) {
    if (c.image) {
      c.image.dispose()
      c.image = undefined
      c.surface.material.uniforms.tileColor.value = this.atlas
      c.surface.material.uniforms.detail.value = 0
    }

    if (c.surface.geometry !== c.base) {
      c.surface.geometry.dispose()
      c.surface.geometry = c.base
      c.tolerance = Infinity
      c.data = undefined
    }
  }
  dropBuildings(c: Cell) {
    if (c.buildings) {
      this.blocks.remove(c.buildings)
      c.buildings.children.forEach((b) => (b as T.Mesh).geometry.dispose())
      c.buildings = undefined
      c.threshold = Infinity
    }
  }
  unload(c: Cell) {
    this.dropLand(c)
    this.dropStreets(c)
    this.dropBuildings(c)
  }
  async street(c: Cell) {
    this.streetBusy++
    c.streetBusy = true
    try {
      const pixels = new Uint8Array(await read(file('streets', c.id)))
      if (!c.visible) return
      const t = (c.street = new T.DataTexture(pixels, 2000, 2000, T.RedFormat))
      t.magFilter = T.LinearFilter
      t.minFilter = T.LinearMipmapLinearFilter
      t.generateMipmaps = true
      t.anisotropy = 4
      t.needsUpdate = true
      c.surface.material.uniforms.streets.value = t
      c.surface.material.uniforms.roads.value = 1
      this.changed = true
    } catch {
      c.canRoad = false
    } finally {
      c.streetBusy = false
      this.streetBusy--
      queueMicrotask(() => this.stream())
    }
  }
  stream() {
    for (let i = 0; i < Math.min(42, this.active.length); i++) {
      const c = this.active[i]
      if (!c.landBusy && this.landBusy < 3 && c.tolerance > c.precision) {
        c.landBusy = true
        this.landBusy++
        this.terrainWorker.postMessage({ id: c.id, tolerance: c.precision })
        if (!c.image)
          c.image = load.load(file('color', c.id, 'webp'), (img) => {
            if (c.image !== img) return
            img.anisotropy = 4
            c.surface.material.uniforms.tileColor.value = img
            c.surface.material.uniforms.detail.value = 1
            this.changed = true
          })
      }
      if (
        this.roads &&
        i < 10 &&
        c.distance < 3400 &&
        c.canRoad &&
        !c.street &&
        !c.streetBusy &&
        this.streetBusy < 2
      )
        this.street(c)
      if (this.blocks.visible && c.canBuild && !c.cityBusy && this.cityBusy < 2 && c.threshold > c.goal) {
        c.cityBusy = true
        this.cityBusy++
        // The worker returns only [goal, current threshold): resident
        // bands are kept and approaching appends the lower bands.
        this.buildingWorker.postMessage({ id: c.id, threshold: c.goal, ceiling: c.threshold })
      }
    }
  }
}
