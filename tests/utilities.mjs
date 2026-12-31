import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
registerHooks({
  resolve(id, context, next) {
    if (id.startsWith('.') && context.parentURL?.includes('/src/') && !id.endsWith('.ts'))
      return next(id + '.ts', context)
    return next(id, context)
  },
})
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
globalThis.fetch = async (p) => new Response(readFileSync('public' + p))
const { streetsurvey, utilities, stairways, cable, footways } = await import('../src/utilities.ts')
const { junctionSigns } = await import('../src/regulation.ts')
const { railway } = await import('../src/rail.ts')
const { transmission } = await import('../src/transmission.ts')
const { StreetMap } = await import('../src/streetMap.ts')
const { Bucket, roadIndex, promenade, waterfront } = await import('../src/surface.ts')
const { Batch } = await import('../src/mesh.ts')
const { pave } = await import('../src/paving.ts')
const { packets, buffers } = await import('../src/packets.ts')
const grid = { x: -70, z: -70, n: 29, values: new Float32Array(29 * 29).fill(4) }
const line = (id, a, b, dx, dz, tier = 1) => ({
  road: {
    id,
    width: 6,
    lanes: 2,
    one: false,
    kind: 0,
    name: 'Rua',
    points: [a, b, a + dx * 30, b + dz * 30],
    tier,
  },
  a,
  b,
  dx,
  dz,
  start: 0,
  end: 0,
  length: 30,
  offset: 0,
  heights: [],
})
const dataset = (paths = [], points = [], grid = []) => {
  const nodes = new Bucket(),
    lines = new Bucket(),
    spans = new Bucket()
  for (const [rows, bucket] of [
    [paths, lines],
    [points, nodes],
    [grid, spans],
  ])
    for (const row of rows) bucket.add(row, -1, -1, 1, 1)
  return { nodes, lines, spans }
}
const flatMap = () => {
  const av = new StreetMap()
  av.bind([], grid, [])
  av.terrain = () => 4
  return av
}
const count = (b, n) => b.fx.filter((v, k) => k % 2 === 0 && v === n).length

test('Outdoor survey uses one coordinate grid for mapped posts, steps, tracks and footways', async () => {
  const data = await streetsurvey()
  const [nodes, paths, spans, walks, posts] = JSON.parse(gunzipSync(readFileSync('public/data/ruas.bin')))
  assert.equal(paths.filter(([mode]) => mode === 'steps').length, 2649)
  assert.equal(paths.filter(([mode]) => mode === 'wire').length, 6)
  assert.equal(spans.length, 2659)
  assert.equal(walks.length, 11485)
  assert.equal(data.crossings.size, 735)
  assert.equal(walks.filter(w => w[4] === 1).length, 7)
  assert.equal(walks.filter(w => w[2] === 5).length, 87)
  assert.equal(posts.length, 9)
  assert.equal(nodes.filter(([x, z, k]) => k === 'posto5' && x > 25000 && z > 6100).length, 1)
  const ids = new Set()
  for (const [id, width, , pts] of walks) {
    assert(!ids.has(id) && width > 0 && pts.length >= 4 && pts.length % 2 === 0 && pts.every(Number.isFinite))
    ids.add(id)
  }
  const segments = []
  footways(segments, data, 26352, 5360)
  assert(segments.length > 0 && segments.every((s) => s.road.tier === -2 && s.length <= 65 && s.road.footway))
  assert(!promenade({ road: { name: 'Galeria Calçadão Shopping' } }))
  assert(!waterfront({ road: { name: 'Rua Atlântica' } }))
  assert(promenade({ road: { name: 'Calçadão de Copacabana' } }))
})
test('Stop rules require a connected incoming street free of existing controls', () => {
  const run = (one = false, reverse = false, light = false, bridge = false, survey = dataset()) => {
    const left = line(1, -30, 0, 1, 0, 2),
      right = line(2, 0, 0, 1, 0, 2)
    const side = reverse ? line(3, 0, 0, 0, 1) : line(3, 0, 30, 0, -1)
    side.road.one = one
    if (bridge) left.road.kind = 1
    const pieces = [left, right, side]
    junctionSigns(
      pieces,
      new Map(pieces.map((s) => [s.road.id, [s]])),
      roadIndex(pieces),
      light ? [[0, 0, 2]] : [],
      survey,
      0,
      0,
      (_, station, dir, kind, lead) => station - dir * lead,
    )
    return side.rules ?? []
  }
  assert.deepEqual(
    run().map((r) => [r.station, r.dir, r.kind]),
    [[24.5, 1, 0]],
  )
  assert.equal(run(false, true)[0].dir, -1)
  assert.equal(run(true, true).length, 0)
  assert.equal(run(false, false, true).length, 0)
  assert.equal(run(false, false, false, true).length, 0)
  assert.equal(run(false, false, false, false, dataset([], [[0, 0, 'roundabout']]))[0].kind, 1)
})
test('PARE is painted on original triangles without phantom lines or reverse-lane bleed', () => {
  const s = line(4, -15, 0, 1, 0)
  s.phase = 106.7
  const mesh = pave([s], [], grid)
  const packed = packets(mesh, 60)
  const ix = Array.from(mesh.ix)
  mesh.markStop([s], 6, 1)
  mesh.markStop([s], 24, 1)
  assert.deepEqual(Array.from(mesh.ix), ix)
  assert(buffers(packed).includes(mesh.stops.buffer))
  let hits = 0
  for (let j = 0; j < mesh.ix.length; j += 3) {
    const face = mesh.ix.subarray(j, j + 3)
    if (mesh.fx[face[0] * 2] !== 10) continue
    const refs = [...face].map((i) => {
      assert.equal(packed.stops[i * 2 + 1], 20000)
      return Math.round(mesh.uv[i * 2 + 1] + packed.stops[i * 2] / 100 - s.phase)
    })
    assert([6, 24].includes(refs[0]) && refs.every((r) => r === refs[0]))
    hits++
  }
  assert(hits > 3)
})
test('Wire ribbons trace the sag parabola and never bridge an obstructed span', () => {
  const b = new Batch()
  cable(b, [0, 12, 0], [30, 16, 0], 0.8, 0.02, 10)
  assert.equal(b.p.length, 66)
  assert.equal(b.ix.length, 60)
  assert(Math.abs(b.p[31] - 13.2) < 1e-6)
  assert.equal(b.p.at(-2), 16)
  const av = flatMap()
  const paint = () => {
    const props = new Batch()
    utilities(
      props,
      av,
      new Map(),
      dataset([
        [
          'wire',
          0,
          [
            [-15, 0],
            [15, 0],
          ],
        ],
      ]),
      0,
      0,
      () => true,
      () => {},
    )
    return count(props, 47)
  }
  assert(paint() > 20)
  av.terrain = (x) => (Math.abs(x) < 4 ? 11 : 4)
  assert.equal(paint(), 0)
  av.terrain = () => 4
  av.bind([], grid, [{ x: 0, z: 0, radius: 6, h: 15, y: 4, v: [-3, -3, 3, -3, 3, 3, -3, 3], holes: [] }])
  assert.equal(paint(), 0)
})
test('A continuous block across short way splits gets one aligned bundle per span', () => {
  const av = flatMap()
  av.buildingAt = (_x, z) => (z > 7 ? { h: 8, profile: 5, y: 4 } : undefined)
  const a = line(7, -30, 0, 1, 0),
    b = line(8, 30, 0, -1, 0)
  const placed = []
  const scene = new Batch()
  utilities(
    scene,
    av,
    new Map([
      [7, [a]],
      [8, [b]],
    ]),
    dataset(),
    0,
    0,
    () => true,
    (x, z) => placed.push([x, z]),
  )
  assert.equal(placed.length, 2)
  assert.equal(placed[0][1], placed[1][1])
  assert.equal(count(scene, 47), 6 * 22 + 2 * 12)
})
test('Narrow hillside tread tops, walking height and rail placements agree', () => {
  const av = flatMap()
  av.terrain = (x) => 5 + x * 0.34
  const props = new Batch()
  const steps = stairways(
    props,
    av,
    dataset([
      [
        'steps',
        1.8,
        [
          [0, 0],
          [8, 0],
        ],
      ],
    ]),
    0,
    0,
    (x, z, r) => r < 0.52,
    () => {},
  )
  assert(steps.length >= 16)
  av.bind([], grid, [], [], [], steps)
  for (const [x, z, y, , , , width] of steps) {
    assert.equal(width, 0.45)
    assert.equal(av.locate(x, z, false).ground, y)
    assert(av.locate(x, z, true).ground < y)
  }
  assert.equal(count(props, 49), steps.length * 4)
})
test('Tram gauges, power supply, clearance and transmission supports follow the survey', () => {
  const av = flatMap()
  for (const [mode, gauge] of [
    ['vlt', 1.435],
    ['bonde', 1.1],
    ['corcovado', 1],
  ]) {
    const props = new Batch()
    const space = railway(
      props,
      av,
      dataset([
        [
          mode,
          gauge,
          [
            [-27, 0],
            [27, 0],
          ],
        ],
      ]),
      0,
      0,
      () => true,
      () => {},
    )
    assert(space.covers(3, 0.9, 0.31) && !space.covers(3, 5, 0.14))
    assert(props.fx.includes(-gauge) || props.fx.includes(gauge))
    assert.equal(count(props, 47) > 0, mode !== 'vlt')
  }
  const spans = [
    [6, [-35, 0, 32, 4], [0, 0, 32, 4]],
    [6, [0, 0, 32, 4], [35, 0, 32, 4]],
  ]
  const batch = new Batch(),
    fix = []
  transmission(
    batch,
    av,
    dataset([], [], spans),
    0,
    0,
    () => true,
    (x, z) => fix.push([x, z]),
  )
  assert.equal(fix.length, 12)
  assert(count(batch, 47) > 0)
})
