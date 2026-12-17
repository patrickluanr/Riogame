import assert from 'node:assert/strict'
import test from 'node:test'
import { RenderResolution } from '../src/resolution.ts'

test('Mobile rendering starts below the high-density limit and scales with sustained load', () => {
  const resolution = new RenderResolution()
  resolution.configure(3, true, false)
  assert.equal(resolution.ratio, 1.25) // touch starts low, climbs under sustained headroom
  let now = 0
  const frames = (count, ms, continuous = true) => {
    for (let i = 0; i < count; i++) resolution.sample((now += ms), continuous)
  }
  frames(120, 33)
  assert.equal(resolution.ratio, 1)
  frames(160, 33, false)
  assert.equal(resolution.ratio, 1)
  frames(120, 16)
  assert.equal(resolution.ratio, 1)
  frames(600, 16)
  assert.equal(resolution.ratio, 1.5)
  frames(600, 16)
  assert.equal(resolution.ratio, 2)
  frames(35, 16)
  frames(1, 130)
  frames(45, 16)
  assert.equal(resolution.ratio, 2)
})

test('Fixed resolution and software rendering stay stable', () => {
  const software = new RenderResolution()
  software.configure(2, true, true)
  assert.equal(software.ratio, 1)
  const fixed = new RenderResolution(2)
  fixed.configure(3, true, false)
  for (let i = 0; i < 180; i++) assert.equal(fixed.sample(i * 33, true), false)
  assert.equal(fixed.ratio, 2)
})
