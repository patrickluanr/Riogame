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
const { applyContext, urbanParcels } = await import('../src/data.ts')
const { carBody, body, crosses, touches, overlaps } = await import('../src/collision.ts')
const { StreetMap } = await import('../src/streetMap.ts')
const { walkWidth, roadHeight } = await import('../src/surface.ts')
const { roadbed } = await import('../src/roadbed.ts')
const { pave } = await import('../src/paving.ts')
const { lanePoint } = await import('../src/roads.ts')
const json = (name) => JSON.parse(readFileSync('public/data/' + name + '.json'))
const square = (r) => [-r, -r, r, -r, r, r, -r, r]
const flat = () => ({ x: -30, z: -30, n: 13, values: new Float32Array(169).fill(4) })
const strip = (road = {}) => ({
  a: -10,
  b: 0,
  dx: 1,
  dz: 0,
  start: 0,
  end: 0,
  length: 20,
  offset: 0,
  heights: [],
  road: { id: 7, name: 'Rua', kind: 0, tier: 1, lanes: 2, width: 6, points: [-10, 0, 10, 0], ...road },
})
test('All contextual tiles decode in height order with valid winding, holes and material IDs', async () => {
  const profiles = Array(16).fill(0)
  for (const id of Object.keys(json('buildings').cells)) {
    const a = await urbanParcels(+id)
    let last = Infinity
    for (let i = 0; i < a.length;) {
      const n = a[i],
        h = a[i + 2],
        type = a[i + 3]
      assert(n >= 1 && h >= 5 && h <= last && type >= 0 && type < 64 && type % 4 !== 3)
      profiles[type >> 2]++
      i += 4
      last = h
      for (let r = 0; r < n; r++) {
        let area = 0
        const count = a[i++],
          end = i + count * 2
        assert(count >= 3 && end <= a.length)
        for (let u = i, v = end - 2; u < end; v = u, u += 2) area += a[v] * a[u + 1] - a[u] * a[v + 1]
        assert(r === 0 ? area > 0 : area < 0, 'Bad winding in tile ' + id + ' at ' + i)
        i = end
      }
    }
  }
  assert(profiles.every((n) => n > 100))
  console.log(
    'Roof parts by profile',
    profiles.join(', '),
    profiles.reduce((a, b) => a + b),
  )
})
test('Parcel replacements preserve split parts, drop conflicts, and detect mismatched releases', () => {
  const base = [1, 31, 120, 2, 4, ...square(8)]
  const data = new Int16Array([...base, ...base, ...base])
  const parts = applyContext(data, new Int16Array([-2, base.length * 2, ...base, ...base, -5, 0, 3]))
  assert.equal(parts.length, base.length * 3)
  assert.deepEqual([parts[3], parts[3 + base.length], parts[3 + base.length * 2]], [6, 6, 14])
  assert.throws(() => applyContext(data, new Int16Array([2, 0])))
})
test('Body tests catch side poles, rotated bumpers, wall segments and courtyards', () => {
  const ego = carBody(0, 0, 0)
  assert(touches(ego, 0.949, 0.69, 0.05))
  assert(!touches(ego, 1.12, 2.4, 0.18))
  assert(crosses(ego, [-5, -2.18, 5, -2.18, 5, -3, -5, -3]))
  assert(crosses(ego, [-5, -2.35, 5, -2.35, 5, -3, -5, -3]))
  assert(!crosses(ego, [-5, -2.45, 5, -2.45, 5, -3, -5, -3]))
  assert(overlaps(ego, carBody(2.81, 2.1, Math.PI / 2)))
  assert(!overlaps(ego, carBody(2.04, 1.85, 0)))
  assert(!overlaps(ego, carBody(0, 4.34, 0, 1, true)))
  assert(overlaps(ego, carBody(0, 4.34, 0, 2, true)))
  const map = new StreetMap()
  map.bind(
    [],
    flat(),
    [{ x: 0, z: 0, radius: 17, y: 2, h: 6, v: square(12), holes: [square(5)] }],
    [[2, 0, 0.08]],
    [body(-3, -1, 0.2, 0.3, 1)],
  )
  assert(!map.vehicleBlocked(ego))
  assert(map.vehicleBlocked(carBody(0, 3, 0.12)))
  assert(map.vehicleBlocked(carBody(1.05, 0.69, 0)))
  assert(map.vehicleBlocked(carBody(-2, 0, 0)))
  assert(map.vehicleBlocked(carBody(8, 0, 0)))
})
test('Profile breaks occur on mitered bridge sections and portal anchors are independent of input order', () => {
  const s = strip({ kind: 1, portals: [4, 6], joinEnd: true })
  s.start = 0.32
  s.end = -0.22
  s.heights = [4, 4.35, 5.14, 5.46, 6]
  const grid = flat(),
    geometry = pave([s], [], grid)
  for (let i = 0; i < 5; i++)
    for (const l of [-3, 3]) {
      const [x, z] = lanePoint(s, i * 5, l)
      assert(Math.abs(roadHeight(grid, s, x, z, i / 4) - s.heights[i]) < 1e-6)
      assert(
        geometry.p.some(
          (n, j) =>
            j % 3 === 0 &&
            Math.abs(x - n) < 1e-4 &&
            Math.abs(z - geometry.p[j + 2]) < 1e-4 &&
            Math.abs(s.heights[i] - geometry.p[j + 1]) < 1e-4,
        ),
      )
    }
  const ramp = strip({ kind: 1, id: 12, portals: [5, 8], joinEnd: true, points: [-8, 1, 12, 1] })
  const a = flat(),
    b = flat()
  roadbed(a, [s, ramp])
  roadbed(b, [ramp, s])
  assert.deepEqual(a.values, b.values)
})
test('Side-specific sidewalks and street control records select valid finishes and sign slots', () => {
  const s = strip({ walks: 1, tier: 0, surface: 3 })
  assert(walkWidth(s, 1) > 1)
  assert.equal(walkWidth(s, -1), 0)
  assert.equal(walkWidth(strip({ walks: 4 }), 1), 0)
  const geo = pave([s], [], flat())
  assert(geo.fx.some((k, i) => i % 2 === 0 && k === 10 + 3 / 16))
  for (let i = 0; i < geo.fx.length; i += 2)
    if (geo.fx[i] >= 13 && geo.fx[i] < 14) assert(geo.p[(3 * i) / 2 + 2] >= 3)
  const roads = JSON.parse(gunzipSync(readFileSync('public/data/streetscape.bin')))
  let n = 0
  for (const [surface, sidewalk, parking, controls] of Object.values(roads)) {
    assert(surface >= 0 && surface <= 4 && sidewalk >= 0 && sidewalk <= 4 && parking >= 0 && parking <= 3)
    for (const [x, z, k, d] of controls) {
      assert(Number.isFinite(x + z) && [0, 1, 2, 3, 7].includes(k) && Math.abs(d) === 1)
      n++
    }
  }
  assert.equal(n, 6966)
})

test('Traffic approaches PARE, waits, then clears the control', async () => {
  const T = await import('three')
  const { Traffic } = await import('../src/traffic.ts')
  const traffic = new Traffic(
    { city: { root: new T.Group() }, locate: () => ({ ground: 4 }), blocked: () => false },
    {
      templates: Array.from({ length: 5 }, () => new T.BoxGeometry()),
      material: new T.MeshBasicMaterial(),
    },
  )
  const s = strip({ controls: [[15, 0, 0, 1]], points: [-10, 0, 50, 0] })
  s.length = 60
  traffic.seed([s], 0, 0)
  const car = {
    id: 7,
    lane: 1.5,
    direction: 1,
    distance: 0,
    speed: 9,
    limit: 9,
    style: 1,
    x: -10,
    y: 4,
    z: 1.5,
    yaw: Math.PI / 2,
    s,
  }
  traffic.agents = [car]
  let stopped = 0
  for (let i = 0; i < 200; i++) {
    traffic.update(0.04, 500, 500, 4)
    if (!car.speed && car.x > 10 && car.x < 13) stopped++
  }
  assert(stopped >= 24)
  assert(car.x > 20)
})

test('A fully culled or contiguous instance prefix leaves the GPU upload version unchanged', async () => {
  const T = await import('three')
  const { indexInstances, InstanceVisibility } = await import('../src/instances.ts')
  const group = new T.Group()
  const m = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshBasicMaterial(), 5)
  for (let k = 0; k < 5; k++) m.setMatrixAt(k, new T.Matrix4().makeTranslation(k, 0, 0))
  group.add(m)
  indexInstances(m)
  const state = new InstanceVisibility()
  const original = m.instanceMatrix.version
  for (const limit of [-1, 2]) {
    state.prepare([group], { intersectsBox: (b) => b.max.x < limit }, { hides: () => false })
    assert.equal(m.count, Math.max(0, limit))
    state.restore()
    assert.equal(m.instanceMatrix.version, original)
    assert.equal(m.count, 5)
  }
})

test('Bangu pitched roofs keep their surveyed ridge height and all six faces point up', async () => {
  const { hipRoof } = await import('../src/roof.ts')
  const id = 378
  const src = await urbanParcels(id)
  let expected = 0
  for (let i = 0; i < src.length;) {
    const n = src[i],
      h = src[i + 2],
      profile = src[i + 3] >> 2
    if (n === 1 && src[i + 4] === 4) {
      const outline = Array.from(src.subarray(i + 5, i + 13))
      const roof = hipRoof(profile, h, outline)
      if (roof) {
        const shifted = outline.map((v, j) => v * 0.1 + (j % 2 ? -6000 : -4000))
        assert.deepEqual(hipRoof(profile, h, shifted, 10), roof)
        assert(roof.drop > 0 && h - roof.drop >= 29)
        expected++
      }
    }
    i += 4
    for (let k = 0; k < n; k++) i += 1 + 2 * src[i]
  }
  assert(expected > 0)
  let result
  globalThis.self = { postMessage: (o) => (result = o) }
  await import('../src/blocks.worker.ts')
  await self.onmessage({ data: { id, threshold: 0, ceiling: Infinity } })
  assert(!result.error, result.error)
  let faces = 0
  for (const { ix, p, axis, u } of result.chunks) {
    for (let j = 0; j < ix.length; j += 3) {
      const a = ix[j] * 3,
        b = ix[j + 1] * 3,
        c = ix[j + 2] * 3
      if (u[a + 2] % 4 !== 3 || axis[ix[j + 2] * 2] || axis[ix[j + 2] * 2 + 1]) continue
      assert((p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2]) > 0)
      faces++
    }
  }
  assert.equal(faces, expected * 6)
})
