import {routes,stations,lineColor,lineAt} from './metro'
import { asset, read, fetchJson } from './data'
import type { Point, Route } from './gps'

const format = (m: number) => (m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(1) + ' km')
const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
const gold = '#ffca37',
  cyan = '#49e4ff'
type Place = [string, number, number, string?, string?]
type Player = {
  pos: { x: number; z: number }
  driving: boolean
  flying: boolean
  boating: boolean
  yaw: number
}

export function cityMap(g: Player, resume: () => void) {
  const dialog = document.createElement('dialog')
  dialog.id = 'atlas'
  dialog.setAttribute('aria-label', 'Rio de Janeiro city map')
  dialog.innerHTML = `
 <canvas aria-label="Pan and zoom the map. Tap to set a waypoint."></canvas>
 <div class="atlasSearch"><input type="search" placeholder="Search Rio de Janeiro" aria-label="Search map"><div></div></div>
 <button class="atlasClose" aria-label="Close map">×</button>
 <div class="atlasTools"><button aria-label="Zoom in">+</button><button aria-label="Zoom out">−</button><button aria-label="Center on player">◎</button><button aria-label="Fit route or city">↔</button></div>
 <div class="atlasBar"><div><b>RIO DE JANEIRO</b><span aria-live="polite"></span></div><button hidden>Clear</button><button>Resume</button></div>`
  document.body.append(dialog)
  const canvas = dialog.querySelector('canvas')!,
    ctx = canvas.getContext('2d')!
  const [close, plus, minus, center, overview, clear, done] = dialog.querySelectorAll('button')
  const input = dialog.querySelector('input')!,
    results = dialog.querySelector('.atlasSearch div')!
  const status = dialog.querySelector('span')!,
    title = dialog.querySelector('b')!
  const distance = document.getElementById('gpsDistance')!
  const chart = new Image()
  const metroStops: Place[] = stations.map(({name,access:[a]})=>['Metrô · '+name,a.x,a.z,'Estação'])
  const markers: [number, number, number, number, string][] = []
  const icons: Record<string, Path2D> = {
    Polícia: new Path2D('M0 -6L5 -4V0Q5 4 0 6Q-5 4 -5 0V-4ZM-2 0H2M0 -2V2'),
    Bombeiros: new Path2D('M0 6Q-8 4 -4 -3L-2 0Q1 -3 0 -6Q10 3 0 6Z'),
    Clínica: new Path2D('M-5 0H5M0 -5V5'),
    Escola: new Path2D('M-6 -2L0 -5L6 -2L0 1ZM-4 0V4Q0 6 4 4V0'),
    Correios: new Path2D('M-6 -4H6V4H-6ZM-6 -4L0 1L6 -4'),
    Mercado: new Path2D('M-6 -5H-4L-2 2H4L6 -3H-3M-2 5H-1M3 5H4'),
    Biblioteca: new Path2D('M0 -3L-5 -5V4L0 6L5 4V-5L0 -3V6'),
    Posto: new Path2D('M-6 5H3M-5 5V-5H1V5M-4 -1H0M1 0H3V3Q5 5 5 2V-2L3 -5'),
    Museu: new Path2D('M-6 -2L0 -6L6 -2ZM-4 0V4M0 0V4M4 0V4M-6 6H6'),
    Mirante: new Path2D('M-6 4L-1 -5L4 4ZM2 0L4 -2L7 4H4'),
    Hospital: new Path2D('M-5 -1H-1V-5H1V-1H5V1H1V5H-1V1H-5Z'),
    Estação: new Path2D('M-5 5V-5L0 2L5 -5V5'),
    Barcas: new Path2D('M-6 0L0 -2L6 0L4 4H-4ZM-3 -1V-5H3V-1M-6 6H6'),
  }
  const tiles = new Map<number, ImageBitmap>()
  let visibleCells: number[] = []
  let roads: Path2D[] = []
  function cells() {
    const out: number[] = []
    if (scale < 0.43) return out
    const i = (x + 40000) / 2000,
      j = (z + 24000) / 2000
    const w = width / scale / 4000,
      h = height / scale / 4000
    for (let row = Math.max(0, Math.floor(j - h)); row <= Math.min(23, j + h); row++)
      for (let col = Math.max(0, Math.floor(i - w)); col <= Math.min(39, i + w); col++)
        out.push(row * 40 + col)
    return out
      .sort(
        (a, b) =>
          Math.hypot((a % 40) + 0.5 - i, Math.floor(a / 40) + 0.5 - j) -
          Math.hypot((b % 40) + 0.5 - i, Math.floor(b / 40) + 0.5 - j),
      )
      .slice(0, 9)
  }
  function releaseTiles() {
    for (const tile of tiles.values()) tile.close()
    tiles.clear()
  }
  let width = 0,
    height = 0,
    x = 0,
    z = 0,
    scale = 1,
    frame = 0,
    timer = 0
  let worker: Worker | undefined,
    viewID = 0,
    routeID = 0,
    labels: [string, number, number, number][] = []
  let suffix = new Float64Array(0)
  let pin: Point | undefined,
    route: Route | null = null,
    remaining = 0,
    index = 0,
    progress: Point = [0, 0]
  let requested = 0,
    pending = false,
    lastMode = '',
    lastOrigin: Point = [0, 0],
    message = '',
    places: Place[] = []
  const pos = (): Point => [g.pos.x, g.pos.z]
  const mode = () => (g.boating || g.flying ? 'Direct' : g.driving ? 'Drive' : 'Walk')
  const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])
  function render() {
    if (dialog.open && !frame)
      frame = requestAnimationFrame(() => {
        frame = 0
        draw()
      })
  }
  function info() {
    const text = !pin ? 'Tap the map to set a waypoint' : message || mode() + ' · ' + format(remaining)
    if (dialog.open) {
      status.textContent = text
      clear.hidden = !pin
    }
    if (distance.hidden !== !pin) distance.hidden = !pin
    const readout = message || (mode() === 'Direct' ? '↗ ' : 'GPS  ') + format(remaining)
    if (distance.textContent !== readout) distance.textContent = readout
    render()
  }
  function reset() {
    routeID++
    pin = undefined
    route = null
    pending = false
    message = ''
    title.textContent = 'RIO DE JANEIRO'
    info()
  }
  function connect() {
    if (worker) return worker
    const w = new Worker(new URL('./gps.worker.ts', import.meta.url), { type: 'module' })
    worker = w
    w.onmessage = ({ data }) => {
      if (data.type === 'block') {
        if (!dialog.open || !visibleCells.includes(data.cell)) {
          data.tile.close()
          return
        }
        tiles.get(data.cell)?.close()
        tiles.set(data.cell, data.tile)
        render()
        return
      }
      if (data.type === 'view') {
        if (data.id !== viewID) return
        if (!data.error) {
          roads = paths(data.lines)
          labels = data.names
          render()
        }
        return
      }
      if (data.id !== routeID) return
      pending = false
      route = data.route
      message = data.error ? 'GPS unavailable' : route ? '' : 'No road route'
      if (route) {
        remaining = route.distance
        index = 0
        progress = route.path[0]
        suffix = new Float64Array(route.path.length)
        for (let j = suffix.length - 2; j >= 0; j--)
          suffix[j] = suffix[j + 1] + dist(route.path[j], route.path[j + 1])
      }
      info()
    }
    w.onerror = () => {
      w.terminate()
      worker = undefined
      pending = false
      message = 'GPS unavailable'
      info()
    }
    return w
  }
  function request() {
    if (!pin) return
    routeID++
    lastMode = mode()
    lastOrigin = pos()
    route = null
    pending = false
    requested = performance.now()
    if (lastMode === 'Direct') {
      remaining = dist(pos(), pin)
      message = ''
      info()
      return
    }
    message = 'Routing…'
    pending = true
    info()
    connect().postMessage({ type: 'route', id: routeID, start: lastOrigin, end: pin, walk: !g.driving })
  }
  function target(point: Point, name = 'Waypoint') {
    pin = point
    title.textContent = name
    results.replaceChildren()
    input.blur()
    request()
  }
  function update() {
    if (!pin) return
    if (mode() !== lastMode) {
      request()
      return
    }
    const here = pos()
    if (dist(here, pin) < 12) {
      reset()
      return
    }
    if (mode() === 'Direct') {
      remaining = dist(here, pin)
      info()
      return
    }
    const retry = performance.now() - requested > 2200
    if (!route) {
      if (!pending && retry && dist(here, lastOrigin) > 35) request()
      return
    }
    const path = route.path
    let best = Infinity,
      nextIndex = index
    let ahead = 0
    for (let i = index; i < path.length - 1 && ahead < 240; i++) {
      const [a, b] = path[i],
        dx = path[i + 1][0] - a,
        dz = path[i + 1][1] - b
      const t = Math.max(0, Math.min(1, ((here[0] - a) * dx + (here[1] - b) * dz) / (dx * dx + dz * dz || 1)))
      const q: Point = [a + t * dx, b + t * dz],
        gap = dist(q, here)
      if (gap < best) {
        progress = q
        best = gap
        nextIndex = i
      }
      ahead += Math.hypot(dx, dz)
    }
    if (best > (g.driving ? 32 : 22) && retry && dist(here, lastOrigin) > 20) {
      request()
      return
    }
    index = nextIndex
    remaining = dist(progress, path[index + 1]) + suffix[index + 1]
    if (remaining < 12 && best < 18) {
      if (dist(here, pin) < 32) {
        reset()
        return
      }
      message = 'Road end · ' + format(dist(here, pin))
    } else message = ''
    info()
  }
  function trace(c: CanvasRenderingContext2D, s: number, mini = false) {
    if (!pin) return
    c.save()
    c.lineJoin = c.lineCap = 'round'
    c.beginPath()
    if (route) {
      c.moveTo(...progress)
      for (let i = index + 1; i < route.path.length; i++) {
        const pt = route.path[i]
        c.lineTo(...pt)
        if (mini && dist(pt, pos()) > 500) break
      }
      c.lineWidth = (mini ? 17 : 8) / s
      c.strokeStyle = '#07131c'
      c.stroke()
      c.lineWidth = (mini ? 11 : 5) / s
      c.strokeStyle = cyan
      c.stroke()
      const last = route.path[route.path.length - 1]
      c.beginPath()
      c.moveTo(...last)
    } else c.moveTo(...pos())
    if (route || mode() === 'Direct') {
      c.setLineDash([4 / s, 5 / s])
      c.lineWidth = 2 / s
      c.lineTo(...pin)
      c.strokeStyle = cyan
      c.stroke()
    }
    c.setLineDash([])
    c.beginPath()
    c.arc(...pin, (mini ? 12 : 8) / s, 0, Math.PI * 2)
    c.fillStyle = cyan
    c.fill()
    c.lineWidth = 3 / s
    c.strokeStyle = '#051322'
    c.stroke()
    c.restore()
  }
  function streets() {
    clearTimeout(timer)
    const id = ++viewID
    timer = window.setTimeout(() => {
      if (!dialog.open) return
      visibleCells = cells()
      for (const [id, tile] of tiles)
        if (!visibleCells.includes(id)) {
          tile.close()
          tiles.delete(id)
        }
      connect().postMessage({
        cells: visibleCells.filter((id) => !tiles.has(id)),
        type: 'view',
        id,
        x,
        z,
        w: (width / scale) * 0.62,
        h: (height / scale) * 0.62,
        scale,
      })
    }, 85)
  }
  function move() {
    scale = Math.min(6, Math.max(Math.min(width / 80000, height / 48000), scale))
    x = Math.min(40000, Math.max(-40000, x))
    z = Math.min(24000, Math.max(-24000, z))
    render()
    streets()
  }
  function zoom(f: number, u = width / 2, v = height / 2) {
    const old = scale
    scale *= f
    move()
    x += (u - width / 2) * (1 / old - 1 / scale)
    z += (v - height / 2) * (1 / old - 1 / scale)
    move()
  }
  function resize() {
    if (!dialog.open) return
    width = canvas.clientWidth
    height = canvas.clientHeight
    const ratio = Math.min(devicePixelRatio, 2)
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    move()
  }
  function paths(lines: Float32Array) {
    const roads = [new Path2D(), new Path2D(), new Path2D(), new Path2D()]
    for (let i = 0; i < lines.length; i += 5) {
      const t = lines[i],
        p = roads[t < 0 ? 0 : t < 2 ? 1 : t < 4 ? 2 : 3]
      p.moveTo(lines[i + 1], lines[i + 2])
      p.lineTo(lines[i + 3], lines[i + 4])
    }
    return roads
  }
  function draw() {
    const r = canvas.width / width
    ctx.setTransform(r, 0, 0, r, 0, 0)
    ctx.fillStyle = '#102331'
    ctx.fillRect(0, 0, width, height)
    ctx.save()
    ctx.translate(width / 2, height / 2)
    ctx.scale(scale, scale)
    ctx.translate(-x, -z)
    if (chart.naturalWidth) ctx.drawImage(chart, -40000, -24000, 80000, 48000)
    ctx.fillStyle = scale > 0.42 ? '#040910b5' : '#04091693'
    ctx.fillRect(-40000, -24000, 80000, 48000)
    if (scale >= 0.43)
      for (const [cell, tile] of tiles)
        ctx.drawImage(tile, (cell % 40) * 2000 - 40000, Math.floor(cell / 40) * 2000 - 24000, 2000, 2000)
    ctx.lineCap = 'round'
    // Continuous black casings across intersections and finer lanes at close zoom.
    for (const border of [true, false])
      roads.forEach((p, i) => {
        ctx.strokeStyle = border ? '#10151a' : ['#71837c', '#9ca5aa', '#d3d7d6', '#fff3d7'][i]
        ctx.lineWidth =
          Math.max([0.65, 1.2, 1.65, 2.3][i] / scale, [1, 3.7, 5.8, 8][i]) + (border ? 1.8 / scale : 0)
        ctx.stroke(p)
      })
    // Draw the same alignments used to drive the trains. The thinner
    // green stroke leaves orange edges visible on the shared trunk.
    if(scale>.013){
      for(const [i,line]of routes.entries()){
        for(const [k,leg]of line.legs.entries()){
          ctx.beginPath()
          for(const [u,v]of leg)ctx.lineTo(u,v)
          ctx.lineWidth=(i===1?2.2:4)/scale
          ctx.strokeStyle=lineColor[lineAt(i,line.order[k],1)]
          ctx.stroke()
        }
      }
      for(const station of stations){
        ctx.fillStyle='#fafafa';ctx.strokeStyle='#0b1b27';ctx.lineWidth=1.5/scale
        ctx.beginPath();ctx.arc(station.x,station.z,3.5/scale,0,Math.PI*2);ctx.fill();ctx.stroke()
      }
    }
    trace(ctx, scale)
    ctx.restore()
    function screen(a: number, b: number): Point {
      return [(a - x) * scale + width / 2, (b - z) * scale + height / 2]
    }
    ctx.textAlign = 'center'
    ctx.lineJoin = 'round'
    ctx.lineWidth = 3
    ctx.strokeStyle = '#0d131a'
    const [px, py] = screen(...pos())
    const used: number[][] = [
      [px - 16, py, px + 16],
      [px - 16, py + 15, px + 16],
    ]
    // Reserve a corridor around the route so captions never obscure turns.
    if (route) {
      let [u, v] = screen(...progress)
      for (let i = index + 1; i < route.path.length; i++) {
        const [a, b] = screen(...route.path[i])
        if (
          Math.max(u, a) >= 0 &&
          Math.min(u, a) <= width &&
          Math.max(v, b) >= 0 &&
          Math.min(v, b) <= height
        ) {
          const count = Math.max(1, Math.ceil(Math.hypot(a - u, b - v) / 16))
          for (let j = 0; j < count; j++) {
            const px = u + ((a - u) * j) / count
            used.push([px - 8, v + ((b - v) * j) / count, px + 8])
          }
        }
        u = a
        v = b
      }
    }
    const shown = new Set<string>()
    if (pin) {
      const [mx, my] = screen(...pin)
      used.push([mx - 10, my, mx + 10])
    }
    function label(name: string, a: number, b: number, big: boolean) {
      const [u, v] = screen(a, b)
      if (
        shown.has(name) ||
        u < 5 ||
        u > width - 5 ||
        v < 76 ||
        v > height - 99 ||
        (u > width - 72 && v > height - 238)
      )
        return
      ctx.font = big ? 'bold 13px Inter Variable, sans-serif' : '11px Inter Variable, sans-serif'
      const half = ctx.measureText(name).width / 2
      if (u - half < 2 || u + half > width - 2) return
      if (used.some(([l, y, r]) => Math.abs(y - v) < 23 && l < u + half + 14 && r > u - half - 14)) return
      shown.add(name)
      used.push([u - half, v, u + half])
      ctx.fillStyle = big ? 'white' : '#e2e8e9'
      ctx.strokeText(name, u, v)
      ctx.fillText(name, u, v)
    }
    if (scale < 0.8) for (const [name, a, b] of districts) label(name.toUpperCase(), a, b, true)
    markers.length = 0
    if (scale > 0.115)
      for (const [name, a, b, category] of sights) {
        if (scale < .45 && (category === 'Escola' || category === 'Clínica')) continue
        const [u, v] = screen(a, b)
        if (u < 16 || u > width - 16 || v < 82 || v > height - 100 || (u > width - 78 && v > height - 242))
          continue
        if (used.some(([l, y, r]) => Math.abs(y - v) < 33 && l < u + 27 && r > u - 27)) continue
        used.push([u - 14, v, u + 14])
        ctx.fillStyle = '#12171c'
        ctx.beginPath()
        ctx.arc(u, v, 10, 0, 7)
        ctx.fill()
        ctx.strokeStyle = '#e8e9dd'
        ctx.lineWidth = 1.4
        ctx.stroke()
        ctx.font = 'bold 12px sans-serif'
        ctx.fillStyle = category === 'Hospital' ? '#ff9386' : '#fff4d7'
        markers.push([u, v, a, b, name])
        const icon = category && icons[category]
        if (icon) {
          ctx.save()
          ctx.translate(u, v)
          ctx.strokeStyle = ctx.fillStyle
          ctx.lineCap = 'round'
          ctx.stroke(icon)
          ctx.restore()
        } else ctx.fillText('★', u, v + 4)
        ctx.strokeStyle = '#0d131a'
        ctx.lineWidth = 3
        if (scale > 0.65) label(name, a, b + 28 / scale, false)
      }
    if (scale > 0.23) for (const [name, a, b] of labels) label(name, a, b, false)
    ctx.save()
    ctx.translate(...screen(...pos()))
    ctx.rotate(g.yaw)
    const arrow = new Path2D('M0 -14 L10 10 L0 6 L-10 10 Z')
    ctx.fillStyle = gold
    ctx.stroke(arrow)
    ctx.fill(arrow)
    ctx.restore()
    const bar = 10 ** Math.floor(Math.log10(128 / scale))
    const unit = bar * ([5, 2, 1].find((v) => bar * v * scale < 129) ?? 1)
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'left'
    ctx.font = 'bold 11px sans-serif'
    ctx.fillRect(18, height - 99, unit * scale, 2)
    ctx.strokeText(format(unit), 18, height - 105)
    ctx.fillText(format(unit), 18, height - 105)
  }
  const sights: Place[] = []
  const districts: Place[] = []
  const keys = new Map<Place, string>()
  const categories = new Map<Place, string>()
  function search() {
    results.replaceChildren()
    const query = normalize(input.value.trim())
    if (!query) return
    const hits = []
    for (const place of places) {
      const key = keys.get(place)!
      if (categories.get(place) === query) {
        // Centre category searches on the area currently being browsed.
        const distance = Math.hypot(place[1] - x, place[2] - z)
        hits.push({ place, rank: -1 / (1 + distance) })
      } else if (key.includes(query)) hits.push({ place, rank: key === query ? 0 : key.startsWith(query) ? 1 : 2 })
      else if (categories.get(place)?.includes(query)) hits.push({ place, rank: 3 })
    }
    hits.sort((a, b) => a.rank - b.rank)
    for (const {
      place: [name, a, b, category, district],
    } of hits.slice(0, 6)) {
      const btn = document.createElement('button')
      btn.textContent = name + (district ? ' · ' + district : category ? ' · ' + category : '')
      btn.onclick = () => {
        x = a
        z = b
        scale = 0.79
        input.value = ''
        target([a, b], name)
        move()
      }
      results.append(btn)
    }
  }
  input.oninput = search
  async function load() {
    const [data, roads, areas] = await Promise.all([
      read('data/destinations.bin'),
      fetchJson<Place[]>('data/places.json'),
      fetchJson<Place[]>('data/bairros.json'),
    ])
    const rows: Place[] = JSON.parse(new TextDecoder().decode(data))
    districts.push(...areas)
    for (const row of rows)
      if (
        row[3] &&
        [
          'Museu',
          'Mirante',
          'Estação',
          'Hospital',
          'Forte',
          'Estádio',
          'Barcas',
          'Posto', 'Polícia', 'Bombeiros', 'Clínica', 'Escola', 'Correios', 'Mercado', 'Biblioteca',
          'Teatro',
          'Monumento',
        ].includes(row[3])
      )
        sights.push(row)
    sights.unshift(...metroStops)
    places = [...districts, ...metroStops, ...rows, ...roads.map(([n, a, b]): Place => [n, a, b])]
    for (const place of places) {
      keys.set(place, normalize(place[0]))
      if (place[3]) categories.set(place, normalize(place[3]))
    }
    search()
    render()
  }
  function home() {
    ;[x, z] = pos()
    scale = Math.min(width, height) / 1300
    move()
  }
  function fit() {
    if (!pin) {
      x = 0
      z = 0
      scale = Math.min(width / 80000, height / 48000)
    } else {
      let l = g.pos.x,
        r = l,
        t = g.pos.z,
        b = t
      for (const [u, v] of [...(route?.path ?? []), pin]) {
        l = Math.min(l, u)
        r = Math.max(r, u)
        t = Math.min(t, v)
        b = Math.max(b, v)
      }
      x = (l + r) / 2
      z = (t + b) / 2
      scale = Math.min((width - 112) / (r - l + 50), Math.max(60, height - 195) / (b - t + 50))
    }
    move()
  }
  center.onclick = home
  overview.onclick = fit
  plus.onclick = () => zoom(1.7)
  minus.onclick = () => zoom(1 / 1.7)
  const pointers = new Map<number, Point>()
  let tap: Point | undefined
  canvas.onpointerdown = (e) => {
    input.blur()
    results.replaceChildren()
    canvas.setPointerCapture(e.pointerId)
    const q: Point = [e.clientX, e.clientY]
    pointers.set(e.pointerId, q)
    tap = pointers.size === 1 ? q : undefined
  }
  canvas.onpointermove = (e) => {
    const prev = pointers.get(e.pointerId)
    if (!prev) return
    const q: Point = [e.clientX, e.clientY]
    if (tap && dist(tap, q) > 6) tap = undefined
    const other = [...pointers].find(([id]) => id !== e.pointerId)?.[1]
    if (other) {
      const mid: Point = [(other[0] + prev[0]) / 2, (other[1] + prev[1]) / 2]
      zoom(Math.max(1, dist(q, other)) / Math.max(1, dist(prev, other)), ...mid)
    }
    const f = other ? 2 : 1
    x -= (q[0] - prev[0]) / scale / f
    z -= (q[1] - prev[1]) / scale / f
    pointers.set(e.pointerId, q)
    move()
  }
  canvas.onpointerup = (e) => {
    if (pointers.delete(e.pointerId) && tap) {
      const hit = markers.find(([u, v]) => Math.hypot(e.clientX - u, e.clientY - v) < 17)
      if (hit) target([hit[2], hit[3]], hit[4])
      else target([x + (e.clientX - width / 2) / scale, z + (e.clientY - height / 2) / scale])
    }
    tap = undefined
  }
  canvas.onpointercancel = (e) => {
    pointers.delete(e.pointerId)
    tap = undefined
  }
  canvas.onwheel = (e) => {
    e.preventDefault()
    zoom(Math.exp(-e.deltaY * 0.002), e.clientX, e.clientY)
  }
  clear.onclick = reset
  close.onclick = done.onclick = () => dialog.close()
  let idle = 0
  dialog.onclose = () => {
    // Give the GL scene its memory back once the map is no longer in use.
    idle = window.setTimeout(() => {
      if (dialog.open) return
      canvas.width = canvas.height = 1
      chart.removeAttribute('src')
      roads = []
      releaseTiles()
      labels = []
      if (!pin) {
        worker?.terminate()
        worker = undefined
      }
    }, 15000)
    pointers.clear()
    input.value = ''
    results.replaceChildren()
    resume()
  }
  dialog.onkeydown = (e) => {
    e.stopPropagation()
    if (e.key === 'Escape' || (e.code === 'KeyN' && !e.repeat && e.target !== input)) {
      e.preventDefault()
      dialog.close()
    }
  }
  window.addEventListener('resize', resize)
  return {
    open() {
      clearTimeout(idle)
      chart.onload = render
      if (!chart.hasAttribute('src') || (chart.complete && !chart.naturalWidth))
        chart.src = asset('data/chart.webp')
      dialog.showModal()
      close.focus()
      resize()
      home()
      if (pin) fit()
      info()
      if (!places.length)
        void load().catch(() => {
          input.placeholder = 'Search unavailable'
        })
    },
    get guiding() {
      return !!route
    },
    get active() {
      return dialog.open
    },
    close() {
      dialog.close()
    },
    radar(c: CanvasRenderingContext2D, s: number) {
      if (pin) {
        update()
        trace(c, s, true)
      }
    },
  }
}
