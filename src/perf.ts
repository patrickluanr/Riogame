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

  constructor(capacity = 600) {
    this.ring = new Float32Array(capacity)
    this.scratch = new Float32Array(capacity)
  }

  push(ms: number) {
    if (!Number.isFinite(ms) || ms <= 0) return
    if (ms > 250) {
      this.gaps++
      return
    }
    if (ms > 25) this.hitch25++
    if (ms > 50) this.hitch50++
    this.ring[this.head] = ms
    this.head = (this.head + 1) % this.ring.length
    if (this.filled < this.ring.length) this.filled++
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
  private disposed = false
  private readonly gl: WebGL2RenderingContext
  private readonly ext: TimerQueryExtension | null
  private active: { name: string; query: WebGLQuery } | undefined
  private pending: { name: string; query: WebGLQuery }[] = []
  private readonly totals = new Map<string, { sum: number; last: number; samples: number }>()

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerQueryExtension | null
    this.available = !!this.ext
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
      const t = this.totals.get(p.name) ?? { sum: 0, last: 0, samples: 0 }
      t.sum += ms
      t.last = ms
      t.samples++
      this.totals.set(p.name, t)
    }
    this.pending = waiting
  }

  results(): Record<string, GpuPassTiming> {
    const out: Record<string, GpuPassTiming> = {}
    for (const [name, t] of this.totals)
      out[name] = { last: t.last, mean: t.samples ? t.sum / t.samples : 0, samples: t.samples }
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
  /** World CPU subsystem means (ms) from its latest perf window. */
  cpu?: Record<string, number>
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
  private readonly cpuTotals = new Map<string, { sum: number; count: number }>()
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
      if (this.lastFrame) this.stats.push(now - this.lastFrame)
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
    const t = this.cpuTotals.get(name) ?? { sum: 0, count: 0 }
    t.sum += performance.now() - start
    t.count++
    this.cpuTotals.set(name, t)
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
    if (!this.cpuTotals.size) return undefined
    const out: Record<string, number> = {}
    for (const [name, t] of this.cpuTotals) out[name] = t.count ? t.sum / t.count : 0
    return out
  }

  private record(now: number) {
    this.gpu?.poll()
    const context = this.safeContext()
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
        fpsApprox: summary.p50 ? Math.round(1000 / summary.p50) : undefined,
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
        longTaskSource: this.longTaskSource ?? null,
        summary,
        // Latest context (scene size, true render ratio, world CPU
        // buckets) even if the first 1 Hz log entry has not landed yet.
        context: this.safeContext(),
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
      `frame p50 ${s.p50.toFixed(1)} p95 ${s.p95.toFixed(1)} p99 ${s.p99.toFixed(1)} worst ${s.worst.toFixed(0)}ms`,
      `hitch>25 ${s.hitch25} >50 ${s.hitch50} gaps ${s.gaps} ${this.longTaskSource === 'long-animation-frame' ? 'LoAF' : 'longtask'} ${this.longTasks} (${Math.round(this.longTaskMs)}ms)`,
      `${c.mode || 'loading'}${c.paused ? ' paused' : ''} ${Math.round(c.speedKmh ?? 0)}km/h renderRatio ${ratio} render ${c.renderBuffer?.join('x') ?? '?'} canvas ${c.buffer?.join('x') ?? '?'} dpr ${c.dpr ?? '?'}`,
    ]
    if (c.geometries !== undefined)
      lines.push(
        `geometries ${c.geometries} textures ${c.textures} lastPassDraws ${c.lastPassDrawCalls} tris ${c.lastPassTriangles}`,
      )
    const cpu = c.cpu ?? this.cpuMeans()
    if (cpu)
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
                .map(([k, v]) => `${k} ${v.last.toFixed(2)}/${v.mean.toFixed(2)}ms×${v.samples}`)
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
