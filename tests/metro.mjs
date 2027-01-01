import './bootstrap.mjs'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import test from 'node:test'
import assert from 'node:assert/strict'
const {
  Metro,
  stations,
  routes,
  nearMetro,
  services,
  itinerary,
  doorOpen,
  doorAt,
  terminal,
  lineAt,
  lineColor,
  floorAt,
  sectionAt,
} = await import('../src/metro.ts')

function advance(m, until, limit = 1000) {
  for (let i = 0; i < limit; i++) {
    if (until()) return
    m.tick(0.1)
  }
  assert.fail('timed out at ' + stations[m.station].name)
}

test('the weekday network connects every pair with at most one change', () => {
  assert.deepEqual(
    routes.map((r) => r.order.length),
    [25, 26],
  )
  assert.equal(stations.length, 41)
  assert.equal(stations.filter((s) => s.access[0].inferred).length, 11)
  for (const [a, s] of stations.entries()) {
    for (const p of s.access) assert.equal(nearMetro(p.x, p.z).id, a)
    for (const [b] of stations.entries()) {
      if (a === b) continue
      const path = itinerary(a, b)
      let id = a,
        changes = 0
      for (const [i, leg] of path.entries()) {
        assert.equal(leg.from, id)
        const stops = routes[leg.service].order
        assert.equal(leg.to, stops[stops.indexOf(id) + leg.side])
        if (i && path[i - 1].service !== leg.service) changes++
        id = leg.to
      }
      assert.equal(id, b)
      assert.ok(changes <= 1)
    }
  }
  assert.deepEqual(services(9, 1), [0, 1])
  assert.equal(lineAt(0, 19, 1), 4)
  assert.equal(lineAt(0, 19, -1), 1)
  assert.deepEqual([1, 2, 4].map((line) => lineColor[line]), ['#f58220', '#079457', '#f3b522'])
  assert.equal(terminal(1, -1), 25)
})

test('stair gradients, gates, platform barriers and moving doors constrain walking', () => {
  const m = new Metro(20)
  assert.equal(floorAt(68, 20), 10.88)
  assert.equal(floorAt(68, 28), 0)
  m.move(0, -52)
  assert.ok(m.atPlatform)
  m.move(6, 0)
  assert.ok(!m.onboard && m.x < 4.7)
  const t = m.trains[0]
  advance(m, () => doorOpen(t.clock) > 0.92)
  m.move(0, doorAt(m.z) - m.z)
  m.move(1, 0)
  assert.equal(m.onboard, t)
  m.move(-3, 0)
  assert.ok(!m.onboard)
  assert.ok(m.board(t))
  advance(m, () => !!m.trip)
  m.move(-10, 0)
  assert.ok(m.onboard && m.x > 5)
  assert.ok(!m.alight())
  const exit = new Metro(8)
  exit.lift()
  exit.move(0, 56)
  assert.ok(exit.exited)
})

test('all rail segments run both ways, follow the survey and brake to a complete stop', () => {
  for (const [service, { order }] of routes.entries()) {
    for (const [i, id] of order.entries())
      for (const side of [1, -1]) {
        const to = order[i + side]
        if (to === undefined) continue
        const m = new Metro(id)
        m.lift()
        m.plan(to)
        const t = m.available.find((t) => t.side === side)
        t.service = service
        t.clock = 5
        assert.ok(m.board(t))
        m.fast = true
        advance(m, () => !!m.trip)
        const len = m.trip.track.length
        assert.ok(len > 400 && len < 7000)
        assert.deepEqual(m.position, { x: stations[id].x, z: stations[id].z })
        let previous = m.position
        while (m.trip) {
          m.tick(0.1)
          const p = m.position
          assert.ok(Math.hypot(p.x - previous.x, p.z - previous.z) < 16.01)
          assert.ok(m.speed <= 20)
          previous = p
        }
        assert.equal(m.station, to)
        assert.equal(m.speed, 0)
        advance(m, () => !m.onboard)
        assert.equal(m.station, to)
      }
  }
})

test('Pavuna to Jardim Oceânico changes on the common trunk and continues across General Osório', () => {
  const m = new Metro(25)
  m.lift()
  m.plan(24)
  m.fast = true
  let boards = 0
  for (let i = 0; i < 12500 && m.station !== 24; i++) {
    if (!m.onboard) {
      const t = m.selected
      if (t && t.service === m.guide.service && m.board(t)) boards++
    }
    m.tick(0.1)
  }
  assert.equal(boards, 2)
  assert.equal(m.station, 24)
  advance(m, () => !m.onboard)
  assert.equal(m.selected.side, -1)
})

test('the Joatinga crossing transitions from tunnel to open bridge and back in both directions', () => {
  const m = new Metro(23)
  m.lift()
  const t = m.selected
  t.clock = 5
  assert.ok(m.board(t))
  advance(m, () => !!m.trip)
  const start = m.chainage,
    len = m.trip.track.length
  assert.deepEqual(
    [0.3, 0.84, 0.9, 0.934, 0.99].map((u) => sectionAt(0, start + u * len)),
    [0, 1, 3, 1, 0],
  )
  const back = new Metro(24)
  assert.ok(Math.abs(back.chainage - start - len) < 0.001)
  for (const [service, route] of routes.entries()) {
    for (const spans of route.spans) {
      assert.equal(spans.at(-1)[0], 1)
      for (let i = 1; i < spans.length; i++) assert.ok(spans[i - 1][0] <= spans[i][0])
    }
    const envelopes = JSON.parse(gunzipSync(readFileSync('public/data/metroScenery.bin')))[service]
    assert.ok(envelopes.length > 100)
    let last = -Infinity
    for (const [d, x, height, width, depth] of envelopes) {
      assert.ok(d >= last && height > 0 && width >= 2 && depth >= 2 && Math.abs(x) >= 12 + width / 2)
      last = d
    }
  }
})
