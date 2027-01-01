import './bootstrap.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
const { Visibility, trimRanges } = await import('../src/visibility.ts')
const { bakeLight, lightSpan, lightSize, probeSize } = await import('../src/streetLight.ts')
const { FsrPipeline } = await import('../src/fsr.ts')
const { StreetLight } = await import('../src/environment.ts')

test('MSAA keeps depth for water but never requests a second depth image', () => {
  const p = new FsrPipeline(true, 4)
  p.resize(960, 576, 960, 576)
  for (const n of [4, 2, 0, 4]) {
    p.setMsaa(n)
    p.invalidate()
    assert.equal(p.sceneTarget.samples, n)
    assert.equal(p.sceneTarget.depthBuffer, true)
    assert.equal(p.sceneTarget.resolveDepthBuffer, false)
    assert.equal(p.sceneTarget.storeMultisampledDepthBuffer, true)
  }
})

test('view clipping skips only fully hidden index ranges, at both ends and between views', () => {
  const camera = new T.OrthographicCamera(-4, 4, 4, -4, 1, 90)
  const spans = new Int32Array(
    [-22, -2, 17, 3, 40].flatMap((x, i) => [(i + 1) * 24, x * 10, -5, -120, x * 10 + 10, 5, -100]),
  )
  const range = { start: 0, count: Infinity }
  for (const [pos, start, count] of [
    [0, 24, 72],
    [-22, 0, 24],
    [40, 96, 24],
    [11, 0, 0],
  ]) {
    camera.position.x = pos
    camera.updateMatrixWorld()
    const f = new T.Frustum().setFromProjectionMatrix(
      new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    )
    assert.equal(trimRanges(spans, range, f), count > 0)
    if (count > 0) assert.deepEqual(range, { start, count })
  }
})

const ring = (x0, z0, x1, z1) => [x0, z0, x1, z0, x1, z1, x0, z1]
const footprint = (x0, z0, x1, z1, h) => ({
  x: (x0 + x1) / 2,
  z: (z0 + z1) / 2,
  h,
  y: 0,
  radius: Math.hypot(x1 - x0, z1 - z0) / 2,
  v: ring(x0, z0, x1, z1),
  holes: [],
})
test('sector seams respect alleys, landmark collision hulls and rooflines', () => {
  const vis = new Visibility()
  const eye = new T.Vector3(0, 2, 0)
  const avenue = { ready: true, obstacles: [] }
  const behind = () => vis.hidesBox(-255, 0, -1, -243, 17, 1)
  function check(...buildings) {
    avenue.obstacles = buildings
    vis.prepare(eye, avenue, true)
    return behind()
  }
  const wide = footprint(-32, -10, -20, 10, 20)
  assert(check(wide))
  assert(!vis.hidesBox(-255, 0, -1, -243, 295, 1))
  assert(!vis.hidesBox(-42, 0, -1, -41, 2, 1))
  assert(vis.hidesBox(-60, 0, -1, -55, 2, 1, true))
  assert(!vis.hidesBox(-19, 0, -1, -18, 2, 1, true))
  assert(!check({ ...wide, landmark: true }))
  assert(!check(footprint(-32, -10, -20, -0.5, 20), footprint(-32, 0.5, -20, 10, 20)))
  assert(check({ ...wide, v: [-32, -10, -20, -10, -20, 0.001, -20, 10, -32, 10] }))
  vis.prepare(eye, avenue, false)
  assert(!behind())
})

test('angular bounds include every corner even across axes and the wrap seam', () => {
  const vis = new Visibility()
  vis.active = true
  vis.eye = new T.Vector3()
  const size = vis.slopes.length
  for (let i = 0; i < 173; i++) {
    const a = (i * 2 * Math.PI) / 173
    const x = 400 * Math.cos(a),
      z = 400 * Math.sin(a)
    const rect = [x - 93, -1, z - 25, x + 93, 10, z + 25]
    for (const u of [x - 93, x + 93])
      for (const v of [z - 25, z + 25]) {
        vis.slopes.fill(2)
        vis.lower.fill(-2)
        const k = Math.floor((Math.atan2(v, u) * size) / (2 * Math.PI)) & (size - 1)
        vis.slopes[k] = 0
        // Force per-sector checks even if a span crosses a whole coarse block.
        vis.blockSlope.fill(2)
        vis.blockSlope[Math.floor(k / 32)] = 0
        vis.blockLower.fill(-2)
        assert(!vis.hidesBox(...rect))
      }
  }
})

test('local fields respect courtyard holes, heights, lamp temperatures and stable world alignment', () => {
  const grade = { x: -360, z: -360, n: 145, values: new Float32Array(145 * 145) }
  const obstacle = footprint(-22, -22, 22, 22, 35)
  obstacle.holes = [ring(-9, -9, 9, 9)]
  const scene = {
    lights: [
      [0, 9, 0],
      [37, 8, 0],
    ],
    fixed: [[0, 0, 0.38]],
    bodies: [{ x: 84, z: 0, c: 0, s: 1, halfWidth: 0.9, halfLength: 2.2 }],
    windows: [],
    obstacles: [obstacle],
  }
  const first = bakeLight(0, 0, grade, scene)
  const shifted = bakeLight(69, 2, grade, scene)
  function at(tile, x, z, map = 'pixels') {
    const size = map === 'pixels' ? lightSize : probeSize
    const i = Math.floor(((x - tile.cx) * size) / lightSpan + size / 2)
    const j = Math.floor(((z - tile.cz) * size) / lightSpan + size / 2)
    const k = 4 * (j * size + i)
    return tile[map].slice(k, k + 4)
  }
  assert.deepEqual(Array.from(first.temperature), [0, 1])
  const [warm, cool, wall, shade] = at(first, 0, 0)
  assert(warm > 200 && cool === 0 && wall > 90 && shade > 135)
  assert(at(first, 37, 0)[1] > 220)
  assert.equal(at(first, 94, 0)[3], 0)
  assert(at(first, 85.5, 0)[2] > 150, 'contact follows the turned vehicle')
  assert.equal(at(first, 84, 2.1)[2], 0, 'the aisle stays clear')
  assert(at(first, 22, 0)[2] > 90)
  const cellar = at(first, 0, 0, 'probe')
  assert.equal(cellar[2], 0)
  assert(cellar[3] > 0)
  const roof = at(first, 16, 0, 'probe')
  assert.equal(roof[2], 255)
  assert.equal((roof[0] * 256 + roof[1]) / 4, 35)
  assert.equal(roof[3], 0)
  for (const x of [-26, 0, 11, 17, 37, 55]) {
    for (const map of ['pixels', 'probe']) assert.deepEqual(at(first, x, 0, map), at(shifted, x, 0, map))
  }
  const lamps = new StreetLight({ streetUV: { value: null } })
  const avenue = { ready: true, root: { visible: true }, city: { changed: false }, light: first }
  lamps.update(avenue, true)
  const old = lamps.lamps.geometry
  assert.deepEqual(lamps.center.toArray(), [0, 0, lightSpan])
  assert.equal(old.getAttribute('position').count, 2)
  avenue.ready = false
  lamps.update(avenue, true)
  assert.equal(lamps.center.z, 0)
  assert(!lamps.lamps.visible)
  avenue.ready = true
  avenue.light = shifted
  lamps.update(avenue, false)
  assert.deepEqual(lamps.center.toArray(), [shifted.cx, shifted.cz, lightSpan])
  assert(!lamps.lamps.visible)
  assert.notEqual(lamps.lamps.geometry, old)
})

test('SSAO tracks the live camera and depth attachment across toggles and restore', () => {
  const pipeline = new FsrPipeline(true, 4)
  const camera = new T.PerspectiveCamera(60, 2, 0.12, 145000)
  pipeline.resize(800, 400, 800, 400)
  const renderer = { setRenderTarget() {}, render() {} }
  for (const quality of ['medium', 'high']) {
    pipeline.setMsaa(4, quality)
    pipeline.invalidate()
    const target = pipeline.sceneTarget
    assert(target.resolveDepthBuffer && target.depthTexture.isDepthTexture)
    pipeline.present(renderer, camera)
    const mat = pipeline.mesh.material
    assert.equal(mat.defines.AO_TAPS, quality === 'medium' ? 8 : 16)
    assert.equal(mat.uniforms.zScene.value, target.depthTexture)
    assert.equal(mat.uniforms.lens.value.w, camera.projectionMatrix.elements[14])
    assert.deepEqual(mat.uniforms.pixel.value.toArray(), [1 / 800, 1 / 400])
  }
  pipeline.setMsaa(4, 'off')
  assert.equal(pipeline.sceneTarget.depthTexture, null)
  pipeline.present(renderer, camera)
  assert.equal(pipeline.mesh.material, pipeline.blitMat)
})

test('diffuse transfer tracks facade finish and local grade independently of the roof probe', () => {
  const grade = { x: -360, z: -360, n: 145, values: new Float32Array(145 * 145).fill(25) }
  const wall = { ...footprint(5, -24, 10, 24, 55), y: 25 }
  const bake = (profile, x = 0) =>
    bakeLight(x, 0, grade, { lights: [], fixed: [], windows: [], obstacles: [{ ...wall, profile }] })
  const n = probeSize
  const sample = ({ probe, cx }) => {
    const k = 4 * (n * n + (n / 2) * n + Math.floor(n / 2 - cx * n / lightSpan))
    return probe.slice(k, k + 4)
  }
  const brick = bake(1), glass = bake(9)
  assert.equal(brick.probe.length, 8 * n * n)
  assert.deepEqual(brick.probe.subarray(0, 4 * n * n), glass.probe.subarray(0, 4 * n * n))
  assert.deepEqual(sample(brick), sample(bake(1, 69)))
  const [r, , b, height] = sample(brick)
  assert(r > sample(glass)[0] && b < sample(glass)[2])
  assert.equal(height, 38)
})

test('portarias fit narrow and wide frontages with separate gates, a porter window and a numbered pier', async () => {
  const { portaria } = await import('../src/frontages.ts')
  for (const width of [5.36, 7.36, 12, 22]) {
    for (let seed = 0; seed < 64; seed++) {
      const panels = []
      function check(u, depth, height, w, h) {
        assert(w > 0 && h > 0)
        assert(Math.abs(u) + w / 2 <= width / 2 + .05)
        assert(depth < .9 && Number.isFinite(height))
      }
      const panel = (...args) => { check(...args); panels.push(args) }
      portaria(check, panel, panel, width, .27, 2.63, seed % 2 ? 15 : 14, seed, true, 58)
      assert.equal(panels.filter(p => p[6] === 87).length, 1)
      assert(panels.filter(p => p[6] === 86).length >= 2)
      assert(panels.some(p => p[6] === 83 && p[7] === 58))
    }
  }
})

test('bloom follows the resolved scene through resize, restore, SSAO and upscale', () => {
  const pipeline = new FsrPipeline(true, 4)
  const camera = new T.PerspectiveCamera()
  const draws = []
  const renderer = { setRenderTarget(t) { draws.push(t) }, render() {} }
  for (const [width, height, scale, ao] of [[801, 401, 1, 'off'], [400, 800, 1, 'medium'], [320, 240, 2, 'off']]) {
    pipeline.resize(width, height, width * scale, height * scale)
    pipeline.setMsaa(2, ao)
    pipeline.invalidate()
    draws.length = 0
    pipeline.present(renderer, camera)
    const [bright, glow] = draws
    for (const [buffer, divisor] of [[bright, 4], [glow, 8]]) {
      assert.equal(buffer.width, Math.ceil(width / divisor))
      assert.equal(buffer.height, Math.ceil(height / divisor))
      assert.equal(buffer.depthBuffer, false)
      assert.equal(buffer.samples, 0)
    }
    assert.equal(pipeline.extract.uniforms.source.value, pipeline.sceneTarget.texture)
    assert.equal(pipeline.blur.uniforms.source.value, bright.texture)
    assert.equal(pipeline.mesh.material.uniforms.halo.value, glow.texture)
    assert.equal(draws.at(-1), null)
    assert.equal(draws.length, scale === 2 ? 4 : 3)
  }
})

test('volumetric sunlight reuses the current depth and shadow map and clears when sheltered', () => {
  const pipeline = new FsrPipeline(true, 2)
  const camera = new T.PerspectiveCamera(60, 1.5, .1, 10000)
  camera.position.set(20000, 4, 5000)
  camera.updateMatrixWorld()
  const texture = new T.DepthTexture(32, 32)
  texture.compareFunction = T.LessEqualCompare
  const sun = {
    shadowMapRio: { value: texture }, sunDir: { value: new T.Vector3(0, .6, -.8) },
    sunVP: { value: new T.Matrix4() }, weather: { value: new T.Vector3() }, warmth: { value: .6 },
  }
  const materials = []
  const renderer = { setRenderTarget() {}, render() { materials.push(pipeline.mesh.material) } }
  pipeline.resize(600, 400, 600, 400)
  for (const [tier, steps] of [['high', 12], ['medium', 7]]) {
    pipeline.setMsaa(2, tier)
    pipeline.present(renderer, camera, sun)
    assert.equal(materials.at(-3), pipeline.volume)
    const u = pipeline.volume.uniforms
    assert.equal(u.steps.value, steps)
    assert.equal(u.sunlight.value, texture)
    assert.equal(u.viewDepth.value, pipeline.sceneTarget.depthTexture)
    assert.equal(u.projection.value, pipeline.aoMat.uniforms.lens.value)
    assert.deepEqual(u.viewToShadow.value, camera.matrixWorld)
    assert(Math.abs(u.sunView.value.y - .6) < 1e-6)
    assert(pipeline.aoMat.uniforms.shaftColor.value.x > 0)
    pipeline.present(renderer, camera)
    assert.equal(materials.at(-3), pipeline.extract)
    assert.equal(pipeline.aoMat.uniforms.shaftColor.value.length(), 0)
  }
  sun.weather.value.x = 1
  pipeline.present(renderer, camera, sun)
  assert.equal(materials.at(-3), pipeline.extract)
  sun.weather.value.x = 0
  pipeline.setMsaa(0, 'off')
  pipeline.present(renderer, camera, sun)
  assert.equal(materials.at(-3), pipeline.extract)
})

test('mobile tile integration batches replies, reprioritizes turns and defers the next upload', async () => {
  const { City } = await import('../src/city.ts')
  const order = []
  const city = Object.assign(Object.create(City.prototype), {
    integrateQueue: [], queuedBytes: 0, integrateSeq: 0, buildingCap: 2, stream() { order.push('idle') },
  })
  const first = { visible: true, priority: 1 }
  const second = { visible: true, priority: 21 }
  const frames = []
  const previous = globalThis.requestAnimationFrame
  globalThis.requestAnimationFrame = fn => frames.push(fn)
  try {
    city.enqueueIntegrate(500000, first, () => order.push('first'))
    city.enqueueIntegrate(500000, second, () => order.push('second'))
    first.priority = 200
    assert.deepEqual(order, [])
    assert.equal(frames.length, 1)
    frames.shift()()
    await Promise.resolve()
    assert.deepEqual(order, ['second'])
    assert.equal(city.queuedBytes, 500000)
    frames.shift()()
    await Promise.resolve()
    assert.deepEqual(order, ['second', 'first', 'idle'])
    assert.equal(city.queuedBytes, 0)
  } finally {
    if (previous) globalThis.requestAnimationFrame = previous
    else delete globalThis.requestAnimationFrame
  }
})

test('High applies depth shading before upscale, runs the lens once and releases the extra target', () => {
  const pipeline = new FsrPipeline(true, 4)
  const camera = new T.PerspectiveCamera(56, 1.5, .1, 10000)
  const passes = []
  const renderer = { setRenderTarget() {}, render() { passes.push(pipeline.mesh.material) } }
  pipeline.resize(600, 400, 900, 600)
  pipeline.setMsaa(4, 'high')
  pipeline.screenReflections = true
  pipeline.present(renderer, camera)
  assert.deepEqual(passes, [pipeline.extract, pipeline.blur, pipeline.aoMat, pipeline.easuMat, pipeline.rcasMat])
  assert.equal(pipeline.easuMat.uniforms.tScene.value, pipeline.shadedTarget.texture)
  assert.equal(pipeline.aoMat.uniforms.ssr.value, 1)
  assert.equal(pipeline.aoMat.uniforms.lensAmount.value, 1)
  assert.equal(pipeline.rcasMat.uniforms.lensAmount.value, 0)
  assert.equal(pipeline.glow.texture.generateMipmaps, true)
  assert.equal(pipeline.glow.texture.minFilter, T.LinearMipmapLinearFilter)
  let released = false
  pipeline.shadedTarget.addEventListener('dispose', () => { released = true })
  pipeline.resize(900, 600, 900, 600)
  pipeline.screenReflections = false
  pipeline.present(renderer, camera)
  assert(released)
  assert.equal(pipeline.shadedTarget, undefined)
  assert.equal(passes.at(-1), pipeline.aoMat)
  assert.equal(pipeline.aoMat.uniforms.ssr.value, 0)
  pipeline.resize(600, 400, 900, 600)
  pipeline.setMsaa(0, 'off')
  pipeline.present(renderer, camera)
  assert.equal(pipeline.easuMat.uniforms.tScene.value, pipeline.sceneTarget.texture)
  assert.equal(pipeline.rcasMat.uniforms.lensAmount.value, 1)
})

test('coupe panel normals stay finite and use shared uniforms without changing wheel materials', async () => {
  const { coupe } = await import('../src/vehicle.ts')
  const mat = new T.ShaderMaterial({ uniforms: { clock: { value: 1 } } })
  const original = coupe(0xf38321, mat, false).group.children[0]
  const [shell, ...wheels] = coupe(0xf38321, mat, true).group.children
  assert.equal(original.material, mat)
  assert.equal(original.geometry.attributes.normal, undefined)
  assert.equal(shell.material.defines.COUPE, 1)
  assert.equal(shell.material.uniforms, mat.uniforms)
  assert(wheels.every(wheel => wheel.material === mat))
  const normals = shell.geometry.attributes.normal
  assert.equal(normals.count, shell.geometry.attributes.position.count)
  assert(normals.array.every(Number.isFinite))
})

test('Brazilian fleet uses the Blender dimensions, axles, profiles and parking transforms', async () => {
  const { fleet } = await import('../src/fleet.ts')
  const { coupe, Parking } = await import('../src/vehicle.ts')
  const { carBody, fleetIndex } = await import('../src/collision.ts')
  const mat = new T.ShaderMaterial()
  const parking = new Parking(mat)
  assert.equal(parking.templates.length, fleet.length)
  assert.equal(new Set(fleet.map(c => c.name)).size, 18)
  const covered = new Set()
  for (let seed = 320001; seed < 323001; seed += 13) covered.add(fleetIndex(seed))
  assert.equal(covered.size, fleet.length)
  for (const [i, spec] of fleet.entries()) {
    const mesh = parking.templates[i]
    const car = coupe(0xffffff, mat, false, i)
    assert.equal(car.group.name, spec.name)
    assert.deepEqual(car.wheels.map(w => w.position.z), [spec.front, spec.front, spec.rear, spec.rear])
    assert(car.wheels.every(w => w.position.y === spec.radius))
    assert(mesh.attributes.normal.array.every(Number.isFinite))
    const original = car.group.children.reduce((n, part) => n + part.geometry.index.count, 0)
    assert.equal(mesh.index.count, original)
    assert(mesh.attributes.position.count < original / 3)
    mesh.computeBoundingBox()
    const bounds = mesh.boundingBox
    const hull = carBody(0, 0, 0, i, true)
    assert(Math.abs(bounds.min.y) < .003, spec.name)
    assert(Math.abs(bounds.max.y - spec.height) < .08, spec.name)
    assert(Math.abs(bounds.max.z - hull.halfLength) < .025, spec.name)
    assert(Math.abs(bounds.min.z + hull.halfLength) < .025, spec.name)
    parking.add(0, 0, 0, 0, 0, i)
    assert.equal(parking.parked[i].length, 1)
    assert.equal(parking.parked[i][0].matrix.determinant(), 1)
  }
})

test('Shutter separates camera and actor transforms and rejects discontinuities', () => {
  const f = new FsrPipeline(true, 4)
  f.resize(450, 256, 450, 256)
  f.setMsaa(4, 'high', true)
  const s = f.shutter, camera = new T.PerspectiveCamera(49, 1, 1, 145000)
  const subject = new T.Mesh(new T.BoxGeometry(), new T.MeshBasicMaterial())
  const road = new T.Vector4(4, 0, -10, 1)
  const origin = new T.Vector4(0, 0, 0, 1)
  const draws = []
  const renderer = { setRenderTarget(t) { draws.push(t) }, render() {} }
  const frame = (ms, z, carZ = z - 6) => {
    draws.length = 0
    camera.position.z = z
    camera.updateMatrixWorld()
    subject.position.z = carZ
    subject.updateMatrixWorld()
    s.begin(camera, ms)
    s.trackGroup(subject)
    f.present(renderer, camera)
    assert.equal(draws.at(-1), null)
  }
  frame(100, 0)
  assert.equal(s.velocity, undefined)
  const first = road.clone().applyMatrix4(camera.projectionMatrix)
  frame(116, -1)
  assert.equal(f.mesh.material, s.composite)
  assert.equal(s.composite.uniforms.sceneDepth.value, f.sceneTarget.depthTexture)
  const reprojected = road.clone().applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix)
    .applyMatrix4(s.composite.uniforms.previousFromClip.value)
  assert(reprojected.sub(first).length() < 1e-7)
  // The chase car stays on the same pixel while the road moves.
  const oldCar = origin.clone().applyMatrix4(s.proxies[0].material.uniforms.previousClip.value)
  const newCar = origin.clone().applyMatrix4(subject.matrixWorld)
    .applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix)
  assert(oldCar.sub(newCar).length() < 1e-7)
  const exposure = s.composite.uniforms.exposure.value
  frame(148, -1, -8)
  assert.equal(f.mesh.material, s.composite)
  assert.equal(s.composite.uniforms.exposure.value, exposure / 2)
  frame(164, -1, -8)
  assert.equal(f.mesh.material, f.aoMat)
  frame(180, -200)
  assert.equal(f.mesh.material, f.aoMat)
  frame(550, -201)
  assert.equal(f.mesh.material, f.aoMat)
  camera.rotateY(Math.PI)
  frame(566, -201)
  assert.equal(f.mesh.material, f.aoMat)
  f.resize(600, 300, 600, 300)
  frame(582, -202)
  assert.equal(f.mesh.material, f.aoMat)
  f.invalidate()
  assert.equal(s.velocity, undefined)
  assert.equal(f.sceneTarget.texture.type, T.HalfFloatType)
  f.setMsaa(4, 'medium', false)
  assert.equal(f.sceneTarget.texture.type, T.UnsignedByteType)
  frame(600, -203)
  assert.equal(f.mesh.material, f.aoMat)
})

test('periodic 3D cloud cells survive sun and weather LUT updates', async () => {
  const { scatterSunlight, scatteringTexture } = await import('../src/shaders.ts')
  const atlas = scatteringTexture()
  const { data, width, height } = atlas.image
  assert.deepEqual([width, height], [512, 656])
  const volume = data.slice(144 * width * 4)
  const rgb = (z, x, y) => {
    const start = 4 * (((z >> 3) * 64 + y) * 512 + (z & 7) * 64 + x)
    return volume.slice(start, start + 3)
  }
  for (let slice = 0; slice < 64; slice++) {
    assert.deepEqual(rgb(slice, 0, 32), rgb(slice, 63, 32))
    assert.deepEqual(rgb(slice, 21, 0), rgb(slice, 21, 63))
  }
  assert.notDeepEqual(rgb(4, 32, 32), rgb(5, 32, 32))
  scatterSunlight(atlas, .82, 0)
  const noon = data.slice(0, 144 * width * 4)
  scatterSunlight(atlas, .06, .49)
  assert.notDeepEqual(data.slice(0, noon.length), noon)
  assert.deepEqual(data.slice(noon.length), volume)
})

test('the rotated beach rally fits its visibility packets throughout the arc', async () => {
  const { Batch } = await import('../src/mesh.ts')
  const { packets } = await import('../src/packets.ts')
  const { rally } = await import('../src/orla.ts')
  const court = [200, 400, 1.19, 16, 8, 5, 'sand']
  const props = new Batch()
  assert.equal(rally(props, court, x => x), false, 'skip uneven courts')
  assert.equal(props.p.length, 0)
  assert.equal(rally(props, court, () => 3), true)
  const { ranges, ix, fx } = packets(props, 4)
  let ball = false
  for (const { first, count, box } of ranges) {
    for (let i = first; i < first + count; i += 3) {
      if (fx[2 * ix[i]] !== 97) continue
      ball = true
      assert.ok(box[0] < 196.62 && box[3] > 203.38)
      assert.ok(box[2] < 396.62 && box[5] > 403.38)
      assert.ok(box[4] > 3 + 2.53 + 9.06 / 4 + 0.1)
      break
    }
  }
  assert.ok(ball)
})

test('wide Barra medians require two opposing carriageways and a clear planting strip', async () => {
  const { Batch } = await import('../src/mesh.ts')
  const { median } = await import('../src/districtLife.ts')
  const { roadIndex } = await import('../src/surface.ts')
  const road = { id: 1, width: 10, tier: 4, one: true, kind: 0 }
  const east = { road, a: 9000, b: 8544, length: 100, dx: 1, dz: 0, walkSpan: [2, 2] }
  const west = { ...east, road: { ...road, id: 2 }, a: 9100, b: 8512, dx: -1 }
  const b = new Batch()
  const plant = (other, clear) => median(b, east, 50, roadIndex([east, other]), () => clear, () => 4, 5)
  assert.equal(plant({ ...west, dx: 1, a: east.a }, true), false)
  assert.equal(plant({ ...west, b: east.b - 15 }, true), false)
  assert.equal(plant(west, false), false)
  assert.equal(b.ix.length, 0)
  assert.equal(plant(west, true), true)
  assert.ok(b.ix.length)
  assert.ok(b.p.every((v, i) => i % 3 !== 2 || (v > west.b + 7 && v < east.b - 7)))
})

test('garage apertures preserve measured dimensions and distinguish workshops', async () => {
  const { Batch } = await import('../src/mesh.ts')
  const { Studio } = await import('../src/rioForms.ts')
  const { garage } = await import('../src/casario.ts')
  for (const shop of [false, true]) {
    const b = new Batch()
    garage(new Studio(b, [15635, 8, 60], 0.74), 4.71, 2.53, shop)
    assert.deepEqual(b.fx.slice(0, 2), [106, Number(shop)])
    assert.ok(Math.abs(b.rgb[0] / 32 - 4.71) <= 1 / 64)
    assert.ok(Math.abs(b.rgb[1] / 64 - 2.505) <= 1 / 128)
    assert.ok(b.p.every(Number.isFinite))
  }
})
