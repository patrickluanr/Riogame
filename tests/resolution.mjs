import assert from 'node:assert/strict'
import test from 'node:test'
import { MAX_RENDER_PIXELS, RenderResolution } from '../src/resolution.ts'

test('Mobile rendering starts below the high-density limit and scales with sustained load', () => {
  const resolution = new RenderResolution()
  resolution.configure(3, true, false, 412, 915)
  assert.equal(resolution.ratio, 1.25) // touch starts low, climbs under sustained headroom
  assert.equal(resolution.output, 2) // presentation stays at the capped native ratio
  let now = 0
  const frames = (count, ms, continuous = true) => {
    for (let i = 0; i < count; i++) resolution.sample((now += ms), continuous)
  }
  frames(120, 33)
  assert.equal(resolution.ratio, 0.75) // sustained slow frames reach the 0.75 floor
  frames(240, 33)
  assert.equal(resolution.ratio, 0.75) // floor holds, never below
  frames(160, 33, false)
  assert.equal(resolution.ratio, 0.75)
  frames(120, 16)
  assert.equal(resolution.ratio, 0.75)
  frames(600, 16)
  assert.equal(resolution.ratio, 1.25)
  frames(1200, 16)
  assert.equal(resolution.ratio, 2)
  frames(35, 16)
  frames(1, 130)
  frames(45, 16)
  assert.equal(resolution.ratio, 2)
})

test('Megapixel cap bounds render ratio only; presentation stays native', () => {
  const uhd = new RenderResolution()
  uhd.configure(1, false, false, 3840, 2160)
  assert.equal(uhd.output, 1) // canvas presents 1:1, scene upscales to it
  assert.ok(3840 * 2160 * uhd.ratio * uhd.ratio <= MAX_RENDER_PIXELS + 1)
  assert.ok(uhd.ratio < 0.52)
  // The cap sits below the 0.75 floor, so the floor halves the maximum
  // instead of disabling dynamic scaling on a large window.
  let now = 0
  for (let i = 0; i < 600; i++) uhd.sample((now += 33), true)
  assert.ok(uhd.ratio < 0.27, `4K floor should reach ~0.26, got ${uhd.ratio}`)
  assert.ok(uhd.ratio > 0.2)
  const uhdRetina = new RenderResolution()
  uhdRetina.configure(2, false, false, 3840, 2160)
  assert.equal(uhdRetina.output, 2) // native presentation, DPR cap only
  assert.ok(uhdRetina.ratio < 0.52) // render still pixel-capped
  const phone = new RenderResolution()
  phone.configure(2.625, true, false, 412, 915)
  assert.equal(phone.output, 2) // under the pixel budget, DPR cap governs
  assert.equal(phone.ratio, 1.25)
  const desktop = new RenderResolution()
  desktop.configure(1, false, false, 1920, 1080)
  assert.equal(desktop.output, 1)
  assert.equal(desktop.ratio, 1)
})

test('Fixed resolution and software rendering stay stable', () => {
  const software = new RenderResolution()
  software.configure(2, true, true, 412, 915)
  assert.equal(software.ratio, 1)
  assert.equal(software.output, 1)
  const fixed = new RenderResolution(2)
  fixed.configure(3, true, false, 412, 915)
  for (let i = 0; i < 180; i++) assert.equal(fixed.sample(i * 33, true), false)
  assert.equal(fixed.ratio, 2)
  assert.equal(fixed.output, 2)
  const forced = new RenderResolution(0.75)
  forced.configure(2, false, false, 800, 600)
  assert.equal(forced.ratio, 0.75) // fixed render ratio...
  assert.equal(forced.output, 2) // ...presented at native ratio via FSR
})
