import assert from 'node:assert/strict'
import test from 'node:test'
import { RenderResolution, displayScale } from '../src/resolution.ts'

test('default resolution is fixed 1x regardless of DPR, touch, size, or cadence', () => {
  for (const [dpr, touch, software, w, h] of [
    [2.625, true, false, 412, 915],
    [3, true, false, 412, 915],
    [2, false, false, 3840, 2160],
    [1, false, false, 1920, 1080],
    [2, true, true, 412, 915],
  ]) {
    const resolution = new RenderResolution()
    resolution.configure(dpr, touch, software, w, h)
    resolution.rebudget(w * 2, h * 2)
    assert.equal(resolution.ratio, 1)
    assert.equal(resolution.output, 1)
    for (let i = 0; i < 200; i++) assert.equal(resolution.sample(i * 33, true), false)
    for (let i = 0; i < 200; i++) assert.equal(resolution.sample(i * 8, true), false)
    assert.equal(resolution.ratio, 1)
    assert.equal(resolution.output, 1)
  }
})

test('explicit resolution override sets render and output equally', () => {
  for (const fixed of [0.5, 0.75, 1.25, 2]) {
    const resolution = new RenderResolution(fixed)
    resolution.configure(3, true, false, 412, 915)
    assert.equal(resolution.ratio, fixed)
    assert.equal(resolution.output, fixed)
  }
  for (const fixed of [undefined, Number.NaN, 0, 0.49, 2.01]) {
    const resolution = new RenderResolution(fixed)
    resolution.configure(3, true, false, 412, 915)
    assert.equal(resolution.ratio, 1)
    assert.equal(resolution.output, 1)
  }
})

test('display scale follows high-density screens on Quality and respects manual choices', () => {
  assert.equal(displayScale(1.75, true, 0), 1.75)
  assert.equal(displayScale(3, true, 0), 2)
  assert.equal(displayScale(3, false, 0), 1)
  assert.equal(displayScale(.75, true, 0), 1)
  assert.equal(displayScale(3, true, 1), 1)
  assert.equal(displayScale(1, false, 1.5), 1.5)
})
