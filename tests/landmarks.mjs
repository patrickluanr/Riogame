import './bootstrap.mjs'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
globalThis.fetch = async (path) => new Response(readFileSync('public' + path))
const { pier, pierWalk, deckY, entries, underMuseum, onPier, bespoke, cabins } =
  await import('../src/landmarkSites.ts')
const { waterfront, prepareLandmarks } = await import('../src/landmarkRenderer.ts')
const { urbanParcels } = await import('../src/data.ts')
const { StreetMap } = await import('../src/streetMap.ts')
const { gradeAt } = await import('../src/surface.ts')
const { lanePoint } = await import('../src/roads.ts')
const region = JSON.parse(readFileSync('public/data/region.json'))
const buildings = JSON.parse(readFileSync('public/data/buildings.json')).cells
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
  const { scene, g, segments } = tile
  const street = new StreetMap()
  street.terrain = (u, v) => gradeAt(g, u, v)
  street.bind(segments, g, scene.obstacles, scene.fixed, scene.bodies, scene.steps)
  return street
}
test('replacement signatures cover only seven legacy survey shells', async () => {
  for (const [id, expected] of [
    [432, 0],
    [433, 6],
    [473, 1],
  ]) {
    const src = await urbanParcels(id)
    let count = 0
    for (let i = 0; i < src.length;) {
      const rings = src[i]
      i += 4
      if (bespoke(id, src, i)) count++
      for (let k = 0; k < rings; k++) i += 1 + src[i] * 2
    }
    assert.equal(count, expected)
  }
})
test('landmarks have finite geometry, a working fallback, and upright wheel cabins', async () => {
  const models = await prepareLandmarks()
  assert.equal(models.length, 7)
  for (const entry of models) {
    for (const m of [entry.base, entry.detail, ...(entry.moving ?? [])]) {
      for (const a of Object.values(m)) assert(a.every(Number.isFinite), entry.name)
      assert(m.ix.length > 0 && m.ix.length % 3 === 0)
      assert(m.ix.every((i) => i < m.p.length / 3))
      assert.equal(m.tint.length, m.p.length)
      assert.equal(m.fx.length, m.uv.length)
      assert.equal(m.uv.length, (m.p.length * 2) / 3)
    }
  }
  const port = new T.Group()
  const update = waterfront(port, new T.MeshBasicMaterial(), models)
  const wheel = port.getObjectByName('Yup Star Rio')
  const cars = wheel.children.find((c) => c.isInstancedMesh)
  assert.equal(cars.count, cabins)
  update(wheel.position.x, wheel.position.z, 270)
  const a = new T.Matrix4()
  cars.getMatrixAt(0, a)
  assert(Math.abs(a.elements[12]) < 0.001)
  assert(Math.abs(a.elements[13] - 86.17) < 0.001)
  assert.equal(a.elements[5], 1)
  update(0, 0, 0)
  assert(!wheel.visible)
})
test('both sides of the pier connect via the end walkway, without leaking into pools or the bay', async () => {
  const west = await stream(...pier.point(55, 0)),
    east = await stream(...pier.point(288, 0))
  const walk = pierWalk()
  for (const side of [-0.34, 0.21, 0.44]) {
    let prior
    for (const segment of walk) {
      for (let j = 0; j <= Math.ceil(segment.length * 2); j++) {
        const [x, z] = lanePoint(segment, Math.min(segment.length, j / 2), side)
        const street = Math.hypot(x - pier.x, z - pier.z) < 170 ? west : east
        if (prior) assert(Math.hypot(x - prior[0], z - prior[1]) < 0.54)
        assert(onPier(x, z))
        assert.equal(street.locate(x, z, false).ground, deckY)
        assert(!street.blocked(x, z, 0.415), 'obstacle on promenade at ' + [x, z, side, j])
        prior = [x, z]
      }
    }
  }
  assert(west.blocked(...pier.point(115, 0), 0.4))
  assert(east.blocked(...pier.point(355.2, 0), 0.4))
  assert(!west.blocked(...pier.point(40, 0), 0.4))
  assert(!onPier(...pier.point(370, 0)))
  const [x, z] = pier.point(40, 0)
  assert(underMuseum(x, deckY + 2, z))
  assert(!underMuseum(x, deckY + 24, z))
})
test('all six walks start on clear ground and avoid surface carriageways', async () => {
  for (const [slug, , x, z, yaw, pitch] of entries) {
    const street = await stream(x, z)
    assert(Number.isFinite(yaw + pitch))
    const s = street.locate(x, z, false)
    assert(s.ground > 0.2, slug)
    assert(!street.blocked(x, z, 0.38), slug)
    assert(!(s.nearest?.road.tier >= 0 && s.off < 0 && !s.nearest.road.kind), slug)
    if (slug === 'maua') {
      assert(street.obstacles.filter((f) => f.landmark).length >= 4)
      // Walk from the plaza, between the bollards, past the fountain and
      // up to the glass façade using the player's maximum step height.
      let h = s.ground
      for (let u = -38; u <= 71; u += 0.25) {
        const [a, b] = pier.point(u, 6)
        const next = street.locate(a, b, false, h)
        assert(Math.abs(next.ground - h) <= 0.86, 'step at ' + u)
        assert(!street.blocked(a, b, 0.28), 'entrance obstacle at ' + u)
        h = next.ground
      }
      assert.equal(h, deckY)
    }
  }
})
