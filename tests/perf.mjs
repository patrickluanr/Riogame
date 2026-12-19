import assert from 'node:assert/strict'
import test from 'node:test'
import { FrameStats, GpuTimer, parsePerfParams, pickLongTaskEntryType } from '../src/perf.ts'
import { RenderResolution } from '../src/resolution.ts'

test('parsePerfParams: flags, ratio clamping and dead-flag removal', () => {
  assert.deepEqual(parsePerfParams(''), {
    enabled: false,
    noShadow: false,
    noMirror: false,
    noWet: false,
    ratio: undefined,
  })
  const flags = parsePerfParams('?perf&noShadow&noMirror=1&ratio=1.25')
  assert.equal(flags.enabled, true)
  assert.equal(flags.noShadow, true)
  assert.equal(flags.noMirror, true)
  assert.equal(flags.noWet, false)
  assert.equal(flags.ratio, 1.25)
  // ?noPreserve was removed (preserveDrawingBuffer is always off now);
  // it must not reappear as a parsed-but-unconsumed flag.
  assert.equal('noPreserve' in parsePerfParams('?perf&noPreserve'), false)
})

test('parsePerfParams: explicit 0/false disables, empty ratio is absent', () => {
  assert.equal(parsePerfParams('?perf=0').enabled, false)
  assert.equal(parsePerfParams('?perf=false').enabled, false)
  assert.equal(parsePerfParams('?perf&noShadow=0').noShadow, false)
  // Number('') === 0 would clamp to 0.5 and silently pin resolution.
  assert.equal(parsePerfParams('?perf&ratio=').ratio, undefined)
  assert.equal(parsePerfParams('?perf&ratio=%20').ratio, undefined)
  assert.equal(parsePerfParams('?perf&ratio=banana').ratio, undefined)
  assert.equal(parsePerfParams('?perf&ratio=full').ratio, 2)
  assert.equal(parsePerfParams('?perf&ratio=9').ratio, 2)
  assert.equal(parsePerfParams('?perf&ratio=0.1').ratio, 0.5)
})

test('pickLongTaskEntryType picks exactly one source', () => {
  // Both present (Chrome): LoAF only, never both (double counting).
  assert.equal(
    pickLongTaskEntryType(['longtask', 'long-animation-frame']),
    'long-animation-frame',
  )
  assert.equal(pickLongTaskEntryType(['longtask']), 'longtask')
  assert.equal(pickLongTaskEntryType(['measure']), undefined)
  assert.equal(pickLongTaskEntryType(undefined), undefined)
})

test('FrameStats percentiles, hitches and gap exclusion', () => {
  const stats = new FrameStats(10)
  for (const ms of [10, 10, 10, 10, 10, 10, 10, 10, 30, 60]) stats.push(ms)
  stats.push(1000) // tab switch: gap, excluded from percentiles
  stats.push(Number.NaN)
  stats.push(0)
  const summary = stats.summary()
  assert.equal(summary.frames, 10)
  assert.equal(summary.p50, 10)
  assert.equal(summary.worst, 60)
  assert.equal(summary.hitch25, 2)
  assert.equal(summary.hitch50, 1)
  assert.equal(summary.gaps, 1)
  // Ring wraps: oldest frames leave the percentile window, hitches stay.
  for (let i = 0; i < 10; i++) stats.push(16)
  const wrapped = stats.summary()
  assert.equal(wrapped.frames, 10)
  assert.equal(wrapped.worst, 16)
  assert.equal(wrapped.hitch25, 2)
  assert.deepEqual(new FrameStats().summary(), {
    frames: 0,
    p50: 0,
    p95: 0,
    p99: 0,
    worst: 0,
    hitch25: 0,
    hitch50: 0,
    gaps: 0,
  })
})

// Minimal WebGL2 stand-in: records deletions, latches the disjoint flag
// until read (as the real extension does), results always available.
function fakeGl() {
  return {
    QUERY_RESULT_AVAILABLE: 1,
    QUERY_RESULT: 2,
    deleted: 0,
    disjointReads: 0,
    disjointLatched: false,
    getExtension: () => ({ TIME_ELAPSED_EXT: 10, GPU_DISJOINT_EXT: 11 }),
    createQuery: () => ({}),
    beginQuery() {},
    endQuery() {},
    deleteQuery() {
      this.deleted++
    },
    getParameter() {
      this.disjointReads++
      const latched = this.disjointLatched
      this.disjointLatched = false // reading clears the latch
      return latched
    },
    getQueryParameter(_query, pname) {
      return pname === this.QUERY_RESULT_AVAILABLE ? true : 2_000_000 // 2 ms
    },
  }
}

test('GpuTimer caps the pending queue, dropping oldest', () => {
  const gl = fakeGl()
  const timer = new GpuTimer(gl)
  assert.equal(timer.available, true)
  for (let i = 0; i < GpuTimer.MAX_PENDING + 6; i++) {
    assert.equal(timer.begin('main'), true)
    timer.end()
  }
  // 6 oldest dropped (deleted) instead of queueing without bound when
  // results never become available.
  assert.equal(gl.deleted, 6)
  timer.poll()
  assert.equal(timer.results().main.samples, GpuTimer.MAX_PENDING)
  assert.equal(timer.results().main.mean, 2)
})

test('GpuTimer reads/clears disjoint even with nothing pending', () => {
  const gl = fakeGl()
  const timer = new GpuTimer(gl)
  gl.disjointLatched = true // disjoint event during an idle period
  timer.poll() // must read (and clear) the latch despite empty queue
  assert.equal(gl.disjointReads, 1)
  // The next healthy batch is therefore not discarded as disjoint.
  timer.begin('main')
  timer.end()
  timer.poll()
  assert.equal(timer.results().main.samples, 1)
  // A disjoint event with pending queries drops them all.
  timer.begin('shadow')
  timer.end()
  gl.disjointLatched = true
  timer.poll()
  assert.equal(timer.results().shadow, undefined)
})

test('GpuTimer dispose rejects new queries (context-loss safety)', () => {
  const gl = fakeGl()
  const timer = new GpuTimer(gl)
  timer.begin('main')
  timer.dispose()
  assert.equal(timer.begin('main'), false)
  timer.poll() // no throw, no harvest from a dead context
  assert.deepEqual(timer.results(), {})
})


test('RenderResolution defaults to fixed 1x render and output', () => {
  const resolution = new RenderResolution()
  // A54-class CSS viewport at high DPR, touch, and a huge desktop all
  // stay at one render/output pixel per CSS pixel.
  for (const [dpr, touch, software, w, h] of [
    [2.625, true, false, 412, 915],
    [3, true, false, 412, 915],
    [2, false, false, 3840, 2160],
    [2, true, true, 412, 915],
  ]) {
    resolution.configure(dpr, touch, software, w, h)
    resolution.rebudget(w * 2, h * 2)
    assert.equal(resolution.ratio, 1)
    assert.equal(resolution.output, 1)
  }
  // Slow/fast frame cadence can never trigger dynamic scaling.
  for (let i = 0; i < 1000; i++) assert.equal(resolution.sample(i * 33, true), false)
  for (let i = 0; i < 1000; i++) assert.equal(resolution.sample(i * 8, true), false)
  assert.equal(resolution.ratio, 1)
  assert.equal(resolution.output, 1)
})

test('RenderResolution override is explicit and keeps render/output equal', () => {
  for (const fixed of [0.5, 0.75, 1.25, 2]) {
    const resolution = new RenderResolution(fixed)
    resolution.configure(3, true, false, 412, 915)
    assert.equal(resolution.ratio, fixed)
    assert.equal(resolution.output, fixed)
    assert.equal(resolution.sample(1000, true), false)
  }
  // Invalid overrides fall back to the 1x default, never DPR.
  for (const fixed of [undefined, Number.NaN, 0, 0.49, 2.01]) {
    const resolution = new RenderResolution(fixed)
    resolution.configure(3, true, false, 412, 915)
    assert.equal(resolution.ratio, 1)
    assert.equal(resolution.output, 1)
  }
})
