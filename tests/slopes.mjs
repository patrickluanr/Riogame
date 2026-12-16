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
globalThis.fetch = async (p) => new Response(readFileSync('public' + p))

const { gradeAt } = await import('../src/surface.ts')
const { elevation, file } = await import('../src/data.ts')
let tile
globalThis.self = {
  postMessage: (r) => {
    tile = r
  },
}
await import('../src/paving.worker.ts')
test('Three hilly districts keep average crossfall below 16 cm over 3.2 metres', async () => {
  for (const [x, z] of [
    [23500, 3300],
    [20700, 6500],
    [25500, 4380],
  ]) {
    await self.onmessage({ data: { x, z, cells: [] } })
    let before = 0,
      after = 0,
      n = 0
    const offsets = []
    const cache = new Map()
    async function height(x, z) {
      const i = Math.floor((x + 40000) / 2000),
        j = Math.floor((z + 24000) / 2000),
        id = i + j * 40
      if (!cache.has(id))
        cache.set(id, {
          x: i * 2000 - 40000,
          z: j * 2000 - 24000,
          n: 401,
          values: await elevation(file('land', id), 401),
        })
      return gradeAt(cache.get(id), x, z) * 0.25
    }
    for (const s of tile.segments) {
      if (s.road.kind || s.road.tier < 1) continue
      for (let d = 0; d < s.length; d += 5) {
        const u = s.a + d * s.dx,
          v = s.b + d * s.dz
        if (Math.hypot(u - x, v - z) > 280) continue
        offsets.push(gradeAt(tile.g, u, v) - (await height(u, v)))
        const a = [u - 1.6 * s.dz, v + 1.6 * s.dx],
          b = [u + 1.6 * s.dz, v - 1.6 * s.dx]
        const h = Math.abs((await height(...a)) - (await height(...b)))
        if (h < 0.35) continue
        before += h
        after += Math.abs(gradeAt(tile.g, ...a) - gradeAt(tile.g, ...b))
        n++
      }
    }
    assert(Math.max(...offsets) < 2.35)
    assert(offsets.filter((h) => h > 0.8).length < offsets.length * 0.065)
    assert(n > 250)
    assert(after / n < 0.16)
    assert(after < before * 0.4)
  }
})
