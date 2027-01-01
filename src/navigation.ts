import * as T from 'three'
import { Ground } from './ground'
import { Avenue } from './avenue'
import { City } from './city'
export type View = { x: number; z: number; y: number; bearing: number; tilt: number; distance: number }
export type Place = View & {
  name: string
  area: string
  icon: string
  anchor?: [number, number, number]
  short?: string
}
export const start: View = { x: 28030, z: 3180, y: 118, bearing: -58, tilt: 15, distance: 2780 }
export const destinations: Place[] = [
  { name: 'Sugarloaf Mountain', area: 'Urca', icon: 'mountain', ...start, anchor: [29020, 3108, 396] },
  {
    name: 'Christ the Redeemer',
    area: 'Corcovado',
    icon: 'landmark',
    x: 23480,
    z: 3315,
    y: 712,
    bearing: -96,
    tilt: 10,
    distance: 168,
    anchor: [23480, 3315, 740],
  },
  {
    name: 'Copacabana',
    area: 'South Zone',
    icon: 'umbrella',
    x: 26400,
    z: 5450,
    y: 14,
    bearing: 24,
    tilt: 22,
    distance: 2700,
  },
  {
    name: 'Botafogo',
    area: 'South Zone',
    icon: 'sailboat',
    x: 26400,
    z: 2340,
    y: 55,
    bearing: -135,
    tilt: 18,
    distance: 1930,
  },
  {
    name: 'Ipanema',
    area: 'South Zone',
    icon: 'umbrella',
    x: 24090,
    z: 6930,
    y: 32,
    bearing: -69,
    tilt: 17,
    distance: 2160,
  },
  {
    name: 'Rodrigo de Freitas Lagoon',
    area: 'Lagoa',
    short: 'Lagoa',
    icon: 'waves',
    x: 23315,
    z: 5625,
    y: 4,
    bearing: -13,
    tilt: 23,
    distance: 2950,
  },
  {
    name: 'Centro',
    area: 'Downtown Rio',
    icon: 'building-2',
    x: 27176,
    z: -1393,
    y: 60,
    bearing: -118,
    tilt: 21,
    distance: 2080,
  },
  {
    name: 'Tijuca National Park',
    area: 'Tijuca Massif',
    icon: 'trees',
    x: 15671,
    z: 2345,
    y: 840,
    bearing: 113,
    tilt: 18,
    distance: 3420,
  },
  {
    name: 'Maracanã Stadium',
    area: 'Maracanã',
    icon: 'circle-dot',
    x: 21509,
    z: -1108,
    y: 30,
    bearing: 74,
    tilt: 34,
    distance: 1010,
  },
  {
    name: 'Pedra da Gávea',
    area: 'São Conrado',
    icon: 'mountain',
    x: 15983,
    z: 8437,
    y: 630,
    bearing: 45,
    tilt: 16,
    distance: 2390,
  },
  {
    name: 'Barra da Tijuca',
    area: 'West Zone',
    icon: 'umbrella',
    x: 7560,
    z: 9672,
    y: 18,
    bearing: 64,
    tilt: 23,
    distance: 3540,
  },
  {
    name: 'Pedra Branca',
    area: 'West Zone',
    icon: 'mountain',
    x: -3408,
    z: 781,
    y: 866,
    bearing: 73,
    tilt: 22,
    distance: 4460,
  },
  {
    name: 'Recreio dos Bandeirantes',
    area: 'West Zone',
    icon: 'umbrella',
    x: -3436,
    z: 12211,
    y: 35,
    bearing: -50,
    tilt: 21,
    distance: 2700,
  },
  {
    name: 'Santa Cruz',
    area: 'West Zone',
    icon: 'building-2',
    x: -25046,
    z: -843,
    y: 30,
    bearing: 128,
    tilt: 28,
    distance: 4250,
  },
  {
    name: 'Campo Grande',
    area: 'West Zone',
    icon: 'building-2',
    x: -11901,
    z: -2381,
    y: 31,
    bearing: -22,
    tilt: 27,
    distance: 3760,
  },
  {
    name: 'Rio–Niterói Bridge',
    area: 'Guanabara Bay',
    icon: 'route',
    x: 29586,
    z: -5507,
    y: 50,
    bearing: -108,
    tilt: 14,
    distance: 3100,
  },
]
const actions = new Set([
  'KeyP',
  'KeyJ',
  'KeyB',
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowLeft',
  'ArrowDown',
  'ArrowRight',
  'ShiftLeft',
  'ShiftRight',
  'Space',
  'KeyQ',
  'KeyE',
  'KeyV',
  'KeyM',
  'Numpad4',
  'Numpad5',
  'Numpad6',
  'Numpad8',
  'KeyF',
  'KeyC',
  'KeyR',
  'Escape',
])
const padKeys = [
  [0, 'Space'],
  [4, 'KeyQ'],
  [5, 'KeyE'],
  [11, 'KeyV'],
  [10, 'ShiftLeft'],
] as const
export class Pilot {
  view = { ...start }
  ground: Ground
  move = new T.Vector3()
  pressed = new Set<string>()
  pointers = new Map<number, T.Vector2>()
  paused = false
  menu = () => {}
  private buttons = new Set<number>()
  constructor(
    public camera: T.PerspectiveCamera,
    public city: City,
    el: HTMLElement,
  ) {
    this.ground = new Ground(this, new Avenue(city))
    el.oncontextmenu = (e) => e.preventDefault()
    el.onpointerdown = (e) => {
      // Single-owner drag: a second finger must not yank the camera.
      if (this.paused || this.pointers.size) return
      try {
        el.setPointerCapture(e.pointerId)
      } catch {
        return
      }
      this.pointers.set(e.pointerId, new T.Vector2(e.clientX, e.clientY))
    }
    el.onpointermove = (e) => {
      const prev = this.pointers.get(e.pointerId)
      if (!prev) return
      this.ground.drag(e.clientX - prev.x, e.clientY - prev.y)
      prev.set(e.clientX, e.clientY)
    }
    el.onlostpointercapture =
      el.onpointerup =
      el.onpointercancel =
        (e) => {
          this.pointers.delete(e.pointerId)
        }
    el.onwheel = (e) => {
      if (this.paused) return
      // Firefox reports lines/pages, Chrome pixels; normalize to pixels.
      const delta = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? window.innerHeight : 1)
      if (this.ground.flying) {
        const flight = this.ground.flight
        flight.range = T.MathUtils.clamp(flight.range * Math.exp(delta * 0.001), 12, 42)
      } else this.ground.chase = T.MathUtils.clamp(this.ground.chase * Math.exp(delta * 0.001), 4.6, 12)
    }
    window.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || !actions.has(e.code)) return
      if (this.paused && e.code !== 'Escape') return
      e.preventDefault()
      if (e.repeat) return
      this.pressed.add(e.code)
      if (e.code === 'Escape') this.menu()
      else if (this.ground.metro) return
      else if (e.code === 'KeyB' && this.city.ready && this.ground.mode)
        void this.ground.enter(this.ground.boating ? 'drive' : 'boat')
      else if (e.code === 'KeyJ' && this.city.ready && this.ground.mode)
        void this.ground.enter(this.ground.helicopter ? 'drive' : 'helicopter')
      else if (e.code === 'KeyP' && this.city.ready && this.ground.mode)
        void this.ground.enter(this.ground.flying ? 'drive' : 'flight')
      else if (e.code === 'KeyF') this.swap()
      else if (e.code === 'KeyC' && (this.ground.driving || this.ground.flying || this.ground.boating)) this.ground.toggleCamera()
      else if (e.code === 'KeyR') this.recover()
    })
    window.addEventListener('keyup', (e) => this.pressed.delete(e.code))
    window.addEventListener('blur', () => this.cancel())
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.cancel()
    })
  }
  swap() {
    if (this.ground.metro) return
    const g = this.ground
    if (g.flying || g.boating) void g.enter('drive')
    else if (g.mode && g.avenue.ready) void g.enter(g.driving ? 'walk' : 'drive')
  }
  recover() {
    const g = this.ground
    if (g.boating) void g.enter('boat')
    else if (g.mode) void g.enter(g.mode, { ...this.view, x: g.pos.x, z: g.pos.z })
  }
  cancel() {
    this.padKeys.clear()
    this.pressed.clear()
    this.ground.keys.clear()
    this.move.setScalar(0)
    this.pointers.clear()
  }
  update(dt: number, now: number) {
    const g = this.ground
    let pad: Gamepad | undefined
    try {
      pad = navigator.getGamepads?.().find((p) => p?.mapping === 'standard') ?? undefined
    } catch {
      /* An embedded document can disable the Gamepad API. */
    }
    if (pad) {
      const down = (i: number) => !!pad.buttons[i]?.pressed
      const tap = (i: number) => down(i) && !this.buttons.has(i)
      if (tap(9)) this.menu()
      if (!this.paused) {
        if (tap(3)) this.swap()
        if (tap(1) && (g.driving || g.flying || g.boating)) g.toggleCamera()
        if (tap(8)) this.recover()
      }
      this.buttons.clear()
      pad.buttons.forEach((b, i) => {
        if (b.pressed) this.buttons.add(i)
      })
      const analog = (v: number) =>
        Number.isFinite(v)
          ? T.MathUtils.clamp(Math.sign(v) * Math.max(0, (Math.abs(v) - 0.13) / 0.87), -1, 1)
          : 0
      const axis = (i: number) => analog(pad.axes[i] ?? 0)
      const trigger = (i: number) => {
        const v = pad.buttons[i]?.value ?? 0
        return Number.isFinite(v) ? T.MathUtils.clamp(v, 0, 1) : 0
      }
      this.move.x = axis(0)
      this.move.y = g.flying ? trigger(7) - trigger(6) : 0
      this.move.z = g.driving || g.boating ? trigger(7) - trigger(6) : -axis(1)
      if (!this.paused && (axis(2) || axis(3))) g.drag(590 * dt * axis(2), 480 * dt * axis(3))
      for (const [i, code] of padKeys)
        if (down(i)) this.padKeys.add(code)
        else this.padKeys.delete(code)
    } else if (this.buttons.size || this.padActive) {
      this.cancel()
      this.buttons.clear()
    }
    this.padActive = !!pad
    if (!this.paused) g.update(dt, now)
  }
  padKeys = new Set<string>()
  private padActive = false
}
