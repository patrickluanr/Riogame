import * as T from 'three'
import { Kit, Materials, release, steel, ink } from './metroArt'
import { Metro, doorOpen, trainOffset, lineAt, surface } from './metro'
import { carFrame, plans, railFrame, railPoint, stops, chain, streetPoint } from './metroPlan'
import { trainModel, displays } from './metroTrain'
import { stationModel } from './metroStation'
import { sharedAudio } from './audio'

// Fixed chainage chunks. The two services share one set of civil works
// between Central do Brasil and Botafogo.
const span = 96
const sections = stops.flatMap((line, service) => {
  const max = service ? chain(1, 6) - 72 : line[line.length - 1] + 82
  const runs = []
  for (let start = -82; start < max; start += span) {
    const end = Math.min(start + span, max)
    runs.push({ service, start, end, ...railPoint(service, (start + end) / 2) })
  }
  return runs
})
function civil(m: Materials, section: (typeof sections)[number]) {
  const { start, end, service } = section
  const b = new Kit(m)
  const line = stops[service]
  for (let at = start; at < end; at += 6) {
    const next = Math.min(at + 6, end),
      half = (at + next) / 2
    const a = railFrame(service, at),
      d = railFrame(service, next),
      v = railFrame(service, half)
    const platform = line.some((n) => Math.abs(half - n) < 71)
    const open = v.kind > 0
    for (const side of [-1, 1]) {
      const bar = (u: number, y: number, width: number, h: number, color: number, overlap = 0.21) => {
        const l = streetPoint(a, u * side, 0),
          r = streetPoint(d, u * side, 0)
        const len = Math.hypot(r.x - l.x, r.z - l.z)
        b.box(
          (l.x + r.x) / 2,
          (a.y + d.y) * 0.5 + y,
          (l.z + r.z) / 2,
          width,
          h,
          Math.hypot(len, d.y - a.y) + overlap,
          color,
          m.paint,
          Math.atan2(d.y - a.y, len),
          -Math.atan2(r.x - l.x, l.z - r.z),
        )
      }
      bar(6.57, -1.61, 5.6, 0.56, 0x505258)
      for (const w of [-0.8, 0.8]) {
        bar(6.57 + w, -1.22, 0.081, 0.183, 0x6a6e74, 0.04)
        bar(6.57 + w, -1.13, 0.1, 0.038, steel, 0.03)
      }
      bar(7.978, -0.996, 0.15, 0.164, 0xbebaa5)
      for (let j = 0; j < 8; j++) {
        const p = streetPoint(v, side * 6.57, (j - 3.5) * 0.75)
        b.box(
          p.x,
          v.y - 1.286 - (j - 3.5) * 0.75 * Math.sin(v.pitch),
          p.z,
          2.5,
          0.13,
          0.23,
          0x746b5f,
          m.paint,
          v.pitch,
          -v.yaw,
        )
      }
      if (open) {
        bar(9.26, -0.67, 0.19, 1.62, 0x9aa2a3)
        bar(9.26, 0.51, 0.076, 0.083, steel)
        const p = streetPoint(v, side * 9.26, 0)
        b.rod([p.x, v.y, p.z], [p.x, v.y + 0.52, p.z], 0.043)
        if ((at + 82) % 24 === 0 && !platform) {
          const p = streetPoint(v, side * 6.57, 0)
          b.rod([p.x, v.y - 21, p.z], [p.x, v.y - 1.53, p.z], 0.802, 0x96978f)
          b.box(p.x, v.y - 2.07, p.z, 5.52, 0.98, 2.6, 0x868988, m.paint, 0, -v.yaw)
        }
      } else if (!platform) {
        bar(9.85, 1.39, 0.5, 6.52, 0x343e47)
        bar(3.33, 1.48, 0.46, 6.86, 0x222d37)
        bar(6.57, 4.35, 6.82, 0.56, 0x1c252c, 0.55)
        for (let j = 0; j < 5; j++) bar(9.49, 0.005 + 0.17 * j, 0.106, 0.105, j === 3 ? 0x952d18 : ink)
        const p = streetPoint(v, side * 9.36, 0)
        b.box(p.x, v.y + 1.37, p.z, 0.23, 5.92, 0.2, 0x576067, m.paint, 0, -v.yaw)
        if ((at + 82) % 18 === 0) {
          b.box(p.x, v.y + 2.17, p.z, 0.58, 0.119, 1.96, 0xffdfaa, m.bright, 0, -v.yaw)
          b.box(p.x, v.y + 1.24, p.z, 0.28, 0.49, 0.78, 0xde8a32, m.paint, 0, -v.yaw)
        }
      }
    }
  }
  return b.build()
}
function consist(m: Materials, side: number) {
  const cars = Array.from({ length: 6 }, (_, i) => {
    const pivot = new T.Group()
    const car = trainModel(m, side, i)
    pivot.add(car.root)
    return { ...car, pivot, board: new T.Group() }
  })
  const group = new T.Group()
  group.add(...cars.map((c) => c.pivot))
  return { group, cars, side, key: '' }
}

// The city owns the only camera, scene, depth buffer and postprocessing pass.
export class MetroView {
  private root = new T.Group()
  private materials = new Materials()
  private stations = new Map<number, T.Group>()
  private track = new Map<number, T.Group>()
  private trains: ReturnType<typeof consist>[] = []
  private lamp = new T.PointLight(0xffecd3, 4, 7, 1.5)
  private hemi = new T.HemisphereLight(0xf1f6ff, 0xb1a593, 1.61)
  private event = 0
  private active = false
  private last = new T.Vector3(Infinity, 0, 0)
  private scan = new T.Vector3(Infinity, 0, 0)
  private ambient?: Metro
  private previous?: Metro
  private shadow = new T.DirectionalLight(0xfff6eb, 1.2)
  constructor(scene: T.Scene) {
    this.shadow.position.set(-3, 8, 5)
    this.root.name = 'MetrôRio'
    this.root.add(this.hemi, this.shadow, this.lamp)
    scene.add(this.root)
    this.root.updateMatrixWorld(true)
  }
  private stream(pos: T.Vector3, m?: Metro) {
    let prune = false
    for (const [id, p] of plans.entries()) {
      const near =
        (m?.station === id && !m.trip) ||
        Math.hypot(pos.x - p.x, pos.z - p.z) < (surface(id) ? 415 : 204) ||
        p.gates.some((g) => {
          const a = streetPoint(p, g.x, g.z)
          return Math.hypot(pos.x - a.x, pos.z - a.z) < 198
        })
      const current = this.stations.get(id)
      if (near && !current) {
        const model = stationModel(this.materials, id)
        model.name = 'Estação ' + id
        model.position.set(p.x, p.y, p.z)
        model.rotation.y = -p.yaw
        this.root.add(model)
        model.updateMatrixWorld(true)
        this.stations.set(id, model)
      } else if (!near && current) {
        release(current)
        this.stations.delete(id)
        prune = true
      }
    }
    for (const [k, s] of sections.entries()) {
      const dist = Math.hypot(pos.x - s.x, pos.z - s.z)
      if (dist < (s.kind ? 460 : 257) && !this.track.has(k)) {
        const piece = civil(this.materials, s)
        this.track.set(k, piece)
        this.root.add(piece)
        piece.updateMatrixWorld(true)
      } else if (dist > (s.kind ? 540 : 340) && this.track.has(k)) {
        release(this.track.get(k)!)
        this.track.delete(k)
      }
    }
    if (prune) this.materials.pruneSigns(this.root)
  }
  update(pos: T.Vector3, m: Metro | undefined, dt: number, hour: number) {
    const last = this.previous
    const changed = last !== m
    // Stay on the same departure clock when stepping into or out of an
    // elevated station. Its trains can be seen from both sides of the gate.
    if (changed && last?.exited && surface(last.station)) this.ambient = last
    if (changed && m && this.ambient?.station === m.station && surface(m.station)) {
      m.trains = this.ambient.trains
      this.ambient = undefined
    }
    this.previous = m
    if (changed || this.scan.distanceToSquared(pos) > 28 * 28) {
      this.scan.copy(pos)
      this.stream(pos, m)
    }
    const night = hour < 5.7 || hour > 18.6
    const enclosed = m && (m.trip ? railPoint(m.service, m.chainage).kind === 0 : !surface(m.station))
    const indoors =
      enclosed && m.level >= 0
        ? Math.min(1, Math.max(0, (m.site.gates[m.level].y - pos.y) / 3.5))
        : enclosed
          ? 1
          : 0
    const fill = night ? 0.54 : 1.76,
      sun = night ? 0.18 : 1.53
    this.hemi.intensity = fill + (1.58 - fill) * indoors
    this.shadow.intensity = sun + (0.87 - sun) * indoors
    if (m) {
      this.lamp.position.copy(pos)
      this.lamp.position.y += m.onboard ? 2.09 : 2.72
      this.lamp.updateMatrixWorld()
      this.lamp.intensity = m.onboard ? 2.3 : 5 * indoors
      sharedAudio.rail(m.speed, this.event !== m.event)
      if (!m.onboard && !changed && this.last.distanceTo(pos) > 0.88) {
        sharedAudio.footstep('concrete', 2.6, 0, 0.46)
        this.last.copy(pos)
      }
      this.active = true
      this.event = m.event
    } else {
      this.lamp.intensity = 0
      if (this.active) sharedAudio.rail(-1, false)
      this.active = false
    }
    // Outdoor platforms remain alive when seen from the street.
    const outdoor =
      !m &&
      [...this.stations.keys()].find(
        (id) => surface(id) && Math.hypot(pos.x - plans[id].x, pos.z - plans[id].z) < 215,
      )
    if (typeof outdoor === 'number') {
      if (this.ambient?.station !== outdoor) this.ambient = new Metro(outdoor)
      this.ambient.tick(dt)
    }
    const state = m ?? (typeof outdoor === 'number' ? this.ambient : undefined)
    if (!state) {
      for (const t of this.trains) t.group.visible = false
      return changed
    }
    if (!this.trains.length) {
      this.trains = [1, -1].map((side) => consist(this.materials, side))
      this.root.add(...this.trains.map((q) => q.group))
    }
    for (const t of this.trains) {
      const train = state.trains.find((q) => q.side === t.side)
      t.group.visible = !!train && train.service >= 0 && (!state.trip || state.onboard === train)
      if (!train || !t.group.visible) continue
      const gap = state.trip ? 0 : doorOpen(train.clock)
      const d =
        state.onboard === train
          ? state.chainage
          : chain(train.service, state.station) - trainOffset(train.clock, t.side)
      const key = train.service + '/' + lineAt(train.service, state.station, t.side)
      for (const [i, c] of t.cars.entries()) {
        if (t.key !== key) {
          release(c.board)
          c.board = displays(this.materials, state.station, train.service, t.side, i)
          c.root.add(c.board)
        }
        const frame = carFrame(train.service, d, t.side, 22 * i - 55)
        c.pivot.position.set(frame.x, frame.y, frame.z)
        c.pivot.rotation.set(frame.pitch, -frame.yaw, 0, 'YXZ')
        for (const [j, door] of c.doors.entries()) door.position.z = (j ? 1 : -1) * gap * 0.79
      }
      t.key = key
      t.group.updateMatrixWorld(true)
    }
    return true
  }
}
