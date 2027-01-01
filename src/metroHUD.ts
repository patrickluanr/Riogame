import {
  nearMetro,
  nameOf,
  lineAt,
  lineColor,
  terminal,
  stations,
  routes,
  doorOpen,
  services,
  type Train,
} from './metro'
import type { Pilot } from './navigation'

const label = (node: HTMLElement, value: string) => {
  if (node.textContent !== value) node.textContent = value
}
const cap = (id: number) => nameOf(id).split(' / ')[0]

export function metroHUD(p: Pilot, hud: HTMLElement) {
  const g = p.ground
  const root = document.createElement('div')
  root.id = 'metroUI'
  root.innerHTML = `
    <div id="metroTop" hidden>
      <button id="metroRoute" aria-label="Plan metro trip"><strong>M</strong><span><b></b><small></small></span><i>⌄</i></button>
      <button id="metroExit">Saída ↗</button>
    </div>
    <div id="metroActions"><button id="metroMain" hidden></button><button id="metroOther" hidden></button></div>`
  hud.append(root)
  const get = (s: string) => root.querySelector<HTMLElement>(s)!
  const top = get('#metroTop'),
    main = get('#metroMain'),
    other = get('#metroOther'),
    exit = get('#metroExit')
  const badge = get('strong'),
    title = get('b'),
    subtitle = get('small')
  const menu = document.createElement('dialog')
  menu.id = 'metroPlan'
  menu.innerHTML = `<header><b>MetrôRio</b><button aria-label="Close">×</button></header>
    <p>Choose a destination for directions and automatic alighting.</p>
    <button class="freeRide">Free ride</button><section></section><footer></footer>`
  document.body.append(menu)
  const section = menu.querySelector('section')!,
    footer = menu.querySelector('footer')!
  const close = () => {
    if (!menu.open) return
    menu.close()
    p.paused = false
    g.setPaused(false)
    p.cancel()
  }
  menu.querySelector('header button')!.addEventListener('click', close)
  menu.querySelector('.freeRide')!.addEventListener('click', () => {
    g.metro?.plan(-1)
    close()
  })
  menu.oncancel = (e) => {
    e.preventDefault()
    close()
  }
  menu.onclick = (e) => {
    if (e.target === menu) close()
  }
  get('#metroRoute').onclick = () => {
    const m = g.metro
    if (!m || p.paused) return
    p.cancel()
    p.paused = true
    g.setPaused(true)
    section.replaceChildren()
    for (const [line, order] of [
      [1, routes[0].order.slice(0, 20)],
      [2, routes[1].order],
      [4, routes[0].order.slice(19)],
    ] as const) {
      const column = document.createElement('div'),
        h = document.createElement('h3')
      column.style.setProperty('--line', lineColor[line])
      h.textContent = 'Linha ' + line
      column.append(h)
      for (const id of order) {
        const button = document.createElement('button')
        button.textContent = nameOf(id)
        if (id === m.next) {
          button.className = 'present'
          button.textContent += '  •'
        }
        if (id === m.target) button.classList.add('target')
        button.onclick = () => {
          m.plan(id)
          close()
        }
        column.append(button)
      }
      section.append(column)
    }
    footer.replaceChildren()
    if (!m.onboard) {
      const exits = stations[m.station].access
      footer.append('Street exit ')
      const picker = document.createElement('select')
      picker.setAttribute('aria-label', 'Station exit')
      for (const [i, a] of exits.entries()) {
        const opt = new Option(
          i + 1 + ' · ' + (a.name || nameOf(m.station)) + (a.inferred ? ' (estimated)' : ''),
          String(i),
        )
        picker.add(opt)
      }
      picker.value = String(m.access)
      picker.onchange = () => {
        m.access = +picker.value
      }
      footer.append(picker)
    }
    queued = undefined
    menu.showModal()
    section.scrollTop = 0
  }
  let queued: Train | undefined
  function use(second = false) {
    if (p.paused || g.mode !== 'walk') return
    const m = g.metro
    if (!m) {
      const site = nearMetro(g.pos.x, g.pos.z)
      if (site) g.enterMetro(site.id, site.access)
      return
    }
    if (m.trip) {
      m.fast = !m.fast
      return
    }
    if (m.onboard) {
      if (second && m.onboard.clock < 11.7) m.onboard.clock = 11.69
      else if (!second && m.alight()) {
        g.yaw = Math.PI
        g.pitch = 0.02
      }
      return
    }
    if (!m.atPlatform) {
      m.lift()
      g.pitch = 0.03
      g.yaw = 0
      return
    }
    const t = second ? m.departures.find((t) => t !== m.selected) : m.selected
    if (!t) return
    if (queued === t) {
      queued = undefined
      return
    }
    if (!second && m.guide && t.service !== m.guide.service) {
      if (t.clock < 0) t.service = m.guide.service
      else t.clock = Math.max(11.6, t.clock)
    }
    queued = t
  }
  main.onclick = () => use()
  other.onclick = () => use(true)
  exit.onclick = () => g.leaveMetro()
  document.addEventListener(
    'keydown',
    (e) => {
      if (menu.open) {
        if (e.code === 'Escape') {
          e.preventDefault()
          e.stopImmediatePropagation()
          close()
        }
        return
      }
      if (p.paused || e.altKey || e.ctrlKey || e.metaKey || e.repeat || g.mode !== 'walk') return
      if (e.code === 'KeyE' || (e.code === 'KeyQ' && g.metro && !other.hidden)) use(e.code === 'KeyQ')
      if (e.code === 'KeyT' && g.metro) get('#metroRoute').click()
    },
    true,
  )
  function action(node: HTMLElement, text: string, color: string) {
    if (node.hidden) node.hidden = false
    label(node, text)
    if (node.dataset.color !== color) {
      node.style.setProperty('--line', color)
      node.dataset.color = color
    }
  }
  const key = matchMedia('(pointer: coarse)').matches ? ['', ''] : ['E  ·  ', 'Q  ·  ']
  return () => {
    const m = g.metro
    if (hud.classList.contains('inMetro') !== !!m) hud.classList.toggle('inMetro', !!m)
    if (top.hidden === !!m) top.hidden = !m
    if (!m) {
      queued = undefined
      if (!other.hidden) other.hidden = true
      const site = g.mode === 'walk' && nearMetro(g.pos.x, g.pos.z)
      if (site) action(main, key[0] + 'Metrô  ·  ' + cap(site.id), '#299ed3')
      else if (!main.hidden) main.hidden = true
      return
    }
    if (queued) {
      if (!m.atPlatform || m.onboard || !m.departures.includes(queued)) queued = undefined
      else if (
        (!m.guide || m.guide.side !== queued.side || m.guide.service === queued.service) &&
        m.board(queued)
      ) {
        g.yaw = queued.side === 1 ? 0 : Math.PI
        g.pitch = 0.02
        queued = undefined
      }
    }
    const { trip, onboard: t, station: id, guide } = m
    exit.hidden = !!t
    const line = t ? lineAt(t.service, id, t.side) : guide ? lineAt(guide.service, id, guide.side) : 0
    label(badge, line ? String(line) : 'M')
    const color = line ? lineColor[line] : '#1582b5'
    if (badge.dataset.color !== color) {
      badge.style.background = color
      badge.dataset.color = color
    }
    label(title, trip ? '→ ' + cap(trip.to) : nameOf(id))
    const change = m.path.find((l) => l.service !== guide?.service)
    let sub =
      m.target === id && !trip
        ? 'Arrived  ·  Saída ↗'
        : change
          ? 'Change at ' + cap(change.from)
          : m.target >= 0
            ? 'To ' + cap(m.target)
            : 'Plan trip  ·  41 stations'
    if (trip)
      sub =
        Math.round(m.speed * 3.6) +
        ' km/h   ·   ' +
        Math.round(trip.track.length - trip.distance) +
        ' m   ·   ' +
        sub
    label(subtitle, sub)
    if (trip) {
      action(main, key[0] + (m.fast ? 'Normal speed' : 'Speed up  ×8'), color)
      other.hidden = true
    } else if (t) {
      const open = doorOpen(t.clock) > 0.88
      action(main, open ? key[0] + 'Alight' : t.clock < 2 ? 'Opening…' : 'Doors closing', color)
      other.hidden = t.clock >= 11.7
      if (!other.hidden)
        action(other, key[1] + 'Depart  ·  ' + Math.max(0, Math.ceil(14.7 - t.clock)) + 's', color)
    } else if (!m.atPlatform) {
      action(main, key[0] + 'Lift to platform', '#ffba2f')
      other.hidden = true
    } else {
      const a = m.selected,
        b = m.departures.find((q) => q !== a)
      for (const [j, q] of [a, b].entries()) {
        const button = j ? other : main
        if (!q) {
          button.hidden = true
          continue
        }
        const service = j === 0 && guide ? guide.service : q.unloading ? services(id, q.side)[0] : q.service
        const ln = lineAt(service, id, q.side)
        const ready = doorOpen(q.clock) > 0.88 && q.service === service
        const wait = queued === q ? 'Cancel wait' : ready ? 'Board' : 'Wait'
        const dep = ready ? '  ·  ' + Math.ceil(14 - q.clock) + 's' : ''
        action(button, key[j] + wait + '   ' + ln + '  ' + cap(terminal(service, q.side)) + dep, lineColor[ln])
      }
    }
  }
}
