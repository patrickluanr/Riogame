// Run with node --experimental-transform-types tests/districts.js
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
globalThis.fetch = async (p) => new Response(readFileSync('public' + p))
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
async function stream(x, z) {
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
  const { scene } = tile

  return scene
}
const { locate } = await import('../src/surface.ts')
const { Roads, at } = await import('../src/roads.ts')
const { carBody } = await import('../src/collision.ts')
const roads = new Roads()
const details = [0, 0, 0, 0]
const finishes = new Set()
const forms = new Set()
const materials = new Set()
for (const [place, x, z] of [
  ['Rocinha', 19502, 7208],
  ['Cidade de Deus', 7944, 2810],
  ['Bangu', -2432, -5386],
  ['Madureira', 10395, -5357],
  ['Campo Grande', -12375, -2208],
  ['Santa Teresa', 26011, -56],
  ['Centro', 26774, -2063],
  ['Caju', 22182, -4112],
  ['Barra', 9103, 9136],
  ['Ipanema', 24090, 6930],
  ['Copacabana', 26352, 5360],
  ['São Conrado', 19402, 7875],
  ['Posto 5', 25615, 6526],
  ['Posto 6', 9895, 9653],
  ['Posto 9', 24076, 7182],
  ['Posto 11', 22581, 7168],
]) {
  const near = await roads.nearest(x, z)
  assert(near, place)

  const scene = await stream(near.x, near.z)
  for (const parcel of scene.obstacles) if (parcel.facade != null) forms.add(parcel.facade & 7)
  for (const mesh of [scene.props, scene.facades]) {
    for (let i = 0; i < mesh.fx.length; i += 2) if (mesh.fx[i] >= 62) materials.add(mesh.fx[i])
  }
  const { fx, uv, rgb } = scene.facades
  for (let i = 0; i < fx.length; i += 2) {
    const type = fx[i]
    if (type === 39) finishes.add(rgb[i * 1.5 + 2])
    if (type < 58 || type > 61) continue
    assert(Number.isInteger(type))
    assert(fx[i + 1] >= 0 && fx[i + 1] <= 2)
    assert(uv[i + 2] > 0 && uv[i + 5] > 0, place + ' invalid facade panel dimensions')
    for (let j = 1; j < 4; j++) {
      assert.equal(fx[i + 2 * j], type)
      assert.equal(fx[i + 2 * j + 1], fx[i + 1])
    }
    details[type - 58]++
    i += 6
  }
  const av = new StreetMap()
  av.bind(tile.segments, tile.g, scene.obstacles, scene.fixed, scene.bodies, scene.steps)
  const counts = {}
  let collisions = 0,
    points = 0
  for (const f of scene.obstacles) counts[f.profile] = (counts[f.profile] || 0) + 1
  for (const s of tile.segments) {
    if (s.road.kind || s.road.tier < 1) continue
    for (let d = 0; d < s.length; d += 3) {
      const [u, v] = at(s, d, 0)
      if (Math.hypot(u - near.x, v - near.z) >= 270) continue
      points++
      if (av.buildingAt(u, v, 0)) collisions++
    }
  }
  for (const packet of [tile.geo, scene.props, scene.facades]) {
    assert(packet.p.every(Number.isFinite))
    assert(packet.fx.every(Number.isFinite))
    assert(packet.uv.every(Number.isFinite))
    assert.equal(packet.p.length * 2, packet.fx.length * 3)
    assert.equal(packet.fx.length, packet.uv.length)
    assert(packet.ix.every((i) => i < packet.p.length / 3))
  }
  const wires = scene.props.fx.filter((v, i) => !(i % 2) && v === 47).length / 2
  let min = Infinity,
    n = 0
  for (let i = 0; i < scene.props.fx.length; i += 2) {
    if (scene.props.fx[i] !== 47 || scene.props.uv[i] < 0) continue
    const k = i * 1.5,
      u = scene.props.p[k],
      h = scene.props.p[k + 1],
      v = scene.props.p[k + 2]
    const road = locate(tile.g, av.index, u, v, true, h - 6)
    if (road.off < -0.05 && road.nearest?.road.kind === 0 && road.nearest.road.tier > 0) {
      min = Math.min(min, h - road.ground)
      n++
    }
  }
  if (n) {
    assert(min > 4.9, place + ' low wire')
    console.log('clearance', place, n, min.toFixed(2))
  }
  const stop = scene.props.fx.filter((v, i) => !(i % 2) && v === 44 && scene.props.fx[i + 1] === 0).length / 4
  const sign = scene.props.fx.filter((v, i) => !(i % 2) && v === 44).length / 4
  assert.equal(tile.geo.stops.length, tile.geo.uv.length)
  if (stop > 0)
    assert(
      tile.geo.stops.some((v) => Math.abs(v) < 520),
      place + ' stencil',
    )
  if (['Rocinha', 'Cidade de Deus', 'Bangu', 'Madureira'].includes(place)) {
    assert(wires > 100, place + ' missing wiring')
    assert(
      scene.facades.fx.some((k, i) => !(i % 2) && k === 50),
      place + ' missing dishes',
    )
  }
  if (place === 'Santa Teresa' || place === 'Madureira') assert(scene.steps.length > 20)
  if (place === 'Centro')
    assert(
      scene.props.fx.some((k, i) => !(i % 2) && k === 54),
      'VLT',
    )
  const label = place === 'Copacabana' ? 'POSTO 3' : place.startsWith('Posto') ? place.toUpperCase() : ''
  if (label) {
    assert.equal(scene.signs.filter((v) => v === label).length, 1, label)
    assert.equal(scene.facades.fx.filter((k, i) => !(i % 2) && k === 56).length, 22, label + ' rescue flag')
  }
  const blocked = av.vehicleBlocked(carBody(near.x, near.z, near.bearing))
  assert(!blocked, place + ' spawn is obstructed')
  assert.equal(collisions, 0, place + ' road/building overlap')
  assert(points > 100)
  console.log(
    place,
    stop + ' PARE',
    wires + ' cable stations',
    scene.steps.length + ' steps',
    near.s.road.name,
    points + ' road samples',
    sign + ' signs',
    scene.parked.length + ' parked',
    scene.trees.length + ' trees',
    JSON.stringify(counts),
  )
}

console.log('Screens, blinds, AC units, murals', details, 'Shop finishes', finishes.size)
assert(details.every((count) => count > 0))
assert(finishes.size > 64)
assert.equal(forms.size, 8, 'streamed building variations')
for (const k of [62, 63, 64, 65, 66, 67]) assert(materials.has(k), 'missing street material ' + k)

// A mapped Lagoa surface car park. Verify row geometry, stable placement
// and the actual oriented collision bodies, independent of mask support.
const { maxBays } = await import('../src/streetMask.ts')
const { overlaps } = await import('../src/collision.ts')
const lotScene = await stream(24087.9, 5704.03)
assert(lotScene.lots.length && lotScene.bays.length > 1 && lotScene.bays.length <= maxBays)
const occupied = new Set()
for (const [x, z, angle, width, side] of lotScene.bays) {
  const c = Math.cos(angle), s = Math.sin(angle)
  assert(Math.abs(side) === 1 && Math.abs(width / 1.3 - Math.round(width / 1.3)) < 1e-6)
  for (const car of lotScene.parked) {
    const [px, , pz, yaw, , seed] = car
    const u = (px - x) * c + (pz - z) * s
    const v = (pz - z) * c - (px - x) * s
    if (Math.abs(u) > width || Math.abs(v) > 2.6) continue
    assert(Math.abs(v) < 0.01 && Math.abs(Math.sin(yaw - angle)) < 0.001)
    assert(Math.abs(((u + width) % 2.6) - 1.3) < 0.12)
    const hit = carBody(px, pz, yaw, seed, true)
    assert.equal(lotScene.bodies.filter((b) => overlaps(b, hit)).length, 1)
    occupied.add(car)
  }
}
assert(occupied.size >= 10)
const replay = await stream(24087.9, 5704.03)
assert.deepEqual(replay.parked, lotScene.parked)
assert.deepEqual(replay.bays, lotScene.bays)
console.log('Lagoa', lotScene.bays.length, 'rows,', occupied.size, 'parked in marked bays')

// These fixtures use the bundled OSM snapshot. Exercise the entire path from
// the gzipped frontage catalogue through spatial filtering to mesh attributes.
{
  const numbers = (await stream(24206, 6993)).facades.fx
  assert(numbers.some((kind, j) => !(j % 2) && kind === 83 && numbers[j + 1] === 58))
  const fences = (await stream(25569, 6287)).props.fx
  assert(fences.some((kind, j) => !(j % 2) && kind === 84))
  await stream(23505, 4341)
  assert(tile.segments.some((s) => s.drives?.length))
  console.log('Ipanema address, Copacabana works panels and Lagoa curb cuts OK')
}
