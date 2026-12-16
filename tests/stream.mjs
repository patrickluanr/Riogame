import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
registerHooks({
  resolve(id, context, next) {
    if (id.startsWith('.') && context.parentURL?.includes('/src/') && !id.endsWith('.ts'))
      return next(id + '.ts', context)
    return next(id, context)
  },
})

test('Freyssinet viaduct keeps its height as the southern endpoint leaves the streamed terrain grid', async () => {
  const json = (name) => JSON.parse(readFileSync('public/data/' + name + '.json'))
  const region = json('region'),
    buildings = json('buildings').cells
  const all = Object.keys(region).map((k) => ({
    id: +k,
    x: (+k % 40) * 2000 - 40000,
    z: Math.floor(+k / 40) * 2000 - 24000,
    canBuild: !!buildings[k],
  }))
  let tile
  globalThis.fetch = async (p) => new Response(readFileSync('public' + p))
  globalThis.self = {
    postMessage: (r) => {
      tile = r
    },
  }
  await import('../src/paving.worker.ts')
  async function load(x, z) {
    const cells = all.filter((c) => Math.abs(c.x + 1000 - x) < 1520 && Math.abs(c.z + 1000 - z) < 1520)
    await self.onmessage({ data: { x, z, cells } })
    assert.equal(tile.error, undefined)
    for (const g of [tile.geo, tile.scene.props, tile.scene.facades]) {
      assert.ok(g.p.every(Number.isFinite))
      assert.ok(g.ix.every((i) => i < g.p.length / 3))
    }
    return new Map(tile.segments.filter((s) => s.road.id === 134868626).map((s) => [s.offset, s.heights]))
  }
  const a = await load(23626, 788),
    b = await load(23626, 422)
  let common = 0
  for (const [station, values] of a) {
    const other = b.get(station)
    if (!other) continue
    assert.equal(values.length, other.length)
    assert.ok(values.length > 1)
    for (let i = 0; i < values.length; i++) assert.ok(Math.abs(values[i] - other[i]) < 0.00001)
    common++
  }
  assert.ok(common > 2)
})
