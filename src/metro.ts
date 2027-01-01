// Coordinates are in the same projected metres as the city's paving tiles.
// Stations are identified by insertion order in the source route relations.
import network from './metroNetwork'
export const { stations, routes } = network
export type Access = (typeof stations)[number]['access'][number]
export const nameOf = (id: number) => stations[id].name
export const surface = (id: number) => id >= 25
export const modern = (id: number) => id >= 19 && id <= 24
export const lineColor = ['#f58220', '#079457', '#f58220', '#f58220', '#f3b522']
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

const tracks = routes.map(({ legs }) =>
  legs.map((points) => {
    const lengths = [0]
    for (let i = 1; i < points.length; i++)
      lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]))
    return { points, lengths, length: lengths[lengths.length - 1] }
  }),
)
const boundaries = tracks.map((line) => {
  const distances = [0]
  for (const { length } of line) distances.push(distances[distances.length - 1] + length)
  return distances
})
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
// Two flights and a landing, with street height below the concourse
// at viaduct stations. Local -Z runs towards the far end of the platform.
export function floorAt(z: number, id: number) {
  const flight = (v: number) => clamp(v / 6.4) * 2.72 + clamp((v - 8.4) / 6.4) * 2.72
  return flight(z - 22) + (surface(id) ? -1 : 1) * flight(z - 52)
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
  z = 68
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
    this.y = floorAt(this.z, id)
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
    return this.z <= 21.6 || (Math.abs(this.x) > 2.6 && this.z < 65)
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
    const trip = this.trip
    if (!trip) return { x: stations[this.station].x, z: stations[this.station].z }
    const { lengths, points, length } = trip.track
    const d = this.onboard!.side > 0 ? trip.distance : length - trip.distance
    let k = 1
    while (k < points.length - 1 && lengths[k] < d) k++
    const a = points[k - 1],
      b = points[k],
      u = clamp((d - lengths[k - 1]) / Math.max(0.001, lengths[k] - lengths[k - 1]))
    return { x: a[0] + (b[0] - a[0]) * u, z: a[1] + (b[1] - a[1]) * u }
  }
  // Accessible shortcut between the ticket hall and the island.
  lift() {
    if (this.onboard) return
    this.x = 0
    this.z = 15
    this.y = 0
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
    this.z = doorAt(this.z)
    this.x = t.side * 6.57
    this.y = 0
    if (this.target === this.station) this.target = -1
    this.onboard = t
    this.plan(this.target)
    return true
  }
  alight() {
    const t = this.onboard
    if (!t || this.trip || doorOpen(t.clock) < 0.88) return false
    this.z = doorAt(this.z)
    this.x = t.side * 3.85
    if (!services(this.station, t.side).includes(t.service)) t.unloading = true
    this.onboard = undefined
    this.plan(this.target)
    return true
  }
  private step(dx: number, dz: number) {
    const x = this.x + dx,
      z = this.z + dz,
      u = Math.abs(x),
      v = Math.abs(this.x)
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
      if (z > 43.85 && z < 45.35 && u < 2.39 && Math.abs(((u + 0.5) % 1) - 0.5) > 0.345) return
      if (z > 69.8 && u < 2.1) this.exited = true
      if (z > 46.34 && z < 48.24 && u > 1.58 && u < 2.4) return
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
        this.access = 0
        this.trip = undefined
        t.clock = 0
        const other = train(-t.side, this.station, -5)
        this.trains = [t, other]
        this.plan(this.target)
      }
    } else {
      for (const t of this.trains) {
        if (t.service < 0) continue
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
    const goal = this.onboard || Math.abs(this.x) > 2.39 ? 0 : floorAt(this.z, this.station)
    this.y += (goal - this.y) * (1 - Math.exp(-dt * 26))
  }
}
