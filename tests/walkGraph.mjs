import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildWalkGraph,
  destinationWeights,
  gapAcceptable,
  nearestWalkNode,
  pedSignal,
  pickDestination,
  routeWalk,
} from '../src/walkGraph.ts'

// One straight strip from (a, b) along unit (dx, dz). Default road is a
// 10 m tier-2 street with sidewalks both sides (walks bits 3).
function strip(id, a, b, dx, dz, length, extra = {}) {
  return {
    a,
    b,
    dx,
    dz,
    length,
    offset: extra.offset ?? 0,
    crossings: extra.crossings,
    signals: extra.signals,
    road: {
      id,
      tier: extra.tier ?? 2,
      kind: extra.kind ?? 0,
      width: extra.width ?? 10,
      walks: extra.walks ?? 3,
      name: extra.name ?? '',
    },
  }
}
// Four arms meeting at the origin: EW road id 1 (west/east arms),
// NS road id 2 (north arm runs -z, south arm +z; +z is south).
function cross(extra = {}) {
  return [
    strip(1, -60, 0, 1, 0, 60, extra.ew),
    strip(1, 0, 0, 1, 0, 60, { offset: 60, ...extra.ew }),
    strip(2, 0, -60, 0, 1, 60, extra.ns),
    strip(2, 0, 0, 0, 1, 60, { offset: 60, ...extra.ns }),
  ]
}
const nodeAt = (graph, x, z) => {
  const id = nearestWalkNode(graph, x, z, 3)
  assert.notEqual(id, -1, `no node near ${x},${z}`)
  return id
}
const routeKinds = (graph, route) => route.edges.map((e) => graph.edges[e].kind)

test('junction continuation: turning the corner needs no crossing', () => {
  const graph = buildWalkGraph({ strips: cross() })
  // West arm north sidewalk -> north arm east sidewalk (around NE... NW
  // corner pair is west-north + north-west; use west-north to north-west).
  const from = nodeAt(graph, -60, -5.85)
  const to = nodeAt(graph, -5.85, -60)
  const route = routeWalk(graph, from, to)
  assert.ok(route)
  assert.ok(routeKinds(graph, route).includes('corner'))
  assert.ok(!routeKinds(graph, route).includes('crossing'))
})

test('junction continuation: going straight crosses the side street', () => {
  const graph = buildWalkGraph({ strips: cross() })
  const from = nodeAt(graph, -60, -5.85)
  const to = nodeAt(graph, 60, -5.85)
  const route = routeWalk(graph, from, to)
  assert.ok(route)
  const crossings = route.edges
    .map((e) => graph.edges[e])
    .filter((e) => e.kind === 'crossing')
  assert.equal(crossings.length, 1)
  assert.equal(crossings[0].crossing.mapped, false) // inferred at the corner
  assert.equal(crossings[0].crossing.roadId ?? crossings[0].roadId, 2)
  // Route stays on the north side: no node dips to the south sidewalk.
  for (const id of route.nodes) assert.ok(graph.nodes[id].z <= -5)
})

test('mapped crossing: mid-block zebra joins both sidewalks', () => {
  const graph = buildWalkGraph({
    strips: [strip(7, -50, 0, 1, 0, 100, { crossings: [50] })],
  })
  const from = nodeAt(graph, -50, -5.85)
  const to = nodeAt(graph, 50, 5.85)
  const route = routeWalk(graph, from, to)
  assert.ok(route)
  const crossings = route.edges
    .map((e) => graph.edges[e])
    .filter((e) => e.kind === 'crossing')
  assert.equal(crossings.length, 1)
  assert.equal(crossings[0].crossing.mapped, true)
})

test('mapped crossing suppresses the inferred corner crossing', () => {
  const graph = buildWalkGraph({
    strips: cross({ ns: { crossings: [54] } }),
  })
  const inferred = graph.edges.filter(
    (e) => e.kind === 'crossing' && !e.crossing.mapped && e.roadId === 2,
  )
  // North arm mapped crossing at global 54 (6 m from centre) suppresses
  // only its own inferred twin; the south arm keeps its inferred one.
  assert.equal(inferred.length, 1)
})

test('signalised junction stamps axis on inferred crossings', () => {
  const graph = buildWalkGraph({
    strips: cross({ ew: { signals: [{ d: 55, axis: 1 }] } }),
  })
  const crossings = graph.edges.filter((e) => e.kind === 'crossing')
  assert.ok(crossings.length >= 4)
  for (const e of crossings) assert.notEqual(e.crossing.signalAxis, undefined)
  // Crossing the NS road (id 2, runs north-south): axis 0.
  const ns = crossings.find((e) => e.roadId === 2)
  assert.equal(ns.crossing.signalAxis, 0)
})

test('A* cost choice: wide sidewalk beats narrow detour of equal length', () => {
  // Rectangle: south road (id 1) narrow walks, north road (id 2) wide,
  // joined by mapped crossings on the side roads at both ends.
  const narrow = { walks: 3, tier: 1 } // walkWidth 1.69
  const graph = buildWalkGraph(
    {
      strips: [
        strip(1, 0, 10, 1, 0, 200, narrow),
        strip(2, 0, -10, 1, 0, 200, { walks: 3, tier: 4 }), // walkWidth 2.12
        strip(3, 0, -10, 0, 1, 20, { crossings: [10] }),
        strip(4, 200, -10, 0, 1, 20, { crossings: [10] }),
      ],
    },
    // Exaggerate width preference so the choice is unambiguous.
    { walkWidth: (s, side) => (s.road.id === 2 ? 3.4 : s.road.tier >= 2 ? 1.69 : 0.9) },
  )
  const from = nodeAt(graph, 6.2, 10 - 5.45)
  const to = nodeAt(graph, 193.8, 10 - 5.45)
  const route = routeWalk(graph, from, to)
  assert.ok(route)
  const roadsUsed = new Set(route.edges.map((e) => graph.edges[e].roadId))
  assert.ok(roadsUsed.has(2), 'route should detour via the wide north sidewalk')
})

test('A* returns undefined for disconnected graphs, trivial route for self', () => {
  const graph = buildWalkGraph({
    strips: [strip(1, 0, 0, 1, 0, 50), strip(2, 0, 500, 1, 0, 50)],
  })
  const a = nodeAt(graph, 0, -5.85)
  const b = nodeAt(graph, 0, 500 - 5.85)
  assert.equal(routeWalk(graph, a, b), undefined)
  assert.deepEqual(routeWalk(graph, a, a), { nodes: [a], edges: [], cost: 0, length: 0 })
})

test('footway and steps join the graph and route', () => {
  const graph = buildWalkGraph({
    strips: [
      strip(1, -50, 0, 1, 0, 100),
      // Beco footway (tier -2) leaving the north sidewalk.
      strip(9, 0, -6, 0, -1, 40, { tier: -2, width: 2.8, walks: 0 }),
    ],
    steps: [{ id: 5, width: 1.65, points: [[0, -46], [0, -60], [3, -74]] }],
  })
  const from = nodeAt(graph, -50, -5.85)
  const to = nodeAt(graph, 3, -74)
  const route = routeWalk(graph, from, to)
  assert.ok(route)
  const kinds = routeKinds(graph, route)
  assert.ok(kinds.includes('footway'))
  assert.ok(kinds.includes('steps'))
})

test('bridge strips never join the graph', () => {
  const graph = buildWalkGraph({
    strips: [strip(1, -50, 0, 1, 0, 100, { kind: 1 })],
  })
  assert.equal(graph.nodes.length, 0)
})

test('destination weighting favours attractors and mid-range, seeded pick', () => {
  const graph = buildWalkGraph({
    strips: [strip(1, -200, 0, 1, 0, 400, { crossings: [100, 200, 300] })],
    attractors: [{ x: 0, z: -6, weight: 3, kind: 'metro' }],
  })
  const from = nodeAt(graph, -200, -5.85)
  const weights = destinationWeights(graph, from, { minDistance: 50, maxDistance: 300 })
  const metro = nodeAt(graph, 0, -5.85)
  const plain = nodeAt(graph, 100, -5.85)
  assert.ok(weights[metro] > weights[plain])
  assert.equal(weights[from], 0)
  // Deterministic: same rng stream, same destination.
  const rng = () => 0.42
  assert.equal(
    pickDestination(graph, from, rng, { minDistance: 50, maxDistance: 300 }),
    pickDestination(graph, from, rng, { minDistance: 50, maxDistance: 300 }),
  )
})

test('pedSignal follows the 36 s traffic clock', () => {
  // Axis 0 road: vehicles green while clock % 36 < 14.5.
  assert.equal(pedSignal(0, 0, 8).state, 'wait') // vehicle green
  assert.equal(pedSignal(15, 0, 8).state, 'wait') // amber clearing
  assert.equal(pedSignal(20, 0, 8).state, 'walk') // red, plenty of time
  assert.equal(pedSignal(30, 0, 8).state, 'flashing') // 6 s of red left
  assert.equal(pedSignal(20, 0, 40).state, 'flashing') // never fits: don't start
  // Axis 1 road is offset half a cycle.
  assert.equal(pedSignal(20, 1, 8).state, 'wait')
  assert.equal(pedSignal(38, 1, 8).state, 'walk') // phase (38+18)%36=20
  assert.ok(pedSignal(20, 0, 8).secondsLeft > 8)
})

test('gapAcceptable: arrival time vs crossing time plus margin', () => {
  const base = { crossingLength: 10, walkSpeed: 1.25, boldness: 0.5 }
  // Crossing takes 8 s; margin 0.85 s. Car 100 m at 10 m/s arrives in 10 s.
  assert.equal(gapAcceptable({ ...base, vehicles: [{ distance: 100, speed: 10 }] }).accept, true)
  assert.equal(gapAcceptable({ ...base, vehicles: [{ distance: 60, speed: 10 }] }).accept, false)
  assert.equal(gapAcceptable({ ...base, vehicles: [] }).accept, true)
  // Passed vehicles and stopped cars clear of the crossing do not block.
  assert.equal(
    gapAcceptable({
      ...base,
      vehicles: [
        { distance: -5, speed: 10 },
        { distance: 12, speed: 0 },
      ],
    }).accept,
    true,
  )
  // A car stopped on the crossing blocks; boldness shrinks the margin.
  assert.equal(gapAcceptable({ ...base, vehicles: [{ distance: 2, speed: 0 }] }).accept, false)
  const cautious = gapAcceptable({ ...base, boldness: 0, vehicles: [] })
  const bold = gapAcceptable({ ...base, boldness: 1, vehicles: [] })
  assert.ok(bold.requiredGap < cautious.requiredGap)
})

test('deterministic build: same input, same ids and costs', () => {
  const input = { strips: cross({ ew: { signals: [{ d: 55, axis: 1 }] } }) }
  const a = buildWalkGraph(input)
  const b = buildWalkGraph({ strips: [...input.strips].reverse() })
  assert.equal(a.nodes.length, b.nodes.length)
  assert.equal(a.edges.length, b.edges.length)
  assert.deepEqual(
    a.nodes.map((n) => n.key),
    b.nodes.map((n) => n.key),
  )
})
