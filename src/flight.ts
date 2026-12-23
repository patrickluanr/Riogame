import * as T from 'three'
import { Batch, type XYZ } from './mesh'
import type { Ground } from './ground'
import { helicopter } from './helicopter'
import { sharedAudio } from './audio'
import { reducedMotionActive, type ReducedMotion } from './settings'

const { clamp, smoothstep } = T.MathUtils
const GRAVITY = 9.81
const SKID_CLEARANCE = 1.28
const HELICOPTER_CEILING = 3200
// Local nose -Z. Fuselage loft, fixed tricycle gear and braced high wing.
function skyhawk(material: T.Material) {
  const b = new Batch(),
    white = 0xf7f6ef,
    blue = 0x103457,
    red = 0xd33d26,
    dark = 0x25262a
  const sections = [
    [-3.2, 0.37, -0.38, 0.23],
    [-2.85, 0.52, -0.49, 0.32],
    [-1.49, 0.6, -0.56, 0.36],
    [-0.91, 0.64, -0.56, 0.98],
    [0.64, 0.64, -0.49, 0.97],
    [1.55, 0.49, -0.34, 0.6],
    [4.54, 0.115, 0.08, 0.35],
    [4.92, 0.045, 0.13, 0.31],
  ]
  function point(i: number, s: number, u: number): XYZ {
    const [z, r, lo, hi] = sections[i]
    return [s * r * (u > 0.86 ? 0.82 : u < 0.09 ? 0.72 : 1), lo + (hi - lo) * u, z]
  }
  const bands = [0, 0.1, 0.28, 0.32, 0.36, 0.425, 0.86, 1]
  for (let i = 0; i < sections.length - 1; i++) {
    for (const s of [-1, 1]) {
      for (let j = 0; j < bands.length - 1; j++) {
        const lo = bands[j],
          hi = bands[j + 1],
          glass = j === 5 && i >= 3 && i <= 4
        b.quad(
          point(i, s, lo),
          point(i + 1, s, lo),
          point(i + 1, s, hi),
          point(i, s, hi),
          glass ? 0x436677 : j === 2 ? red : j === 4 ? blue : white,
          glass ? 2 : 3,
        )
      }
      if (i >= 3 && i <= 4) b.bar(point(i, s, 0.425), point(i, s, 0.86), 0.035, white)
    }
    for (const u of [0, 1]) {
      const glass = u === 1 && (i === 2 || i === 4)
      b.quad(
        point(i, -1, u),
        point(i, 1, u),
        point(i + 1, 1, u),
        point(i + 1, -1, u),
        glass ? 0x385774 : white,
        glass ? 2 : 3,
      )
    }
  }
  // Close both bulkheads and add the cowling intake.
  for (const i of [0, sections.length - 1]) {
    for (let j = 0; j < bands.length - 1; j++)
      b.quad(
        point(i, -1, bands[j]),
        point(i, 1, bands[j]),
        point(i, 1, bands[j + 1]),
        point(i, -1, bands[j + 1]),
        white,
        3,
      )
  }
  b.sphere(0, -0.08, -3.16, 0.42, 0.35, 0.24, white, 3)
  b.sphere(0, -0.06, -3.46, 0.14, 0.14, 0.28, blue, 3)
  for (const s of [-1, 1]) {
    b.sphere(0.254 * s, -0.125, -3.351, 0.102, 0.065, 0.027, dark)
    b.box(s * 2.76, 1.02, -0.23, 5.56, 0.146, 1.49, white, 0, 3, 0, s * 0.028)
    b.bar([0, 1, -0.965], [s * 5.51, 1.154, -0.965], 0.082, white)
    b.bar([s * 0.54, -0.39, -0.8], [s * 3.35, 1.04, -0.57], 0.055, white)
    b.box(s * 5.36, 1.172, -0.23, 0.32, 0.158, 1.5, red, 0, 3)
    b.box(s * 4.97, 1.17, -0.23, 0.155, 0.157, 1.5, blue, 0, 3)
    b.sphere(s * 5.53, 1.17, -0.79, 0.057, 0.066, 0.109, s < 0 ? 0xff1e17 : 0x10ff80, 4)
    // Flap and aileron hinge lines follow the wing dihedral.
    b.box(s * 2.89, 1.175, 0.21, 4.1, 0.009, 0.022, 0x65707b, 0, 3, 0, s * 0.028)
    b.box(s * 3.25, 1.19, 0.363, 0.024, 0.012, 0.303, blue, 0, 3)
    b.box(s * 3.74, 1.214, -0.215, 0.083, 0.009, 1.47, red, 0, 3, 0, s * 0.028)
    b.box(s * 3.91, 1.219, -0.215, 0.18, 0.009, 1.47, blue, 0, 3, 0, s * 0.028)
    b.bar([s * 0.47, -0.34, 0.19], [s * 1.23, -1.02, 0.28], 0.067, white)
    b.box(s * 1.52, 0.29, 4.2, 0.18, 0.085, 0.93, red, 0, 3)
    b.box(s * 0.65, 0.12, -0.44, 0.028, 0.037, 0.22, dark)
  }
  b.box(0, 0.275, 4.19, 3.38, 0.091, 0.92, white, 0, 3)
  b.box(0, 0.291, 4.48, 3.37, 0.089, 0.045, blue)
  for (const s of [-1, 1]) {
    b.quad(
      [s * 0.057, 0.27, 3.18],
      [s * 0.057, 0.27, 4.92],
      [s * 0.036, 1.84, 5.09],
      [s * 0.036, 1.84, 4.35],
      white,
      3,
    )
    for (const [y, color] of [
      [0.79, blue],
      [1.13, red],
    ]) {
      b.quad(
        [s * 0.06, y, 3.2 + 0.75 * (y - 0.27)],
        [s * 0.06, y + 0.29, 4.98],
        [s * 0.06, y + 0.46, 5],
        [s * 0.06, y + 0.17, 3.33 + 0.75 * (y - 0.27)],
        color,
        3,
      )
    }
  }
  b.bar([0, 0.3, 3.21], [0, 1.84, 4.36], 0.062, white)
  b.bar([0, 0.24, 4.89], [0, 1.84, 5.07], 0.058, white)
  b.box(0, 1.84, 4.72, 0.112, 0.07, 0.77, blue)
  b.sphere(0, 1.91, 4.57, 0.05, 0.05, 0.06, red, 4)
  b.bar([0, -0.32, -2.58], [0, -1.05, -2.58], 0.043, white)
  for (const x of [-1.23, 0, 1.23]) {
    const z = x ? 0.28 : -2.58
    b.bar([x - 0.087, -1.05, z], [x + 0.087, -1.05, z], 0.225, dark)
    b.sphere(x, -0.96, z, 0.126, 0.149, 0.355, white, 3)
  }
  b.bar([0, 0.91, 0.56], [0, 1.36, 0.71], 0.017, dark)
  const plane = new T.Mesh(b.geo(), material)
  plane.name = 'Cessna 172'
  const blades = new Batch()
  for (const s of [-1, 1]) {
    blades.sphere(0, s * 0.48, 0, 0.055, 0.47, 0.025, dark)
    blades.box(0, s * 0.901, 0, 0.06, 0.087, 0.03, white)
  }
  const prop = new T.Mesh(blades.geo(), material)
  prop.position.set(0, -0.06, -3.36)
  plane.add(prop)
  const disc = new T.Mesh(
    new T.CircleGeometry(0.95, 32),
    new T.MeshBasicMaterial({
      color: 0x1a1b1e,
      transparent: true,
      opacity: 0,
      side: T.DoubleSide,
      depthWrite: false,
    }),
  )
  disc.position.set(0, -0.06, -3.37)
  plane.add(disc)
  const surface = (x: number, y: number, z: number, w: number, d: number) => {
    const pivot = new T.Group()
    pivot.position.set(x, y, z)
    const b2 = new Batch()
    b2.box(0, 0, d / 2, w, 0.05, d, white, 0, 3)
    pivot.add(new T.Mesh(b2.geo(), material))
    plane.add(pivot)
    return pivot
  }
  const aileronL = surface(-4.35, 1.19, 0.21, 2.1, 0.3)
  const aileronR = surface(4.35, 1.19, 0.21, 2.1, 0.3)
  const elevator = surface(0, 0.29, 4.48, 3.3, 0.34)
  const rudderPivot = new T.Group()
  rudderPivot.position.set(0, 1.05, 4.92)
  const rb = new Batch()
  rb.box(0, 0, 0.16, 0.06, 1.45, 0.32, white, 0, 3)
  rudderPivot.add(new T.Mesh(rb.geo(), material))
  plane.add(rudderPivot)
  return { plane, prop, disc, aileronL, aileronR, elevator, rudderPivot }
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

export class Flight {
  model?: ReturnType<typeof skyhawk> | ReturnType<typeof helicopter>
  private fixedWing?: ReturnType<typeof skyhawk>
  private rotary?: ReturnType<typeof helicopter>
  // World-space momentum is independent of where the nose is pointing.
  private helicopterVx = 0
  private helicopterVz = 0
  private yawRate = 0
  private collectiveThrust = GRAVITY
  private liftTrim = 1
  bank = 0
  climb = 0
  pitch = 0
  throttle = 0.32
  stall = 0
  health = 100
  agl = 400
  vspeed = 0
  state: 'air' | 'ground' | 'crashed' | 'ditched' = 'air'
  crashReason = ''
  warning = ''
  view: 'chase' | 'nose' | 'rear' = 'chase'
  range = 16
  private pitchRate = 0
  private rollRate = 0
  private hold = 0
  private turning = false
  private shake = 0
  // Live MediaQueryList (matches updates if the OS setting changes).
  private systemReducedMotion =
    typeof matchMedia === 'undefined' ? undefined : matchMedia('(prefers-reduced-motion: reduce)')
  // Settings consumers, wired by ui.ts from the SettingsStore (initial +
  // subscribe): reducedMotion system/on/off overrides the OS preference,
  // cameraShake scales shake amplitude (0 disables it).
  reducedMotionSetting: ReducedMotion = 'system'
  cameraShakeScale = 1
  setMotionPreferences(reducedMotion: ReducedMotion, cameraShake: number) {
    this.reducedMotionSetting = reducedMotion
    this.cameraShakeScale = Math.max(0, Math.min(1, Number.isFinite(cameraShake) ? cameraShake : 1))
  }
  private get shakeSuppressed() {
    return reducedMotionActive(
      { reducedMotion: this.reducedMotionSetting },
      !!this.systemReducedMotion?.matches,
    )
  }
  private time = 0
  private camYaw = 0
  private camPos = new T.Vector3()
  private fov = 62
  private audio = sharedAudio
  private smoke?: T.Points
  private smokeData: { life: number; vx: number; vy: number; vz: number }[] = []
  private smokeCursor = 0
  private emitAcc = 0
  private smokeAlive = 0
  private smokeDirty = true
  private smokeColorDirty = true
  private camDesired = new T.Vector3()
  // Scratch surface probe result (surface() ran 2-3x per substep and
  // allocated a result object each time).
  private surfY = 0
  private surfTerrain = 0
  private surfRoad = false
  get nose() {
    return this.view === 'nose'
  }
  spawn(g: Ground, x: number, z: number, yaw = -1.15) {
    if (this.model) this.model.plane.visible = false
    this.model = g.helicopter
      ? (this.rotary ??= helicopter(g.avenue.material))
      : (this.fixedWing ??= skyhawk(g.avenue.material))
    if (!this.model.plane.parent) g.avenue.city.root.add(this.model.plane)
    if (!this.smoke) {
      const n = 220
      const geo = new T.BufferGeometry()
      geo.setAttribute('position', new T.BufferAttribute(new Float32Array(n * 3), 3))
      geo.setAttribute('color', new T.BufferAttribute(new Float32Array(n * 3), 3))
      const puff = typeof document === 'undefined' ? undefined : document.createElement('canvas')
      if (puff) puff.width = puff.height = 64
      const ctx = puff?.getContext('2d')
      const grad = ctx?.createRadialGradient(32, 32, 2, 32, 32, 32)
      grad?.addColorStop(0, 'rgba(255,255,255,0.85)')
      grad?.addColorStop(1, 'rgba(255,255,255,0)')
      if (ctx && grad) { ctx.fillStyle = grad; ctx.fillRect(0, 0, 64, 64) }
      this.smoke = new T.Points(
        geo,
        new T.PointsMaterial({
          size: 3.2,
          ...(puff ? { map: new T.CanvasTexture(puff) } : {}),
          vertexColors: true,
          transparent: true,
          opacity: 0.5,
          depthWrite: false,
          sizeAttenuation: true,
        }),
      )
      this.smoke.frustumCulled = false
      this.smoke.renderOrder = 10
      g.avenue.city.root.add(this.smoke)
      this.smokeData = Array.from({ length: n }, () => ({ life: 0, vx: 0, vy: 0, vz: 0 }))
    }
    this.model.plane.visible = true
    if (this.smoke) this.smoke.visible = true
    this.bank = this.climb = this.pitch = this.pitchRate = this.rollRate = this.hold = 0
    this.throttle = 0.32
    this.stall = 0
    this.health = 100
    this.state = 'air'
    this.crashReason = ''
    this.warning = ''
    this.view = 'chase'
    this.turning = false
    this.shake = 0
    for (const d of this.smokeData) d.life = 0
    this.smokeAlive = 0
    this.smokeDirty = this.smokeColorDirty = true
    this.helicopterVx = this.helicopterVz = this.yawRate = this.vspeed = 0
    this.collectiveThrust = GRAVITY
    this.liftTrim = 1
    const ground = g.p.city.ground(x, z)
    if (g.helicopter) {
      // Start high enough to clear towers even before a remote tile arrives.
      // A local launch can use the streamed geometry for a closer view.
      let altitude = ground + (g.avenue.ready ? 90 : 205)
      if (g.avenue.ready) {
        altitude = Math.max(altitude, Math.min(HELICOPTER_CEILING, g.pos.y + 18))
        let roof
        while ((roof = g.avenue.buildingAt(x, z, 7, undefined, altitude - 12))) {
          altitude = roof.y + roof.h + 20
        }
      }
      g.pos.set(x, altitude, z)
    } else g.pos.set(x, Math.max(570, ground + 390), z)
    g.yaw = yaw
    g.speed = g.helicopter ? 0 : 58
    this.camYaw = g.yaw
    this.camPos.copy(g.pos)
    this.update(g, 0, 0, 0, 0, false, 0, false)
  }
  look() {
    this.hold = 1.45
  }
  silenceAudio() {
    this.audio.silence()
  }
  setAudioPaused(paused: boolean) {
    this.audio.setPaused(paused)
  }
  hideSmoke() {
    if (this.smoke) this.smoke.visible = false
    for (const d of this.smokeData) d.life = 0
    this.smokeAlive = 0
    this.smokeDirty = this.smokeColorDirty = true
  }
  private surface(g: Ground, x: number, z: number) {
    const terrain = g.p.city.ground(x, z)
    let y = terrain,
      road = false
    const a = g.avenue
    if (a.ready) {
      const dx = a.center.x - x,
        dz = a.center.y - z
      if (dx * dx + dz * dz < 102400) {
        const loc = a.locate(x, z, true, g.pos.y)
        if (loc.off <= 1.5 && loc.ground > 0) {
          y = Math.max(y, loc.ground)
          road = loc.off <= 0
        }
      }
    }
    this.surfY = y
    this.surfTerrain = terrain
    this.surfRoad = road
  }
  private buildingHit(g: Ground, x: number, y: number, z: number, margin = .6) {
    const a = g.avenue
    if (!a.ready) return false
    const dx = a.center.x - x,
      dz = a.center.y - z
    if (dx * dx + dz * dz > 102400) return false
    const f = a.buildingAt(x, z, margin, undefined, y)
    return !!f && y < f.y + f.h && y > f.y - 2
  }
  private emit(g: Ground, count: number, fire: boolean, spread = 3) {
    if (!this.smoke) return
    this.smokeDirty = this.smokeColorDirty = true
    const pos = this.smoke.geometry.attributes.position as T.BufferAttribute
    const col = this.smoke.geometry.attributes.color as T.BufferAttribute
    for (let i = 0; i < count; i++) {
      const k = this.smokeCursor
      this.smokeCursor = (this.smokeCursor + 1) % this.smokeData.length
      const h1 = Math.sin(k * 127.1 + this.time * 311.7) * 43758.5453
      const h2 = Math.sin(k * 269.5 + this.time * 183.3) * 28001.8384
      const r1 = h1 - Math.floor(h1),
        r2 = h2 - Math.floor(h2)
      pos.setXYZ(
        k,
        g.pos.x + (r1 - 0.5) * spread,
        g.pos.y + (r2 - 0.5) * 1.5,
        g.pos.z + (r2 - 0.5) * spread,
      )
      if (fire) col.setXYZ(k, 1, 0.42 + r1 * 0.3, 0.08)
      else {
        const grey = 0.16 + r1 * 0.2
        col.setXYZ(k, grey, grey, grey)
      }
      const d = this.smokeData[k]
      if (d.life <= 0) this.smokeAlive++
      d.life = fire ? 0.7 + r1 * 0.8 : 3 + r1 * 4
      d.vx = (r1 - 0.5) * 4
      d.vy = fire ? 5 + r2 * 5 : 3 + r2 * 3
      d.vz = (r2 - 0.5) * 4
    }
  }
  private updateSmoke(dt: number) {
    if (!this.smoke) return
    // Nothing alive and buffers already uploaded: skip the 220-particle
    // loop and both GPU buffer re-uploads entirely (the common case in
    // clean flight). Colour only changes on emit.
    if (!this.smokeAlive && !this.smokeDirty && !this.smokeColorDirty) return
    const pos = this.smoke.geometry.attributes.position as T.BufferAttribute
    let moved = this.smokeDirty
    for (let k = 0; k < this.smokeData.length; k++) {
      const d = this.smokeData[k]
      if (d.life <= 0) {
        if (pos.getY(k) !== -100) {
          pos.setY(k, -100)
          moved = true
        }
        continue
      }
      d.life -= dt
      if (d.life <= 0) {
        this.smokeAlive--
        // Park the just-died particle now: once alive hits 0 with the
        // dirty flags clear, updateSmoke early-returns, so a particle
        // left at its last position would freeze on screen forever.
        pos.setY(k, -100)
        moved = true
        continue
      }
      pos.setXYZ(k, pos.getX(k) + d.vx * dt, pos.getY(k) + d.vy * dt, pos.getZ(k) + d.vz * dt)
      moved = true
    }
    if (moved) pos.needsUpdate = true
    if (this.smokeColorDirty)
      (this.smoke.geometry.attributes.color as T.BufferAttribute).needsUpdate = true
    this.smokeDirty = this.smokeColorDirty = false
  }
  private crash(g: Ground, reason: string, severity: number) {
    if (this.state === 'crashed') return
    this.state = reason === 'water' && severity < 0.5 ? 'ditched' : 'crashed'
    this.crashReason = reason
    this.health = Math.min(this.health, this.state === 'ditched' ? 40 : 0)
    this.shake = clamp(severity, 0.4, 1.6)
    this.emit(g, this.state === 'ditched' ? 30 : 90, this.state === 'crashed')
    this.emit(g, 70, false, 6)
  }
  retainSpeed(factor: number) {
    this.helicopterVx *= factor
    this.helicopterVz *= factor
  }

  private helicopterStep(
    g: Ground, h: number, turn: number, cyclic: number, lift: number, strafe: number, brake: boolean,
  ) {
    const { pos } = g
    if (brake) turn = cyclic = lift = strafe = 0
    const onSkids = this.state === 'ground'
    const sin = Math.sin(g.yaw), cos = Math.cos(g.yaw)
    const forwardSpeed = sin * this.helicopterVx - cos * this.helicopterVz
    const sideSpeed = cos * this.helicopterVx + sin * this.helicopterVz
    const forwardFlight = smoothstep(forwardSpeed, 5, 27)

    // A relaxed stick applies counter-cyclic to brake. The brake button
    // asks for a stronger flare, within the same pitch and bank limits.
    const assist = brake ? .085 : .05
    const pitchTarget = onSkids ? 0 : clamp(
      -.54 * cyclic + assist * forwardSpeed * (1 - Math.abs(cyclic)), -.56, .51,
    )
    const bankTarget = onSkids ? 0 : clamp(
      .35 * strafe + .42 * turn * forwardFlight
        - assist * sideSpeed * (1 - Math.max(Math.abs(strafe), Math.abs(turn) * forwardFlight)),
      -.5, .5,
    )
    const controlResponse = 1 - Math.exp(-h * 5.4)
    this.pitch += (pitchTarget - this.pitch) * controlResponse
    this.bank += (bankTarget - this.bank) * controlResponse
    const coordinatedTurn = GRAVITY * Math.tan(this.bank) / Math.max(8, forwardSpeed) * forwardFlight
    const yawTarget = onSkids ? 0 : turn * (1.25 - 1.11 * forwardFlight) + coordinatedTurn
    this.yawRate += (yawTarget - this.yawRate) * (1 - Math.exp(-h * 3.8))
    g.yaw = wrap(g.yaw + this.yawRate * h)

    // Ground effect fades with rotor height. In forward flight, cleaner
    // airflow through the rotor improves lift. Slow trim catches up with
    // both effects, and compensates for the vertical lift lost in a bank.
    const groundEffect = (1 - smoothstep(this.agl, 0, 5.6)) * (1 - smoothstep(g.speed, 0, 18))
    const liftEfficiency = 1 + .13 * groundEffect + .11 * smoothstep(g.speed, 7, 22)
    const verticalFraction = Math.cos(this.pitch) * Math.cos(this.bank)
    this.liftTrim += (liftEfficiency * verticalFraction - this.liftTrim) * (1 - Math.exp(-h * 2))
    const landingSink = Math.min(8.5, .85 + .66 * Math.max(0, this.agl))
    const targetClimbRate = lift * (lift < 0 ? landingSink : 9.5)
    const verticalDrag = this.vspeed * (.15 + .012 * Math.abs(this.vspeed))
    const targetThrust = onSkids && lift <= 0 ? GRAVITY * .61 : clamp(
      (GRAVITY + (targetClimbRate - this.vspeed) * 1.6 + verticalDrag) / this.liftTrim,
      4.6, 15.4,
    )
    this.collectiveThrust += (targetThrust - this.collectiveThrust) * (1 - Math.exp(-h * 4.8))
    this.throttle = clamp((this.collectiveThrust - 4.6) / 10.8, 0, 1)
    const thrust = this.collectiveThrust * liftEfficiency
    const verticalAccel = thrust * verticalFraction - GRAVITY - verticalDrag

    if (onSkids) {
      if (lift <= 0 || verticalAccel <= 0) return
      this.state = 'air'
    }

    // Resolve the tilted rotor thrust into world axes before integrating.
    // Fuselage drag rises with speed and is stronger during a sideslip.
    const forwardAccel = -thrust * Math.sin(this.pitch) * Math.cos(this.bank)
      - forwardSpeed * (.028 + .0016 * Math.abs(forwardSpeed))
    const sideAccel = thrust * Math.sin(this.bank)
      - sideSpeed * (.10 + .009 * Math.abs(sideSpeed))
    this.helicopterVx += (sin * forwardAccel + cos * sideAccel) * h
    this.helicopterVz += (-cos * forwardAccel + sin * sideAccel) * h
    pos.x += this.helicopterVx * h
    pos.z += this.helicopterVz * h
    if (Math.abs(pos.x) > 39980) {
      pos.x = clamp(pos.x, -39980, 39980)
      this.helicopterVx = 0
    }
    if (Math.abs(pos.z) > 23980) {
      pos.z = clamp(pos.z, -23980, 23980)
      this.helicopterVz = 0
    }
    this.vspeed += verticalAccel * h
    pos.y += this.vspeed * h
    if (pos.y > HELICOPTER_CEILING) {
      pos.y = HELICOPTER_CEILING
      this.vspeed = Math.min(0, this.vspeed)
    }
    g.speed = Math.hypot(this.helicopterVx, this.helicopterVz)
    this.climb = Math.atan2(this.vspeed, Math.max(18, g.speed))

    this.surface(g, pos.x, pos.z)
    this.agl = pos.y - SKID_CLEARANCE - this.surfY
    if (this.buildingHit(g, pos.x + sin * 1.1, pos.y - .65, pos.z - cos * 1.1, 2.05) ||
        this.buildingHit(g, pos.x, pos.y + 1.6, pos.z, 5.55) ||
        this.buildingHit(g, pos.x - sin * 6, pos.y + .7, pos.z + cos * 6)) {
      this.crash(g, 'building', 1)
      return
    }

    // Skids can touch before the fuselage reaches the centre-height plane.
    // Probe the corners on unpaved terrain once the aircraft is near it.
    if (this.agl > 4) return
    let contactY = this.surfY + SKID_CLEARANCE
    let uneven = false
    const pitchSin = Math.sin(this.pitch), bankSin = Math.sin(this.bank)
    if (!this.surfRoad && this.surfTerrain > .02 && this.surfY - this.surfTerrain < .45) {
      let highest = -Infinity, lowest = Infinity
      for (const side of [-1, 1]) {
        for (const fore of [-1.5, 1]) {
          const x = side * 1.08
          const ground = g.p.city.ground(pos.x + cos * x + sin * fore, pos.z + sin * x - cos * fore)
          highest = Math.max(highest, ground)
          lowest = Math.min(lowest, ground)
          contactY = Math.max(contactY, ground + SKID_CLEARANCE + bankSin * x - pitchSin * fore)
        }
      }
      uneven = highest - lowest > .9
    } else {
      contactY += 1.08 * Math.abs(bankSin) + (pitchSin > 0 ? 1.5 : 1) * Math.abs(pitchSin)
    }
    if (pos.y > contactY) return
    const sink = -this.vspeed
    pos.y = contactY
    this.agl = 0
    if (this.surfTerrain <= .02 && !this.surfRoad) {
      this.crash(g, 'water', g.speed < 5 && sink < 2.5 ? .3 : 1)
    } else if (g.speed > 5 || sink > 3.5 || uneven || Math.hypot(this.pitch, this.bank) > .27) {
      this.crash(g, 'hard-landing', .9)
    } else {
      this.state = 'ground'
      this.helicopterVx = this.helicopterVz = this.yawRate = this.vspeed = g.speed = 0
      this.pitch = this.bank = this.climb = 0
    }
  }
  update(
    g: Ground,
    dt: number,
    rollIn: number,
    pitchIn: number,
    power: number,
    rear: boolean,
    rudder: number,
    brake: boolean,
  ) {
    const { p, pos } = g,
      { camera, city } = p
    const model = this.model!
    const { plane } = model
    this.time += dt
    const steps = Math.max(1, Math.min(12, Math.ceil(dt * 120)))
    const h = dt / steps
    // Per-substep smoothing factors depend only on h: compute once.
    const pitchK = 1 - Math.exp(-h * 6),
      rollK = 1 - Math.exp(-h * 5),
      settleK = 1 - Math.exp(-h * 2.5),
      restK = 1 - Math.exp(-h * 3),
      slideK = Math.exp(-2.2 * h)
    for (let step = 0; step < steps; step++) {
      const v = g.speed
      if (g.helicopter && (this.state === 'air' || this.state === 'ground')) {
        this.helicopterStep(g, h, rollIn, pitchIn, power, rudder, brake)
        continue
      }
      this.surface(g, pos.x, pos.z)
      this.agl = pos.y - 1.28 - this.surfY
      if (this.state === 'air') {
        this.throttle = clamp(this.throttle + power * h * 0.55, 0, 1)
        const margin = Math.min(40000 - Math.abs(pos.x), 24000 - Math.abs(pos.z))
        if (margin < 1150) this.turning = true
        if (margin > 1350) this.turning = false
        let roll = rollIn
        if (this.turning) {
          const delta = wrap(Math.atan2(-pos.x, pos.z) - g.yaw)
          roll = clamp((clamp(delta * 1.2, -0.9, 0.9) - this.bank) * 2, -1, 1)
        }
        const n = 1 / Math.max(Math.cos(this.bank), 0.35)
        const vStall = 24 * Math.sqrt(Math.min(n, 2.8))
        this.stall = clamp((vStall + 4 - v) / 8, 0, 1)
        const authority = clamp((v - 18) / 22, 0.25, 1) * (1 - 0.55 * this.stall)
        const groundEffect = this.agl < 12 ? 1.15 : 1
        this.pitchRate +=
          (pitchIn * 0.55 * authority - this.pitchRate) * pitchK
        if (!pitchIn && Math.abs(this.bank) < 1.2 && Math.abs(this.pitch) < 1.2)
          this.pitchRate += wrap(this.climb - this.pitch) * h * 0.35
        if (this.stall > 0 && Math.abs(this.bank) < 1.2) this.pitchRate -= this.stall * 0.9 * h
        this.pitch = wrap(this.pitch + this.pitchRate * h)
        this.rollRate += (roll * 1.9 - this.rollRate) * rollK
        if (!roll) this.bank -= Math.sin(this.bank) * h * 1.1
        this.bank = wrap(this.bank + this.rollRate * h)
        const liftAuth = clamp(v / 45, 0.35, 1) * (1 - 0.75 * this.stall) * groundEffect
        this.climb += wrap(this.pitch - this.climb) * Math.min(1, h * 1.8 * liftAuth)
        this.climb -=
          h *
          (0.3 * this.stall +
            0.22 * Math.max(0, 1 - Math.cos(this.bank)) * (pitchIn <= 0 ? 1 : 0.3))
        this.climb = wrap(this.climb)
        const yawRate =
          clamp((1.5 * 9.81 * Math.tan(clamp(this.bank, -1.35, 1.35))) / Math.max(v, 25), -0.65, 0.65) +
          this.pitchRate * Math.sin(this.bank) * 0.85 +
          rudder * 0.18 * authority
        g.yaw = wrap(g.yaw + yawRate * h)
        const induced = (0.9 * (24 / Math.max(v, 12)) ** 2 * Math.min(n, 2.8) ** 2) / groundEffect
        const accel =
          7.5 * this.throttle * (1 - v / 160) -
          0.0004 * v * v -
          induced -
          9.81 * Math.sin(this.climb) -
          2.5 * this.stall
        g.speed = clamp(v + accel * h, 0, 108)
        if (pos.y > 2200) this.climb = Math.min(this.climb, (2400 - pos.y) * 0.01)
        this.vspeed = Math.sin(this.climb) * g.speed
        const travel = Math.cos(this.climb) * g.speed * h
        pos.x = clamp(pos.x + Math.sin(g.yaw) * travel, -39980, 39980)
        pos.z = clamp(pos.z - Math.cos(g.yaw) * travel, -23980, 23980)
        pos.y += this.vspeed * h
        // Contact: nose and wingtips against buildings, gear against surface.
        const s = Math.sin(g.yaw),
          c = Math.cos(g.yaw)
        const noseHit = this.buildingHit(g, pos.x + s * 3.6, pos.y, pos.z - c * 3.6)
        const tipL = this.buildingHit(
          g,
          pos.x - c * 5.5,
          pos.y + 1.17 + Math.sin(this.bank) * 5.5,
          pos.z - s * 5.5,
        )
        const tipR = this.buildingHit(
          g,
          pos.x + c * 5.5,
          pos.y + 1.17 - Math.sin(this.bank) * 5.5,
          pos.z + s * 5.5,
        )
        if (noseHit || tipL || tipR) {
          if (g.speed > 12 || noseHit) this.crash(g, 'building', 1.2)
          else {
            this.health -= 35
            g.yaw = wrap(g.yaw + (tipL ? 0.5 : -0.5))
            this.shake = Math.max(this.shake, 0.7)
            this.emit(g, 16, false, 2)
            if (this.health <= 0) this.crash(g, 'building', 0.8)
          }
        }
        this.surface(g, pos.x, pos.z)
        const contactY = this.surfY,
          contactTerrain = this.surfTerrain,
          contactRoad = this.surfRoad
        this.agl = pos.y - 1.28 - contactY
        if (this.state === 'air' && this.agl <= 0) {
          const sink = -this.vspeed
          const water = contactTerrain <= 0.02 && !contactRoad
          pos.y = contactY + 1.28
          if (water) {
            this.crash(g, 'water', sink <= 3 && g.speed <= 42 && Math.abs(this.bank) < 0.2 ? 0.3 : 1.1)
          } else if (
            sink > 8 ||
            Math.abs(this.bank) > 0.65 ||
            g.speed > 58 ||
            this.pitch < -0.35
          ) {
            this.crash(g, 'terrain', clamp(sink / 10, 0.6, 1.6))
          } else if (sink > 3.5 && g.speed > 27 && Math.abs(this.bank) < 0.4) {
            // Bounce: gear springs back, health pays for it.
            this.health -= sink * 5
            this.climb = Math.asin(clamp(2.2 / Math.max(g.speed, 20), 0, 0.2))
            this.pitch = Math.max(this.pitch, 0.06)
            pos.y += 0.4
            this.shake = Math.max(this.shake, 0.55)
            this.emit(g, 14, false, 4)
            if (this.health <= 0) this.crash(g, 'hard-landing', 0.8)
          } else {
            this.state = 'ground'
            if (sink > 2.5) {
              this.health -= (sink - 2.5) * 9
              this.shake = Math.max(this.shake, 0.45)
              this.emit(g, 18, false, 4)
              if (this.health <= 0) this.crash(g, 'hard-landing', 0.8)
            }
            this.climb = 0
            this.vspeed = 0
          }
        }
      } else if (this.state === 'ground') {
        this.throttle = clamp(this.throttle + power * h * 0.55, 0, 1)
        this.surface(g, pos.x, pos.z)
        const surfY = this.surfY,
          surfRoad = this.surfRoad
        if (surfY < pos.y - 3.3 && g.speed > 8) {
          this.state = 'air'
          this.climb = -0.05
        } else {
          pos.y = surfY + 1.28
          this.agl = 0
          this.vspeed = 0
          this.pitch += (0.02 - this.pitch) * pitchK
          this.bank -= Math.sin(this.bank) * h * 4
          const friction = surfRoad ? 0.35 : 1.6
          const accel =
            7.5 * this.throttle * (1 - v / 160) -
            0.0004 * v * v -
            friction -
            (brake ? (surfRoad ? 4.5 : 2.5) : 0)
          g.speed = clamp(v + accel * h, 0, 108)
          if (g.speed < 0.4 && this.throttle < 0.05) g.speed = 0
          const steer = rollIn + rudder
          g.yaw = wrap(g.yaw + steer * clamp(g.speed / 12, 0, 1) * 0.55 * h)
          pos.x = clamp(pos.x + Math.sin(g.yaw) * g.speed * h, -39980, 39980)
          pos.z = clamp(pos.z - Math.cos(g.yaw) * g.speed * h, -23980, 23980)
          this.surface(g, pos.x + Math.sin(g.yaw) * 3.6, pos.z - Math.cos(g.yaw) * 3.6)
          if (this.surfY > pos.y - 0.4 && g.speed > 6) this.crash(g, 'terrain', 0.9)
          if (this.buildingHit(g, pos.x + Math.sin(g.yaw) * 3.6, pos.y, pos.z - Math.cos(g.yaw) * 3.6))
            this.crash(g, g.speed > 12 ? 'building' : 'terrain', g.speed > 12 ? 1 : 0.7)
          if (g.speed > 28 && pitchIn > 0.35 && this.state === 'ground') {
            this.state = 'air'
            this.climb = 0.14
            this.pitch = 0.18
            pos.y += 0.3
          }
        }
      } else {
        // Crashed or ditched: slide, settle, controls dead.
        g.speed *= slideK
        if (g.speed < 0.3) g.speed = 0
        if (g.helicopter) this.retainSpeed(g.speed ? slideK : 0)
        const vx = g.helicopter ? this.helicopterVx : Math.sin(g.yaw) * g.speed
        const vz = g.helicopter ? this.helicopterVz : -Math.cos(g.yaw) * g.speed
        pos.x = clamp(pos.x + vx * h, -39980, 39980)
        pos.z = clamp(pos.z + vz * h, -23980, 23980)
        this.surface(g, pos.x, pos.z)
        const restY = this.state === 'ditched' ? 0.45 : this.surfY + 0.75
        pos.y += (restY - pos.y) * restK
        const restBank = this.state === 'ditched' ? 0.12 : (this.bank < 0 ? -1 : 1) * 1.05
        this.bank += (restBank - this.bank) * settleK
        this.pitch += (-0.1 - this.pitch) * settleK
        this.climb = 0
        this.vspeed = 0
        this.throttle = 0
        this.emitAcc += h
        if (this.state === 'crashed' && this.emitAcc > 0.12) {
          this.emitAcc = 0
          this.emit(g, 3, false, 2)
          this.emit(g, 1, true, 1.5)
        }
      }
    }
    if (this.health < 60 && this.state === 'air') {
      this.emitAcc += dt
      if (this.emitAcc > 0.08) {
        this.emitAcc = 0
        this.emit(g, 2, false, 1)
      }
    }
    this.updateSmoke(dt)
    this.warning =
      this.state === 'crashed'
        ? 'CRASHED — R RECOVER · P ROAD'
        : this.state === 'ditched'
          ? 'DITCHED — R RECOVER · P ROAD'
          : this.stall > 0.45
            ? 'STALL'
            : this.state === 'air' && this.agl < 80 && this.vspeed < -10
              ? 'PULL UP'
              : g.speed > 92
                ? 'OVERSPEED'
                : this.health < 60
                  ? 'ENGINE SMOKING'
                  : ''
    const buffet = this.stall * 0.03 * Math.sin(this.time * 37)
    plane.position.copy(pos)
    plane.rotation.set(this.pitch, -g.yaw, -this.bank + buffet, 'YXZ')
    const rearView = rear || this.view === 'rear'
    plane.visible = this.view !== 'nose' || rearView || this.state === 'crashed'
    const engineOn = this.state === 'air' || this.state === 'ground'
    if ('rotor' in model) {
      if (engineOn) {
        const spin = (40 - this.throttle * 1.6) * dt
        model.rotor.rotation.y += spin
        model.antiTorque.rotation.x -= spin * 4.3
      }
    } else {
      const { prop, disc, aileronL, aileronR, elevator, rudderPivot } = model
      prop.rotation.z += dt * (engineOn ? 6 + 55 * this.throttle : 0)
      prop.visible = !engineOn || this.throttle < 0.25
      ;(disc.material as T.MeshBasicMaterial).opacity = engineOn
        ? clamp(this.throttle * 0.22 + g.speed / 91 * 0.06, 0, 0.3)
        : 0
      aileronL.rotation.x = -rollIn * 0.45
      aileronR.rotation.x = rollIn * 0.45
      elevator.rotation.x = -pitchIn * 0.5
      rudderPivot.rotation.y = rudder * 0.4
    }
    this.audio.update(this.throttle, g.speed, this.stall, this.state, true, g.helicopter)
    this.hold -= dt
    if (this.hold <= 0 && !p.pointers.size) {
      g.look *= 1 - (1 - Math.exp(-dt * 3))
      g.pitch *= 1 - (1 - Math.exp(-dt * 3))
    }
    // GTA chase camera: heading lag, vertical lag, look-at, partial roll.
    // Show the tail in profile at hover, then centre the chase view in flight.
    const offset = g.helicopter && this.view === 'chase' ? .38 * (1 - clamp(g.speed / 24, 0, 1)) : 0
    const targetYaw = g.yaw + (rearView ? Math.PI : offset)
    if (rearView || dt === 0) this.camYaw = targetYaw
    else this.camYaw += wrap(targetYaw - this.camYaw) * (1 - Math.exp(-dt * 2.2))
    const yaw = this.camYaw + g.look
    const tilt = clamp(g.pitch + 0.295 - this.climb * 0.5, -1.18, 1.42)
    this.shake *= Math.exp(-dt * 6)
    if (this.stall > 0.4 && this.state === 'air') this.shake = Math.max(this.shake, 0.3)
    if (plane.visible) {
      const r =
        (this.state === 'crashed' ? Math.max(this.range, 24) : this.range) *
        Math.max(1, 0.93 / camera.aspect)
      const desired = this.camDesired.set(
        pos.x - Math.sin(yaw) * r * Math.cos(tilt),
        pos.y + r * Math.sin(tilt),
        pos.z + Math.cos(yaw) * r * Math.cos(tilt),
      )
      if (dt === 0) this.camPos.copy(desired)
      else {
        const kh = 1 - Math.exp(-dt * 5),
          kv = 1 - Math.exp(-dt * 2.8)
        this.camPos.x += (desired.x - this.camPos.x) * kh
        this.camPos.z += (desired.z - this.camPos.z) * kh
        this.camPos.y += (desired.y - this.camPos.y) * kv
      }
      const floorY = city.ground(this.camPos.x, this.camPos.z) + 2.5
      if (this.camPos.y < floorY) this.camPos.y = floorY
      camera.position.copy(this.camPos)
      const aim = g.helicopter ? yaw : g.yaw
      camera.lookAt(
        pos.x + Math.sin(aim) * 6,
        pos.y + 1.2,
        pos.z - Math.cos(aim) * 6,
      )
      camera.rotateZ(-this.bank * 0.22)
    } else {
      camera.position.copy(pos)
      camera.rotation.set(this.pitch - 0.105 - g.pitch, -yaw, -this.bank * 0.65, 'YXZ')
    }
    if (this.shake > 0.01 && !this.shakeSuppressed && this.cameraShakeScale > 0) {
      const amp = this.shake * this.cameraShakeScale
      camera.rotateX(amp * 0.02 * Math.sin(this.time * 47))
      camera.rotateZ(amp * 0.016 * Math.sin(this.time * 39 + 1.7))
    }
    const fovTarget =
      this.state === 'crashed'
        ? 50
        : 62 + clamp((g.speed - 31) / 60, 0, 1) * 14 + clamp(-this.vspeed / 25, 0, 1) * 6
    this.fov += (fovTarget - this.fov) * (dt === 0 ? 1 : 1 - Math.exp(-dt * 2.5))
    // Guard on the camera's actual fov/near, not a cached copy: ground
    // rewrites both on the same camera between flights.
    if (Math.abs(this.fov - camera.fov) > 0.01 || camera.near !== 1) {
      camera.fov = this.fov
      camera.near = 1
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld()
    p.view.x = pos.x
    p.view.y = pos.y
    p.view.z = pos.z
    p.view.distance = pos.y
    p.view.bearing = yaw * (180 / Math.PI)
    p.view.tilt = tilt * (180 / Math.PI)
    const aircraft = g.helicopter ? 'Helicopter' : 'Cessna 172'
    g.street =
      this.state === 'crashed'
        ? 'CRASHED — R recover · P road'
        : this.state === 'ditched'
          ? 'DITCHED — R recover · P road'
          : this.state === 'ground'
            ? aircraft + ' · ground'
            : this.turning
              ? 'Returning to Rio'
              : aircraft
    g.streetText()
  }
}
