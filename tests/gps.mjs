import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { Network } from '../src/gps.ts'

// One-way block, three return sides, footpath and disconnected overpass.
function block() {
  const nodes = [
    [0, 0],
    [200, 0],
    [200, 100],
    [0, 100],
    [100, -100],
    [100, 200],
  ]
  const edges = [
    [0, 1, 19],
    [1, 2, 3],
    [2, 3, 3],
    [3, 0, 3],
    [0, 2, 0],
    [4, 5, 3],
  ]
  const data = new ArrayBuffer(8 + 8 * (nodes.length + edges.length) + 2)
  new Int32Array(data, 0, 2 + 2 * (nodes.length + edges.length)).set([
    nodes.length,
    edges.length,
    ...nodes.flat().map((v) => v * 10),
    ...edges.flatMap(([a, b, t]) => [a, b | (t << 24)]),
  ])
  new Uint8Array(data, data.byteLength - 2).set([91, 93])
  return new Network(data)
}
test('GPS respects partial edges, driving direction and walking shortcuts', () => {
  const graph = block()
  assert.equal(graph.route([30, 0], [170, 0], false).distance, 140)
  assert.equal(graph.route([170, 0], [30, 0], false).distance, 460)
  assert.equal(graph.route([170, 0], [30, 0], true).distance, 140)
  assert.equal(graph.route([0, 0], [200, 100], false).distance, 300)
  assert(Math.abs(graph.route([0, 0], [200, 100], true).distance - Math.hypot(200, 100)) < 0.001)
})
test('GPS rejects water and unconnected crossings', () => {
  const graph = block()
  assert.equal(graph.route([100, -90], [200, 80], false), null)
  assert.equal(graph.route([0, 0], [1000, 0], false), null)
})
test('bundled graph connects Ipanema to Centro and the West Zone, reporting polyline length', () => {
  const graph = new Network(gunzipSync(readFileSync('public/data/gps.bin')).buffer)
  const view = graph.view(24090, 6930, 700, 700, 1)
  assert(view.lines.length > 100 && view.names.length > 0)
  for (const dest of [
    [26744, -3052],
    [-12375, -2208],
  ]) {
    const route = graph.route([24090, 6930], dest, false)
    assert(route && route.distance > 10000 && route.distance < 70000)
    const { path } = route
    assert(Math.hypot(path.at(-1)[0] - dest[0], path.at(-1)[1] - dest[1]) < 400)
    const length = path
      .slice(1)
      .reduce((sum, [x, z], i) => sum + Math.hypot(x - path[i][0], z - path[i][1]), 0)
    assert.equal(length, route.distance)
  }
})
