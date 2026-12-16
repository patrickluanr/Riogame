import { Traffic } from './traffic'
import * as T from 'three'
import type { City } from './city'
import { attach, type XYZ } from './mesh'
import { Roads, at } from './roads'
import { Parking } from './vehicle'
import { Nursery } from './trees'
import { physical, writeSigns, writeShops } from './physical'
import { type Strip, walkWidth } from './surface'
import { StreetMap } from './streetMap'
import type { RoadTile } from './paving.worker'
const mapSize = 1024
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
  cuts: T.CanvasTexture
  ctx: CanvasRenderingContext2D
  center = new T.Vector2(Infinity, Infinity)
  last = new T.Vector2(Infinity, Infinity)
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
      if (this.version !== version) return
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

  rebuild({ segments, g, geo, scene, coastal }: RoadTile, x: number, z: number) {
    // Swap collision, textures and geometry in the same animation frame. All
    // clipping, placement, facade modelling and triangle sorting is complete.
    this.clear()
    this.coastal = coastal
    this.lights = scene.lights
    writeShops(this.material.uniforms.localShops.value, scene.names)
    writeSigns(this.material.uniforms.streetAtlas.value, scene.signs)
    this.bind(segments, g, scene.obstacles, scene.fixed)
    const ctx = this.ctx
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = 'black'
    ctx.fillRect(0, 0, mapSize, mapSize)
    const m = mapSize / 798
    ctx.setTransform(m, 0, 0, m, mapSize / 2 - x * m, mapSize / 2 - z * m)
    // Blue holds the tunnel roof elevation, leaving higher ground intact.
    ctx.lineCap = 'round'
    ctx.globalCompositeOperation = 'lighten'
    for (const s of segments)
      if (s.road.kind < 0) {
        ctx.lineWidth = s.road.width + 0.6
        const n = s.heights.length - 1
        for (let i = 0; i < n; i++) {
          const ceiling = Math.min(255, Math.ceil(Math.max(s.heights[i], s.heights[i + 1]) + 5.5))
          ctx.strokeStyle = 'rgb(0,0,' + ceiling + ')'
          ctx.beginPath()
          ctx.moveTo(...at(s, (s.length * i) / n, 0))
          ctx.lineTo(...at(s, (s.length * (i + 1)) / n, 0))
          ctx.stroke()
        }
      }
    ctx.lineCap = 'butt'
    ctx.globalCompositeOperation = 'lighter'
    function mask(s: Strip) {
      if (s.road.kind < 0) return
      const bridge = s.road.kind === 1
      ctx.strokeStyle = bridge ? '#00ff00' : '#ff0000'
      ctx.lineWidth = bridge ? s.road.width + 0.7 : Math.max(0.5, s.road.width + 2 * walkWidth(s) - 0.24)
      ctx.beginPath()
      ctx.moveTo(s.a, s.b)
      ctx.lineTo(...at(s, s.length, 0))
      ctx.stroke()
    }
    for (const s of segments) mask(s)
    ctx.globalCompositeOperation = 'source-over'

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
