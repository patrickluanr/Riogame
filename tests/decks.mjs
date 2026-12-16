import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
registerHooks({
  resolve(id, context, next) {
    if (id.startsWith('.') && context.parentURL?.includes('/src/') && !id.endsWith('.ts'))
      return next(id + '.ts', context)
    return next(id, context)
  },
})
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
globalThis.fetch = async (p) => new Response(readFileSync('public' + p))
const { decks } = await import('../src/decks.ts')
const { roadIndex, locate, roadHeight } = await import('../src/surface.ts')
const { pave } = await import('../src/paving.ts')
const { interior } = await import('../src/lojas.ts')
const { at } = await import('../src/roads.ts')

test('Shared bridge stations have one elevation and the bay profile follows the correct route', async () => {
  const catalog = await decks()
  const seen = new Map()
  let common = 0
  for (const [width, , , layer, pts] of Object.values(catalog)) {
    assert(width > 0 && Number.isFinite(layer))
    for (const [x, z, y, base] of pts) {
      assert(Number.isFinite(y))
      if (base != null) assert(y - base > 3)
      const key = x + ',' + z
      if (seen.has(key)) {
        assert.equal(y, seen.get(key))
        common++
      }
      seen.set(key, y)
    }
  }
  assert(common > 300)
  assert(Math.max(...catalog[37312440][4].map((p) => p[2])) > 70)
  assert(Math.max(...catalog[172091101][4].map((p) => p[2])) < 20)
})
test('Crossing decks are independently paved and selectable above a surface road', () => {
  const grid = { x: -35, z: -35, n: 15, values: new Float32Array(225).fill(3) }
  const strip = (id, kind, a, b, dx, dz, y) => ({
    road: { id, kind, lanes: 2, tier: 4, width: 7, one: true, points: [a, b, a + dx * 40, b + dz * 40] },
    length: 40,
    offset: 0,
    a,
    b,
    dx,
    dz,
    start: 0,
    end: 0,
    heights: [y, y],
  })
  const strips = [strip(1, 0, -20, 0, 1, 0, 3), strip(2, 1, 0, -20, 0, 1, 10), strip(3, 1, -20, 0, 1, 0, 17)]
  const map = roadIndex(strips),
    mesh = pave(strips, [], grid)
  for (const y of [3, 10, 17]) {
    const road = locate(grid, map, 0, 0, true, y)
    assert.equal(road.ground, y)
    assert(
      mesh.p.some(
        (v, i) => i % 3 === 1 && v === y && Math.abs(mesh.p[i - 1]) < 2 && Math.abs(mesh.p[i + 1]) < 2,
      ),
    )
  }
})
test('Rio–Niterói joins remain driveable on both sides of a way split', async () => {
  let tile
  globalThis.self = {
    postMessage: (t) => {
      tile = t
    },
  }
  await import('../src/paving.worker.ts')
  await self.onmessage({ data: { x: 28955, z: -5588, cells: [] } })
  assert(!tile.error)
  const index = roadIndex(tile.segments)
  let previous
  const main = tile.segments.filter((s) => [5082900, 37312440].includes(s.road.id)).sort((a, b) => a.a - b.a)
  assert(new Set(main.map((s) => s.road.id)).size === 2)
  for (const s of main) {
    for (let i = 0; i <= s.length; i++) {
      const [x, z] = at(s, i, 0)
      const h = roadHeight(tile.g, s, x, z, i / s.length)
      const actual = locate(tile.g, index, x, z, true, previous ?? h)
      assert(Math.abs(actual.ground - h) < 0.15)
      if (previous !== undefined) assert(Math.abs(previous - actual.ground) < 0.16)
      previous = actual.ground
    }
  }
})
test('All mapped storefront categories select valid interior images', () => {
  const shops = JSON.parse(gunzipSync(readFileSync('public/data/lojas.bin')))
  for (const shop of shops) {
    const id = interior(shop, -1)
    assert(id >= 0 && id < 32, shop[3])
  }
  assert.equal(interior([0, 0, 'Banco do Brasil', 'bank'], 0), 16)
  assert.equal(interior([0, 0, 'Pizzaria', 'restaurant'], 0), 11)
})

test('Traffic on a viaduct only blocks vehicles on that level', async () => {
  const { Traffic } = await import('../src/traffic.ts')
  const t = Object.create(Traffic.prototype)
  t.enabled = true
  t.root = { visible: true }
  t.agents = [{ x: 0, z: 0, y: 14, yaw: 0 }]
  assert(!t.blocked(0, 0, 0.9, 3))
  assert(t.blocked(0, 0, 0.9, 14))
})
test('An open space below a bridge remains accessible on foot', async () => {
  const { StreetMap } = await import('../src/streetMap.ts')
  const s = new StreetMap()
  s.terrain = () => 2
  const strip = {
    road: { id: 1, kind: 1, lanes: 2, tier: 4, width: 7, one: true, points: [-20, 0, 20, 0] },
    length: 40,
    offset: 0,
    a: -20,
    b: 0,
    dx: 1,
    dz: 0,
    start: 0,
    end: 0,
    heights: [11, 11],
  }
  s.bind([strip], { x: -35, z: -35, n: 15, values: new Float32Array(225).fill(2) }, [])
  for (let z = -6; z <= 6; z += 0.25) assert.equal(s.locate(0, z, false, 2).ground, 2)
  assert.equal(s.locate(0, 0, false, 11).ground, 11)
})
