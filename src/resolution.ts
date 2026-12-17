// Render cadence is a practical fallback across browser GPU implementations.
// Require a sustained pattern so a few tile uploads cannot change resolution.
export class RenderResolution {
  ratio = 1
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

  configure(deviceRatio: number, touch: boolean, software: boolean) {
    const native = Math.min(deviceRatio || 1, 2)
    this.maximum = this.fixed ? Math.min(native, this.fixed) : software ? Math.min(native, 1) : native
    this.minimum = this.fixed || software ? this.maximum : Math.min(1, native)
    this.ratio = touch && !this.fixed ? Math.min(1.25, this.maximum) : this.maximum
    this.reset()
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
