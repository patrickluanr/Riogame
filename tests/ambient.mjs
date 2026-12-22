import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

registerHooks({
  resolve(id, context, next) {
    if (id.startsWith('.') && context.parentURL?.includes('/src/') && !id.endsWith('.ts'))
      return next(id + '.ts', context)
    return next(id, context)
  },
})
const { ambientSize, ambientSpan, bakeAmbient } = await import('../src/ambient.ts')
const grade = (height) => ({ x: -300, z: -300, n: 2, values: new Float32Array(4).fill(height) })
const rectangle = (x0, z0, x1, z1) => [x0, z0, x1, z0, x1, z1, x0, z1]
const building = (holes = []) => ({
  x: 0, z: 0, y: 0, h: 15, radius: 29, holes, v: rectangle(-20, -20, 20, 20),
})
const sample = (map, x, z) => {
  const i = Math.floor(((x - map.cx) / ambientSpan + .5) * ambientSize)
  const j = Math.floor(((z - map.cz) / ambientSpan + .5) * ambientSize)
  return map.pixels[j * ambientSize + i]
}

test('ambient: neutral open sky and no phantom roofs at negative terrain elevations', () => {
  const empty = bakeAmbient(0, 0, grade(-10), [])
  assert.equal(empty.pixels.length, 65536)
  assert.ok(empty.pixels.every((pixel) => pixel === 0))
  const distant = { ...building(), x: 99999 }
  assert.ok(bakeAmbient(0, 0, grade(-10), [distant]).pixels.every((pixel) => pixel === 0))
})

test('ambient: obstruction darkens near buildings and preserves open sky farther away', () => {
  const normal = bakeAmbient(0, 0, grade(0), [building()])
  assert.ok(sample(normal, 22, 0) > 30)
  assert.equal(sample(normal, 150, 0), 0)
  const courtyard = bakeAmbient(0, 0, grade(0), [building([rectangle(-11, -11, 11, 11)])])
  assert.ok(sample(courtyard, 0, 0) < sample(normal, 0, 0))
})

test('ambient: centres snap to world texels and overlapping fields stay aligned', () => {
  const a = bakeAmbient(0, 0, grade(0), [building()])
  const b = bakeAmbient(71, -75, grade(0), [building()])
  const pitch = ambientSpan / ambientSize
  assert.equal(b.cx / pitch, Math.round(71 / pitch))
  assert.equal(b.cz / pitch, Math.round(-75 / pitch))
  for (const [x, z] of [[.3, .3], [22.3, 7.1], [39.5, -14.1], [159, 159]])
    assert.equal(sample(a, x, z), sample(b, x, z))
})
