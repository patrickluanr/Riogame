// Settings + save persistence spine. Pure parse/merge/serialize functions
// with an injectable storage backend, so Node tests pin the behaviour
// without a browser and private-mode/quota failures degrade to in-memory
// defaults instead of throwing. No UI wiring lives here: ui.ts/world.ts
// construct a SettingsStore, subscribe, and apply values live.
//
// Stored shapes are versioned envelopes ({ version, settings } /
// { version, save }) under rio.settings.v1 / rio.save.v1. Parsers also
// accept the pre-versioning flat shapes (v0 field names) so a future
// migration is a parse change, not a data loss. Envelopes from a NEWER
// version than this build understands are refused (defaults / no save),
// never parsed-and-downgraded; SettingsStore also stops persisting over
// a newer stored envelope so the newer build's data survives.

export const SETTINGS_KEY = 'rio.settings.v1'
export const SAVE_KEY = 'rio.save.v1'
export const SETTINGS_VERSION = 1
export const SAVE_VERSION = 1

export type Language = 'pt' | 'en'
export type GraphicsPreset = 'low' | 'medium' | 'high' | 'ultra' | 'custom'
export type NamedGraphicsPreset = Exclude<GraphicsPreset, 'custom'>
export type QualityLevel = 'low' | 'medium' | 'high' | 'ultra'
export type MsaaSamples = 0 | 2 | 4

/** Industry-standard graphics/post-FX block. All effect strengths are
 *  normalized 0..1; exposure/saturation/contrast are multipliers around 1. */
export interface GraphicsSettings {
  preset: GraphicsPreset
  /** Master post-processing switch; individual strengths are retained. */
  postFx: boolean
  bloom: number
  vignette: number
  grain: number
  chromaticAberration: number
  sharpen: number
  /** Exposure multiplier, 0.5..1.5. */
  exposure: number
  /** Saturation multiplier, 0..2. */
  saturation: number
  /** Contrast multiplier, 0.5..1.5. */
  contrast: number
  msaa: MsaaSamples
  shadowQuality: QualityLevel
  reflectionQuality: QualityLevel
}

const freezeGraphics = (g: GraphicsSettings): Readonly<GraphicsSettings> => Object.freeze(g)

/** Pure preset table (custom is derived, never a stored recipe). */
export const GRAPHICS_PRESETS: Readonly<Record<NamedGraphicsPreset, Readonly<GraphicsSettings>>> =
  Object.freeze({
    low: freezeGraphics({
      preset: 'low', postFx: false, bloom: 0.15, vignette: 0.15, grain: 0,
      chromaticAberration: 0, sharpen: 0.2, exposure: 1, saturation: 1,
      contrast: 1, msaa: 0, shadowQuality: 'low', reflectionQuality: 'low',
    }),
    medium: freezeGraphics({
      preset: 'medium', postFx: true, bloom: 0.25, vignette: 0.2, grain: 0.05,
      chromaticAberration: 0.08, sharpen: 0.3, exposure: 1, saturation: 1.02,
      contrast: 1.01, msaa: 2, shadowQuality: 'medium', reflectionQuality: 'medium',
    }),
    high: freezeGraphics({
      preset: 'high', postFx: true, bloom: 0.35, vignette: 0.25, grain: 0.08,
      chromaticAberration: 0.15, sharpen: 0.35, exposure: 1, saturation: 1.05,
      contrast: 1.03, msaa: 4, shadowQuality: 'high', reflectionQuality: 'high',
    }),
    ultra: freezeGraphics({
      preset: 'ultra', postFx: true, bloom: 0.45, vignette: 0.3, grain: 0.1,
      chromaticAberration: 0.2, sharpen: 0.45, exposure: 1, saturation: 1.08,
      contrast: 1.05, msaa: 4, shadowQuality: 'ultra', reflectionQuality: 'ultra',
    }),
  })

export const DEFAULT_GRAPHICS: Readonly<GraphicsSettings> = GRAPHICS_PRESETS.high

/** 'system' follows prefers-reduced-motion; on/off override it. */
export type ReducedMotion = 'system' | 'on' | 'off'

export interface Settings {
  /** Pedestrian density multiplier, 0 (none) to 2. Default 1 = current. */
  pedestrianDensity: number
  /** Traffic density multiplier, 0 (none) to 2. Default 1 = current. */
  trafficDensity: number
  /** Master volume 0..1, applied over the bus volumes below. */
  masterVolume: number
  /** Ambience bus volume 0..1 (city bed, waves, rain). */
  ambienceVolume: number
  /** Effects bus volume 0..1 (footsteps, horns, barks, flight). */
  sfxVolume: number
  muted: boolean
  /** Text barks / subtitle labels above pedestrians. */
  subtitles: boolean
  language: Language
  reducedMotion: ReducedMotion
  /** Camera shake strength 0..1; 0 disables shake entirely. */
  cameraShake: number
  graphics: GraphicsSettings
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  pedestrianDensity: 1,
  trafficDensity: 1,
  masterVolume: 1,
  ambienceVolume: 0.8,
  sfxVolume: 1,
  muted: false,
  subtitles: true,
  language: 'pt',
  reducedMotion: 'system',
  cameraShake: 1,
  graphics: { ...DEFAULT_GRAPHICS },
})

export type SaveMode = 'walk' | 'drive' | 'flight'
/** Mirrors the Weather union in environment.ts (kept local: no imports). */
export type SaveWeather = 'clear' | 'mist' | 'rain' | 'clearing'

export interface SaveGame {
  version: typeof SAVE_VERSION
  /** Epoch milliseconds when the save was written; 0 if unknown. */
  savedAt: number
  position: { x: number; y: number; z: number }
  /** Heading, radians clockwise from north, normalized to [-PI, PI). */
  yaw: number
  mode: SaveMode
  /** Solar time in hours, clamped to the game's 5..20 range. */
  timeHours: number
  weather: SaveWeather
}

/** Minimal storage contract; window.localStorage satisfies it. */
export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

// ---------------------------------------------------------------- helpers

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Accept a stored JSON string, an already-parsed value, or junk. */
function coerce(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'string') {
    if (!value.trim()) return undefined
    try {
      const parsed: unknown = JSON.parse(value)
      return isRecord(parsed) ? parsed : undefined
    } catch {
      return undefined
    }
  }
  return isRecord(value) ? value : undefined
}

function clamped(value: unknown, min: number, max: number): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : undefined
}

function bool(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

/** First defined value among alias keys (current name first, then v0). */
function pick(record: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) if (record[key] !== undefined) return record[key]
  return undefined
}

/** First finite-number alias: a wrong-typed current name must not shadow
 *  a valid v0 alias. */
function pickNumber(record: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  return undefined
}

/**
 * Envelope version gate. Returns the inner record for a flat/v0 shape or
 * a supported envelope, undefined for a newer-version envelope (refuse,
 * do not downgrade) or a malformed version field on an envelope.
 */
function unwrap(
  record: Record<string, unknown>,
  innerKey: string,
  supported: number,
): Record<string, unknown> | undefined {
  const inner = record[innerKey]
  const version = record.version
  // A version field gates the WHOLE record, envelope or flat: a newer
  // build's flat fields ({version: 99, pedestrianDensity: 0}) or a
  // malformed inner value must not bypass the gate and get parsed (and
  // later overwritten) by this build.
  if (version !== undefined) {
    if (
      typeof version !== 'number' ||
      !Number.isFinite(version) ||
      version < 0 ||
      version > supported
    )
      return undefined
    return isRecord(inner) ? inner : record
  }
  return isRecord(inner) ? inner : record
}

// --------------------------------------------------------------- graphics

const GRAPHICS_KEYS = [
  'postFx', 'bloom', 'vignette', 'grain', 'chromaticAberration', 'sharpen',
  'exposure', 'saturation', 'contrast', 'msaa', 'shadowQuality', 'reflectionQuality',
] as const

function presetName(value: unknown): GraphicsPreset | undefined {
  return value === 'low' || value === 'medium' || value === 'high' ||
    value === 'ultra' || value === 'custom' ? value : undefined
}
function qualityLevel(value: unknown): QualityLevel | undefined {
  if (value === 'low' || value === 'medium' || value === 'high' || value === 'ultra') return value
  if (typeof value === 'number' && Number.isFinite(value))
    return (['low', 'medium', 'high', 'ultra'] as const)[Math.min(3, Math.max(0, Math.round(value)))]
  return undefined
}
function msaaSamples(value: unknown): MsaaSamples | undefined {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n)) return undefined
  return n <= 1 ? 0 : n <= 3 ? 2 : 4
}
function graphicsEqual(a: GraphicsSettings, b: Readonly<GraphicsSettings>): boolean {
  return GRAPHICS_KEYS.every((k) => a[k] === b[k])
}
function detectPreset(g: GraphicsSettings): GraphicsPreset {
  for (const name of ['low', 'medium', 'high', 'ultra'] as const)
    if (graphicsEqual(g, GRAPHICS_PRESETS[name])) return name
  return 'custom'
}

/** Apply a named preset purely. Accepts a full Settings (returns Settings,
 *  other fields untouched) or a GraphicsSettings block (returns that block).
 *  'custom' is a no-op label: current values are kept and re-detected. */
export function applyPreset(base: Readonly<Settings>, preset: GraphicsPreset): Settings
export function applyPreset(base: Readonly<GraphicsSettings>, preset: GraphicsPreset): GraphicsSettings
export function applyPreset(
  base: Readonly<Settings> | Readonly<GraphicsSettings>,
  preset: GraphicsPreset,
): Settings | GraphicsSettings {
  const isSettings = 'graphics' in base || 'pedestrianDensity' in base
  const current: GraphicsSettings = isSettings
    ? { ...DEFAULT_GRAPHICS, ...(base as Readonly<Settings>).graphics }
    : { ...DEFAULT_GRAPHICS, ...(base as Readonly<GraphicsSettings>) }
  const next: GraphicsSettings = preset === 'custom'
    ? { ...current, preset: detectPreset(current) }
    : { ...GRAPHICS_PRESETS[preset] }
  return isSettings ? { ...(base as Readonly<Settings>), graphics: next } : next
}

function mergeGraphics(
  base: Readonly<GraphicsSettings> | undefined,
  patch: unknown,
): GraphicsSettings {
  let next: GraphicsSettings = { ...DEFAULT_GRAPHICS, ...base }
  // Sanitize base itself (callers may hand in a pre-graphics/partial object).
  next = {
    ...next,
    bloom: clamped(next.bloom, 0, 1) ?? DEFAULT_GRAPHICS.bloom,
    vignette: clamped(next.vignette, 0, 1) ?? DEFAULT_GRAPHICS.vignette,
    grain: clamped(next.grain, 0, 1) ?? DEFAULT_GRAPHICS.grain,
    chromaticAberration: clamped(next.chromaticAberration, 0, 1) ?? DEFAULT_GRAPHICS.chromaticAberration,
    sharpen: clamped(next.sharpen, 0, 1) ?? DEFAULT_GRAPHICS.sharpen,
    exposure: clamped(next.exposure, 0.5, 1.5) ?? 1,
    saturation: clamped(next.saturation, 0, 2) ?? DEFAULT_GRAPHICS.saturation,
    contrast: clamped(next.contrast, 0.5, 1.5) ?? DEFAULT_GRAPHICS.contrast,
    msaa: msaaSamples(next.msaa) ?? DEFAULT_GRAPHICS.msaa,
    shadowQuality: qualityLevel(next.shadowQuality) ?? DEFAULT_GRAPHICS.shadowQuality,
    reflectionQuality: qualityLevel(next.reflectionQuality) ?? DEFAULT_GRAPHICS.reflectionQuality,
    postFx: bool(next.postFx) ?? DEFAULT_GRAPHICS.postFx,
  }
  next.preset = detectPreset(next)
  const record = coerce(patch)
  if (!record) return next
  const requested = presetName(record.preset)
  if (requested && requested !== 'custom') next = { ...GRAPHICS_PRESETS[requested] }
  let touched = false
  const setNum = (key: 'bloom'|'vignette'|'grain'|'chromaticAberration'|'sharpen'|'exposure'|'saturation'|'contrast', min: number, max: number) => {
    const v = clamped(record[key], min, max)
    if (v !== undefined) { next[key] = v; touched = true }
  }
  const postFx = bool(pick(record, 'postFx', 'postFX', 'postProcessing'))
  if (postFx !== undefined) { next.postFx = postFx; touched = true }
  setNum('bloom', 0, 1); setNum('vignette', 0, 1); setNum('grain', 0, 1)
  setNum('chromaticAberration', 0, 1); setNum('sharpen', 0, 1)
  setNum('exposure', 0.5, 1.5); setNum('saturation', 0, 2); setNum('contrast', 0.5, 1.5)
  const msaa = msaaSamples(record.msaa)
  if (msaa !== undefined) { next.msaa = msaa; touched = true }
  const shadow = qualityLevel(record.shadowQuality)
  if (shadow !== undefined) { next.shadowQuality = shadow; touched = true }
  const reflection = qualityLevel(record.reflectionQuality)
  if (reflection !== undefined) { next.reflectionQuality = reflection; touched = true }
  // Any individual override re-derives the label: exact preset match keeps
  // that name, anything else is custom. A bare preset request stays named.
  if (touched || requested === 'custom' || !requested) next.preset = detectPreset(next)
  return next
}

// --------------------------------------------------------------- settings

/**
 * Sanitize an arbitrary patch over a base: known fields only, numbers
 * clamped to their ranges, wrong-typed values ignored (base survives).
 * Pure; always returns a fresh object.
 */
export function mergeSettings(
  base: Readonly<Settings>,
  patch: unknown,
): Settings {
  const next: Settings = { ...base, graphics: mergeGraphics(base.graphics, undefined) }
  const record = coerce(patch)
  if (!record) return next
  // Unwrap a versioned envelope; a newer-version envelope is refused
  // wholesale (base survives) instead of being parsed and downgraded.
  const fields = unwrap(record, 'settings', SETTINGS_VERSION)
  if (!fields) return next

  const density = clamped(pickNumber(fields, 'pedestrianDensity', 'pedDensity'), 0, 2)
  if (density !== undefined) next.pedestrianDensity = density
  const traffic = clamped(pickNumber(fields, 'trafficDensity', 'traffic'), 0, 2)
  if (traffic !== undefined) next.trafficDensity = traffic
  const master = clamped(pickNumber(fields, 'masterVolume', 'volume'), 0, 1)
  if (master !== undefined) next.masterVolume = master
  const ambience = clamped(fields.ambienceVolume, 0, 1)
  if (ambience !== undefined) next.ambienceVolume = ambience
  const sfx = clamped(fields.sfxVolume, 0, 1)
  if (sfx !== undefined) next.sfxVolume = sfx
  const muted = bool(fields.muted)
  if (muted !== undefined) next.muted = muted
  const subtitles = bool(pick(fields, 'subtitles', 'subs'))
  if (subtitles !== undefined) next.subtitles = subtitles
  const language = pick(fields, 'language', 'lang')
  if (language === 'pt' || language === 'en') next.language = language
  const motion = fields.reducedMotion
  if (motion === 'system' || motion === 'on' || motion === 'off')
    next.reducedMotion = motion
  else if (typeof motion === 'boolean')
    next.reducedMotion = motion ? 'on' : 'off'
  const shake = clamped(fields.cameraShake, 0, 1)
  if (shake !== undefined) next.cameraShake = shake
  // Nested graphics block; flat graphics keys at top level also accepted
  // (UI patches / hand-edited storage). Pre-graphics v1 saves simply keep
  // the high/postFx-on defaults filled in above.
  const flat: Record<string, unknown> = {}
  for (const key of ['preset', ...GRAPHICS_KEYS] as const)
    if (fields[key] !== undefined) flat[key] = fields[key]
  if (isRecord(fields.graphics) || Object.keys(flat).length)
    next.graphics = mergeGraphics(next.graphics, { ...flat, ...(isRecord(fields.graphics) ? fields.graphics : {}) })
  return next
}

/**
 * Parse stored settings (JSON string, envelope, flat v0 object, or junk)
 * into a complete, valid Settings. Never throws; junk yields defaults.
 */
export function parseSettings(raw: unknown): Settings {
  return mergeSettings(DEFAULT_SETTINGS, raw)
}

export function serializeSettings(settings: Readonly<Settings>): string {
  return JSON.stringify({
    version: SETTINGS_VERSION,
    settings: mergeSettings(DEFAULT_SETTINGS, settings),
  })
}

// ------------------------------------------------------------------- save

function normalizeYaw(yaw: number): number {
  const turn = Math.PI * 2
  return ((((yaw + Math.PI) % turn) + turn) % turn) - Math.PI
}

export interface SaveInput {
  position: { x: number; y?: number; z: number }
  yaw?: number
  mode?: SaveMode
  timeHours?: number
  weather?: SaveWeather
}

/** Build a valid save from live state; throws only on a non-finite or
 *  out-of-map position, which is a caller bug, not user data. */
export function createSave(input: SaveInput, now: number = Date.now()): SaveGame {
  const { x, z } = input.position
  const y = input.position.y ?? 0
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z))
    throw new RangeError('Save position must be finite')
  if (Math.abs(x) >= 40000 || Math.abs(z) >= 24000)
    throw new RangeError('Save position is outside the map')
  const save = parseSave({
    version: SAVE_VERSION,
    savedAt: now,
    position: { x, y, z },
    yaw: input.yaw ?? 0,
    mode: input.mode ?? 'walk',
    timeHours: input.timeHours ?? 12,
    weather: input.weather ?? 'clear',
  })
  // parseSave only rejects the position problems checked above.
  if (!save) throw new RangeError('Save position is outside the map')
  return save
}

/**
 * Parse a stored save (envelope, flat object, v0 shape, or junk).
 * Returns undefined when there is no usable save — notably a missing,
 * non-finite, or out-of-map position — so callers fall back to spawn.
 * Every other field is clamped/defaulted rather than rejecting the save.
 */
export function parseSave(raw: unknown): SaveGame | undefined {
  const record = coerce(raw)
  if (!record) return undefined
  const fields = unwrap(record, 'save', SAVE_VERSION)
  if (!fields) return undefined

  // Position: current {x,y,z} object, or v0 [x, y, z] / [x, z] array.
  let x: unknown, y: unknown, z: unknown
  const position = fields.position ?? fields.pos
  if (isRecord(position)) ({ x, y, z } = position)
  else if (Array.isArray(position))
    [x, y, z] = position.length >= 3 ? position : [position[0], 0, position[1]]
  if (
    typeof x !== 'number' ||
    typeof z !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(z) ||
    Math.abs(x) >= 40000 ||
    Math.abs(z) >= 24000
  )
    return undefined

  const mode = fields.mode
  const weather = fields.weather
  const yaw = pickNumber(fields, 'yaw', 'heading')
  const savedAt = pickNumber(fields, 'savedAt', 'at')
  return {
    version: SAVE_VERSION,
    savedAt:
      typeof savedAt === 'number' && savedAt > 0 && savedAt < 4102444800000
        ? savedAt
        : 0,
    position: {
      x,
      // Altitude clamp: sea level to above the flight ceiling, so a
      // hand-edited y=1e9 cannot respawn the player in orbit.
      y: clamped(y, -5, 3000) ?? 0,
      z,
    },
    yaw:
      typeof yaw === 'number' && Number.isFinite(yaw) ? normalizeYaw(yaw) : 0,
    mode: mode === 'drive' || mode === 'flight' ? mode : 'walk',
    timeHours: clamped(pickNumber(fields, 'timeHours', 'hour', 'time'), 5, 20) ?? 12,
    weather:
      weather === 'mist' || weather === 'rain' || weather === 'clearing'
        ? weather
        : 'clear',
  }
}

export function serializeSave(save: Readonly<SaveGame>): string {
  // Sanitize on the way out too: never persist a shape parseSave rejects.
  const clean = parseSave(save)
  return JSON.stringify({ version: SAVE_VERSION, save: clean ?? null })
}

// ---------------------------------------------------------------- storage

let probedStorage: StorageLike | undefined
let storageProbed = false

/** localStorage if reachable; merely touching it can throw (privacy
 *  settings, sandboxed frames), hence the probe. Probed once per session:
 *  hasSave()/saveGame() must not write+remove on every call. */
export function defaultStorage(): StorageLike | undefined {
  if (storageProbed) return probedStorage
  storageProbed = true
  try {
    const storage = globalThis.localStorage
    if (!storage) return undefined
    const probe = 'rio.storage.probe'
    storage.setItem(probe, '1')
    storage.removeItem(probe)
    probedStorage = storage
    return storage
  } catch {
    return undefined
  }
}

/**
 * Storage argument convention for every function below: omit (or pass
 * null) for the probed localStorage default; pass undefined explicitly
 * for in-memory/no storage. (A plain `= defaultStorage()` default cannot
 * distinguish explicit undefined from omitted.)
 */
export type StorageArg = StorageLike | undefined | null
const resolveStorage = (storage: StorageArg): StorageLike | undefined =>
  storage === null ? defaultStorage() : storage

function read(storage: StorageLike | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null
  } catch {
    return null
  }
}

function write(
  storage: StorageLike | undefined,
  key: string,
  value: string,
): boolean {
  try {
    if (!storage) return false
    storage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

function remove(storage: StorageLike | undefined, key: string): boolean {
  try {
    if (!storage) return false
    storage.removeItem(key)
    return true
  } catch {
    return false
  }
}

/** True when the stored value is a newer/malformed-version envelope this
 *  build must preserve untouched (see unwrap). */
function persistenceBlocked(
  storage: StorageLike | undefined,
  key: string,
  innerKey: string,
  supported: number,
): boolean {
  const raw = coerce(read(storage, key))
  return !!raw && unwrap(raw, innerKey, supported) === undefined
}

/** Settings counterpart of SettingsStore.persistenceBlocked, for direct
 *  saveSettings/clearSettings callers. */
export function settingsPersistenceBlocked(storage: StorageArg = null): boolean {
  return persistenceBlocked(resolveStorage(storage), SETTINGS_KEY, 'settings', SETTINGS_VERSION)
}

/** True when storage holds a newer-version save: writeSave/clearSave
 *  refuse to overwrite or delete it, and loadSave returns undefined. */
export function savePersistenceBlocked(storage: StorageArg = null): boolean {
  return persistenceBlocked(resolveStorage(storage), SAVE_KEY, 'save', SAVE_VERSION)
}

export function loadSettings(storage: StorageArg = null): Settings {
  return parseSettings(read(resolveStorage(storage), SETTINGS_KEY))
}

/** Persist settings; false when storage is unavailable or full. The
 *  in-memory values remain valid either way. */
export function saveSettings(
  settings: Readonly<Settings>,
  storage: StorageArg = null,
): boolean {
  const resolved = resolveStorage(storage)
  if (persistenceBlocked(resolved, SETTINGS_KEY, 'settings', SETTINGS_VERSION)) return false
  return write(resolved, SETTINGS_KEY, serializeSettings(settings))
}

export function clearSettings(storage: StorageArg = null): boolean {
  const resolved = resolveStorage(storage)
  if (persistenceBlocked(resolved, SETTINGS_KEY, 'settings', SETTINGS_VERSION)) return false
  return remove(resolved, SETTINGS_KEY)
}

export function loadSave(storage: StorageArg = null): SaveGame | undefined {
  return parseSave(read(resolveStorage(storage), SAVE_KEY))
}

export function writeSave(
  save: Readonly<SaveGame>,
  storage: StorageArg = null,
): boolean {
  const clean = parseSave(save)
  if (!clean) return false
  const resolved = resolveStorage(storage)
  if (persistenceBlocked(resolved, SAVE_KEY, 'save', SAVE_VERSION)) return false
  return write(resolved, SAVE_KEY, serializeSave(clean))
}

export function clearSave(storage: StorageArg = null): boolean {
  const resolved = resolveStorage(storage)
  if (persistenceBlocked(resolved, SAVE_KEY, 'save', SAVE_VERSION)) return false
  return remove(resolved, SAVE_KEY)
}

// ------------------------------------------------------------------ store

type Listener = (settings: Settings) => void

/**
 * Live settings holder for UI wiring: loads once, applies sanitized
 * patches, persists best-effort, and notifies subscribers only when a
 * value actually changed. Works fully in-memory when storage is absent.
 */
export class SettingsStore {
  private listeners = new Set<Listener>()
  private current: Settings
  private storage: StorageLike | undefined
  /** True when storage holds a newer-version envelope: this build runs
   *  on defaults in memory and must not overwrite the newer data. */
  readonly persistenceBlocked: boolean

  constructor(storage: StorageArg = null) {
    this.storage = resolveStorage(storage)
    this.persistenceBlocked = persistenceBlocked(
      this.storage,
      SETTINGS_KEY,
      'settings',
      SETTINGS_VERSION,
    )
    this.current = loadSettings(this.storage)
  }

  get settings(): Readonly<Settings> {
    return this.current
  }

  /** Apply a patch (partial Settings or arbitrary junk); returns the
   *  resulting settings. Persists and notifies on real change only. */
  update(patch: unknown): Readonly<Settings> {
    const next = mergeSettings(this.current, patch)
    if (JSON.stringify(next) === JSON.stringify(this.current))
      return this.current
    this.current = next
    if (!this.persistenceBlocked) saveSettings(next, this.storage)
    for (const listener of this.listeners) {
      try {
        listener(next)
      } catch {
        // A broken subscriber must not break settings for the rest.
      }
    }
    return this.current
  }

  reset(): Readonly<Settings> {
    if (!this.persistenceBlocked) clearSettings(this.storage)
    if (JSON.stringify(this.current) !== JSON.stringify(DEFAULT_SETTINGS)) {
      this.current = mergeSettings(DEFAULT_SETTINGS, undefined)
      for (const listener of this.listeners) {
        try {
          listener(this.current)
        } catch {
          // Same subscriber isolation as update().
        }
      }
    }
    return this.current
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}

/** Resolve the reduced-motion setting against the OS preference. */
export function reducedMotionActive(
  settings: Pick<Readonly<Settings>, 'reducedMotion'>,
  systemPrefersReduced: boolean,
): boolean {
  return settings.reducedMotion === 'system'
    ? systemPrefersReduced
    : settings.reducedMotion === 'on'
}
