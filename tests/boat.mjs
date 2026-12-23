import './bootstrap.mjs'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import test from 'node:test'
const { Channel, Hull, launches } = await import('../src/hydrodynamics.ts')
const { waterHeight, waterGrid, exposure } = await import('../src/swell.ts')
const marine = JSON.parse(readFileSync('public/data/marina.json'))
const cells = new Map()
function terrain(x, z) {
  const i = Math.floor((x + 40000) / 2000),
    j = Math.floor((z + 24000) / 2000),
    id = i + 40 * j
  if (!cells.has(id)) {
    const buf = gunzipSync(readFileSync('public/data/land/' + i + '_' + j + '.bin'))
    const a = new Int16Array(buf.buffer, buf.byteOffset, buf.length / 2)
    for (let n = 1; n < a.length; n++) if (n % 401) a[n] += a[n - 1]
    cells.set(id, a)
  }
  return (
    cells.get(id)[Math.round((x + 40000 - i * 2000) / 5) + 401 * Math.round((z + 24000 - j * 2000) / 5)] / 4
  )
}
test('three launches and straight departures clear real elevation cells and marina geometry', () => {
  const channel = new Channel(terrain)
  channel.index(marine)
  for (const { name, x, z, yaw } of launches) {
    for (let i = 0; i < 140; i++)
      assert(channel.fits(x + i * Math.sin(yaw), z - i * Math.cos(yaw), yaw), name + ' ' + i)
  }
})
test('wet hull remains stable across frame rates, banks in turns and slows astern', () => {
  const channel = new Channel(() => 0)
  function simulate(hz) {
    const b = new Hull()
    b.reset(26900, 5580, 0, 0, 1)
    for (let i = 1; i <= hz * 7; i++) b.advance(channel, 1 / hz, i / hz, 1, 1, i > hz * 6 ? 0.8 : 0, false)
    assert(b.roll < 0 && b.yaw > 0 && b.drift < 0)
    assert(b.speed > 19 && b.speed < 30)
    return b
  }
  const a = simulate(20),
    b = simulate(60)
  for (const key of ['x', 'z', 'yaw', 'y', 'pitch', 'roll', 'speed'])
    assert(Math.abs(a[key] - b[key]) < 0.0001, key)
  for (let i = 1; i <= 360; i++) a.advance(channel, 1 / 60, 7 + i / 60, 1, -1, 0, false)
  assert(a.speed < 0 && a.speed > -7)
})
test('swell is weather dependent, with calm sheltered water and fine geometry around the eye', () => {
  assert(exposure(23340, 5300) === 0)
  assert(exposure(30000, 9000) === 1)
  const h = waterHeight(30000, 9000, 1, 0)
  assert(Math.abs(h * 1.65 - waterHeight(30000, 9000, 1, 1)) < 1e-6)
  const grid = waterGrid(),
    p = grid.attributes.position
  assert(p.getX(0) < -120000)
  assert.equal(p.getX(Math.floor(p.count / 2) + 1), 0.625)
  assert(grid.index.array.every((i) => i < p.count))
})
test('high-speed impact stops before a narrow pier and permits reversing away', () => {
  const c = new Channel(() => 0)
  c.index({ piers: [[0, [[-10, -8, 10, -8, 10, -8.2, -10, -8.2]]]], boats: [], buoys: [] })
  const b = new Hull()
  b.speed = 27
  for (let i = 0; i < 15; i++) b.advance(c, 0.1, i * 0.1, 0, 1, 0, false)
  assert(b.z > -3.4 && b.z < 0)
  for (let i = 15; i < 40; i++) b.advance(c, 0.1, i * 0.1, 0, -1, 0, false)
  assert(b.z > 0)
})

test('marine index matches moored boats, buoys, mapped pier and chart orientation', () => {
  const channel = new Channel(() => 0)
  channel.index(marine)
  for (const [x, z] of [...marine.boats, ...marine.buoys]) assert(channel.blocked(x, z))
  assert(channel.blocked(26760, -3094))
  const sea = new Channel(() => 0)
  const mask = new Uint8Array(4001 * 2401)
  mask[(1200 - 80) * 4001 + 2000 + 1405] = 90
  sea.shore = mask
  assert(!sea.blocked(28100, 1600))
  assert(sea.blocked(28100, -1600))
})
