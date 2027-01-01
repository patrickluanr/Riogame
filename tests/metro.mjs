import './bootstrap.mjs'
const { plans, rails, portals, localPoint, streetPoint, crossing, landing } = await import('../src/metroPlan.ts')
const { cutWells } = await import('../src/metroCuts.ts')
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
  assert.deepEqual(
    [1, 2, 4].map((line) => lineColor[line]),
    ['#f58220', '#079457', '#f3b522'],
  )
  assert.equal(terminal(1, -1), 25)
})

test('stair gradients, gates, platform barriers and moving doors constrain walking', () => {
  const m = new Metro(20)
  assert.equal(floorAt(22), 0)
  assert.equal(floorAt(39.68), landing)
  assert.ok(m.atPlatform)
  m.move(6, 0)
  assert.ok(!m.onboard && m.x < 4.7)
  const t = m.trains[0]
  advance(m, () => doorOpen(t.clock) > 0.92)
  m.move(0, doorAt(m.z) - m.z)
  m.move(1, 0)
  assert.equal(m.onboard, t)
  advance(m, () => !m.crossing)
  m.move(-3, 0)
  advance(m, () => !m.crossing)
  assert.ok(!m.onboard)
  assert.ok(m.board(t))
  advance(m, () => !!m.trip)
  m.move(-10, 0)
  assert.ok(m.onboard && m.x > 5)
  assert.ok(!m.alight())
  const exit = new Metro(8)
  exit.follow(true)
  while (exit.walk.length) {
    exit.assist(0.05)
    exit.tick(0.05)
  }
  assert.ok(exit.exited)
})

test('all rail segments run both ways, follow the survey and brake to a complete stop', () => {
  for (const [service, { order }] of routes.entries()) {
    for (const [i, id] of order.entries())
      for (const side of [1, -1]) {
        const to = order[i + side]
        if (to === undefined) continue
        const m = new Metro(id)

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
    for (const rows of rails[service]) {
      for (let k = 1; k < rows.length; k++) {
        const [x, y, z] = rows[k],
          [a, b, c] = rows[k - 1]
        assert.ok(Math.abs(y - b) < 0.06 * Math.hypot(x - a, z - c))
      }
    }
  }
})

test('only a crossing from the sidewalk through the doorway enters the station', () => {
  for (let k = 0; k < 32; k++) {
    const p = { x: 27000, z: -7900, yaw: (k * Math.PI) / 16 }
    const a = streetPoint(p, 0.44, 0.23),
      b = streetPoint(p, 0.53, -0.32)
    const q = crossing(p, a.x, a.z, b.x - a.x, b.z - a.z)
    assert.ok(Math.abs(q.x - 0.53) < 1e-9 && Math.abs(q.z + 0.32) < 1e-9)
    assert.equal(crossing(p, b.x, b.z, a.x - b.x, a.z - b.z), undefined)
    const c = streetPoint(p, 1, 0.23),
      d = streetPoint(p, 1, -0.23)
    assert.equal(crossing(p, c.x, c.z, d.x - c.x, d.z - c.z), undefined)
    assert.equal(crossing(p, a.x, a.z, c.x - a.x, c.z - a.z), undefined)
    assert.ok(Math.abs(localPoint(p, c.x, c.z).x - 1) < 1e-9)
  }
})

test('every entrance has a continuous walk to the platform and back', () => {
  assert.equal(portals.length, 114)
  for (const gate of portals) {
    const { station: id, access } = gate
    const m = new Metro(id, stations[id].access[access])
    const a = m.world
    assert.ok(Math.hypot(a.x - gate.x, a.y - gate.y, a.z - gate.z) < 0.05)
    for (const out of [false, true]) {
      m.follow(out)
      let i = 0
      for (; m.walk.length && i < 8000; i++) {
        const p = m.world
        const dt = [0.016, 0.033, 0.07, 0.1][i % 4]
        m.assist(dt)
        m.tick(dt)
        const q = m.world
        assert.ok(Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) < dt * 7 + 0.035)
      }
      assert.ok(out ? m.exited : m.atPlatform, stations[id].name + ' ' + access + ' ' + out)
    }
    const w = m.world
    assert.ok(Math.hypot(w.x - gate.x, w.z - gate.z) < 0.65)
    assert.ok(Math.hypot(plans[id].x - stations[id].x, plans[id].z - stations[id].z) < 0.01)
  }
})

test('stair wells remove real triangles while retaining interpolated surface data', () => {
  for (const gate of portals.filter((g) => g.station < 25)) {
    const x = gate.x - 10,
      z = gate.z - 10
    const data = cutWells(
      {
        p: new Float32Array([0, 1, 0, 20, 1, 0, 20, 1, 20, 0, 1, 20]),
        normal: new Float32Array(12).fill(1),
        ix: new Uint32Array([0, 1, 2, 0, 2, 3]),
      },
      x,
      z,
      20,
      [gate],
    )
    assert.equal(data.p.length, data.normal.length)
    let area = 0
    for (let k = 0; k < data.ix.length; k += 3) {
      const [a, b, c] = data.ix.slice(k, k + 3).map((n) => n * 3),
        p = data.p
      area += Math.abs((p[b] - p[a]) * (p[c + 2] - p[a + 2]) - (p[c] - p[a]) * (p[b + 2] - p[a + 2])) / 2
    }
    assert.ok(Math.abs(400 - area - 2.26 * 7.36) < 0.001)
  }
})

test('door crossings are continuous and a closing train waits for the passenger', () => {
  for (const side of [1, -1]) {
    const m = new Metro(20)
    const t = m.trains.find((t) => t.side === side)
    t.clock = 12.98
    m.x = -3.11 * side
    m.z = 38
    for (const leave of [false, true]) {
      let last = m.world
      assert.ok(leave ? m.alight() : m.board(t))
      let steps = 0
      while (m.crossing && steps++ < 600) {
        m.tick(0.016)
        const p = m.world
        assert.ok(!m.trip && doorOpen(t.clock) > 0.88)
        assert.ok(Math.hypot(last.x - p.x, last.z - p.z) < 0.069)
        if (Math.abs(m.x) > 4.68 && Math.abs(m.x) < 5.2) assert.ok(Math.abs(m.z - doorAt(m.z)) < 0.57)
        last = p
      }
      assert.equal(!!m.onboard, !leave)
    }
  }
})

test('terrain cuts at rail tunnel mouths span both tracks and preserve the rest of the tile', async () => {
  const { cuttings } = await import('../src/metroPlan.ts')
  assert.ok(cuttings.length)
  for (const cutting of cuttings) {
    const x = cutting.x - 50,
      z = cutting.z - 50
    const terrain = {
      p: new Float32Array([0, 1, 0, 100, 1, 0, 100, 1, 100, 0, 1, 100]),
      normal: new Float32Array(12).fill(1),
      ix: new Uint32Array([0, 1, 2, 0, 2, 3]),
    }
    const { p, ix } = cutWells(terrain, x, z, 100, [cutting])
    let area = 0
    for (let j = 0; j < ix.length; j += 3) {
      const [a, b, c] = ix.slice(j, j + 3).map((n) => n * 3)
      area += Math.abs((p[b] - p[a]) * (p[c + 2] - p[a + 2]) - (p[c] - p[a]) * (p[b + 2] - p[a + 2])) / 2
    }
    assert.ok(cutting.half > 6.57 + 1.6)
    assert.ok(Math.abs(area + cutting.length * cutting.half * 2 - 10000) < 0.005)
  }
})
