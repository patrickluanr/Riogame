import './bootstrap.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
const { Batch } = await import('../src/mesh.ts')
const { Bucket } = await import('../src/surface.ts')
const { furnishPracas, curbDetail } = await import('../src/pracas.ts')

const pool = [0, 0, 'pool', 12, [-4, -4, 4, -4, 4, 4, -4, 4]]
function generate(list, free = () => true, height = () => 2) {
  const batch = new Batch(),
    sites = new Bucket(),
    roads = new Bucket()
  const bodies = [],
    names = []
  for (const site of list) sites.add(site, -10, -10, 10, 10)
  if (!list.some((row) => row[2] === 'pool'))
    roads.add({ a: -15, b: 0, length: 30, dx: 1, dz: 0, road: { kind: 0, width: 5 } }, -20, -20, 20, 20)
  const dry = furnishPracas(batch, sites, 0, 0, free, height, roads, (v) => bodies.push(v), names)
  assert(batch.p.every(Number.isFinite))
  assert(batch.ix.every((i) => i >= 0 && i < batch.p.length / 3))
  return { batch, bodies, names, dry, kinds: batch.fx.filter((_, i) => !(i % 2)) }
}

test('pool interiors exclude furnishings and reject obstructions and steep terrain', () => {
  const table = [0, 0, 'table', 13]
  const { kinds, bodies, dry } = generate([pool, table])
  assert.equal(kinds.filter((k) => k === 64).length, 4)
  assert.equal(bodies.length, 4)
  assert.equal(dry(0, 0), false)
  assert.equal(dry(5, 0), true)
  assert.equal(generate([pool], (x, z, r) => Math.hypot(x, z) > r + 0.2).batch.p.length, 0)
  assert.equal(generate([pool], undefined, (x) => 4 + 0.2 * x).bodies.length, 0)
})
test('mapped banca signs face the nearest street from either kerb', () => {
  for (const z of [-7, 7]) {
    const { names, batch, kinds, bodies } = generate([[0, z, 'banca', 99]])
    assert.equal(names[0][3], 'newsagent')
    assert.equal(bodies.length, 1)
    for (const k of [37, 68]) {
      const index = kinds.indexOf(k)
      assert(index >= 0)
      assert(Math.abs(batch.p[index * 3 + 2]) < Math.abs(z))
    }
  }
})
test('tables and playgrounds need flat open space away from traffic', () => {
  for (const kind of ['play', 'table', 'square', 'garden']) {
    const point = [0, 6, kind, 86]
    const { batch } = generate([point])
    assert(batch.ix.length > 0)
    assert.deepEqual(batch.p, generate([point]).batch.p)
    assert.equal(generate([[0, 2, kind, 86]]).batch.p.length, 0)
    assert.equal(generate([point], () => false).batch.p.length, 0)
    assert.equal(generate([point], undefined, (x) => 2 + x * 0.3).batch.p.length, 0)
  }
})
test('street furniture stays in the reserved kerb strip', () => {
  for (let i = 0; i < 5; i++) {
    const b = new Batch()
    const bodies = []
    curbDetail(b, 0, 0, 0, 0, i, (v) => bodies.push(v))
    assert(bodies.length)
    for (let j = 0; j < b.p.length; j += 3) {
      assert(Math.abs(b.p[j]) < 1)
      assert(Math.abs(b.p[j + 2]) < 0.52)
    }
  }
})
test('mapped public spaces carry valid site ids and basin outlines', () => {
  const rows = JSON.parse(gunzipSync(readFileSync('public/data/pracas.bin')))
  const seen = new Set()
  for (const [x, z, kind, id, ring] of rows) {
    assert(Number.isFinite(x + z) && Number.isSafeInteger(id))
    seen.add(kind)
    if (kind === 'pool' || kind === 'fountain')
      assert(ring.length >= 6 && ring.length % 2 === 0 && ring.every(Number.isFinite))
    else assert.equal(ring, undefined)
  }
  assert.deepEqual(seen, new Set(['pool', 'fountain', 'table', 'square', 'play', 'garden', 'park', 'banca']))
})

test('planting bed fits the street grade and rejects a kerb step', async () => {
  const { treeBed } = await import('../src/pracas.ts')
  const s = { dx: .6, dz: .8 }
  const b = new Batch()
  assert(!treeBed(b, 0, 4, 0, s, 1, 11, x => x > 0 ? 4.135 : 4))
  assert.equal(b.p.length, 0)
  const slope = (x, z) => 4 + x * .058 - z * .028
  assert(treeBed(b, 0, 4, 0, s, 1, 11, slope))
  for (let i = 0; i < b.p.length; i += 3) {
    const [x, y, z] = b.p.slice(i, i + 3)
    assert(Math.abs(y - slope(x, z)) < .16)
    assert(Math.abs(x * s.dz - z * s.dx) <= .54)
  }
  assert(b.ix.every(i => i * 3 < b.p.length))
})
