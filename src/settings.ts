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
// Keep the stable storage key; older builds protect newer envelopes on rollback.
export const SETTINGS_VERSION = 3
export const SAVE_VERSION = 1

export type Language = 'pt' | 'en'
export const GRAPHICS_SCHEMA = 3
export type GraphicsPreset = 'low' | 'medium' | 'high'
export type GraphicsQuality = 'off' | 'medium' | 'high'
export type MsaaSamples = 0 | 2 | 4

interface RenderQuality {
  msaa: MsaaSamples
  shadowQuality: GraphicsQuality
  reflectionQuality: GraphicsQuality
}

export const DISPLAY_RANGES = {
  bloom: [0, 1], bloomThreshold: [.35, .95], bloomRadius: [.5, 2.5],
  vignette: [0, 1], grain: [0, 1], chromaticAberration: [0, 1], sharpen: [0, 1],
  brightness: [-.5, .5], contrast: [.5, 1.5], saturation: [0, 2],
} as const
export type DisplayValue = keyof typeof DISPLAY_RANGES
const displayValues = Object.keys(DISPLAY_RANGES) as DisplayValue[]
type DisplayLook = Record<DisplayValue, number>
export type DisplayEffects = DisplayLook & { postEnabled: boolean }
export type PostPreset = 'neutral' | 'cinematic' | 'stylized'

const neutral: Readonly<DisplayLook> = Object.freeze({
  bloom: 0, bloomThreshold: .72, bloomRadius: 1,
  vignette: 0, grain: 0, chromaticAberration: 0, sharpen: 0,
  brightness: 0, contrast: 1, saturation: 1,
})
export const POST_PRESETS: Readonly<Record<PostPreset, Readonly<DisplayLook>>> =
  Object.freeze({
    neutral,
    cinematic: Object.freeze({
      ...neutral, bloom: .32, bloomThreshold: .80, bloomRadius: 1.35,
      vignette: .23, grain: .08, contrast: 1.04, saturation: .96,
    }),
    stylized: Object.freeze({
      ...neutral, bloom: .60, bloomThreshold: .73, bloomRadius: 1.80,
      vignette: .32, chromaticAberration: .20, sharpen: .25,
      contrast: 1.14, saturation: 1.15,
    }),
  })

export const NEUTRAL_EFFECTS: Readonly<DisplayEffects> = Object.freeze({ postEnabled: true, ...neutral })

export interface GraphicsSettings extends RenderQuality, DisplayEffects {
  schema: typeof GRAPHICS_SCHEMA
}

export function postPreset(g: Readonly<DisplayLook>): PostPreset | 'custom' {
  for (const key of ['neutral', 'cinematic', 'stylized'] as const)
    if (displayValues.every(name => POST_PRESETS[key][name] === g[name])) return key
  return 'custom'
}

export function sameDisplay(a: Readonly<DisplayEffects>, b: Readonly<DisplayEffects>) {
  return a.postEnabled === b.postEnabled && displayValues.every(name => a[name] === b[name])
}

export function hasDisplayEffects(g: Readonly<DisplayEffects>) {
  return g.postEnabled && (g.bloom > 0 || g.vignette > 0 || g.grain > 0 ||
    g.chromaticAberration > 0 || g.sharpen > 0 || g.brightness !== 0 ||
    g.saturation !== 1 || g.contrast !== 1)
}

export const GRAPHICS_PRESETS: Readonly<Record<GraphicsPreset, Readonly<RenderQuality>>> =
  Object.freeze({
    low: Object.freeze({ msaa: 0, shadowQuality: 'off', reflectionQuality: 'off' }),
    medium: Object.freeze({ msaa: 2, shadowQuality: 'medium', reflectionQuality: 'medium' }),
    high: Object.freeze({ msaa: 4, shadowQuality: 'high', reflectionQuality: 'high' }),
  })

export const DEFAULT_GRAPHICS: Readonly<GraphicsSettings> = Object.freeze({
  schema: GRAPHICS_SCHEMA, ...GRAPHICS_PRESETS.high, ...NEUTRAL_EFFECTS,
})

export function graphicsPreset(g: Readonly<RenderQuality>): GraphicsPreset | 'custom' {
  for (const key of ['low', 'medium', 'high'] as const) {
    const p = GRAPHICS_PRESETS[key]
    if (p.msaa === g.msaa && p.shadowQuality === g.shadowQuality &&
      p.reflectionQuality === g.reflectionQuality) return key
  }
  return 'custom'
}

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
  graphics: Readonly<GraphicsSettings>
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
  graphics: DEFAULT_GRAPHICS,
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

function graphicsQuality(value: unknown): GraphicsQuality | undefined {
  return value === 'off' || value === 'medium' || value === 'high' ? value : undefined
}

export function mergeDisplay(base: Readonly<DisplayEffects>, patch: unknown): DisplayEffects {
  const fields = isRecord(patch) ? patch : {}
  const next: DisplayEffects = { ...NEUTRAL_EFFECTS, postEnabled: bool(fields.postEnabled) ?? base.postEnabled }
  for (const key of displayValues) {
    const [lo, hi] = DISPLAY_RANGES[key]
    next[key] = clamped(fields[key], lo, hi) ?? base[key]
  }
  return next
}

function mergeGraphics(base: Readonly<GraphicsSettings>, patch: unknown): GraphicsSettings {
  const fields = isRecord(patch) ? patch : {}
  const samples = fields.msaa
  return {
    schema: GRAPHICS_SCHEMA,
    msaa: samples === 0 || samples === 2 || samples === 4 ? samples : base.msaa,
    shadowQuality: graphicsQuality(fields.shadowQuality) ?? base.shadowQuality,
    reflectionQuality: graphicsQuality(fields.reflectionQuality) ?? base.reflectionQuality,
    ...mergeDisplay(base, fields),
  }
}

function readGraphics(raw: unknown): GraphicsSettings {
  if (!isRecord(raw)) return { ...DEFAULT_GRAPHICS }
  if (raw.schema === GRAPHICS_SCHEMA) return mergeGraphics(DEFAULT_GRAPHICS, raw)
  // PR #24's opt-in bloom/vignette are explicit preferences; preserve
  // them and its render tiers, but initialize all new controls neutral.
  if (raw.schema === 2) return mergeGraphics(DEFAULT_GRAPHICS, {
    msaa: raw.msaa, shadowQuality: raw.shadowQuality, reflectionQuality: raw.reflectionQuality,
    bloom: raw.bloom, vignette: raw.vignette,
  })
  if (raw.schema !== undefined) return { ...DEFAULT_GRAPHICS }
  // Original values forced several display effects even on users who
  // never visited Graphics. Do not infer a choice from those values.
  // Preserve valid MSAA and coarse capture quality; the previous Low
  // still rendered those passes, so it maps to Medium, never Off.
  const legacyTier = (tier: unknown) => tier === 'low' ? 'medium' : tier === 'ultra' ? 'high' :
    tier === 'medium' || tier === 'high' ? tier : undefined
  return mergeGraphics(DEFAULT_GRAPHICS, {
    msaa: raw.msaa, shadowQuality: legacyTier(raw.shadowQuality),
    reflectionQuality: legacyTier(raw.reflectionQuality),
  })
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
  const next: Settings = { ...base, graphics: { ...(base.graphics ?? DEFAULT_GRAPHICS) } }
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
  if (isRecord(fields.graphics)) next.graphics = mergeGraphics(next.graphics, fields.graphics)
  return next
}

/**
 * Parse stored settings (JSON string, envelope, flat v0 object, or junk)
 * into a complete, valid Settings. Never throws; junk yields defaults.
 */
export function parseSettings(raw: unknown): Settings {
  const next = mergeSettings(DEFAULT_SETTINGS, raw)
  const record = coerce(raw)
  const fields = record && unwrap(record, 'settings', SETTINGS_VERSION)
  next.graphics = readGraphics(fields?.graphics)
  return next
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
