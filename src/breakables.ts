// Breakable street props: electrical/utility poles first, then lamp and
// signal posts, sign posts, hydrants, benches, bins and bollards.
//
// How the originals work (inspected, not assumed): furniture.ts /
// utilities.ts bake every prop into one merged Batch that packets() turns
// into a handful of draw-range meshes sharing avenue.material — there is
// no per-prop instance to scale to zero. Collision is a flat list of
// circles (avenue.fixed: [x, z, radius], radius fingerprinting the prop
// kind) plus rotated bodies (avenue.bodies: benches, shelters, parked
// cars). So this module:
//   * builds its registry from those live lists (+ avenue.amenities for
//     hydrants/benches/bins and avenue.lights for lamp heads) each time
//     the street tile swaps;
//   * hides a broken original with a cloned props material whose fragment
//     shader discards fragments inside a capsule around the prop (the
//     Batch positions are world-space, and the physical shader already
//     exposes world position as varying P);
//   * animates a pooled falling copy (same Batch/furniture geometry) and
//     a stump, with spark/debris points;
//   * removes collision by disabling EVERY fixed circle / body at the
//     broken prop's footprint (amenity benches/hydrants register several
//     circles; benches register a body; duplicate registrations share a
//     spot). Zeroing a radius is NOT enough: touches()/open() still
//     collide with the dimensionless point, so disabled fixtures are
//     moved far away (and zeroed) and restored verbatim on repair.
//     Broken state carries its own position/top snapshot, independent of
//     registry classification, and an authoritative sweep re-disables
//     whatever a tile rebuild re-created at that spot — classification
//     flips (lamp<->signal), registry caps and stale prop pointers can
//     no longer resurrect a standing hitbox or the original visual.
// Pure thresholds/curves live in breakableMath.ts. Deterministic: seeded
// hashes only, no unseeded randomness.
import * as T from 'three'
import type { Avenue } from './avenue'
import { Batch } from './mesh'
import { bench, bin, bollard, kiosk, lamp, planter, shelter } from './furniture'
import { carBody, overlaps, parkedScale, touches, trafficScale, type Body } from './collision'
import { promenade, walkWidth, waterfront, type Strip } from './surface'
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
  /** Impact speed m/s and ratio over the break threshold. */
  speed: number
  ratio: number
  electrified: boolean
  /** True when the prop broke; false for a bend/scrape that still sounds. */
  broke: boolean
}

interface Prop {
  id: string
  kind: BreakableKind
  x: number
  y: number
  z: number
  /** Heading of the drawn prop (lamp arm / bench length), radians. */
  heading: number
  /** Live collision fixtures claimed for this prop (may be several). */
  fixedList: [number, number, number][]
  bodyList: Body[]
  /** Discard capsule top (lamp head / signal arm end / bench end). */
  topX: number
  topY: number
  topZ: number
  discardRadius: number
  seed: number
}

interface DisabledFixture {
  fixed?: [number, number, number]
  body?: Body
  x: number
  z: number
  radius: number
  halfWidth: number
  halfLength: number
}

interface Damage {
  damage: number
  broken: boolean
  /** Snapshot independent of registry/classification (survives rebuilds
   *  where the prop is capped out or reclassified under another kind). */
  kind: BreakableKind
  x: number
  y: number
  z: number
  heading: number
  topX: number
  topY: number
  topZ: number
  discardRadius: number
  seed: number
  disabled: DisabledFixture[]
  /** Session clock seconds when it broke / was last bent. */
  at: number
  fallYaw: number
  ratio: number
  prop?: Prop
  copy?: Copy
  arcUntil: number
  arcNext: number
  /** Last processed hit (session clock); substep repeats are ignored. */
  lastHit: number
}

interface Copy {
  group: T.Group
  inner: T.Group
  kind: BreakableKind
  busy: boolean
}

const MAX_ACTIVE = 24
const REGISTRY_RANGE = 270
const CELL = 8
// Disabled fixtures are parked this far away: radius 0 alone still
// collides as a point in touches()/StreetMap.open().
const DISABLED_OFFSET = 1_000_000

// Speed retained after smashing through each kind (damage-ish slowdown).
const RETENTION: Record<BreakableKind, number> = {
  electricPole: 0.42,
  lampPost: 0.6,
  signalPost: 0.64,
  signPost: 0.9,
  hydrant: 0.8,
  bench: 0.84,
  trashBin: 0.95,
  bollard: 0.78,
  busShelter: 0.55,
  planter: 0.8,
  trafficCone: 0.97,
  mailbox: 0.85,
  bikeRack: 0.82,
  fence: 0.88,
  kiosk: 0.45,
  gymBar: 0.7,
  phoneBooth: 0.6,
  newspaperBox: 0.9,
}

const poseAxis = new T.Vector3()
const idOf = (kind: BreakableKind, x: number, z: number) =>
  `${kind}:${Math.round(x * 10)}:${Math.round(z * 10)}`

// Classification flips on tile rebuild: a lamp whose head is not found
// this time registers as signal/bollard (radii 0.14/0.16/0.17 overlap).
// Only these kinds may rebind damage by proximity; any other neighbour
// within reach is a different prop and must not steal the damage (or
// its discard capsule / disabled fixtures).
const FLIP_GROUP: ReadonlySet<BreakableKind> = new Set(['lampPost', 'signalPost', 'bollard'])
const kindCompatible = (a: BreakableKind, b: BreakableKind) =>
  a === b || (FLIP_GROUP.has(a) && FLIP_GROUP.has(b))

// Exact fixture fingerprints per kind: [circle radius, max centre offset]
// from the register() calls in streetscape/utilities/espacos. The
// disable sweep uses these so it re-disables a rebuilt prop's own
// fixtures (incl. the kiosk r=2.45 and bike-rack r=1.0 circles, which
// escaped the old spec.radius-based filter) without parking neighbours.
const FIXTURE_FINGERPRINTS: Partial<Record<BreakableKind, [number, number][]>> = {
  electricPole: [[0.149, 0.35]],
  lampPost: [[0.14, 0.35], [0.16, 0.35], [0.17, 0.35]],
  signalPost: [[0.17, 0.35]],
  signPost: [[0.076, 0.35], [0.109, 0.35]],
  hydrant: [[0.22, 0.45]],
  bench: [[0.38, 0.85]],
  trashBin: [[0.27, 0.35], [0.26, 0.35], [0.21, 0.35]],
  bollard: [[0.16, 0.35], [0.21, 0.35]],
  planter: [[0.46, 0.35]],
  mailbox: [[0.32, 0.35]],
  bikeRack: [[0.52, 0.75], [1.0, 1.65]],
  kiosk: [[2.45, 0.35]],
  gymBar: [[0.62, 0.95]],
  phoneBooth: [[0.51, 0.35]],
}

// Parked/traffic car templates (collision.carBody): halfWidth
// 0.93/0.974*0.94, halfLength 2.265*scale (1.959 and 2.032 included).
// The body sweep must never park a car that happens to stand near a
// broken large prop.
const isCarBody = (b: Body) =>
  [0.93 * 0.94, 0.974 * 0.94].some((hw) => Math.abs(b.halfWidth - hw) < 0.01) &&
  [...parkedScale, ...trafficScale].some(
    (scale) => Math.abs(b.halfLength - 2.265 * scale) < 0.01,
  )

/**
 * Classify a procedural bin/bollard collision circle by reconstructing
 * the deterministic furnish pattern in streetscape.ts against EVERY
 * strip, not locate().nearest: locate(car=true) skips tier<0 strips, so
 * the promenade (tier -2, r=0.26 bins) is never "nearest", and on dual
 * carriageways the opposite carriageway (inside = score bonus) steals
 * curbside bins (r=0.21) from their owning strip. Exact formulas:
 * furnish(step, offset) places at global station i*step+offset, local
 * d = station - s.offset, point at(s, d, lateral) =
 * [a + dx*d - dz*lateral, b + dz*d + dx*lateral]; inverse below.
 *   promenade bin: furnish(42, 10), bench lateral -2.54, bin +1.7 m
 *     along => station 42i + 11.7, lateral -2.54, r 0.26.
 *   curbside: furnish(waterfront ? 31 : 49, 17), side = one ? 1 :
 *     i odd ? -1 : 1, lateral side*(width/2 + 0.63), r 0.21;
 *     i%3==1 bin, i%3==2 bollard (i%3==0 planter, r 0.46).
 * Trees share these radii (0.235*size) but never the pattern: curbside
 * trees sit at width/2 + 1.02, promenade trees at lateral 2.85/-3.04,
 * both >0.39 m from the bin/bollard lateral, far outside tolerance.
 */
export function classifyFurnishCircle(
  x: number,
  z: number,
  r: number,
  profiles: readonly Strip[],
): 'trashBin' | 'bollard' | 'planter' | undefined {
  const promenadeBin = Math.abs(r - 0.26) < 0.0015
  const planterCircle = Math.abs(r - 0.46) < 0.0015
  if (!promenadeBin && !planterCircle && Math.abs(r - 0.21) >= 0.0015) return undefined
  let best: 'trashBin' | 'bollard' | 'planter' | undefined
  let bestError = Infinity
  for (const s of profiles) {
    if (promenadeBin ? !promenade(s) : s.road.kind !== 0 || !walkWidth(s)) continue
    const d = (x - s.a) * s.dx + (z - s.b) * s.dz
    if (d < -0.08 || d > s.length + 0.08) continue
    const lateral = (z - s.b) * s.dx - (x - s.a) * s.dz
    const station = s.offset + d
    let kind: 'trashBin' | 'bollard' | 'planter'
    let stationError: number
    let lateralError: number
    if (promenadeBin) {
      const i = Math.round((station - 11.7) / 42)
      stationError = Math.abs(station - (i * 42 + 11.7))
      lateralError = Math.abs(lateral + 2.54)
      kind = 'trashBin'
    } else {
      const step = waterfront(s) ? 31 : 49
      const i = Math.round((station - 17) / step)
      if (i < 0 || (planterCircle ? i % 3 !== 0 : i % 3 === 0)) continue
      const side = s.road.one ? 1 : i % 2 ? -1 : 1
      if (!walkWidth(s, side)) continue
      stationError = Math.abs(station - (i * step + 17))
      lateralError = Math.abs(lateral - side * (s.road.width / 2 + 0.63))
      kind = planterCircle ? 'planter' : i % 3 === 1 ? 'trashBin' : 'bollard'
    }
    if (stationError >= 0.08 || lateralError >= 0.08) continue
    const error = stationError + lateralError
    if (error < bestError) {
      bestError = error
      best = kind
    }
  }
  return best
}

function geometryFor(kind: BreakableKind): T.BufferGeometry {
  const b = new Batch()
  switch (kind) {
    case 'electricPole': {
      // Mirror utilities.hardware(): concrete pole, crossarm, insulators,
      // transformer can on some seeds (drawn always; close enough at speed).
      b.bar([0, -0.4, 0], [0, 9.43, 0], 0.138, 0xb6b3a8, 48)
      b.box(0, 9.02, 0, 1.55, 0.105, 0.142, 0x625347, 0, 5)
      for (const l of [-0.64, 0, 0.64]) b.box(l, 9.18, 0, 0.094, 0.29, 0.096, 0x424943)
      for (const h of [6.4, 7.15]) b.box(0, h, 0, 0.43, 0.102, 0.28, 0x404544)
      b.box(0, 6.01, -0.21, 0.262, 0.47, 0.392, 0x333333)
      b.bar([0.44, 7.72, 0], [0.44, 8.52, 0], 0.303, 0x848f90, 3)
      b.box(0.13, 1.89, 0, 0.077, 0.31, 0.157, 0xc4b368)
      break
    }
    case 'lampPost':
      lamp(b, 0, 0, 0, 0)
      break
    case 'signalPost':
      lamp(b, 0, 0, 0, 0, true, 0, 1)
      break
    case 'signPost':
      b.bar([0, -0.2, 0], [0, 2.67, 0], 0.038, 0x969891, 3)
      b.box(0, 2.53, 0.05, 0.77, 0.77, 0.04, 0xd8d5cc, 0, 3)
      b.box(0, 2.53, 0.08, 0.62, 0.62, 0.02, 0xb03a2e)
      break
    case 'hydrant': {
      const red = 0xc43829
      b.bar([0, -0.16, 0], [0, 0.78, 0], 0.108, red, 3)
      b.bar([0, 0.06, 0], [0, 0.14, 0], 0.16, 0x2c3335, 3)
      b.bar([-0.235, 0.48, 0], [0.235, 0.48, 0], 0.079, red, 3)
      b.sphere(0, 0.78, 0, 0.147, 0.09, 0.147, 0xd2482d, 3)
      b.box(0, 0.86, 0, 0.094, 0.112, 0.094, 0xb9bfbc, 0, 3)
      break
    }
    case 'bench':
      bench(b, 0, 0, 0, 0)
      break
    case 'trashBin':
      bin(b, 0, 0, 0)
      break
    case 'bollard':
      bollard(b, 0, 0, 0)
      break
    case 'busShelter':
      shelter(b, 0, 0, 0, 0, 1)
      break
    case 'planter':
      planter(b, 0, 0, 0, 0)
      break
    case 'kiosk':
      kiosk(b, 0, 0, 0, 0, 0x168188)
      break
    case 'trafficCone': {
      b.box(0, 0.03, 0, 0.36, 0.06, 0.36, 0xd94f16)
      b.bar([0, 0.02, 0], [0, 0.72, 0], 0.16, 0xe85d1a, 3)
      b.bar([0, 0.3, 0], [0, 0.48, 0], 0.105, 0xf2f0e6, 3)
      break
    }
    case 'mailbox':
      // Survey post_box replica (streetscape 'post'): yellow box on a post.
      b.box(0, 0.43, 0, 0.12, 0.96, 0.12, 0x444d50)
      b.box(0, 1.13, 0, 0.58, 0.64, 0.43, 0xe8b326)
      b.box(0, 1.23, 0, 0.43, 0.061, 0.46, 0x1c3953)
      break
    case 'bikeRack': {
      const steel = 0xb9bfbc
      for (const u of [-0.74, 0, 0.74]) {
        for (const v of [-0.39, 0.39]) b.bar([u, -0.1, v], [u, 0.78, v], 0.061, steel, 3)
        b.bar([u, 0.78, -0.39], [u, 0.78, 0.39], 0.061, steel, 3)
      }
      break
    }
    case 'fence': {
      const steel = 0x7d858a
      for (const u of [-0.8, 0, 0.8]) b.bar([u, -0.1, 0], [u, 1.2, 0], 0.07, steel, 3)
      for (const h of [0.35, 0.75, 1.12]) b.bar([-0.85, h, 0], [0.85, h, 0], 0.05, steel, 3)
      break
    }
    case 'gymBar': {
      const teal = 0x1e747e, yellow = 0xf4ae16
      for (let i = -1; i <= 1; i++) {
        b.box(i * 1.26, 0.97 + i * 0.26, 0, 0.109, 2.24 + i * 0.52, 0.109, teal)
        b.box(i * 1.26, 0.14, 0, 0.205, 0.31, 0.205, 0x2c3335)
        if (i !== 1) b.bar([i * 1.26, 2 + i * 0.52, 0], [(i + 1) * 1.26, 2 + i * 0.52, 0], 0.065, yellow, 3)
      }
      for (const v of [-0.43, 0.43]) {
        for (const u of [-1, 1]) b.bar([u, -0.1, v], [u, 0.98, v], 0.065, teal, 3)
        b.bar([-1, 0.98, v], [1, 0.98, v], 0.061, yellow, 3)
      }
      break
    }
    case 'phoneBooth': {
      // Orelhao: post + fibreglass hood (simplified shell).
      b.box(0, 0.85, -0.1, 0.13, 1.98, 0.14, 0x2c3335)
      b.box(0, 1.39, -0.09, 0.31, 0.59, 0.21, 0xb9bfbc)
      b.sphere(0, 1.72, 0.02, 0.46, 0.42, 0.4, 0x358bbc, 3)
      break
    }
    case 'newspaperBox':
      b.box(0, 0.5, 0, 0.55, 1.0, 0.45, 0x2456a6)
      b.box(0, 0.78, 0.24, 0.42, 0.34, 0.03, 0xdfe8ee, 0, 2)
      b.box(0, 1.03, 0, 0.6, 0.06, 0.5, 0x1c3953)
      break
  }
  return b.geo()
}

export class Breakables {
  readonly group = new T.Group()
  onBreak?: (event: BreakEvent) => void
  private props: Prop[] = []
  private grid = new Map<number, Prop[]>()
  private damage = new Map<string, Damage>()
  private copies: Copy[] = []
  private geometries = new Map<BreakableKind, T.BufferGeometry>()
  private clock = 0
  private lastFixed: unknown
  private lastCenter = ''
  private centerX = 0
  private centerZ = 0
  private brokenTotal = 0
  private bentTotal = 0
  // Discard-capsule uniforms shared with the cloned props material.
  private segA = { value: Array.from({ length: MAX_ACTIVE }, () => new T.Vector4(0, -9999, 0, 0)) }
  private segB = { value: Array.from({ length: MAX_ACTIVE }, () => new T.Vector4(0, -9999, 0, 0)) }
  private propsMaterial?: T.ShaderMaterial
  private materialRoot: unknown
  private discardDirty = true
  private discardCenterX = Infinity
  private discardCenterZ = Infinity
  private nearBuf: Prop[] = []
  private sweepScratch: [number, number, number][] = []
  private fixedGrid = new Map<number, [number, number, number][]>()
  private fixedGridSource: unknown
  private materialFailed = false
  private materialError = ''
  // Spark/debris points pool.
  private points: T.Points
  private pPos = new Float32Array(512 * 3)
  private pCol = new Float32Array(512 * 3)
  private pVel = new Float32Array(512 * 3)
  private pLife = new Float32Array(512)
  private pCursor = 0
  private sparkSeed = 1

  constructor(private avenue: Avenue) {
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
  }

  get telemetry() {
    let broken = 0
    let bent = 0
    for (const d of this.damage.values()) {
      if (d.broken) broken++
      else if (d.damage > 0) bent++
    }
    const byKind: Partial<Record<BreakableKind, number>> = {}
    for (const p of this.props) byKind[p.kind] = (byKind[p.kind] ?? 0) + 1
    let disabledCircles = 0
    let disabledBodies = 0
    let unmatched = 0
    for (const d of this.damage.values()) {
      for (const f of d.disabled) {
        if (f.fixed) disabledCircles++
        if (f.body) disabledBodies++
      }
      if (d.broken && !d.prop) unmatched++
    }
    return {
      registered: this.props.length,
      discardSlots: Math.min(MAX_ACTIVE, [...this.damage.values()].filter((d) => d.broken || d.damage >= 0.2).length),
      discardOverflow: Math.max(0, [...this.damage.values()].filter((d) => d.broken || d.damage >= 0.2).length - MAX_ACTIVE),
      disabledCircles,
      disabledBodies,
      unmatchedBroken: unmatched,
      copiesActive: this.copies.filter((c) => c.busy).length,
      byKind,
      broken,
      bent,
      brokenTotal: this.brokenTotal,
      bentTotal: this.bentTotal,
      // Honest: originals only hide once the discard material exists.
      hideOriginals: !!this.propsMaterial && !this.materialFailed,
      materialFailed: this.materialFailed,
      materialError: this.materialError,
    }
  }

  // --- registry -----------------------------------------------------------
  // Spatial index over avenue.fixed (4 m cells), rebuilt only when the
  // avenue swaps its collision list. Rebuild used to scan every fixed
  // circle per amenity claim, per prop duplicate-claim and per broken
  // prop sweep — quadratic in dense districts.
  private fixedNear(x: number, z: number, reach: number, out: [number, number, number][]) {
    if (this.fixedGridSource !== this.avenue.fixed) {
      this.fixedGridSource = this.avenue.fixed
      this.fixedGrid.clear()
      for (const f of this.avenue.fixed) {
        if (Math.abs(f[0]) > DISABLED_OFFSET / 2) continue
        const key = Math.floor(f[0] / 4) + 100000 * Math.floor(f[1] / 4)
        const list = this.fixedGrid.get(key)
        if (list) list.push(f)
        else this.fixedGrid.set(key, [f])
      }
    }
    out.length = 0
    const gx = Math.floor(x / 4)
    const gz = Math.floor(z / 4)
    const span = Math.ceil(reach / 4)
    for (let i = gx - span; i <= gx + span; i++)
      for (let j = gz - span; j <= gz + span; j++) {
        const list = this.fixedGrid.get(i + 100000 * j)
        if (list) for (const f of list) out.push(f)
      }
    return out
  }
  private rebuild(cx: number, cz: number) {
    const a = this.avenue
    const props: Prop[] = []
    const taken = new Set<string>()
    const add = (p: Prop) => {
      if (taken.has(p.id)) return
      taken.add(p.id)
      props.push(p)
    }
    const baseY = (x: number, z: number) => a.locate(x, z, false).ground
    // Amenity props register a centre collision circle (bin r=0.27,
    // hydrant 0.22, bench 0.38 from espacos footprint pad); claim it so
    // breaking removes collision and the fixed loop skips it.
    const claimedFixed = new Set<[number, number, number]>()
    // Amenity footprints register a ROW of circles (bench: 5 x r0.38,
    // hydrant: 3 x r0.22, bin: 1 x r0.27 in streetscape). Claiming only
    // the centre circle left the rest standing as invisible hitboxes.
    const claimScratch: [number, number, number][] = []
    const claimFixed = (x: number, z: number, r: number, reach: number) => {
      const out: [number, number, number][] = []
      for (const f of this.fixedNear(x, z, reach, claimScratch)) {
        if (claimedFixed.has(f) || Math.abs(f[2] - r) > 0.02) continue
        const dx = f[0] - x
        const dz = f[1] - z
        if (dx * dx + dz * dz <= reach * reach) {
          claimedFixed.add(f)
          out.push(f)
        }
      }
      return out
    }
    const seedOf = (x: number, z: number) => Math.abs(Math.round(x * 10) * 73856093 ^ Math.round(z * 10) * 19349663)
    // Amenities carry exact kind+position (espacos Facility rows).
    // Footprint circle rows from streetscape: pad = min(depth, half),
    // circles along local X. rack/bike/gym/phone are real mapped
    // objects; agua circles are claimed only so the r=0.32 mailbox
    // fingerprint below cannot misclassify a drinking fountain.
    const amenitySpec: Record<string, { kind: BreakableKind; r: number; reach: number; halfLen: number; discard: number }> = {
      hydrant: { kind: 'hydrant', r: 0.22, reach: 0.45, halfLen: 0, discard: 0.42 },
      bench: { kind: 'bench', r: 0.38, reach: 1.15, halfLen: 1.04, discard: 0.55 },
      bin: { kind: 'trashBin', r: 0.27, reach: 0.4, halfLen: 0, discard: 0.42 },
      rack: { kind: 'bikeRack', r: 0.52, reach: 1.25, halfLen: 1.08, discard: 0.62 },
      bike: { kind: 'bikeRack', r: 1.0, reach: 2.65, halfLen: 2.46, discard: 1.05 },
      gym: { kind: 'gymBar', r: 0.62, reach: 1.65, halfLen: 1.45, discard: 0.72 },
      phone: { kind: 'phoneBooth', r: 0.51, reach: 0.45, halfLen: 0, discard: 0.62 },
    }
    const profileBounds = a.profiles.map((strip) => {
      const ex = strip.a + strip.dx * strip.length
      const ez = strip.b + strip.dz * strip.length
      return {
        strip,
        minX: Math.min(strip.a, ex),
        maxX: Math.max(strip.a, ex),
        minZ: Math.min(strip.b, ez),
        maxZ: Math.max(strip.b, ez),
      }
    })
    const headingAt = (x: number, z: number) => {
      // Same derivation streetscape uses to orient furnishPoint.
      let angle = 0
      let nearest = Infinity
      for (const { strip, minX, maxX, minZ, maxZ } of profileBounds) {
        if (strip.road.kind) continue
        // Bbox lower bound on `off`: skip the hypot for far strips.
        const bx = Math.max(minX - x, 0, x - maxX)
        const bz = Math.max(minZ - z, 0, z - maxZ)
        if (Math.hypot(bx, bz) - strip.road.width * 0.5 >= nearest) continue
        const d = Math.max(0, Math.min(strip.length, (x - strip.a) * strip.dx + (z - strip.b) * strip.dz))
        const ex = x - (strip.a + strip.dx * d)
        const ez = z - (strip.b + strip.dz * d)
        const off = Math.hypot(ex, ez) - strip.road.width * 0.5
        if (off >= nearest) continue
        nearest = off
        const lateral = ez * strip.dx - ex * strip.dz
        angle = Math.atan2(strip.dz, strip.dx) + (lateral > 0 ? Math.PI : 0)
      }
      return angle
    }
    for (const [x, z, kind] of a.amenities) {
      if (Math.hypot(x - cx, z - cz) > REGISTRY_RANGE) continue
      if (kind === 'agua') {
        claimFixed(x, z, 0.32, 0.45)
        continue
      }
      const spec = amenitySpec[kind]
      if (!spec) continue
      const y = baseY(x, z)
      const heading = headingAt(x, z)
      const fixedList = claimFixed(x, z, spec.r, spec.reach)
      add({
        id: idOf(spec.kind, x, z), kind: spec.kind, x, y, z, heading,
        fixedList, bodyList: [],
        topX: x + Math.cos(heading) * spec.halfLen,
        topY: y + BREAKABLE_SPECS[spec.kind].height,
        topZ: z + Math.sin(heading) * spec.halfLen,
        discardRadius: spec.discard, seed: seedOf(x, z),
      })
    }
    // Rotated bodies: promenade benches (0.315 x 1.04) and bus shelters
    // (0.55 x 1.76, fixture kind 3 in streetscape). Heading is stored
    // as a math angle (atan2(dz, dx)) for every kind; poseCopy maps it
    // with rotation.y = -heading. Shelter length runs along the road:
    // body yaw is the road yaw, so its math angle is yaw - PI/2 + PI/2
    // along-road direction (sin yaw, -cos yaw) => atan2(-cos, sin).
    for (const body of a.bodies) {
      const isBench = Math.abs(body.halfWidth - 0.315) <= 0.01 && Math.abs(body.halfLength - 1.04) <= 0.01
      const isShelter = Math.abs(body.halfWidth - 0.55) <= 0.01 && Math.abs(body.halfLength - 1.76) <= 0.01
      if (!isBench && !isShelter) continue
      if (Math.hypot(body.x - cx, body.z - cz) > REGISTRY_RANGE) continue
      const yaw = Math.atan2(body.s, body.c)
      const y = baseY(body.x, body.z)
      const kind: BreakableKind = isShelter ? 'busShelter' : 'bench'
      const heading = Math.atan2(-Math.cos(yaw), Math.sin(yaw))
      const halfLen = isShelter ? 1.76 : 1.04
      add({
        id: idOf(kind, body.x, body.z), kind, x: body.x, y, z: body.z,
        heading, fixedList: [], bodyList: [body],
        topX: body.x + Math.cos(heading) * halfLen,
        topY: y + BREAKABLE_SPECS[kind].height,
        topZ: body.z + Math.sin(heading) * halfLen,
        discardRadius: isShelter ? 0.85 : 0.55, seed: seedOf(body.x, body.z),
      })
    }
    // Lamp heads identify lamp posts: head sits 3.22 m from the pole axis.
    const lampHeads = new Map<number, { hx: number; hy: number; hz: number }[]>()
    for (const [hx, hy, hz] of a.lights) {
      const dx = hx - cx
      const dz = hz - cz
      if (dx * dx + dz * dz > (REGISTRY_RANGE + 4) ** 2) continue
      const key = Math.floor(hx / 4) + 100000 * Math.floor(hz / 4)
      const list = lampHeads.get(key)
      if (list) list.push({ hx, hy, hz })
      else lampHeads.set(key, [{ hx, hy, hz }])
    }
    // Fixed collision circles, classified by their radius fingerprint.
    // Radii are exact register() arguments in streetscape/utilities:
    // 0.149 utility pole, 0.14/0.16/0.17 lamp/signal/bollard, 0.076/0.109
    // sign plates. Tree circles (0.17-0.39, size-scaled) are excluded;
    // 0.21/0.26 bin/bollard circles only register when the furnish
    // pattern reconstructs exactly (see below), never on radius alone.
    for (const fixed of a.fixed) {
      const [x, z, r] = fixed
      if (claimedFixed.has(fixed)) continue
      if (r <= 0.001 || Math.hypot(x - cx, z - cz) > REGISTRY_RANGE) continue
      let kind: BreakableKind | undefined
      let heading = 0
      let topX = x, topZ = z
      let discardRadius = 0.42
      if (Math.abs(r - 0.21) < 0.0015 || Math.abs(r - 0.26) < 0.0015 || Math.abs(r - 0.46) < 0.0015) {
        // Never radius alone (trees share it): exact furnish pattern
        // against all strips; see classifyFurnishCircle. Planter slot
        // is i%3==0 at r=0.46, bin/bollard share r=0.21/0.26.
        kind = classifyFurnishCircle(x, z, r, a.profiles)
        discardRadius = kind === 'bollard' ? 0.35 : kind === 'planter' ? 0.58 : 0.42
        if (kind === 'planter') heading = headingAt(x, z)
      } else if (Math.abs(r - 0.32) < 0.004) {
        // Survey post_box ('post' in streetscape, scripts/ruas.py):
        // yellow mailbox, unique r=0.32 once agua fountains are claimed
        // above. Tree circles are size-scaled and only coincide rarely;
        // free() spacing keeps them off mapped post boxes.
        kind = 'mailbox'
        discardRadius = 0.48
      } else if (Math.abs(r - 2.45) < 0.01) {
        // Promenade kiosk furnish(119, 30): unique r=2.45 registration.
        kind = 'kiosk'
        heading = headingAt(x, z)
        discardRadius = 2.08
      } else if (Math.abs(r - 0.149) < 0.004) {
        kind = 'electricPole'
        discardRadius = 0.88 // crossarm half-length 0.775 + insulator
      } else if (Math.abs(r - 0.076) < 0.004 || Math.abs(r - 0.109) < 0.004) {
        kind = 'signPost'
        discardRadius = 0.6 // plate diagonal
      } else if (r > 0.13 && r < 0.18) {
        // Lamp if a head is ~3.22 m away; else signal (0.17) / bollard (0.16).
        let head: { hx: number; hy: number; hz: number } | undefined
        outer: for (let i = -1; i <= 1; i++)
          for (let j = -1; j <= 1; j++) {
            const list = lampHeads.get(Math.floor(x / 4) + i + 100000 * (Math.floor(z / 4) + j))
            if (!list) continue
            for (const h of list) {
              const dx = h.hx - x
              const dz = h.hz - z
              const d2 = dx * dx + dz * dz
              if (d2 > 2.8 * 2.8 && d2 < 3.7 * 3.7) { head = h; break outer }
            }
          }
        if (head) {
          kind = 'lampPost'
          heading = Math.atan2(head.hz - z, head.hx - x)
          topX = head.hx
          topZ = head.hz
          discardRadius = 0.68
        } else if (Math.abs(r - 0.17) < 0.006) {
          kind = 'signalPost'
          discardRadius = 0.68
        } else if (Math.abs(r - 0.16) < 0.006) {
          kind = 'bollard'
          discardRadius = 0.35
        }
      }
      if (!kind) continue
      const y = baseY(x, z)
      // Signal arm reaches over the road: aim the discard capsule at the
      // nearest carriageway point so the arm/head hide with the pole.
      let topY = y + BREAKABLE_SPECS[kind].height
      if (kind === 'signalPost') {
        // Arm is 4.6 m long (furniture.lamp signal): aim the capsule at
        // the arm END, not the carriageway centre (which can be nearer
        // or farther and left the far head drawn).
        const near = a.locate(x, z, true)
        if (near.nearest) {
          const s = near.nearest
          const d = Math.max(0, Math.min(s.length, (x - s.a) * s.dx + (z - s.b) * s.dz))
          const rx = s.a + s.dx * d - x
          const rz = s.b + s.dz * d - z
          const rl = Math.hypot(rx, rz) || 1
          heading = Math.atan2(rz, rx)
          topX = x + (rx / rl) * 4.6
          topZ = z + (rz / rl) * 4.6
        }
        topY = y + 5.35
      }
      if (kind === 'planter' || kind === 'kiosk') {
        const halfLen = kind === 'kiosk' ? 2.0 : 0.65
        topX = x + Math.cos(heading) * halfLen
        topZ = z + Math.sin(heading) * halfLen
      }
      if (kind === 'lampPost') {
        topY = y + 8.97
        // Extend past the head box (1.01 m long) so its tip discards too.
        topX += Math.cos(heading) * 0.65
        topZ += Math.sin(heading) * 0.65
      }
      add({
        id: idOf(kind, x, z), kind, x, y, z, heading, fixedList: [fixed], bodyList: [],
        topX, topY, topZ, discardRadius, seed: seedOf(x, z),
      })
    }
    props.sort((p, q) => (p.x - cx) ** 2 + (p.z - cz) ** 2 - ((q.x - cx) ** 2 + (q.z - cz) ** 2))
    this.props = props.slice(0, 700)
    // Duplicate/co-located registrations at the same spot (sign plate on
    // a lamp pole, second circle for one post): claim every small
    // unclaimed circle within 0.3 m of a registered prop so breaking it
    // cannot leave a twin hitbox. Trees cannot be that close (free()
    // spacing), and claimed circles are never stolen.
    for (const p of this.props) {
      for (const f of this.fixedNear(p.x, p.z, 0.3, claimScratch)) {
        if (claimedFixed.has(f) || p.fixedList.includes(f)) continue
        if (f[2] > 0.5 || f[2] <= 0.001) continue
        const dx = f[0] - p.x
        const dz = f[1] - p.z
        if (dx * dx + dz * dz <= 0.09) {
          claimedFixed.add(f)
          p.fixedList.push(f)
        }
      }
    }
    this.grid.clear()
    for (const p of this.props) {
      const key = Math.floor(p.x / CELL) + 100000 * Math.floor(p.z / CELL)
      const list = this.grid.get(key)
      if (list) list.push(p)
      else this.grid.set(key, [p])
    }
    // Re-apply session damage after a tile rebuild. Match by id, else by
    // proximity: classification can flip (lamp head found/not found ->
    // signal/bollard), the 700 cap can drop the prop, or placement can
    // shift a decimetre — none of that may resurrect the prop. The
    // sweep below is authoritative even when no prop matches at all.
    const byId = new Map(this.props.map((p) => [p.id, p]))
    for (const [id, initial] of [...this.damage]) {
      let d = initial
      let match = byId.get(id)
      if (!match) {
        let bestD = 0.65
        for (const p of this.props) {
          if (!kindCompatible(d.kind, p.kind)) continue
          const dist = Math.hypot(p.x - d.x, p.z - d.z)
          if (dist < bestD) { bestD = dist; match = p }
        }
      }
      if (match) {
        // Classification flip: re-key under the live prop id so impact
        // finds this damage instead of phantom re-breaking the prop.
        if (match.id !== id) d = this.rekeyDamage(id, match.id, d)
        d.prop = match
        // Refresh the visual snapshot from the live prop (top aim etc.).
        // Radius shrinks to the matched prop's capsule (no max-accumulate
        // from a previously misbound larger neighbour); a flip within
        // the lamp group keeps enough radius to hide the arm/head.
        d.heading = match.heading
        d.topX = match.topX; d.topY = match.topY; d.topZ = match.topZ
        d.discardRadius =
          match.kind === d.kind
            ? match.discardRadius
            : Math.max(match.discardRadius, Math.min(d.discardRadius, 0.68))
      } else if (d.prop && byId.get(d.prop.id) !== d.prop) {
        d.prop = undefined // stale pointer into a discarded tile
      }
      if (d.broken) this.disableAt(d)
    }
    this.discardDirty = true
    this.refreshDiscard()
  }

  /**
   * Authoritative collision removal for a broken prop: disable every
   * live fixture at its footprint in the CURRENT avenue lists, whether
   * or not the registry classified/capped it. Fixtures are moved far
   * away (radius 0 still collides as a point) and recorded verbatim
   * for repair. Idempotent; safe to re-run after every tile swap.
   */
  private disableAt(d: Damage) {
    const seen = new Set<unknown>(d.disabled.map((f) => f.fixed ?? f.body))
    const disableFixed = (f: [number, number, number]) => {
      if (seen.has(f) || Math.abs(f[0]) > DISABLED_OFFSET / 2) return
      seen.add(f)
      d.disabled.push({ fixed: f, x: f[0], z: f[1], radius: f[2], halfWidth: 0, halfLength: 0 })
      f[0] += DISABLED_OFFSET
      f[2] = 0
    }
    const disableBody = (b: Body) => {
      if (seen.has(b) || Math.abs(b.x) > DISABLED_OFFSET / 2) return
      seen.add(b)
      d.disabled.push({
        body: b, x: b.x, z: b.z, radius: 0,
        halfWidth: b.halfWidth, halfLength: b.halfLength,
      })
      b.x += DISABLED_OFFSET
      b.halfWidth = 0
      b.halfLength = 0
    }
    // Claimed fixtures first, then sweep the live lists for anything a
    // rebuild re-created at this spot (duplicates, footprint rows,
    // classification flips, registry-cap drops).
    if (d.prop) {
      for (const f of d.prop.fixedList) disableFixed(f)
      for (const b of d.prop.bodyList) disableBody(b)
    }
    // Sweep only this kind's exact fixture fingerprints (plus a small
    // twin circle at the centre): the old radius/reach filter parked
    // neighbours of large props and let the kiosk r=2.45 / bike r=1.0
    // circles escape, resurrecting their hitboxes after a rebuild.
    const fingerprints = FIXTURE_FINGERPRINTS[d.kind] ?? []
    const sweepReach = Math.max(0.3, ...fingerprints.map(([, offset]) => offset))
    for (const f of this.fixedNear(d.x, d.z, sweepReach, this.sweepScratch)) {
      if (f[2] <= 0.001) continue
      const dist = Math.hypot(f[0] - d.x, f[1] - d.z)
      const own = fingerprints.some(
        ([r, offset]) => Math.abs(f[2] - r) < 0.02 && dist <= offset,
      )
      const twin = f[2] <= 0.5 && dist <= 0.3
      if (own || twin) disableFixed(f)
    }
    for (const b of this.avenue.bodies) {
      // Exact body dims for the kind only, and never a car template:
      // the old furniture-sized sweep parked parked cars (halfLength
      // 1.959/2.032) and neighbouring furniture near large props.
      if (isCarBody(b)) continue
      const ownBody =
        (d.kind === 'bench' &&
          Math.abs(b.halfWidth - 0.315) < 0.01 &&
          Math.abs(b.halfLength - 1.04) < 0.01) ||
        (d.kind === 'busShelter' &&
          Math.abs(b.halfWidth - 0.55) < 0.01 &&
          Math.abs(b.halfLength - 1.76) < 0.01)
      if (ownBody && Math.hypot(b.x - d.x, b.z - d.z) <= 0.65) disableBody(b)
    }
  }

  /** Move damage to a new registry id (classification flip), merging
   *  with any damage already keyed there so nothing double-breaks. */
  private rekeyDamage(oldId: string, newId: string, d: Damage): Damage {
    if (oldId === newId) return d
    // Merging/dropping a record changes which capsules the discard
    // slots must hold; without this the merged state could wait for
    // the next unrelated damage or a 3 m move to re-sort.
    this.discardDirty = true
    const other = this.damage.get(newId)
    this.damage.delete(oldId)
    if (other && other !== d) {
      // Same physical prop recorded twice: keep the worse state.
      const keep = other.broken && !d.broken ? other : d
      const drop = keep === d ? other : d
      keep.damage = Math.max(keep.damage, drop.damage)
      keep.broken = keep.broken || drop.broken
      keep.disabled.push(...drop.disabled)
      if (!keep.copy && drop.copy) keep.copy = drop.copy
      else if (drop.copy) {
        drop.copy.busy = false
        drop.copy.group.visible = false
      }
      this.damage.set(newId, keep)
      return keep
    }
    this.damage.set(newId, d)
    return d
  }

  /** Damage for a live prop, following classification flips by
   *  proximity so a broken lamp re-registered as a signal is found
   *  (and re-keyed) instead of being broken a second time. */
  private damageFor(p: Prop): Damage | undefined {
    const direct = this.damage.get(p.id)
    if (direct) return direct
    let best: Damage | undefined
    let bestId = ''
    let bestD = 0.65
    for (const [id, d] of this.damage) {
      if (!kindCompatible(d.kind, p.kind)) continue
      const dist = Math.hypot(p.x - d.x, p.z - d.z)
      if (dist < bestD) { bestD = dist; best = d; bestId = id }
    }
    if (best) {
      this.rekeyDamage(bestId, p.id, best)
      return this.damage.get(p.id)
    }
    return undefined
  }

  private restoreFixtures(d: Damage) {
    for (const f of d.disabled) {
      if (f.fixed) {
        f.fixed[0] = f.x
        f.fixed[1] = f.z
        f.fixed[2] = f.radius
      }
      if (f.body) {
        f.body.x = f.x
        f.body.z = f.z
        f.body.halfWidth = f.halfWidth
        f.body.halfLength = f.halfLength
      }
    }
    d.disabled = []
    // Restored fixtures were invisible to the registry while parked far
    // away; force a rebuild so the repaired prop is breakable again.
    this.lastCenter = ''
    this.lastFixed = undefined
  }

  private near(x: number, z: number): Prop[] {
    const out = this.nearBuf
    out.length = 0
    const gx = Math.floor(x / CELL)
    const gz = Math.floor(z / CELL)
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        const list = this.grid.get(gx + i + 100000 * (gz + j))
        if (list) for (const p of list) out.push(p)
      }
    return out
  }

  // --- hiding originals ---------------------------------------------------
  private ensureMaterial() {
    if (this.propsMaterial || this.materialFailed) return
    const src = this.avenue.material
    const frag = src.fragmentShader
    // Anchor robustly: the atmosphere chunk declares P with an explicit
    // precision qualifier ('varying highp vec3 P;'), and formatting may
    // drift again — match the declaration/main shapes, not exact strings.
    const main = /void\s+main\s*\(\s*\)\s*\{/.exec(frag)
    const marker = main?.[0] ?? ''
    const at = main?.index ?? -1
    const declaresP =
      /(?:^|\n)\s*varying\s+(?:(?:highp|mediump|lowp)\s+)?vec3\s+P\s*(?:;|,)/.test(frag)
    if (at < 0 || !declaresP || frag.includes('brokenSegA')) {
      this.materialFailed = true
      this.materialError = 'props fragment shader shape unexpected; originals stay drawn'
      return
    }
    const inject =
      marker +
      `\n  for(int i=0;i<${MAX_ACTIVE};i++){\n` +
      `    vec4 A=brokenSegA[i]; vec4 B=brokenSegB[i];\n` +
      `    if(A.w<=0.) continue;\n` +
      `    vec3 ab=B.xyz-A.xyz; float t=clamp(dot(P-A.xyz,ab)/max(dot(ab,ab),.0001),0.,1.);\n` +
      `    if(P.y>A.y+.22 && distance(P,A.xyz+ab*t)<A.w) discard;\n  }\n`
    // CRITICAL: declare the discard uniforms. Without these the cloned
    // material fails to compile and every prop packet vanishes.
    const declarations =
      `uniform vec4 brokenSegA[${MAX_ACTIVE}];\nuniform vec4 brokenSegB[${MAX_ACTIVE}];\n`
    this.propsMaterial = new T.ShaderMaterial({
      name: 'breakables-discard',
      defines: { ...src.defines },
      uniforms: { ...src.uniforms, brokenSegA: this.segA, brokenSegB: this.segB },
      vertexShader: src.vertexShader,
      fragmentShader: frag.slice(0, at) + declarations + inject + frag.slice(at + marker.length),
      side: T.DoubleSide,
    })
  }

  private refreshDiscard() {
    // Slot order only matters when damaged props overflow MAX_ACTIVE;
    // below that, re-sorting every update was pure churn. Above it,
    // reprioritise when the player has moved enough to change nearest.
    if (!this.discardDirty) {
      let eligible = 0
      for (const d of this.damage.values()) if (d.broken || d.damage >= 0.2) eligible++
      const moved =
        (this.centerX - this.discardCenterX) ** 2 + (this.centerZ - this.discardCenterZ) ** 2
      if (eligible <= MAX_ACTIVE || moved < 9) return // 3 m: slot order tracks the player closely
    }
    this.discardDirty = false
    this.discardCenterX = this.centerX
    this.discardCenterZ = this.centerZ
    this.ensureMaterial()
    // Nearest damaged props win the finite discard slots (broken before
    // bent): with >MAX_ACTIVE damaged, far originals may reappear, but
    // never the one in front of the player. Uses the damage snapshot,
    // so a prop dropped by registry cap/classification still hides.
    const eligible = [...this.damage.values()]
      .filter((d) => d.broken || d.damage >= 0.2)
      .sort((a, b) => {
        if (a.broken !== b.broken) return a.broken ? -1 : 1
        const da = (a.x - this.centerX) ** 2 + (a.z - this.centerZ) ** 2
        const db = (b.x - this.centerX) ** 2 + (b.z - this.centerZ) ** 2
        return da - db
      })
    let slot = 0
    for (const d of eligible) {
      if (slot >= MAX_ACTIVE) break
      this.segA.value[slot].set(d.x, d.y, d.z, d.discardRadius)
      this.segB.value[slot].set(d.topX, d.topY, d.topZ, 0)
      slot++
    }
    for (; slot < MAX_ACTIVE; slot++) this.segA.value[slot].set(0, -9999, 0, 0)
  }

  private applyMaterial() {
    this.ensureMaterial()
    const material = this.propsMaterial
    if (!material) return
    // Traverse only when the avenue swapped neighbourhoods (fresh
    // packet meshes under the same root; the fixed list identity is
    // the swap signal) or the material was just created; per-update
    // traversal of the whole street scene was pure overhead.
    if (this.materialRoot === this.avenue.fixed) return
    this.materialRoot = this.avenue.fixed
    // Tile swaps bring fresh packet meshes on the original material;
    // re-point every root mesh on the original material at the discard
    // clone, INCLUDING InstancedMeshes (the 5 parked-car templates):
    // the physical vertex shader already handles USE_INSTANCING /
    // USE_INSTANCING_COLOR and exposes world-space P, so the discard
    // capsule works unchanged and instancing is preserved. Skipping
    // instanced meshes left originals standing in the repro. Pavement
    // keeps its own material and is untouched.
    this.avenue.root.traverse((child) => {
      const mesh = child as T.Mesh
      if (mesh.isMesh && mesh.material === this.avenue.material)
        mesh.material = material
    })
  }

  // --- copies -------------------------------------------------------------
  private copyFor(kind: BreakableKind): Copy | undefined {
    let copy = this.copies.find((c) => !c.busy && c.kind === kind)
    if (!copy) {
      if (this.copies.length >= MAX_ACTIVE) {
        // Recycle the FARTHEST busy copy. Its damage state, hidden
        // original and disabled hitbox all persist — only the fallen
        // visual is lent out (update() re-creates it when near again).
        // Repairing here used to resurrect standing props early.
        let farthest: Copy | undefined
        let farthestD = -1
        for (const c of this.copies) {
          if (!c.busy) continue
          const dist =
            (c.group.position.x - this.centerX) ** 2 +
            (c.group.position.z - this.centerZ) ** 2
          if (dist > farthestD) { farthestD = dist; farthest = c }
        }
        if (!farthest) return undefined
        for (const d of this.damage.values())
          if (d.copy === farthest) d.copy = undefined
        copy = { group: farthest.group, inner: farthest.inner, kind, busy: false }
        this.copies[this.copies.indexOf(farthest)] = copy
      } else {
        copy = { group: new T.Group(), inner: new T.Group(), kind, busy: false }
        this.copies.push(copy)
        this.group.add(copy.group)
      }
      // Rebuild inner geometry for the (possibly new) kind.
      copy.inner.clear()
      let geo = this.geometries.get(kind)
      if (!geo) {
        geo = geometryFor(kind)
        this.geometries.set(kind, geo)
      }
      const mesh = new T.Mesh(geo, this.avenue.material)
      mesh.frustumCulled = false
      copy.inner.add(mesh)
      copy.group.add(copy.inner)
      copy.kind = kind
    }
    copy.busy = true
    copy.group.visible = true
    return copy
  }

  private poseCopy(d: Damage) {
    const copy = d.copy
    if (!copy) return
    const elapsed = this.clock - d.at
    const state = d.broken
      ? fallStateAt(d.kind, elapsed)
      : { angle: bendAngle(d.kind, d.damage), settled: true }
    const spec = BREAKABLE_SPECS[d.kind]
    // Launch kinds also translate away from the impact as they fall.
    const travel = d.broken && spec.fall === 'launch'
      ? debrisParams(d.kind, d.ratio, d.seed).travel * Math.min(1, elapsed / 0.6)
      : 0
    const fx = Math.sin(d.fallYaw)
    const fz = -Math.cos(d.fallYaw)
    copy.group.position.set(d.x + fx * travel, d.y, d.z + fz * travel)
    copy.group.quaternion.setFromAxisAngle(poseAxis.set(fz, 0, -fx), state.angle)
    // Inner heading: lamp/signal arm along +X in furniture space; bench
    // length along X mapped to the body yaw.
    copy.inner.rotation.y = -d.heading
    copy.inner.position.y = spec.fall === 'launch' && d.broken
      ? Math.sin(Math.min(1, elapsed / 0.6) * Math.PI) * 0.35
      : 0
  }

  // --- particles ----------------------------------------------------------
  private burst(x: number, y: number, z: number, count: number, speed: number, life: number, fallYaw: number, hot: boolean) {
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

  // --- impact -------------------------------------------------------------
  /**
   * Called by Ground before its collision stop, with the proposed hull
   * centre. Returns the speed-retention factor to apply (1 = untouched).
   * Breaking zeroes the prop's collision circle so the car passes through
   * the wreckage instead of stopping dead; bend/scrape leaves collision
   * intact, so the car still stops against a standing (now leaning) prop.
   */
  impact(x: number, z: number, yaw: number, speed: number, plane: boolean, altitude = 0): number {
    if (!this.avenue.ready || Math.abs(speed) < 1.2) return 1
    this.centerX = x
    this.centerZ = z
    // A tile swap can land between dynamic ticks: rebuild (which sweeps
    // broken fixtures out of the fresh collision lists) before testing
    // impact, so physics never meets a resurrected hitbox.
    if (this.lastFixed !== this.avenue.fixed) {
      this.lastFixed = this.avenue.fixed
      this.lastCenter = `${Math.round(x / 68)}:${Math.round(z / 68)}`
      this.rebuild(x, z)
      this.applyMaterial()
    }
    const hull = carBody(x, z, yaw)
    let retention = 1
    for (const p of this.near(x, z)) {
      const spec = BREAKABLE_SPECS[p.kind]
      if (plane && altitude > spec.height + 1) continue
      // Impact reach is the claimed fixture footprint, not the spec
      // centre radius: a shelter body (halfLength 1.76) or kiosk
      // circle (r=2.45) stops the car long before its centre comes
      // within spec.radius+0.12, so those props never triggered.
      const footprintHit =
        p.fixedList.some((f) => Math.abs(f[0]) < DISABLED_OFFSET / 2 && touches(hull, f[0], f[1], f[2] + 0.12)) ||
        p.bodyList.some((b) => Math.abs(b.x) < DISABLED_OFFSET / 2 && overlaps(hull, b, 0.12))
      if (!footprintHit && !touches(hull, p.x, p.z, spec.radius + 0.12)) continue
      const existing = this.damageFor(p)
      if (existing?.broken) continue
      // Ground calls per physics substep; one approach = one hit.
      if (existing && this.clock - existing.lastHit < 0.6) continue
      // Normal factor: velocity component toward the prop centre.
      const dx = p.x - x
      const dz = p.z - z
      const dist = Math.hypot(dx, dz) || 1
      const vx = Math.sin(yaw) * speed
      const vz = -Math.cos(yaw) * speed
      const normal = Math.abs((vx * dx + vz * dz) / (dist * Math.abs(speed)))
      const hit = impactSeverity(p.kind, speed, Math.max(normal, 0.35), existing?.damage ?? 0)
      if (hit.outcome === 'none') continue
      const applied = applyDamage(existing?.damage ?? 0, hit)
      const d: Damage = existing ?? {
        damage: 0, broken: false, at: this.clock, fallYaw: yaw, ratio: hit.ratio,
        arcUntil: 0, arcNext: 0, lastHit: -Infinity,
        kind: p.kind, x: p.x, y: p.y, z: p.z, heading: p.heading,
        topX: p.topX, topY: p.topY, topZ: p.topZ,
        discardRadius: p.discardRadius, seed: p.seed, disabled: [],
      }
      // Keep the snapshot aligned with the live prop being hit.
      d.kind = p.kind; d.x = p.x; d.y = p.y; d.z = p.z; d.heading = p.heading
      d.topX = p.topX; d.topY = p.topY; d.topZ = p.topZ
      d.discardRadius = p.discardRadius; d.seed = p.seed
      d.lastHit = this.clock
      d.damage = applied.damage
      d.prop = p
      d.fallYaw = fallDirection(vx, vz, yaw)
      d.ratio = Math.max(hit.ratio, d.ratio)
      this.damage.set(p.id, d)
      if (applied.broken && !d.broken) {
        d.broken = true
        d.at = this.clock
        this.brokenTotal++
        this.disableAt(d)
        if (!d.copy) d.copy = this.copyFor(p.kind)
        const sparks = sparkParams(p.kind, hit.ratio, p.seed)
        if (sparks.count)
          this.burst(p.x, p.y + Math.min(2.2, spec.height * 0.4), p.z, sparks.count, sparks.speed, sparks.life, d.fallYaw, true)
        if (sparks.arcSeconds) {
          d.arcUntil = this.clock + sparks.arcSeconds
          d.arcNext = this.clock + 0.4
        }
        const debris = debrisParams(p.kind, hit.ratio, p.seed)
        if (debris.count)
          this.burst(p.x, p.y + 0.5, p.z, debris.count, 2.4, 0.7, d.fallYaw, false)
        retention = Math.min(retention, plane ? 0.92 : RETENTION[p.kind])
        this.onBreak?.({
          kind: p.kind, x: p.x, y: p.y, z: p.z, speed: Math.abs(speed),
          ratio: hit.ratio, electrified: spec.electrified, broke: true,
        })
      } else if (hit.outcome === 'bend') {
        d.at = this.clock
        this.bentTotal++
        if (!d.copy) d.copy = this.copyFor(p.kind)
        this.onBreak?.({
          kind: p.kind, x: p.x, y: p.y, z: p.z, speed: Math.abs(speed),
          ratio: hit.ratio, electrified: spec.electrified, broke: false,
        })
      }
      this.discardDirty = true
      this.refreshDiscard()
      this.poseCopy(d)
    }
    return retention
  }

  private repair(d: Damage) {
    this.restoreFixtures(d)
    if (d.copy) {
      d.copy.busy = false
      d.copy.group.visible = false
    }
    for (const [id, value] of this.damage)
      if (value === d) this.damage.delete(id)
    this.discardDirty = true
    this.refreshDiscard()
  }

  /** Advance animations/particles/repairs. Returns true while anything moves. */
  update(dt: number, cx: number, cz: number): boolean {
    this.clock += dt
    this.centerX = cx
    this.centerZ = cz
    const centerKey = `${Math.round(cx / 68)}:${Math.round(cz / 68)}`
    if (this.avenue.ready && (this.lastFixed !== this.avenue.fixed || centerKey !== this.lastCenter)) {
      this.lastFixed = this.avenue.fixed
      this.lastCenter = centerKey
      this.rebuild(cx, cz)
    }
    this.applyMaterial()
    this.refreshDiscard()
    let active = false
    for (const d of this.damage.values()) {
      const spec = BREAKABLE_SPECS[d.kind]
      const age = this.clock - d.at
      // Repair only on the spec timer. The old far-and-45s early repair
      // resurrected standing props when the player drove away and back.
      const repairAfter = d.broken ? spec.repairSeconds : 120
      if (age > repairAfter) {
        this.repair(d)
        continue
      }
      if (!d.copy && (d.broken || d.damage >= 0.2) && Math.hypot(d.x - cx, d.z - cz) < REGISTRY_RANGE)
        d.copy = this.copyFor(d.kind)
      this.poseCopy(d)
      if (d.broken && !fallStateAt(d.kind, age).settled) active = true
      // Downed electrical pole keeps arcing intermittently.
      if (d.broken && this.clock < d.arcUntil && this.clock >= d.arcNext) {
        d.arcNext = this.clock + 0.35 + seededUnit(this.sparkSeed, 9) * 0.9
        const t = Math.min(1, age / 2)
        this.burst(
          d.x + Math.sin(d.fallYaw) * spec.height * 0.8 * t,
          d.y + 0.4,
          d.z - Math.cos(d.fallYaw) * spec.height * 0.8 * t,
          14, 3.4, 0.45, d.fallYaw, true,
        )
        active = true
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
