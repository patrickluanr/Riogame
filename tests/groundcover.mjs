import './bootstrap.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { readFileSync } from 'node:fs'
const { Batch } = await import('../src/mesh.ts')
const { loadCover, plantCover } = await import('../src/groundcover.ts')
const { drape } = await import('../src/grass.ts')
const { streetLitter } = await import('../src/litter.ts')
const { roadIndex } = await import('../src/surface.ts')

test('ground cover preserves the location of Jardim Botânico lawns across moving windows', async () => {
  globalThis.fetch = async path => new Response(readFileSync('public' + path))
  const a = await loadCover(21995.8,5275.2)
  const b = await loadCover(22065.8,5275.2)
  assert.equal(a.pixels.length, 16384)
  assert(a.pixels.filter(Boolean).length > 7000)
  for (let i = 0; i < 128; i++)
    assert.deepEqual(a.pixels.slice(i*128+35,i*128+128),b.pixels.slice(i*128,i*128+93))
})

const line = {
  a: 0, b: 0, dx: 1, dz: 0, offset: 0, length: 200,
  road: { id: 455, name: 'Rua A', tier: 2, width: 8, kind: 0 },
  walkSpan: [2, 2],
}

test('grass rejects streets, sidewalks, wet terrain and unavailable planting space', () => {
  const cover = { x: 0, z: -128, pixels: new Uint8Array(128*128).fill(85) }
  plantCover(cover, new Batch(), roadIndex([line]), (x,z) => z < -10 ? 0 : 3, x => x < 140)
  const value = (x,z) => cover.pixels[(z/2+64)*128+x/2]
  for (const z of [-16,-6,-2,0,2,6]) assert.equal(value(50,z),0)
  assert.equal(value(50,10),85)
  assert.equal(value(146,10),0)
})

test('blades root in the active triangle plane, skipping skirts and absent samples', () => {
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute([0,3,0,10,4,0,0,5,10,0,-67,0],3))
  geo.setIndex([0,1,2,0,1,3])
  const cover = {x: 22000,z: 5270,pixels:new Uint8Array(128*128).fill(85)}
  cover.pixels[0] = 0
  const planes = new Float32Array(3*128*128)
  drape(geo,22000,5270,cover,planes)
  assert.equal(planes[0],0)
  const i = (128+2)*3
  assert(Math.abs(planes[i]-3.8)<1e-6)
  assert(Math.abs(planes[i+1]-.1)<1e-6)
  assert(Math.abs(planes[i+2]-.2)<1e-6)
  assert.equal(planes[3*6],0)
})

test('curb drifts are reproducible, have valid geometry and leave crossings clear', () => {
  function samples(blocked) {
    const b = new Batch()
    streetLitter(b,[line],[],100,0,() => 3,() => true,() => blocked)
    return b
  }
  const batch = samples(false)
  assert(batch.ix.length > 50)
  assert(batch.ix.every(i => i >= 0 && i*3 < batch.p.length))
  assert(batch.p.every(Number.isFinite))
  assert.deepEqual(batch,samples(false))
  assert.equal(samples(true).p.length,0)
})

test('forest clusters are stable, stay within the surveyed mask and do not wrap rows', async () => {
  const { canopyCell } = await import('../src/canopy.ts')
  const mask = new Uint8Array(40000)
  const sample = k => {
    const out = []
    canopyCell(mask, 73, k, -14000, 2000, (...tree) => out.push(tree))
    return out
  }
  assert.deepEqual(sample(199), [])
  mask[199] = mask[200] = 1
  assert.equal(sample(199).length, 1)
  assert.equal(sample(200).length, 1)
  mask.fill(1)
  const grove = []
  for (let j = 10; j < 16; j++) for (let i = 10; i < 16; i++) {
    const k = j * 200 + i
    const group = sample(k)
    assert.deepEqual(group, sample(k))
    assert.equal(group.filter(t => !t[3]).length, 1)
    for (const [x, z, size] of group) {
      assert.equal(Math.floor((x + 14000) / 10), i)
      assert.equal(Math.floor((z - 2000) / 10), j)
      assert(size > .56 && size < 1.42)
      for (const [u, v] of grove) assert(Math.hypot(u - x, v - z) >= 3.29)
      grove.push([x, z])
    }
  }
  assert(grove.length > 36 * 3)
})
