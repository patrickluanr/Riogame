import { fleet } from './fleet'
import { boxContact, type Contact, type Body, carBody, touches, overlaps, fleetIndex } from './collision'
import * as T from 'three'
import { along, at, nodeKey, bound, lanePoint, closest } from './roads'
import type { Strip } from './surface'
import type { Avenue } from './avenue'
import type { Parking } from './vehicle'

// Pedestrian registry: the pedestrian system (or the integrator wiring it)
// publishes live agent positions here each tick; traffic reads them to yield
// at crossings without importing pedestrians.ts (no cycle). Positions are
// world metres, velocities m/s; `crossing` marks an agent committed to a
// carriageway traverse, which widens the yield corridor and lookahead.
export interface PedestrianObstacle {
  x: number
  z: number
  y?: number
  vx?: number
  vz?: number
  radius?: number
  crossing?: boolean
  id?: number
}
export interface NearMissEvent {
  x: number
  z: number
  yaw: number
  speed: number
  pedestrianId?: number
  // Lateral clearance between car flank and pedestrian centre, metres.
  clearance: number
  // Seconds until the car's nose reaches the pedestrian's longitudinal plane.
  ttc: number
}
// Pure yield model, exported for tests: given a car frame and one pedestrian,
// return the cruise-speed cap (m/s) that stops `gap` metres before them, or
// Infinity when they are not in (or entering) the car's corridor. Forward is
// (sin yaw, -cos yaw), matching the repo yaw convention.
export function pedestrianYieldCap(
  car: { x: number; z: number; y?: number; yaw: number; speed: number; halfWidth?: number; halfLength?: number },
  ped: PedestrianObstacle,
) {
  if (
    ![car.x, car.z, car.yaw, car.speed, ped.x, ped.z].every(Number.isFinite) ||
    (ped.vx !== undefined && !Number.isFinite(ped.vx)) ||
    (ped.vz !== undefined && !Number.isFinite(ped.vz))
  )
    return Infinity
  if (car.y !== undefined && ped.y !== undefined && Math.abs(car.y - ped.y) >= 2.8) return Infinity
  const s = Math.sin(car.yaw),
    c = Math.cos(car.yaw),
    dx = ped.x - car.x,
    dz = ped.z - car.z,
    ahead = dx * s - dz * c,
    lateral = dx * c + dz * s,
    radius = ped.radius ?? 0.32,
    // Physical hull+body corridor; crossing pedestrians get a courtesy
    // margin on top. Sidewalk walkers outside the physical corridor are
    // NOT yielded to merely for being nearby — that made cars crawl
    // behind kerbside walkers and stop for people on the pavement.
    core = (car.halfWidth ?? 0.92) + radius,
    nose = car.halfLength ?? 2.27,
    // Courtesy margin only ahead of the nose: a crossing pedestrian
    // beside the car, outside the physical hull corridor, must not
    // phantom-stop it via the widened corridor (room <= 0 beside the
    // flank). Beside/behind, only the physical corridor counts.
    corridor = core + (ped.crossing && ahead > nose ? 0.85 : 0)
  // Fully behind the rear bumper the pedestrian is being left behind
  // (traffic never reverses). Beside the rear half inside the physical
  // corridor is NOT blind any more: the old ahead < -radius cutoff let
  // cars accelerate into someone crossing beside the rear doors.
  if (ahead < -(nose + radius)) return Infinity
  // Predict where the pedestrian will be laterally when the nose arrives.
  const closing = Math.max(0.1, car.speed - ((ped.vx ?? 0) * s - (ped.vz ?? 0) * c))
  const ttc = Math.max(0, (ahead - nose - radius) / closing)
  const lateralVel = (ped.vx ?? 0) * c + (ped.vz ?? 0) * s
  const lateralAtArrival = lateral + lateralVel * Math.min(ttc, 2.5)
  const inCorridor = Math.abs(lateral) <= corridor
  // Entering: outside the physical corridor now, predicted inside it at
  // arrival, and actually moving toward the car's path (sign change of
  // the lateral offset), not drifting parallel along the kerb.
  const entering =
    Math.abs(lateral) > core &&
    Math.abs(lateralAtArrival) <= core &&
    lateral * lateralVel < 0
  if (!ped.crossing && !inCorridor && !entering) return Infinity
  if (ped.crossing && !inCorridor && !entering) return Infinity
  // Clearing: moving outward and out of the corridor well before the
  // nose arrives — no need to brake for someone already leaving.
  if (
    inCorridor &&
    lateral * lateralVel > 0 &&
    Math.abs(lateralVel) > 0.05 &&
    (corridor - Math.abs(lateral)) / Math.abs(lateralVel) < ttc - 0.3
  )
    return Infinity
  const gap = ped.crossing ? 1.6 : 1.1
  const room = ahead - nose - radius - gap
  if (room <= 0) return 0
  // Braking distance v^2/(2a) with a = 3.4 m/s^2, as the regulatory model.
  return Math.sqrt(6.8 * room)
}
interface Driver {
  serial: number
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
  // Set by the pedestrian system/integrator; replace or mutate in place.
  pedestrians: readonly PedestrianObstacle[] = []
  onNearMiss?: (event: NearMissEvent) => void
  // Settings consumer: 0..2 multiplier on the seeded agent cap
  // (16 at 1x, 0 at 0, up to 24 at 2x subject to spawn spacing).
  density = 1
  setPedestrians(pedestrians: readonly PedestrianObstacle[]) {
    this.pedestrians = pedestrians
  }
  private get agentCap() {
    return Math.round(16 * Math.min(1.5, Math.max(0, this.density)))
  }
  setDensity(density: number, x = 0, z = 0) {
    this.density = Math.min(2, Math.max(0, Number.isFinite(density) ? density : 1))
    // Trim immediately (farthest first) so lowering the slider takes
    // effect without waiting for the next street-stream reseed.
    if (this.agents.length > this.agentCap)
      this.agents = this.agents
        .sort((a, b) => (a.x - x) ** 2 + (a.z - z) ** 2 - ((b.x - x) ** 2 + (b.z - z) ** 2))
        .slice(0, this.agentCap)
  }
  private serial = 0
  private clock = 0
  private nearMissAt = new Map<number, number>()
  private colorCache: Int16Array[] = []
  private colorDirty: boolean[] = []
  // Colour upload range asserted but not yet consumed by a render.
  // update() can run several times per rendered frame; clearing the
  // dirty flag when the range is merely queued lost uploads for
  // slots populated by a later update whose cached colour happened
  // to match (the queued range only covered the earlier count).
  private colorPending: boolean[] = []
  private colorPendingCount: number[] = []
  private paths = new Map<number, Strip[]>()
  private meshes: T.InstancedMesh[] = []
  private motionSlots = new Uint8Array(fleet.length)
  private motionPose = new T.Matrix4()

  // Draw slots are repacked as cars despawn. Keep motion history on drivers.
  trackMotion(shutter: import('./fsr').Shutter) {
    if (!this.root.visible) return
    this.motionSlots.fill(0)
    for (const driver of this.agents) {
      const type = fleetIndex(driver.style), mesh = this.meshes[type]
      const slot = this.motionSlots[type]++
      if (!mesh.visible || slot >= mesh.count) continue
      mesh.getMatrixAt(slot, this.motionPose)
      shutter.track(driver, mesh.geometry, this.motionPose.premultiply(mesh.matrixWorld))
    }
  }

  get sunCasters(): readonly T.InstancedMesh[] {
    return this.meshes
  }
  // One instanced quad batch follows the traffic pose between shadow-map
  // refreshes. The baked tile never contains moving vehicles.
  private contacts = new T.InstancedMesh(
    new T.PlaneGeometry(3.34, 5.93).rotateX(-Math.PI / 2),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      vertexShader: `
        varying vec2 xy;
        varying float fade;
        void main(){
          xy=position.xz;
          vec4 p=modelViewMatrix*instanceMatrix*vec4(position,1.);
          fade=1.-smoothstep(38.,98.,length(p.xyz));
          gl_Position=projectionMatrix*p;
        }`,
      fragmentShader: `
        varying vec2 xy;
        varying float fade;
        void main(){
          vec2 q=abs(xy);
          float axle=length((q-vec2(.824,1.41))*vec2(1.15,.84));
          float d=length(max(q-vec2(.784,1.812),0.));
          float density=.39*(1.-smoothstep(.0,.79,d))+.38*(1.-smoothstep(.06,.415,axle));
          gl_FragColor=vec4(.016,.019,.024,fade*density);
        }`,
    }),
    32,
  )
  avenue: Avenue
  constructor(avenue: Avenue, parking: Parking) {
    this.avenue = avenue
    avenue.city.root.add(this.root)
    this.contacts.count = 0
    this.contacts.frustumCulled = false
    this.contacts.instanceMatrix.setUsage(T.DynamicDrawUsage)
    this.root.add(this.contacts)
    for (const g of parking.templates) {
      const m = new T.InstancedMesh(g, parking.material, 32)
      m.count = 0
      m.frustumCulled = false
      m.instanceMatrix.setUsage(T.DynamicDrawUsage)
      this.colorCache.push(new Int16Array(32).fill(-1))
      this.colorDirty.push(false)
      this.colorPending.push(false)
      this.colorPendingCount.push(0)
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
  blocked(x: number, z: number, margin: number, height?: number, hull?: Body, contact?: Contact) {
    if (!this.enabled || !this.root.visible) return false
    return this.agents.some((d) => {
      if ((height !== undefined && Math.abs(d.y - height) > 2.8) || !near(x, z, d.x, d.z, 6 + margin))
        return false
      const other = carBody(d.x, d.z, d.yaw, d.style)
      return hull ? (contact ? boxContact(hull, other, contact) : overlaps(hull, other)) : touches(other, x, z, margin)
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
    if (this.agents.length >= this.agentCap) return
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
          serial: this.serial++,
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
        if (this.agents.length >= this.agentCap) return
      }
    }
  }
  update(dt: number, x: number, z: number, height?: number, playerYaw?: number) {
    if (!Number.isFinite(dt) || !Number.isFinite(x) || !Number.isFinite(z)) return false
    dt = Math.min(Math.max(dt, 0), 0.25)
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
    // A render consumes (clears) the queued colour range; only then
    // is the pending upload actually on the GPU.
    for (let i = 0; i < this.meshes.length; i++)
      if (this.colorPending[i] && !this.meshes[i].instanceColor?.updateRanges.length) {
        this.colorPending[i] = false
        this.colorPendingCount[i] = 0
      }
    this.clock += dt
    for (const m of this.meshes) m.count = 0
    this.contacts.count = 0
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
      // Yield to pedestrians in (or entering) the corridor ahead — the
      // crossing case especially. The cap is a braking curve to a stop
      // short of them; a cap of 0 is a full stop. Cars never push through:
      // the move guard below also rejects a step into a pedestrian.
      // Lookahead scales with braking distance so fast cars start
      // yielding early enough instead of braking abruptly at 34 m.
      const yieldLookahead = Math.min(70, 14 + driver.speed + (driver.speed * driver.speed) / 6.8)
      const sinYaw = Math.sin(driver.yaw)
      const cosYaw = Math.cos(driver.yaw)
      for (const ped of this.pedestrians) {
        if (!near(driver.x, driver.z, ped.x, ped.z, yieldLookahead)) continue
        const cap = pedestrianYieldCap(driver, ped)
        if (cap === 0) stop = true
        else if (cap < cruise) cruise = cap
        // Near miss: genuinely close fast pass only — crossing
        // pedestrians or a flank clearance under 0.45 m. Ordinary
        // kerbside passes must not scatter the crowd. Once per
        // car/pedestrian pair per 8 s cooldown.
        if (this.onNearMiss && driver.speed > 6) {
          const dx = ped.x - driver.x,
            dz = ped.z - driver.z,
            ahead = dx * sinYaw - dz * cosYaw,
            clearance = Math.abs(dx * cosYaw + dz * sinYaw) - 0.92 - (ped.radius ?? 0.32),
            ttc = ahead / driver.speed
          // Cheap gates first; the cooldown key is numeric (serial in
          // the high word, pedestrian id / decimetre cell in the low)
          // so the pair loop allocates no strings per frame.
          if (
            ahead > 0 &&
            ttc < 0.7 &&
            clearance > -0.2 &&
            clearance < (ped.crossing ? 0.9 : 0.45) &&
            (ped.y === undefined || Math.abs(ped.y - driver.y) < 2.8)
          ) {
            const key =
              driver.serial * 4294967296 +
              (ped.id !== undefined
                ? ped.id >>> 0
                : ((Math.round(ped.x * 10) & 0xffff) << 16) | (Math.round(ped.z * 10) & 0xffff))
            if (this.clock - (this.nearMissAt.get(key) ?? -Infinity) > 8) {
            this.nearMissAt.set(key, this.clock)
            this.onNearMiss({
              x: ped.x,
              z: ped.z,
              yaw: driver.yaw,
              speed: driver.speed,
              pedestrianId: ped.id,
              clearance,
              ttc,
            })
            }
          }
        }
      }
      if (this.nearMissAt.size > 256)
        for (const [key, at] of this.nearMissAt) if (this.clock - at > 8) this.nearMissAt.delete(key)
      driver.speed = stop
        ? Math.max(0, driver.speed - dt * 8.5)
        : driver.speed + bound(cruise - driver.speed, -4.2 * dt, 2.8 * dt)
      const ds = dt * driver.speed
      const pt = next(ds, current)
      if (
        ds > 0 &&
        pt &&
        !occupied(pt.x, pt.z, driver, 0.18) &&
        !this.pedestrians.some((ped) => {
          if (ped.y !== undefined && Math.abs(ped.y - driver.y) >= 2.8) return false
          if (!near(pt.x, pt.z, ped.x, ped.z, 3.4)) return false
          // Rear-half blind spot removed, without reintroducing the
          // beside-the-flank deadlock: block only inside the physical
          // corridor (centre within hull half-width + body radius) and
          // not fully behind the rear bumper. A pedestrian beside the
          // flank outside that corridor — including in the crossing
          // courtesy margin — never blocks the step.
          const ahead = (ped.x - pt.x) * sinYaw - (ped.z - pt.z) * cosYaw
          const lateral = (ped.x - pt.x) * cosYaw + (ped.z - pt.z) * sinYaw
          const radius = ped.radius ?? 0.32
          if (ahead < -(2.27 + radius)) return false
          if (Math.abs(lateral) > 0.92 + radius) return false
          return touches(carBody(pt.x, pt.z, driver.yaw, driver.style), ped.x, ped.z, radius + 0.12)
        }) &&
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
      const i = fleetIndex(driver.style),
        m = this.meshes[i],
        idx = m.count++
      const model = fleet[i]
      const nose = next(-model.front, noseSample),
        rear = next(-model.rear, rearSample)
      const grade = nose && rear ? Math.atan2(this.height(nose) - this.height(rear), model.rear - model.front) : 0
      rotation.setFromEuler(euler.set(bound(grade, -0.24, 0.24), -driver.yaw, 0, 'YXZ'))
      m.setMatrixAt(
        idx,
        matrix.compose(
          position.set(driver.x, driver.y + 0.024, driver.z),
          rotation,
          scale.set(1, 1, 1),
        ),
      )
      matrix.scale(scale.set(model.width / 1.9, 1, model.length / 4.53))
      this.contacts.setMatrixAt(this.contacts.count++, matrix)
      const colorIndex = driver.style % colors.length
      if (this.colorCache[i][idx] !== colorIndex) {
        this.colorCache[i][idx] = colorIndex
        m.setColorAt(idx, colors[colorIndex])
        this.colorDirty[i] = true
      }
    }
    this.contacts.visible = this.contacts.count > 0
    if (this.contacts.visible) {
      this.contacts.instanceMatrix.clearUpdateRanges()
      this.contacts.instanceMatrix.addUpdateRange(0, this.contacts.count * 16)
      this.contacts.instanceMatrix.needsUpdate = true
    }
    for (let i = 0; i < this.meshes.length; i++) {
      const m = this.meshes[i]
      m.visible = !!m.count
      if (!m.count) continue
      // Upload only the populated prefix; colours only when a slot's
      // driver style actually changed.
      m.instanceMatrix.clearUpdateRanges()
      m.instanceMatrix.addUpdateRange(0, m.count * 16)
      m.instanceMatrix.needsUpdate = true
      if (m.instanceColor && (this.colorDirty[i] || this.colorPending[i])) {
        // Re-assert (never shrink) the range until a render consumes
        // it: slots added since the range was first queued may match
        // the colour cache yet never have reached the GPU.
        const count = Math.max(m.count * 3, this.colorPendingCount[i])
        m.instanceColor.clearUpdateRanges()
        m.instanceColor.addUpdateRange(0, count)
        m.instanceColor.needsUpdate = true
        this.colorDirty[i] = false
        this.colorPending[i] = true
        this.colorPendingCount[i] = count
      }
    }
    return changed
  }
}
