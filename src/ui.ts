import { metroHUD } from './metroHUD'
import { stations } from './metro'
import { cityMap } from './cityMap'
import { districtWalks, entries } from './landmarkSites'
import { ipanemaWalk } from './showroom'
import type { Facility } from './espacos'
import { pitch } from './maracana'
import { fetchJson, read } from './data'
import {
  createElement,
  Plane,
  Helicopter,
  CircleDot,
  Ship,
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
  Megaphone,
  RotateCcw,
  Maximize,
  Play,
  Eye,
  type IconNode,
} from 'lucide'
import { destinations } from './navigation'
import type { World } from './world'
import { climates, type Weather } from './environment'
import { sharedAudio } from './audio'
import { BARK_COOLDOWN_MS } from './barks'
import {
  reducedMotionActive, DEFAULT_GRAPHICS, GRAPHICS_PRESETS, clearSave, graphicsPreset,
  savePersistenceBlocked, type GraphicsPreset,
} from './settings'

const el = (id: string) => document.getElementById(id)!
const icon = (node: IconNode) => createElement(node, { 'aria-hidden': 'true' }).outerHTML
const action = (id: string, title: string, node: IconNode) =>
  `<button id="${id}" aria-label="${title}" title="${title}">${icon(node)}</button>`
const format = (h: number) => {
  const hour = Math.floor(h),
    minute = Math.round(60 * h) % 60
  return (hour < 10 ? '0' : '') + hour + ':' + (minute < 10 ? '0' : '') + minute
}
export function interfaceFor(w: World) {
  const p = w.pilot,
    g = p.ground,
    hud = el('hud')
  // ?perf instrumentation lives in its own chunk, loaded only when the flag
  // is present: normal play pays no rAF/observer/DOM cost for it. The
  // context callback reads live state (mode, buffer size, renderer counts)
  // for the overlay and the 1 Hz session log; see src/perf.ts.
  const perfParam = new URLSearchParams(location.search).get('perf')
  if (perfParam !== null && perfParam !== '0' && perfParam.toLowerCase() !== 'false')
    void import('./perf').then(({ startPerfMonitor }) =>
      startPerfMonitor(() => {
        const canvas = w.renderer.domElement
        const info = w.renderer.info
        return {
          mode: g.mode,
          paused: p.paused,
          speedKmh: Math.abs(g.speed) * 3.6,
          buffer: [canvas.width, canvas.height],
          css: [canvas.clientWidth, canvas.clientHeight],
          dpr: devicePixelRatio,
          geometries: info.memory.geometries,
          textures: info.memory.textures,
          // Scene render size, true render ratio, world CPU buckets and
          // last-pass (present) draw counts come from world itself.
          ...w.perfSnapshot(),
        }
      }),
    )
  const qualityOptions = '<option value="off">Off</option><option value="medium">Medium</option><option value="high">High</option>'
  hud.innerHTML = `
 <nav>${action('boat', 'Speedboat · B', Ship)}${action('flight', 'Fly Cessna 172 · P', Plane)}${action('walk', 'Get out · F', Footprints)}${action('drive', 'Enter car · F', CarFront)}${action('cameraView', 'Switch camera · C', Camera)}${action('pause', 'Pause · Esc', Pause)}</nav>
 <button id="mini" aria-label="Open city map · N"><span class="radarFrame"><canvas width="372" height="246" aria-hidden="true"></canvas><span id="gpsDistance" hidden></span></span><span id="street"></span></button>
 <div id="bark" role="status" aria-live="polite" hidden></div>
 <div id="social" hidden><button id="greet" aria-label="Greet pedestrian">👋</button><button id="insult" aria-label="Insult pedestrian">👎</button></div>
 <button id="horn" aria-label="Horn" title="Horn · H" hidden>${icon(Megaphone)}</button>
 <div id="altimeter" aria-hidden="true"></div><div id="horizon" aria-hidden="true"><i></i></div><div id="flightWarn" aria-live="polite"></div>
 <div id="flightHint"><span>W S throttle · A D bank · ↑ climb · ↓ dive · Q E rudder</span><span>Push stick to climb · Pull to dive · Arrows throttle · P brake</span></div><aside><div id="speed"><strong>0</strong><div><b id="gear">1</b><small>KM/H</small></div></div><div id="rev"></div></aside>
 <div class="touch" id="steer">${action('left', 'Steer left', ChevronLeft)}${action('rightTurn', 'Steer right', ChevronRight)}</div>
 <div class="touch" id="stick" aria-hidden="true"><i></i></div>
 <div class="touch" id="pedals">${action('reverse', 'Brake and reverse', ChevronDown)}${action('gas', 'Accelerate', ChevronUp)}${action('brake', 'Handbrake', CircleParking)}${action('rear', 'Look back', Eye)}</div>
 <div id="shade" hidden><section role="dialog" aria-modal="true" aria-label="Pause menu">
 <header><h1 class="wordmark">Rio <em>de Janeiro</em></h1>${action('full', 'Fullscreen', Maximize)}${action('close', 'Resume', X)}</header><div class="wave"></div>
 <div class="pause-actions"><div class="row"><button id="resume">${icon(Play)}Resume</button><button id="reset">${icon(RotateCcw)}Recover</button></div>
 <div class="row aircraft"><button id="rotorcraft">${icon(Helicopter)}Helicopter</button><button id="takeoff">${icon(Plane)}<span>Cessna 172</span></button></div>
 <h2 class="launch-label">Speedboat</h2><div class="launches"><button id="launchBay">${icon(Ship)} Guanabara</button><button id="launchSea">Copacabana</button><button id="launchLake">Lagoa</button></div>
 <button id="graphicsOpen" aria-controls="graphicsPanel" aria-expanded="false">Graphics <span aria-hidden="true">›</span></button></div>
 <div class="travel"><h2>Fast travel</h2>
 <input type="search" id="find" placeholder="Search places, streets or areas" aria-label="Find a location" autocomplete="off">
 <span id="placesCount" class="visually-hidden" aria-live="polite"></span><div id="places"></div></div>
 <div class="conditions"><h2>Time & weather <time></time></h2><input id="sun" type="range" min="5" max="20" step="0.25" aria-label="Time of day">
 <div class="row" id="weather">${Object.keys(climates)
   .map((c) => `<button data-climate="${c}">${c === 'clearing' ? 'After rain' : c}</button>`)
   .join('')}</div>
 </div> <div class="conditions settings"><h2>Settings</h2><div class="settings-grid">
 <label>Pedestrians <input id="setDensity" type="range" min="0" max="2" step="0.1" aria-label="Pedestrian density"></label>
 <label>Traffic <input id="setTraffic" type="range" min="0" max="2" step="0.1" aria-label="Traffic density"></label>
 <label>Master volume <input id="setMaster" type="range" min="0" max="1" step="0.05" aria-label="Master volume"></label>
 <label>Ambience <input id="setAmbience" type="range" min="0" max="1" step="0.05" aria-label="Ambience volume"></label>
 <label>Effects <input id="setSfx" type="range" min="0" max="1" step="0.05" aria-label="Effects volume"></label>
 <label>Motion blur <input id="setBlur" type="range" min="0" max="1.5" step="0.1" aria-label="Motion blur" title="Requires ambient occlusion. Reduced motion turns blur off."></label>
 <label>Camera shake <input id="setShake" type="range" min="0" max="1" step="0.1" aria-label="Camera shake"></label>
 <label class="check"><input id="setMute" type="checkbox"> Mute</label>
 <label class="check"><input id="setSubtitles" type="checkbox"> Subtitles (barks)</label>
 <label>Bark language <select id="setLanguage" aria-label="Bark language"><option value="pt">Português</option><option value="en">English</option></select></label>
 <label>Reduced motion <select id="setMotion" aria-label="Reduced motion"><option value="system">System</option><option value="on">On</option><option value="off">Off</option></select></label>
 <div class="row settings-actions"><button id="saveGame">Save</button><button id="continueGame">Continue</button></div>
 <div class="row settings-actions"><button id="clearSave">Clear save</button><button id="resetSettings">Reset settings</button></div>
 </div></div><details><summary>Controls</summary>
 <p>Helicopter · J &nbsp; Launch here / return to road<br>Stick to move and turn · Hold ↑ to climb or ↓ to land · Release to hover<br>Keyboard · ↑ ↓ forward / back · A D turn · Q E slide · W S climb / descend · Space hover brake</p>
 <p>Cessna 172 · P &nbsp; Fly / return to road<br>W S &nbsp; Throttle · A D &nbsp; Bank · ↑ climb · ↓ dive · Q E &nbsp; Rudder · Space &nbsp; Wheel brake<br>Drag to look · Scroll to zoom · C camera (chase / nose / rear) · R recover · M mute<br>Land gently on roads, beaches or runways; stall, hard arrivals, buildings and the sea will crash you. Touch: push the stick to climb, pull to dive, arrows for throttle, P button brakes on the ground. Gamepad: left stick to fly (push to climb), LB/RB rudder, triggers for throttle, right stick to look.</p>
 <p>W / ↑ &nbsp; Accelerate &nbsp; · &nbsp; S / ↓ &nbsp; Brake, then reverse<br>A D / ← → &nbsp; Steer &nbsp; · &nbsp; Space &nbsp; Handbrake<br>F &nbsp; Exit / enter or call car &nbsp; · &nbsp; Shift &nbsp; Run<br>Drag &nbsp; Look &nbsp; · &nbsp; Q &nbsp; Rear view &nbsp; · &nbsp; C &nbsp; Camera<br>R &nbsp; Recover &nbsp; · &nbsp; N &nbsp; City map · Esc &nbsp; Pause<br>G &nbsp; Greet pedestrian (on foot) &nbsp; · &nbsp; H &nbsp; Horn (driving) / insult (on foot)</p>
 <p>Speedboat &nbsp; B launch or return to land · W S throttle and reverse · A D steer · Space slow · C helm · R relaunch. Choose a launch point above.</p>
 <p>Gamepad &nbsp; RT / LT pedals, left stick to steer or walk, right stick to look, A handbrake, Y enter or exit, B camera, LB/RB rudder in flight, Start pause.</p>
 <p>Touch &nbsp; Hold the arrows to drive, P to slide and the eye to look back. Drag the street view to look around. Push the walking stick to the edge to run.</p>
 </details>
 <footer>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a> · <a href="https://www.data.rio/" target="_blank" rel="noreferrer">IPP / Data.Rio</a> · Copernicus</footer>
 <div id="graphicsPanel" role="region" aria-labelledby="graphicsTitle" hidden>
  <div class="graphics-heading"><h2 id="graphicsTitle">Graphics</h2><button id="graphicsBack" type="button">‹ Back</button></div>
  <p id="graphicsApplyNote">Changes take effect when you resume.</p>
  <div class="graphics-fields">
   <fieldset class="video-group"><legend>Rendering</legend><div class="video-render-grid">
    <label class="video-field"><span><b>Quality preset</b><small>Group anti-aliasing, shadows, and reflections.</small></span><select id="gfxPreset"><option value="low">Performance</option><option value="medium">Balanced</option><option value="high">Quality</option><option value="custom" disabled>Custom</option></select></label>
    <label class="video-field"><span><b>Render scale</b><small>Auto follows your display up to 2× on Quality.</small></span><select id="gfxScale"><option value="0">Auto</option><option value="1">1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select></label>
    <label class="video-field"><span><b>Anti-aliasing</b><small>Smooth edges with multisample AA.</small></span><select id="gfxMsaa"><option value="0">Off</option><option value="2">2× MSAA</option><option value="4">4× MSAA</option></select></label>
    <label class="video-field"><span><b>Shadows</b><small>High adds moving sun shadows.</small></span><select id="gfxShadow">${qualityOptions}</select></label>
    <label class="video-field"><span><b>Reflections</b><small>High with High SSAO adds reflections on paint, glass and wet roads.</small></span><select id="gfxReflection">${qualityOptions}</select></label>
    <label class="video-field"><span><b>Ambient occlusion (SSAO)</b><small>High adds bounced light and surface detail.</small></span><select id="gfxSsao">${qualityOptions}</select></label>
   </div></fieldset>
  </div>
  <div class="row graphics-footer"><button id="gfxReset">Reset graphics</button><button id="gfxResume">Resume</button></div>
 </div>
 </section><div class="location"><small>Rio de Janeiro</small><div id="here"></div></div></div>`
  const updateMetro = metroHUD(p,hud)
  const shade = el('shade'),
    find = el('find') as HTMLInputElement,
    sun = el('sun') as HTMLInputElement
  const places = el('places')
  const menuEls = {
    save: el('saveGame'),
    clear: el('clearSave'),
    reset: el('resetSettings'),
    cont: el('continueGame') as HTMLButtonElement,
    here: el('here'),
    resume: el('resume'),
    section: shade.querySelector('section')!,
  }
  // Menu close returns focus here, not to a HUD button: Space/Enter are game
  // actions, and a focused button would re-trigger on the next press. The
  // canvas is tabindex=-1, so Tab from here still reaches the HUD in order.
  const view = el('view')
  view.tabIndex = -1
  type Spot = [string, number, number, number?, number?]
  let index: Spot[] = []
  const highlights: Spot[] = []
  function localHighlights() {
    const nearest: { spot: Spot; d: number }[] = []
    for (const spot of highlights) {
      const d = (spot[1] - g.pos.x) ** 2 + (spot[2] - g.pos.z) ** 2
      if (nearest.length === 5 && d >= nearest[4].d) continue
      let i = nearest.length
      while (i && nearest[i - 1].d > d) i--
      nearest.splice(i, 0, { spot, d })
      if (nearest.length > 5) nearest.pop()
    }
    return nearest.map(({ spot }) => spot)
  }
  const metroSpots: Spot[] = stations.map(({name,access:[a]})=>['Metrô · '+name,a.x,a.z,0])
  const quick: Spot[] = [
    metroSpots[20],
    ['Praia de Copacabana', 26352.1, 5360.49],
    ['Ipanema · Vinícius de Moraes', ipanemaWalk.x, ipanemaWalk.z, ipanemaWalk.yaw],
    ...entries.map(([, name, x, z, yaw, pitch]): Spot => [name, x, z, yaw, pitch]),
    ['Maracanã · On the pitch', pitch.x, pitch.z, pitch.angle + Math.PI * 0.5],
    ...districtWalks.map(([, name, x, z, yaw, pitch]): Spot => [name, x, z, yaw, pitch]),
    ['Rocinha · Rua Dioneia', 19502, 7208],
    ['Cidade de Deus · Rua Noé', 7944, 2810],
    ['Bangu · Avenida de Santa Cruz', -2432, -5386],
    ['Madureira · Rua Carolina Machado', 10395, -5357],
    ['Santa Teresa · Rua Filadélfia', 26011, -56],
    ['Centro · Rua Buenos Aires', 26774, -2063],
    ['Jardim Botânico · Palmeiras', 21995.8, 5275.2, Math.PI * 0.5],
    ...destinations
      .filter((q) => q.name !== 'Copacabana')
      .map((q) => [q.name, q.anchor?.[0] ?? q.x, q.anchor?.[1] ?? q.z] as Spot),
  ]
  const normalize = (n: string) =>
    n
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
  const filters = new Map<Spot, string>()
  let searchable: { spot: Spot; key: string; filter?: string }[] = []
  function prepareSearch() {
    searchable = [...quick, ...metroSpots.filter(s=>s!==metroSpots[20]), ...index].map(spot => ({
      spot, key: normalize(spot[0]), filter: filters.get(spot),
    }))
  }
  prepareSearch()
  const placesCount = el('placesCount')
  const chevron = createElement(ChevronRight, { 'aria-hidden': 'true' })
  let searchFailed = false
  let countTimer: ReturnType<typeof setTimeout> | undefined
  // Announce the match count only once typing settles, not per keystroke.
  function announceCount(text: string) {
    clearTimeout(countTimer)
    countTimer = setTimeout(() => (placesCount.textContent = text), 400)
  }
  function list() {
    const query = normalize(find.value.trim())
    const terms = query.split(/\s+/)
    // Single pass keeping only the best 32, in the same priority/distance
    // order (stable by index order on ties) as a full sort would produce.
    type Ranked = { spot: Spot; priority: number; distance: number; seq: number }
    const ranked: Ranked[] = []
    let matches = 0
    if (query)
      searchable.forEach(({ spot, key, filter }, seq) => {
        if (!terms.every(term => key.includes(term))) return
        matches++
        // A category + bairro query should prefer the actual district
        // over an unrelated venue with e.g. “Centro” in its name.
        const exact = key === query || key.startsWith(query + ' ·')
        const local = filter && terms.every(term => filter.includes(' ' + term + ' '))
        const entry: Ranked = {
          spot,
          priority: exact || local ? 0 : key.startsWith(query) ? 1 : key.includes(query) ? 2 : 3,
          distance: (spot[1] - g.pos.x) ** 2 + (spot[2] - g.pos.z) ** 2,
          seq,
        }
        const before = (a: Ranked, b: Ranked) =>
          a.priority - b.priority || a.distance - b.distance || a.seq - b.seq
        if (ranked.length === 32 && before(entry, ranked[31]) >= 0) return
        let at = ranked.length
        while (at > 0 && before(entry, ranked[at - 1]) < 0) at--
        ranked.splice(at, 0, entry)
        if (ranked.length > 32) ranked.pop()
      })
    const result = query ? ranked.map((t) => t.spot) : [...quick.slice(0, 2), ...localHighlights(), ...quick.slice(2)]
    announceCount(query ? matches + (matches === 1 ? ' place found' : ' places found') : '')
    places.replaceChildren()
    const fragment = document.createDocumentFragment()
    if (searchFailed && !index.length) {
      // Visible even alongside the quick list, not only on an empty result.
      const notice = document.createElement('div')
      notice.className = 'places-error'
      notice.textContent = 'Places unavailable — reopen to retry'
      fragment.append(notice)
    }
    for (const [name, x, z, yaw, pitch] of result) {
      const btn = document.createElement('button'),
        label = document.createElement('span')
      label.textContent = name
      const distance = document.createElement('small')
      const meters = Math.hypot(x - g.pos.x, z - g.pos.z)
      distance.textContent = meters < 1000 ? Math.round(meters) + ' m' : (meters / 1000).toFixed(1) + ' km'
      distance.title = 'Straight-line distance'
      btn.append(label, distance, chevron.cloneNode(true))
      btn.onclick = () => {
        p.menu()
        const mode = g.driving ? 'drive' : 'walk'
        if (g.flying) void g.enter(g.helicopter ? 'helicopter' : 'flight', { ...p.view, x, z })
        else if (yaw !== undefined) void g.enter('walk', { ...p.view, x, z }, yaw, pitch)
        else if (name === 'Praia de Copacabana') void g.enter(mode)
        else void g.enter(mode, { ...p.view, x, z })
      }
      fragment.append(btn)
    }
    places.append(fragment)
    if (!result.length)
      places.textContent = index.length
        ? 'No matches'
        : searchFailed
          ? 'Places unavailable — reopen to retry'
          : 'Loading places…'
  }
  find.oninput = list
  let loading = false
  // Document-level so Tab is trapped even after clicking a non-focusable part
  // of the dialog leaves focus on <body>.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || shade.hidden) return
    const focusable = [
      ...shade.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), summary, a[href], [tabindex]:not([tabindex="-1"])',
      ),
    ].filter((node) => node.getClientRects().length > 0)
    if (!focusable.length) return
    const first = focusable[0],
      last = focusable[focusable.length - 1],
      active = document.activeElement
    if (e.shiftKey && (active === first || !shade.contains(active))) {
      e.preventDefault()
      last.focus({ preventScroll: true })
    } else if (!e.shiftKey && (active === last || !shade.contains(active))) {
      e.preventDefault()
      first.focus({ preventScroll: true })
    }
  })
  const graphicsPanel = el('graphicsPanel')
  const graphicsOpen = el('graphicsOpen')
  const graphicsBack = el('graphicsBack')
  const showGraphics = (show: boolean, focus = true) => {
    graphicsPanel.hidden = !show
    menuEls.section.classList.toggle('graphics-open', show)
    graphicsOpen.setAttribute('aria-expanded', String(show))
    menuEls.section.scrollTop = 0
    if (show) graphicsPanel.querySelector('.graphics-fields')!.scrollTop = 0
    if (focus) (show ? graphicsBack : graphicsOpen).focus({ preventScroll: true })
  }
  graphicsOpen.onclick = () => showGraphics(true)
  graphicsBack.onclick = () => showGraphics(false)
  p.menu = () => {
    if (atlas.active) return atlas.close()
    if (!g.mode) return
    p.cancel()
    p.paused = !p.paused
    g.setPaused(p.paused)
    shade.hidden = !p.paused
    hud.classList.toggle('paused', p.paused)
    if (!p.paused) {
      view.focus({ preventScroll: true })
      w.dirty = true
      return
    }
    showGraphics(false, false)
    // Manual save only: opening pause must never overwrite the save slot.
    menuEls.save.textContent = 'Save'
    menuEls.clear.textContent = 'Clear save'
    menuEls.reset.textContent = 'Reset settings'
    menuEls.cont.textContent = 'Continue'
    menuEls.cont.disabled = !w.hasSave
    menuEls.here.textContent = g.street || (g.driving ? 'Driving' : 'On foot')
    menuEls.section.scrollTop = 0
    find.value = ''
    list()
    menuEls.resume.focus({ preventScroll: true })
    if (!loading) {
      loading = true
      searchFailed = false
      void Promise.all([
        fetchJson<[string, number, number][]>('data/places.json'),
        read('data/lojas.bin'),
        read('data/espacos.bin'),
        read('data/destinations.bin').catch(() => undefined),
      ])
        .then(([rows, bytes, outdoor, directory]) => {
          // The legacy fourth column is a feature class, never a walking yaw.
          const sites: [string, number, number, string, string][] = directory
            ? JSON.parse(new TextDecoder().decode(directory)) : []
          const byName = new Map<string, Spot[]>()
          for (const [name, x, z, category, district] of sites) {
            const title = name === category ? name : name + ' · ' + category
            const spot: Spot = [title + ' · ' + district, x, z]
            filters.set(spot, normalize(' ' + category + ' ' + district + ' '))
            const key = normalize(name)
            const list = byName.get(key) ?? []
            list.push(spot)
            byName.set(key, list)
            if (/^(Mirante|Museu|Cultura|Monumento|Reserva|Forte|Atração|Jardim|Praia)$/.test(category))
              highlights.push(spot)
          }
          index = Array.from(byName.values()).flat()
          for (const [name, x, z] of rows) {
            if (!byName.get(normalize(name))?.some(s => (x - s[1]) ** 2 + (z - s[2]) ** 2 < 10000))
              index.push([name, x, z])
          }
          index = index.concat(
            JSON.parse(new TextDecoder().decode(bytes)).map(([x, z, n]: [number, number, string]) => [
              n,
              x,
              z,
            ]),
          )
          const nodes: Facility[] = JSON.parse(new TextDecoder().decode(outdoor))[0]
          const names = new Set<string>()
          for (const [x, z, kind, name] of nodes) {
            if (!name || kind !== 'bike') continue
            const title = 'Bicicletas · ' + name
            if (names.has(title)) continue
            names.add(title)
            index.push([title, x, z])
          }
          prepareSearch()
          list()
        })
        .catch(() => {
          loading = false
          searchFailed = true
          list()
        })
    }
  }
  shade.onclick = (e) => {
    if (e.target === shade) p.menu()
  }
  el('pause').onclick = el('resume').onclick = el('close').onclick = el('gfxResume').onclick = p.menu
  const atlas = cityMap(g, () => {
    p.paused = false
    g.setPaused(false)
    view.focus({ preventScroll: true })
    w.dirty = true
  })
  function openMap() {
    if (!g.mode || atlas.active || p.paused) return
    p.cancel()
    p.paused = true
    g.setPaused(true)
    atlas.open()
  }
  el('mini').onclick = openMap
  document.addEventListener('keydown', e => {
    if (e.code === 'KeyN' && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey) openMap()
  })
  el('full').onclick = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void document.documentElement.requestFullscreen?.()
  }
  el('reset').onclick = () => {
    p.menu()
    p.recover()
  }
  el('boat').onclick = () => { void g.enter(g.boating ? 'drive' : 'boat') }
  for (const [i, id] of ['launchBay', 'launchSea', 'launchLake'].entries()) {
    el(id).onclick = () => {
      if (p.paused) p.menu()
      g.boat.launch = i
      void g.enter('boat')
    }
  }
  el('rotorcraft').onclick = () => {
    if (p.paused) p.menu()
    void g.enter(g.helicopter ? 'drive' : 'helicopter')
  }
  el('takeoff').onclick = () => {
    if (p.paused) p.menu()
    void g.enter(g.mode === 'flight' ? 'drive' : 'flight')
  }
  el('flight').onclick = () => {
    if (p.paused) p.menu()
    void g.enter(g.flying ? 'drive' : 'flight')
  }
  el('cameraView').onclick = () => g.toggleCamera()
  el('walk').onclick = el('drive').onclick = () => p.swap()
  const weather = [...document.querySelectorAll<HTMLButtonElement>('[data-climate]')]
  const timeEl = document.querySelector('time')!
  weather.forEach((btn) => (btn.onclick = () => w.setWeather(btn.dataset.climate as Weather)))
  sun.oninput = () => w.setTime(+sun.value)
  w.onClimateChange = () => {
    const label = format(w.time)
    if (timeEl.textContent !== label) timeEl.textContent = label
    const value = String(w.time)
    if (sun.value !== value) sun.value = value
    if (sun.getAttribute('aria-valuetext') !== label) sun.setAttribute('aria-valuetext', label)
    for (const btn of weather) {
      const pressed = String(w.weather === btn.dataset.climate)
      if (btn.getAttribute('aria-pressed') !== pressed) btn.setAttribute('aria-pressed', pressed)
    }
  }
  w.onClimateChange()

  // Settings + save + barks wiring.
  const store = w.settings
  const ranges = {
    setDensity: 'pedestrianDensity',
    setTraffic: 'trafficDensity',
    setMaster: 'masterVolume',
    setAmbience: 'ambienceVolume',
    setSfx: 'sfxVolume',
    setBlur: 'motionBlur',
    setShake: 'cameraShake',
  } as const
  const rangeInputs = Object.entries(ranges).map(([id, key]) => {
    const input = el(id) as HTMLInputElement
    input.value = String(store.settings[key])
    input.oninput = () => store.update({ [key]: +input.value })
    return [input, key] as const
  })
  const checks = { setMute: 'muted', setSubtitles: 'subtitles' } as const
  const checkInputs = Object.entries(checks).map(([id, key]) => {
    const input = el(id) as HTMLInputElement
    input.checked = store.settings[key]
    input.onchange = () => store.update({ [key]: input.checked })
    return [input, key] as const
  })
  const motion = el('setMotion') as HTMLSelectElement
  motion.value = store.settings.reducedMotion
  motion.onchange = () => store.update({ reducedMotion: motion.value })
  const language = el('setLanguage') as HTMLSelectElement
  language.value = store.settings.language
  language.onchange = () => store.update({ language: language.value })

  const preset = el('gfxPreset') as HTMLSelectElement
  const scale = el('gfxScale') as HTMLSelectElement
  scale.onchange = () => store.update({ renderScale: Number(scale.value) })
  const graphicsSelects = [
    [el('gfxMsaa') as HTMLSelectElement, 'msaa'],
    [el('gfxShadow') as HTMLSelectElement, 'shadowQuality'],
    [el('gfxSsao') as HTMLSelectElement, 'ssao'],
    [el('gfxReflection') as HTMLSelectElement, 'reflectionQuality'],
  ] as const
  const gfxPaint = () => {
    const gfx = store.settings.graphics
    scale.value = String(store.settings.renderScale)
    preset.value = graphicsPreset(gfx)
    for (const [select, key] of graphicsSelects) select.value = String(gfx[key])
  }
  preset.onchange = () => {
    if (preset.value !== 'custom')
      store.update({ graphics: GRAPHICS_PRESETS[preset.value as GraphicsPreset] })
  }
  for (const [select, key] of graphicsSelects)
    select.onchange = () => store.update({ graphics: { [key]: key === 'msaa' ? Number(select.value) : select.value } })
  el('gfxReset').onclick = () => store.update({ graphics: DEFAULT_GRAPHICS, renderScale: 0 })
  gfxPaint()
  // Mute single source of truth: the M key routes into the store; the
  // store subscription (world applySettings + the sync below) applies it
  // to the engine and the checkbox. No second mute state anywhere.
  sharedAudio.onMuteToggle = (muted) => store.update({ muted })
  const applyMotionPrefs = () =>
    g.boat.motion = reducedMotionActive(store.settings, matchMedia('(prefers-reduced-motion: reduce)').matches)
      ? 0 : store.settings.cameraShake
    g.flight.setMotionPreferences(store.settings.reducedMotion, store.settings.cameraShake)
  applyMotionPrefs()
  // Keep every control honest when settings change from elsewhere (M key).
  store.subscribe((next) => {
    for (const [input, key] of rangeInputs) {
      const value = String(next[key])
      if (input.value !== value) input.value = value
    }
    for (const [input, key] of checkInputs)
      if (input.checked !== next[key]) input.checked = next[key]
    if (motion.value !== next.reducedMotion) motion.value = next.reducedMotion
    if (language.value !== next.language) language.value = next.language
    applyMotionPrefs()
    gfxPaint()
  })
  // Reconcile a pre-UI M press: before this chunk wired onMuteToggle,
  // the engine toggled mute directly, so its state can differ from the
  // persisted store (world applied the store at construction, then M
  // flipped the engine alone). The user's key press wins: push the
  // engine state into the store, whose subscription re-syncs the
  // checkbox and persistence. No-op when they already agree.
  if (sharedAudio.isMuted !== store.settings.muted)
    store.update({ muted: sharedAudio.isMuted })
  const saveBtn = el('saveGame') as HTMLButtonElement
  let saveLabelTimer: ReturnType<typeof setTimeout> | undefined
  saveBtn.onclick = () => {
    const ok = w.saveGame()
    saveBtn.textContent = ok ? 'Saved' : savePersistenceBlocked() ? 'Newer save kept' : 'Save failed'
    if (ok) (el('continueGame') as HTMLButtonElement).disabled = false
    clearTimeout(saveLabelTimer)
    saveLabelTimer = setTimeout(() => (saveBtn.textContent = 'Save'), 2500)
  }
  const continueBtn = el('continueGame') as HTMLButtonElement
  continueBtn.disabled = !w.hasSave
  continueBtn.onclick = async () => {
    // Honest failure: stay in the menu and say so if there is no usable
    // save; only close once the restore actually happened.
    continueBtn.disabled = true
    let ok = false
    try {
      ok = await w.continueGame()
    } catch {
      ok = false
    }
    if (ok) {
      if (p.paused) p.menu()
    } else {
      continueBtn.textContent = 'No save to continue'
      continueBtn.disabled = !w.hasSave
      setTimeout(() => (continueBtn.textContent = 'Continue'), 2500)
    }
  }
  const clearBtn = el('clearSave') as HTMLButtonElement
  let clearLabelTimer: ReturnType<typeof setTimeout> | undefined
  clearBtn.onclick = () => {
    // A newer-version save is preserved, never deleted by this build.
    clearBtn.textContent = savePersistenceBlocked()
      ? 'Newer save kept'
      : !w.hasSave
        ? 'No save'
        : clearSave()
          ? 'Save cleared'
          : 'Clear failed'
    continueBtn.disabled = !w.hasSave
    clearTimeout(clearLabelTimer)
    clearLabelTimer = setTimeout(() => (clearBtn.textContent = 'Clear save'), 2500)
  }
  const resetBtn = el('resetSettings') as HTMLButtonElement
  let resetLabelTimer: ReturnType<typeof setTimeout> | undefined
  resetBtn.onclick = () => {
    store.reset()
    resetBtn.textContent = store.persistenceBlocked ? 'Reset (not saved)' : 'Settings reset'
    clearTimeout(resetLabelTimer)
    resetLabelTimer = setTimeout(() => (resetBtn.textContent = 'Reset settings'), 2500)
  }
  const barkEl = el('bark')
  let barkTimer: ReturnType<typeof setTimeout> | undefined
  w.onBark = (text) => {
    barkEl.textContent = text; barkEl.hidden = false
    clearTimeout(barkTimer); barkTimer = setTimeout(() => (barkEl.hidden = true), 2600)
  }
  // Cooldown gate: greet/insult cannot be spammed to farm reputation or
  // stack mumbles (world-side clamp helper: clampReputation in barks.ts).
  let lastBarkAt = -Infinity
  const tryBark = (kind: 'greet' | 'insult') => {
    const now = performance.now()
    if (now - lastBarkAt < BARK_COOLDOWN_MS) return
    // Cooldown only on success: world.bark() is void, so pre-check the
    // exact conditions it uses (on foot + a pedestrian within 4 m).
    // A press with nobody in range must not lock out the next real one.
    if (g.mode !== 'walk' || !w.pedestrians.nearest(g.pos.x, g.pos.z, 4, { excludeChildren: kind === 'insult' })) return
    lastBarkAt = now
    w.bark(kind)
  }
  el('greet').onclick = (e) => {
    tryBark('greet')
    ;(e.currentTarget as HTMLElement).blur()
  }
  el('insult').onclick = (e) => {
    tryBark('insult')
    ;(e.currentTarget as HTMLElement).blur()
  }
  // Touch horn: hold-to-honk while driving (coarse pointers only; the
  // H key covers desktop). Pointer capture + release on every exit path
  // so the horn can never stick on after a slide-off or mode change.
  const hornBtn = el('horn') as HTMLButtonElement
  hornBtn.tabIndex = -1
  const hornPointers = new Set<number>()
  const hornRelease = (e: PointerEvent) => {
    hornPointers.delete(e.pointerId)
    if (hornPointers.size) return
    w.setHorn(false)
    hornBtn.classList.remove('held')
  }
  hornBtn.onpointerdown = (e) => {
    e.preventDefault()
    try {
      hornBtn.setPointerCapture(e.pointerId)
    } catch {
      return
    }
    hornPointers.add(e.pointerId)
    w.setHorn(true)
    hornBtn.classList.add('held')
  }
  hornBtn.onlostpointercapture = hornBtn.onpointerup = hornBtn.onpointercancel = hornRelease
  hornBtn.oncontextmenu = (e) => e.preventDefault()
  document.addEventListener('keydown', (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || p.paused || g.mode !== 'walk') return
    const t = e.target as HTMLElement | null
    if (t?.closest?.('input, textarea, select, [contenteditable]')) return
    if (e.code === 'KeyG') tryBark('greet')
    else if (e.code === 'KeyH') tryBark('insult')
  })
  const socialEl = el('social'),
    takeoffEl = el('takeoff'),
    takeoffLabel = takeoffEl.querySelector('span')!,
    flightBtn = el('flight'),
    reverseBtn = el('reverse'),
    modeBtns = [el('drive'), el('walk'), flightBtn],
    coarsePointer = matchMedia('(pointer: coarse)')
  const hint = el('flightHint')
  const planeTips = hint.innerHTML
  g.onMode = () => {
    updateMetro()
    hud.classList.toggle('walking', g.mode === 'walk')
    socialEl.hidden = g.mode !== 'walk'
    hornBtn.hidden = g.mode !== 'drive' || !coarsePointer.matches
    if (g.mode !== 'drive') {
      hornPointers.clear()
      w.setHorn(false)
      hornBtn.classList.remove('held')
    }
    hud.classList.toggle('flying', g.flying)
    hud.classList.toggle('boating', g.boating)
    const boat = el('boat')
    boat.title = g.boating ? 'Return to road · B' : 'Speedboat · B'
    boat.setAttribute('aria-label', boat.title)
    boat.setAttribute('aria-pressed', String(g.boating))
    boat.innerHTML = icon(g.boating ? CarFront : Ship)
    el('brake').innerHTML = icon(g.helicopter ? CircleDot : CircleParking)
    const labels = [
      [el('gas'), g.helicopter ? 'Climb' : g.flying ? 'Increase throttle' : 'Accelerate'],
      [reverseBtn, g.helicopter ? 'Descend and land' : g.flying ? 'Decrease throttle' : 'Brake and reverse'],
      [el('brake'), g.helicopter ? 'Brake to hover' : g.boating ? 'Slow down' : 'Handbrake'],
    ] as const
    for (const [button, label] of labels) {
      button.title = label
      button.setAttribute('aria-label', label)
    }
    el('rotorcraft').innerHTML = g.helicopter ? icon(CarFront) + 'Drive' : icon(Helicopter) + 'Helicopter'
    // Restart the tip for a direct aircraft switch (the flying class stays set).
    for (const animation of hint.getAnimations()) animation.currentTime = 0
    hint.innerHTML = g.helicopter
      ? '<span>↑ ↓ move · A D turn · W S altitude · Q E slide · Space hover</span><span>Stick to move & turn · ↑ climb · ↓ land<br>Release to slow into a hover · Drag to look</span>'
      : planeTips
    takeoffLabel.textContent = g.mode === 'flight' ? 'Drive' : 'Cessna 172'
    flightBtn.innerHTML = icon(g.flying ? CarFront : Plane)
    takeoffEl
      .querySelector('svg')!
      .replaceWith(createElement(g.mode === 'flight' ? CarFront : Plane, { 'aria-hidden': 'true' }))
    flightBtn.title = g.flying ? 'Return to road · P' : 'Fly Cessna 172 · P'
    flightBtn.setAttribute('aria-label', flightBtn.title)
    const modes = ['drive', 'walk', 'flight']
    for (let i = 0; i < 3; i++)
      modeBtns[i].setAttribute('aria-pressed', String(g.mode === modes[i]))
  }
  // Sync once now: this chunk loads lazily, so the mode may already be
  // set (enter() fired onMode into the no-op default before we wired
  // this) and the HUD would otherwise show the wrong mode until the
  // next switch.
  g.onMode()
  for (const [id, code] of Object.entries({
    left: 'KeyA',
    rightTurn: 'KeyD',
    gas: 'KeyW',
    reverse: 'KeyS',
    brake: 'Space',
    rear: 'KeyV',
  })) {
    const button = el(id)
    button.tabIndex = -1
    const pointers = new Set<number>()
    button.onpointerdown = (e) => {
      e.preventDefault()
      // Capture first: it throws for an already-released pointer, and
      // recording ownership before that would leak the id forever.
      try {
        button.setPointerCapture(e.pointerId)
      } catch {
        return
      }
      pointers.add(e.pointerId)
      g.keys.add(code)
      button.classList.add('held')
    }
    button.onlostpointercapture =
      button.onpointerup =
      button.onpointercancel =
        (e) => {
          pointers.delete(e.pointerId)
          if (pointers.size) return
          g.keys.delete(code)
          button.classList.remove('held')
        }
  }
  const stick = el('stick'),
    knob = stick.firstElementChild as HTMLElement
  let stickPointer: number | null = null
  let stickRect: DOMRect | undefined
  function joystick(e: PointerEvent) {
    if (e.pointerId !== stickPointer || !stick.hasPointerCapture(e.pointerId)) return
    // Cache the rect at pointerdown: reading it per move forces layout
    // after the knob transform write of the previous move.
    const r = stickRect ?? stick.getBoundingClientRect(),
      dx = e.clientX - r.left - r.width / 2,
      dy = e.clientY - r.top - r.height / 2
    const d = Math.hypot(dx, dy),
      scale = g.helicopter ? Math.min(1, Math.max(0, (d - 5) / 31)) / Math.max(d, 1) : 1 / Math.max(36, d)
    p.move.set(dx * scale, 0, -dy * scale)
    if (d > 42) g.keys.add('ShiftLeft')
    else g.keys.delete('ShiftLeft')
    knob.style.transform = `translate(${dx * scale * 34}px,${dy * scale * 34}px)`
  }
  stick.onpointerdown = (e) => {
    if (p.paused || stickPointer !== null) return
    try {
      stick.setPointerCapture(e.pointerId)
    } catch {
      return
    }
    stickPointer = e.pointerId
    stickRect = stick.getBoundingClientRect()
    joystick(e)
  }
  stick.onpointermove = joystick
  function resetStick() {
    const pointer = stickPointer
    if (pointer === null) return
    stickPointer = null
    stickRect = undefined
    p.move.setScalar(0)
    g.keys.delete('ShiftLeft')
    knob.style.transform = ''
    if (stick.hasPointerCapture(pointer)) stick.releasePointerCapture(pointer)
  }
  stick.onlostpointercapture =
    stick.onpointerup =
    stick.onpointercancel =
      (e) => {
        if (e.pointerId === stickPointer) resetStick()
      }
  // Rotation/browser chrome can move the fixed HUD during a drag. Discard
  // the old anchor instead of reading layout on every pointermove.
  window.addEventListener('resize', resetStick)
  window.addEventListener('blur', resetStick)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) resetStick()
  })
  const chart = document.createElement('canvas')
  chart.width = chart.height = 101
  const chartCtx = chart.getContext('2d')!
  const pixels = chartCtx.createImageData(101, 101)
  function drawChannel() {
    const field = g.boat.channel.shore
    for (let i=0; i<101*101; i++) {
      const x = Math.round(g.pos.x/20) + 1950 + i%101
      const z = 1250 - Math.round(g.pos.z/20) - Math.floor(i/101)
      const depth = x<0 || z<0 || x>4000 || z>2400 ? 0 : field?.[z*4001+x] ?? 90
      pixels.data[i*4] = depth ? 13 : 116
      pixels.data[i*4+1] = depth ? 44+Math.max(0,53-depth) : 121
      pixels.data[i*4+2] = depth ? 58+Math.max(0,42-depth) : 119
      pixels.data[i*4+3] = 248
    }
    chartCtx.putImageData(pixels,0,0)
    ctx.drawImage(chart,Math.round(g.pos.x/20)*20-1010,Math.round(g.pos.z/20)*20-1010,2020,2020)
  }
  const localMap = document.createElement('canvas')
  localMap.width = localMap.height = 1024
  let mapped: typeof p.ground.avenue.profiles | undefined
  const dashPattern = [5, 6],
    solidPattern: number[] = []
  function paintBlocks() {
    const a = p.ground.avenue
    if (mapped === a.profiles) return
    mapped = a.profiles
    const c = localMap.getContext('2d')!
    c.resetTransform()
    c.clearRect(0, 0, 1024, 1024)
    const sc = 1024 / 800
    c.setTransform(sc, 0, 0, sc, 512 - a.center.x * sc, 512 - a.center.y * sc)
    c.fillStyle = '#171d23'
    c.fillRect(a.center.x - 400, a.center.y - 400, 800, 800)
    // Reuse the resident 5 m elevation cells to trace water on the radar.
    const x0 = Math.floor(a.center.x / 5) * 5,
      z0 = Math.floor(a.center.y / 5) * 5
    c.fillStyle = '#184763'
    for (let z = z0 - 380; z <= z0 + 380; z += 5) {
      let start = Infinity
      for (let x = x0 - 380; x <= x0 + 385; x += 5) {
        if (x <= x0 + 380 && a.terrain(x, z) < 0.05) start = Math.min(start, x)
        else if (start < x) {
          c.fillRect(start - 2.5, z - 2.5, x - start, 5.25)
          start = Infinity
        }
      }
    }
    for (const [x, z, angle, l, width] of a.courts) {
      c.save()
      c.translate(x, z)
      c.rotate(angle)
      c.fillStyle = '#38443f'
      c.fillRect(-l * 0.5, -width * 0.5, l, width)
      c.strokeStyle = '#626f64'
      c.lineWidth = 1
      c.strokeRect(-l * 0.48, -width * 0.48, l * 0.96, width * 0.96)
      c.restore()
    }
    for (const f of a.obstacles) {
      c.fillStyle = f.h > 25 ? '#535b62' : '#3b4249'
      c.beginPath()
      c.moveTo(f.v[0], f.v[1])
      for (let j = 2; j < f.v.length; j += 2) c.lineTo(f.v[j], f.v[j + 1])
      c.closePath()
      for (const ring of f.holes) {
        c.moveTo(ring[0], ring[1])
        for (let j = 2; j < ring.length; j += 2) c.lineTo(ring[j], ring[j + 1])
        c.closePath()
      }
      c.fill('evenodd')
    }
    c.lineCap = 'round'
    const layers = new Map<number, typeof mapped>()
    for (const s of mapped) {
      const level = s.road.kind === 1 ? Math.max(1, s.road.layer ?? 1) : s.road.kind
      if (!layers.has(level)) layers.set(level, [])
      layers.get(level)!.push(s)
    }
    for (const level of [...layers.keys()].sort((a, b) => a - b)) {
      const lines = layers.get(level)!
      c.setLineDash(level < 0 ? dashPattern : solidPattern)
      for (const edge of [true, false])
        for (const s of lines) {
          const tier = s.road.tier
          c.strokeStyle = edge
            ? '#101113'
            : tier >= 3
              ? '#f4f1e6'
              : tier > 0
                ? '#c3cacb'
                : tier === -1
                  ? '#78797c'
                  : '#656669'
          if (level < 0 && !edge) c.strokeStyle = '#7e8184'
          c.lineWidth = Math.max(level < 0 ? 3 : s.road.width, tier >= 1 ? 5.4 : 2.7) + (edge ? (level > 0 ? 4 : 2) : 0)
          c.beginPath()
          c.moveTo(s.a, s.b)
          c.lineTo(s.a + s.dx * s.length, s.b + s.dz * s.length)
          c.stroke()
        }
    }
    c.setLineDash(solidPattern)
  }
  const ctx = document.querySelector<HTMLCanvasElement>('#mini canvas')!.getContext('2d')!
  ctx.textAlign = 'center'
  let radarSpeed = 0
  let previous = '',
    stamp = 0,
    lastLoad = -1,
    lastAltimeter = '',
    lastWarnClass = '',
    lastHorizon = ''
  // Minimap markers pre-filtered per amenities array: the full list is
  // thousands of entries, the metro/bike subset a handful.
  let markerSource: typeof p.ground.avenue.amenities | undefined
  let markers: typeof p.ground.avenue.amenities = []
  const setLoad = (load: number) => {
    // Quantise to 0.5%: on the 125 px rev bar that is sub-pixel, and it
    // stops a style recalc + gradient/mask repaint on every 65 ms tick
    // when the load is effectively unchanged.
    const quantized = Math.round(load * 2) / 2
    if (quantized === lastLoad) return
    lastLoad = quantized
    revEl.style.setProperty('--load', quantized + '%')
  }
  const digits = document.querySelector('strong')!,
    gearEl = el('gear'),
    streetEl = el('street'),
    altimeterEl = el('altimeter'),
    warnEl = el('flightWarn'),
    horizonBall = el('horizon').firstElementChild as HTMLElement,
    revEl = el('rev'),
    marker = new Path2D('M0 -20 L15 14 L0 8 L-15 14 Z')
  g.streetText = () => {
    updateMetro()
    if(g.metro)return
    const speed = String(Math.round(Math.abs(g.speed) * 3.6))
    if (digits.textContent !== speed) digits.textContent = speed
    const gear = g.boating ? (g.speed < -.1 ? 'R' : 'D') : g.helicopter ? 'H' : g.flying ? '✈' : g.gear < 0 ? 'R' : String(g.gear)
    if (gearEl.textContent !== gear) gearEl.textContent = gear
    if (previous !== g.street) {
      streetEl.textContent = previous = g.street
    }
    const a = g.avenue,
      now = performance.now()
    if (g.flying) {
      if (now - stamp < 65) return
      stamp = now
      const heading = ((Math.round((g.yaw * 180) / Math.PI) % 360) + 360) % 360
      const f = g.flight
      const altimeter =
        'AGL ' +
        Math.max(0, Math.round(f.agl)) +
        ' m · ALT ' +
        Math.round(g.pos.y) +
        ' m · HDG ' +
        String(heading).padStart(3, '0') +
        '°\nVS ' +
        (f.vspeed >= 0 ? '+' : '') +
        f.vspeed.toFixed(1) +
        (g.helicopter ? ' m/s · COLL ' : ' m/s · THR ') +
        Math.round(f.throttle * 100) +
        '%'
      if (altimeter !== lastAltimeter) altimeterEl.textContent = lastAltimeter = altimeter
      const warning = coarsePointer.matches && (f.state === 'crashed' || f.state === 'ditched')
        ? f.state.toUpperCase() + ' · PAUSE → RECOVER'
        : f.warning
      if (warnEl.textContent !== warning) warnEl.textContent = warning
      const warnClass =
        f.warning.startsWith('STALL') || f.warning.startsWith('ENGINE') ? 'amber' : ''
      if (warnClass !== lastWarnClass) warnEl.className = lastWarnClass = warnClass
      const horizon =
        'translateY(' +
        Math.round(f.pitch * 34) +
        'px) rotate(' +
        Math.round(f.bank * 1000) / 1000 +
        'rad)'
      if (horizon !== lastHorizon) horizonBall.style.transform = lastHorizon = horizon
      setLoad(f.throttle * 100)
      return
    }
    if ((!g.boating && !a.ready) || now - stamp < 65) return
    // Smooth in real time so shifts and brief impacts do not pump the map.
    const dt = Math.min(.25, (now - stamp) / 1000)
    const target = g.driving ? Math.min(1, Math.abs(g.speed) / 39) : 0
    radarSpeed += (target - radarSpeed) * (1 - Math.exp(-dt * (target > radarSpeed ? 4 : 2)))
    const range = g.driving ? radarSpeed * radarSpeed * (3 - 2 * radarSpeed) : 0
    stamp = now
    setLoad(Math.min(100, 6 + g.engine * 22 + (Math.abs(g.speed) * 7) / Math.max(1, g.gear)))
    if (!g.boating) paintBlocks()
    ctx.resetTransform()
    ctx.clearRect(0, 0, 372, 246)
    const lead = atlas.guiding ? 14 : 32
    const anchor = 140 + (g.speed >= 0 ? lead : -35) * range
    ctx.translate(186, anchor)
    ctx.save()
    ctx.rotate(-g.yaw)
    const zoom = g.boating ? .28 : g.driving
      ? (atlas.guiding ? 1.16 - .49 * range : 1.45 - .75 * range)
      : atlas.guiding ? 1.58 : 2.05
    ctx.scale(zoom, zoom)
    ctx.translate(-g.pos.x, -g.pos.z)
    if (g.boating) drawChannel()
    else ctx.drawImage(localMap, a.center.x - 400, a.center.y - 400, 800, 800)
    if (!g.boating && markerSource !== a.amenities) {
      markerSource = a.amenities
      markers = a.amenities.filter(([, , kind]) => kind === 'metro' || kind === 'bike')
    }
    if (!g.boating) for (const [x, z, kind] of markers) {
      if (kind !== 'metro' && g.driving) continue
      ctx.save()
      ctx.translate(x, z)
      ctx.rotate(g.yaw)
      ctx.scale(1.45 / zoom, 1.45 / zoom)
      ctx.fillStyle = '#101113'
      ctx.fillRect(-7, -7, 14, 14)
      ctx.fillStyle = '#eee'
      ctx.font = 'bold 11px sans-serif'
      ctx.fillText(kind === 'metro' ? 'M' : 'B', 0, 4)
      ctx.restore()
    }
    if (!g.driving && g.car.group.visible) {
      const pos = g.car.group.position
      ctx.fillStyle = 'white'
      ctx.fillRect(pos.x - 5, pos.z - 5, 10, 10)
    }
    atlas.radar(ctx, zoom)
    ctx.restore()
    ctx.fillStyle = '#ffcb36'
    ctx.strokeStyle = '#111'
    ctx.lineWidth = 5
    ctx.stroke(marker)
    ctx.fill(marker)
    const northX = -Math.sin(g.yaw) * 92,
      northY = -Math.cos(g.yaw) * 82 + 123 - anchor
    ctx.fillStyle = '#101010'
    ctx.beginPath()
    ctx.arc(northX, northY, 14, 0, 7)
    ctx.fill()
    ctx.fillStyle = 'white'
    ctx.font = 'bold 16px Arial'
    ctx.fillText('N', northX, northY + 6)
  }
}
