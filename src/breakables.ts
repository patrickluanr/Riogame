import * as T from 'three'
import type { Avenue } from './avenue'
import type { PropPart } from './packets'
import { body, carBody, boxContact, circleContact, type Body, type Contact } from './collision'
import { Bucket } from './surface'
import type { XYZ } from './mesh'
import {
  BREAKABLE_SPECS,
  applyDamage,
  bendAngle,
  debrisParams,
  fallDirection,
  fallStateAt,
  impactSeverity,
  seededUnit,
  sparkParams,
  type BreakableKind,
} from './breakableMath'

export interface BreakEvent {
  kind: BreakableKind
  x: number
  y: number
  z: number
  speed: number
  ratio: number
  electrified: boolean
  broke: boolean
}

type Source = NonNullable<Avenue['propMesh']>
type Prop = {
  part: PropPart
  key: string
  circles: XYZ[]
  bodies: Body[]
}
type Replacement = {
  mesh: T.Mesh
  disabled:
    | {
        prop: Prop
        indices: Uint32Array
      }
    | undefined
}
type Damage = {
  kind: BreakableKind
  x: number
  y: number
  z: number
  amount: number
  broken: boolean
  at: number
  lastHit: number
  yaw: number
  speed: number
  travel: number
  arcUntil: number
  arcNext: number
  wreck?: Body
  replacement?: Replacement
}

const disabledOffset = 1_000_000
const axis = new T.Vector3()
const point = new T.Vector3()
const kindKey = ({ kind, x, z }: PropPart) => `${kind}:${Math.round(x * 10)}:${Math.round(z * 10)}`

export class Breakables {
  readonly group = new T.Group()
  onBreak?: (event: BreakEvent) => void
  private readonly avenue: Avenue
  private readonly contact: Contact = { x: 0, z: 0 }
  private source?: Source
  private grid = new Bucket<Prop>(8)
  private props: Prop[] = []
  private damage = new Map<string, Damage>()
  private clock = 0
  private brokenTotal = 0
  private bentTotal = 0
  private points: T.Points
  private pPos = new Float32Array(512 * 3)
  private pCol = new Float32Array(512 * 3)
  private pVel = new Float32Array(512 * 3)
  private pLife = new Float32Array(512)
  private pCursor = 0
  private sparkSeed = 1

  constructor(avenue: Avenue) {
    this.avenue = avenue
    this.group.name = 'breakables'
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.BufferAttribute(this.pPos, 3))
    geo.setAttribute('color', new T.BufferAttribute(this.pCol, 3))
    this.points = new T.Points(
      geo,
      new T.PointsMaterial({
        size: 0.09,
        vertexColors: true,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        blending: T.AdditiveBlending,
      }),
    )
    this.points.frustumCulled = false
    this.group.add(this.points)
    for (let i = 0; i < 512; i++) this.pPos[i * 3 + 1] = -9999
    avenue.onPropsChanged = () => this.sync()
  }

  get telemetry() {
    const byKind: Partial<Record<BreakableKind, number>> = {}
    for (const { part } of this.props) byKind[part.kind] = (byKind[part.kind] ?? 0) + 1
    const damage = [...this.damage.values()]
    const broken = damage.filter((d) => d.broken)
    const live = broken.flatMap((d) => d.replacement?.disabled?.prop ?? [])
    return {
      registered: this.props.length,
      byKind,
      broken: broken.length,
      bent: damage.length - broken.length,
      brokenTotal: this.brokenTotal,
      bentTotal: this.bentTotal,
      disabledCircles: live.reduce((n, p) => n + p.circles.length, 0),
      disabledBodies: live.reduce((n, p) => n + p.bodies.length, 0),
      unmatchedBroken: broken.length - live.length,
      copiesActive: damage.filter((d) => d.replacement?.mesh.visible).length,
      hideOriginals: !!this.source,
      discardSlots: 0,
      discardOverflow: 0,
      materialFailed: false,
      materialError: '',
    }
  }

  private sync() {
    const source = this.avenue.propMesh
    if (source === this.source) return
    this.source = source
    this.grid = new Bucket(8)
    this.props = []
    for (const d of this.damage.values()) if (d.replacement) d.replacement.disabled = undefined
    if (!source) return
    for (const part of source.parts) {
      const prop: Prop = {
        part,
        key: kindKey(part),
        circles: this.avenue.fixed.slice(...part.circles),
        bodies: this.avenue.bodies.slice(...part.bodies),
      }
      this.props.push(prop)
      let reach = 3
      for (const [x, z, r] of prop.circles)
        reach = Math.max(reach, 3 + Math.hypot(part.x - x, part.z - z) + r)
      for (const b of prop.bodies)
        reach = Math.max(
          reach,
          3 + Math.hypot(part.x - b.x, part.z - b.z) + Math.hypot(b.halfWidth, b.halfLength),
        )
      this.grid.add(prop, part.x - reach, part.z - reach, part.x + reach, part.z + reach)
      const d = this.damage.get(prop.key)
      if (d?.replacement) this.hide(prop, d.replacement, d.broken, source)
    }
  }

  private copy(prop: Prop, source: Source): Replacement {
    const { packet } = source
    const { x, y, z, vertex, vertices, faces } = prop.part
    const end = vertex + vertices
    const positions = packet.p.slice(3 * vertex, 3 * end)
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] -= x
      positions[i + 1] -= y
      positions[i + 2] -= z
    }
    const indices = new Uint32Array(faces.length * 3)
    for (const [i, face] of faces.entries())
      for (let j = 0; j < 3; j++) indices[i * 3 + j] = packet.ix[face + j] - vertex
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.BufferAttribute(positions, 3))
    geo.setAttribute('tint', new T.BufferAttribute(packet.rgb.slice(3 * vertex, 3 * end), 3, true))
    geo.setAttribute('uv', new T.BufferAttribute(packet.uv.slice(2 * vertex, 2 * end), 2))
    geo.setAttribute('fx', new T.BufferAttribute(packet.fx.slice(2 * vertex, 2 * end), 2))
    geo.setIndex(new T.BufferAttribute(indices, 1))
    geo.computeBoundingBox()
    const mesh = new T.Mesh(geo, this.avenue.material)
    mesh.position.set(x, y, z)
    this.group.add(mesh)
    return { mesh, disabled: undefined }
  }

  private hide(prop: Prop, copy: Replacement, broken: boolean, source: Source) {
    if (copy.disabled?.prop !== prop) {
      const { faces } = prop.part
      const saved = new Uint32Array(faces.length * 2)
      const { ix } = source.packet
      for (const [i, face] of faces.entries()) {
        saved[i * 2] = ix[face + 1]
        saved[i * 2 + 1] = ix[face + 2]
        ix[face + 1] = ix[face + 2] = ix[face]
      }
      source.index.needsUpdate = true
      copy.disabled = { prop, indices: saved }
    }
    if (!broken || prop.circles[0]?.[0] >= disabledOffset / 2 || prop.bodies[0]?.x >= disabledOffset / 2)
      return
    // Keep the indexed fixtures at their original identities for repair.
    for (const circle of prop.circles) circle[0] += disabledOffset
    for (const b of prop.bodies) b.x += disabledOffset
  }

  impact(
    x: number,
    z: number,
    yaw: number,
    speed: number,
    plane: boolean,
    height = 0,
    vx = Math.sin(yaw) * speed,
    vz = -Math.cos(yaw) * speed,
  ): number {
    const source = this.avenue.propMesh
    if (!source || Math.abs(speed) < 0.5) return 1
    if (source !== this.source) this.sync()
    const hull = carBody(x, z, yaw)
    let retention = 1
    const contact = this.contact
    for (const prop of this.grid.near(x, z)) {
      const { part, key } = prop
      const spec = BREAKABLE_SPECS[part.kind]
      const existing = this.damage.get(key)
      if (existing?.broken || (existing && this.clock - existing.lastHit < 0.4)) continue
      if (plane ? height > spec.height + 1 : Math.abs(height - part.y) > 1.7) continue
      let normalSpeed = 0
      for (const [u, v, r] of prop.circles)
        if (circleContact(hull, u, v, r, contact))
          normalSpeed = Math.max(normalSpeed, -vx * contact.x - vz * contact.z)
      for (const b of prop.bodies)
        if (boxContact(hull, b, contact))
          normalSpeed = Math.max(normalSpeed, -vx * contact.x - vz * contact.z)
      if (normalSpeed < 0.35) continue
      const hit = impactSeverity(part.kind, normalSpeed, 1, existing?.amount)
      const applied = applyDamage(existing?.amount ?? 0, hit)
      const d: Damage = existing ?? {
        kind: part.kind,
        x: part.x,
        y: part.y,
        z: part.z,
        amount: 0,
        broken: false,
        at: this.clock,
        lastHit: this.clock,
        yaw,
        speed: 0,
        travel: 0,
        arcUntil: 0,
        arcNext: 0,
      }
      d.amount = applied.damage
      d.lastHit = this.clock
      this.damage.set(key, d)
      if (hit.outcome === 'scrape' && !applied.broken) continue
      d.at = this.clock
      d.yaw = fallDirection(vx, vz, yaw)
      d.broken = applied.broken
      d.replacement ??= this.copy(prop, source)
      this.hide(prop, d.replacement, d.broken, source)
      if (d.broken) {
        this.brokenTotal++
        const fraction = spec.mass / (1450 + spec.mass)
        // Dissipate only the incoming normal component of the impact.
        retention = Math.min(
          retention,
          plane ? 0.92 : 1 - (Math.min(0.69, 0.038 + 1.6 * fraction) * normalSpeed) / Math.abs(speed),
        )
        const seed = Math.round(d.x * 31 + d.z * 177)
        const sparks = sparkParams(d.kind, hit.ratio, seed)
        if (sparks.count)
          this.burst(
            d.x,
            d.y + Math.min(2.2, spec.height * 0.4),
            d.z,
            sparks.count,
            sparks.speed,
            sparks.life,
            d.yaw,
            true,
          )
        d.arcUntil = this.clock + sparks.arcSeconds
        d.arcNext = this.clock + 0.4
        const debris = debrisParams(d.kind, hit.ratio, seed)
        d.travel = debris.travel
        d.speed = debris.launchSpeed
        if (debris.count) this.burst(d.x, d.y + 0.5, d.z, debris.count, 2.4, 0.7, d.yaw, false)
      } else this.bentTotal++
      this.onBreak?.({
        kind: d.kind,
        x: d.x,
        y: d.y,
        z: d.z,
        speed: normalSpeed,
        ratio: hit.ratio,
        electrified: spec.electrified,
        broke: d.broken,
      })
    }
    return retention
  }

  private repair(d: Damage) {
    if (d.wreck) this.avenue.wrecks.delete(d.wreck)
    const copy = d.replacement
    if (!copy) return
    const disabled = copy.disabled
    if (disabled && this.source) {
      const { prop, indices } = disabled
      const { ix } = this.source.packet
      for (const [i, face] of prop.part.faces.entries()) {
        ix[face + 1] = indices[i * 2]
        ix[face + 2] = indices[i * 2 + 1]
      }
      this.source.index.needsUpdate = true
      if (d.broken) {
        for (const circle of prop.circles) circle[0] -= disabledOffset
        for (const b of prop.bodies) b.x -= disabledOffset
      }
    }
    this.group.remove(copy.mesh)
    copy.mesh.geometry.dispose()
  }

  private pose(d: Damage, age: number, nearby: boolean) {
    const mesh = d.replacement?.mesh
    if (!mesh) return false
    mesh.visible = nearby
    if (!nearby) {
      if (d.wreck) this.avenue.wrecks.delete(d.wreck)
      d.wreck = undefined
      return false
    }
    if (d.wreck) return false
    const fall = d.broken ? fallStateAt(d.kind, age) : undefined
    const fx = Math.sin(d.yaw),
      fz = -Math.cos(d.yaw)
    const t = Math.min(1, age / 0.75)
    const offset = d.travel * t * (2 - t)
    const x = d.x + fx * offset,
      z = d.z + fz * offset
    const ground = offset ? this.avenue.locate(x, z, false, d.y).ground : d.y
    mesh.position.set(x, ground + Math.max(0, Math.min(3.2, d.speed * 0.37) * t * (1 - t)), z)
    mesh.quaternion.setFromAxisAngle(axis.set(fz, 0, -fx), fall?.angle ?? bendAngle(d.kind, d.amount))
    // Allow the initial impact to clear the standing footprint. The grounded
    // wreck gets a new collider from the posed mesh, so it can be hit again.
    if (fall?.settled && t === 1 && !d.wreck) {
      const bounds = mesh.geometry.boundingBox!
      let minAlong = Infinity,
        maxAlong = -Infinity,
        minSide = Infinity,
        maxSide = -Infinity
      let lowest = Infinity
      for (const u of [bounds.min.x, bounds.max.x])
        for (const h of [bounds.min.y, bounds.max.y])
          for (const v of [bounds.min.z, bounds.max.z]) {
            point.set(u, h, v).applyQuaternion(mesh.quaternion)
            const along = point.x * fx + point.z * fz
            const side = point.x * -fz + point.z * fx
            minAlong = Math.min(minAlong, along)
            maxAlong = Math.max(maxAlong, along)
            minSide = Math.min(minSide, side)
            maxSide = Math.max(maxSide, side)
          }
      const along = (maxAlong + minAlong) / 2,
        side = (maxSide + minSide) / 2
      d.wreck = body(
        x + fx * along - fz * side,
        z + fz * along + fx * side,
        d.yaw,
        (maxSide - minSide) / 2,
        (maxAlong - minAlong) / 2,
      )
      // Use actual vertices for ground clearance. A bounding-box corner
      // may be several metres from the surface of a bent street lamp.
      const positions = mesh.geometry.getAttribute('position')
      for (let i = 0; i < positions.count; i++)
        lowest = Math.min(lowest, point.fromBufferAttribute(positions, i).applyQuaternion(mesh.quaternion).y)
      mesh.position.y += Math.max(0, -lowest)
      this.avenue.wrecks.set(d.wreck, ground)
      return true
    }
    return !!fall && (!fall.settled || t < 1)
  }

  private burst(
    x: number,
    y: number,
    z: number,
    count: number,
    speed: number,
    life: number,
    fallYaw: number,
    hot: boolean,
  ) {
    for (let n = 0; n < count; n++) {
      const i = this.pCursor
      this.pCursor = (this.pCursor + 1) % 512
      const seed = this.sparkSeed++
      const a = fallYaw + (seededUnit(seed, 1) - 0.5) * 2.4
      const up = 0.4 + seededUnit(seed, 2) * 1.1
      const v = speed * (0.35 + seededUnit(seed, 3) * 0.9)
      this.pPos.set([x, y, z], i * 3)
      this.pVel.set([Math.sin(a) * v, up * v * 0.7, -Math.cos(a) * v], i * 3)
      if (hot) this.pCol.set([1, 0.72 + seededUnit(seed, 4) * 0.28, 0.25], i * 3)
      else this.pCol.set([0.45, 0.42, 0.38], i * 3)
      this.pLife[i] = life * (0.5 + seededUnit(seed, 5) * 0.8)
    }
  }

  update(dt: number, cx: number, cz: number): boolean {
    this.clock += dt
    this.sync()
    let active = false
    for (const [key, d] of this.damage) {
      const spec = BREAKABLE_SPECS[d.kind]
      const age = this.clock - d.at
      const distance = Math.hypot(d.x - cx, d.z - cz)
      if (age > (d.broken ? spec.repairSeconds : 120) && distance > 8) {
        this.repair(d)
        this.damage.delete(key)
        active = true
        continue
      }
      active = this.pose(d, age, distance < 240) || active
      if (distance < 90 && d.broken && this.clock < d.arcUntil && this.clock >= d.arcNext) {
        d.arcNext = this.clock + 0.45 + seededUnit(this.sparkSeed, 9) * 0.55
        const t = Math.min(1, age / 2)
        this.burst(
          d.x + Math.sin(d.yaw) * spec.height * 0.8 * t,
          d.y + 0.4,
          d.z - Math.cos(d.yaw) * spec.height * 0.8 * t,
          14,
          3.4,
          0.45,
          d.yaw,
          true,
        )
      }
    }
    // Particles.
    let anyLife = false
    for (let i = 0; i < 512; i++) {
      if (this.pLife[i] <= 0) continue
      anyLife = true
      this.pLife[i] -= dt
      if (this.pLife[i] <= 0) {
        this.pPos[i * 3 + 1] = -9999
        continue
      }
      this.pVel[i * 3 + 1] -= 9.81 * dt
      this.pPos[i * 3] += this.pVel[i * 3] * dt
      this.pPos[i * 3 + 1] += this.pVel[i * 3 + 1] * dt
      this.pPos[i * 3 + 2] += this.pVel[i * 3 + 2] * dt
    }
    if (anyLife) {
      const attr = this.points.geometry.getAttribute('position') as T.BufferAttribute
      attr.needsUpdate = true
      const col = this.points.geometry.getAttribute('color') as T.BufferAttribute
      col.needsUpdate = true
      active = true
    }
    return active
  }
}
