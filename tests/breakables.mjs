import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BREAKABLE_KINDS,
  BREAKABLE_SPECS,
  applyDamage,
  bendAngle,
  breakableSpec,
  debrisParams,
  fallDirection,
  fallDuration,
  fallStateAt,
  impactSeverity,
  seededUnit,
  sparkParams,
} from '../src/breakableMath.ts'

test('specs: every kind is complete and self-consistent', () => {
  assert.equal(BREAKABLE_KINDS.length, 8)
  for (const kind of BREAKABLE_KINDS) {
    const spec = BREAKABLE_SPECS[kind]
    assert.ok(spec.height > 0 && spec.radius > 0 && spec.mass > 0, kind)
    assert.ok(spec.bendSpeed > 0 && spec.bendSpeed < spec.breakSpeed, kind)
    assert.ok(spec.restAngle > 0 && spec.restAngle <= Math.PI / 2, kind)
    assert.ok(spec.repairSeconds > 0, kind)
    assert.equal(breakableSpec(kind), spec)
  }
  // Electrical poles are the toughest, bins the weakest.
  assert.ok(BREAKABLE_SPECS.electricPole.breakSpeed > BREAKABLE_SPECS.lampPost.breakSpeed)
  assert.ok(BREAKABLE_SPECS.trashBin.breakSpeed < BREAKABLE_SPECS.signPost.breakSpeed)
  assert.equal(BREAKABLE_SPECS.electricPole.electrified, true)
  assert.equal(BREAKABLE_SPECS.bench.electrified, false)
})

test('impactSeverity: scrape, bend and break thresholds per kind', () => {
  // Kerb-speed nudge scrapes a pole; street speed bends; committed hit breaks.
  assert.equal(impactSeverity('electricPole', 1.5).outcome, 'scrape')
  assert.equal(impactSeverity('electricPole', 6).outcome, 'bend')
  assert.equal(impactSeverity('electricPole', 9.5).outcome, 'break')
  assert.equal(impactSeverity('electricPole', 20).outcome, 'break')
  assert.equal(impactSeverity('electricPole', 0.1).outcome, 'none')
  // Light furniture breaks at careless street speed.
  assert.equal(impactSeverity('trashBin', 3).outcome, 'break')
  assert.equal(impactSeverity('bench', 4).outcome, 'break')
  assert.equal(impactSeverity('signPost', 3).outcome, 'bend')
  const hit = impactSeverity('lampPost', 7)
  assert.equal(hit.ratio, 1)
  assert.equal(hit.damage, 1)
})

test('impactSeverity: grazes never break, head-on always counts fully', () => {
  // 30 m/s at a 5-degree graze is a scrape, not a demolition.
  const graze = impactSeverity('signPost', 30, Math.sin((5 * Math.PI) / 180))
  assert.notEqual(graze.outcome, 'break')
  assert.ok(graze.normalSpeed < 3)
  assert.equal(impactSeverity('signPost', 30, 0).outcome, 'none')
  assert.equal(impactSeverity('signPost', 30, 1).outcome, 'break')
  // Sign of speed/factor does not matter; magnitude does.
  assert.equal(impactSeverity('signPost', -5, -1).outcome, 'break')
})

test('impactSeverity: prior damage weakens but never below 45% strength', () => {
  const fresh = impactSeverity('electricPole', 6)
  assert.equal(fresh.outcome, 'bend')
  const weakened = impactSeverity('electricPole', 6, 1, 0.9)
  assert.equal(weakened.outcome, 'break')
  // Even fully damaged, a feather tap still does not break it.
  assert.notEqual(impactSeverity('electricPole', 2, 1, 1).outcome, 'break')
  assert.ok(impactSeverity('electricPole', 4.2, 1, 1).ratio < 1) // 45% of 9.5 = 4.275
})

test('impactSeverity: junk input is safe', () => {
  for (const bad of [NaN, Infinity, -Infinity, undefined]) {
    const hit = impactSeverity('lampPost', bad, bad, bad)
    assert.equal(hit.outcome, 'none')
    assert.ok(Number.isFinite(hit.ratio) && Number.isFinite(hit.damage))
  }
})

test('applyDamage: accumulates, clamps and reports broken', () => {
  let state = { damage: 0, broken: false }
  state = applyDamage(state.damage, impactSeverity('signPost', 3))
  assert.equal(state.broken, false)
  assert.ok(state.damage > 0 && state.damage < 1)
  state = applyDamage(state.damage, impactSeverity('signPost', 3.4, 1, state.damage))
  assert.ok(state.damage <= 1)
  const smashed = applyDamage(0, impactSeverity('signPost', 9))
  assert.deepEqual(smashed, { damage: 1, broken: true })
  assert.equal(applyDamage(NaN, undefined).damage, 0)
})

test('fallDirection: falls along travel, yaw convention dx=sin dz=-cos', () => {
  assert.ok(Math.abs(fallDirection(0, -1)) < 1e-9) // northbound -> yaw 0
  assert.ok(Math.abs(fallDirection(1, 0) - Math.PI / 2) < 1e-9) // east
  assert.ok(Math.abs(Math.abs(fallDirection(0, 1)) - Math.PI) < 1e-9) // south
  assert.ok(Math.abs(fallDirection(-1, 0) + Math.PI / 2) < 1e-9) // west
  assert.equal(fallDirection(0, 0, 1.23), 1.23)
  assert.equal(fallDirection(NaN, NaN, -0.5), -0.5)
})

test('fallDuration: taller topples slower, small props are quick', () => {
  assert.ok(fallDuration('electricPole') > fallDuration('lampPost'))
  assert.ok(fallDuration('lampPost') > fallDuration('signPost'))
  assert.ok(fallDuration('electricPole') > 1)
  assert.ok(fallDuration('trashBin') < 1)
  for (const kind of BREAKABLE_KINDS) {
    const d = fallDuration(kind)
    assert.ok(d >= 0.4 && d <= 2.4, `${kind} ${d}`)
  }
})

test('fallStateAt: slow start, monotonic fall, bounce, settle', () => {
  const duration = fallDuration('lampPost')
  const rest = BREAKABLE_SPECS.lampPost.restAngle
  assert.equal(fallStateAt('lampPost', 0).angle, 0)
  assert.equal(fallStateAt('lampPost', -5).angle, 0)
  let previous = 0
  for (let t = 0; t <= duration; t += duration / 20) {
    const state = fallStateAt('lampPost', t)
    assert.ok(state.angle >= previous, `monotonic at ${t}`)
    assert.ok(state.angle <= rest)
    assert.equal(state.settled, false)
    previous = state.angle
  }
  // Slow start: a quarter through the fall it has barely leaned.
  assert.ok(fallStateAt('lampPost', duration * 0.25).angle < rest * 0.15)
  // Angular velocity peaks late, not at release.
  assert.ok(
    fallStateAt('lampPost', duration * 0.9).angularVelocity >
      fallStateAt('lampPost', duration * 0.2).angularVelocity,
  )
  const settled = fallStateAt('lampPost', duration + 5)
  assert.equal(settled.settled, true)
  assert.equal(settled.angle, rest)
  assert.equal(settled.angularVelocity, 0)
  assert.ok(Number.isFinite(fallStateAt('lampPost', NaN).angle))
})

test('sparkParams: only electrified breaks spark; poles keep arcing', () => {
  assert.equal(sparkParams('bench', 2).count, 0)
  assert.equal(sparkParams('hydrant', 3).count, 0)
  assert.equal(sparkParams('electricPole', 0.8).count, 0) // bend, no break
  const pole = sparkParams('electricPole', 1.2, 42)
  assert.ok(pole.count >= 12 && pole.count <= 90)
  assert.ok(pole.speed > 0 && pole.life > 0 && pole.spread > 0)
  assert.ok(pole.arcSeconds > 0 && pole.arcSeconds <= 6)
  assert.equal(sparkParams('lampPost', 1.2, 42).arcSeconds, 0)
  // Harder hit, more sparks; same seed, same burst (deterministic).
  assert.ok(sparkParams('electricPole', 2.4, 42).count > pole.count)
  assert.deepEqual(sparkParams('electricPole', 1.2, 42), pole)
  assert.notDeepEqual(sparkParams('electricPole', 1.2, 43), pole)
  assert.equal(sparkParams('electricPole', NaN).count, 0)
})

test('debrisParams: launch for small props, none below break', () => {
  assert.deepEqual(debrisParams('trashBin', 0.5), { count: 0, launchSpeed: 0, travel: 0 })
  const bin = debrisParams('trashBin', 1.5, 7)
  assert.ok(bin.count > 0 && bin.launchSpeed > 0 && bin.travel > 0)
  const hydrant = debrisParams('hydrant', 1.5, 7)
  assert.ok(hydrant.launchSpeed < bin.launchSpeed) // heavier travels less
  const pole = debrisParams('electricPole', 1.5, 7)
  assert.equal(pole.launchSpeed, 0) // topples in place
  assert.ok(pole.count > 0)
  assert.deepEqual(debrisParams('trashBin', 1.5, 7), bin)
})

test('bendAngle and seededUnit stay in range', () => {
  assert.equal(bendAngle('electricPole', 0), 0)
  assert.ok(bendAngle('electricPole', 1) <= 0.22)
  assert.ok(bendAngle('bench', 1) <= 0.12)
  assert.equal(bendAngle('electricPole', NaN), 0)
  for (let seed = -50; seed < 50; seed++) {
    const unit = seededUnit(seed, 3)
    assert.ok(unit >= 0 && unit < 1)
    assert.equal(seededUnit(seed, 3), unit)
  }
  assert.notEqual(seededUnit(1, 3), seededUnit(1, 4))
})
