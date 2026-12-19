// Fixed 1x rendering: one scene pixel and one canvas pixel per CSS
// pixel, regardless of devicePixelRatio, touch, window size, or frame
// cadence. This is the user-selected quality/performance point; there
// is deliberately no dynamic scaling and no megapixel cap quietly
// changing the image. ?resolution= (or ?ratio=) remains an explicit
// A/B override and sets render and output to the same ratio, so the
// present pass stays a 1:1 blit at every setting.
//
// The class shape is retained for world.ts/perf telemetry. configure,
// rebudget, reset, and sample are intentionally no-ops: DPR changes,
// resizes, and slow frames must never reallocate buffers at a new
// ratio or alter graphics mid-session.
export const DEFAULT_RENDER_RATIO = 1
// Retained exports for older imports/tests; no longer policy inputs.
export const MAX_RENDER_PIXELS = 2_200_000
export const MIN_RENDER_RATIO = 0.75

export class RenderResolution {
  readonly ratio: number
  readonly output: number

  constructor(fixed?: number) {
    const ratio =
      fixed !== undefined && Number.isFinite(fixed) && fixed >= 0.5 && fixed <= 2
        ? fixed
        : DEFAULT_RENDER_RATIO
    this.ratio = ratio
    this.output = ratio
  }

  configure(
    _deviceRatio: number,
    _touch: boolean,
    _software: boolean,
    _cssWidth = 0,
    _cssHeight = 0,
  ) {}

  rebudget(_cssWidth: number, _cssHeight: number) {}

  reset() {}

  sample(_now: number, _continuous: boolean) {
    return false
  }
}
