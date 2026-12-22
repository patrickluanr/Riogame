// A cache per auxiliary camera. A cold target must be populated before
// presentation. Warm targets keep their own projection until recaptured.
export const Shadow = 1
export const Mirror = 2
export const Wet = 4

export interface CaptureInput {
  now: number
  moved: boolean
  streamed: boolean
  animated: boolean
  jump: boolean
  sun: boolean
  shadowMoved: boolean
  mirror: boolean
  mirrorInterval: number
  wet: boolean
  slow: boolean
}

export class CapturePlan {
  private cold = Shadow | Mirror | Wet
  private changed = 0
  private waiting = 0
  private shadowAt = -Infinity
  private mirrorAt = -Infinity
  private wetAt = -Infinity

  invalidate(mask = Shadow | Mirror | Wet) {
    this.cold |= mask
  }

  next(f: CaptureInput) {
    const enabled = (f.sun ? Shadow : 0) | (f.mirror ? Mirror : 0) | (f.wet ? Wet : 0)
    if (f.jump) this.invalidate()
    this.cold |= (Shadow | Mirror | Wet) & ~enabled
    if (f.streamed) this.changed |= Shadow | Mirror | Wet
    if (f.moved) this.changed |= Mirror | Wet

    const shadowAge = f.now - this.shadowAt
    const wetAge = f.now - this.wetAt
    let due = this.cold & enabled
    if (f.sun && (f.shadowMoved || (this.changed & Shadow && shadowAge >= 350))) due |= Shadow
    if (f.mirror && this.changed & Mirror && f.now - this.mirrorAt >= f.mirrorInterval) due |= Mirror
    if (f.wet && ((this.changed & Wet && wetAge >= (f.slow ? 250 : 85)) || (f.animated && wetAge >= 500)))
      due |= Wet

    // Keep a deferred pass even if movement stopped on the busy frame.
    // Drain the prior round first, so very slow frames can't starve water.
    this.waiting &= enabled
    let run = due & this.cold
    if (!run) {
      const queue = this.waiting || due
      run = queue & -queue
    }
    this.waiting = (this.waiting || due) & ~run
    this.cold &= ~run
    this.changed &= ~run
    if (run & Shadow) this.shadowAt = f.now
    if (run & Mirror) this.mirrorAt = f.now
    if (run & Wet) this.wetAt = f.now
    return run
  }
}
