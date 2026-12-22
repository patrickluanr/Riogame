import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_GRAPHICS,
  DEFAULT_SETTINGS,
  GRAPHICS_PRESETS,
  GRAPHICS_SCHEMA,
  SETTINGS_VERSION,
  graphicsPreset,
  SAVE_KEY,
  SETTINGS_KEY,
  SettingsStore,
  clearSave,
  clearSettings,
  createSave,
  loadSave,
  loadSettings,
  mergeSettings,
  parseSave,
  parseSettings,
  reducedMotionActive,
  saveSettings,
  serializeSave,
  serializeSettings,
  writeSave,
} from '../src/settings.ts'

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  }
}

const throwingStorage = {
  getItem() {
    throw new Error('denied')
  },
  setItem() {
    throw new Error('quota')
  },
  removeItem() {
    throw new Error('denied')
  },
}

test('parseSettings: defaults for junk, clamping and type guards', () => {
  assert.deepEqual(parseSettings(null), DEFAULT_SETTINGS)
  assert.deepEqual(parseSettings(''), DEFAULT_SETTINGS)
  assert.deepEqual(parseSettings('not json'), DEFAULT_SETTINGS)
  assert.deepEqual(parseSettings('[1,2]'), DEFAULT_SETTINGS)
  assert.deepEqual(parseSettings(42), DEFAULT_SETTINGS)

  const parsed = parseSettings(
    JSON.stringify({
      version: 1,
      settings: {
        pedestrianDensity: 9,
        trafficDensity: -1,
        masterVolume: 0.25,
        ambienceVolume: 'loud',
        sfxVolume: Number.NaN,
        muted: true,
        subtitles: 'yes',
        language: 'pt',
        reducedMotion: 'on',
        cameraShake: 2,
        unknownField: true,
      },
    }),
  )
  assert.equal(parsed.pedestrianDensity, 2)
  assert.equal(parsed.trafficDensity, 0)
  assert.equal(parsed.masterVolume, 0.25)
  assert.equal(parsed.ambienceVolume, DEFAULT_SETTINGS.ambienceVolume)
  assert.equal(parsed.sfxVolume, DEFAULT_SETTINGS.sfxVolume)
  assert.equal(parsed.muted, true)
  assert.equal(parsed.subtitles, DEFAULT_SETTINGS.subtitles)
  assert.equal(parsed.language, 'pt')
  assert.equal(parsed.reducedMotion, 'on')
  assert.equal(parsed.cameraShake, 1)
  assert.equal('unknownField' in parsed, false)
})

test('parseSettings: v0 flat shape migrates, bad enums fall back', () => {
  const migrated = parseSettings({
    pedDensity: 0.5,
    traffic: 1.5,
    volume: 0.4,
    subs: false,
    lang: 'pt',
    reducedMotion: true,
  })
  assert.equal(migrated.pedestrianDensity, 0.5)
  assert.equal(migrated.trafficDensity, 1.5)
  assert.equal(migrated.masterVolume, 0.4)
  assert.equal(migrated.subtitles, false)
  assert.equal(migrated.language, 'pt')
  assert.equal(migrated.reducedMotion, 'on')

  assert.equal(parseSettings({ language: 'fr' }).language, 'pt')
  assert.equal(parseSettings({ reducedMotion: 'maybe' }).reducedMotion, 'system')
  assert.equal(parseSettings({ reducedMotion: false }).reducedMotion, 'off')
})

test('mergeSettings is pure and serialize round-trips', () => {
  const base = parseSettings({ pedestrianDensity: 0.5, language: 'pt' })
  const merged = mergeSettings(base, { pedestrianDensity: 1.25 })
  assert.equal(base.pedestrianDensity, 0.5)
  assert.equal(merged.pedestrianDensity, 1.25)
  assert.equal(merged.language, 'pt')
  assert.notEqual(merged, base)
  assert.deepEqual(mergeSettings(base, null), base)
  assert.deepEqual(parseSettings(serializeSettings(merged)), merged)
  // Serializing junk-tainted input still emits a clean envelope.
  const envelope = JSON.parse(serializeSettings({ ...merged, masterVolume: 99 }))
  assert.equal(envelope.version, SETTINGS_VERSION)
  assert.equal(envelope.settings.masterVolume, 1)
})

test('settings storage: load/save/clear with injected backend', () => {
  const storage = fakeStorage()
  assert.deepEqual(loadSettings(storage), DEFAULT_SETTINGS)
  const custom = parseSettings({ pedestrianDensity: 0, muted: true })
  assert.equal(saveSettings(custom, storage), true)
  assert.ok(storage.map.has(SETTINGS_KEY))
  assert.deepEqual(loadSettings(storage), custom)
  assert.equal(clearSettings(storage), true)
  assert.deepEqual(loadSettings(storage), DEFAULT_SETTINGS)

  // Corrupt stored value degrades to defaults, never throws.
  storage.map.set(SETTINGS_KEY, '{broken')
  assert.deepEqual(loadSettings(storage), DEFAULT_SETTINGS)
})

test('storage failures are swallowed: unavailable, throwing, absent', () => {
  assert.deepEqual(loadSettings(throwingStorage), DEFAULT_SETTINGS)
  assert.equal(saveSettings(DEFAULT_SETTINGS, throwingStorage), false)
  assert.equal(clearSettings(throwingStorage), false)
  assert.equal(loadSave(throwingStorage), undefined)
  assert.equal(clearSave(throwingStorage), false)
  assert.deepEqual(loadSettings(undefined), DEFAULT_SETTINGS)
  assert.equal(saveSettings(DEFAULT_SETTINGS, undefined), false)
  assert.equal(loadSave(undefined), undefined)
})

test('parseSave: envelope, clamping, yaw normalization', () => {
  const save = parseSave(
    JSON.stringify({
      version: 1,
      save: {
        savedAt: 1797600000000,
        position: { x: -1200.5, y: 34, z: 5600 },
        yaw: Math.PI * 3,
        mode: 'drive',
        timeHours: 23,
        weather: 'rain',
      },
    }),
  )
  assert.equal(save.version, 1)
  assert.equal(save.savedAt, 1797600000000)
  assert.deepEqual(save.position, { x: -1200.5, y: 34, z: 5600 })
  assert.ok(Math.abs(save.yaw + Math.PI) < 1e-12 || Math.abs(save.yaw - Math.PI) < 1e-12)
  assert.equal(save.mode, 'drive')
  assert.equal(save.timeHours, 20)
  assert.equal(save.weather, 'rain')

  const early = parseSave({ position: { x: 0, z: 0 }, timeHours: 1 })
  assert.equal(early.timeHours, 5)
  assert.equal(early.mode, 'walk')
  assert.equal(early.weather, 'clear')
  assert.equal(early.savedAt, 0)
  assert.deepEqual(early.position, { x: 0, y: 0, z: 0 })
})

test('parseSave: v0 shape migrates, unusable saves rejected', () => {
  const migrated = parseSave({
    pos: [100, 5, -200],
    heading: 0.5,
    mode: 'flight',
    hour: 17.5,
    weather: 'mist',
    at: 123,
  })
  assert.deepEqual(migrated.position, { x: 100, y: 5, z: -200 })
  assert.equal(migrated.yaw, 0.5)
  assert.equal(migrated.mode, 'flight')
  assert.equal(migrated.timeHours, 17.5)
  assert.equal(migrated.weather, 'mist')
  assert.equal(migrated.savedAt, 123)
  assert.deepEqual(parseSave({ pos: [100, -200] }).position, {
    x: 100,
    y: 0,
    z: -200,
  })

  assert.equal(parseSave(null), undefined)
  assert.equal(parseSave('junk'), undefined)
  assert.equal(parseSave({}), undefined)
  assert.equal(parseSave({ position: { x: 'a', z: 0 } }), undefined)
  assert.equal(parseSave({ position: { x: 40000, z: 0 } }), undefined)
  assert.equal(parseSave({ position: { x: 0, z: -24000 } }), undefined)
  assert.equal(parseSave({ position: { x: Infinity, z: 0 } }), undefined)
  // Bad mode/weather degrade instead of rejecting the whole save.
  const degraded = parseSave({
    position: { x: 1, z: 2 },
    mode: 'teleport',
    weather: 'snow',
  })
  assert.equal(degraded.mode, 'walk')
  assert.equal(degraded.weather, 'clear')
})

test('createSave validates position and round-trips through storage', () => {
  const save = createSave(
    {
      position: { x: 10, y: 2, z: -30 },
      yaw: -Math.PI * 2.5,
      mode: 'drive',
      timeHours: 9.25,
      weather: 'clearing',
    },
    999,
  )
  assert.equal(save.savedAt, 999)
  assert.ok(save.yaw >= -Math.PI && save.yaw < Math.PI)
  assert.deepEqual(parseSave(serializeSave(save)), save)

  assert.throws(() => createSave({ position: { x: NaN, z: 0 } }), RangeError)
  assert.throws(() => createSave({ position: { x: 50000, z: 0 } }), RangeError)

  const storage = fakeStorage()
  assert.equal(loadSave(storage), undefined)
  assert.equal(writeSave(save, storage), true)
  assert.ok(storage.map.has(SAVE_KEY))
  assert.deepEqual(loadSave(storage), save)
  assert.equal(clearSave(storage), true)
  assert.equal(loadSave(storage), undefined)
  assert.equal(writeSave(save, throwingStorage), false)
})

test('SettingsStore: load, update, notify-on-change, reset, in-memory', () => {
  const storage = fakeStorage({
    [SETTINGS_KEY]: serializeSettings(
      parseSettings({ language: 'pt', pedestrianDensity: 0.5 }),
    ),
  })
  const store = new SettingsStore(storage)
  assert.equal(store.settings.language, 'pt')
  assert.equal(store.settings.pedestrianDensity, 0.5)

  const seen = []
  const unsubscribe = store.subscribe((settings) => seen.push(settings))
  store.update({ pedestrianDensity: 0.5 }) // no change: no notify/persist churn
  assert.equal(seen.length, 0)
  store.update({ pedestrianDensity: 1.5, bogus: true })
  assert.equal(seen.length, 1)
  assert.equal(seen[0].pedestrianDensity, 1.5)
  assert.equal(loadSettings(storage).pedestrianDensity, 1.5)
  store.update('junk')
  assert.equal(seen.length, 1)
  unsubscribe()
  store.update({ muted: true })
  assert.equal(seen.length, 1)

  store.reset()
  assert.deepEqual(store.settings, DEFAULT_SETTINGS)
  assert.equal(storage.map.has(SETTINGS_KEY), false)

  // No storage at all: still fully functional in memory.
  const memory = new SettingsStore(undefined)
  memory.update({ trafficDensity: 0 })
  assert.equal(memory.settings.trafficDensity, 0)
  // Throwing storage likewise.
  const denied = new SettingsStore(throwingStorage)
  denied.update({ muted: true })
  assert.equal(denied.settings.muted, true)
})

test('reducedMotionActive resolves system/on/off', () => {
  const at = (reducedMotion) => parseSettings({ reducedMotion })
  assert.equal(reducedMotionActive(at('system'), true), true)
  assert.equal(reducedMotionActive(at('system'), false), false)
  assert.equal(reducedMotionActive(at('on'), false), true)
  assert.equal(reducedMotionActive(at('off'), true), false)
})

test('graphics: fresh install keeps the authored Quality render settings', () => {
  assert.deepEqual(DEFAULT_SETTINGS.graphics, DEFAULT_GRAPHICS)
  assert.deepEqual(DEFAULT_GRAPHICS, { schema: GRAPHICS_SCHEMA,
    msaa: 4, shadowQuality: 'high', reflectionQuality: 'high',
    ssao: true, ssaoIntensity: 0.9 })
  assert.equal(graphicsPreset(DEFAULT_GRAPHICS), 'high')
  assert.deepEqual(parseSettings({ pedDensity: 0.5 }).graphics, DEFAULT_GRAPHICS)
})

test('graphics: legacy v1 quality tiers migrate without old effect preferences', () => {
  const old = parseSettings({ version: 1, settings: {
    muted: true, masterVolume: .3, language: 'en',
    graphics: { preset: 'custom', msaa: 2, shadowQuality: 'low',
      reflectionQuality: 'ultra', bloom: .75, vignette: .8, grain: .2 },
  } })
  assert.equal(old.muted, true)
  assert.equal(old.masterVolume, .3)
  assert.equal(old.language, 'en')
  assert.deepEqual(old.graphics, {
    schema: GRAPHICS_SCHEMA, msaa: 2, shadowQuality: 'medium', reflectionQuality: 'high',
    ssao: false, ssaoIntensity: 0.65,
  })
  assert.deepEqual(parseSettings({ version: 1, settings: { muted: true } }).graphics, DEFAULT_GRAPHICS)
})

test('graphics: v2, v3 and v4 retain MSAA, shadow/reflection values and unrelated settings only', () => {
  for (const schema of [2, 3, 4]) {
    const restored = parseSettings({ version: schema, settings: {
      cameraShake: .4, pedestrianDensity: .5,
      graphics: { schema, msaa: 0, shadowQuality: 'off', reflectionQuality: 'medium',
        postEnabled: true, bloom: 1, vignette: 1, sharpen: 1, contrast: 1.5 },
    } })
    assert.deepEqual(restored.graphics, {
      schema: GRAPHICS_SCHEMA, msaa: 0, shadowQuality: 'off', reflectionQuality: 'medium',
      ssao: false, ssaoIntensity: 0.65,
    })
    assert.equal(restored.cameraShake, .4)
    assert.equal(restored.pedestrianDensity, .5)
    assert.deepEqual(parseSettings(serializeSettings(restored)), restored)
  }
})

test('graphics: quality presets, Custom fallback and unknown effect patches', () => {
  for (const name of ['low', 'medium', 'high']) {
    assert.ok(Object.isFrozen(GRAPHICS_PRESETS[name]))
    assert.equal(graphicsPreset(GRAPHICS_PRESETS[name]), name)
  }
  assert.deepEqual(GRAPHICS_PRESETS.low, { msaa: 0, shadowQuality: 'off', reflectionQuality: 'off',
    ssao: false, ssaoIntensity: 0.65 })
  assert.deepEqual(GRAPHICS_PRESETS.medium, { msaa: 2, shadowQuality: 'medium', reflectionQuality: 'medium',
    ssao: true, ssaoIntensity: 0.65 })
  assert.deepEqual(GRAPHICS_PRESETS.high, { msaa: 4, shadowQuality: 'high', reflectionQuality: 'high',
    ssao: true, ssaoIntensity: 0.9 })
  const custom = mergeSettings(DEFAULT_SETTINGS, { graphics: {
    msaa: 3, shadowQuality: 'bogus', reflectionQuality: 'off', bloom: 1,
  } })
  assert.equal(graphicsPreset(custom.graphics), 'custom')
  assert.deepEqual(custom.graphics, { ...DEFAULT_GRAPHICS, reflectionQuality: 'off' })
})

test('graphics: current-schema persistence, graphics-only reset and save isolation', () => {
  const storage = fakeStorage({ [SAVE_KEY]: '{"version":1,"save":{"position":{"x":1,"z":2}}}' })
  const store = new SettingsStore(storage)
  const saved = store.update({ masterVolume: 0.4, graphics: GRAPHICS_PRESETS.medium })
  const envelope = JSON.parse(storage.getItem(SETTINGS_KEY))
  assert.equal(envelope.version, SETTINGS_VERSION)
  assert.equal(envelope.settings.graphics.schema, GRAPHICS_SCHEMA)
  assert.deepEqual(loadSettings(storage), saved)
  const before = storage.getItem(SAVE_KEY)
  store.update({ graphics: DEFAULT_GRAPHICS })
  assert.deepEqual(store.settings.graphics, DEFAULT_GRAPHICS)
  assert.equal(store.settings.masterVolume, 0.4)
  assert.equal(storage.getItem(SAVE_KEY), before)
  assert.deepEqual(loadSave(storage).position, { x: 1, y: 0, z: 2 })
})

test('graphics: SSAO fields clamp, retain while off, and drive Custom', () => {
  const off = mergeSettings(DEFAULT_SETTINGS, { graphics: { ssao: false } })
  assert.equal(off.graphics.ssao, false)
  assert.equal(off.graphics.ssaoIntensity, 0.9)
  assert.equal(graphicsPreset(off.graphics), 'custom')
  const clamped = mergeSettings(DEFAULT_SETTINGS, { graphics: { ssaoIntensity: 4 } })
  assert.equal(clamped.graphics.ssaoIntensity, 1)
  const junk = mergeSettings(DEFAULT_SETTINGS, { graphics: { ssao: 'yes', ssaoIntensity: 'x' } })
  assert.deepEqual(junk.graphics, DEFAULT_GRAPHICS)
  const restored = parseSettings(serializeSettings(
    mergeSettings(DEFAULT_SETTINGS, { graphics: { ssao: true, ssaoIntensity: 0.65 } })))
  assert.equal(restored.graphics.ssaoIntensity, 0.65)
  // Schema 5 preset intensities migrate to the stronger defaults.
  const schema5 = parseSettings({ version: 5, settings: {
    graphics: { schema: 5, msaa: 4, shadowQuality: 'high',
      reflectionQuality: 'high', ssao: true, ssaoIntensity: 0.7 } } })
  assert.equal(schema5.graphics.ssaoIntensity, 0.9)
  assert.equal(graphicsPreset(schema5.graphics), 'high')
  // A stored pre-SSAO tier keeps its preset name after migration.
  for (const name of ['low', 'medium', 'high']) {
    const { ssao, ssaoIntensity, ...render } = GRAPHICS_PRESETS[name]
    const migrated = parseSettings({ version: 4, settings: {
      graphics: { schema: 4, ...render } } })
    assert.equal(graphicsPreset(migrated.graphics), name)
    assert.equal(migrated.graphics.ssao, ssao)
    assert.equal(migrated.graphics.ssaoIntensity, ssaoIntensity)
  }
})

test('graphics: a later settings version is neither parsed nor overwritten', () => {
  const future = JSON.stringify({ version: SETTINGS_VERSION + 1, settings: {
    graphics: { schema: 999, msaa: 0 }, muted: true,
  } })
  const storage = fakeStorage({ [SETTINGS_KEY]: future })
  const store = new SettingsStore(storage)
  assert.equal(store.persistenceBlocked, true)
  assert.deepEqual(store.settings, DEFAULT_SETTINGS)
  store.update({ graphics: { msaa: 0 } })
  store.reset()
  assert.equal(storage.getItem(SETTINGS_KEY), future)
})
