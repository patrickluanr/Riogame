import test from 'node:test'
import assert from 'node:assert/strict'
import { parcelStyle, Form } from '../src/typology.ts'
const outline = (x, w) => new Int16Array([4, x, 0, x + w, 0, x + w, 100, x, 100])
test('form fits the packed facade field and is independent of the parcel record offset', () => {
  const seen = new Set()
  for (const [profile, h] of [
    [1, 84],
    [2, 120],
    [9, 285],
    [3, 320],
    [5, 130],
    [6, 75],
    [8, 55],
  ]) {
    for (let x = 0; x < 256; x++) {
      const ring = outline(x, 220)
      const packed = parcelStyle(ring, 0, 442, profile, h)
      assert(Number.isInteger(packed) && packed >= 0 && packed < 512)
      assert.equal(packed, parcelStyle(new Int16Array([1, 2, 3, ...ring]), 3, 442, profile, h))
      const form = packed & 7
      seen.add(form)
      if (profile === 9) assert([Form.glass, Form.ribbon].includes(form))
      if (profile === 8) assert.equal(form, Form.mixed)
      if (profile === 2) assert.equal(form, Form.sobrado)
    }
  }
  assert.deepEqual(seen, new Set(Object.values(Form)))
})
test('narrow and low houses never receive conjunto walkup detailing', () => {
  let slabs = 0
  for (let x = 0; x < 100; x++) {
    const style = (w, h) => parcelStyle(outline(x, w), 0, 100, 5, h) & 7
    assert.notEqual(style(70, 120), Form.conjunto)
    assert.notEqual(style(200, 70), Form.conjunto)
    if (style(200, 120) === Form.conjunto) slabs++
  }
  assert(slabs > 50 && slabs < 100)
})
