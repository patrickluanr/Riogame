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
