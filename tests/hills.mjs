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
const { roadbed } = await import('../src/roadbed.ts')
const { gradeAt, roadIndex, locate } = await import('../src/surface.ts')
test('bench a road across a hillside without erasing its uphill grade', () => {
  const g = {
    x: -100,
    z: -100,
    n: 41,
    values: Float32Array.from({ length: 1681 }, (_, k) => 100 + (k % 41) * 0.54 + Math.floor(k / 41) * 3),
  }
  const s = { a: -80, b: 0, dx: 1, dz: 0, length: 160, road: { width: 8, tier: 3, kind: 0 } }
  const raw = roadbed(g, [s])
  const tilt = (grid) => Math.abs(gradeAt(grid, 0, 3) - gradeAt(grid, 0, -3))
  assert(tilt(g) < tilt(raw) * 0.15)
  assert(Math.abs(gradeAt(g, 20, 0) - gradeAt(g, -20, 0) - 4.32) < 0.1)
  assert.equal(gradeAt(g, 0, 60), gradeAt(raw, 0, 60))
})
test('Túnel Velho has a continuous drivable floor below the hillside and a lit liner', async () => {
  globalThis.fetch = async (p) => new Response(readFileSync('public' + p))
  let tile
  globalThis.self = {
    postMessage: (r) => {
      tile = r
    },
  }
  await import('../src/paving.worker.ts')
  await self.onmessage({ data: { x: 25470, z: 4530, cells: [] } })
  assert.equal(tile.error, undefined)
  const path = tile.segments.filter((s) => s.road.id === 14520437).sort((a, b) => a.offset - b.offset)
  assert(path.length > 1)
  const idx = roadIndex(tile.segments)
  let cover = 0,
    ref = path[0].heights[0]
  for (const s of path) {
    for (let k = 0; k <= s.length; k++) {
      const x = s.a + s.dx * k,
        z = s.b + s.dz * k
      const hit = locate(tile.g, idx, x, z, true, ref)
      assert(Math.abs(hit.ground - ref) < 0.5)
      ref = hit.ground
      cover = Math.max(cover, gradeAt(tile.g, x, z) - ref)
    }
  }
  assert(cover > 8)
  assert(tile.scene.props.fx.some((v, i) => i % 2 === 0 && v === 4))
  assert(tile.geo.p.every(Number.isFinite))
})

test('clearance keeps the original survey intact and removes only flagged records', async () => {
  globalThis.fetch = async (p) => new Response(readFileSync('public' + p))
  const { file, read, parcels } = await import('../src/data.ts')
  const table = JSON.parse(readFileSync('public/data/clearance.json'))
  const id = Number(Object.keys(table).sort((a, b) => table[b].length - table[a].length)[0])
  const src = new Int16Array(await read(file('buildings', id)))
  const filtered = await parcels(id)
  const omit = new Set(table[id])
  let kept = 0
  for (let i = 0; i < src.length;) {
    const start = i,
      n = src[i]
    i += 4
    for (let j = 0; j < n; j++) i += 1 + 2 * src[i]
    if (omit.delete(start)) continue
    assert.deepEqual(filtered.subarray(kept, kept + i - start), src.subarray(start, i))
    kept += i - start
  }
  assert.equal(omit.size, 0)
  assert.equal(filtered.length, kept)
  assert(kept < src.length)
})
