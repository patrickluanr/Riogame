import { crossing, streetPoint, portals } from './metroPlan'
import { Metro, nameOf, nearMetro, stations, surface } from './metro'
import { fleet } from './fleet'
import { carBody, rebound, touches, type Contact } from './collision'
import * as T from 'three'
import { Avenue } from './avenue'
import { Speedboat } from './speedboat'
import { Flight } from './flight'
import { coupe } from './vehicle'
import type { Pilot, View } from './navigation'
import { bound } from './roads'

// Stimulus bus for pedestrian reactions: horn blasts, vehicle impacts and
// traffic near misses, published at the player's position. `energy` is the
// impact speed in m/s for impacts, the passing speed for near misses, 0 for
// the horn. Subscribers (pedestrians) decide startle/flee/watch from it.
export interface StimulusEvent {
  kind: 'horn' | 'impact' | 'near-miss'
  x: number
  y: number
  z: number
  yaw: number
  speed: number
  energy: number
  mode: '' | 'walk' | 'drive' | 'flight' | 'helicopter' | 'boat'
}
export interface PlayerState {
  mode: '' | 'walk' | 'drive' | 'flight' | 'helicopter' | 'boat'
  x: number
  y: number
  z: number
  yaw: number
  // Signed forward speed (drive/flight); walking speed magnitude on foot.
  speed: number
  vx: number
  vz: number
  driving: boolean
  flying: boolean
  horn: boolean
}

const RAD2DEG = 180 / Math.PI
// Module-level so update() allocates no closure per frame.
const keyDown = (p: Pilot, g: Ground, a: string, b?: string) =>
  Number(
    p.padKeys.has(a) ||
      p.pressed.has(a) ||
      (!!b && (p.pressed.has(b) || g.keys.has(b))) ||
      g.keys.has(a),
  )

export class Ground {
  mode: '' | 'walk' | 'drive' | 'flight' | 'helicopter' | 'boat' = ''
  pos = new T.Vector3()
  yaw = 0
  pitch = 0
  look = 0
  speed = 0
  steer = 0
  brake = false
  lastGround = NaN
  street = ''
  streetText = () => {}
  onMode = () => {}
  onStimulus?: (event: StimulusEvent) => void
  // Uses the same hull and actual velocity as the static-object collision.
  onPropImpact?: (x: number, z: number, yaw: number, speed: number, plane: boolean, height: number,
    vx?: number, vz?: number) => number
  onCrash?: (speed: number, x: number, z: number) => void
  private slideX = 0
  private slideZ = 0
  private readonly contact: Contact = { x: 0, z: 0 }
  hornHeld = false
  private hornTimer = 0
  private impactCooldown = 0
  private flightState: string = 'air'
  private velocityX = 0
  private velocityZ = 0
  private prevX = NaN
  private prevZ = NaN
  // Touch/UI hook: hold-to-honk. Keyboard H is wired in the constructor.
  setHorn(down: boolean) {
    this.hornHeld = down
    if (!down) this.hornTimer = 0
  }
  pressHorn() {
    if (!this.driving) return
    this.setHorn(true)
    this.emitStimulus('horn', 0)
    this.setHorn(false)
  }
  private resetVelocity() {
    this.velocityX = this.velocityZ = 0
    this.slideX = this.slideZ = 0
    this.prevX = this.prevZ = NaN
  }
  private emitStimulus(kind: StimulusEvent['kind'], energy: number, x = this.pos.x, z = this.pos.z, yaw = this.yaw) {
    this.onStimulus?.({
      kind,
      x,
      y: this.pos.y,
      z,
      yaw,
      speed: this.speed,
      // Cap impact energy so reaction radius stays local (a 58 m/s
      // flight crash must not flee pedestrians 126 m away).
      energy: kind === 'impact' ? Math.min(energy, 10) : energy,
      mode: this.mode,
    })
  }
  // Snapshot for the pedestrian update: position, heading, velocity, mode.
  get playerState(): PlayerState {
    return {
      mode: this.mode,
      x: this.pos.x,
      y: this.pos.y,
      z: this.pos.z,
      yaw: this.yaw,
      speed: this.driving || this.flying || this.boating ? this.speed : Math.hypot(this.velocityX, this.velocityZ),
      vx: this.velocityX,
      vz: this.velocityZ,
      driving: this.driving,
      flying: this.flying,
      horn: this.hornHeld,
    }
  }
  keys = new Set<string>()
  revision = 0
  chase = 7.35
  hood = new URLSearchParams(location.search).get('camera') === 'hood'
  private ridePitch = 0
  private rideRoll = 0
  // Cached instead of reading innerWidth/innerHeight (layout) per frame.
  private portrait =
    typeof innerWidth !== 'undefined' && typeof innerHeight !== 'undefined'
      ? innerWidth < innerHeight
      : false
  private wheelsOrdered = false
  // Static-pose caches: wheel-height locates and the camera-collision
  // building scan only change when pose/profiles change. Smoothing
  // (ridePitch/roll, cameraRange) still runs every frame from the
  // cached targets, so motion is unchanged.
  private poseKey = ''
  private poseProfiles?: Avenue['profiles']
  private cachedGrade = 0
  private cachedRoll = 0
  private rangeKey = ''
  private rangeProfiles?: Avenue['profiles']
  private cachedRange = 0
  boat = new Speedboat(this)
  get boating() {
    return this.mode === 'boat'
  }
  flight = new Flight()
  get flying() {
    return this.mode === 'flight' || this.helicopter
  }
  get helicopter() {
    return this.mode === 'helicopter'
  }
  toggleCamera() {
    if (this.boating) {
      this.boat.helm = !this.boat.helm
      this.pitch = this.look = 0
      return
    }
    if (this.flying) {
      const f = this.flight
      f.view = f.view === 'chase' ? 'nose' : f.view === 'nose' ? 'rear' : 'chase'
      this.pitch = this.look = 0
      return
    }
    this.hood = !this.hood
    this.pitch = this.look = 0
    this.cameraRange = this.chase
    this.avenue.city.changed = true
  }
  car: ReturnType<typeof coupe>
  constructor(
    public p: Pilot,
    public avenue: Avenue,
  ) {
    this.car = coupe(0xb91825, avenue.material, true)
    this.car.group.visible = false
    avenue.city.root.add(this.car.group)
    // Traffic near misses join the same stimulus bus as horn/impacts.
    const previousNearMiss = avenue.traffic.onNearMiss
    avenue.traffic.onNearMiss = (event) => {
      previousNearMiss?.(event)
      this.emitStimulus('near-miss', event.speed, event.x, event.z, event.yaw)
    }
    // Horn on H (free in the key map; navigation's action set does not
    // include it, so Ground listens itself). Guarded for Node tests and
    // for typing in the pause-menu search box.
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      const typing = (e: KeyboardEvent) => {
        const t = e.target as HTMLElement | null
        return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
      }
      window.addEventListener('keydown', (e) => {
        if (e.code === 'KeyH' && !e.repeat && this.driving && !e.altKey && !e.ctrlKey && !e.metaKey && !typing(e)) this.setHorn(true)
      })
      window.addEventListener('keyup', (e) => {
        if (e.code === 'KeyH') this.setHorn(false)
      })
      window.addEventListener('blur', () => this.setHorn(false))
      window.addEventListener('resize', () => {
        this.portrait = innerWidth < innerHeight
      })
    }
  }
  get driving() {
    return this.mode === 'drive'
  }
  setPaused(paused: boolean) {
    if (paused) this.setHorn(false)
    this.flight.setAudioPaused(paused)
  }
  private spawnRoad?: number
  parkedYaw = 0
  slip = 0
  private insideCar(x: number, z: number) {
    if (!this.car.group.visible || this.driving || Math.abs(this.car.group.position.y - this.pos.y) > 2.8)
      return false
    const pos = this.car.group.position
    return touches(carBody(pos.x, pos.z, this.parkedYaw), x, z, 0.28)
  }
  get nearby() {
    if (!this.car.group.visible) return false
    const dx = this.pos.x - this.car.group.position.x,
      dy = this.pos.y - this.car.group.position.y,
      dz = this.pos.z - this.car.group.position.z
    return dx * dx + dy * dy + dz * dz < 30.25
  }
  private seekPortal = false
  // Access coordinates can fall inside a building or a lane. Prefer a
  // walkable approach with a clear view of both edges of the actual sign.
  private approachMetro() {
    const { x, z } = this.pos,
      block = this.avenue
    const site = nearMetro(x, z)
    if (!site) return
    const gate = portals.find((p) => p.station === site.id && stations[p.station].access[p.access] === site.access)
    if (!gate) return
    let last = 0
    for (let i = 1; i <= 19; i++) {
      const d = i * 0.24
      const pt = streetPoint(gate, 0, d)
      const v = block.locate(pt.x, pt.z, false)
      if (
        v.ground < 0.25 ||
        (v.nearest && !v.nearest.road.kind && v.nearest.road.tier >= 0 && v.off < 0.42) ||
        block.blocked(pt.x, pt.z, 0.38) ||
        block.traffic.blocked(pt.x, pt.z, 0.48, v.ground)
      )
        break
      last = d
    }
    const point = streetPoint(gate, 0, Math.max(1, last))
    this.pos.set(point.x, gate.y, point.z)
    this.yaw = gate.yaw
    this.pitch = -0.025
  }
  metro?: Metro
  private walkRail(m: Metro, forward: number, side: number, dt: number, now: number) {
    const p = this.p
    if (forward || side) m.walk = []
    const previous = m.baseYaw
    const a = this.yaw - previous
    const d =
      (dt * (keyDown(p, this, 'ShiftLeft', 'ShiftRight') ? 6.25 : 2.65)) / Math.max(1, Math.hypot(side, forward))
    if (forward || side)
      m.move((Math.sin(a) * forward + Math.cos(a) * side) * d, (-Math.cos(a) * forward + Math.sin(a) * side) * d)
    const heading = m.assist(dt)
    if (heading !== undefined) {
      const angle = heading - this.yaw
      this.yaw += bound(Math.atan2(Math.sin(angle), Math.cos(angle)), -dt * 3.8, dt * 3.8)
      this.pitch +=
        ((m.level >= 0 ? (surface(m.station) ? -0.32 : 0.32) : m.z > 22 && m.level === -2 ? 0.26 : 0.07) -
          this.pitch) *
        Math.min(1, dt * 4)
    }
    m.tick(dt)
    this.yaw += m.baseYaw - previous
    const { x, y, z } = m.world
    this.pos.set(x, y, z)
    this.speed = m.speed
    this.street = 'Metrô · ' + nameOf(m.next)
    const camera = p.camera
    camera.position.set(x, y + 1.73 + (forward || side || m.walk.length ? 0.026 * Math.sin(now * 0.011) : 0), z)
    camera.rotation.set(-this.pitch, -this.yaw, ((0.002 * m.speed) / 20) * Math.sin(now * 0.005), 'YXZ')
    const fov = this.portrait ? 77 : 65
    if (camera.near !== 0.065 || camera.fov !== fov) {
      camera.near = 0.065
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld()
    Object.assign(p.view, {
      x,
      y,
      z,
      bearing: (this.yaw * 180) / Math.PI,
      tilt: (this.pitch * 180) / Math.PI,
      distance: 8,
    })
    if (m.exited) {
      this.metro = undefined
      this.lastGround = y
      this.wasReady = true
      this.seekPortal = false
      this.resetVelocity()
      this.onMode()
    }
    this.streetText()
  }
  async enter(
    mode: 'walk' | 'drive' | 'flight' | 'helicopter' | 'boat',
    target?: View,
    fieldYaw?: number,
    fieldPitch = 0,
  ) {
    this.metro = undefined
    this.seekPortal = mode === 'walk' && !!target && (nearMetro(target.x, target.z)?.distance ?? 1) < 0.1
    const v = { ...(target || this.p.view) }
    const inStart = !target && !this.mode
    const returnToCar = !target && this.mode === 'walk' && this.nearby
    const current = this.pos.clone()
    const previous = this.mode
    const previousYaw = this.yaw
    const carWasVisible = this.car.group.visible
    const parkedWas = this.avenue.traffic.parked
    this.spawnRoad = undefined

    const rev = ++this.revision
    this.p.cancel()
    this.entering = true
    this.slip = this.engine = this.trail = this.dive = this.lean = this.wheelAngle = 0
    this.brake = false
    this.gear = 1
    this.mode = mode
    this.speed = 0
    this.pitch = 0
    this.look = 0
    this.steer = 0
    this.setHorn(false)
    this.resetVelocity()
    this.keys.clear()
    this.p.move.set(0, 0, 0)
    this.boat.hide()
    const parking = mode !== 'boat' && !target && previous === 'drive' && !this.driving
    this.car.group.visible = this.driving || parking
    this.avenue.traffic.parked = parking ? this.car.group : undefined
    if (this.flying) {
      // Keep local road heights and collision footprints during vertical launch.
      if (!this.helicopter || target) this.avenue.reset()
      this.entering = false
      this.avenue.city.changed = true
      this.onMode()
      this.flight.spawn(
        this,
        target?.x ?? (previous ? current.x : 29980),
        target?.z ?? (previous ? current.z : 6130),
        this.helicopter ? fieldYaw ?? (previous ? previousYaw : -1.53) : -1.15,
      )
      return
    }
    if (this.flight.model) this.flight.model.plane.visible = false
    this.flight.hideSmoke()
    this.flight.silenceAudio()
    if (mode === 'boat') {
      this.avenue.reset()
      this.entering = false
      this.avenue.city.changed = true
      this.boat.spawn(target?.x, target?.z, fieldYaw)
      this.onMode()
      return
    }
    let completed = false
    try {
      if (target && mode === 'walk' && fieldYaw !== undefined) {
        this.pos.set(target.x, 0, target.z)
        this.yaw = fieldYaw
        this.pitch = fieldPitch
      } else if (!target && previous && previous !== 'flight' && previous !== 'helicopter' && previous !== 'boat' && previous !== mode) {
        this.pos.copy(current)
        if (mode === 'walk') {
          this.parkedYaw = this.yaw
          for (const [d, t] of [
            [-1.85, 0],
            [1.85, 0],
            [-1.67, -1.25],
            [1.67, -1.25],
            [0, -2.98],
            [0, 2.98],
            [-2.6, 0],
            [2.6, 0],
          ]) {
            const x = current.x + Math.cos(this.yaw) * d + Math.sin(this.yaw) * t,
              z = current.z + Math.sin(this.yaw) * d - Math.cos(this.yaw) * t
            const path = this.avenue.locate(x, z, false, current.y)
            if (
              Math.abs(path.ground - current.y) < 0.86 &&
              (path.nearest?.road.kind ? path.off < -0.36 : !this.avenue.blocked(x, z, 0.36)) &&
              !this.avenue.traffic.blocked(x, z, 0.36, current.y)
            ) {
              this.pos.set(x, current.y, z)
              break
            }
          }
          // Remain in the driver's seat when both doors and bumpers are obstructed.
          if (this.pos.equals(current)) {
            this.mode = 'drive'
            this.avenue.traffic.parked = undefined
            this.onMode()
            return
          }
        } else if (returnToCar) {
          this.pos.copy(this.car.group.position)
          this.yaw = this.parkedYaw
        } else {
          const found = await this.avenue.roads.nearest(current.x, current.z)
          if (rev !== this.revision) return
          if (found) {
            this.pos.set(found.x, 0, found.z)
            this.spawnRoad = found.s.road.id
            this.yaw = found.bearing
          }
        }
      } else if (inStart || (!target && previous === mode)) {
        this.spawn()
      } else {
        const found = await this.avenue.roads.nearest(v.x, v.z, mode === 'walk')
        if (rev !== this.revision) return
        if (found) {
          this.pos.set(found.x, 0, found.z)
          this.spawnRoad = found.s.road.id
          this.yaw = found.bearing
        } else this.spawn()
      }
      completed = true
    } catch (err) {
      // A failed road lookup (network blip, bad tile) must not softlock
      // the player in `entering`, nor teleport them across the map:
      // restore the previous mode/position when there is one, stay at
      // the current position in the requested mode after flight, and
      // only use the default spawn for a failed first entry. A
      // superseded enter() leaves state to the newer call.
      if (rev !== this.revision) return
      console.warn('enter failed; staying in place', err)
      if (previous === 'boat') {
        this.spawn()
      } else if (previous && previous !== 'flight' && previous !== 'helicopter') {
        this.mode = previous
        this.pos.copy(current)
        this.yaw = previousYaw
        this.car.group.visible = carWasVisible
        this.avenue.traffic.parked = parkedWas
      } else if (previous === 'flight' || previous === 'helicopter') {
        this.pos.copy(current)
        this.yaw = previousYaw
      } else this.spawn()
      completed = true
    } finally {
      // Cleared even if spawn()/fallback throws; a superseded call must
      // not clear the newer call's flag.
      if (rev === this.revision) this.entering = false
    }
    if (!completed || rev !== this.revision) return
    this.wasReady = false
    this.lastGround = NaN
    this.onMode()
    if (!parking && !returnToCar) this.avenue.reset()
    this.avenue.city.changed = true
  }
  spawn() {
    this.resetVelocity()
    if (this.driving) this.pos.set(26352.1, 0, 5360.49)
    else this.pos.set(26377.0, 0, 5358.4)
    this.yaw = this.driving ? 0.949 : 1.16
  }
  drag(dx: number, dy: number) {
    if (this.boating) {
      this.boat.look()
      this.look = Math.atan2(Math.sin(this.look + dx * .005), Math.cos(this.look + dx * .005))
      this.pitch = bound(this.pitch + dy * .004, -.22, .95)
      return
    }
    if (this.flying) {
      this.flight.look()
      this.look += dx * 0.005
      this.look = ((this.look + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI
      this.pitch = bound(this.pitch + dy * 0.004, -1.12, 1.19)
      return
    }
    this.look += dx * 0.004
    this.pitch = bound(this.pitch + dy * 0.003, this.driving ? -0.28 : -1.28, this.driving ? 0.89 : 1.22)
    if (!this.driving) {
      this.yaw += this.look
      this.look = 0
    }
  }
  wheelAngle = 0
  rolling = 0
  lean = 0
  dive = 0
  trail = 0
  cameraRange = 7.35
  engine = 0
  gear = 1
  wasReady = false
  private entering = false
  private moving(dt: number, pedal: number, side: number, braking: boolean) {
    // Rear-axle bicycle steering with a bounded lateral acceleration. Sub-step
    // the contact tests independently of display refresh and GPU scheduling.
    const substeps = Math.max(1, Math.ceil(dt * 96))
    const h = dt / substeps,
      block = this.avenue
    // Smoothing factors that depend only on h, hoisted out of the
    // substep loop (exp() per substep per channel added up at 96 Hz).
    const engineK = 1 - Math.exp(-h * 11),
      steerK = 1 - Math.exp(-h * (side ? 9 : 14)),
      diveK = 1 - Math.exp(-h * 8.7),
      leanK = 1 - Math.exp(-h * 7),
      trailK = 1 - Math.exp(-h * 4.65),
      slideDecay = Math.exp(-h * 4.8)
    this.brake = braking || pedal * this.speed < -0.15
    for (let i = 0; i < substeps; i++) {
      const s = Math.sin(this.yaw),
        c = Math.cos(this.yaw)
      const x = this.pos.x,
        z = this.pos.z
      const v = this.speed,
        abs = Math.abs(v)
      const on = block.locate(x, z, true, this.pos.y)
      const material = on.nearest?.road.surface
      const traction =
        on.off < 0.05 ? (material === 4 ? 0.86 : material === 3 ? 0.94 : 1) : on.off < 1.6 ? 0.91 : 0.84
      const wet = block.city.shared.weather.value.y
      const grip = traction * (1 - wet * 0.14)
      const opposed = pedal * v < 0
      this.engine += (Math.abs(pedal) - this.engine) * engineK
      const power = pedal < 0 ? 4.1 : 9.35 / (1 + 0.0007 * v * v)
      const thrust = braking ? 0 : Math.sign(pedal) *
        (opposed ? 14.5 * Math.abs(pedal) * grip : power * this.engine * (1 - wet * .07))
      const air = 0.00175 * v * v + (pedal ? 0.46 : 1.16) + (1 - traction) * 0.85
      const drift = braking && v > 5 ? Math.abs(side) * Math.min(1, (v - 5) / 6) : 0
      const resistance = (air + (braking ? (16 - 9 * drift) * grip : 0)) * h
      const drive = v + thrust * h
      this.speed = bound(drive - Math.sign(drive) * Math.min(Math.abs(drive), resistance), -9.5, 46)
      if ((opposed || braking) && v * this.speed < 0) this.speed = 0
      this.gear =
        this.speed < -0.05
          ? -1
          : 1 + Number(abs > 10) + Number(abs > 18.7) + Number(abs > 26.9) + Number(abs > 37)
      this.steer += (side - this.steer) * steerK
      const steeringLimit = Math.min(0.577, Math.atan(((fleet[0].rear - fleet[0].front) * (13.6 * grip)) / Math.max(1, v * v)))
      this.wheelAngle = this.steer * steeringLimit
      const yawRate = (this.speed * Math.tan(this.wheelAngle)) / (fleet[0].rear - fleet[0].front) + drift * this.steer * 1.16
      // Rear slip lags chassis rotation on handbrake turns. Release restores traction.
      this.slip += (-this.steer * drift * 0.64 - this.slip) * (1 - Math.exp(-h * (drift ? 7 : 4.3) * grip))
      const turn = yawRate * h
      const yaw = this.yaw + turn
      const distance = this.speed * h
      const steerYaw = this.yaw + turn * 0.5 + this.slip
      this.slideX *= slideDecay
      this.slideZ *= slideDecay
      const vx = Math.sin(steerYaw) * this.speed + this.slideX
      const vz = -Math.cos(steerYaw) * this.speed + this.slideZ
      const nx = x + vx * h + 1.37 * (Math.sin(yaw) - s)
      const nz = z + vz * h - 1.37 * (Math.cos(yaw) - c)
      this.dive += (bound((this.speed - v) / h, -12, 10) * 0.002 - this.dive) * diveK
      this.lean += (yawRate * this.speed * 0.0048 - this.lean) * leanK
      this.trail += (yawRate * 0.124 - this.trail) * trailK
      const velocity = Math.hypot(vx, vz)
      if (velocity < 0.001 && Math.abs(turn) < 0.00001) continue
      const next = block.locate(nx, nz, true, this.pos.y)
      const validGround = next.ground >= 0.062 && Math.abs(next.ground - on.ground) <= 0.55
      const hull = carBody(nx, nz, yaw)
      if (validGround && this.onPropImpact && velocity >= 0.5) {
        const retention = this.onPropImpact(nx, nz, yaw, velocity, false, this.pos.y, vx, vz)
        this.speed *= retention
        this.slideX *= retention
        this.slideZ *= retention
        if (retention < 1) this.dive -= Math.min(.023, velocity * (1 - retention) * .002)
      }
      const contact = this.contact
      contact.x = contact.z = 0
      let collision = block.traffic.blocked(nx, nz, 0, next.ground, hull, contact)
      if (!collision && (next.nearest?.road.kind || on.nearest?.road.kind)) {
        // Test each wheel side and bumper in its own layer, including the
        // transition between a portal, a bridge deck and an ordinary road.
        for (const along of [-hull.halfLength, 0, hull.halfLength]) {
          for (const lateral of [-hull.halfWidth, hull.halfWidth]) {
            const u = nx + hull.s * along + hull.c * lateral,
              w = nz - hull.c * along + hull.s * lateral
            const deck = block.locate(u, w, true, next.ground)
            if (deck.nearest?.road.kind ? deck.off > -0.18 : block.blocked(u, w, 0.08)) {
              collision = true
              break
            }
          }
          if (collision) break
        }
      } else if (!collision) collision = block.vehicleBlocked(hull, contact, next.ground)
      if (!validGround || collision) {
        if (!validGround || (!contact.x && !contact.z)) {
          // Terrain banks and deck edges have no object normal.
          const travel = Math.hypot(nx - x, nz - z) || 1
          contact.x = (x - nx) / travel
          contact.z = (z - nz) / travel
        }
        const push = rebound(vx, vz, contact)
        // Wreck geometry can settle against a car between steps. Allow it
        // to back clear when its velocity already points out of the contact.
        const escaping = validGround && !on.nearest?.road.kind && !next.nearest?.road.kind &&
          (nx - x) * contact.x + (nz - z) * contact.z > 0.0001 &&
          block.vehicleBlocked(carBody(x, z, this.yaw), undefined, on.ground)
        if (!escaping) {
          this.speed = push.x * s - push.z * c
          this.slideX = push.x - s * this.speed
          this.slideZ = push.z + c * this.speed
          this.slip = 0
          if (push.impact > 0.9) {
            this.engine *= 0.6
            this.dive = -Math.min(.07, .012 + push.impact * .0031)
            this.brake = true
          }
          if (push.impact > (collision ? 2.5 : 6) && this.impactCooldown <= 0) {
            this.impactCooldown = 0.35
            this.emitStimulus('impact', push.impact, nx, nz)
            this.onCrash?.(push.impact, nx, nz)
          }
          continue
        }
      }
      this.yaw = yaw
      this.pos.set(nx, next.ground, nz)
      this.rolling += distance / fleet[0].radius
    }
  }
  private walkStep(block: Avenue, vx: number, vz: number) {
    const x = this.pos.x + vx,
      z = this.pos.z + vz
    const surface = block.locate(x, z, false, this.pos.y)
    // An elevated road can still be the nearest road on the adjoining
    // sidewalk (Maracanã). Only apply its deck edge when on that level.
    const onDeck = surface.nearest?.road.kind && Math.abs(this.pos.y - block.terrain(x, z)) > 0.76
    if (
      surface.ground < 0.06 ||
      Math.abs(surface.ground - this.pos.y) > 0.86 ||
      this.insideCar(x, z) ||
      (onDeck ? surface.off > -0.28 : block.blocked(x, z, 0.28)) ||
      block.traffic.blocked(x, z, 0.28, surface.ground)
    )
      return false
    this.pos.x = x
    this.pos.z = z
    return true
  }
  update(dt: number, now: number) {
    if (this.entering) return
    this.impactCooldown = Math.max(0, this.impactCooldown - dt)
    // Held horn re-blasts so nearby pedestrians keep reacting; driving only.
    if (this.hornHeld && this.driving) {
      this.hornTimer -= dt
      if (this.hornTimer <= 0) {
        this.emitStimulus('horn', 0)
        this.hornTimer = 0.9
      }
    } else this.hornTimer = 0
    // Planar velocity is tracked at the END of update (trackVelocity)
    // so playerState read afterwards is this frame's, not last frame's.
    const p = this.p,
      car = this.driving
    if (this.flying) {
      const roll = bound(
        keyDown(p, this, 'KeyD', 'ArrowRight') + keyDown(p, this, 'Numpad6') - keyDown(p, this, 'KeyA', 'ArrowLeft') - keyDown(p, this, 'Numpad4') + p.move.x,
        -1,
        1,
      )
      // Pitch: Up / push-forward climbs, Down / pull-back dives.
      // p.move.z is + for stick-up on touch and gamepad, so the sum keeps
      // keyboard, touch stick and gamepad pointing the same way.
      const pitch = bound(
        keyDown(p, this, 'ArrowUp', 'Numpad8') - keyDown(p, this, 'ArrowDown', 'Numpad5') + p.move.z,
        -1,
        1,
      )
      const throttle = bound(keyDown(p, this, 'KeyW') - keyDown(p, this, 'KeyS') + p.move.y, -1, 1)
      const rudder = bound(keyDown(p, this, 'KeyE') - keyDown(p, this, 'KeyQ'), -1, 1)
      const xBefore = this.pos.x, zBefore = this.pos.z
      this.flight.update(this, dt, roll, pitch, throttle, !!keyDown(p, this, 'KeyV'), rudder, !!keyDown(p, this, 'Space'))
      // Low flight clips breakable poles/posts (wing height permitting);
      // the hook filters by prop height against altitude above ground.
      if (this.onPropImpact && this.avenue.ready && this.flight.state === 'air' && Math.abs(this.speed) > 8) {
        const agl = this.pos.y - this.avenue.locate(this.pos.x, this.pos.z, false).ground
        if (agl < 12) {
          // A sliding helicopter can clip a pole while pointing away from it.
          const vx = this.helicopter && dt > 0 ? (this.pos.x - xBefore) / dt : undefined
          const vz = this.helicopter && dt > 0 ? (this.pos.z - zBefore) / dt : undefined
          const retention = this.onPropImpact(this.pos.x, this.pos.z, this.yaw, this.speed, true, agl, vx, vz)
          if (retention < 1) {
            const factor = Math.max(0, retention)
            this.speed *= factor
            if (this.helicopter) this.flight.retainSpeed(factor)
          }
        }
      }
      // A ditching is a gentle water landing: no flee stimulus.
      if (this.flight.state === 'crashed' && this.flightState !== this.flight.state)
        this.emitStimulus('impact', Math.abs(this.speed))
      this.flightState = this.flight.state
      this.trackVelocity(dt)
      return
    }
    const forward = bound(
      keyDown(p, this, 'KeyW', 'ArrowUp') - keyDown(p, this, 'KeyS', 'ArrowDown') + p.move.z,
      -1,
      1,
    )
    const side = bound(
      keyDown(p, this, 'KeyD', 'ArrowRight') - keyDown(p, this, 'KeyA', 'ArrowLeft') + p.move.x,
      -1,
      1,
    )
    if (this.metro) return this.walkRail(this.metro, forward, side, dt, now)
    if (this.boating) {
      this.boat.update(dt, forward, side, !!keyDown(p, this, 'Space'), !!keyDown(p, this, 'KeyV'))
      this.trackVelocity(dt)
      return
    }
    const block = this.avenue
    if (block.ready && !this.wasReady) {
      if (this.seekPortal && !car) {
        this.seekPortal = false
        this.approachMetro()
      }
      // A spawn may have moved from the door of a car onto a planted curb.
      const px = this.pos.x,
        pz = this.pos.z
      const safe = (x: number, z: number) =>
        car
          ? !block.vehicleBlocked(carBody(x, z, this.yaw))
          : !block.blocked(x, z, 0.35) && !this.insideCar(x, z)
      const level = this.spawnRoad !== undefined ? block.spawnHeight(px, pz, this.spawnRoad) : this.pos.y
      const keepLevel = level !== undefined && level > 0
      const returningBelow = keepLevel && !!block.locate(px, pz, car, level).nearest?.road.kind
      if (!returningBelow && !safe(px, pz)) {
        search: for (let d = 1; d <= 25; d++)
          for (const dir of [1, -1])
            for (const ang of [0, Math.PI / 2]) {
              const x = px + dir * d * Math.sin(this.yaw + ang),
                z = pz - dir * d * Math.cos(this.yaw + ang)
              const surface = block.locate(x, z, car)
              if (surface.ground > 0.2 && (!car || surface.off < -0.94) && safe(x, z)) {
                this.pos.set(x, surface.ground, z)
                break search
              }
            }
      }
      this.lastGround = NaN
      this.resetVelocity()
      this.ridePitch = this.rideRoll = 0
      this.pos.y = block.locate(this.pos.x, this.pos.z, car, keepLevel ? level : NaN).ground
      if (keepLevel) this.lastGround = this.pos.y
      this.wasReady = true
    }
    if (car) {
      if (block.ready) this.moving(dt, forward, side, !!keyDown(p, this, 'Space'))
      if (!p.pointers.size && Math.abs(this.speed) > 1) {
        this.look *= Math.exp(-dt * 3)
        this.pitch *= Math.exp(-dt * 2)
      }
    } else if (block.ready) {
      const a = this.yaw,
        dist =
          ((keyDown(p, this, 'ShiftLeft', 'ShiftRight') ? 6.25 : 2.65) * dt) /
          Math.max(1, Math.hypot(side, forward))
      const dx = (Math.sin(a) * forward + Math.cos(a) * side) * dist,
        dz = (-Math.cos(a) * forward + Math.sin(a) * side) * dist
      if (dx || dz)
        for (const gate of block.portals) {
          if (
            Math.abs(gate.x - this.pos.x) > 2 ||
            Math.abs(gate.z - this.pos.z) > 2 ||
            Math.abs(gate.y - this.pos.y) > 1.4
          )
            continue
          const at = crossing(gate, this.pos.x, this.pos.z, dx, dz)
          if (!at) continue
          const m = new Metro(gate.station, stations[gate.station].access[gate.access])
          m.enterAccess(bound(at.x, -0.92, 0.92), at.z)
          this.metro = m
          return this.walkRail(m, 0, 0, dt, now)
        }
      // Walk along a wall when a diagonal step would penetrate it.
      if ((dx || dz) && !this.walkStep(block, dx, dz)) {
        if (!this.walkStep(block, dx, 0)) this.walkStep(block, 0, dz)
      }
    }
    const a = this.yaw,
      s = Math.sin(a),
      c = Math.cos(a)
    const { x, z } = this.pos
    const road = block.locate(x, z, car, this.lastGround)
    const ground = Math.max(0.2, road.ground)
    const step =
      Number.isNaN(this.lastGround) ||
      Math.abs(this.lastGround - ground) > 2 ||
      Math.abs(this.lastGround - ground) < 0.002
        ? 1
        : 1 - Math.exp(-dt * (car ? 44 : 23))
    this.pos.y = Number.isNaN(this.lastGround) ? ground : T.MathUtils.lerp(this.lastGround, ground, step)
    this.lastGround = this.pos.y
    this.street = road.name || 'Rio de Janeiro'
    const camera = p.camera
    if (car) {
      const carRoot = this.car.group
      carRoot.position.copy(this.pos)
      const poseKey = x + '|' + z + '|' + a + '|' + ground
      if (poseKey !== this.poseKey || this.poseProfiles !== block.profiles) {
        this.poseKey = poseKey
        this.poseProfiles = block.profiles
        const front = block.locate(x + s * 1.3, z - c * 1.3, true, ground).ground
        const rear = block.locate(x - s * 1.3, z + c * 1.3, true, ground).ground
        const left = block.locate(x - c * 0.865, z - s * 0.865, true, ground).ground,
          right = block.locate(x + c * 0.865, z + s * 0.865, true, ground).ground
        this.cachedGrade = bound(Math.atan2(front - rear, 2.6), -0.31, 0.31)
        this.cachedRoll = bound(Math.atan2(right - left, 1.73), -0.164, 0.164)
      }
      const grade = this.cachedGrade,
        roll = this.cachedRoll
      this.ridePitch += (grade - this.ridePitch) * (1 - Math.exp(-dt * 9.2))
      this.rideRoll += (roll - this.rideRoll) * (1 - Math.exp(-dt * 13.2))
      carRoot.rotation.set(grade + this.dive, -a, this.rideRoll + this.lean, 'YXZ')
      carRoot.position.y = ground + 0.012
      if (!this.wheelsOrdered) {
        this.wheelsOrdered = true
        for (const wheel of this.car.wheels) wheel.rotation.order = 'YXZ'
      }
      for (const wheel of this.car.wheels) {
        wheel.rotation.x = -this.rolling
        if (wheel.position.z < 0) wheel.rotation.y = -this.wheelAngle
      }
      if (this.hood && !keyDown(p, this, 'KeyQ')) {
        const yaw = a + this.look
        camera.position.set(x + s * 0.94, this.pos.y + 1.209 + 0.94 * grade, z - c * 0.94)
        camera.rotation.set(
          this.ridePitch + this.dive * 0.37 - 0.103 - this.pitch,
          -yaw,
          this.rideRoll * 0.38 + this.lean * 0.29,
          'YXZ',
        )
      } else {
        const yaw = a + this.look - this.trail + this.slip * 0.4 + Math.PI * keyDown(p, this, 'KeyQ')
        let range = this.chase + Math.abs(this.speed) * 0.044
        const rangeKey = x + '|' + z + '|' + yaw + '|' + ground + '|' + range
        if (rangeKey === this.rangeKey && this.rangeProfiles === block.profiles) {
          range = this.cachedRange
        } else {
          const sinYaw = Math.sin(yaw),
            cosYaw = Math.cos(yaw)
          for (let t = 2.48; t < range; t += 0.42) {
            const u = x - sinYaw * t,
              v = z + cosYaw * t
            const behind = block.hasTunnels ? block.locate(u, v, true, ground) : undefined
            if (
              behind?.nearest?.road.kind === -1
                ? behind.off > -0.35
                : block.buildingAt(u, v, 0.29, undefined, ground + 1.35)
            ) {
              range = t - 0.38
              break
            }
          }
          this.rangeKey = rangeKey
          this.rangeProfiles = block.profiles
          this.cachedRange = range
        }
        this.cameraRange = Math.min(
          range,
          this.cameraRange + (range - this.cameraRange) * (1 - Math.exp(-dt * 7)),
        )
        const raised = bound((this.chase - this.cameraRange) * 0.13, 0, 0.75)
        const angle = 0.246 + this.pitch + raised - this.ridePitch * 0.52
        const h = this.cameraRange * Math.sin(angle)
        const span = this.cameraRange * Math.cos(angle)
        const eye = camera.position.set(
          x - Math.sin(yaw) * span,
          this.pos.y + 0.95 + h,
          z + Math.cos(yaw) * span,
        )
        const under = block.locate(eye.x, eye.z, true, ground)
        const floor = under.off <= 0 ? under.ground : block.city.ground(eye.x, eye.z)
        eye.y = Math.max(eye.y, floor + 1.02)
        if (under.nearest?.road.kind === -1) eye.y = Math.min(eye.y, floor + 4)
        camera.lookAt(
          x + Math.sin(yaw) * 3.8,
          this.pos.y + 1.042 + this.ridePitch * 3.4,
          z - Math.cos(yaw) * 3.8,
        )
      }
    } else {
      const bob = forward || side ? 0.037 * Math.sin(now * 0.011) : 0
      camera.position.set(x, this.pos.y + 1.73 + bob, z)
      camera.rotation.set(-this.pitch, -a, 0, 'YXZ')
    }
    const v = p.view
    v.x = x
    v.y = this.pos.y
    v.z = z
    v.bearing = (a + this.look) * RAD2DEG
    v.tilt = car ? 11 : this.pitch * RAD2DEG
    v.distance = car ? 15 : 8
    const fov = (this.portrait ? 77 : 65) + (car ? bound(this.speed * 0.24, 0, 8) : 0)
    const near = car && !this.hood ? 0.47 : !car ? 0.065 : 0.21
    // updateProjectionMatrix() rebuilds the matrix; only pay for it
    // when fov/near actually moved (aspect changes are handled by the
    // resize path in world, which updates the projection itself).
    // Guard on the camera's actual values, not a cached copy: flight
    // rewrites fov/near on the same camera, and a cache that still
    // matched the ground target would skip restoring them on return.
    if (Math.abs(fov - camera.fov) > 0.01 || near !== camera.near) {
      camera.fov = fov
      camera.near = near
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld()
    this.trackVelocity(dt)
    this.streetText()
  }
  // Smoothed planar velocity for pedestrian steering (all modes),
  // measured over the movement that just happened. Teleports
  // (enter/spawn/wasReady reposition) reset prevX/prevZ to NaN via
  // resetVelocity, so a jump never injects a bogus velocity spike.
  private trackVelocity(dt: number) {
    if (dt > 0 && Number.isFinite(this.prevX)) {
      const vx = (this.pos.x - this.prevX) / dt,
        vz = (this.pos.z - this.prevZ) / dt
      if (vx * vx + vz * vz < 3600) {
        const blend = 1 - Math.exp(-dt * 14)
        this.velocityX += (vx - this.velocityX) * blend
        this.velocityZ += (vz - this.velocityZ) * blend
      } else this.velocityX = this.velocityZ = 0
    }
    this.prevX = this.pos.x
    this.prevZ = this.pos.z
  }
}
