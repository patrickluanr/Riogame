import { type Body, carBody, touches, overlaps, trafficScale } from './collision'
import * as T from 'three'
import { along, at, nodeKey, bound, lanePoint, closest } from './roads'
import type { Strip } from './surface'
import type { Avenue } from './avenue'
import type { Parking } from './vehicle'

interface Driver {
  id: number
  lane: number
  direction: number
  distance: number
  speed: number
  limit: number
  style: number
  x: number
  z: number
  y: number
  yaw: number
  s: Strip
  stoppingAt?: number
  dwell?: number
  passed?: number
}
const colors = [0xbdbab6, 0x20354b, 0xfcbd22, 0xd6d9db, 0x631718, 0x233532, 0xf2efe4, 0x2d6e89, 0xb7522e].map(
  (hex) => new T.Color().setHex(hex, T.LinearSRGBColorSpace),
)
type Sample = { s: Strip; x: number; z: number; station: number }
const near = (a: number, b: number, x: number, z: number, r: number) => (a - x) ** 2 + (b - z) ** 2 < r * r
const position = new T.Vector3(),
  rotation = new T.Quaternion(),
  matrix = new T.Matrix4(),
  scale = new T.Vector3(),
  euler = new T.Euler()
const mod = (n: number, w: number) => ((n % w) + w) % w
export class Traffic {
  root = new T.Group()
  parked?: T.Object3D
  enabled = true
  agents: Driver[] = []
  private paths = new Map<number, Strip[]>()
  private meshes: T.InstancedMesh[] = []
  avenue: Avenue
  constructor(avenue: Avenue, parking: Parking) {
    this.avenue = avenue
    avenue.city.root.add(this.root)
    for (const g of parking.templates) {
      const m = new T.InstancedMesh(g, parking.material, 18)
      m.count = 0
      m.frustumCulled = false
      m.instanceMatrix.setUsage(T.DynamicDrawUsage)
      this.meshes.push(m)
      this.root.add(m)
    }
  }
  // The OSM compiler retains individual ways. Stitch only compatible
  // through movements sharing a source node. Reject possible joins across
  // divided lanes, flyovers, ambiguous forks and opposing one-way streets.
  private connections = new Map<number, Strip[]>()
  private previous = new Map<number, Strip[]>()
  private signals = new Map<number, { d: number; axis: number }[]>()
  private regulatory = new Map<number, { id: number; station: number; dir: number; kind: number }[]>()
  private link() {
    this.connections.clear()
    this.previous.clear()
    this.signals.clear()
    this.regulatory.clear()
    const starts = new Map<number, Strip[][]>()
    for (const [id, path] of this.paths) {
      const first = path[0]
      const signs = path.flatMap((s) => s.rules ?? [])
      if (signs.length) this.regulatory.set(id, signs)
      for (const [x, z, kind, dir] of first.road.controls ?? []) {
        if (kind > 3 || signs.some((rule) => rule.id === nodeKey(x, z) && rule.kind === kind)) continue
        let dist = 2.5,
          station = -1
        for (const s of path) {
          const p = closest(s, x, z)
          if (p.dist < dist) {
            dist = p.dist
            station = s.offset + p.t * s.length
          }
        }
        if (station < 0) continue
        if (!this.regulatory.has(id)) this.regulatory.set(id, [])
        this.regulatory.get(id)!.push({ id: nodeKey(x, z), station, kind, dir })
      }
      const signals = path.flatMap((s) => s.signals ?? [])
      if (signals.length) this.signals.set(id, signals)
      if (first.offset > 0.03) continue
      const k = nodeKey(first.a, first.b)
      if (!starts.has(k)) starts.set(k, [])
      starts.get(k)!.push(path)
    }
    const claims = new Set<number>()
    for (const [id, path] of this.paths) {
      const last = path[path.length - 1],
        r = last.road
      const ends = starts.get(nodeKey(...at(last, last.length, 0)))
      if (!ends) continue
      const options = ends.filter(
        ([s]) =>
          s.road.id !== id &&
          s.road.one === r.one &&
          s.road.lanes === r.lanes &&
          Math.abs(s.road.width - r.width) < 0.08 &&
          last.dx * s.dx + last.dz * s.dz > 0.988 &&
          (!s.road.name || !r.name || s.road.name === r.name),
      )
      if (options.length !== 1) continue
      const next = options[0],
        dest = next[0].road.id
      if (claims.has(dest)) continue
      claims.add(dest)
      this.connections.set(id, next)
      if (!r.one) this.previous.set(dest, path)
    }
    // A stop line can fall on the preceding way when an OSM way is split
    // at its traffic signal. Carry only those nearby lights across the join.
    const controls = new Map(this.signals)
    const regulations = new Map(this.regulatory)
    for (const [id, next] of this.connections) {
      const tail = this.paths.get(id)!.at(-1)!,
        end = tail.offset + tail.length
      const dest = next[0].road.id
      // Braking must start on the previous way when a rule is just after a split.
      for (const rule of regulations.get(dest) ?? [])
        if (rule.station < 32 && rule.dir > 0)
          this.regulatory.set(id, [
            ...(this.regulatory.get(id) ?? []),
            { ...rule, station: end + rule.station },
          ])
      if (!tail.road.one)
        for (const rule of regulations.get(id) ?? [])
          if (end - rule.station < 32 && rule.dir < 0)
            this.regulatory.set(dest, [
              ...(this.regulatory.get(dest) ?? []),
              { ...rule, station: rule.station - end },
            ])
      for (const v of controls.get(dest) ?? [])
        if (v.d < 30) this.signals.set(id, [...(this.signals.get(id) ?? []), { d: v.d + end, axis: v.axis }])
      if (!tail.road.one)
        for (const v of controls.get(id) ?? [])
          if (end - v.d < 30)
            this.signals.set(dest, [...(this.signals.get(dest) ?? []), { d: v.d - end, axis: v.axis }])
    }
  }
  private sample(path: Strip[], station: number, side: number, out?: Sample) {
    for (let hops = 0; hops < 6; hops++) {
      const last = path[path.length - 1],
        end = last.offset + last.length
      if (station < -0.00001) {
        const previous = this.previous.get(path[0].road.id)
        if (!previous) return
        const tail = previous[previous.length - 1]
        station += tail.offset + tail.length
        path = previous
        continue
      }
      if (station > end + 0.00001) {
        const next = this.connections.get(last.road.id)
        if (!next) return
        station -= end
        path = next
        continue
      }
      let lo = 0,
        hi = path.length - 1
      while (lo < hi) {
        const m = (lo + hi) >> 1
        if (path[m].offset + path[m].length < station) lo = m + 1
        else hi = m
      }
      const s = path[lo]
      if (station < s.offset - 0.0001 || station > s.offset + s.length + 0.0001) return
      const [x, z] = lanePoint(s, station - s.offset, side)
      if (out) {
        out.s = s
        out.x = x
        out.z = z
        out.station = station
        return out
      }
      return { s, x, z, station }
    }
  }
  private height(pt: { s: Strip; x: number; z: number }) {
    return this.avenue.trackHeight?.(pt.s, pt.x, pt.z) ?? this.avenue.locate(pt.x, pt.z, true).ground
  }
  private skip(x: number, z: number, except?: Driver, clearance = 4.98) {
    // near() is the squared-distance precheck; build the hull only for a
    // candidate that passes it.
    let hull: Body | undefined
    return this.agents.some((d) => {
      if (
        d === except ||
        (except && Math.abs(except.y - d.y) >= 2.8) ||
        !near(x, z, d.x, d.z, except ? 5.6 : clearance)
      )
        return false
      if (!except) return true
      hull ??= carBody(x, z, except.yaw, except.style)
      return overlaps(hull, carBody(d.x, d.z, d.yaw, d.style), 0.35)
    })
  }
  blocked(x: number, z: number, margin: number, height?: number, hull?: Body) {
    if (!this.enabled || !this.root.visible) return false
    return this.agents.some((d) => {
      if ((height !== undefined && Math.abs(d.y - height) > 2.8) || !near(x, z, d.x, d.z, 6 + margin))
        return false
      const other = carBody(d.x, d.z, d.yaw, d.style)
      return hull ? overlaps(hull, other) : touches(other, x, z, margin)
    })
  }
  seed(lines: Strip[], cx: number, cz: number) {
    this.paths.clear()
    for (const s of lines) {
      if (s.road.tier < 1 || s.road.kind < 0 || s.road.lanes < 2 || s.road.width < 5.8) continue
      if (!this.paths.has(s.road.id)) this.paths.set(s.road.id, [])
      this.paths.get(s.road.id)!.push(s)
    }
    this.link()
    // Retain live cars across a stream boundary. Spawn only on long, continuous
    // sections where a plausible through lane and a swept clearance exist.
    this.agents = this.agents.filter(
      (d) =>
        this.paths.has(d.id) &&
        !!this.sample(this.paths.get(d.id)!, d.distance, d.lane) &&
        near(cx, cz, d.x, d.z, 232),
    )
    if (this.agents.length >= 16) return
    const sorted = [...this.paths].sort((a, b) => b[1][0].road.tier - a[1][0].road.tier)
    for (const [id, path] of sorted) {
      const first = path[0],
        end = path[path.length - 1],
        r = first.road
      const length = end.offset + end.length - first.offset
      if (length < (this.connections.has(id) ? 42 : 98)) continue
      const laneWidth = r.width / r.lanes
      for (
        let station = first.offset + 22 + mod(id, 38);
        station < first.offset + length - (this.connections.has(id) ? 7 : 50);
        station += 88 + mod(id, 43)
      ) {
        const style = Math.abs((Math.imul(id, 1723) ^ Math.round(station * 4139)) | 0)
        const direction = !r.one && style % 2 === 1 ? -1 : 1
        const lane = (style % 2 === 1 ? -1 : 1) * (r.width - laneWidth) * 0.5
        const distance = direction > 0 ? station : first.offset + length - (station - first.offset)
        const start = this.sample(path, distance, lane)
        if (!start) continue
        const { x, z, s } = start
        if (!near(cx, cz, x, z, 183) || near(cx, cz, x, z, 29) || this.skip(x, z, undefined, 27)) continue
        if (
          [0, 3, 7, 13, 21, 32, 47].some((l) => {
            const hit = this.sample(path, distance + direction * l, lane)
            return !hit || (!hit.s.road.kind && this.avenue.blocked(hit.x, hit.z, 1.26))
          })
        )
          continue
        const limit = 5.9 + Math.min(r.tier, 5) * 0.84 + (style % 3)
        this.agents.push({
          id,
          lane,
          distance,
          direction,
          speed: Math.min(limit, (r.speedLimit ?? 120) / 3.6) * 0.75,
          limit,
          style,
          x,
          z,
          y: this.height(start),
          yaw: along(s) + (direction < 0 ? Math.PI : 0),
          s,
        })
        if (this.agents.length >= 16) return
      }
    }
  }
  update(dt: number, x: number, z: number, height?: number, playerYaw?: number) {
    const parked = this.parked
    const player = playerYaw === undefined ? null : carBody(x, z, playerYaw)
    const stopped = parked?.visible ? carBody(parked.position.x, parked.position.z, -parked.rotation.y) : null
    const occupied = (u: number, v: number, driver: Driver, pad: number) => {
      const nearPlayer = near(u, v, x, z, 5.14 + pad)
      const nearStopped =
        !!stopped &&
        Math.abs(parked!.position.y - driver.y) < 2.8 &&
        near(u, v, parked!.position.x, parked!.position.z, 5.14 + pad)
      if (!nearPlayer && !nearStopped) return false
      const hull = carBody(u, v, driver.yaw, driver.style)
      return (
        (nearPlayer &&
          (height === undefined || Math.abs(driver.y - height) < 2.8) &&
          (player ? overlaps(player, hull, pad) : touches(hull, x, z, 0.41 + pad))) ||
        (nearStopped && overlaps(stopped!, hull, pad))
      )
    }
    if (!this.enabled || !this.root.visible) return false
    for (const m of this.meshes) m.count = 0
    let changed = false
    const probe = {} as Sample,
      current = {} as Sample,
      noseSample = {} as Sample,
      rearSample = {} as Sample
    for (const driver of this.agents) {
      const next = (ds: number, out: Sample = probe) =>
        this.sample(this.paths.get(driver.id)!, driver.distance + driver.direction * ds, driver.lane, out)
      const room = 3 + driver.speed * 0.86
      const lead = next(room)
      let stop = !lead
      // The same phase drives the lenses in physical.ts. Brake as the line
      // approaches, then wait before the crosswalk until the green phase.
      const signals = this.signals.get(driver.id)
      if (signals)
        for (const light of signals) {
          const distance = (light.d - driver.distance) * driver.direction
          if (
            distance > 1.6 &&
            distance < 7.5 + (driver.speed * driver.speed) / 14 &&
            (this.avenue.material.uniforms.signalClock.value + 18 * light.axis) % 36 >= 14.5
          )
            stop = true
        }
      for (let d = 1; d <= room + 1; d += 2) {
        const pt = next(d)
        if (
          !pt ||
          occupied(pt.x, pt.z, driver, 0.63) ||
          this.skip(pt.x, pt.z, driver) ||
          (!pt.s.road.kind && this.avenue.blocked(pt.x, pt.z, 1.21))
        ) {
          stop = true
          break
        }
      }
      let cruise = Math.min(driver.limit, (driver.s?.road.speedLimit ?? 120) / 3.6)
      if (driver.s?.road.surface === 4) cruise = Math.min(cruise, 6.7)
      for (const rule of this.regulatory.get(driver.id) ?? []) {
        if (rule.kind < 2 && rule.dir !== driver.direction) continue
        const d = (rule.station - driver.distance) * driver.direction
        if (d < -2.4 || d > 32 || driver.passed === rule.id) continue
        // Braking distance v²/(2a). Allow space for the front overhang.
        const target = rule.kind === 0 ? 0 : rule.kind === 2 ? 3.45 : 4.2
        const remaining = Math.max(0, d - (rule.kind === 0 ? 3.6 : 2.55))
        if (rule.kind === 0 && remaining <= 0.28) {
          stop = true
          if (driver.stoppingAt !== rule.id) {
            driver.stoppingAt = rule.id
            driver.dwell = 0
          }
          if (driver.speed <= 0.08) driver.dwell = (driver.dwell ?? 0) + dt
          if ((driver.dwell ?? 0) >= 1) driver.passed = rule.id
        } else cruise = Math.min(cruise, Math.sqrt(target * target + 6.8 * remaining))
      }
      driver.speed = stop
        ? Math.max(0, driver.speed - dt * 8.5)
        : driver.speed + bound(cruise - driver.speed, -4.2 * dt, 2.8 * dt)
      const ds = dt * driver.speed
      const pt = next(ds, current)
      if (
        ds > 0 &&
        pt &&
        !occupied(pt.x, pt.z, driver, 0.18) &&
        !this.skip(pt.x, pt.z, driver) &&
        (pt.s.road.kind ||
          !(
            this.avenue.vehicleBlocked?.(carBody(pt.x, pt.z, along(pt.s), driver.style)) ??
            this.avenue.blocked(pt.x, pt.z, 1.16)
          ))
      ) {
        driver.id = pt.s.road.id
        driver.distance = pt.station
        driver.x = pt.x
        driver.z = pt.z
        driver.s = pt.s
        driver.y = this.height(pt)
        const nose = next(1.42, noseSample),
          rear = next(-1.42, rearSample)
        driver.yaw =
          nose && rear
            ? Math.atan2(nose.x - rear.x, rear.z - nose.z)
            : along(pt.s) + (driver.direction < 0 ? Math.PI : 0)
        changed = true
      }
      const i = driver.style % 5,
        m = this.meshes[i],
        idx = m.count++
      const nose = next(1.45, noseSample),
        rear = next(-1.45, rearSample)
      const grade = nose && rear ? Math.atan2(this.height(nose) - this.height(rear), 2.9) : 0
      rotation.setFromEuler(euler.set(bound(grade, -0.24, 0.24), -driver.yaw, 0, 'YXZ'))
      m.setMatrixAt(
        idx,
        matrix.compose(
          position.set(driver.x, driver.y + 0.024, driver.z),
          rotation,
          scale.set(0.94, 1, trafficScale[i]),
        ),
      )
      m.setColorAt(idx, colors[driver.style % colors.length])
    }
    for (const m of this.meshes) {
      m.visible = !!m.count
      if (!m.count) continue
      m.instanceMatrix.needsUpdate = true
      if (m.instanceColor) m.instanceColor.needsUpdate = true
    }
    return changed
  }
}
