import assert from 'node:assert/strict'
import test from 'node:test'
import { BARK_ARCHETYPES, BARK_CONTEXTS, barkPool, pickBark, reactToPlayer } from '../src/barks.ts'
import {
  MAX_VOICES,
  ambientLevels,
  dayFactor,
  footstepParams,
  hornParams,
  mumbleParams,
  passByParams,
  planVoice,
  stepInterval,
  strideLength,
} from '../src/audio.ts'

test('bark pools: every archetype/context resolves to a non-empty pool', () => {
  for (const archetype of BARK_ARCHETYPES)
    for (const context of BARK_CONTEXTS) {
      const pool = barkPool(archetype, context)
      assert.ok(pool.length >= 3, `${archetype}/${context}`)
      for (const line of pool) assert.ok(line.trim().length > 0)
    }
  // Archetype overrides exist where flavour matters, generic elsewhere.
  assert.notEqual(barkPool('vendor', 'ambient'), barkPool('generic', 'ambient'))
  assert.equal(barkPool('vendor', 'rain'), barkPool('generic', 'rain'))
})

test('pickBark: deterministic, seeded variety, no back-to-back repeat', () => {
  assert.equal(pickBark('promenade', 'ambient', 42, 0), pickBark('promenade', 'ambient', 42, 0))
  const seen = new Set()
  for (let seed = 0; seed < 200; seed++) seen.add(pickBark('generic', 'ambient', seed))
  assert.ok(seen.size >= 6, `only ${seen.size} distinct lines across seeds`)
  for (const archetype of BARK_ARCHETYPES)
    for (let seed = 0; seed < 50; seed++) {
      let previous = ''
      for (let count = 0; count < 12; count++) {
        const line = pickBark(archetype, 'ambient', seed, count)
        assert.notEqual(line, previous, `${archetype} seed ${seed} count ${count}`)
        previous = line
      }
    }
})

test('reactToPlayer: greet warmth and insult offence follow temperament', () => {
  const warm = reactToPlayer('generic', 'greet', 1, 7)
  assert.equal(warm.state, 'greet')
  assert.equal(warm.mood, 'pleased')
  assert.equal(warm.reputationDelta, 1)
  assert.ok(barkPool('generic', 'greeted').includes(warm.bark))

  const grumpy = reactToPlayer('generic', 'greet', -1, 7)
  assert.equal(grumpy.state, 'ignore')
  assert.equal(grumpy.reputationDelta, 0)

  const insulted = reactToPlayer('generic', 'insult', -1, 7)
  assert.equal(insulted.state, 'annoyed')
  assert.ok(insulted.reputationDelta <= -1)
  assert.ok(barkPool('generic', 'insulted').includes(insulted.bark))

  // Deterministic and temperament clamped.
  assert.deepEqual(
    reactToPlayer('vendor', 'greet', 5, 3, 1),
    reactToPlayer('vendor', 'greet', 1, 3, 1),
  )
})

test('ambientLevels: inactive is silent, layers follow env, rain empties beach', () => {
  const base = {
    active: true,
    traffic: 0.8,
    waterfront: 1,
    rain: 0,
    hour: 12,
    crowd: 0.6,
  }
  assert.deepEqual(ambientLevels({ ...base, active: false }), {
    city: 0,
    traffic: 0,
    waves: 0,
    rain: 0,
    crowd: 0,
  })
  const noon = ambientLevels(base)
  assert.ok(noon.waves > 0.1 && noon.traffic > 0.05 && noon.crowd > 0)
  const rainy = ambientLevels({ ...base, rain: 1 })
  assert.ok(rainy.rain > 0.1)
  assert.ok(rainy.waves < noon.waves * 0.5)
  assert.ok(rainy.crowd < noon.crowd)
  const dawn = ambientLevels({ ...base, hour: 5 })
  assert.ok(dawn.city < noon.city)
  // Out-of-range inputs clamp instead of exploding gains.
  const wild = ambientLevels({
    active: true,
    traffic: 9,
    waterfront: -2,
    rain: 4,
    hour: 12,
  })
  assert.ok(wild.traffic <= 0.11 && wild.waves === 0 && wild.rain <= 0.16)
})

test('dayFactor: quiet night, full day, wraps hours', () => {
  assert.equal(dayFactor(12), 1)
  assert.ok(dayFactor(5) < dayFactor(7))
  assert.ok(dayFactor(7) < dayFactor(9))
  assert.ok(dayFactor(23) <= 0.25)
  assert.equal(dayFactor(36), dayFactor(12))
})

test('footstepParams: surfaces differ, effort raises gain and brightness', () => {
  const sand = footstepParams('sand', 1.4)
  const sett = footstepParams('sett', 1.4)
  assert.ok(sett.frequency > sand.frequency * 3)
  assert.ok(sand.duration > sett.duration)
  const walk = footstepParams('concrete', 1.2)
  const jog = footstepParams('concrete', 3.2)
  assert.ok(jog.gain > walk.gain && jog.frequency > walk.frequency)
  assert.ok(strideLength(3) > strideLength(1))
  assert.ok(stepInterval(1.4) > stepInterval(3))
  assert.equal(stepInterval(0), Infinity)
})

test('passBy/horn/mumble params: distance attenuates, ranges sane', () => {
  assert.ok(passByParams(12, 4).gain > passByParams(12, 30).gain)
  assert.ok(passByParams(16, 6).frequency > passByParams(6, 6).frequency)
  assert.ok(passByParams(0, 4).gain === 0)
  const car = hornParams('car', 5)
  const moto = hornParams('moto', 5)
  assert.equal(car.frequencies.length, 2)
  assert.equal(moto.frequencies.length, 1)
  assert.ok(hornParams('car', 3).gain > hornParams('car', 40).gain)
  assert.ok(hornParams('car', 5, 99).duration <= 1.2)
  for (const mood of ['pleased', 'neutral', 'annoyed', 'offended', 'startled']) {
    const m = mumbleParams(123, mood, 2)
    assert.ok(m.syllables >= 2 && m.syllables <= 5)
    assert.ok(m.duration > 0 && m.gain > 0)
    assert.deepEqual(m, mumbleParams(123, mood, 2))
  }
  assert.ok(mumbleParams(1, 'startled').contour > 1)
  assert.ok(mumbleParams(1, 'offended').contour < 1)
  assert.ok(mumbleParams(1, 'neutral', 1).gain > mumbleParams(1, 'neutral', 12).gain)
})

test('planVoice: under cap adds, at cap steals oldest', () => {
  assert.equal(planVoice([]), null)
  assert.equal(planVoice([1, 2, 3]), null)
  const full = Array.from({ length: MAX_VOICES }, (_, i) => 100 - i)
  assert.equal(planVoice(full), MAX_VOICES - 1) // smallest start time is last
  assert.equal(planVoice([5, 9], 2), 0)
})
