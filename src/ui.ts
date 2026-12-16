import { read } from './data'
import {
  createElement,
  Camera,
  CarFront,
  Footprints,
  Pause,
  X,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  CircleParking,
  RotateCcw,
  Maximize,
  Play,
  Eye,
  type IconNode,
} from 'lucide'
import { destinations } from './navigation'
import type { World } from './world'
import { climates, type Weather } from './environment'

const el = (id: string) => document.getElementById(id)!
const icon = (node: IconNode) => createElement(node, { 'aria-hidden': 'true' }).outerHTML
const action = (id: string, title: string, node: IconNode) =>
  `<button id="${id}" aria-label="${title}" title="${title}">${icon(node)}</button>`
const format = (h: number) =>
  [Math.floor(h), Math.round(60 * h) % 60].map((v) => String(v).padStart(2, '0')).join(':')
export function interfaceFor(w: World) {
  const p = w.pilot,
    g = p.ground,
    hud = el('hud')
  hud.innerHTML = `
 <nav>${action('walk', 'Get out · F', Footprints)}${action('drive', 'Enter car · F', CarFront)}${action('cameraView', 'Switch camera · C', Camera)}${action('pause', 'Pause · Esc', Pause)}</nav>
 <button id="mini" aria-label="Travel to a location"><canvas width="372" height="246"></canvas><span id="street"></span></button>
 <aside><div id="speed"><strong>0</strong><div><b id="gear">1</b><small>KM/H</small></div></div><div id="rev"></div></aside>
 <div class="touch" id="steer">${action('left', 'Steer left', ChevronLeft)}${action('rightTurn', 'Steer right', ChevronRight)}</div>
 <div class="touch" id="stick"><i></i></div>
 <div class="touch" id="pedals">${action('reverse', 'Brake and reverse', ChevronDown)}${action('gas', 'Accelerate', ChevronUp)}${action('brake', 'Handbrake', CircleParking)}${action('rear', 'Look back', Eye)}</div>
 <div id="shade" hidden><section role="dialog" aria-modal="true" aria-label="Pause menu">
 <header><h1>Rio de Janeiro</h1>${action('full', 'Fullscreen', Maximize)}${action('close', 'Resume', X)}</header>
 <div class="row"><button id="resume">${icon(Play)}Resume</button><button id="reset">${icon(RotateCcw)}Recover</button></div>
 <h2>Fast travel</h2>
 <input type="search" id="find" placeholder="Street, shop or neighbourhood" aria-label="Find a location" autocomplete="off">
 <div id="places"></div>
 <h2>Time & weather <time></time></h2><input id="sun" type="range" min="5" max="20" step="0.25" aria-label="Time of day">
 <div class="row" id="weather">${Object.keys(climates)
   .map((c) => `<button data-climate="${c}">${c === 'clearing' ? 'After rain' : c}</button>`)
   .join('')}</div>
 <details><summary>Controls</summary>
 <p>W / ↑ &nbsp; Accelerate &nbsp; · &nbsp; S / ↓ &nbsp; Brake, then reverse<br>A D / ← → &nbsp; Steer &nbsp; · &nbsp; Space &nbsp; Handbrake<br>F &nbsp; Exit / enter or call car &nbsp; · &nbsp; Shift &nbsp; Run<br>Drag &nbsp; Look &nbsp; · &nbsp; Q &nbsp; Rear view &nbsp; · &nbsp; C &nbsp; Camera<br>R &nbsp; Recover &nbsp; · &nbsp; Esc &nbsp; Pause</p>
 <p>Gamepad &nbsp; RT / LT pedals, left stick to steer or walk, right stick to look, A handbrake, Y enter or exit, B camera, LB rear view, Start pause.</p>
 <p>Touch &nbsp; Hold the arrows to drive, P to slide and the eye to look back. Drag the street view to look around. Push the walking stick to the edge to run.</p>
 </details>
 <footer>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a> · IPP / Data.Rio · Copernicus</footer>
 </section></div>`
  const shade = el('shade'),
    find = el('find') as HTMLInputElement,
    sun = el('sun') as HTMLInputElement
  const places = el('places')
  type Spot = [string, number, number]
  let index: Spot[] = []
  const quick: Spot[] = [
    ['Praia de Copacabana', 26352.1, 5360.49],
    ...destinations
      .filter((q) => q.name !== 'Copacabana')
      .map((q) => [q.name, q.anchor?.[0] ?? q.x, q.anchor?.[1] ?? q.z] as Spot),
  ]
  const normalize = (n: string) =>
    n
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
  function list() {
    const query = normalize(find.value.trim())
    const result = query
      ? [...quick, ...index]
          .filter(([name]) => normalize(name).includes(query))
          .sort(
            (a, b) => Math.hypot(a[1] - g.pos.x, a[2] - g.pos.z) - Math.hypot(b[1] - g.pos.x, b[2] - g.pos.z),
          )
          .slice(0, 32)
      : quick
    places.replaceChildren()
    for (const [name, x, z] of result) {
      const btn = document.createElement('button'),
        label = document.createElement('span')
      label.textContent = name
      btn.append(label, icon(ChevronRight))
      btn.onclick = () => {
        p.menu()
        const mode = g.driving ? 'drive' : 'walk'
        if (name === 'Praia de Copacabana') void g.enter(mode)
        else void g.enter(mode, { ...p.view, x, z })
      }
      places.append(btn)
    }
    if (!result.length) places.textContent = index.length ? 'No matches' : 'Loading places…'
  }
  find.oninput = list
  let loading = false
  p.menu = () => {
    if (!g.mode) return
    p.cancel()
    p.paused = !p.paused
    shade.hidden = !p.paused
    hud.classList.toggle('paused', p.paused)
    if (!p.paused) {
      ;(document.activeElement as HTMLElement)?.blur()
      w.dirty = true
      return
    }
    find.value = ''
    list()
    el('resume').focus({ preventScroll: true })
    if (!loading) {
      loading = true
      void Promise.all([fetch('/data/places.json').then((r) => r.json()), read('/data/lojas.bin')])
        .then(([rows, bytes]) => {
          index = rows.concat(
            JSON.parse(new TextDecoder().decode(bytes)).map(([x, z, n]: [number, number, string]) => [
              n,
              x,
              z,
            ]),
          )
          list()
        })
        .catch(() => {
          loading = false
        })
    }
  }
  shade.onclick = (e) => {
    if (e.target === shade) p.menu()
  }
  el('pause').onclick = el('resume').onclick = el('close').onclick = el('mini').onclick = p.menu
  el('full').onclick = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void document.documentElement.requestFullscreen?.()
  }
  el('reset').onclick = () => {
    p.menu()
    p.recover()
  }
  el('cameraView').onclick = () => g.toggleCamera()
  el('walk').onclick = el('drive').onclick = () => p.swap()
  const weather = document.querySelectorAll<HTMLButtonElement>('[data-climate]')
  weather.forEach((btn) => (btn.onclick = () => w.setWeather(btn.dataset.climate as Weather)))
  sun.oninput = () => w.setTime(+sun.value)
  w.onClimateChange = () => {
    document.querySelector('time')!.textContent = format(w.time)
    sun.value = String(w.time)
    weather.forEach((btn) => btn.setAttribute('aria-pressed', String(w.weather === btn.dataset.climate)))
  }
  w.onClimateChange()
  g.onMode = () => {
    hud.classList.toggle('walking', !g.driving)
    for (const mode of ['drive', 'walk']) el(mode).setAttribute('aria-pressed', String(g.mode === mode))
  }
  for (const [id, code] of Object.entries({
    left: 'KeyA',
    rightTurn: 'KeyD',
    gas: 'KeyW',
    reverse: 'KeyS',
    brake: 'Space',
    rear: 'KeyQ',
  })) {
    const button = el(id)
    button.onpointerdown = (e) => {
      e.preventDefault()
      button.setPointerCapture(e.pointerId)
      g.keys.add(code)
      button.classList.add('held')
    }
    button.onlostpointercapture =
      button.onpointerup =
      button.onpointercancel =
        () => {
          g.keys.delete(code)
          button.classList.remove('held')
        }
  }
  const stick = el('stick'),
    knob = stick.firstElementChild as HTMLElement
  function joystick(e: PointerEvent) {
    if (!stick.hasPointerCapture(e.pointerId)) return
    const r = stick.getBoundingClientRect(),
      dx = e.clientX - r.left - r.width / 2,
      dy = e.clientY - r.top - r.height / 2
    const d = Math.hypot(dx, dy),
      scale = 1 / Math.max(36, d)
    p.move.set(dx * scale, 0, -dy * scale)
    if (d > 42) g.keys.add('ShiftLeft')
    else g.keys.delete('ShiftLeft')
    knob.style.transform = `translate(${dx * scale * 34}px,${dy * scale * 34}px)`
  }
  stick.onpointerdown = (e) => {
    stick.setPointerCapture(e.pointerId)
    joystick(e)
  }
  stick.onpointermove = joystick
  stick.onlostpointercapture = () => {
    p.move.setScalar(0)
    g.keys.delete('ShiftLeft')
    knob.style.transform = ''
  }
  const localMap = document.createElement('canvas')
  localMap.width = localMap.height = 1024
  let mapped: typeof p.ground.avenue.profiles | undefined
  function paintBlocks() {
    const a = p.ground.avenue
    if (mapped === a.profiles) return
    mapped = a.profiles
    const c = localMap.getContext('2d')!
    c.resetTransform()
    c.clearRect(0, 0, 1024, 1024)
    const sc = 1024 / 800
    c.setTransform(sc, 0, 0, sc, 512 - a.center.x * sc, 512 - a.center.y * sc)
    c.fillStyle = '#101113ed'
    c.fillRect(a.center.x - 400, a.center.y - 400, 800, 800)
    for (const f of a.obstacles) {
      c.fillStyle = f.h > 25 ? '#48494b' : '#36373a'
      c.beginPath()
      for (const ring of [f.v, ...f.holes]) {
        c.moveTo(ring[0], ring[1])
        for (let j = 2; j < ring.length; j += 2) c.lineTo(ring[j], ring[j + 1])
        c.closePath()
      }
      c.fill('evenodd')
    }
    c.lineCap = 'round'
    for (const edge of [true, false])
      for (const s of mapped) {
        const tier = s.road.tier
        c.strokeStyle = edge
          ? '#101113'
          : tier >= 3
            ? '#e5e6e7'
            : tier > 0
              ? '#aaaeb1'
              : tier === -1
                ? '#78797c'
                : '#656669'
        c.lineWidth = Math.max(s.road.width, 2.7) + (edge ? 2 : 0)
        c.beginPath()
        c.moveTo(s.a, s.b)
        c.lineTo(s.a + s.dx * s.length, s.b + s.dz * s.length)
        c.stroke()
      }
  }
  const ctx = document.querySelector<HTMLCanvasElement>('#mini canvas')!.getContext('2d')!
  let previous = '',
    stamp = 0
  const digits = document.querySelector('strong')!
  g.streetText = () => {
    const speed = String(Math.round(Math.abs(g.speed) * 3.6))
    if (digits.textContent !== speed) digits.textContent = speed
    const gear = g.gear < 0 ? 'R' : String(g.gear)
    if (el('gear').textContent !== gear) el('gear').textContent = gear
    if (previous !== g.street) {
      el('street').textContent = previous = g.street
    }
    const a = g.avenue,
      now = performance.now()
    if (!a.ready || now - stamp < 65) return
    stamp = now
    el('rev').style.setProperty(
      '--load',
      Math.min(100, 6 + g.engine * 22 + (Math.abs(g.speed) * 7) / Math.max(1, g.gear)) + '%',
    )
    paintBlocks()
    ctx.resetTransform()
    ctx.clearRect(0, 0, 372, 246)
    ctx.translate(186, 140)
    ctx.save()
    ctx.rotate(-g.yaw)
    ctx.scale(1.35, 1.35)
    ctx.translate(-g.pos.x, -g.pos.z)
    ctx.drawImage(localMap, a.center.x - 400, a.center.y - 400, 800, 800)
    if (!g.driving && g.car.group.visible) {
      const pos = g.car.group.position
      ctx.fillStyle = 'white'
      ctx.fillRect(pos.x - 5, pos.z - 5, 10, 10)
    }
    ctx.restore()
    ctx.fillStyle = 'white'
    ctx.strokeStyle = '#111'
    ctx.lineWidth = 5
    const marker = new Path2D('M0 -20 L15 14 L0 8 L-15 14 Z')
    ctx.stroke(marker)
    ctx.fill(marker)
    const northX = -Math.sin(g.yaw) * 92,
      northY = -Math.cos(g.yaw) * 82 - 12
    ctx.fillStyle = '#101010'
    ctx.beginPath()
    ctx.arc(northX, northY, 14, 0, 7)
    ctx.fill()
    ctx.fillStyle = 'white'
    ctx.font = 'bold 16px Arial'
    ctx.textAlign = 'center'
    ctx.fillText('N', northX, northY + 6)
  }
}
