// Synthesized audio, zero assets: flight (engine, prop, wind, stall horn,
// impacts) plus the ground layer — ambient city bed, footsteps by surface,
// traffic pass-bys, car/moto horns and bark mumbles. One shared engine with
// buses (master -> ambience / sfx / voice / flight) so the whole game mixes
// through a single context, created on the first user gesture only.
//
// Pure parameter mapping is exported so tests can pin the ranges without an
// AudioContext. No Math.random: noise is a seeded buffer, variation comes
// from caller-supplied seeds.

export const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0))

// --- Flight mapping (unchanged ranges) -------------------------------------
export const engineRpm = (throttle: number, flying: boolean) => (flying ? 650 + throttle * 2050 : 0)
export const firingFrequency = (rpm: number) => rpm / 30
export const engineGainFor = (throttle: number, flying: boolean) =>
  flying ? 0.05 + throttle * 0.16 : 0
export const engineFilterFor = (throttle: number) => 400 + throttle * 1500
export const windGainFor = (speed: number, active: boolean, crashed: boolean) =>
  !active || crashed ? 0 : Math.min(0.22, ((speed / 95) * (speed / 95)) * 0.22)
export const windFilterFor = (speed: number) => 400 + speed * 22
export const hornGainFor = (stall: number, active: boolean, state: string) =>
  active && state === 'air' ? stall * 0.045 : 0

// --- Ambient bed mapping ----------------------------------------------------
export interface AmbientEnv {
  /** False silences the whole bed (menus, flight at altitude, loading). */
  active: boolean
  /** Nearby traffic density 0..1 (avenue proximity x traffic count). */
  traffic: number
  /** Waterfront proximity 0..1 (1 = on the calçadão/sand). */
  waterfront: number
  /** Rain intensity 0..1. */
  rain: number
  /** Local hour 0..24; the bed thins out at dawn/night. */
  hour: number
  /** Shop/commercial density 0..1; adds a low crowd murmur. */
  crowd?: number
}

const AMBIENT_NAMES = ['city', 'traffic', 'waves', 'rain', 'crowd'] as const

export interface AmbientLevels {
  city: number
  traffic: number
  waves: number
  rain: number
  crowd: number
}

/** Smooth daylight activity curve: quiet at 5h, full by 9h, easing after 19h. */
export const dayFactor = (hour: number) => {
  const h = ((hour % 24) + 24) % 24
  if (h < 5 || h >= 22) return 0.25
  if (h < 9) return 0.25 + ((h - 5) / 4) * 0.75
  if (h <= 19) return 1
  return 1 - ((h - 19) / 3) * 0.75
}

export function ambientLevels(env: AmbientEnv): AmbientLevels {
  if (!env.active) return { city: 0, traffic: 0, waves: 0, rain: 0, crowd: 0 }
  const day = dayFactor(env.hour)
  const rain = clamp01(env.rain)
  const dry = 1 - rain * 0.7 // rain empties streets and the beach
  return {
    city: 0.035 * day * dry,
    traffic: 0.11 * clamp01(env.traffic) * (0.35 + 0.65 * day) * (1 - rain * 0.3),
    waves: 0.14 * clamp01(env.waterfront) ** 1.5 * dry,
    rain: 0.16 * rain,
    crowd: 0.05 * clamp01(env.crowd ?? 0) * day * dry,
  }
}

// --- Footsteps ---------------------------------------------------------------
/** Surface names match the public surface() API, plus beach/park extras. */
export type FootSurface =
  'unspecified' | 'concrete' | 'paving_stones' | 'sett' | 'unpaved' | 'sand' | 'grass' | 'wood'

export interface FootstepParams {
  duration: number
  filterType: BiquadFilterType
  frequency: number
  q: number
  gain: number
}

const FOOTSTEP_BASE: Record<FootSurface, Omit<FootstepParams, 'gain'>> = {
  unspecified: {
    duration: 0.09,
    filterType: 'lowpass',
    frequency: 700,
    q: 0.7,
  },
  concrete: { duration: 0.08, filterType: 'lowpass', frequency: 900, q: 0.8 },
  // Calçadão waves: a soft slap with a little ring.
  paving_stones: {
    duration: 0.1,
    filterType: 'bandpass',
    frequency: 1100,
    q: 1.1,
  },
  // Paralelepípedo: hard, clicky, higher.
  sett: { duration: 0.06, filterType: 'bandpass', frequency: 1900, q: 1.6 },
  unpaved: { duration: 0.13, filterType: 'lowpass', frequency: 420, q: 0.6 },
  sand: { duration: 0.16, filterType: 'lowpass', frequency: 300, q: 0.5 },
  grass: { duration: 0.14, filterType: 'lowpass', frequency: 520, q: 0.5 },
  wood: { duration: 0.09, filterType: 'bandpass', frequency: 640, q: 2.2 },
}

export function footstepParams(surface: FootSurface, speed: number): FootstepParams {
  const base = FOOTSTEP_BASE[surface] ?? FOOTSTEP_BASE.unspecified
  const effort = clamp01(Math.abs(speed) / 3) // walk 1.4 m/s .. jog 3+
  return {
    duration: base.duration,
    filterType: base.filterType,
    frequency: base.frequency * (0.9 + effort * 0.35),
    q: base.q,
    gain: 0.05 + effort * 0.13,
  }
}

/** Stride length in metres; the integrator steps when distance accrues past it. */
export const strideLength = (speed: number) => 0.55 + clamp01(Math.abs(speed) / 3.5) * 0.75
export const stepInterval = (speed: number) =>
  Math.abs(speed) < 0.1 ? Infinity : strideLength(speed) / Math.abs(speed)

// --- Breakable-prop crash -----------------------------------------------------
export interface CrashParams {
  gain: number
  duration: number
  from: number
  to: number
}

/** Crunch envelope for knocking over street furniture at `speed` m/s. */
export function crashParams(speed: number, electrified = false): CrashParams {
  const v = Math.abs(Number.isFinite(speed) ? speed : 0)
  const energy = clamp01(v / 16)
  return {
    gain: v < 1 ? 0 : 0.12 + energy * 0.5,
    duration: 0.28 + energy * 0.55 + (electrified ? 0.15 : 0),
    from: 900 + energy * 2400,
    to: 90 + energy * 60,
  }
}

// --- Traffic pass-by + horn ---------------------------------------------------
export interface PassByParams {
  gain: number
  frequency: number
  duration: number
}

/** Whoosh envelope for a car passing at `distance` m doing `speed` m/s. */
export function passByParams(speed: number, distance: number): PassByParams {
  const d = Math.max(1, distance)
  const v = Math.max(0, Math.abs(speed))
  return {
    gain: Math.min(0.3, (v / 14) * (6 / d) ** 1.4 * 0.3),
    frequency: 500 + v * 45,
    duration: Math.max(0.5, Math.min(2.4, 26 / Math.max(4, v))),
  }
}

const CAR_HORN_FREQUENCIES: readonly number[] = [392, 494]
const MOTO_HORN_FREQUENCIES: readonly number[] = [587]

export interface HornParams {
  frequencies: readonly number[]
  gain: number
  duration: number
}

export function hornParams(kind: 'car' | 'moto', distance: number, duration = 0.35): HornParams {
  const d = Math.max(1, distance)
  return {
    // Dual-tone car horn vs single higher moto buzzer.
    frequencies: kind === 'car' ? CAR_HORN_FREQUENCIES : MOTO_HORN_FREQUENCIES,
    gain: Math.min(0.22, (7 / d) ** 1.3 * 0.22),
    duration: Math.max(0.08, Math.min(1.2, duration)),
  }
}

// --- Bark mumble (voice bus) ---------------------------------------------------
export type MumbleMood = 'pleased' | 'neutral' | 'annoyed' | 'offended' | 'startled'

export interface MumbleParams {
  /** Syllable count 2..5. */
  syllables: number
  baseFrequency: number
  /** Pitch multiplier by the last syllable (>1 rises, <1 falls). */
  contour: number
  duration: number
  gain: number
}

export function mumbleParams(seed: number, mood: MumbleMood, distance = 2): MumbleParams {
  const h = Math.imul(seed | 0, 2654435761) >>> 0
  const syllables = 2 + (h % 4)
  const base =
    mood === 'startled' ? 240 : mood === 'offended' ? 150 : mood === 'pleased' ? 185 : 165
  return {
    syllables,
    baseFrequency: base * (0.92 + ((h >> 8) % 17) / 100),
    contour:
      mood === 'pleased' ? 1.18 : mood === 'startled' ? 1.35 : mood === 'offended' ? 0.82 : 0.95,
    duration: syllables * 0.11,
    gain: Math.min(0.12, (2.5 / Math.max(1, distance)) ** 1.2 * 0.12),
  }
}

// --- Voice cap ------------------------------------------------------------------
export const MAX_VOICES = 12

export interface VoiceTiming {
  startedAt: number
  endsAt: number
}

/**
 * Decide a one-shot voice allocation by END time: voices already finished
 * at `now` never count against the cap, and when stealing we take the
 * voice closest to finishing (least audible loss), not the oldest start —
 * a 0.1 s footstep must not evict a crash burst still sounding.
 * Returns the index to steal, or null to just add.
 */
export function planVoiceAt(
  voices: readonly VoiceTiming[],
  now: number,
  cap = MAX_VOICES,
): number | null {
  let active = 0
  let steal = -1
  for (let i = 0; i < voices.length; i++) {
    if (voices[i].endsAt <= now) continue
    active++
    if (steal < 0 || voices[i].endsAt < voices[steal].endsAt) steal = i
  }
  return active < cap ? null : steal
}

/**
 * Back-compat wrapper over start times (treated as still sounding):
 * steals the earliest start when at cap.
 */
export function planVoice(activeStarts: readonly number[], cap = MAX_VOICES): number | null {
  return planVoiceAt(
    activeStarts.map((startedAt) => ({ startedAt, endsAt: startedAt })),
    -Infinity,
    cap,
  )
}

export interface AudioVolumes {
  master?: number
  ambience?: number
  sfx?: number
  voice?: number
  flight?: number
}

type BusName = 'ambience' | 'sfx' | 'voice' | 'flight'
const VOLUME_KEYS = ['master', 'ambience', 'sfx', 'voice', 'flight'] as const
const BUS_NAMES = ['ambience', 'sfx', 'voice', 'flight'] as const

interface Voice {
  startedAt: number
  endsAt: number
  stop: () => void
  cleanup: () => void
  released: boolean
}

// Shared engine: context lifecycle, buses, seeded noise, capped one-shots.
// Subclasses add continuous sources; nothing here knows about flight/ground.
export class AudioEngine {
  protected ctx?: AudioContext
  protected master?: GainNode
  protected buses: Partial<Record<BusName, GainNode>> = {}
  private volumes: Required<AudioVolumes> = {
    master: 0.9,
    ambience: 1,
    sfx: 1,
    voice: 1,
    flight: 1,
  }
  private muted = false
  private paused = false
  private noise?: AudioBuffer
  private voices: Voice[] = []
  /**
   * Mute single source of truth: when set (ui.ts wires it to the
   * SettingsStore), the M key routes through this callback and the store's
   * subscription applies setMuted() back — the engine never toggles mute
   * behind the settings' back. Unset (tests, pre-UI) M toggles directly.
   */
  onMuteToggle?: (muted: boolean) => void

  constructor() {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
    const unlock = () => {
      this.start()
      if (this.ctx) {
        window.removeEventListener('pointerdown', unlock)
        window.removeEventListener('keydown', unlock)
      }
    }
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target as HTMLElement | null
      // Only text entry swallows M. Pause-menu controls (sliders,
      // checkboxes, selects, buttons) keep focus after use, and M must
      // still mute while one of them is focused.
      const field = target?.closest?.('input, textarea, [contenteditable]') as
        | HTMLInputElement
        | HTMLElement
        | null
      if (field) {
        const type = field instanceof HTMLInputElement ? field.type : ''
        if (!['range', 'checkbox', 'radio', 'button', 'submit', 'reset'].includes(type)) return
      }
      // Route through the settings store when wired (see onMuteToggle);
      // its subscription calls setMuted() back. Direct toggle only as the
      // pre-UI fallback so M still works before/without the menu.
      if (this.onMuteToggle) {
        try {
          this.onMuteToggle(!this.muted)
        } catch {
          this.setMuted(!this.muted)
        }
      } else this.setMuted(!this.muted)
    })
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function')
      document.addEventListener('visibilitychange', () => {
        if (!this.ctx) return
        if (document.hidden) void this.ctx.suspend().catch(() => {})
        else if (!this.paused) void this.ctx.resume().catch(() => {})
      })
  }

  get isMuted() {
    return this.muted
  }

  /** Apply a gain now. While the context is suspended its clock is
   *  frozen, so a setTargetAtTime ramp would only start on resume —
   *  briefly sounding the old volume/mute state (a blip). Set the value
   *  directly instead so resume starts at the new level. */
  private applyGain(param: AudioParam, value: number) {
    if (!this.ctx) return
    if (this.ctx.state === 'running') {
      param.setTargetAtTime(value, this.ctx.currentTime, 0.05)
    } else {
      param.cancelScheduledValues(this.ctx.currentTime)
      param.value = value
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted
    if (this.master) this.applyGain(this.master.gain, muted ? 0 : this.volumes.master)
  }

  setVolumes(volumes: AudioVolumes) {
    // Slider drags fire this per input event via the settings store;
    // only touch AudioParams whose value actually changed.
    let masterChanged = false
    for (const key of VOLUME_KEYS) {
      const value = volumes[key]
      if (value === undefined) continue
      const next = clamp01(value)
      if (next === this.volumes[key]) continue
      this.volumes[key] = next
      if (key === 'master') masterChanged = true
      else {
        const node = this.buses[key]
        if (node) this.applyGain(node.gain, next)
      }
    }
    if (masterChanged && this.master)
      this.applyGain(this.master.gain, this.muted ? 0 : this.volumes.master)
  }

  setPaused(paused: boolean) {
    this.paused = paused
    if (!this.ctx) return
    if (paused) void this.ctx.suspend().catch(() => {})
    else if (typeof document === 'undefined' || !document.hidden) void this.ctx.resume().catch(() => {})
  }

  protected get running() {
    return !!this.ctx && !this.paused
  }

  protected noiseBuffer(ctx: AudioContext) {
    if (this.noise) return this.noise
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    let seed = 763912
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 48271) % 2147483647
      data[i] = seed / 1073741824 - 1
    }
    this.noise = buffer
    return buffer
  }

  /** Create context + buses once; subclasses hook continuous sources in. */
  protected start() {
    if (this.ctx) {
      if (!this.paused && (typeof document === 'undefined' || !document.hidden))
        void this.ctx.resume().catch(() => {})
      return
    }
    const AC = window.AudioContext
    if (!AC) return
    const ctx = new AC()
    this.ctx = ctx
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = -18
    comp.connect(ctx.destination)
    this.master = ctx.createGain()
    this.master.gain.value = this.muted ? 0 : this.volumes.master
    this.master.connect(comp)
    for (const bus of BUS_NAMES) {
      const gain = ctx.createGain()
      gain.gain.value = this.volumes[bus]
      gain.connect(this.master)
      this.buses[bus] = gain
    }
    this.onStart(ctx)
    if (this.paused || (typeof document !== 'undefined' && document.hidden))
      void ctx.suspend().catch(() => {})
  }

  protected onStart(_ctx: AudioContext) {}

  /**
   * Register a one-shot under the voice cap. `duration` is its sounding
   * length in seconds: finished voices are pruned by end time (not held
   * for a fixed window), and stealing takes the voice closest to done.
   * `cleanup` disconnects the node graph; it runs on steal, on prune, or
   * via the returned release function — wire that to the source's
   * `onended` so graphs are disconnected promptly instead of GC-reliant.
   * Release is idempotent (safe on every oscillator of a multi-osc voice).
   */
  protected allocateVoice(stop: () => void, duration = 1, cleanup: () => void = () => {}): () => void {
    if (!this.ctx) return () => {}
    const now = this.ctx.currentTime
    // Prune finished voices in place, disconnecting any whose onended
    // was missed. (filter() allocated a fresh array per one-shot.)
    let kept = 0
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i]
      if (v.endsAt > now) this.voices[kept++] = v
      else this.releaseVoice(v)
    }
    this.voices.length = kept
    const steal = planVoiceAt(this.voices, now)
    if (steal !== null && steal >= 0) {
      const victim = this.voices[steal]
      try {
        victim.stop()
      } catch {
        /* already ended */
      }
      this.releaseVoice(victim)
      this.voices.splice(steal, 1)
    }
    const voice: Voice = {
      startedAt: now,
      endsAt: now + Math.max(0.01, duration),
      stop,
      cleanup,
      released: false,
    }
    this.voices.push(voice)
    return () => {
      this.releaseVoice(voice)
      const at = this.voices.indexOf(voice)
      if (at >= 0) this.voices.splice(at, 1)
    }
  }

  private releaseVoice(voice: Voice) {
    if (voice.released) return
    voice.released = true
    try {
      voice.cleanup()
    } catch {
      /* graph already disconnected */
    }
  }

  /** Disconnect helper for one-shot cleanup closures. */
  protected disconnectAll(nodes: readonly AudioNode[]) {
    for (const node of nodes)
      try {
        node.disconnect()
      } catch {
        /* already disconnected */
      }
  }

  /** Stereo pan node when available; falls back to a plain gain. */
  protected panner(pan: number): AudioNode {
    const ctx = this.ctx!
    if (typeof ctx.createStereoPanner === 'function') {
      const node = ctx.createStereoPanner()
      node.pan.value = Math.max(-1, Math.min(1, pan))
      return node
    }
    return ctx.createGain()
  }

  /** Short filtered-noise one-shot on a bus; the ground layer's workhorse. */
  protected noiseBurst(
    bus: BusName,
    duration: number,
    filterType: BiquadFilterType,
    from: number,
    to: number,
    gain: number,
    q = 0.8,
    pan = 0,
    offsetSeed = 0,
  ) {
    if (!this.ctx || !this.buses[bus] || gain <= 0.0005) return
    const ctx = this.ctx,
      t = ctx.currentTime
    const src = ctx.createBufferSource()
    src.buffer = this.noiseBuffer(ctx)
    const f = ctx.createBiquadFilter()
    f.type = filterType
    f.Q.value = q
    f.frequency.setValueAtTime(Math.max(40, from), t)
    f.frequency.exponentialRampToValueAtTime(Math.max(40, to), t + duration)
    const g = ctx.createGain()
    // A centred burst needs no StereoPanner node (one less node per
    // one-shot), but the panner is equal-power: pan 0 sends 0.707 to
    // each channel, while a direct mono feed sends 1.0 to each.
    // Scale centred bursts by SQRT1_2 so loudness matches panned ones.
    g.gain.setValueAtTime(pan ? gain : gain * Math.SQRT1_2, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + duration)
    const out = pan ? this.panner(pan) : undefined
    src.connect(f)
    f.connect(g)
    if (out) {
      g.connect(out)
      out.connect(this.buses[bus])
    } else g.connect(this.buses[bus])
    const offset = (((offsetSeed * 0.6180339887) % 1) + 1) % 1
    src.start(t, offset * 1.5)
    src.stop(t + duration + 0.05)
    src.onended = this.allocateVoice(
      () => {
        try {
          src.stop()
        } catch {
          /* already ended */
        }
      },
      duration + 0.05,
      () => this.disconnectAll(out ? [src, f, g, out] : [src, f, g]),
    )
  }
}

export class FlightAudio extends AudioEngine {
  private engineGain?: GainNode
  private engineFilter?: BiquadFilterNode
  private osc: { osc: OscillatorNode; mult: number }[] = []
  private windGain?: GainNode
  private windFilter?: BiquadFilterNode
  private hornGain?: GainNode
  private lastState = ''
  // Last targets sent to continuous flight params. update() runs per
  // frame; re-sending an unchanged setTargetAtTime only queues redundant
  // automation events on the audio thread. Gain deadbands still let a
  // final exact zero through, so a source never hums under the band.
  private sent = {
    fire: -1,
    engineGain: -1,
    engineFilter: -1,
    windGain: -1,
    windFilter: -1,
    hornGain: -1,
  }
  // Ambient bed continuous sources, one gain per layer.
  private bed: Partial<Record<keyof AmbientLevels, GainNode>> = {}

  protected override onStart(ctx: AudioContext) {
    const flight = this.buses.flight!
    // Engine: harmonic stack through a throttle-swept lowpass, AM at blade-pass.
    this.engineFilter = ctx.createBiquadFilter()
    this.engineFilter.type = 'lowpass'
    this.engineFilter.frequency.value = 700
    this.engineGain = ctx.createGain()
    this.engineGain.gain.value = 0
    const am = ctx.createGain()
    am.gain.value = 0.82
    const lfo = ctx.createOscillator()
    lfo.frequency.value = 40
    const lfoGain = ctx.createGain()
    lfoGain.gain.value = 0.18
    lfo.connect(lfoGain)
    lfoGain.connect(am.gain)
    lfo.start()
    this.osc.push({ osc: lfo, mult: 0 })
    for (const [type, mult, gain] of [
      ['sawtooth', 2, 0.5],
      ['sawtooth', 3, 0.28],
      ['square', 1, 0.22],
    ] as const) {
      const o = ctx.createOscillator()
      o.type = type
      o.frequency.value = 60 * mult
      const g = ctx.createGain()
      g.gain.value = gain
      o.connect(g)
      g.connect(am)
      o.start()
      this.osc.push({ osc: o, mult })
    }
    am.connect(this.engineFilter)
    this.engineFilter.connect(this.engineGain)
    this.engineGain.connect(flight)
    // Wind: filtered noise, gain follows airspeed squared.
    const noise = this.noiseBuffer(ctx)
    const windSrc = ctx.createBufferSource()
    windSrc.buffer = noise
    windSrc.loop = true
    this.windFilter = ctx.createBiquadFilter()
    this.windFilter.type = 'bandpass'
    this.windFilter.frequency.value = 600
    this.windFilter.Q.value = 0.6
    this.windGain = ctx.createGain()
    this.windGain.gain.value = 0
    windSrc.connect(this.windFilter)
    this.windFilter.connect(this.windGain)
    this.windGain.connect(flight)
    windSrc.start()
    // Stall horn: buzzing square wave, gain driven by stall depth.
    const horn = ctx.createOscillator()
    horn.type = 'square'
    horn.frequency.value = 740
    this.hornGain = ctx.createGain()
    this.hornGain.gain.value = 0
    horn.connect(this.hornGain)
    this.hornGain.connect(flight)
    horn.start()
    this.startBed(ctx, noise)
  }

  // Ambient layers: looped noise through per-layer filters. Waves and crowd
  // get slow LFO swell so the bed breathes instead of sitting static.
  private startBed(ctx: AudioContext, noise: AudioBuffer) {
    const layers: {
      name: keyof AmbientLevels
      type: BiquadFilterType
      frequency: number
      q: number
      lfoHz?: number
      lfoDepth?: number
      rate?: number
    }[] = [
      { name: 'city', type: 'lowpass', frequency: 320, q: 0.4 },
      {
        name: 'traffic',
        type: 'bandpass',
        frequency: 480,
        q: 0.5,
        lfoHz: 0.07,
        lfoDepth: 0.35,
      },
      {
        name: 'waves',
        type: 'lowpass',
        frequency: 700,
        q: 0.4,
        lfoHz: 0.11,
        lfoDepth: 0.55,
      },
      { name: 'rain', type: 'highpass', frequency: 1400, q: 0.4, rate: 1.31 },
      {
        name: 'crowd',
        type: 'bandpass',
        frequency: 900,
        q: 0.8,
        lfoHz: 0.23,
        lfoDepth: 0.4,
      },
    ]
    for (const layer of layers) {
      const src = ctx.createBufferSource()
      src.buffer = noise
      src.loop = true
      src.playbackRate.value = layer.rate ?? 1
      const filter = ctx.createBiquadFilter()
      filter.type = layer.type
      filter.frequency.value = layer.frequency
      filter.Q.value = layer.q
      const gain = ctx.createGain()
      gain.gain.value = 0
      src.connect(filter)
      filter.connect(gain)
      gain.connect(this.buses.ambience!)
      if (layer.lfoHz) {
        const lfo = ctx.createOscillator()
        lfo.frequency.value = layer.lfoHz
        const depth = ctx.createGain()
        depth.gain.value = 0 // scaled with the layer level in updateAmbient
        lfo.connect(depth)
        depth.connect(gain.gain)
        lfo.start()
        this.bedLfo[layer.name] = { depth, fraction: layer.lfoDepth ?? 0 }
      }
      src.start()
      this.bed[layer.name] = gain
    }
  }

  private bedLfo: Partial<Record<keyof AmbientLevels, { depth: GainNode; fraction: number }>> = {}
  private bedLevels: AmbientLevels = { city: -1, traffic: -1, waves: -1, rain: -1, crowd: -1 }

  /** Drive the ambient bed; call ~4 Hz or on context change, not per frame. */
  updateAmbient(env: AmbientEnv) {
    if (!this.running) return
    const levels = ambientLevels(env)
    const t = this.ctx!.currentTime
    for (const name of AMBIENT_NAMES) {
      // Skip inaudible deltas: setTargetAtTime queues an automation
      // event per call even when the target is unchanged. Exception:
      // a final exact zero always goes out, or a layer last sent at
      // e.g. 0.0004 would hum forever under the deadband.
      if (
        Math.abs(levels[name] - this.bedLevels[name]) < 0.0005 &&
        !(levels[name] === 0 && this.bedLevels[name] !== 0)
      )
        continue
      this.bedLevels[name] = levels[name]
      this.bed[name]?.gain.setTargetAtTime(levels[name], t, 0.8)
      const lfo = this.bedLfo[name]
      if (lfo) lfo.depth.gain.setTargetAtTime(levels[name] * lfo.fraction, t, 0.8)
    }
  }

  private railMix?: { source: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode; motor: OscillatorNode }
  rail(speed: number, closing: boolean) {
    const ctx = this.ctx
    if (!ctx || !this.buses.sfx) return
    const now = ctx.currentTime
    if (speed < 0) {
      if (this.railMix) {
        const {source,motor,gain} = this.railMix
        gain.gain.setTargetAtTime(0, now, .035)
        source.stop(now+.2)
        motor.stop(now+.2)
        this.railMix = undefined
      }
      return
    }
    if (!this.railMix) {
      const source=ctx.createBufferSource(),filter=ctx.createBiquadFilter(),gain=ctx.createGain()
      source.buffer=this.noiseBuffer(ctx)
      source.loop=true
      filter.type='lowpass'
      gain.gain.value=0
      source.connect(filter).connect(gain).connect(this.buses.sfx)
      const motor=ctx.createOscillator(), motorGain=ctx.createGain()
      motorGain.gain.value=.048
      motor.connect(motorGain).connect(gain)
      source.start(); motor.start()
      this.railMix={source,filter,gain,motor}
      this.updateAmbient({active:false,hour:12,rain:0,traffic:0,waterfront:0,crowd:0})
    }
    const {filter,gain,motor}=this.railMix
    gain.gain.setTargetAtTime(.075+.012*speed,now,.15)
    filter.frequency.setTargetAtTime(183+speed*35,now,.12)
    motor.frequency.setTargetAtTime(49+speed*8,now,.075)
    if (closing) {
      this.noiseBurst('sfx', .69, 'bandpass', 2500, 870, .055, 1.3, 0, 419)
      const beep=ctx.createOscillator(),volume=ctx.createGain()
      beep.frequency.value=948
      volume.gain.value=0
      for(const seconds of [0,.26,.52]){
        volume.gain.setTargetAtTime(.047,now+seconds,.008)
        volume.gain.setTargetAtTime(0,now+seconds+.127,.019)
      }
      beep.connect(volume).connect(this.buses.sfx)
      beep.start()
      beep.stop(now+.81)
    }
  }

  /** One footstep. `pan` -1..1, `level` scales for nearby pedestrians. */
  footstep(surface: FootSurface, speed: number, pan = 0, level = 1, seed = 0) {
    if (!this.running) return
    const p = footstepParams(surface, speed)
    this.noiseBurst(
      'sfx',
      p.duration,
      p.filterType,
      p.frequency,
      p.frequency * 0.55,
      p.gain * clamp01(level),
      p.q,
      pan,
      seed,
    )
  }

  /**
   * Traffic whoosh sweeping across the stereo field. Ready for the world
   * integrator: call on sharedAudio when a traffic agent passes the player
   * (speed m/s, closest distance m, pan sign by side) — no caller yet.
   */
  passBy(speed: number, distance: number, panFrom = -0.7, panTo = 0.7) {
    if (!this.ctx || !this.running) return
    const p = passByParams(speed, distance)
    if (p.gain <= 0.0005) return
    const ctx = this.ctx,
      t = ctx.currentTime
    const src = ctx.createBufferSource()
    src.buffer = this.noiseBuffer(ctx)
    src.loop = true
    const f = ctx.createBiquadFilter()
    f.type = 'bandpass'
    f.Q.value = 0.7
    f.frequency.setValueAtTime(p.frequency * 0.7, t)
    f.frequency.linearRampToValueAtTime(p.frequency, t + p.duration / 2)
    f.frequency.linearRampToValueAtTime(p.frequency * 0.55, t + p.duration)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.001, t)
    g.gain.exponentialRampToValueAtTime(p.gain, t + p.duration / 2)
    g.gain.exponentialRampToValueAtTime(0.001, t + p.duration)
    const out = this.panner(panFrom)
    if ('pan' in out) {
      const pan = (out as StereoPannerNode).pan
      pan.setValueAtTime(Math.max(-1, Math.min(1, panFrom)), t)
      pan.linearRampToValueAtTime(Math.max(-1, Math.min(1, panTo)), t + p.duration)
    }
    src.connect(f)
    f.connect(g)
    g.connect(out)
    out.connect(this.buses.sfx!)
    src.start(t)
    src.stop(t + p.duration + 0.05)
    src.onended = this.allocateVoice(
      () => {
        try {
          src.stop()
        } catch {
          /* already ended */
        }
      },
      p.duration + 0.05,
      () => this.disconnectAll([src, f, g, out]),
    )
  }

  /** Car/moto horn honk; also the player's own horn at distance ~2. */
  honk(kind: 'car' | 'moto', distance = 8, pan = 0, duration = 0.35) {
    if (!this.ctx || !this.running) return
    const p = hornParams(kind, distance, duration)
    if (p.gain <= 0.0005) return
    const ctx = this.ctx,
      t = ctx.currentTime
    const g = ctx.createGain()
    // Centred (no panner node): SQRT1_2 to match equal-power pan 0.
    const peak = pan ? p.gain : p.gain * Math.SQRT1_2
    g.gain.setValueAtTime(0.001, t)
    g.gain.exponentialRampToValueAtTime(peak, t + 0.02)
    g.gain.setValueAtTime(peak, t + Math.max(0.03, p.duration - 0.05))
    g.gain.exponentialRampToValueAtTime(0.001, t + p.duration)
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = kind === 'car' ? 2200 : 3200
    const out = pan ? this.panner(pan) : undefined
    filter.connect(g)
    if (out) {
      g.connect(out)
      out.connect(this.buses.sfx!)
    } else g.connect(this.buses.sfx!)
    const oscs = p.frequencies.map((frequency) => {
      const o = ctx.createOscillator()
      o.type = 'sawtooth'
      o.frequency.value = frequency
      const og = ctx.createGain()
      og.gain.value = 1 / p.frequencies.length
      o.connect(og)
      og.connect(filter)
      o.start(t)
      o.stop(t + p.duration + 0.05)
      return o
    })
    const release = this.allocateVoice(
      () => {
        for (const o of oscs)
          try {
            o.stop()
          } catch {
            /* already ended */
          }
      },
      p.duration + 0.05,
      () => this.disconnectAll(out ? [...oscs, filter, g, out] : [...oscs, filter, g]),
    )
    for (const o of oscs) o.onended = release
  }

  /** Short synthesized syllable mumble to pair with a text bark. */
  mumble(seed: number, mood: MumbleMood, distance = 2, pan = 0) {
    if (!this.ctx || !this.running) return
    const p = mumbleParams(seed, mood, distance)
    if (p.gain <= 0.0005) return
    const ctx = this.ctx,
      t = ctx.currentTime
    const osc = ctx.createOscillator()
    osc.type = 'sawtooth'
    const formant = ctx.createBiquadFilter()
    formant.type = 'bandpass'
    formant.frequency.value = 800
    formant.Q.value = 1.4
    const g = ctx.createGain()
    g.gain.value = 0
    const out = pan ? this.panner(pan) : undefined
    osc.connect(formant)
    formant.connect(g)
    if (out) {
      g.connect(out)
      out.connect(this.buses.voice!)
    } else g.connect(this.buses.voice!)
    // Centred (no panner node): SQRT1_2 to match equal-power pan 0.
    const peak = pan ? p.gain : p.gain * Math.SQRT1_2
    const step = p.duration / p.syllables
    for (let i = 0; i < p.syllables; i++) {
      const at = t + i * step
      const pitch = p.baseFrequency * (1 + (p.contour - 1) * (i / Math.max(1, p.syllables - 1)))
      osc.frequency.setValueAtTime(pitch, at)
      g.gain.setValueAtTime(0.001, at)
      g.gain.exponentialRampToValueAtTime(peak, at + step * 0.35)
      g.gain.exponentialRampToValueAtTime(0.001, at + step * 0.95)
    }
    osc.start(t)
    osc.stop(t + p.duration + 0.05)
    osc.onended = this.allocateVoice(
      () => {
        try {
          osc.stop()
        } catch {
          /* already ended */
        }
      },
      p.duration + 0.05,
      () => this.disconnectAll(out ? [osc, formant, g, out] : [osc, formant, g]),
    )
  }

  /**
   * Breakable-prop crash: metallic crunch + debris clatter, scaled by
   * impact speed. `electrified` adds a spark crackle tail; call arcBuzz()
   * separately for a downed pole's intermittent arcing.
   */
  propCrash(speed: number, electrified = false, pan = 0, seed = 0) {
    if (!this.running) return
    const p = crashParams(speed, electrified)
    if (p.gain <= 0.0005) return
    // Body crunch: low noise thump sweeping down.
    this.noiseBurst('sfx', p.duration, 'lowpass', p.from, p.to, p.gain, 0.7, pan, seed)
    // Metallic scrape/clatter above it.
    this.noiseBurst('sfx', p.duration * 0.55, 'bandpass', 2600, 900, p.gain * 0.55, 1.6, pan, seed + 3)
    if (electrified)
      // Spark crackle: short highpassed bursts, staggered deterministically.
      for (let i = 0; i < 3; i++)
        this.noiseBurst('sfx', 0.09 + i * 0.03, 'highpass', 4200, 6500, p.gain * 0.4, 0.8, pan, seed + 11 + i * 7)
  }

  /** Intermittent electrical arc buzz from a downed pole (one burst). */
  arcBuzz(pan = 0, seed = 0) {
    if (!this.ctx || !this.running) return
    const ctx = this.ctx,
      t = ctx.currentTime
    const osc = ctx.createOscillator()
    osc.type = 'sawtooth'
    osc.frequency.value = 118 + (seed % 5) * 3
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = 2400
    filter.Q.value = 0.9
    const g = ctx.createGain()
    // Centred (no panner node): SQRT1_2 to match equal-power pan 0.
    const peak = pan ? 0.055 : 0.055 * Math.SQRT1_2
    // Gated pulses: arc strikes, drops, restrikes.
    g.gain.setValueAtTime(0.001, t)
    for (let i = 0; i < 4; i++) {
      const at = t + i * 0.11
      g.gain.exponentialRampToValueAtTime(peak, at + 0.015)
      g.gain.exponentialRampToValueAtTime(0.004, at + 0.09)
    }
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.5)
    const out = pan ? this.panner(pan) : undefined
    osc.connect(filter)
    filter.connect(g)
    if (out) {
      g.connect(out)
      out.connect(this.buses.sfx!)
    } else g.connect(this.buses.sfx!)
    osc.start(t)
    osc.stop(t + 0.55)
    osc.onended = this.allocateVoice(
      () => {
        try {
          osc.stop()
        } catch {
          /* already ended */
        }
      },
      0.55,
      () => this.disconnectAll(out ? [osc, filter, g, out] : [osc, filter, g]),
    )
    this.noiseBurst('sfx', 0.4, 'highpass', 5000, 7000, 0.03, 0.8, pan, seed + 23)
  }

  // Silence every continuous flight source immediately (leaving flight). The
  // next update() while flying ramps them back up; state-transition bursts
  // are re-armed so a later crash still sounds. The ambient bed is untouched:
  // the integrator drives it via updateAmbient().
  silence() {
    this.lastState = ''
    // Gains are forced to 0 below; forget cached targets so the next
    // flying update() re-sends them instead of assuming they stuck.
    this.sent.engineGain = this.sent.windGain = this.sent.hornGain = -1
    if (!this.ctx) return
    const t = this.ctx.currentTime
    this.engineGain?.gain.setTargetAtTime(0, t, 0.03)
    this.windGain?.gain.setTargetAtTime(0, t, 0.03)
    this.hornGain?.gain.setTargetAtTime(0, t, 0.03)
  }

  private burst(
    dur: number,
    from: number,
    to: number,
    gain: number,
    type: BiquadFilterType = 'lowpass',
  ) {
    this.noiseBurst('flight', dur, type, from, to, gain, 0.8, 0, dur * 10)
  }

  update(throttle: number, speed: number, stall: number, state: string, active: boolean, helicopter = false) {
    if (!this.ctx || !this.running) return
    const t = this.ctx.currentTime,
      tc = 0.06
    const flying = active && state !== 'crashed' && state !== 'ditched'
    const rpm = engineRpm(throttle, flying)
    const fire = helicopter ? 26 + throttle * 5 : firingFrequency(rpm) * (state === 'boat' ? 1.42 : 1)
    const sent = this.sent
    if (Math.abs(fire - sent.fire) > 0.25) {
      sent.fire = fire
      for (let i = 0; i < this.osc.length; i++) {
        const { osc, mult } = this.osc[i]
        osc.frequency.setTargetAtTime(mult ? Math.max(20, fire * mult) : Math.max(5, fire), t, tc)
      }
    }
    const engineGain = engineGainFor(throttle, flying)
    if (Math.abs(engineGain - sent.engineGain) > 0.001 || (engineGain === 0 && sent.engineGain !== 0)) {
      sent.engineGain = engineGain
      this.engineGain?.gain.setTargetAtTime(engineGain, t, tc)
    }
    const engineFilter = engineFilterFor(throttle)
    if (Math.abs(engineFilter - sent.engineFilter) > 2) {
      sent.engineFilter = engineFilter
      this.engineFilter?.frequency.setTargetAtTime(engineFilter, t, tc)
    }
    const windGain = windGainFor(speed, active, state === 'crashed')
    if (Math.abs(windGain - sent.windGain) > 0.001 || (windGain === 0 && sent.windGain !== 0)) {
      sent.windGain = windGain
      this.windGain?.gain.setTargetAtTime(windGain, t, tc)
    }
    const windFilter = windFilterFor(speed)
    if (Math.abs(windFilter - sent.windFilter) > 2) {
      sent.windFilter = windFilter
      this.windFilter?.frequency.setTargetAtTime(windFilter, t, tc)
    }
    const hornGain = hornGainFor(stall, active, state)
    if (Math.abs(hornGain - sent.hornGain) > 0.001 || (hornGain === 0 && sent.hornGain !== 0)) {
      sent.hornGain = hornGain
      this.hornGain?.gain.setTargetAtTime(hornGain, t, 0.03)
    }
    if (state !== this.lastState) {
      if (state === 'crashed') this.burst(0.9, 3800, 110, 0.55)
      else if (state === 'ditched') this.burst(1.2, 1400, 350, 0.3, 'bandpass')
      else if (state === 'ground' && this.lastState === 'air') this.burst(0.18, 500, 120, 0.18)
      this.lastState = state
    }
  }
}

// The one engine instance for the whole game. Integrator: flight.ts should
// use this instead of constructing its own FlightAudio, so ground and flight
// share a context/buses and the M mute stays singular.
export const sharedAudio = new FlightAudio()
