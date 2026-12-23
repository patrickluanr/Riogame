import './bootstrap.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const { asset, cellName, file, fetchJson, read } = await import('../src/data.ts')
const { toWorld, toGeographic, game } = await import('../src/game.ts')
const { body, carBody, touches, overlaps, crosses } = await import('../src/collision.ts')

// --- asset(): idempotence and data-version stamp ---------------------------

test('asset() is idempotent and stamps data/materials with a version', () => {
  for (const p of ['data/buildings/1_2.bin', 'materials/sky.jpg', '/data/region.json']) {
    assert.equal(asset(asset(p)), asset(p), `asset not idempotent for ${p}`)
  }
  // In Node there is no import.meta.env, so the stamp may be absent here;
  // when present it must be a single ?v= parameter, never doubled.
  const stamped = asset('data/buildings/1_2.bin')
  assert.ok((stamped.match(/\?v=/g) ?? []).length <= 1, stamped)
  assert.equal(asset(file('buildings', 41)), file('buildings', 41))
})

test('data version stamp is wired through vite define into data.ts', () => {
  const vite = readFileSync('vite.config.js', 'utf8')
  assert.match(vite, /VITE_DATA_VERSION/)
  const data = readFileSync('src/data.ts', 'utf8')
  assert.match(data, /VITE_DATA_VERSION/, 'src/data.ts must read the version define')
})

test('cellName/file tile naming', () => {
  assert.equal(cellName(0), '0_0')
  assert.equal(cellName(41), '1_1')
  assert.equal(cellName(40 * 23 + 39), '39_23')
  assert.ok(file('land', 41).endsWith('data/land/1_1.bin') || file('land', 41).includes('data/land/1_1.bin?v='))
  assert.ok(file('color', 41, 'webp').includes('data/color/1_1.webp'))
})

// --- game.ts: coordinate round-trip and NaN guard --------------------------

test('coordinate round-trip lat/lon -> world -> lat/lon', () => {
  // Copacabana, Centro, Galeao-ish points inside the map bounds.
  for (const [lat, lon] of [
    [-22.9711, -43.1822],
    [-22.9068, -43.1729],
    [-22.8099, -43.2505],
    [-23.0, -43.4],
  ]) {
    const w = toWorld(lat, lon)
    assert.ok(Math.abs(w.x) < 40000 && Math.abs(w.z) < 24000, `outside map ${lat},${lon}`)
    const back = toGeographic(w.x, w.z)
    assert.ok(Math.abs(back.latitude - lat) < 1e-6, `${back.latitude} vs ${lat}`)
    assert.ok(Math.abs(back.longitude - lon) < 1e-6, `${back.longitude} vs ${lon}`)
  }
})

test('rio.enter rejects NaN/Infinity coordinates instead of poisoning state', async () => {
  let entered = false
  const world = {
    scene: {},
    camera: {},
    renderer: {},
    city: { ready: true, ground: () => 0, cells: new Map() },
    pilot: {
      view: { x: 0, y: 0, z: 0 },
      ground: {
        avenue: { ready: false, center: { x: 0, y: 0 } },
        pos: { x: 0, y: 0, z: 0 },
        mode: 'drive',
        yaw: 0,
        speed: 0,
        gear: 1,
        flying: false,
        driving: true,
        hood: false,
        street: '',
        enter: async () => {
          entered = true
        },
      },
    },
  }
  const rio = game(world)
  await assert.rejects(() => rio.enter('drive', NaN, -43.18), RangeError)
  await assert.rejects(() => rio.enter('drive', -22.97, Infinity), RangeError)
  await assert.rejects(() => rio.enter('flight', NaN, NaN), RangeError)
  assert.equal(entered, false, 'ground.enter must not run for invalid coordinates')
  await rio.enter('drive', -22.9711, -43.1822)
  assert.equal(entered, true)
})

// --- collision.ts edge cases ------------------------------------------------

test('overlaps: touching counts, separation and pad behave', () => {
  const a = body(0, 0, 0, 1, 2)
  assert.equal(overlaps(a, body(0, 0, 0, 1, 2)), true, 'identical bodies overlap')
  assert.equal(overlaps(a, body(2, 0, 0, 1, 2)), true, 'edges exactly touching overlap')
  assert.equal(overlaps(a, body(2.01, 0, 0, 1, 2)), false, 'just separated')
  assert.equal(overlaps(a, body(2.01, 0, 0, 1, 2), 0.02), true, 'pad bridges the gap')
  assert.equal(overlaps(a, body(0, 4.01, 0, 1, 2)), false, 'separated along length')
  // Rotated 90 degrees: half extents swap roles.
  const r = body(0, 0, Math.PI / 2, 1, 2)
  assert.equal(overlaps(a, body(0, 2.9, Math.PI / 2, 1, 2)), true, 'rotated width faces z')
  assert.equal(overlaps(a, body(0, 3.1, Math.PI / 2, 1, 2)), false)
  assert.equal(overlaps(r, body(3.9, 0, Math.PI / 2, 1, 2)), true, 'rotated lengths face x')
  assert.equal(overlaps(r, body(4.1, 0, Math.PI / 2, 1, 2)), false)
  assert.equal(overlaps(carBody(0, 0, 0), carBody(30, 0, 0)), false)
})

test('touches: circle vs oriented box, corner distance', () => {
  const a = body(0, 0, 0, 1, 2)
  assert.equal(touches(a, 0, 0, 0), true, 'centre inside')
  assert.equal(touches(a, 1.5, 0, 0.5), true, 'exactly at radius')
  assert.equal(touches(a, 1.51, 0, 0.5), false)
  // Corner: dx beyond halfWidth 0.3, dz beyond halfLength 0.4 -> dist 0.5.
  assert.equal(touches(a, 1.3, 2.4, 0.5), true)
  assert.equal(touches(a, 1.3, 2.4, 0.49), false)
})

test('crosses: wall segment through, beside, and containing the body', () => {
  const a = body(0, 0, 0, 1, 2)
  // Square ring around the body: walls cross the box.
  assert.equal(crosses(a, [-5, -5, 5, -5, 5, 5, -5, 5]), false, 'ring far away, no wall through box')
  // Wall segment straight through the middle.
  assert.equal(crosses(a, [-5, 0, 5, 0, 5, 10, -5, 10]), true)
  // Wall just outside the half width.
  assert.equal(crosses(a, [1.1, -5, 1.1, 5, 10, 5, 10, -5]), false)
  // Wall exactly on the edge.
  assert.equal(crosses(a, [1, -5, 1, 5, 10, 5, 10, -5]), true)
})

// --- data.ts failure paths with stubbed fetch -------------------------------

function stubFetch(handler) {
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init })
    return handler(calls.length, url, init)
  }
  return { calls, restore: () => (globalThis.fetch = original) }
}

test('fetchJson: 404 rejects, transient 500s retry then succeed', async () => {
  let s = stubFetch(() => new Response('nope', { status: 404 }))
  try {
    await assert.rejects(() => fetchJson('data/missing.json'))
  } finally {
    s.restore()
  }
  s = stubFetch((n) =>
    n < 3 ? new Response('err', { status: 503 }) : Response.json({ ok: true }),
  )
  try {
    assert.deepEqual(await fetchJson('data/flaky.json'), { ok: true })
    assert.equal(s.calls.length, 3, 'two failures then success')
  } finally {
    s.restore()
  }
})

test('fetchJson/read pass an abort signal (timeout wiring)', async () => {
  const s = stubFetch(() => Response.json({}))
  try {
    await fetchJson('data/x.json')
    assert.ok(s.calls[0].init?.signal instanceof AbortSignal, 'fetch must carry a timeout signal')
  } finally {
    s.restore()
  }
})

test(
  'fetchJson: a hung connection is aborted by the timeout and retried, then rejects',
  { timeout: 10000 },
  async () => {
    // data.ts arms a 15 s deadline per attempt (AbortSignal.timeout, or an
    // AbortController + setTimeout fallback) and retries twice. Waiting
    // that out would add ~46 s to the suite, so compress only the clock:
    // record the deadline data.ts requests, then hand back a signal that
    // aborts in 50 ms; likewise shrink any >=5 s setTimeout (the fallback
    // path's abort timer) to 50 ms. Backoff timers (300/600 ms) run for
    // real. The fetch stub itself never resolves — only the abort ends it,
    // exactly like a hung connection in the browser.
    const realTimeoutSignal = AbortSignal.timeout
    const realSetTimeout = globalThis.setTimeout
    const deadlines = []
    AbortSignal.timeout = (ms) => {
      deadlines.push(ms)
      return realTimeoutSignal.call(AbortSignal, 50)
    }
    globalThis.setTimeout = (fn, ms, ...args) =>
      realSetTimeout(fn, ms >= 5000 ? 50 : ms, ...args)
    const s = stubFetch(
      (_n, _url, init) =>
        new Promise((_resolve, reject) => {
          const signal = init?.signal
          assert.ok(signal instanceof AbortSignal, 'hung fetch must carry a timeout signal')
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        }),
    )
    const started = Date.now()
    try {
      await assert.rejects(() => fetchJson('data/hung.json'))
    } finally {
      s.restore()
      AbortSignal.timeout = realTimeoutSignal
      globalThis.setTimeout = realSetTimeout
    }
    assert.equal(s.calls.length, 3, 'initial attempt plus two retries, each aborted')
    assert.ok(
      deadlines.every((ms) => ms >= 1000),
      `deadline must be a real hang bound, got ${deadlines}`,
    )
    assert.ok(Date.now() - started < 5000, 'compressed clock keeps the suite fast')
  },
)

test('read: corrupt gzip rejects; valid gzip round-trips; fail-then-succeed retries', async () => {
  let s = stubFetch(() => new Response(new Uint8Array([1, 2, 3, 4])))
  try {
    await assert.rejects(() => read('data/corrupt.bin'))
  } finally {
    s.restore()
  }
  const payload = new Int16Array([10, -20, 30, 4000])
  const gz = gzipSync(Buffer.from(payload.buffer))
  s = stubFetch((n) =>
    n === 1 ? new Response('err', { status: 500 }) : new Response(gz),
  )
  try {
    const buf = await read('data/flaky.bin')
    assert.deepEqual([...new Int16Array(buf)], [...payload])
    assert.ok(s.calls.length >= 2, 'transient failure retried')
  } finally {
    s.restore()
  }
})

// --- grep invariants ---------------------------------------------------------

test('invariants: no Math.random, no any, no ts-ignore in src', () => {
  const offenders = []
  for (const name of readdirSync('src')) {
    if (!name.endsWith('.ts')) continue
    const text = readFileSync('src/' + name, 'utf8')
    for (const [i, line] of text.split('\n').entries()) {
      const code = line.replace(/\/\/.*$/, '')
      if (/Math\.random/.test(code)) offenders.push(`${name}:${i + 1} Math.random`)
      if (/:\s*any\b|as any\b|<any>/.test(code)) offenders.push(`${name}:${i + 1} any`)
      if (/@ts-(ignore|expect-error|nocheck)/.test(line)) offenders.push(`${name}:${i + 1} ts suppression`)
      // Shared uniforms: World.uniforms is spread into every material and
      // entries are shared {value} objects — replacing an entry
      // (uniforms.x = …, shared['x'] = …) after materials exist silently
      // desyncs them; mutate .value instead. Creating the object
      // (uniforms: {…}, this.uniforms = {…}) and per-material extras added
      // on top of a spread are not entry replacement and stay legal.
      if (/\b(?:uniforms|shared)\s*(?:\.\s*\w+|\[[^\]]+\])\s*=(?!=)/.test(code))
        offenders.push(`${name}:${i + 1} shared-uniform entry replacement`)
    }
  }
  assert.deepEqual(offenders, [])
})

test('car contact reflects the normal impact and retains lateral motion', async () => {
  const { carBody, body, circleContact, boxContact, crosses, rebound } = await import('../src/collision.ts')
  const car = carBody(0, 0, 0)
  const normal = { x: 0, z: 0 }
  assert(circleContact(car, 0, -2.35, .22, normal))
  assert.deepEqual(normal, { x: 0, z: 1 })
  const direct = rebound(0, -30, normal)
  assert(direct.z > 0 && direct.z < 7)
  assert.equal(direct.impact, 30)
  assert(boxContact(car, body(1.2, 0, 0, .4, 4), normal))
  const scrape = rebound(3, -24, normal)
  assert(scrape.x < 0 && scrape.x > -1)
  assert(scrape.z < -22)
  assert(crosses(car, [.91, -5, 2, -5, 2, 5, .91, 5], normal))
  assert(normal.x < -.99 && Math.abs(normal.z) < 1e-5)
})
