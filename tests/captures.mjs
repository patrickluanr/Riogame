import test from 'node:test'
import assert from 'node:assert/strict'
import { CapturePlan, Shadow, Wet, Mirror } from '../src/captures.ts'
import { rioMoon, rioSun, daylight } from '../src/solar.ts'

const all = Shadow | Wet | Mirror
const base = {
  moved: false,
  streamed: false,
  animated: false,
  jump: false,
  sun: true,
  shadowMoved: false,
  mirror: true,
  mirrorInterval: 650,
  wet: true,
  slow: false,
}
const frame = (n, options = {}) => ({ ...base, now: n, ...options })

test('warm captures are staggered and deferred work drains after movement stops', () => {
  const p = new CapturePlan()
  assert.equal(p.next(frame(0)), all)
  assert.equal(p.next(frame(700, { streamed: true })), Shadow)
  assert.equal(p.next(frame(716)), Mirror)
  assert.equal(p.next(frame(732)), Wet)
  assert.equal(p.next(frame(749)), 0)
  assert.equal(p.next(frame(760, { jump: true })), all)
  p.invalidate(Mirror | Wet)
  assert.equal(p.next(frame(780)), Mirror | Wet)
  p.invalidate()
  assert.equal(p.next(frame(795)), all)
})
test('disabled passes cannot leak stale data through weather, tunnel or debug switches', () => {
  const p = new CapturePlan()
  assert.equal(p.next(frame(0, { sun: false, wet: false })), Mirror)
  assert.equal(p.next(frame(20)), Shadow | Wet)
  assert.equal(p.next(frame(700, { streamed: true })), Shadow)
  assert.equal(p.next(frame(716, { wet: false, sun: false, mirror: false })), 0)
  assert.equal(p.next(frame(732, { wet: false, sun: false, mirror: false })), 0)
  assert.equal(p.next(frame(748)), all)
})
test('sun, water and road captures make progress even when every frame misses every deadline', () => {
  const p = new CapturePlan()
  p.next(frame(0))
  for (let i = 0; i < 24; i++) {
    const pass = p.next(
      frame(1000 * (i + 1), { moved: true, animated: true, streamed: true, shadowMoved: true }),
    )
    assert.equal(pass, [Shadow, Mirror, Wet][i % 3])
  }
})
test('final changes survive throttling without continuous idle captures', () => {
  const p = new CapturePlan()
  p.next(frame(0))
  assert.equal(p.next(frame(60, { streamed: true })), 0)
  for (const [time, pass] of [
    [85, Wet],
    [350, Shadow],
    [650, Mirror],
    [1200, 0],
    [1201, Wet],
  ]) {
    assert.equal(p.next(frame(time, { animated: time === 1201 })), pass)
  }
})
test('lunar positions follow Rio civil time, including new and full moons', () => {
  for (const date of ['2024-08-04', '2024-08-19']) {
    const moon = rioMoon(19, date),
      sun = rioSun(19, date)
    assert(Math.abs(Math.hypot(...moon) - 1) < 1e-8)
    const alignment = moon.reduce((s, c, i) => s + c * sun[i], 0)
    if (date === '2024-08-04') assert(alignment > 0.98)
    else {
      assert(alignment < -0.98)
      assert(moon[0] > 0 && moon[1] > 0)
      assert(rioMoon(12, date)[1] < 0)
    }
  }
})
test('rain and night remove direct sunlight and the moon lifts the night sky fill', () => {
  const night = daylight(0, 1, 0, -0.3, 0),
    moon = daylight(0, 1, 0, -0.3, 1)
  const rain = daylight(1, 0, 1, 0.5, 0),
    noon = daylight(1, 0, 0, 0.5, 0)
  assert.deepEqual(rain.direct, [0, 0, 0])
  assert.deepEqual(night.direct, [0, 0, 0])
  assert(moon.sky.every((v, i) => v > night.sky[i]))
  assert(noon.direct.every((v) => v > 0.5))
})
