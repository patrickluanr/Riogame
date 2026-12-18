import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AttractorRegistry,
  activityWeight,
  attractorId,
  buildAttractors,
  densityField,
  expectedOccupancy,
  mergeAttractors,
  spawnMultiplier,
} from '../src/attractors.ts'

const sources = {
  shops: [
    [0, 0, 'Padaria Sol', 'bakery'],
    [30, 0, 'Bar do Porto', 'bar'],
    [60, 0, 'Banca Central', 'kiosk'],
    [90, 0, 'Loja', 'clothes'],
    [Number.NaN, 0, 'Broken', 'cafe'],
  ],
  facilities: [
    [10, 20, 'bench', ''],
    [100, 100, 'metro', 'MetrôRio / Central'],
    [200, 0, 'gym', ''],
    [300, 0, 'hydrant', ''],
    [400, 0, 'imperial', ''],
  ],
  courts: [[500, 0, 0.5, 40, 20, 5, 'sand']],
  controls: [
    [5, 5, 3, 1],
    [15, 5, 3, -1],
    [25, 5, 1, 1], // crossing, not an attractor
    [35, 5, 2, 1], // signal
  ],
  fixtures: [[45, 5, 3]],
  points: [
    { kind: 'kiosk', x: -100, z: 0, yaw: 1.2, label: 'Quiosque 9' },
    { kind: 'beachPost', x: -200, z: 0, label: 'Posto 9' },
  ],
}

test('buildAttractors maps every source shape and drops non-attractors', () => {
  const built = buildAttractors(sources)
  const kinds = built.map((a) => a.kind).sort()
  assert.deepEqual(kinds, [
    'beachPost',
    'bench',
    'busStop',
    'busStop',
    'busStop',
    'court',
    'gym',
    'kiosk', // shop kind kiosk
    'kiosk', // explicit point
    'metro',
    'shopfront',
    'shopfront',
    'shopfront',
  ])
  const metro = built.find((a) => a.kind === 'metro')
  assert.equal(metro.label, 'MetrôRio / Central')
  assert.equal(metro.capacity, 24)
  const court = built.find((a) => a.kind === 'court')
  assert.equal(court.detail, 'sport5')
  assert.equal(court.yaw, 0.5)
  assert.ok(court.capacity >= 6 && court.capacity <= 30)
  const kiosk = built.find((a) => a.label === 'Quiosque 9')
  assert.equal(kiosk.yaw, 1.2)
  // Deterministic ids and order regardless of input order.
  const reversed = buildAttractors({
    ...sources,
    shops: [...sources.shops].reverse(),
    points: [...sources.points].reverse(),
  })
  assert.deepEqual(
    reversed.map((a) => a.id),
    built.map((a) => a.id),
  )
  assert.equal(attractorId('bench', 10.04, 20), attractorId('bench', 10.03, 20))
})

test('mergeAttractors dedupes overlapping tiles, keeping strongest record', () => {
  const a = buildAttractors({ points: [{ kind: 'bench', x: 0, z: 0, capacity: 2 }] })
  const b = buildAttractors({
    points: [{ kind: 'bench', x: 0, z: 0, capacity: 5, label: 'Praça' }],
  })
  const merged = mergeAttractors([...a, ...b])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].capacity, 5)
  assert.equal(merged[0].label, 'Praça')
  const registry = new AttractorRegistry(a).merge(new AttractorRegistry(b))
  assert.equal(registry.size, 1)
  assert.equal(registry.attractors[0].capacity, 5)
})

test('query and nearest are distance-ordered, kind-filtered, limited', () => {
  const registry = AttractorRegistry.build(sources)
  const near = registry.query(0, 0, 70)
  assert.ok(near.length > 3)
  const distances = near.map((a) => Math.hypot(a.x, a.z))
  assert.deepEqual(distances, [...distances].sort((p, q) => p - q))
  const stops = registry.query(0, 0, 100, { kinds: ['busStop'] })
  assert.equal(stops.length, 3)
  assert.ok(stops.every((a) => a.kind === 'busStop'))
  assert.equal(registry.query(0, 0, 100, { limit: 2 }).length, 2)
  assert.equal(registry.nearest(98, 102, { kinds: ['metro'] }).kind, 'metro')
  assert.equal(registry.nearest(0, 0, { kinds: ['beachPost'], maxDistance: 50 }), undefined)
  assert.deepEqual(registry.query(Number.NaN, 0, 100), [])
  assert.deepEqual(registry.query(0, 0, -1), [])
})

test('activityWeight: hour curves, shop detail, weather, weekend', () => {
  // Bakery peaks in the morning, bar in the evening.
  assert.ok(activityWeight('shopfront', { hour: 8 }, 'bakery') > 0.9)
  assert.ok(activityWeight('shopfront', { hour: 8 }, 'bar') < 0.3)
  assert.ok(activityWeight('shopfront', { hour: 19 }, 'bar') > 0.9)
  assert.ok(activityWeight('shopfront', { hour: 19 }, 'bakery') < 0.7)
  // Commute peaks for transit.
  assert.ok(activityWeight('metro', { hour: 7.5 }) > activityWeight('metro', { hour: 13 }))
  assert.ok(activityWeight('busStop', { hour: 17 }) > activityWeight('busStop', { hour: 5 }))
  // Beach midday, dead at dawn and in rain; weekend boosts it.
  assert.ok(activityWeight('beachPost', { hour: 12 }) > 0.9)
  assert.ok(activityWeight('beachPost', { hour: 5 }) < 0.3)
  assert.ok(activityWeight('beachPost', { hour: 12, weather: 'rain' }) < 0.15)
  assert.ok(
    activityWeight('beachPost', { hour: 12, weekend: true }) >
      activityWeight('beachPost', { hour: 12 }),
  )
  // Rain concentrates transit slightly, empties courts.
  assert.ok(
    activityWeight('busStop', { hour: 17, weather: 'rain' }) >
      activityWeight('busStop', { hour: 17 }),
  )
  assert.ok(activityWeight('court', { hour: 18, weather: 'rain' }) < 0.2)
  // Weekend commute dip.
  assert.ok(
    activityWeight('metro', { hour: 8, weekend: true }) < activityWeight('metro', { hour: 8 }),
  )
  // Wrap and garbage hours stay finite and bounded.
  for (const hour of [-3, 24, 25.5, Number.NaN, Infinity])
    assert.ok(Number.isFinite(activityWeight('kiosk', { hour })))
  assert.equal(activityWeight('kiosk', { hour: 24 }), activityWeight('kiosk', { hour: 0 }))
  assert.ok(activityWeight('beachPost', { hour: 12, weekend: true }) <= 1.6)
})

test('densityAt: cluster beats lone bench, rain empties the beach', () => {
  const registry = AttractorRegistry.build(sources)
  const cluster = registry.densityAt(15, 5, { hour: 12 })
  const empty = registry.densityAt(5000, 5000, { hour: 12 })
  assert.equal(empty.density, 0)
  assert.ok(cluster.density > 0.3 && cluster.density < 1)
  assert.ok(cluster.byKind.shopfront > 0)
  assert.ok(cluster.byKind.busStop > 0)
  const beach = registry.densityAt(-200, 0, { hour: 12 })
  const beachRain = registry.densityAt(-200, 0, { hour: 12, weather: 'rain' })
  assert.ok(beach.density > beachRain.density * 3)
  // Standalone helper agrees with the registry method.
  const viaHelper = densityField(registry.attractors, 15, 5, { hour: 12 })
  assert.ok(Math.abs(viaHelper.raw - cluster.raw) < 1e-9)
  // Spawn multiplier floor/cap.
  assert.equal(spawnMultiplier(empty), 0.25)
  assert.ok(spawnMultiplier(cluster) > 0.25 && spawnMultiplier(cluster) <= 2.2)
})

test('expectedOccupancy and weightedPick are bounded and seeded', () => {
  const registry = AttractorRegistry.build(sources)
  const metro = registry.nearest(100, 100, { kinds: ['metro'] })
  const rush = expectedOccupancy(metro, { hour: 7.5 })
  const night = expectedOccupancy(metro, { hour: 3 })
  assert.ok(rush > night && rush <= metro.capacity)
  // Same seeded roll, same pick; roll extremes pick different ends.
  const pick = (roll) => registry.weightedPick(0, 0, 120, { hour: 12 }, () => roll)
  assert.equal(pick(0.42).id, pick(0.42).id)
  assert.ok(pick(0))
  assert.ok(pick(0.999999))
  assert.equal(registry.weightedPick(9000, 9000, 50, { hour: 12 }, () => 0.5), undefined)
  const onlyStops = registry.weightedPick(0, 0, 120, { hour: 12 }, () => 0.5, {
    kinds: ['busStop'],
  })
  assert.equal(onlyStops.kind, 'busStop')
})
