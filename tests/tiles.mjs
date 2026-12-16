import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

const json = (name) => JSON.parse(readFileSync('public/data/' + name + '.json'))
const tile = (name, k, ext = 'bin') =>
  'public/data/' + name + '/' + (k % 40) + '_' + Math.floor(k / 40) + '.' + ext
const read = (name, k) => gunzipSync(readFileSync(tile(name, k)))
test('All published map cells and materials are present', () => {
  for (const k of Object.keys(json('region'))) {
    assert.ok(existsSync(tile('color', k, 'webp')))
    assert.ok(existsSync(tile('land', k)))
  }
  for (const type of ['trees', 'streets', 'routes'])
    for (const k of json(type)) assert.ok(existsSync(tile(type, k)))
  assert.equal(Object.keys(json('region')).length, 672)
  assert.equal(json('routes').length, 603)
  assert.equal(gunzipSync(readFileSync('public/data/region.bin')).length, 2001 * 1201 * 2)
  assert.equal(gunzipSync(readFileSync('public/data/horizon.bin')).length, 1101 * 901 * 2)
})
test('Building rings have valid record lengths, winding and descending height', () => {
  const info = json('buildings')
  let total = 0
  for (const [k, [count]] of Object.entries(info.cells)) {
    const b = read('buildings', k),
      a = new Int16Array(b.buffer, b.byteOffset, b.length / 2)
    let i = 0,
      previous = Infinity,
      n = 0
    while (i < a.length) {
      n++
      const rings = a[i],
        h = a[i + 2]
      assert.ok(rings > 0 && h >= 5 && h <= previous)
      previous = h
      i += 4
      for (let m = 0; m < rings; m++) {
        const points = a[i++]
        assert.ok(points >= 3 && i + 2 * points <= a.length)
        let winding = 0
        for (let j = 0; j < points; j++) {
          const u = i + j * 2,
            v = i + ((j + 1) % points) * 2
          winding += a[u] * a[v + 1] - a[u + 1] * a[v]
        }
        assert.ok(m ? winding < 0 : winding > 0, 'Invalid ring in ' + k + ' at ' + i)
        i += points * 2
      }
    }
    assert.equal(count, n)
    total += n
  }
  assert.equal(total, info.envelope.roofPolygons)
})
test('The waterfront has mapped roads, bike lanes, pedestrian paths and traffic fixtures', () => {
  const [roads, features] = JSON.parse(read('routes', 593))
  assert.ok(roads.some((a) => a[1] === 'Avenida Atlântica' && a[3] === 3))
  assert.ok(roads.some((a) => a[2] === -1))
  assert.ok(roads.some((a) => a[1].includes('Calçadão')))
  assert.ok(features.some((a) => a[2] === 1))
})

test('Waterfront geometry and boat clearances match the processed dataset', () => {
  const { piers, boats, buoys } = json('marina')
  assert.equal(piers.length, 305)
  assert.equal(boats.length, 533)
  assert.equal(buoys.length, 37)
  for (const [, rings] of piers)
    for (const v of rings) {
      assert.ok(v.length >= 6 && v.length % 2 === 0)
      assert.ok(v.every(Number.isFinite))
    }
  const dem = new Map()
  for (let k = 0; k < boats.length; k++) {
    const [x, z, kind, len, yaw] = boats[k]
    assert.ok(kind >= 0 && kind <= 3 && Number.isFinite(yaw))
    for (let i = 0; i < k; i++) {
      const [u, v, , length] = boats[i]
      assert.ok((u - x) ** 2 + (v - z) ** 2 >= (0.56 * (len + length) + 4) ** 2 - 0.0001)
    }
    const id = Math.floor((x + 40000) / 2000) + 40 * Math.floor((z + 24000) / 2000)
    if (!existsSync(tile('land', id))) continue
    if (!dem.has(id)) {
      const bytes = read('land', id)
      const h = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2)
      for (let i = 1; i < h.length; i++) if (i % 401) h[i] += h[i - 1]
      dem.set(id, h)
    }
    const index = Math.floor(((x + 40000) % 2000) / 5) + 401 * Math.floor(((z + 24000) % 2000) / 5)
    assert.ok([0, 1, 401, 402].every((i) => dem.get(id)[index + i] < 0))
  }
})
