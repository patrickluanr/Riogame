// Run with node --experimental-transform-types tests/controls.js on Node 24.
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
registerHooks({
  resolve(id, context, next) {
    if (id.startsWith('.') && context.parentURL?.includes('/src/') && !id.endsWith('.ts'))
      return next(id + '.ts', context)
    return next(id, context)
  },
})
import * as T from 'three'
globalThis.location = { search: '' }
globalThis.window = { innerWidth: 1024, innerHeight: 640 }
globalThis.innerWidth = 1024
globalThis.innerHeight = 640
globalThis.fetch = async (p) => new Response(readFileSync('public' + p))
const { Ground } = await import('../src/ground.ts')
const { StreetMap } = await import('../src/streetMap.ts')
const region = JSON.parse(readFileSync('public/data/region.json')),
  buildings = JSON.parse(readFileSync('public/data/buildings.json')).cells
let tile
globalThis.self = {
  postMessage: (r) => {
    tile = r
  },
}
await import('../src/paving.worker.ts')
const x = 26352.1,
  z = 5360.49
const cells = Object.keys(region)
  .map((k) => ({
    id: +k,
    x: (k % 40) * 2000 - 40000,
    z: Math.floor(k / 40) * 2000 - 24000,
    canBuild: !!buildings[k],
  }))
  .filter((c) => Math.abs(c.x + 1000 - x) < 1520 && Math.abs(c.z + 1000 - z) < 1520)
await self.onmessage({ data: { x, z, cells } })
assert.equal(tile.error, undefined)
console.log(
  'Names near the starting road',
  tile.scene.names.map((v) => v[2]),
)
const av = new StreetMap()
av.bind(tile.segments, tile.g, tile.scene.obstacles, tile.scene.fixed, tile.scene.bodies)
av.traffic = { blocked: () => false }
av.city = { root: new T.Group(), ground: () => 4, shared: { weather: { value: new T.Vector3() } } }
av.terrain = () => 5
av.reset = () => {}
av.ready = true
const pilot = {
  camera: new T.PerspectiveCamera(),
  move: new T.Vector3(),
  cancel: () => {},
  pressed: new Set(),
  pointers: new Set(),
  padKeys: new Set(),
  view: {},
}
const g = new Ground(pilot, av)
async function start() {
  await g.enter('drive')
  g.update(0.016, 0)
}
function frames(n, ...keys) {
  g.keys = new Set(keys)
  for (let i = 0; i < n; i++) g.update(1 / 60, i * 16.67)
  g.keys.clear()
}
await start()
frames(180, 'KeyW')
console.log('Drive', g.pos, g.street, g.speed)
assert(g.speed > 5)
frames(120, 'Space')
assert.equal(g.speed, 0)
const parked = g.pos.clone()
await g.enter('walk')
g.update(0.016, 0)
assert(g.nearby && g.car.group.visible)
await g.enter('drive')
g.update(0.016, 0)
assert(g.pos.distanceTo(parked) < 0.1)
await start()
frames(60, 'KeyW', 'KeyD')
console.log('Turn', g.speed, g.yaw)
assert(g.speed > 3 && g.yaw > 0.949 + 0.12)
frames(100, 'KeyS')
assert(g.speed < 0)
await start()
frames(90, 'KeyW')
frames(12, 'Space', 'KeyA')
console.log('Handbrake slip', g.slip)
assert(g.slip > 0.05)
const ipanema = { x: 24090, z: 6930 }
const nearby = Object.keys(region)
  .map((k) => ({
    id: +k,
    x: (k % 40) * 2000 - 40000,
    z: Math.floor(k / 40) * 2000 - 24000,
    canBuild: !!buildings[k],
  }))
  .filter((c) => Math.abs(c.x + 1000 - ipanema.x) < 1520 && Math.abs(c.z + 1000 - ipanema.z) < 1520)
await self.onmessage({ data: { ...ipanema, cells: nearby } })
assert.equal(tile.error, undefined)
const names = tile.scene.names
assert(names.some((row) => row[2] === 'Banco do Brasil'))
assert(names.some((row) => row[2] === 'Pacheco'))
assert(names.length <= 48)
assert.equal(names.length, new Set(names.map((r) => JSON.stringify(r))).size)
assert.equal(tile.scene.facades.fx.filter((v, i) => i % 2 === 0 && v === 37).length, names.length * 4)
console.log('Ipanema mapped storefronts', names.length)
const { Nursery } = await import('../src/trees.ts')
const nursery = Object.create(Nursery.prototype)
nursery.cache = new Map()
nursery.mat = new T.MeshBasicMaterial()
const samples = []
for (let i = 0; i < 1250; i++)
  samples.push([Math.sin(i * 0.81) * 130, i % 70, Math.cos(i * 0.23) * 112, 0.97, i % 3 === 0])
for (const style of [
  ...Array.from({ length: 14 }, (_, i) => i),
  ...Array.from({ length: 8 }, (_, i) => 100 + i),
])
  samples.push([20, 0, 0, 1, style >= 100, style], [95, 0, 0, 1, style >= 100, style])
nursery.plant(samples, 0, 0, new T.Group())
for (const [id, geo] of nursery.cache) {
  assert(geo.attributes.position.array.every(Number.isFinite), 'tree ' + id)
  assert(geo.attributes.normal.array.every(Number.isFinite))
  assert(geo.index.array.every((i) => i < geo.attributes.position.count))
}
assert.equal(nursery.cache.size, 44)
console.log('Trees verified at both detail levels', nursery.cache.size / 2)
const displays = tile.scene.facades.fx
const ids = Array.from(displays).filter((v, i) => i % 2 === 1 && displays[i - 1] === 39)
assert(ids.includes(16) && ids.includes(1))
assert(ids.every((id) => id >= 0 && id < 32))
console.log('Ipanema shop windows', ids.length / 4)

// Keep a fixed reference set when comparing distant geometry budgets.
let triangles = 0
for (let id = 0; id < 108; id++) {
  if (id > 9 && id < 100) continue
  const far = nursery.cache.get(256 + id),
    close = nursery.cache.get(id)
  assert(far.index.count < close.index.count)
  triangles += far.index.count / 3
}
assert(triangles < 8380 * 0.6)
console.log('Distant triangles for original 18 forms', triangles)
const { Forest } = await import('../src/trees.ts')
const cell = { id: 178, data: true, visible: true, distance: 0, x: -4000, z: -16000 }
const forest = new Forest({
  root: new T.Group(),
  shared: {},
  ground: () => 100,
  cells: new Map([[cell.id, cell]]),
  active: [cell],
})
forest.valid.add(cell.id)
forest.update(-3000, -15000, 0)
while (forest.waiting.size) await new Promise((r) => setTimeout(r, 5))
const clusters = forest.chunks.get(cell.id).children
const total = () => clusters.reduce((n, m) => n + m.geometry.instanceCount, 0)
forest.update(-3000, -15000, 0)
const nearCount = total()
forest.update(-500, -15000, 0)
const farCount = total()
assert(farCount > 0 && farCount < nearCount)
forest.update(-3000, -15000, 0)
assert.equal(total(), nearCount)
for (const mesh of clusters) {
  const g = mesh.geometry
  assert.equal(g.attributes.crown.itemSize, 4)
  assert(g.attributes.crown.array.every(Number.isFinite))
  assert(g.boundingBox && g.boundingSphere)
}
console.log('Forest streaming counts', nearCount, farCount, total())

// Airborne transitions do not depend on the street worker being ready.
pilot.city = av.city
av.ready = false
await g.enter('flight', { x: 28000, z: 5400 })
assert(g.flying && g.speed > 0 && g.pos.y > 400 && !g.car.group.visible)
const model = g.flight.model.plane
assert(model.visible)
model.geometry.computeBoundingBox()
const span = model.geometry.boundingBox.getSize(new T.Vector3()).x
assert(span > 11 && span < 11.3)
assert(model.geometry.attributes.position.array.every(Number.isFinite))
const initial = g.yaw
frames(90, 'KeyW', 'KeyD', 'ArrowUp')
assert(g.yaw > initial && g.pos.y > 590 && g.speed > 75)
frames(120)
assert(Math.abs(g.flight.bank) < 0.01 && Math.abs(g.flight.climb) < 0.01)
const heading = g.yaw
g.drag(260, 51)
frames(10)
assert(g.look > 1 && Math.abs(g.yaw - heading) < 0.01)
frames(210)
assert(Math.abs(g.look) < 0.01)
g.toggleCamera()
frames(1)
assert(!model.visible)
frames(1, 'KeyQ')
assert(model.visible)
av.city.ground = () => 870
frames(300, 'ArrowDown', 'KeyS')
assert(g.pos.y >= 1120 && g.speed === 31)
await g.enter('flight', { x: 39900, z: 5100 })
g.yaw = Math.PI / 2
frames(600, 'KeyW')
assert(g.pos.x < 39800 && g.pos.x > 38000)
assert.equal(g.flight.model.plane, model)
av.roads = { nearest: async () => undefined }
await g.enter('drive')
assert(!model.visible && g.driving && g.car.group.visible && g.pos.y === 0)
console.log('Cessna airborne spawn, pitch, bank, throttle, cameras, clearance, turnback and exit OK')
