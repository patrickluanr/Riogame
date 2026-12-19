// ?perf instrumentation: frame-time distribution, long-task counting, a 1 Hz
// session log with tap-to-copy JSON export, and a GPU timer-query helper for
// per-pass timing. This module is dynamically imported from ui.ts only when
// the ?perf flag is present, so it costs nothing (no rAF, no observers, no
// DOM, not even bundle bytes on the critical path) in normal play.
//
// World integration (world.ts is wired separately): construct one
// GpuTimer from renderer.getContext(), bracket each pass with
// begin('shadow'|'mirror'|'wet'|'main')/end(), call poll() once per frame,
// and assign the timer to the monitor (window.rioPerf.gpu = timer) so the
// overlay and the exported log include per-pass GPU ms. Pass-disable A/B
// switches come from parsePerfParams(): ?noShadow ?noMirror ?noWet
// ?ratio=1.25 (fixed render-resolution override; world.ts wires it as an
// alias of ?resolution=, which wins if both are present).
//
// Draw/CPU totals: renderer.info resets every render() (autoReset), so
// reading it after the present blit reports 1 draw / 1 triangle — a lie
// about scene cost. World must snapshot renderer.info.render after EACH
// pass into DrawStatsTracker.recordPass(name, info.render) (beginFrame()
// first), and feed subsystem timings through CpuSectionTracker, then put
// tracker.snapshot()/stats() into PerfContext.drawCalls/triangles/
// passDraws/cpuStats. Until then the overlay/export label the present-
// pass numbers as lastPass*, never as scene totals.

export interface PerfFlags {
  enabled: boolean
  noShadow: boolean
  noMirror: boolean
  noWet: boolean
  /** Fixed render-resolution ratio override, clamped to [0.5, 2]. */
  ratio?: number
}

/** Parse ?perf and the pass-disable A/B switches from a query string. */
export function parsePerfParams(search: string = location.search): PerfFlags {
  const q = new URLSearchParams(search)
  // A flag explicitly set to 0/false is off: ?perf=0 must not enable the
  // monitor (and falsify an A/B run that thought it had disabled it).
  const on = (name: string) => {
    const value = q.get(name)
    return value !== null && value !== '0' && value.toLowerCase() !== 'false'
  }
  const raw = q.get('ratio')?.trim()
  // Empty ?ratio= is absent, not 0 (Number('') === 0 would clamp to 0.5
  // and silently pin resolution). 'full' mirrors ?resolution=full.
  const ratio = !raw ? NaN : raw === 'full' ? 2 : Number(raw)
  return {
    enabled: on('perf'),
    noShadow: on('noShadow'),
    noMirror: on('noMirror'),
    noWet: on('noWet'),
    ratio: Number.isFinite(ratio) ? Math.min(2, Math.max(0.5, ratio)) : undefined,
  }
}

/**
 * Pick ONE long-task entry type. Chrome emits both `longtask` and
 * `long-animation-frame` for the same jank, so observing both double
 * counts. LoAF is preferred (it is the frame the user felt); longtask is
 * the fallback where LoAF is unavailable.
 */
export function pickLongTaskEntryType(
  supported: readonly string[] | undefined,
): 'long-animation-frame' | 'longtask' | undefined {
  if (!supported) return undefined
  if (supported.includes('long-animation-frame')) return 'long-animation-frame'
  if (supported.includes('longtask')) return 'longtask'
  return undefined
}

export interface FrameSummary {
  frames: number
  p50: number
  p95: number
  p99: number
  worst: number
  /** Frames slower than 25 ms / 50 ms since construction (not windowed). */
  hitch25: number
  hitch50: number
  /** Gaps over 250 ms (tab switch, pause, load) excluded from percentiles. */
  gaps: number
}

/** Ring buffer of recent frame times with percentile/hitch accounting. */
export class FrameStats {
  private readonly ring: Float32Array
  private readonly scratch: Float32Array
  private head = 0
  private filled = 0
  private hitch25 = 0
  private hitch50 = 0
  private gaps = 0
  private windowSumMs = 0
  private totalFrames = 0
  private totalMs = 0

  constructor(capacity = 600) {
    this.ring = new Float32Array(capacity)
    this.scratch = new Float32Array(capacity)
  }

  push(ms: number) {
    if (!Number.isFinite(ms) || ms <= 0) return
    this.totalMs += ms
    if (ms > 250) {
      this.gaps++
      return
    }
    this.totalFrames++
    if (ms > 25) this.hitch25++
    if (ms > 50) this.hitch50++
    if (this.filled === this.ring.length) this.windowSumMs -= this.ring[this.head]
    this.windowSumMs += ms
    this.ring[this.head] = ms
    this.head = (this.head + 1) % this.ring.length
    if (this.filled < this.ring.length) this.filled++
  }

  /** Mean frame time over the percentile window, ms. */
  meanMs(): number {
    return this.filled ? this.windowSumMs / this.filled : 0
  }

  /**
   * Real frames per second over the percentile window: frames divided
   * by elapsed frame time. NOT 1000/p50 — with p50 16.7 ms and p95
   * 83 ms (A54 log, 2026-12-19) the median claims 60 fps while 44% of
   * frames hitch; frames/time tells the truth (~27 fps there).
   */
  fps(): number {
    return this.windowSumMs > 0 ? (this.filled * 1000) / this.windowSumMs : 0
  }

  /** Session fps: all accepted frames over all elapsed time incl. gaps. */
  sessionFps(): number {
    return this.totalMs > 0 ? (this.totalFrames * 1000) / this.totalMs : 0
  }

  get framesTotal(): number {
    return this.totalFrames
  }

  summary(): FrameSummary {
    // Typed-array copy+sort into a reused scratch: summary() runs at
    // 2 Hz for paint plus 1 Hz for the log, and the monitor must not
    // add GC pressure to the frames it is measuring.
    const sorted = this.scratch.subarray(0, this.filled)
    sorted.set(this.ring.subarray(0, this.filled))
    sorted.sort()
    const at = (p: number) =>
      sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0
    return {
      frames: this.filled,
      p50: at(0.5),
      p95: at(0.95),
      p99: at(0.99),
      worst: sorted.length ? sorted[sorted.length - 1] : 0,
      hitch25: this.hitch25,
      hitch50: this.hitch50,
      gaps: this.gaps,
    }
  }
}

interface TimerQueryExtension {
  TIME_ELAPSED_EXT: number
  GPU_DISJOINT_EXT: number
}

export interface GpuPassTiming {
  /** Most recent completed sample, ms. */
  last: number
  /** Mean over completed samples since construction/reset. */
  mean: number
  /** p95 / worst over the retained sample window (means hide spikes). */
  p95: number
  max: number
  samples: number
}

/**
 * Per-pass GPU timing via EXT_disjoint_timer_query_webgl2.
 *
 * The extension allows only ONE active TIME_ELAPSED query at a time, so
 * passes must be bracketed sequentially (shadow, then mirror, …) — which is
 * how the frame loop already runs them. begin() returns false when the
 * extension is absent or another query is still open; results are harvested
 * non-blockingly by poll() a few frames later, never by waiting.
 */
export class GpuTimer {
  /** Hard cap on unharvested queries; oldest are dropped beyond this. */
  static readonly MAX_PENDING = 64
  readonly available: boolean
  /** Why GPU timing is absent, for the export (null when available). */
  readonly unavailableReason: string | undefined
  private disposed = false
  private readonly gl: WebGL2RenderingContext
  private readonly ext: TimerQueryExtension | null
  private active: { name: string; query: WebGLQuery } | undefined
  private pending: { name: string; query: WebGLQuery }[] = []
  private readonly totals = new Map<
    string,
    { sum: number; last: number; samples: number; window: number[] }
  >()

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerQueryExtension | null
    this.available = !!this.ext
    this.unavailableReason = this.ext
      ? undefined
      : 'EXT_disjoint_timer_query_webgl2 not exposed by this browser/GPU (common on Mali/Android Chrome); use CPU sections + pass-disable A/B (?noShadow ?noMirror ?noWet) instead'
  }

  begin(name: string): boolean {
    if (!this.ext || this.disposed || this.active) return false
    const query = this.gl.createQuery()
    if (!query) return false
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, query)
    this.active = { name, query }
    return true
  }

  end() {
    if (!this.ext || !this.active) return
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT)
    this.pending.push(this.active)
    this.active = undefined
    // If results never become available (wedged driver, context loss
    // between begin and poll) the queue must not grow ~5/frame forever:
    // drop the oldest queries beyond the cap.
    while (this.pending.length > GpuTimer.MAX_PENDING)
      this.gl.deleteQuery(this.pending.shift()!.query)
  }

  /** Harvest finished queries; call once per frame. Never blocks. */
  poll() {
    if (!this.ext || this.disposed) return
    // Always read GPU_DISJOINT_EXT, even with nothing pending: reading it
    // is what clears the latch, so skipping the read while idle would
    // leave a stale disjoint event to discard the next healthy batch.
    // A disjoint event (context switch, clock change) invalidates every
    // outstanding result; drop them rather than recording garbage.
    if (this.gl.getParameter(this.ext.GPU_DISJOINT_EXT)) {
      for (const p of this.pending) this.gl.deleteQuery(p.query)
      this.pending = []
      return
    }
    const waiting: typeof this.pending = []
    for (const p of this.pending) {
      if (!this.gl.getQueryParameter(p.query, this.gl.QUERY_RESULT_AVAILABLE)) {
        waiting.push(p)
        continue
      }
      const ns = this.gl.getQueryParameter(p.query, this.gl.QUERY_RESULT) as number
      this.gl.deleteQuery(p.query)
      const ms = ns / 1e6
      const t = this.totals.get(p.name) ?? { sum: 0, last: 0, samples: 0, window: [] }
      t.sum += ms
      t.last = ms
      t.samples++
      t.window.push(ms)
      if (t.window.length > 600) t.window.splice(0, t.window.length - 600)
      this.totals.set(p.name, t)
    }
    this.pending = waiting
  }

  results(): Record<string, GpuPassTiming> {
    const out: Record<string, GpuPassTiming> = {}
    for (const [name, t] of this.totals) {
      const sorted = [...t.window].sort((a, b) => a - b)
      out[name] = {
        last: t.last,
        mean: t.samples ? t.sum / t.samples : 0,
        p95: sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(0.95 * sorted.length))] : 0,
        max: sorted.length ? sorted[sorted.length - 1] : 0,
        samples: t.samples,
      }
    }
    return out
  }

  reset() {
    this.totals.clear()
  }

  dispose() {
    // A disposed timer (context lost) must never accept new queries
    // against a restored context via a stale reference; world.ts
    // constructs a fresh GpuTimer on restore.
    this.disposed = true
    if (this.active) this.gl.deleteQuery(this.active.query)
    for (const p of this.pending) this.gl.deleteQuery(p.query)
    this.active = undefined
    this.pending = []
  }
}

/** Draw/triangle counts for one render pass (renderer.info.render shape). */
export interface PassDrawStats {
  calls: number
  triangles: number
  points?: number
  lines?: number
}

export interface FrameDrawStats {
  /** Totals across ALL passes of the frame (shadow+mirror+wet+main+present). */
  drawCalls: number
  triangles: number
  passes: Record<string, PassDrawStats>
}

/**
 * Accumulates per-pass renderer.info snapshots into frame totals.
 * renderer.info auto-resets on every render(), so the only honest
 * scene total is the sum of snapshots taken after each pass.
 */
export class DrawStatsTracker {
  private current: FrameDrawStats = { drawCalls: 0, triangles: 0, passes: {} }
  private last: FrameDrawStats = { drawCalls: 0, triangles: 0, passes: {} }

  beginFrame() {
    if (Object.keys(this.current.passes).length) this.last = this.current
    this.current = { drawCalls: 0, triangles: 0, passes: {} }
  }

  recordPass(name: string, render: PassDrawStats) {
    const prev = this.current.passes[name]
    const add = (a?: number, b?: number) => (a ?? 0) + (b ?? 0)
    this.current.passes[name] = {
      calls: add(prev?.calls, render.calls),
      triangles: add(prev?.triangles, render.triangles),
      points: add(prev?.points, render.points),
      lines: add(prev?.lines, render.lines),
    }
    this.current.drawCalls += render.calls
    this.current.triangles += render.triangles
  }

  /** Latest completed frame (or the in-progress one if none completed). */
  snapshot(): FrameDrawStats {
    const src = Object.keys(this.current.passes).length ? this.current : this.last
    return {
      drawCalls: src.drawCalls,
      triangles: src.triangles,
      passes: Object.fromEntries(
        Object.entries(src.passes).map(([k, v]) => [k, { ...v }]),
      ),
    }
  }
}

export interface CpuSectionStats {
  mean: number
  /** p95 over the retained sample window — where hitches live. */
  p95: number
  /** Worst sample in the retained window. */
  windowMax: number
  /** Worst sample since construction/reset (spikes must not age out). */
  max: number
  count: number
}

/**
 * Per-section CPU timing with distribution, not just means: a section
 * averaging 8 ms with p95 40 ms is the hitch source, and the mean
 * alone (the old export) hides exactly that.
 */
export class CpuSectionTracker {
  private readonly sections = new Map<
    string,
    { sum: number; count: number; max: number; window: number[] }
  >()

  mark(name: string, start: number) {
    this.add(name, performance.now() - start)
  }

  add(name: string, ms: number) {
    if (!Number.isFinite(ms) || ms < 0) return
    const t = this.sections.get(name) ?? { sum: 0, count: 0, max: 0, window: [] }
    t.sum += ms
    t.count++
    if (ms > t.max) t.max = ms
    t.window.push(ms)
    if (t.window.length > 600) t.window.splice(0, t.window.length - 600)
    this.sections.set(name, t)
  }

  stats(): Record<string, CpuSectionStats> | undefined {
    if (!this.sections.size) return undefined
    const out: Record<string, CpuSectionStats> = {}
    for (const [name, t] of this.sections) {
      const sorted = [...t.window].sort((a, b) => a - b)
      out[name] = {
        mean: t.count ? t.sum / t.count : 0,
        p95: sorted.length
          ? sorted[Math.min(sorted.length - 1, Math.floor(0.95 * sorted.length))]
          : 0,
        windowMax: sorted.length ? sorted[sorted.length - 1] : 0,
        max: t.max,
        count: t.count,
      }
    }
    return out
  }

  means(): Record<string, number> | undefined {
    const stats = this.stats()
    if (!stats) return undefined
    return Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, v.mean]))
  }

  /** Clear samples (e.g. per overlay window); session max is retained. */
  resetWindow() {
    for (const t of this.sections.values()) {
      t.sum = 0
      t.count = 0
      t.window = []
    }
  }
}

/** One hitch frame (>25 ms) with the state that plausibly caused it. */
export interface HitchRecord {
  /** Seconds since the monitor started. */
  t: number
  frameMs: number
  mode?: string
  speedKmh?: number
  drawCalls?: number
  triangles?: number
  /** CPU section with the largest recent max/mean at hitch time. */
  dominantCpu?: string
  dominantCpuMs?: number
  cpu?: Record<string, number>
  cpuStats?: Record<string, CpuSectionStats>
  longTasks: number
  longTaskMs: number
}

/** Snapshot of game/device state attached to each session-log entry. */
export interface PerfContext {
  mode?: string
  paused?: boolean
  speedKmh?: number
  /** Canvas drawing-buffer (presentation) size in device pixels. */
  buffer?: [number, number]
  /** Scene render-target size in device pixels (what FSR upscales). */
  renderBuffer?: [number, number]
  /** Canvas CSS size. */
  css?: [number, number]
  dpr?: number
  /** True dynamic render ratio (scene pixels per CSS pixel). */
  renderRatio?: number
  /** Presentation ratio (canvas pixels per CSS pixel). */
  outputRatio?: number
  fsrEnabled?: boolean
  geometries?: number
  textures?: number
  /** renderer.info after the present pass: the LAST pass only (the FSR
   *  blit, typically 1 draw), NOT scene draw calls. Named accordingly. */
  lastPassDrawCalls?: number
  lastPassTriangles?: number
  /** TRUE frame totals across all passes (DrawStatsTracker.snapshot()). */
  drawCalls?: number
  triangles?: number
  passDraws?: Record<string, PassDrawStats>
  /** World CPU subsystem means (ms) from its latest perf window. */
  cpu?: Record<string, number>
  /** World CPU subsystem distributions (CpuSectionTracker.stats()). */
  cpuStats?: Record<string, CpuSectionStats>
}

export interface PerfLogEntry extends FrameSummary {
  /** Seconds since the monitor started. */
  t: number
  longTasks: number
  longTaskMs: number
  /** Which single entry type longTasks counts (see pickLongTaskEntryType). */
  longTaskSource?: string
  context: PerfContext
  gpu?: Record<string, GpuPassTiming>
  cpu?: Record<string, number>
  cpuStats?: Record<string, CpuSectionStats>
  /** Real fps over this log interval: frames / elapsed seconds. */
  fps: number
  /** Hitches (>25 ms) that landed in this interval, and the worst one. */
  hitchesInInterval: number
  worstHitchMs?: number
  dominantHitchCpu?: string
}

/**
 * Owns the ?perf overlay, the rAF frame-time sampler, long-task observers
 * and the 1 Hz session log. Construct via startPerfMonitor() so the
 * disabled path allocates nothing.
 */
export class PerfMonitor {
  readonly flags: PerfFlags
  readonly stats = new FrameStats()
  /** World assigns its GpuTimer here so overlay/export include GPU ms. */
  gpu: GpuTimer | undefined
  private readonly context: () => PerfContext
  private readonly started = performance.now()
  private readonly log: PerfLogEntry[] = []
  private readonly cpuTracker = new CpuSectionTracker()
  private frameCount = 0
  private lastRecordFrameCount = 0
  private lastRecordAt = this.started
  private hitches: HitchRecord[] = []
  // Monotonic hitch total: hitches[] is capped/spliced, so an index into
  // it cannot measure an interval once the cap bites. Count separately
  // and track the interval's worst hitch incrementally.
  private hitchTotal = 0
  private hitchTotalAtLastRecord = 0
  private intervalWorstHitchMs: number | undefined
  private intervalDominantCpu: string | undefined
  private lastHitchContextAt = 0
  private lastHitchContext: PerfContext = {}
  private overlay: HTMLDivElement | undefined
  private raf = 0
  private lastFrame = 0
  private lastPaint = 0
  private lastLog = 0
  private longTasks = 0
  private longTaskMs = 0
  private longTaskSource: string | undefined
  private observers: PerformanceObserver[] = []
  private copyFeedbackUntil = 0
  private copyOk = false

  constructor(flags: PerfFlags, context: () => PerfContext = () => ({})) {
    this.flags = flags
    this.context = context
  }

  start() {
    if (this.raf) return
    Object.assign(window, { rioPerf: this })
    // Exactly one entry type: observing both double-counts the same jank.
    const type = pickLongTaskEntryType(
      'PerformanceObserver' in window ? PerformanceObserver.supportedEntryTypes : undefined,
    )
    if (type) this.observe(type)
    const tick = (now: number) => {
      this.raf = requestAnimationFrame(tick)
      if (this.lastFrame) {
        const dt = now - this.lastFrame
        this.stats.push(dt)
        this.frameCount++
        if (dt > 25 && dt <= 250) this.recordHitch(now, dt)
      }
      this.lastFrame = now
      if (now - this.lastLog >= 1000) {
        this.lastLog = now
        this.record(now)
      }
      if (now - this.lastPaint >= 500) {
        this.lastPaint = now
        this.paint(now)
      }
    }
    this.raf = requestAnimationFrame(tick)
  }

  stop() {
    cancelAnimationFrame(this.raf)
    this.raf = 0
    for (const o of this.observers) o.disconnect()
    this.observers = []
    this.overlay?.remove()
    this.overlay = undefined
  }

  /** CPU subsystem timing for world.ts: mark(name, performance.now()). */
  mark(name: string, start: number) {
    this.cpuTracker.mark(name, start)
  }

  private recordHitch(now: number, frameMs: number) {
    // Context is cheap but not free; reuse within 250 ms during hitch
    // storms (the A54 log had 263/600 frames hitching).
    if (now - this.lastHitchContextAt >= 250) {
      this.lastHitchContext = this.safeContext()
      this.lastHitchContextAt = now
    }
    const c = this.lastHitchContext
    const cpuStats = c.cpuStats ?? this.cpuTracker.stats()
    let dominantCpu: string | undefined
    let dominantCpuMs: number | undefined
    const rank = (name: string, ms: number) => {
      // 'frame' is the nested total containing every other section;
      // ranking it would always blame the whole frame, never a suspect.
      if (name === 'frame') return
      if (dominantCpuMs === undefined || ms > dominantCpuMs) {
        dominantCpu = name
        dominantCpuMs = ms
      }
    }
    // Rank by recent worst sample, not mean: the spike is the suspect.
    if (cpuStats) for (const [k, v] of Object.entries(cpuStats)) rank(k, v.windowMax)
    else if (c.cpu) for (const [k, v] of Object.entries(c.cpu)) rank(k, v)
    this.hitches.push({
      t: Math.round((now - this.started) / 100) / 10,
      frameMs: Math.round(frameMs * 10) / 10,
      mode: c.mode,
      speedKmh: c.speedKmh,
      drawCalls: c.drawCalls,
      triangles: c.triangles,
      dominantCpu,
      dominantCpuMs,
      cpu: c.cpu,
      cpuStats,
      longTasks: this.longTasks,
      longTaskMs: Math.round(this.longTaskMs),
    })
    if (this.hitches.length > 100) this.hitches.splice(0, this.hitches.length - 100)
    this.hitchTotal++
    if (this.intervalWorstHitchMs === undefined || frameMs > this.intervalWorstHitchMs) {
      this.intervalWorstHitchMs = Math.round(frameMs * 10) / 10
      this.intervalDominantCpu = dominantCpu
    }
  }

  private observe(type: 'long-animation-frame' | 'longtask') {
    try {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          this.longTasks++
          this.longTaskMs += entry.duration
        }
      })
      // No buffered backfill: entries from before the monitor started
      // (page load) would pollute the session counters permanently.
      observer.observe({ type, buffered: false })
      this.observers.push(observer)
      this.longTaskSource = type
    } catch {
      // Entry type advertised but rejected; long-task counts stay zero.
    }
  }

  private cpuMeans(): Record<string, number> | undefined {
    return this.cpuTracker.means()
  }

  private record(now: number) {
    this.gpu?.poll()
    const context = this.safeContext()
    const hitchesInInterval = this.hitchTotal - this.hitchTotalAtLastRecord
    const worstHitchMs = this.intervalWorstHitchMs
    const dominantHitchCpu = this.intervalDominantCpu
    const fps =
      now > this.lastRecordAt
        ? ((this.frameCount - this.lastRecordFrameCount) * 1000) / (now - this.lastRecordAt)
        : 0
    this.lastRecordFrameCount = this.frameCount
    this.lastRecordAt = now
    this.hitchTotalAtLastRecord = this.hitchTotal
    this.intervalWorstHitchMs = undefined
    this.intervalDominantCpu = undefined
    this.log.push({
      ...this.stats.summary(),
      t: Math.round((now - this.started) / 100) / 10,
      longTasks: this.longTasks,
      longTaskMs: Math.round(this.longTaskMs),
      longTaskSource: this.longTaskSource,
      context,
      gpu: this.gpu?.available ? this.gpu.results() : undefined,
      // World's CPU buckets ride in the context callback; mark() means
      // are the fallback for embedders that call mark() directly.
      cpu: context.cpu ?? this.cpuMeans(),
      cpuStats: context.cpuStats ?? this.cpuTracker.stats(),
      fps: Math.round(fps * 10) / 10,
      hitchesInInterval,
      worstHitchMs,
      dominantHitchCpu,
    })
    // One hour of 1 Hz entries is plenty for a thermal soak; drop oldest.
    if (this.log.length > 3600) this.log.splice(0, this.log.length - 3600)
  }

  private safeContext(): PerfContext {
    try {
      return this.context()
    } catch {
      return {}
    }
  }

  /** Full session export: flags, device, latest summary and the 1 Hz log. */
  exportJson(): string {
    const summary = this.stats.summary()
    const nav = navigator as Navigator & {
      deviceMemory?: number
      connection?: { effectiveType?: string; downlink?: number }
    }
    // Thermal proxy: p95 of the first vs last log minute. A rising
    // trend at constant scene = throttling, which is the A54 question
    // this log exists to answer.
    const minute = (entries: PerfLogEntry[]) =>
      entries.length ? entries.reduce((a, e) => a + e.p95, 0) / entries.length : undefined
    const firstMinute = minute(this.log.slice(0, 60))
    const lastMinute = minute(this.log.slice(-60))
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        userAgent: navigator.userAgent,
        device: {
          hardwareConcurrency: nav.hardwareConcurrency,
          deviceMemoryGB: nav.deviceMemory,
          connection: nav.connection?.effectiveType,
          downlinkMbps: nav.connection?.downlink,
          screen: [screen.width, screen.height],
          dpr: devicePixelRatio,
        },
        // Real fps: frames / elapsed. The old 1000/p50 claimed 60 fps
        // on a log where p95 was 83 ms and 44% of frames hitched.
        fpsApprox:
          Math.round(
            (this.frameCount * 10000) / Math.max(1, performance.now() - this.started),
          ) / 10,
        fpsWindow: Math.round(this.stats.fps() * 10) / 10,
        fpsSession: Math.round(this.stats.sessionFps() * 10) / 10,
        frameMeanMs: Math.round(this.stats.meanMs() * 10) / 10,
        thermalTrendP95:
          firstMinute !== undefined && lastMinute !== undefined
            ? {
                firstMinuteMs: Math.round(firstMinute * 10) / 10,
                lastMinuteMs: Math.round(lastMinute * 10) / 10,
                deltaMs: Math.round((lastMinute - firstMinute) * 10) / 10,
              }
            : undefined,
        flags: this.flags,
        gpuTimerAvailable: this.gpu?.available ?? null,
        gpuTimerNote: this.gpu
          ? (this.gpu.unavailableReason ?? null)
          : 'GpuTimer not attached yet (world chunk/context)',
        longTaskSource: this.longTaskSource ?? null,
        summary,
        // Latest context (scene size, true render ratio, world CPU
        // buckets) even if the first 1 Hz log entry has not landed yet.
        context: this.safeContext(),
        // Hitch attribution: worst recent hitches with dominant CPU
        // section, plus counts by suspect. Chronological, capped 100.
        hitches: this.hitches,
        hitchAttribution: Object.fromEntries(
          [...new Set(this.hitches.map((h) => h.dominantCpu ?? 'unknown'))].map((k) => [
            k,
            this.hitches.filter((h) => (h.dominantCpu ?? 'unknown') === k).length,
          ]),
        ),
        log: this.log,
      },
      null,
      1,
    )
  }

  private paint(now: number) {
    if (!this.overlay) {
      const overlay = document.createElement('div')
      overlay.id = 'rioPerf'
      overlay.title = 'Tap to copy the perf session log as JSON'
      overlay.style.cssText =
        'position:fixed;left:8px;top:8px;z-index:99;background:#000c;color:#0f0;' +
        'font:11px monospace;padding:6px 8px;white-space:pre;cursor:pointer;' +
        'max-width:min(92vw,420px);touch-action:manipulation'
      overlay.addEventListener('click', () => void this.copy())
      document.body.append(overlay)
      this.overlay = overlay
    }
    const s = this.stats.summary()
    const c = this.safeContext()
    // True render ratio from world; buffer/css is the presentation
    // ratio, which is not the number pixel-budget decisions need.
    const ratio = c.renderRatio !== undefined ? c.renderRatio.toFixed(2) : '?'
    const lines = [
      `fps ${this.stats.fps().toFixed(1)} (session ${this.stats.sessionFps().toFixed(1)}) frame mean ${this.stats.meanMs().toFixed(1)} p50 ${s.p50.toFixed(1)} p95 ${s.p95.toFixed(1)} p99 ${s.p99.toFixed(1)} worst ${s.worst.toFixed(0)}ms`,
      `hitch>25 ${s.hitch25} >50 ${s.hitch50} gaps ${s.gaps} ${this.longTaskSource === 'long-animation-frame' ? 'LoAF' : 'longtask'} ${this.longTasks} (${Math.round(this.longTaskMs)}ms)`,
      `${c.mode || 'loading'}${c.paused ? ' paused' : ''} ${Math.round(c.speedKmh ?? 0)}km/h renderRatio ${ratio} render ${c.renderBuffer?.join('x') ?? '?'} canvas ${c.buffer?.join('x') ?? '?'} dpr ${c.dpr ?? '?'}`,
    ]
    if (c.geometries !== undefined)
      lines.push(
        c.drawCalls !== undefined
          ? `geometries ${c.geometries} textures ${c.textures} draws ${c.drawCalls} tris ${c.triangles}` +
              (c.passDraws
                ? ' [' +
                  Object.entries(c.passDraws)
                    .sort()
                    .map(([k, v]) => `${k} ${v.calls}/${v.triangles}`)
                    .join(' ') +
                  ']'
                : '')
          : `geometries ${c.geometries} textures ${c.textures} lastPassDraws ${c.lastPassDrawCalls} tris ${c.lastPassTriangles} (present only — wire DrawStatsTracker)`,
      )
    const cpuStats = c.cpuStats ?? this.cpuTracker.stats()
    const cpu = c.cpu ?? this.cpuMeans()
    if (cpuStats)
      lines.push(
        Object.entries(cpuStats)
          .sort()
          .map(([k, v]) => `${k} ${v.mean.toFixed(2)}/p95 ${v.p95.toFixed(1)}/max ${v.max.toFixed(1)}ms`)
          .join(' '),
      )
    else if (cpu)
      lines.push(
        Object.entries(cpu)
          .sort()
          .map(([k, v]) => `${k} ${v.toFixed(2)}ms`)
          .join(' '),
      )
    if (this.gpu) {
      const gpu = this.gpu.results()
      lines.push(
        this.gpu.available
          ? 'gpu ' +
              (Object.entries(gpu)
                .sort()
                .map(
                  ([k, v]) =>
                    `${k} ${v.last.toFixed(2)}/mean ${v.mean.toFixed(2)}/p95 ${v.p95.toFixed(1)}ms×${v.samples}`,
                )
                .join(' ') || 'waiting')
          : 'gpu timer unavailable',
      )
    }
    const off = [
      this.flags.noShadow && 'noShadow',
      this.flags.noMirror && 'noMirror',
      this.flags.noWet && 'noWet',
      this.flags.ratio !== undefined && `ratio=${this.flags.ratio}`,
    ].filter(Boolean)
    lines.push(
      now < this.copyFeedbackUntil
        ? this.copyOk
          ? 'copied session JSON ✓'
          : 'copy FAILED — JSON logged to console (rioPerf.exportJson())'
        : `tap to copy log${off.length ? ' · ' + off.join(' ') : ''}`,
    )
    this.overlay.textContent = lines.join('\n')
  }

  private async copy() {
    const text = this.exportJson()
    let ok = false
    try {
      await navigator.clipboard.writeText(text)
      ok = true
    } catch {
      // Clipboard API needs a secure context + permission; fall back to a
      // temporary textarea + execCommand, which still works on http LAN.
      // execCommand reports success as its return value — honour it
      // instead of claiming "copied" unconditionally.
      try {
        const area = document.createElement('textarea')
        area.value = text
        area.style.cssText = 'position:fixed;opacity:0'
        document.body.append(area)
        area.select()
        ok = document.execCommand('copy')
        area.remove()
      } catch {
        ok = false
      }
    }
    if (!ok) console.log('rioPerf session JSON (copy failed):\n' + text)
    this.copyOk = ok
    this.copyFeedbackUntil = performance.now() + 3000
    this.paint(performance.now())
  }
}

/**
 * Start the monitor iff ?perf is present; returns undefined (and allocates
 * nothing beyond one URLSearchParams parse) otherwise.
 */
export function startPerfMonitor(
  context: () => PerfContext = () => ({}),
): PerfMonitor | undefined {
  const flags = parsePerfParams()
  if (!flags.enabled) return undefined
  const monitor = new PerfMonitor(flags, context)
  monitor.start()
  return monitor
}
