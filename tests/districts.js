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
const { Roads, at } = await import('../src/roads.ts')
const { carBody } = await import('../src/collision.ts')
const roads = new Roads()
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
]) {
  const near = await roads.nearest(x, z)
  assert(near, place)

  const scene = await stream(near.x, near.z)
  const av = new StreetMap()
  av.bind(tile.segments, tile.g, scene.obstacles, scene.fixed, scene.bodies)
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
    assert(packet.ix.every((i) => i < packet.p.length / 3))
  }
  const sign = scene.props.fx.filter((v, i) => !(i % 2) && v === 44).length / 4
  const blocked = av.vehicleBlocked(carBody(near.x, near.z, near.bearing))
  assert(!blocked, place + ' spawn is obstructed')
  assert.equal(collisions, 0, place + ' road/building overlap')
  assert(points > 100)
  console.log(
    place,
    near.s.road.name,
    points + ' road samples',
    sign + ' signs',
    scene.parked.length + ' parked',
    scene.trees.length + ' trees',
    JSON.stringify(counts),
  )
}
