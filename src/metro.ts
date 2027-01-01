// Coordinates are in the same projected metres as the city's paving tiles.
// Stations are identified by insertion order in the source route relations.
import network from './metroNetwork'
export const { stations, routes } = network
export type Access = (typeof stations)[number]['access'][number]
import {
  plans,
  stops as boundaries,
  railPoint,
  carFrame,
  localPoint,
  streetPoint,
  inHall,
  landing,
  lip,
  stairFraction,
} from './metroPlan'
export const nameOf = (id: number) => stations[id].name
export const surface = (id: number) => id >= 25
export const modern = (id: number) => id >= 19 && id <= 24
export const lineColor = ['#1582b5', '#f58220', '#079457', '#1582b5', '#f3b522']
export const lineAt = (service: number, station: number, side: number) =>
  service === 1 ? 2 : station > 19 || (station === 19 && side > 0) ? 4 : 1
export function terminal(service: number, side: number) {
  const stops = routes[service].order
  return stops[side > 0 ? stops.length - 1 : 0]
}
export function nearMetro(x: number, z: number) {
  let nearest: { id: number; access: Access; distance: number } | undefined
  for (const [id, station] of stations.entries()) {
    if (Math.abs(x - station.x) > 640 || Math.abs(z - station.z) > 640) continue
    for (const access of station.access) {
      const distance = Math.hypot(access.x - x, access.z - z)
      if (distance < (access.inferred ? 36 : 17) && (!nearest || distance < nearest.distance))
        nearest = { id, access, distance }
    }
  }
  return nearest
}
export function services(id: number, side: number) {
  return routes.flatMap(({ order }, service) => {
    const index = order.indexOf(id)
    return index >= 0 && order[index + side] !== undefined ? [service] : []
  })
}
export type Leg = { service: number; side: number; from: number; to: number }
// Shortest station sequence. Prefer staying on board in the common trunk.
export function itinerary(start: number, end: number, current = -1): Leg[] {
  const queue: { id: number; path: Leg[]; last: number }[] = [{ id: start, path: [], last: current }]
  const seen = new Set<string>()
  let best: Leg[] | undefined,
    changes = Infinity
  for (const { id, path, last } of queue) {
    if (best && path.length > best.length) break
    if (id === end) {
      const count = path.filter((leg, i) =>
        i > 0 ? leg.service !== path[i - 1].service : current >= 0 && leg.service !== current,
      ).length
      if (count < changes) {
        changes = count
        best = path
      }
      continue
    }
    const key = id + ':' + last
    if (seen.has(key)) continue
    seen.add(key)
    for (const side of [1, -1]) {
      const lines = services(id, side).sort((a, b) => Number(b === last) - Number(a === last))
      for (const service of lines) {
        const { order } = routes[service],
          to = order[order.indexOf(id) + side]
        queue.push({ id: to, last: service, path: [...path, { service, side, from: id, to }] })
      }
    }
  }
  return best ?? []
}

const tracks = boundaries.map((line) => line.slice(1).map((d, i) => ({ length: d - line[i] })))
// Track environment in projected metres. The bridge between São Conrado
// and Jardim Oceânico crosses the Canal da Joatinga.
export function sectionAt(service: number, distance: number) {
  const starts = boundaries[service]
  let i = 0
  while (i < starts.length - 2 && starts[i + 1] < distance) i++
  const u = (distance - starts[i]) / tracks[service][i].length
  const spans = routes[service].spans[i]
  const kind = (spans.find((row) => u <= row[0]) ?? spans[spans.length - 1])[1]
  return kind === 2 && service === 0 ? 3 : kind
}
export const doorAt = (z: number) => Math.max(-63.25, Math.min(63.25, Math.round((z - 2.75) / 5.5) * 5.5 + 2.75))
const clamp = (n: number) => Math.max(0, Math.min(1, n))
const smooth = (n: number) => clamp(n) ** 2 * (3 - 2 * clamp(n))
export function floorAt(z: number) {
  return stairFraction(z - 22, 44) * landing
}
export const doorOpen = (clock: number) => smooth(clock / 0.9) * smooth((14 - clock) / 1.1)
export const trainOffset = (clock: number, side: number) =>
  side * (clock < 0 ? Math.min(195, 2.8 * clock * clock) : -2.8 * Math.max(0, clock - 14.7) ** 2)
export type Train = { side: number; service: number; clock: number; unloading?: boolean }
function train(side: number, station: number, clock: number): Train {
  return { side, service: services(station, side)[0] ?? -1, clock }
}
export class Metro {
  station: number
  access: number
  x = 0
  z = 15
  // -2 is the island and its staircase, -1 is the shared mezzanine.
  level = -2
  walk: number[][] = []
  crossing?: { path: number[][]; leaving: boolean }
  exitChoice = 0
  get site() {
    return plans[this.station]
  }
  get baseYaw() {
    return this.trip ? this.coach.yaw : this.site.yaw
  }
  get coach() {
    const center = 22 * Math.min(5, Math.max(0, Math.floor((this.z + 66) / 22))) - 55
    return { ...carFrame(this.service, this.chainage, this.onboard?.side ?? 1, center), center }
  }
  get world() {
    if (!this.trip) return { ...streetPoint(this.site, this.x, this.z), y: this.site.y + this.y }
    const f = this.coach
    const v = this.z - f.center
    return {
      ...streetPoint(f, this.x - this.onboard!.side * 6.57, v * Math.cos(f.pitch)),
      y: f.y - v * Math.sin(f.pitch),
    }
  }
  y: number
  trains: Train[]
  onboard?: Train
  trip?: {
    from: number
    to: number
    track: (typeof tracks)[number][number]
    time: number
    duration: number
    distance: number
  }
  target = -1
  path: Leg[] = []
  fast = false
  speed = 0
  exited = false
  event = 0
  get available() {
    return this.trains.filter((t) => t.service >= 0 && !t.unloading)
  }
  get departures() {
    return this.trains.filter((t) => t.service >= 0 && services(this.station, t.side).length > 0)
  }
  get next() {
    return this.trip?.to ?? this.station
  }
  constructor(id: number, entry?: Access) {
    this.station = id
    this.access = Math.max(0, stations[id].access.indexOf(entry ?? stations[id].access[0]))
    this.exitChoice = this.access
    this.y = 0
    if (entry) this.enterAccess(0, -0.04)
    this.trains = [train(1, id, -5.2), train(-1, id, -7.7)]
  }
  plan(id: number) {
    this.target = id
    this.path = id < 0 ? [] : itinerary(this.next, id, this.onboard?.service)
  }
  get guide() {
    return this.path[0]
  }
  get atPlatform() {
    return this.level === -2 && (this.z <= 21.6 || (Math.abs(this.x) > 2.6 && this.z < 65))
  }
  get selected() {
    if (this.onboard) return this.onboard
    const side = this.guide?.side ?? (this.x < -0.35 ? -1 : 1)
    return this.departures.find((t) => t.side === side) ?? this.departures[0]
  }
  get service() {
    return this.onboard?.service ?? (surface(this.station) ? 1 : 0)
  }
  get chainage() {
    const i = routes[this.service].order.indexOf(this.station)
    return boundaries[this.service][i] + (this.trip?.distance ?? 0) * (this.onboard?.side ?? 1)
  }
  get position() {
    if (!this.trip || !this.trip.distance) {
      const { x, z } = this.site
      return { x, z }
    }
    const { x, z } = railPoint(this.service, this.chainage)
    return { x, z }
  }
  enterAccess(x: number, z: number) {
    this.level = this.access
    const gate = this.site.gates[this.access],
      p = streetPoint(gate, x, z)
    this.x = p.x
    this.z = p.z
    this.y = gate.y - this.site.y
  }
  private get height() {
    if (this.level === -2) return Math.abs(this.x) > 2.39 ? 0 : floorAt(this.z)
    if (this.level === -1) return landing
    const gate = this.site.gates[this.level],
      p = localPoint(gate, this.x, this.z)
    return landing + (gate.y - this.site.y - landing) * (1 - stairFraction(-p.z, gate.n))
  }
  // Optional assisted walking follows the same stairs, corners and wall tests as the stick.
  follow(out: boolean) {
    if (this.onboard) return
    if (this.walk.length) {
      this.walk = []
      return
    }
    const path = this.walk,
      exit = this.site.gates[this.exitChoice]
    if (this.level === -2) {
      if (!out) {
        path.push([0, 16])
        return
      }
      if (Math.abs(this.x) > 2.39 || this.z < 12) {
        const lane = this.x < 0 ? -2 : 2
        if (this.z > 21) path.push([this.x, 16])
        else path.push([lane, this.z], [lane, 16])
      }
      if (this.z <= 21 || Math.abs(this.x) > 2.39) path.push([0, 16])
      path.push([0, lip], [0, 49])
    } else if (this.level >= 0) {
      const g = this.site.gates[this.level]
      if (!out || this.level !== this.exitChoice) path.push(...g.path.slice(0, -1))
    } else {
      let best = Infinity,
        route: number[][] = []
      for (const g of this.site.gates)
        for (let i = 1; i < g.path.length; i++) {
          const [x, z] = g.path[i - 1],
            [a, b] = g.path[i]
          const t = clamp(((this.x - x) * (a - x) + (this.z - z) * (b - z)) / ((a - x) ** 2 + (b - z) ** 2 || 1))
          const u = x + (a - x) * t,
            v = z + (b - z) * t
          const d = Math.hypot(this.x - u, this.z - v)
          if (d < best) {
            best = d
            route = [[u, v], ...g.path.slice(i, -1)]
          }
        }
      path.push(...route)
    }
    if (out) {
      if (this.level !== this.exitChoice) path.push(...exit.path.slice(0, -1).reverse())
      const p = streetPoint(exit, 0, 0.65)
      path.push([p.x, p.z])
    } else path.push([0, lip], [0, 16])
  }
  assist(dt: number) {
    while (this.walk.length) {
      const [x, z] = this.walk[0],
        dx = x - this.x,
        dz = z - this.z
      const dist = Math.hypot(dx, dz)
      if (dist < 0.04) {
        this.walk.shift()
        continue
      }
      const k = Math.min(1, (4.6 * dt) / dist)
      this.move(k * dx, k * dz)
      if (Math.hypot(x - this.x, z - this.z) >= dist - 0.00001) this.walk = []
      return this.site.yaw + Math.atan2(dx, -dz)
    }
  }
  private passage(x: number, z: number) {
    if (this.level >= 0) {
      const gate = this.site.gates[this.level],
        p = localPoint(gate, x, z)
      if (Math.abs(p.x) > 0.93) return false
      if (p.z > 0) {
        this.exited = true
        this.walk = []
      }
      if (-p.z >= gate.length + 0.008) this.level = -1
      return true
    }
    if (z < lip && z > lip - 0.3 && Math.abs(x) < 2.05) {
      this.level = -2
      return true
    }
    for (const [i, gate] of this.site.gates.entries()) {
      const p = localPoint(gate, x, z)
      if (Math.abs(p.x) < 0.94 && p.z >= -gate.length - 0.006 && p.z < -gate.length + 0.28) {
        this.level = this.access = i
        return true
      }
    }
    if (!inHall(this.station, x, z)) return false
    if (z < 45.45 && z > 43.78 && Math.abs(x) < 2.7 && Math.abs(x - Math.round(x)) > 0.32) return false
    if (z < 47.95 && z > 46.15 && Math.abs(x) > 2.18 && Math.abs(x) < 3.36) return false
    return true
  }
  board(t: Train) {
    if (
      !this.available.includes(t) ||
      this.onboard ||
      !this.atPlatform ||
      t.service < 0 ||
      doorOpen(t.clock) < 0.88
    )
      return false
    this.walk = []
    const path: number[][] = []
    const side = t.side
    let z = this.z
    // Walk around the stairs or the column/bench island to change sides.
    if (this.x * side < 0) {
      if (z > 21) z = 18
      if (z < 10) {
        const col = Math.round((z + 5) / 12) * 12 - 5
        if (z > col - 1 && z < col + 4) z = col - 1
      }
      if (z !== this.z) path.push([-side * 3.22, this.z], [-side * 3.22, z])
      path.push([side * 2, z])
    }
    const door = doorAt(z)
    if (Math.abs(this.x) < 4.35 || Math.abs(this.z - door) > 0.57) path.push([side * 3.89, z])
    path.push([side * 4.62, door], [side * 6.57, door])
    this.crossing = { path, leaving: false }
    if (this.target === this.station) this.target = -1
    this.onboard = t
    this.plan(this.target)
    return true
  }
  alight() {
    const t = this.onboard
    if (!t || this.trip || this.crossing || doorOpen(t.clock) < 0.88) return false
    const z = doorAt(this.z)
    this.crossing = {
      path: [
        [t.side * 5.41, z],
        [t.side * 3.85, z],
      ],
      leaving: true,
    }
    return true
  }
  private throughDoor(dt: number) {
    const passage = this.crossing!
    const t = this.onboard!
    let remaining = 4.25 * dt
    while (passage.path.length) {
      const [x, z] = passage.path[0]
      const dx = x - this.x,
        dz = z - this.z,
        d = Math.hypot(dx, dz)
      if (d > remaining) {
        this.x += (dx * remaining) / d
        this.z += (dz * remaining) / d
        return
      }
      this.x = x
      this.z = z
      passage.path.shift()
      remaining -= d
    }
    this.crossing = undefined
    if (passage.leaving) {
      if (!services(this.station, t.side).includes(t.service)) t.unloading = true
      this.onboard = undefined
      this.plan(this.target)
    }
  }
  private step(dx: number, dz: number) {
    if (this.crossing) return
    const x = this.x + dx,
      z = this.z + dz,
      u = Math.abs(x),
      v = Math.abs(this.x)
    if (this.level !== -2) {
      if (!this.passage(x, z)) return
      this.x = x
      this.z = z
      return
    }
    const current = this.onboard
    if (current) {
      if (Math.abs(z) > 65.12 || x * current.side > 7.61) return
      if (u < 5.16) {
        if (!this.trip && doorOpen(current.clock) > 0.88 && Math.abs(z - doorAt(z)) < 0.57) this.alight()
        return
      }
      const aisle = Math.abs(z - doorAt(z)) < 0.86
      if (!aisle && (u < 5.93 || u > 7.24)) return
      if (Math.abs(z / 22 - Math.round(z / 22)) < 0.042 && Math.abs(u - 6.57) > 0.43) return
    } else {
      if (z < -68.4 || z > 70.6) return
      if (u > 4.68) {
        if (z < 65 && Math.abs(z - doorAt(z)) < 0.57) {
          const t = this.available.find((t) => t.side === Math.sign(x))
          if (t) this.board(t)
        }
        return
      }
      if (z > 21.65 && u > 2.39 !== v > 2.39) return
      if (z > 21.65 && u < 2.39 && u > 2.03) return
      if (z >= lip && u < 2.39) this.level = -1
      if (z < 10 && u < 1.12) {
        const col = Math.round((z + 5) / 12),
          gap = z + 5 - col * 12
        if (u < 0.61 && Math.abs(gap) < 0.68) return
        if (!(col % 2) && gap > 0.99 && gap < 3.65) return
      }
    }
    this.x = x
    this.z = z
  }
  move(dx: number, dz: number) {
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.12))
    for (let k = 0; k < n; k++) {
      this.step(dx / n, 0)
      this.step(0, dz / n)
    }
  }
  private depart(t: Train) {
    const { order } = routes[t.service],
      index = order.indexOf(this.station)
    const track = tracks[t.service][t.side > 0 ? index : index - 1]
    const duration = track.length / 20 + 20
    this.trip = { from: this.station, to: order[index + t.side], track, time: 0, duration, distance: 0 }
    this.plan(this.target)
  }
  tick(dt: number) {
    if (this.crossing) this.throughDoor(dt)
    if (this.trip) {
      const trip = this.trip,
        t = this.onboard!
      trip.time = Math.min(trip.duration, trip.time + dt * (this.fast ? 8 : 1))
      const left = trip.duration - trip.time
      // 1 m/s² acceleration, 72 km/h cruise, symmetric braking.
      this.speed = Math.min(trip.time, 20, left)
      trip.distance =
        trip.time < 20
          ? trip.time ** 2 * 0.5
          : left < 20
            ? trip.track.length - left ** 2 * 0.5
            : 20 * (trip.time - 10)
      if (left <= 0) {
        this.station = trip.to
        this.access = this.exitChoice = 0
        this.trip = undefined
        t.clock = 0
        const other = train(-t.side, this.station, -5)
        this.trains = [t, other]
        this.plan(this.target)
      }
    } else {
      for (const t of this.trains) {
        if (t.service < 0) continue
        if (this.crossing && t === this.onboard && t.clock >= 11.7) continue
        const was = t.clock
        t.clock += dt
        if (was < 11.7 && t.clock >= 11.7) this.event++
        if (t === this.onboard && t.clock >= 1.1) {
          const last = services(this.station, t.side).indexOf(t.service) < 0
          if (
            last ||
            this.target === this.station ||
            (this.guide && (this.guide.service !== t.service || this.guide.side !== t.side))
          ) {
            this.alight()
            if (last) t.unloading = true
          } else if (t.clock >= 14.7) this.depart(t)
        }
        if (t.clock >= 23) {
          const options = services(this.station, t.side)
          t.service = options[(options.indexOf(t.service) + 1) % options.length] ?? -1
          t.unloading = false
          t.clock = -8.25
        }
      }
    }
    const goal = this.height
    this.y += (goal - this.y) * (1 - Math.exp(-dt * 26))
  }
}
