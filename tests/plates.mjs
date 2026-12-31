import './bootstrap.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
const { caption } = await import('../src/frontages.ts')
const { paintNames } = await import('../src/plates.ts')
const { TrafficVisibility } = await import('../src/instances.ts')
const { Shutter } = await import('../src/fsr.ts')

test('street plates use named, nearby addresses on the same side and respect district holes', () => {
  const line = { road: { id: 7, name: 'Rua A', width: 10 }, a: 0, b: 0, dx: 1, dz: 0 }
  const streets = { 'Rua A': [[0, 12, 812, '22050001'], [25, 19, 838, ''], [5, -7, 105, '22011000'], [120, 7, 916, '']] }
  const outer = [-100,-100,100,-100,100,100,-100,100]
  const hole = [-10,0,10,0,10,12,-10,12]
  const data = { streets, codes: {}, districts: { near: () => [['A', [outer, hole]], ['B', [hole]]] } }
  assert.deepEqual(caption(data, line, 0, 6), { bairro: 'B', cep: '22050-001', first: 812, last: 838 })
  assert.deepEqual(caption(data, line, 0, -6), { bairro: 'A', cep: '22011-000', first: 0, last: 0 })
  streets['Rua A'].push([1, 9, 1642, ''])
  assert.equal(caption(data, line, 0, 6).last, 0)
  data.codes[7] = '22040020'
  assert.equal(caption(data, line, 0, 6).cep, '22040-020')
})

test('last street cell stays clear of regulatory icons and preserves full Portuguese lettering', () => {
  let x, y
  const text = []
  const c = {
    save() {}, restore() {}, strokeRect() {}, fillRect() {}, translate(a,b) { x=a; y=b },
    measureText(s) { return { width: 14 * s.length } },
    fillText(t,a,b,w) { assert(y+b < 1536 && x+a < 1024 && w <= 246); text.push(t.trim()) },
  }
  const names = []
  names[47] = 'Avenida Nossa Senhora de Copacabana'
  paintNames(c, names, [])
  assert.equal(text.slice(0,3).join(' '), names[47])
})

test('eye and shadow passes restore moving transforms, paint, counts and pending uploads', () => {
  const m = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshBasicMaterial(), 5)
  for (const [i,x] of [90,0,1,80,2].entries()) {
    m.setMatrixAt(i, new T.Matrix4().makeTranslation(x, 0, -10))
    m.setColorAt(i, new T.Color(i, 0, 0))
  }
  const a = m.instanceMatrix.array.slice(), b = m.instanceColor.array.slice()
  const camera = new T.OrthographicCamera(-3,3,3,-3,1,30)
  const vis = new TrafficVisibility()
  vis.prepare([m], new T.Frustum().setFromProjectionMatrix(camera.projectionMatrix))
  assert.equal(m.count, 3)
  assert.deepEqual([0,1,2].map(i=>m.instanceColor.getX(i)), [1,2,4])
  m.instanceMatrix.clearUpdateRanges()
  m.instanceColor.clearUpdateRanges()
  vis.restore()
  assert.deepEqual(m.instanceMatrix.array, a)
  assert.deepEqual(m.instanceColor.array, b)
  assert.equal(m.instanceColor.updateRanges[0].count, 15)
  vis.prepare([m], { intersectsBox: () => false })
  assert.equal(m.visible, false)
  vis.restore()
  assert.equal(m.count, 5)
  assert.equal(m.visible, true)
})

test('unseen traffic updates motion history without forcing a velocity pass', () => {
  const s = new Shutter(), c = new T.PerspectiveCamera(), g = new T.BoxGeometry()
  const pose = new T.Matrix4(), driver = {}
  const frame = (ms,x) => {
    c.updateMatrixWorld()
    s.begin(c,ms)
    s.track(driver,g,pose.makeTranslation(x,0,-8))
  }
  frame(100,31)
  frame(116,30)
  assert(!s.capture({}, c, {depthTexture:{}}))
  c.position.z = 1
  frame(132,29)
  assert(s.capture({}, c, {depthTexture:{}}))
  assert(!s.allocated)
  assert(!s.composite.uniforms.hasActors.value)
  frame(148,0)
  assert.equal(s.count,1)
  assert(s.pending)
})
