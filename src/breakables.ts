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
//   * removes collision by zeroing the prop's fixed-circle radius (the
//     same array object the obstacle bucket holds), restoring it on
//     repair. Broken state is keyed by kind+decimetre position and
//     re-applied across tile rebuilds for the session.
// Pure thresholds/curves live in breakableMath.ts. Deterministic: seeded
// hashes only, no unseeded randomness.
import * as T from 'three'
import type { Avenue } from './avenue'
import { Batch } from './mesh'
import { bench, bin, bollard, lamp } from './furniture'
import { carBody, touches } from './collision'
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
  /** Live collision circle to zero while broken, when one exists. */
  fixed?: [number, number, number]
  fixedRadius: number
  /** Discard capsule top (lamp head / signal arm end / bench end). */
  topX: number
  topY: number
  topZ: number
  discardRadius: number
  seed: number
}

interface Damage {
  damage: number
  broken: boolean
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
}

const idOf = (kind: BreakableKind, x: number, z: number) =>
  `${kind}:${Math.round(x * 10)}:${Math.round(z * 10)}`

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
): 'trashBin' | 'bollard' | undefined {
  const promenadeBin = Math.abs(r - 0.26) < 0.0015
  if (!promenadeBin && Math.abs(r - 0.21) >= 0.0015) return undefined
  let best: 'trashBin' | 'bollard' | undefined
  let bestError = Infinity
  for (const s of profiles) {
    if (promenadeBin ? !promenade(s) : s.road.kind !== 0 || !walkWidth(s)) continue
    const d = (x - s.a) * s.dx + (z - s.b) * s.dz
    if (d < -0.08 || d > s.length + 0.08) continue
    const lateral = (z - s.b) * s.dx - (x - s.a) * s.dz
    const station = s.offset + d
    let kind: 'trashBin' | 'bollard'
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
      if (i < 0 || i % 3 === 0) continue
      const side = s.road.one ? 1 : i % 2 ? -1 : 1
      if (!walkWidth(s, side)) continue
      stationError = Math.abs(station - (i * step + 17))
      lateralError = Math.abs(lateral - side * (s.road.width / 2 + 0.63))
      kind = i % 3 === 1 ? 'trashBin' : 'bollard'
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
  }
  return b.geo()
}

export class Breakables {
  readonly group = new T.Group()
  onBreak?: (event: BreakEvent) => void
  private props: Prop[] = []
  private grid = new Map<string, Prop[]>()
  private damage = new Map<string, Damage>()
  private copies: Copy[] = []
  private geometries = new Map<BreakableKind, T.BufferGeometry>()
  private clock = 0
  private lastFixed: unknown
  private lastCenter = ''
  private brokenTotal = 0
  private bentTotal = 0
  // Discard-capsule uniforms shared with the cloned props material.
  private segA = { value: Array.from({ length: MAX_ACTIVE }, () => new T.Vector4(0, -9999, 0, 0)) }
  private segB = { value: Array.from({ length: MAX_ACTIVE }, () => new T.Vector4(0, -9999, 0, 0)) }
  private propsMaterial?: T.ShaderMaterial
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
    return {
      registered: this.props.length,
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
    const claimFixed = (x: number, z: number, r: number) => {
      let best: [number, number, number] | undefined
      let bestD = 0.4
      for (const f of a.fixed) {
        if (claimedFixed.has(f) || Math.abs(f[2] - r) > 0.02) continue
        const d = Math.hypot(f[0] - x, f[1] - z)
        if (d < bestD) { bestD = d; best = f }
      }
      if (best) claimedFixed.add(best)
      return best
    }
    const seedOf = (x: number, z: number) => Math.abs(Math.round(x * 10) * 73856093 ^ Math.round(z * 10) * 19349663)
    // Amenities carry exact kind+position (hydrant/bench/bin).
    for (const [x, z, kind] of a.amenities) {
      if (Math.hypot(x - cx, z - cz) > REGISTRY_RANGE) continue
      const mapped: BreakableKind | undefined =
        kind === 'hydrant' ? 'hydrant' : kind === 'bench' ? 'bench' : kind === 'bin' ? 'trashBin' : undefined
      if (!mapped) continue
      const y = baseY(x, z)
      const fixed = claimFixed(x, z, mapped === 'trashBin' ? 0.27 : mapped === 'hydrant' ? 0.22 : 0.38)
      add({
        id: idOf(mapped, x, z), kind: mapped, x, y, z, heading: 0,
        fixed, fixedRadius: fixed?.[2] ?? 0,
        topX: x, topY: y + BREAKABLE_SPECS[mapped].height, topZ: z,
        discardRadius: mapped === 'bench' ? 1.15 : 0.42, seed: seedOf(x, z),
      })
    }
    // Bench bodies (promenade benches register a rotated body, not circles).
    for (const body of a.bodies) {
      if (Math.abs(body.halfWidth - 0.315) > 0.01 || Math.abs(body.halfLength - 1.04) > 0.01) continue
      if (Math.hypot(body.x - cx, body.z - cz) > REGISTRY_RANGE) continue
      const yaw = Math.atan2(body.s, body.c)
      const y = baseY(body.x, body.z)
      add({
        id: idOf('bench', body.x, body.z), kind: 'bench', x: body.x, y, z: body.z,
        heading: yaw, fixedRadius: 0,
        topX: body.x + Math.sin(yaw) * 1.04, topY: y + 0.85, topZ: body.z - Math.cos(yaw) * 1.04,
        discardRadius: 0.62, seed: seedOf(body.x, body.z),
      })
    }
    // Lamp heads identify lamp posts: head sits 3.22 m from the pole axis.
    const lampPoles = new Map<string, { hx: number; hy: number; hz: number }>()
    for (const [hx, hy, hz] of a.lights) {
      if (Math.hypot(hx - cx, hz - cz) > REGISTRY_RANGE + 4) continue
      lampPoles.set(`${Math.round(hx)}:${Math.round(hz)}`, { hx, hy, hz })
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
      if (Math.abs(r - 0.21) < 0.0015 || Math.abs(r - 0.26) < 0.0015) {
        // Never radius alone (trees share it): exact furnish pattern
        // against all strips; see classifyFurnishCircle.
        kind = classifyFurnishCircle(x, z, r, a.profiles)
        discardRadius = kind === 'bollard' ? 0.35 : 0.42
      } else if (Math.abs(r - 0.149) < 0.004) {
        kind = 'electricPole'
        discardRadius = 0.55
      } else if (Math.abs(r - 0.076) < 0.004 || Math.abs(r - 0.109) < 0.004) {
        kind = 'signPost'
        discardRadius = 0.5
      } else if (r > 0.13 && r < 0.18) {
        // Lamp if a head is ~3.22 m away; else signal (0.17) / bollard (0.16).
        let head: { hx: number; hy: number; hz: number } | undefined
        for (const h of lampPoles.values()) {
          const d = Math.hypot(h.hx - x, h.hz - z)
          if (d > 2.8 && d < 3.7) { head = h; break }
        }
        if (head) {
          kind = 'lampPost'
          heading = Math.atan2(head.hz - z, head.hx - x)
          topX = head.hx
          topZ = head.hz
          discardRadius = 0.5
        } else if (Math.abs(r - 0.17) < 0.006) {
          kind = 'signalPost'
          discardRadius = 0.55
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
        const near = a.locate(x, z, true)
        if (near.nearest) {
          const s = near.nearest
          const d = Math.max(0, Math.min(s.length, (x - s.a) * s.dx + (z - s.b) * s.dz))
          topX = s.a + s.dx * d
          topZ = s.b + s.dz * d
          heading = Math.atan2(topZ - z, topX - x)
        }
        topY = y + 5.35
      }
      if (kind === 'lampPost') topY = y + 8.97
      add({
        id: idOf(kind, x, z), kind, x, y, z, heading, fixed, fixedRadius: r,
        topX, topY, topZ, discardRadius, seed: seedOf(x, z),
      })
    }
    props.sort((p, q) => (p.x - cx) ** 2 + (p.z - cz) ** 2 - ((q.x - cx) ** 2 + (q.z - cz) ** 2))
    this.props = props.slice(0, 700)
    this.grid.clear()
    for (const p of this.props) {
      const key = `${Math.floor(p.x / CELL)}:${Math.floor(p.z / CELL)}`
      const list = this.grid.get(key)
      if (list) list.push(p)
      else this.grid.set(key, [p])
      // Re-apply session damage after a tile rebuild.
      const d = this.damage.get(p.id)
      if (d) {
        d.prop = p
        if (d.broken && p.fixed) p.fixed[2] = 0.0001
      }
    }
    this.refreshDiscard()
  }

  private near(x: number, z: number): Prop[] {
    const out: Prop[] = []
    const gx = Math.floor(x / CELL)
    const gz = Math.floor(z / CELL)
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        const list = this.grid.get(`${gx + i}:${gz + j}`)
        if (list) out.push(...list)
      }
    return out
  }

  // --- hiding originals ---------------------------------------------------
  private ensureMaterial() {
    if (this.propsMaterial || this.materialFailed) return
    const src = this.avenue.material
    const frag = src.fragmentShader
    const marker = 'void main(){'
    const at = frag.indexOf(marker)
    if (at < 0 || !frag.includes('varying vec3 P') || frag.includes('brokenSegA')) {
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
    this.ensureMaterial()
    let slot = 0
    for (const d of this.damage.values()) {
      // Scrape-only damage (< bend) keeps the original drawn as-is.
      if (!d.prop || slot >= MAX_ACTIVE || (!d.broken && d.damage < 0.2)) continue
      const p = d.prop
      // Bent props hide too: the leaning copy replaces the straight one.
      this.segA.value[slot].set(p.x, p.y, p.z, p.discardRadius)
      this.segB.value[slot].set(p.topX, p.topY, p.topZ, 0)
      slot++
    }
    for (; slot < MAX_ACTIVE; slot++) this.segA.value[slot].set(0, -9999, 0, 0)
  }

  private applyMaterial() {
    if (!this.propsMaterial) return
    // Tile swaps bring fresh packet meshes on the original material;
    // re-point props packets (non-instanced, original material) at the
    // discard clone. Pavement/parked cars keep their own materials.
    for (const child of this.avenue.root.children) {
      const mesh = child as T.Mesh
      if (mesh.isMesh && !(mesh as T.InstancedMesh).isInstancedMesh && mesh.material === this.avenue.material)
        mesh.material = this.propsMaterial
    }
  }

  // --- copies -------------------------------------------------------------
  private copyFor(kind: BreakableKind): Copy | undefined {
    let copy = this.copies.find((c) => !c.busy && c.kind === kind)
    if (!copy) {
      if (this.copies.length >= MAX_ACTIVE) {
        // Recycle the oldest settled copy (its prop repairs early).
        copy = this.copies.find((c) => c.busy)
        if (!copy) return undefined
        for (const d of this.damage.values())
          if (d.copy === copy) { this.repair(d); break }
        copy = { group: copy.group, inner: copy.inner, kind, busy: false }
        this.copies[this.copies.indexOf(this.copies.find((c) => c.group === copy!.group)!)] = copy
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
    const p = d.prop
    const copy = d.copy
    if (!p || !copy) return
    const elapsed = this.clock - d.at
    const state = d.broken
      ? fallStateAt(p.kind, elapsed)
      : { angle: bendAngle(p.kind, d.damage), settled: true }
    const spec = BREAKABLE_SPECS[p.kind]
    // Launch kinds also translate away from the impact as they fall.
    const travel = d.broken && spec.fall === 'launch'
      ? debrisParams(p.kind, d.ratio, p.seed).travel * Math.min(1, elapsed / 0.6)
      : 0
    const fx = Math.sin(d.fallYaw)
    const fz = -Math.cos(d.fallYaw)
    copy.group.position.set(p.x + fx * travel, p.y, p.z + fz * travel)
    const axis = new T.Vector3(fz, 0, -fx)
    copy.group.quaternion.setFromAxisAngle(axis, state.angle)
    // Inner heading: lamp/signal arm along +X in furniture space; bench
    // length along X mapped to the body yaw.
    copy.inner.rotation.y =
      p.kind === 'bench' ? p.heading - Math.PI / 2 : -p.heading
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
    const hull = carBody(x, z, yaw)
    let retention = 1
    for (const p of this.near(x, z)) {
      const spec = BREAKABLE_SPECS[p.kind]
      if (plane && altitude > spec.height + 1) continue
      const reach = p.kind === 'bench' ? 1.05 : spec.radius + 0.12
      if (!touches(hull, p.x, p.z, reach)) continue
      const existing = this.damage.get(p.id)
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
      }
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
        if (p.fixed) p.fixed[2] = 0.0001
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
      this.refreshDiscard()
      this.poseCopy(d)
    }
    return retention
  }

  private repair(d: Damage) {
    if (d.prop?.fixed) d.prop.fixed[2] = d.prop.fixedRadius
    if (d.copy) {
      d.copy.busy = false
      d.copy.group.visible = false
    }
    for (const [id, value] of this.damage)
      if (value === d) this.damage.delete(id)
    this.refreshDiscard()
  }

  /** Advance animations/particles/repairs. Returns true while anything moves. */
  update(dt: number, cx: number, cz: number): boolean {
    this.clock += dt
    const centerKey = `${Math.round(cx / 68)}:${Math.round(cz / 68)}`
    if (this.avenue.ready && (this.lastFixed !== this.avenue.fixed || centerKey !== this.lastCenter)) {
      this.lastFixed = this.avenue.fixed
      this.lastCenter = centerKey
      this.rebuild(cx, cz)
    }
    this.applyMaterial()
    let active = false
    for (const d of [...this.damage.values()]) {
      const p = d.prop
      const spec = p ? BREAKABLE_SPECS[p.kind] : undefined
      const age = this.clock - d.at
      const far = p ? Math.hypot(p.x - cx, p.z - cz) > 420 : true
      const repairAfter = d.broken ? (spec?.repairSeconds ?? 150) : 120
      if (age > repairAfter || (far && age > 45)) {
        this.repair(d)
        continue
      }
      if (!p) continue
      if (!d.copy && (d.broken || d.damage >= 0.2) && Math.hypot(p.x - cx, p.z - cz) < REGISTRY_RANGE)
        d.copy = this.copyFor(p.kind)
      this.poseCopy(d)
      if (d.broken && !fallStateAt(p.kind, age).settled) active = true
      // Downed electrical pole keeps arcing intermittently.
      if (d.broken && this.clock < d.arcUntil && this.clock >= d.arcNext) {
        d.arcNext = this.clock + 0.35 + seededUnit(this.sparkSeed, 9) * 0.9
        const t = Math.min(1, age / 2)
        this.burst(
          p.x + Math.sin(d.fallYaw) * spec!.height * 0.8 * t,
          p.y + 0.4,
          p.z - Math.cos(d.fallYaw) * spec!.height * 0.8 * t,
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
