import './bootstrap.mjs'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
globalThis.fetch = async (path) => new Response(readFileSync('public' + path))
const { civic, coast, pier, pierWalk, deckY, entries, underMuseum, onPier, bespoke, cabins } = await import(
  '../src/landmarkSites.ts'
)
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
test('replacement signatures cover only matched survey shells', async () => {
  for (const [id, expected] of [
    [432, 0],
    [433, 13],
    [434, 3],
    [473, 38],
    [513, 4],
    [593, 15],
    [633, 1],
    [669, 3],
  ]) {
    const src = await urbanParcels(id)
    let count = 0
    for (let i = 0; i < src.length; ) {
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
  assert.equal(models.length, 21)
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
test('all twenty walks start on clear ground and avoid surface carriageways', async () => {
  assert.equal(new Set(entries.map(([slug]) => slug)).size, 20)
  for (const [slug, , x, z, yaw, pitch] of entries) {
    const street = await stream(x, z)
    assert(Number.isFinite(yaw + pitch))
    const s = street.locate(x, z, false)
    assert(s.ground > 0.2, slug)
    assert(!street.blocked(x, z, 0.38), slug)
    assert(!(s.nearest?.road.tier >= 0 && s.off < 0 && !s.nearest.road.kind), slug)
    const place = [...civic, ...coast].find(({ walk }) => walk[0] === slug)
    if (place) {
      const { f, blocks } = place
      const aim = Math.atan2(f.x - x, z - f.z)
      assert(Math.cos(yaw - aim) > 0.9999, slug)
      for (const [l, a, r, b] of blocks)
        assert(street.blocked(...f.point((l + r) / 2, (a + b) / 2), 0.25), slug)
      if (slug === 'capanema') assert(!street.blocked(...f.point(-21, -9), 0.25))
    }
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

test('the Ilha Fiscal quay ends at the seawall and MAM remains open below the gallery', async () => {
  const [island, mam] = coast.slice(1, 3)
  const quay = await stream(island.f.x, island.f.z)
  assert.equal(quay.locate(...island.f.point(-15, 24), false).ground, 2.05)
  assert(quay.locate(...island.f.point(56, 26), false).ground < 1)
  const street = await stream(mam.f.x, mam.f.z)
  for (let v = -20; v <= 20; v += 0.5) assert(!street.blocked(...mam.f.point(30, v), 0.32))
  for (let v = 16; v < 40; v += 0.5) {
    const p = mam.f.point(5, v)
    assert(!street.blocked(...p, 0.32))
    if (v >= 19 && v <= 37) assert.equal(street.locate(...p, false).ground, 4.46)
  }
  assert(street.blocked(...mam.f.point(20, 28), 0.32))
})

test('new walks look up at the buildings and the Glória steps follow the hillside', async () => {
  for (const { walk } of coast) assert(walk[5] < 0, walk[0])
  const { f } = coast[5]
  const street = await stream(f.x, f.z)
  let last = street.locate(...f.point(0, 29.5), false).ground
  for (let v = 29.4; v >= 18; v -= 0.1) {
    const h = street.locate(...f.point(0, v), false).ground
    assert(Math.abs(h - last) < 0.35, v)
    last = h
  }
  assert(last > 33)
})

test('district starts are walkable and their local detail survives the paving worker', async () => {
  const { districtWalks } = await import('../src/landmarkSites.ts')
  const expected = {
    shell: [30],
    posto: [30],
    delegacia: [30],
    volley: [96, 97, 100, 101, 102, 103, 104],
    feira: [95, 100, 105],
    primatas: [98, 99, 108],
    cafe: [95],
    barra: [95, 107],
    beco: [95],
    oficina: [95, 106],
  }
  assert.deepEqual(districtWalks.map(([slug]) => slug).sort(), Object.keys(expected).sort())
  for (const [slug, , x, z] of districtWalks) {
    const map = await stream(x, z)
    const hit = map.locate(x, z, false)
    assert.ok(hit.ground > 0.5 && !map.blocked(x, z, 0.43), slug + ' blocked or underwater')
    assert.ok(!(hit.nearest?.road.tier >= 0 && hit.off < 0 && !hit.nearest.road.kind), slug + ' in traffic')
    const found = new Set()
    for (const { p, uv, fx, ix } of [tile.scene.props, tile.scene.facades]) {
      assert.equal(p.length * 2, fx.length * 3)
      assert.equal(uv.length, fx.length)
      assert.ok(p.every(Number.isFinite) && uv.every(Number.isFinite) && fx.every(Number.isFinite), slug)
      assert.ok(ix.every(i => i < p.length / 3), slug)
      for (let i = 0; i < ix.length; i += 3) found.add(fx[ix[i] * 2])
    }
    if (slug === 'shell') {
      assert.ok(tile.scene.signs.some(s=>s.startsWith('@brand|Shell|')))
      const bays = tile.scene.bodies.filter(b=>b.halfLength===2.09 && Math.hypot(b.x-x,b.z-z)<40)
      assert.ok(bays.length>=4)
      for(const bay of bays) assert.ok(map.blocked(bay.x,bay.z,.2))
    }
    if (slug === 'posto' || slug === 'delegacia') {
      const name = slug === 'posto' ? 'ALE' : '12ª DP - Copacabana'
      const slot = tile.scene.signs.findIndex(t => t.startsWith('@') && t.split('|')[1] === name && (slug !== 'posto' || t.startsWith('@brand|')))
      assert.ok(slot >= 0 && slot < 48, name)
      assert.ok(tile.scene.props.fx.some((v, i, fx) => i % 2 === 0 && v === 30 && fx[i + 1] === slot))
      const half = slug === 'posto' ? 2.09 : .155
      const q = tile.scene.bodies.find(q => q.halfLength === half && Math.hypot(q.x-x,q.z-z)<12)
      assert.ok(q && map.blocked(q.x,q.z,.2), name+' collision')
    }
    if (slug === 'feira') {
      const { fx, uv } = tile.scene.facades
      assert.ok(uv.some((v, i) => i % 2 === 0 && fx[i] === 38 && v > 1), 'missing metric tile coordinates')
    }
    for (const id of expected[slug]) assert.ok(found.has(id), slug + ' missing material ' + id)
  }
})
