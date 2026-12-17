// Synthesized flight audio: engine, prop, wind, stall horn and impacts.
// Zero assets; the context is created on the first user gesture only.
export class FlightAudio {
  private ctx?: AudioContext
  private master?: GainNode
  private engineGain?: GainNode
  private engineFilter?: BiquadFilterNode
  private osc: OscillatorNode[] = []
  private windGain?: GainNode
  private windFilter?: BiquadFilterNode
  private hornGain?: GainNode
  private muted = false
  private lastState = ''
  constructor() {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
    const unlock = () => this.start()
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyM') {
        this.muted = !this.muted
        if (this.master && this.ctx)
          this.master.gain.setTargetAtTime(this.muted ? 0 : 0.9, this.ctx.currentTime, 0.05)
      }
      unlock()
    })
  }
  private noiseBuffer(ctx: AudioContext) {
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    let seed = 763912
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 48271) % 2147483647
      data[i] = seed / 1073741824 - 1
    }
    return buffer
  }
  private start() {
    if (this.ctx) {
      void this.ctx.resume()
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
    this.master.gain.value = this.muted ? 0 : 0.9
    this.master.connect(comp)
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
    this.osc.push(lfo)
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
      this.osc.push(o)
      ;(o as OscillatorNode & { mult?: number }).mult = mult
    }
    am.connect(this.engineFilter)
    this.engineFilter.connect(this.engineGain)
    this.engineGain.connect(this.master)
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
    this.windGain.connect(this.master)
    windSrc.start()
    // Stall horn: buzzing square wave, gain driven by stall depth.
    const horn = ctx.createOscillator()
    horn.type = 'square'
    horn.frequency.value = 740
    this.hornGain = ctx.createGain()
    this.hornGain.gain.value = 0
    horn.connect(this.hornGain)
    this.hornGain.connect(this.master)
    horn.start()
  }
  private burst(dur: number, from: number, to: number, gain: number, type: BiquadFilterType = 'lowpass') {
    if (!this.ctx || !this.master) return
    const ctx = this.ctx,
      t = ctx.currentTime
    const src = ctx.createBufferSource()
    src.buffer = this.noiseBuffer(ctx)
    const f = ctx.createBiquadFilter()
    f.type = type
    f.frequency.setValueAtTime(from, t)
    f.frequency.exponentialRampToValueAtTime(Math.max(40, to), t + dur)
    const g = ctx.createGain()
    g.gain.setValueAtTime(gain, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + dur)
    src.connect(f)
    f.connect(g)
    g.connect(this.master)
    src.start(t, (t % 1) * 0.5)
    src.stop(t + dur + 0.05)
  }
  update(throttle: number, speed: number, stall: number, state: string, active: boolean) {
    if (!this.ctx) return
    const t = this.ctx.currentTime,
      tc = 0.06
    const flying = active && state !== 'crashed' && state !== 'ditched'
    const rpm = flying ? 650 + throttle * 2050 : 0
    const fire = rpm / 30
    for (const o of this.osc) {
      const mult = (o as OscillatorNode & { mult?: number }).mult
      if (mult) o.frequency.setTargetAtTime(Math.max(20, fire * mult), t, tc)
      else o.frequency.setTargetAtTime(Math.max(5, rpm / 30), t, tc)
    }
    this.engineGain?.gain.setTargetAtTime(flying ? 0.05 + throttle * 0.16 : 0, t, tc)
    this.engineFilter?.frequency.setTargetAtTime(400 + throttle * 1500, t, tc)
    const wind = active ? Math.min(0.22, (speed / 95) ** 2 * 0.22) : 0
    this.windGain?.gain.setTargetAtTime(state === 'crashed' ? 0 : wind, t, tc)
    this.windFilter?.frequency.setTargetAtTime(400 + speed * 22, t, tc)
    this.hornGain?.gain.setTargetAtTime(active && state === 'air' ? stall * 0.045 : 0, t, 0.03)
    if (state !== this.lastState) {
      if (state === 'crashed') this.burst(0.9, 3800, 110, 0.55)
      else if (state === 'ditched') this.burst(1.2, 1400, 350, 0.3, 'bandpass')
      else if (state === 'ground' && this.lastState === 'air') this.burst(0.18, 500, 120, 0.18)
      this.lastState = state
    }
  }
}
