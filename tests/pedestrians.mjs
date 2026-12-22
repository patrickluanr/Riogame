import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false },
  appType: 'custom',
})
after(() => server.close())
const { Pedestrians } = await server.ssrLoadModule('/src/pedestrians.ts')

const strip = { dx: 1, dz: 0, offset: 0, length: 20 }
const path = [strip]
const place = (station, side, y = 2) => ({ x: station, z: side, y, heading: Math.PI / 2, seg: strip })
const walker = (extra = {}) => ({
  ...place(4, 2), path, station: 4, side: 2, sideTarget: 2, sideVel: 0,
  crossStation: 4, crossFrom: 3, crossTo: -3, crossBlockedFor: 0,
  prevX: 4, prevZ: 2, build: 1, height: 0.95, yaw: Math.PI / 2,
  state: 'walk', sign: 1, speed: 1.4, velocity: 0, hurry: 0, timer: 0,
  social: 0, seed: 0.5, group: 1, groupOff: 0, phase: 0, push: 0, rest: 0,
  ...extra,
})
const system = (overrides = {}) => Object.assign(Object.create(Pedestrians.prototype), {
  ctx: { driving: false },
  bounds: () => [-4, 4],
  site: (_, station, side) => place(station, side),
  crossSite: (_, station, side) => place(station, side),
  ...overrides,
})

test('coincident walkers separate instead of remaining stacked', () => {
  const a = walker(), b = walker({ group: 2 })
  system({ agents: [a, b] }).separate(1 / 60, 100, 100)
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 0.63)
})

test('separation moves nearby walkers, not a corner walker through its old strip', () => {
  const a = walker({ state: 'cross', corner: {}, x: 8, z: 6 })
  const b = walker({ x: 8.2, z: 6, station: 8.2, side: 6 })
  system({ agents: [a, b], bounds: () => [-8, 8] }).separate(1 / 60, 8.1, 6)
  assert.deepEqual([a.x, a.z, a.station, a.side], [8, 6, 4, 2])
  assert.ok(b.x > 8.2)
})

test('a blocked retreat can recover to a nearby validated sidewalk', () => {
  const w = walker({ state: 'cross' })
  let curbAvailable = false
  const p = system({
    crossSite: () => undefined,
    site: (_, station, side) => curbAvailable && station === 4.7 && side === 3
      ? place(station, side)
      : undefined,
  })
  const step = () => p.advanceCrossing(w, 0.1)
  for (let i = 0; i < 30; i++) step()
  assert.equal(w.crossTo, w.crossFrom)
  for (let i = 0; i < 60; i++) step()
  assert.equal(w.state, 'cross')
  assert.deepEqual([w.x, w.z], [4, 2])
  curbAvailable = true
  step()
  assert.equal(w.state, 'walk')
  assert.deepEqual([w.x, w.z, w.prevX, w.prevZ, w.side], [4.7, 3, 4.7, 3, 3])
})

test('each walking fallback still enforces the maximum step height', () => {
  const w = walker({ velocity: 1.4 })
  const p = system({ site: (_, station, side) => place(station, side, 5) })
  p.move(w, 1 / 30, [], 100, 100, false)
  assert.deepEqual([w.x, w.y, w.z], [4, 2, 2])
})

const { adultAppearance } = await server.ssrLoadModule('/src/pedestrians.ts')
const { rng } = await server.ssrLoadModule('/src/roads.ts')

test('seeded adult wardrobe spans body sizes, complexions, hair and each outfit', () => {
  const sample = []
  for (let i = 1; i <= 1200; i++) {
    const seed = Math.imul(i, 0x9e3779b1)
    const a = adultAppearance(rng(seed), i % 4 ? 0.2 : 0.8, 0, false)
    assert.deepEqual(a, adultAppearance(rng(seed), i % 4 ? 0.2 : 0.8, 0, false))
    assert.ok(a.height >= .85 && a.height <= 1.135)
    assert.ok(a.build >= .85 && a.build <= 1.19)
    assert.ok(a.morph >= -.75 && a.morph <= 1.15)
    assert.ok(a.palette.every(c => Number.isInteger(c) && c >= 0 && c <= 0xffffff))
    sample.push(a)
  }
  assert.equal(new Set(sample.map(a => a.style)).size, 8)
  assert.ok(new Set(sample.map(a => a.palette[0])).size >= 16)
  assert.ok(new Set(sample.map(a => a.palette[1])).size >= 25)
  assert.ok(new Set(sample.map(a => a.palette[2])).size >= 18)
  assert.ok(new Set(sample.map(a => a.palette[3])).size >= 19)
  assert.ok(Math.min(...sample.map(a => a.height)) < .89)
  assert.ok(Math.max(...sample.map(a => a.height)) > 1.10)
})

test('weather and exercise choose suitable clothing without affecting complexion distribution', () => {
  for (let i = 1; i < 400; i++) {
    const seed = Math.imul(i, 0x85ebca6b)
    const normal = adultAppearance(rng(seed), .25, 0, false)
    const wet = adultAppearance(rng(seed), .25, 3, false)
    const jogger = adultAppearance(rng(seed), .25, 1, true)
    assert.ok([1, 3, 5, 7].includes(wet.style))
    assert.ok([0, 2, 6].includes(jogger.style))
    assert.equal(normal.palette[0], wet.palette[0])
    assert.equal(normal.palette[0], jogger.palette[0])
    assert.equal(normal.height, wet.height)
  }
})

test('all spawned group members are adults or elderly, even a legacy negative age plan', () => {
  const s = {...strip, road: { name: 'Rua de Teste', tier: 3 }}
  const p = system({ctx: {rain: .4}})
  for (const ageBase of [-.85, .1, .75]) {
    for (let i = 0; i < 150; i++) {
      const random = rng(Math.imul(i+1, 0x9e3779b1))
      const plan = { state: 'walk', poseMode: 0, speed: 1.4, ageBase }
      const members = Array.from({length: 3}, (_, member) =>
        p.makeWalker(place(4,2), [s], 2, 4, 1, random, .5, i, member, s, plan))
      for (const w of members) {
        assert.ok(w.age >= 0 && w.age <= 1)
        assert.ok(w.height >= .85 && w.height <= 1.135)
        assert.equal(p.ageClass(w), ageBase > .5 ? 'elderly' : 'adult')
      }
      assert.equal(new Set(members.map(w => w.id)).size, 3)
      assert.ok(new Set(members.map(w => JSON.stringify(w.palette))).size > 1)
    }
  }
})

test('eight instanced silhouettes have valid matching low-detail geometry', () => {
  const p = new Pedestrians({city: {shared: {}}})
  assert.equal(p.styles.length, 16)
  for (let i = 0; i < 8; i++) {
    const near = p.styles[i].geometry
    const far = p.styles[i + 8].geometry
    for (const mesh of [p.styles[i], p.styles[i+8]]) {
      assert.equal(mesh.instanceMatrix.count, 42)
      const g = mesh.geometry
      assert.ok(g.attributes.position.array.every(Number.isFinite))
      assert.ok(g.attributes.normal.array.every(Number.isFinite))
      assert.equal(g.attributes.bindPart.count, g.attributes.position.count)
      assert.ok(g.index.array.every(index => index < g.attributes.position.count))
    }
    assert.ok(far.index.count < near.index.count)
    // Distinctive hats and bags remain in the simplified silhouette.
    const fabrics = g => new Set(Array.from({length:g.attributes.bindPart.count}, (_, j) => g.attributes.bindPart.getY(j)))
    for (const part of [8,9,10,11]) assert.equal(fabrics(near).has(part), fabrics(far).has(part))
  }
})
