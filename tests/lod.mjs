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

import test from 'node:test'
import { rioSun } from '../src/solar.ts'
import { createHash } from 'node:crypto'
test('Solar direction follows Rio civil time and southern-hemisphere seasons', () => {
  for (const date of ['2024-06-21', '2024-12-21', '2024-08-05']) {
    const morning = rioSun(8, date),
      afternoon = rioSun(16, date)
    assert(morning[0] > 0.5 && afternoon[0] < -0.5)
    assert(rioSun(20, date)[1] < 0)
    assert(Math.abs(Math.hypot(...morning) - 1) < 1e-7)
  }
  assert(rioSun(12, '2024-12-21')[1] > 0.995)
  assert(rioSun(12, '2024-06-21')[2] < -0.68)
  assert.deepEqual(rioSun(12, 'bad date'), rioSun(12))
})
test('Incremental skyline and low-rise geometry reproduce a full tile without duplicate faces', async () => {
  globalThis.fetch = async (p) => new Response(readFileSync('public' + p))
  let output
  globalThis.self = {
    postMessage: (data) => {
      output = data
    },
  }
  await import('../src/blocks.worker.ts')
  const build = async (threshold, ceiling) => {
    await self.onmessage({ data: { id: 632, threshold, ceiling } })
    assert(!output.error, output.error)
    return output.chunks.map(({ p, axis, u, ix, bounds, band, spans }) => {
      let cursor = 0
      for (let i = 0; i < spans.length; i += 7) {
        const end = spans[i]
        assert(end >= cursor && end <= ix.length && end % 3 === 0)
        for (; cursor < end; cursor++) {
          for (let k = 0; k < 3; k++) {
            const coordinate = p[ix[cursor] * 3 + k]
            if (coordinate < spans[i + 1 + k] || coordinate > spans[i + 4 + k])
              assert.fail('subrange bounds cut off a facade or roof')
          }
        }
      }
      if (spans.length) assert.equal(cursor, ix.length)
      assert(band >= threshold && band < ceiling)
      assert(ix.every((x) => x < p.length / 3))
      assert(p.every((x, i) => x >= bounds[i % 3] && x <= bounds[(i % 3) + 3]))
      return createHash('sha256').update(p).update(axis).update(u).update(ix).update(spans).digest('hex')
    })
  }
  const full = await build(0, Infinity)
  assert(full.length > 3)
  const incremental = []
  let ceiling = Infinity
  for (const minimum of [32, 15, 8, 0]) {
    incremental.push(...(await build(minimum, ceiling)))
    ceiling = minimum
  }
  assert.deepEqual(incremental.sort(), full.sort())
})

test('Worker and fallback terrain masks preserve tunnel, deck, street, parking and court placement', async () => {
  const { paintMask, workerMask, mapSize } = await import('../src/streetMask.ts')
  const s = { a: 25, b: 100, dx: 0, dz: 1, length: 24, heights: [13, 14, 16] }
  const args = [
    61,
    94,
    [
      { ...s, road: { kind: -1, width: 8 } },
      { ...s, a: 42, road: { kind: 1, width: 6 } },
    ],
    new Float32Array([3, 25, 99, 30, 94, 34, 92]),
    [[54, 12, 0.4, 18, 8]],
    [[22, 72, 12, 0, [[64, 4, 80, 4, 80, 20, 64, 20], [70, 16, 74, 16, 72, 18]], [], 0]],
    [[72, 10, 0, 5.2, 1]],
  ]
  const events = []
  const context = new Proxy(
    {},
    {
      get(_, key) {
        return (...values) => events.push([key, ...values])
      },
      set(_, key, value) {
        events.push([key, value])
        return true
      },
    },
  )
  paintMask(context, ...args)
  const direct = events.splice(0)
  const original = globalThis.OffscreenCanvas
  try {
    globalThis.OffscreenCanvas = undefined
    assert.equal(workerMask(...args), undefined)
    globalThis.OffscreenCanvas = class {
      constructor(w, h) {
        this.width = w
        this.height = h
      }
      getContext() {
        return context
      }
      transferToImageBitmap() {
        return [this.width, this.height]
      }
    }
    assert.deepEqual(workerMask(...args), [mapSize, mapSize])
    assert.deepEqual(events, direct)
    assert(events.some(([key, rule]) => key === 'fill' && rule === 'evenodd'))
    assert(events.some(([key, color]) => key === 'fillStyle' && color === 'rgb(0,62,0)'))
    assert.deepEqual(
      events.filter(([key]) => key === 'strokeStyle'),
      [
        ['strokeStyle', 'rgb(0,0,20)'],
        ['strokeStyle', 'rgb(0,0,22)'],
        ['strokeStyle', '#00ff00'],
      ],
    )
    assert.deepEqual(
      events.filter(([key]) => key === 'lineTo'),
      [
        // The two mitered tunnel quads meet at both edges of the bore.
        ['lineTo', 29.21, 112],
        ['lineTo', 20.79, 112],
        ['lineTo', 20.79, 100],
        ['lineTo', 29.21, 124],
        ['lineTo', 20.79, 124],
        ['lineTo', 20.79, 112],
        ['lineTo', 30, 94],
        ['lineTo', 34, 92],
        ['lineTo', 80, 4],
        ['lineTo', 80, 20],
        ['lineTo', 64, 20],
        ['lineTo', 74, 16],
        ['lineTo', 72, 18],
        ['lineTo', 42, 124],
      ],
    )
  } finally {
    if (original) globalThis.OffscreenCanvas = original
    else delete globalThis.OffscreenCanvas
  }
})
