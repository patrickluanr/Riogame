// Render cadence is a practical fallback across browser GPU implementations.
// Require a sustained pattern so a few tile uploads cannot change resolution.
//
// Pixel budget: the dynamic render ratio may drop to a 0.75 floor under
// sustained load (the FSR upscale in fsr.ts hides the softness), and the
// maximum *render* ratio is capped by total pixels (~2.2 Mpx) as well
// as by DPR, so a large desktop window or a high-DPR phone cannot
// allocate an unbounded scene framebuffer. The cap applies to rendering
// only: `output`, the ratio the canvas is presented at, stays at the
// native ratio (DPR capped at 2), so a 4K window still presents at 1:1
// and the scene is upscaled to it instead of the canvas itself being
// downscaled and CSS-stretched.
export const MAX_RENDER_PIXELS = 2_200_000
export const MIN_RENDER_RATIO = 0.75

export class RenderResolution {
  ratio = 1
  // Presentation ratio (canvas pixels per CSS pixel): the native ratio
  // (DPR capped at 2), independent of the render pixel budget. Dynamic
  // scaling only ever renders at or below presentation.
  output = 1
  private maximum = 1
  private minimum = 1
  private lastFrame: number | undefined
  private sampled = 0
  private slow = 0
  private fast = 0
  private windowStart = 0
  private recovered = 0

  private readonly fixed?: number

  constructor(fixed?: number) {
    this.fixed = fixed
  }

  private native = 1
  private software = false

  configure(deviceRatio: number, touch: boolean, software: boolean, cssWidth = 0, cssHeight = 0) {
    this.native = Math.min(deviceRatio || 1, 2)
    this.software = software
    this.budget(cssWidth, cssHeight)
    this.ratio = touch && !this.fixed ? Math.min(1.25, this.maximum) : this.maximum
    this.reset()
  }

  // Re-apply the pixel budget after a window resize without resetting
  // the dynamic ratio the sampler has converged to.
  rebudget(cssWidth: number, cssHeight: number) {
    this.budget(cssWidth, cssHeight)
    this.ratio = Math.min(Math.max(this.ratio, this.minimum), this.maximum)
  }

  private budget(cssWidth: number, cssHeight: number) {
    // Megapixel cap on the render ratio: ratio at which
    // cssWidth*cssHeight*ratio^2 hits the budget. Unknown size (tests,
    // pre-layout) means no cap.
    const area = cssWidth * cssHeight
    const pixelCap = area > 0 ? Math.sqrt(MAX_RENDER_PIXELS / area) : Infinity
    const budget = Math.min(this.native, pixelCap)
    this.maximum = this.fixed
      ? Math.min(budget, this.fixed)
      : this.software
        ? Math.min(budget, 1)
        : budget
    // Presentation is native (DPR capped at 2 in configure), never
    // pixel-capped: ?resolution=0.75 and a capped 4K window both
    // present at full size and let FSR upscale the scene to it.
    // Software rendering keeps presentation at 1 to bound the
    // present-pass cost where there is no GPU to absorb it.
    this.output = this.software ? Math.min(this.native, 1) : this.native
    if (this.fixed || this.software) {
      this.minimum = this.maximum
    } else {
      this.minimum = Math.min(MIN_RENDER_RATIO, this.maximum)
      // When the pixel cap itself sits at/below the floor (4K window:
      // maximum ~0.52), floor == maximum would disable dynamic scaling
      // exactly where a thermally limited window needs it. Halve the
      // maximum instead so a real dynamic range always exists.
      if (this.minimum >= this.maximum) this.minimum = this.maximum / 2
    }
  }

  reset() {
    this.lastFrame = undefined
    this.sampled = this.slow = this.fast = this.recovered = 0
  }

  // Call only for consecutive full scene frames. Idle water frames, pauses
  // and gaps after returning to a tab do not describe rendering throughput.
  sample(now: number, continuous: boolean) {
    if (this.maximum === this.minimum) return false
    const previous = this.lastFrame
    if (!continuous || previous === undefined || now <= previous || now - previous > 200) {
      this.reset()
      this.lastFrame = continuous ? now : undefined
      this.windowStart = now
      return false
    }
    this.lastFrame = now
    const elapsed = now - previous
    this.sampled++
    if (elapsed > 23) this.slow++
    if (elapsed < 18.8) this.fast++

    if (now - this.windowStart < 1100 || this.sampled < 12) return false
    const before = this.ratio
    if (this.slow / this.sampled > 0.62) {
      this.ratio = Math.max(this.minimum, this.ratio - 0.25)
      this.recovered = 0
    } else if (this.fast / this.sampled > 0.9) {
      if (++this.recovered >= 4) {
        this.ratio = Math.min(this.maximum, this.ratio + 0.25)
        this.recovered = 0
      }
    } else {
      this.recovered = 0
    }
    this.windowStart = now
    this.sampled = this.slow = this.fast = 0
    return this.ratio !== before
  }
}
