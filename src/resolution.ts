// Pick a fixed scene and canvas ratio at resize or graphics changes. Never
// lower it in response to frame rate. Manual overrides also allow supersampling.
export function displayScale(dpr: number, quality: boolean, manual: number) {
  return manual || (quality && Number.isFinite(dpr) ? Math.min(2, Math.max(1, dpr)) : 1)
}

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
