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
const { body, overlaps, boxContact } = await import('../src/collision.ts')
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
av.portals = tile.scene.portals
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
// Compare identical flat runs with a paved road and with no road nearby.
{
  const base = g.pos.clone()
  const { speed, engine, slip } = g
  const originalLocate = av.locate
  const originalBlocked = av.vehicleBlocked
  av.vehicleBlocked = () => false
  const speedOn = (off) => {
    av.locate = () => ({ ground: base.y, off })
    g.pos.copy(base)
    g.speed = g.engine = g.slip = 0
    frames(600, 'KeyW')
    return g.speed
  }
  const paved = speedOn(-2)
  const dirt = speedOn(Infinity)
  assert(paved > 35 && dirt / paved > .97, `paved ${paved} dirt ${dirt}`)
  av.locate = originalLocate
  av.vehicleBlocked = originalBlocked
  g.pos.copy(base)
  Object.assign(g, { speed, engine, slip })
}
// A full-speed hit against a narrow barrier must resolve on the approach side.
{
  const base = g.pos.clone()
  const { speed, engine, slip, yaw, slideX, slideZ } = g
  const originalLocate = av.locate
  const originalBlocked = av.vehicleBlocked
  const barrier = body(base.x, base.z - 8, 0, 5, .12)
  av.locate = () => ({ ground: base.y, off: -2 })
  av.vehicleBlocked = (car, normal) => normal ? boxContact(car, barrier, normal) : overlaps(car, barrier)
  g.speed = 38
  g.yaw = g.slip = 0
  let bounced = false
  for (let i = 0; i < 18; i++) {
    g.moving(1 / 60, 0, 0, false)
    assert(g.pos.z > barrier.z + 2.265, 'car penetrated the barrier')
    bounced ||= g.speed < -1
  }
  assert(bounced, 'head-on impact should rebound')
  av.locate = originalLocate
  av.vehicleBlocked = originalBlocked
  g.pos.copy(base)
  Object.assign(g, { speed, engine, slip, yaw, slideX, slideZ })
}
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
  ...Array.from({ length: 18 }, (_, i) => i),
  ...Array.from({ length: 8 }, (_, i) => 100 + i),
])
  samples.push([20, 0, 0, 1, style >= 100, style], [95, 0, 0, 1, style >= 100, style])
nursery.plant(samples, 0, 0, new T.Group())
for (const [id, geo] of nursery.cache) {
  assert(geo.attributes.position.array.every(Number.isFinite), 'tree ' + id)
  assert(geo.attributes.normal.array.every(Number.isFinite))
  assert(geo.index.array.every((i) => i < geo.attributes.position.count))
}
assert.equal(nursery.cache.size, 52)
console.log('Trees verified at both detail levels', nursery.cache.size / 2)
const displays = tile.scene.facades.fx
const ids = Array.from(displays).filter((v, i) => i % 2 === 1 && displays[i - 1] === 39)
assert(ids.includes(16) && ids.includes(1))
assert(ids.every((id) => id >= 0 && id < 32))
const entrances = displays.filter((k, i) => i % 2 === 0 && k === 87).length / 4
const fences = displays.filter((k, i) => i % 2 === 0 && k === 86).length / 4
assert(entrances > 20 && fences >= 2 * entrances)
assert(ids.length / 4 >= names.length && ids.length / 4 < 36)
console.log('Ipanema shop windows', ids.length / 4, 'portarias', entrances, 'gate and fence panels', fences)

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
  assert.equal(g.attributes.position.count, 12)
  assert.equal(g.index.count, 60)
  assert(g.index.array.every(i => i < g.attributes.position.count))
  assert.equal(g.attributes.crown.itemSize, 4)
  assert(g.attributes.crown.array.every(Number.isFinite))
  assert(g.boundingBox && g.boundingSphere)
}
console.log('Forest streaming counts', nearCount, farCount, total())

// Airborne transitions do not depend on the street worker being ready.
pilot.city = av.city
av.ready = false
async function resetFlight({ x = 28000, z = 5400, y, yaw = 0, speed = 58, ground = () => 4 } = {}) {
  av.city.ground = ground
  await g.enter('flight', { x, z })
  if (y !== undefined) g.pos.y = y
  g.yaw = yaw
  g.speed = speed
  g.flight.bank = g.flight.climb = g.flight.pitch = 0
  pilot.move.set(0, 0, 0)
}
await resetFlight()
assert(g.flying && g.speed > 0 && g.pos.y > 400 && !g.car.group.visible)
const model = g.flight.model.plane
assert(model.visible)
model.geometry.computeBoundingBox()
const span = model.geometry.boundingBox.getSize(new T.Vector3()).x
assert(span > 11 && span < 11.3)
assert(model.geometry.attributes.position.array.every(Number.isFinite))
// Pitch: ArrowUp / push-forward climbs, ArrowDown / pull-back dives.
await resetFlight({ y: 800 })
let y0 = g.pos.y
frames(90, 'KeyW', 'KeyD', 'ArrowUp')
assert(g.yaw > 0 && g.pos.y > y0 + 8 && g.flight.pitch > 0.25, 'push-forward climbs and banks right')
await resetFlight({ y: 800 })
y0 = g.pos.y
frames(90, 'ArrowDown')
assert(g.flight.pitch < -0.4 && g.pos.y < y0 - 8, 'pull-back dives')
await resetFlight({ y: 800 })
pilot.move.z = 1
frames(60)
assert(g.flight.pitch > 0.25, 'touch/gamepad stick up climbs')
await resetFlight({ y: 800 })
pilot.move.z = -1
frames(60)
assert(g.flight.pitch < -0.25, 'stick pulled back dives')
pilot.move.set(0, 0, 0)
frames(240)
assert(Math.abs(g.flight.bank) < 0.05, 'auto-levels after release')
const heading = g.yaw
g.drag(260, 51)
frames(10)
assert(g.look > 1 && Math.abs(g.yaw - heading) < 0.01)
frames(210)
assert(Math.abs(g.look) < 0.01)
g.toggleCamera()
frames(1)
assert(!model.visible && g.flight.view === 'nose')
g.toggleCamera()
frames(1)
assert(model.visible && g.flight.view === 'rear')
g.toggleCamera()
// Throttle persists and energy trades: climb bleeds, dive gains.
await resetFlight({ y: 1200, speed: 45 })
frames(180)
const levelSpeed = g.speed
await resetFlight({ y: 1200, speed: 45 })
frames(150, 'ArrowDown')
assert(g.speed > levelSpeed + 4 && g.pos.y < 1170, 'dive gains speed')
await resetFlight({ y: 800, speed: 45 })
frames(120, 'KeyW', 'ArrowUp')
assert(g.flight.throttle > 0.9 && g.pos.y > 815, 'full-throttle climb')
// Stall: idle throttle, hold nose up, speed falls through the old floor.
await resetFlight({ y: 1400, speed: 40 })
let minSpeed = 99,
  maxStall = 0
for (let i = 0; i < 20; i++) {
  frames(30, 'KeyS', 'ArrowUp')
  minSpeed = Math.min(minSpeed, g.speed)
  maxStall = Math.max(maxStall, g.flight.stall)
}
assert(minSpeed < 28 && maxStall > 0.45, 'stalls below the old speed floor')
frames(90, 'KeyW', 'ArrowDown')
frames(210, 'KeyW')
assert(g.speed > 30 && g.flight.stall < 0.2 && g.flight.state === 'air', 'recovers from stall with power and nose down')
// Gentle landing on flat ground, rollout, brake, take off again.
await resetFlight({ y: 60, speed: 34, ground: () => 5 })
for (let i = 0; i < 1800 && g.flight.state === 'air'; i++) {
  const agl = g.pos.y - 5
  const want = -Math.max(0.8, Math.min(4, agl * 0.15))
  g.keys = new Set(
    g.flight.vspeed > want + 0.4 ? ['ArrowDown', 'KeyS'] : g.flight.vspeed < want - 0.4 ? ['ArrowUp'] : ['KeyS'],
  )
  g.update(1 / 60, i * 16.67)
}
g.keys.clear()
assert(g.flight.state === 'ground', 'gentle touchdown lands')
frames(900, 'KeyS', 'Space')
assert(g.speed < 2, 'brakes to a stop')
frames(900, 'KeyW')
assert(g.speed > 28, 'accelerates on the ground')
frames(240, 'KeyW', 'ArrowUp')
assert(g.flight.state === 'air' && g.pos.y > 20, 'takes off again')
// Hard arrival crashes; wreck is inert; respawn restores flight.
await resetFlight({ y: 90, speed: 55, ground: () => 5 })
frames(300, 'ArrowDown')
assert(g.flight.state === 'crashed' && g.street.includes('CRASHED'))
const rest = g.pos.clone()
frames(240, 'KeyW', 'ArrowUp')
assert(g.pos.distanceTo(rest) < 1 && g.speed < 1, 'wreck settles and ignores controls')
await resetFlight({ y: 800 })
assert(g.flight.state === 'air' && g.health === undefined || g.flight.health === 100)
assert(model.visible)
// Terrain cliff: no assist saves you now.
const cliff = (x, z) => (z < 5000 ? 5 : 420)
await resetFlight({ x: 28000, z: 5600, y: 300, yaw: 0, speed: 60, ground: cliff })
for (let i = 0; i < 900 && g.flight.state === 'air'; i++) g.update(1 / 60, i * 16.67)
assert(g.flight.state === 'crashed' && g.flight.crashReason === 'terrain')
// Water: gentle ditch, steep crash.
await resetFlight({ y: 40, speed: 32, ground: () => 0 })
for (let i = 0; i < 1800 && g.flight.state === 'air'; i++) {
  const want = -Math.max(0.8, Math.min(3, g.pos.y * 0.15))
  g.keys = new Set(
    g.flight.vspeed > want + 0.4 ? ['ArrowDown', 'KeyS'] : g.flight.vspeed < want - 0.4 ? ['ArrowUp'] : ['KeyS'],
  )
  g.update(1 / 60, i * 16.67)
}
g.keys.clear()
assert(g.flight.state === 'ditched' || g.flight.state === 'crashed', 'water contact ends flight')
// Boundary turnback still keeps the plane in the world.
await resetFlight({ x: 39900, z: 5100 })
g.yaw = Math.PI / 2
frames(600, 'KeyW')
assert(g.pos.x < 39900 && g.pos.x > 38000 && g.flight.state === 'air')
assert.equal(g.flight.model.plane, model)
av.roads = { nearest: async () => undefined }
await g.enter('drive')
assert(!model.visible && g.driving && g.car.group.visible && g.pos.y === 0)
console.log('Cessna GTA flight: pitch, energy, stall, landing, crash, ditch, turnback and exit OK')
// Vertical launch keeps the source coordinates and does not need street data.
{
  const launch = g.pos.set(24763, 4, 3711).clone()
  g.yaw = .37
  await g.enter('helicopter')
  const heli = g.flight.model
  assert.equal(g.pos.x, launch.x)
  assert.equal(g.pos.z, launch.z)
  assert.equal(g.yaw, .37)
  assert(g.flying && g.helicopter && g.flight.agl > 50 && heli.plane.visible)
  const start = g.pos.clone()
  frames(180)
  assert(g.pos.equals(start) && !g.speed, 'hands-off hover')
  assert(heli.rotor.rotation.y && heli.antiTorque.rotation.x)
  heli.plane.traverse(m => {
    if (m.geometry) assert(m.geometry.attributes.position.array.every(Number.isFinite))
  })
  pilot.move.set(.5, 0, .8)
  frames(12, 'KeyW')
  assert(g.speed < 1 && g.flight.vspeed < 1, 'rotor thrust builds gradually from hover')
  frames(168, 'KeyW')
  assert(g.speed > 9 && g.pos.y > start.y + 12 && Math.abs(g.yaw - .37) > .4, 'stick and lift together')
  assert(g.flight.pitch < -.15)
  pilot.move.set(0, 0, 0)
  const approach = g.pos.clone()
  frames(1)
  const travel = g.pos.clone().sub(approach).setY(0).normalize()
  const previousYaw = g.yaw
  g.yaw += Math.PI / 2
  const yawTestStart = g.pos.clone()
  frames(1)
  assert(g.pos.clone().sub(yawTestStart).setY(0).normalize().dot(travel) > .99, 'yaw does not rotate velocity')
  g.yaw = previousYaw
  const beforeBrake = g.pos.clone()
  const speedBeforeBrake = g.speed
  frames(12, 'Space')
  assert(g.speed > speedBeforeBrake * .75 && g.pos.distanceTo(beforeBrake) > 1, 'brake preserves momentum')
  frames(540, 'Space')
  assert(g.speed < .05 && Math.abs(g.flight.vspeed) < .05, 'counter-cyclic and collective trim settle into hover')
  frames(3000, 'KeyS')
  assert.equal(g.flight.state, 'ground')
  assert(Math.abs(g.pos.y - 5.28) < .001)
  frames(180, 'KeyW')
  assert(g.flight.state === 'air' && g.flight.agl > 10)
  av.city.ground = () => 0
  frames(900, 'KeyS')
  assert.equal(g.flight.state, 'ditched')
  await g.enter('flight')
  assert(!heli.plane.visible && model.visible && !g.helicopter)
  await g.enter('helicopter', { x: 1000, z: 300 })
  assert(g.flight.model === heli && !model.visible && heli.plane.visible)
  assert(g.flight.state === 'air' && g.flight.health === 100)
  const slopeStart = g.pos.x
  av.city.ground = x => 4 + (x - slopeStart) * .65
  g.yaw = 0
  g.pos.y = 6.4
  frames(180, 'KeyS')
  assert(g.flight.state === 'crashed' && g.flight.crashReason === 'hard-landing', 'skids detect unsafe slope')
  await g.enter('drive')
  assert(!heli.plane.visible && g.driving)
  av.city.ground = () => 4
  console.log('Helicopter launch, hover, combined input, landing, ditch, recovery and model changes OK')
}


// Marine mode transitions and wake geometry.
{
  const shared = { swellTime: { value: 0 }, weather: { value: new T.Vector3() } }
  const city = { root: new T.Group(), ground: () => 0, shared }
  const av = {
    city,
    traffic: {},
    reset() {},
    material: new T.MeshBasicMaterial(),
    roads: { nearest: async () => undefined },
  }
  const p = {
    camera: new T.PerspectiveCamera(),
    move: new T.Vector3(),
    cancel() {},
    pressed: new Set(),
    padKeys: new Set(),
    view: {},
  }
  const g = new Ground(p, av)
  await g.enter('boat')
  g.keys.add('KeyW')
  for (let i = 0; i < 100; i++) {
    shared.swellTime.value += 1 / 60
    g.update(1 / 60, (i * 1000) / 60)
  }
  assert(g.speed > 5 && g.boat.wake.mesh.visible)
  assert(g.boat.mesh.geometry.attributes.position.array.every(Number.isFinite))
  g.toggleCamera()
  g.update(1 / 60, 1700)
  assert(g.boat.helm && p.camera.matrixWorld.elements.every(Number.isFinite))
  const mesh = g.boat.mesh
  await g.enter('drive')
  assert(!mesh.visible && !g.boat.wake.mesh.visible)
  await g.enter('boat')
  assert.equal(g.boat.mesh, mesh)
  assert(!g.boat.wake.mesh.visible)
  await g.enter('boat', { x: 23340, z: 5300 }, 1.14)
  assert.equal(g.boat.launch, 2)
  assert.equal(g.yaw, 1.14)
  assert(g.pos.x === 23340 && g.pos.z === 5300)
  console.log('Boat controls, wake, helm, vehicle transitions and lagoon restore OK')
}

// Use the actual street worker, including pavement heights and blockers.
// The Maracanã approach used to be rejected by an adjacent viaduct.
{
  const { portals, streetPoint } = await import('../src/metroPlan.ts')
  const { gradeAt } = await import('../src/surface.ts')
  for (const station of [20, 38]) {
    const gate = portals.find(g => g.station === station)
    const { x, z } = gate
    const cells = Object.keys(region).map(k => ({
      id: +k, x: (k % 40) * 2000 - 40000, z: Math.floor(k / 40) * 2000 - 24000,
      canBuild: !!buildings[k],
    })).filter(c => Math.abs(c.x + 1000 - x) < 1520 && Math.abs(c.z + 1000 - z) < 1520)
    await self.onmessage({ data: { x, z, cells } })
    assert.equal(tile.error, undefined)
    const street = new StreetMap()
    const { segments, g: grades, scene } = tile
    street.bind(segments, grades, scene.obstacles, scene.fixed, scene.bodies, scene.steps)
    street.terrain = (u, v) => gradeAt(grades, u, v)
    street.traffic = { blocked: () => false }
    street.portals = scene.portals
    street.city = av.city
    street.ready = true
    const p = { ...pilot, camera: new T.PerspectiveCamera(), move: new T.Vector3(), view: {} }
    const walker = new Ground(p, street)
    walker.mode = 'walk'
    walker.yaw = gate.yaw
    const start = streetPoint(gate, 0, 3.5)
    walker.pos.set(start.x, gate.y, start.z)
    walker.keys.add('KeyW')
    for (let i = 0; i < 100; i++) {
      const last = walker.pos.clone()
      walker.update(1 / 60, i * 1000 / 60)
      assert.ok(last.distanceTo(walker.pos) < .3, 'jump at street threshold')
    }
    assert.equal(walker.metro?.station, station)
    walker.keys.clear()
    walker.keys.add('KeyS')
    for (let i = 0; i < 100; i++) walker.update(1 / 60, i * 1000 / 60)
    assert.equal(walker.metro, undefined)
    assert.ok(Math.hypot(walker.pos.x - start.x, walker.pos.z - start.z) < .1)
  }
  console.log('Entered and left the Ipanema and Maracanã stairs on foot')
}
