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
const { pave } = await import('../src/paving.ts')
const { gradeAt, roadIndex, locate } = await import('../src/surface.ts')
const { soften } = await import('../src/roads.ts')
const flat = { x: -30, z: -30, n: 13, values: new Float32Array(169).fill(4.5) }
const line = (id, x, z, dx, dz, tier = 3) => ({
  road: { id, width: 8, lanes: 2, one: false, kind: 0, name: '', points: [], tier },
  a: x,
  b: z,
  length: 40,
  dx,
  dz,
  start: 0,
  end: 0,
  heights: [],
  offset: 0,
})
const area = ({ p, fx, ix }, type) => {
  let sum = 0
  for (let i = 0; i < ix.length; i += 3) {
    if (fx[ix[i] * 2] !== type) continue
    const a = ix[i] * 3,
      b = ix[i + 1] * 3,
      c = ix[i + 2] * 3
    sum += Math.abs((p[b] - p[a]) * (p[c + 2] - p[a + 2]) - (p[b + 2] - p[a + 2]) * (p[c] - p[a])) * 0.5
  }
  return sum
}
test('A crossing has one planar asphalt surface, no duplicate overdraw', () => {
  const x = line(1, -20, 0, 1, 0),
    z = line(2, 0, -20, 0, 1)
  const mesh = pave([x, z, { ...x }], [[0, 7, 1]], flat)
  assert.ok(Math.abs(area(mesh, 10) - (2 * 40 * 8 - 8 * 8)) < 0.001)
  assert.equal(mesh.crossings.length, 1)
  assert.ok(mesh.ix.every((i) => i < mesh.p.length / 3))
  assert.ok(mesh.p.every(Number.isFinite))
})
test('Parallel service lane stays intact even where sidewalk extents overlap', () => {
  const a = line(3, -20, 0, 1, 0),
    b = line(4, -20, 9, 1, 0)
  const mesh = pave([a, b], [], flat)
  assert.ok(Math.abs(area(mesh, 10) - 640) < 0.001)
})
test('Road triangle heights and suspension contact share the same piecewise grade', () => {
  const grid = { ...flat, values: flat.values.map((v, i) => v + Math.sin(i * 121.133) * 0.54) }
  const roads = [line(1, -20, 0, 1, 0), line(2, 0, -20, 0, 1)],
    index = roadIndex(roads)
  const { p, fx } = pave(roads, [], grid)
  for (let i = 0; i < p.length; i += 3) {
    if (fx[(i / 3) * 2] !== 10) continue
    const x = p[i],
      y = p[i + 1],
      z = p[i + 2]
    assert.ok(Math.abs(gradeAt(grid, x, z) - y) < 0.0001)
    assert.ok(Math.abs(locate(grid, index, x, z, true).ground - y) < 0.0001)
  }
})
test('Smoothing preserves endpoints and retains square turns at junctions', () => {
  const pts = [1, 1, 7, 1, 7, 8]
  assert.deepEqual(soften(pts), pts)
  const bend = soften([0, 0, 10, 0, 19, 4])
  assert.deepEqual(bend.slice(0, 2), [0, 0])
  assert.deepEqual(bend.slice(-2), [19, 4])
  assert.ok(bend.length > 6)
})

const { lanePoint, chainage, connect, nodeKey } = await import('../src/roads.ts')
const { pointOn } = await import('../src/junctions.ts')
test('A shared survey node stays fixed and a split boulevard has coincident lane edges and dash phase', () => {
  const v = [-40, 0, 0, 0, 35, 9]
  assert.deepEqual(soften(v, new Set([nodeKey(0, 0)])), v)
  const x = line(101, -40, 0, 1, 0),
    y = line(102, 0, 0, Math.cos(0.53), Math.sin(0.53))
  connect([x, y])
  for (const side of [-5.7, -4, -1.5, 0, 2, 4, 5.7]) {
    const a = lanePoint(x, 40, side),
      b = lanePoint(y, 0, side)
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9)
    const d = chainage(x, a[0] - x.a, side) + x.phase
    const e = chainage(y, b[0] * y.dx + b[1] * y.dz, side) + y.phase
    assert.ok(Math.abs(d - e) < 1e-8)
  }
})
test('Four-way junctions have four tangent ramps of asphalt and unobstructed contact through each corner', () => {
  const arms = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ].map(([u, v], i) => line(200 + i, 0, 0, u, v))
  const mesh = pave(arms, [], flat)
  const corners = arms.flatMap((s) => s.corners ?? [])
  assert.equal(corners.length, 4)
  const index = roadIndex(arms)
  for (const c of corners) {
    const [x, z] = pointOn(c, 0.5, -0.14)
    assert.ok(locate(flat, index, x, z, true).off < 0)
    assert.equal(locate(flat, index, x, z, true).ground, 4.5)
    const [u, v] = pointOn(c, 0.5, 0.19)
    assert.ok(Math.abs(locate(flat, index, u, v, false).ground - 4.635) < 1e-5)
  }
  const theoretical = 80 * 8 * 2 - 64 + corners.reduce((sum, c) => sum + c.radius ** 2 * (1 - Math.PI / 4), 0)
  assert.ok(Math.abs(area(mesh, 10) - theoretical) < 0.32)
  assert.ok(Math.abs(area(mesh, 10) + area(mesh, 13) + area(mesh, 15) - (80 * 11.38 * 2 - 11.38 ** 2)) < 0.01)
})
test('Both curb lips slope up to the walking strip and match the collision surface', () => {
  const s = line(37, -20, 0, 1, 0)
  const { p, fx } = pave([s], [], flat)
  const index = roadIndex([s])
  for (const side of [-1, 1]) {
    const height = (off) => locate(flat, index, 0, side * (4 + off), false).ground
    assert(height(0.002) < height(0.023) && height(0.023) < height(0.04))
    assert.equal(height(0.04), height(0.25))
    assert(p.some((z, k) => k % 3 === 2 && fx[2 * ((k - 2) / 3)] === 15 &&
      Math.abs(z * side - 4.039) < 0.0001 && Math.abs(p[k - 1] - height(0.039)) < 0.0001))
  }
})

test('Crossing ramps agree with physics and no triangles paint a phantom zebra between two crossings', () => {
  const s = line(3, -20, 0, 1, 0)
  const { p, rgb, ix, fx } = pave(
    [s],
    [
      [-8, 0, 1],
      [8, 0, 1],
    ],
    flat,
  )
  const index = roadIndex([s])
  assert.equal(locate(flat, index, -8, 4.11, false).ground, 4.5)
  assert.ok(locate(flat, index, -8, 5.51, false).ground > 4.63)
  assert.ok(locate(flat, index, -2, 4.11, false).ground > 4.63)
  for (let i = 0; i < ix.length; i += 3) {
    if (fx[ix[i] * 2] !== 10) continue
    const ids = ix.slice(i, i + 3)
    if (!ids.every((k) => Math.abs(p[k * 3]) < 6)) continue
    const d = Array.from(ids, (k) => rgb[k * 3 + 2] - 127.5)
    assert.ok(Math.min(...d) > 0 || Math.max(...d) < 0)
  }
})

test('Ambient traffic crosses compatible way splits in both directions and queues for a red signal', async () => {
  const { Traffic } = await import('../src/traffic.ts')
  const T = await import('three')
  const clock = { value: 19 }
  const avenue = {
    city: { root: new T.Group() },
    locate: () => ({ ground: 0 }),
    blocked: () => false,
    material: { uniforms: { signalClock: clock } },
  }
  const traffic = new Traffic(avenue, {
    templates: Array.from({ length: 5 }, () => new T.BoxGeometry()),
    material: new T.MeshBasicMaterial(),
  })
  const a = line(5, -40, 0, 1, 0),
    b = line(6, 0, 0, 1, 0)
  b.signals = [{ d: 0, axis: 0 }]
  traffic.seed([a, b], 10, 10)
  assert.equal(traffic.sample([a], 42, 2).s, b)
  assert.equal(traffic.sample([b], -2, -2).s, a)
  traffic.agents = [
    {
      id: 5,
      s: a,
      lane: 2,
      direction: 1,
      distance: 26,
      speed: 7,
      limit: 8,
      style: 1,
      x: -14,
      z: 2,
      y: 0,
      yaw: Math.PI / 2,
    },
  ]
  const car = traffic.agents[0]
  for (let i = 0; i < 150; i++) traffic.update(0.04, 0, 100)
  assert.equal(car.speed, 0)
  assert.ok(car.x < -3 && car.x > -12)
  clock.value = 0
  for (let i = 0; i < 100; i++) traffic.update(0.04, 0, 100)
  assert.ok(car.id === 6 && car.x > 0)
  b.road.one = true
  traffic.seed([a, b], 10, 10)
  assert.equal(traffic.sample([a], 42, 2), undefined)
})

test('Game lane lookup returns the same cross-section as the rendered road', async () => {
  const { laneFrame } = await import('../src/roads.ts')
  const a = line(9, 0, 0, 1, 0)
  a.start = 0.18
  a.end = -0.08
  const [x, z] = lanePoint(a, 18, 2)
  const frame = laneFrame(a, x, z)
  assert.equal(frame.laneIndex, 1)
  assert.deepEqual(
    frame.lanes.map((l) => l.direction),
    [-1, 1],
  )
  assert.ok(Math.abs(frame.lanes[1].x - x) < 0.0001)
  assert.equal(frame.lanes[1].z, z)
  a.road.one = true
  a.road.lanes = 3
  assert.deepEqual(
    laneFrame(a, x, z).lanes.map((l) => l.direction),
    [1, 1, 1],
  )
})

test('GPU culling restores hidden instances and colors before the next reflection or shadow pass', async () => {
  const { InstanceVisibility, indexInstances } = await import('../src/instances.ts')
  const T = await import('three')
  const g = new T.Group()
  const m = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshBasicMaterial(), 3)
  g.add(m)
  for (let i = 0; i < 3; i++) {
    m.setMatrixAt(i, new T.Matrix4().makeTranslation(i * 10, 0, 0))
    m.setColorAt(i, new T.Color(i * 0.25, 1, 0))
  }
  indexInstances(m)
  const instances = new InstanceVisibility()
  const matrices = m.instanceMatrix.array.slice(),
    colors = m.instanceColor.array.slice()
  instances.prepare([g], { intersectsBox: (b) => b.min.x > 0 }, { hides: (b) => b.min.x > 15 })
  assert.equal(m.count, 1)
  assert.equal(m.instanceMatrix.array[12], 10)
  assert.equal(m.instanceColor.array[0], 0.25)
  instances.restore()
  assert.equal(m.count, 3)
  assert.deepEqual(m.instanceMatrix.array, matrices)
  assert.deepEqual(m.instanceColor.array, colors)
})

test('Worker partitioning covers each source triangle once with conservative bounds', async () => {
  const { packets } = await import('../src/packets.ts')
  const mesh = pave([line(1, -20, 0, 1, 0), line(2, 0, -20, 0, 1)], [], flat)
  const g = packets(mesh, 9)
  let count = 0
  for (const { box, first, count: size } of g.ranges) {
    assert.equal(count, first)
    count += size
    for (let i = first; i < count; i++)
      for (let k = 0; k < 3; k++) {
        const value = g.p[g.ix[i] * 3 + k]
        assert.ok(value >= box[k] && value <= box[k + 3])
      }
  }
  assert.equal(count, mesh.ix.length)
  assert.deepEqual(mesh.ix.slice().sort(), g.ix.slice().sort())
})
test('tunnel paving keeps lane attributes and is sheltered independently of the surface street', () => {
  const tunnel = line(18, -20, 0, 1, 0)
  tunnel.road.kind = -1
  tunnel.heights = [1, 1]
  const street = line(19, 0, -20, 0, 1)
  const mesh = pave([tunnel, street], [], flat)
  assert.ok(Math.abs(area(mesh, -10) - 320) < .001)
  assert.ok(Math.abs(area(mesh, 10) - 320) < .001)
  for (let i = 0; i < mesh.fx.length; i += 2)
    if (mesh.fx[i] === -10) assert.equal(Math.abs(mesh.fx[i + 1]), 8)
})

test('a driveway lowers just its own kerb with no zebra or cut on parallel and raised roads', async () => {
  const { drivewayCuts } = await import('../src/frontages.ts')
  const s = line(1, -20, 0, 1, 0)
  const bridge = line(2, -20, 0, 1, 0)
  bridge.road.kind = 1
  drivewayCuts([bridge, s], [[0, 0, 0, 9], [0, 0, 0, 9], [-8, 0, 7, 0], [12, 7, 12, 17]])
  assert.equal(bridge.drives, undefined)
  assert.deepEqual(s.drives, [[20, 1]])
  const { p, crossings } = pave([s], [], flat)
  assert.equal(crossings.length, 0)
  const index = roadIndex([s])
  assert.equal(locate(flat, index, 0, 4.11, false).ground, 4.5)
  for (const [x, z] of [[0, -4.11], [0, 5.54], [2.38, 4.11], [-8, 4.11]])
    assert(Math.abs(locate(flat, index, x, z, false).ground - 4.635) < 1e-5)
  assert(p.some((v, k) => k % 3 === 0 && Math.abs(v) < 1.53 && p[k + 1] === 4.5 && p[k + 2] > 4.03))
})

test('the sloping apron follows the road cross section through a mitred bend', async () => {
  const { drivewayCuts } = await import('../src/frontages.ts')
  const { lanePoint } = await import('../src/roads.ts')
  const s = { ...line(9, -20, 0, 1, 0), start: 0.58, end: -0.22 }
  drivewayCuts([s], [[0, 0, 0, 10]])
  const { p } = pave([s], [], flat)
  const index = roadIndex([s])
  const [[station]] = s.drives
  for (const delta of [-2.32, -1.52, 1.52, 2.32]) {
    const [x, z] = lanePoint(s, station + delta, 4.18)
    const y = locate(flat, index, x, z, false).ground
    assert(Math.abs(y - (Math.abs(delta) > 2 ? 4.635 : 4.5)) < 1e-5)
    assert(p.some((v, k) => k % 3 === 0 && Math.hypot(v - x, p[k + 1] - y, p[k + 2] - z) < 1e-5))
  }
})

test('continuous street walls widen only the served side and the fitted width survives posting the tile', async () => {
  const { fitSidewalks } = await import('../src/paving.ts')
  const { walkWidth } = await import('../src/surface.ts')
  const front = { x: 0, z: 10, radius: 22, v: [-20, 8, 20, 8, 20, 12, -20, 12] }
  const shed = { x: 0, z: -10, radius: 3, v: [-2, -8, 2, -8, 2, -12, -2, -12] }
  const block = () => {
    const s = line(7, -20, 0, 1, 0)
    s.road.name = 'Rua de Teste'
    return s
  }
  const s = block()
  fitSidewalks([s], [front, shed], flat, flat)
  const copy = structuredClone(s)
  assert.equal(walkWidth(copy, -1), 1.69)
  const width = walkWidth(copy, 1)
  assert(width > 3 && width <= 4)
  const { p, fx } = pave([copy], [], flat)
  assert(p.some((z, i) => i % 3 === 2 && Math.abs(z - 4 - width) < 1e-5 &&
    Math.floor(fx[(i-2)/3*2]) === 13))
  const index = roadIndex([copy])
  assert(Math.abs(locate(flat, index, 3, 7, false).ground - 4.635) < .0001)
  assert.equal(locate(flat, index, 3, -7, false).ground, 4.5)
  const absent = block(), steep = block()
  absent.road.walks = 2
  fitSidewalks([absent], [front], flat, flat)
  fitSidewalks([steep], [front], flat, { ...flat, values: flat.values.map(h => h + .5) })
  assert.equal(walkWidth(absent, 1), 0)
  assert.equal(walkWidth(steep, 1), 1.69)
})

test('paint, tactile warning, kerb and crossing exclusions stay independent across split ways', () => {
  const a = line(12, -20, 0, 1, 0), b = line(13, 0, 0, 1, 0)
  a.length = b.length = 20
  const runs = [a, b]
  const make = (flags) => pave(runs, [[0, 0, 1]], flat, undefined, new Map([[nodeKey(0, 0), flags]]))
  const hasMark = ({ rgb, fx }, kind) =>
    fx.some((value, i) => !(i % 2) && Math.floor(value) === kind && rgb[3 * i / 2 + 2] > 50 && rgb[3 * i / 2 + 2] < 195)
  const unmarked = make(1)
  assert.deepEqual(a.crossings, [20])
  assert.equal(Math.abs(b.crossings[0]), 0)
  assert(!hasMark(unmarked, 10) && hasMark(unmarked, 13))
  const index = roadIndex(runs)
  for (const x of [-.65, .65]) assert.equal(locate(flat, index, x, 4.1, true).ground, 4.5)
  const raised = make(2 | 4)
  assert(hasMark(raised, 10) && !hasMark(raised, 13))
  for (const x of [-.65, .65]) assert(Math.abs(locate(flat, index, x, 4.1, true).ground - 4.635) < 1e-6)
  assert.equal(make(8).crossings.length, 0)
  assert.equal(b.crossings, undefined)
  assert.equal(a.crossingFlags, undefined)
})

test('both flared shoulders of crossing and driveway ramps follow collision height inside triangles', () => {
  const s = line(17, -20, 0, 1, 0)
  s.drives = [[26, 1], [26, -1]]
  const grid = { ...flat, values: flat.values.map((v, i) => v + Math.sin(i * 2.6) * .32) }
  const { p, ix, fx } = pave([s], [[-5, 0, 1]], grid)
  const index = roadIndex([s])
  const samples = new Set()
  for (let i = 0; i < ix.length; i += 3) {
    if (fx[ix[i] * 2] !== 13) continue
    const [x, y, z] = [0, 1, 2].map(axis =>
      (p[ix[i]*3+axis] + p[ix[i+1]*3+axis] + p[ix[i+2]*3+axis]) / 3)
    const h = locate(grid, index, x, z, false).ground
    assert(Math.abs(h - y) < .00001, [x, z, h, y])
    if (Math.abs(z) < 5.53 && Math.abs(x < 0 ? x + 5 : x - 6) < 2)
      samples.add(Math.sign(x) + '/' + Math.sign(z))
  }
  assert.equal(samples.size, 4)
})

test('waterfront parking remains level to its own bevel and meets the opposite ramp', () => {
  const s = line(7, -20, 0, 1, 0)
  s.road.name = 'Avenida Vieira Souto'
  const { p, fx } = pave([s], [[0, 0, 1]], flat)
  const index = roadIndex([s])
  const height = (z, x = 5) => locate(flat, index, x, z, false).ground
  assert.equal(height(-6.55), 4.5)
  assert(height(-6.612) < height(-6.649))
  assert(Math.abs(height(-6.72) - 4.635) < 1e-5)
  assert.equal(height(-6.72, 0), 4.5)
  assert.equal(height(4.14, 0), 4.5)
  assert(p.some((z, i) => i % 3 === 2 && Math.abs(z + 6.649) < 1e-5 && fx[(i-2)/3*2] === 15))
})

test('street mosaics follow named locations and mapped path materials win over inferred finishes', async () => {
  const { sidewalkFinish } = await import('../src/paving.ts')
  const s = line(7, -20, 0, 1, 0)
  const styles = new Set()
  for (const name of ['Avenida Vieira Souto', 'Avenida Atlântica', 'Boulevard 28 de Setembro',
    'Rua Lopes Quintas', 'Rua Vinícius de Moraes', 'Avenida Ataulfo de Paiva']) {
    s.road = { ...s.road, name }
    styles.add(sidewalkFinish(s, 1))
  }
  assert.equal(styles.size, 6)
  s.road = { ...s.road, tier: -2, footway: true, surface: 5, tactile: true }
  const geo = pave([s], [], flat)
  assert.equal(sidewalkFinish(s, 1), 5)
  assert(geo.fx.some((k, i) => i % 2 === 0 && k === 13 + 5/16 && geo.rgb[i/2*3] === 255))
})

test('a wide intersecting sidewalk cannot clip the warning pad or raise the end of a crossing', () => {
  const a = line(8, -20, 0, 1, 0, 1)
  const b = line(1, 0, -20, 0, 1, 4)
  b.walkSpan = [4.9, 4.9]
  const { p, fx, rgb, ix } = pave([a, b], [[7.35, 0, 1]], flat)
  const probes = new Set()
  for (let i = 0; i < ix.length; i += 3) {
    if (Math.floor(fx[ix[i] * 2]) !== 13) continue
    for (let j = 0; j < 3; j++) {
      const k = ix[i+j] * 3
      if (Math.abs(p[k] - 7.35) > 1.13 || Math.abs(Math.abs(p[k + 2]) - 4.18) > .001) continue
      assert.equal(p[k + 1], 4.5)
      assert(Math.abs(rgb[k + 2] - 127.5) < 16)
      probes.add(Math.sign(p[k + 2]))
    }
  }
  assert.equal(probes.size, 2)
})
