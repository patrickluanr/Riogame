// Pure pedestrian attractor registry: places that draw scenario agents
// (queues, sitters, vendors, browsers) and shape the ambient density field.
//
// No imports, no DOM, no Three: inputs are structural tuples matching the
// bundled data shapes, so this module is unit-testable in Node and safe to
// build in a worker. The integrator feeds it shops (lojas.bin rows),
// facilities/courts (espacos.bin rows), road controls / fixtures (bus stops
// are kind 3 in both), plus explicit points for procedural props that have
// no data row (promenade kiosks/carrinhos, beach postos).
//
// Determinism: ids derive from kind + decimetre-rounded position + detail,
// queries sort by (distance, id), and weightedPick takes the caller's seeded
// rng. Nothing here uses unseeded randomness.

export type AttractorKind =
  | 'busStop'
  | 'bench'
  | 'kiosk'
  | 'shopfront'
  | 'metro'
  | 'gym'
  | 'court'
  | 'beachPost'

export type AttractorWeather = 'clear' | 'mist' | 'rain' | 'clearing'

export interface Attractor {
  id: string
  kind: AttractorKind
  x: number
  z: number
  /** Facing yaw, radians clockwise from north, when the source knows it. */
  yaw?: number
  /** Scenario agents this site can plausibly hold (queue length, sitters…). */
  capacity: number
  /** Density-field influence radius, metres. */
  radius: number
  /** Base draw before hour/weather curves; ~1 is an ordinary site. */
  weight: number
  label?: string
  /** Shop OSM kind, court sport code, etc. — refines the activity curve. */
  detail?: string
}

// Structural input rows (compatible with lojas.ts Shop, espacos.ts
// Facility/Court, roads.ts controls and Fixture).
export type ShopRow = readonly [x: number, z: number, name: string, kind: string]
export type FacilityRow = readonly [x: number, z: number, kind: string, name: string]
export type CourtRow = readonly [
  x: number,
  z: number,
  angle: number,
  length: number,
  width: number,
  sport: number,
  surface: string,
]
export type ControlRow = readonly [x: number, z: number, kind: number, dir: number]
export type FixtureRow = readonly [x: number, z: number, kind: number]

export interface AttractorPoint {
  kind: AttractorKind
  x: number
  z: number
  yaw?: number
  capacity?: number
  radius?: number
  weight?: number
  label?: string
  detail?: string
}

export interface AttractorSources {
  shops?: Iterable<ShopRow>
  facilities?: Iterable<FacilityRow>
  courts?: Iterable<CourtRow>
  controls?: Iterable<ControlRow>
  fixtures?: Iterable<FixtureRow>
  points?: Iterable<AttractorPoint>
}

export interface ActivityContext {
  /** Hour of day, 0–24 (fractional ok, wraps). Game time runs 5–20. */
  hour: number
  weather?: AttractorWeather
  weekend?: boolean
}

export interface DensitySample {
  /** Soft-capped 0–1 crowd pressure at the point. */
  density: number
  /** Uncapped weighted sum, for comparing sites. */
  raw: number
  byKind: Partial<Record<AttractorKind, number>>
}

const DEFAULTS: Record<AttractorKind, { capacity: number; radius: number; weight: number }> = {
  busStop: { capacity: 8, radius: 45, weight: 1 },
  bench: { capacity: 3, radius: 25, weight: 0.45 },
  kiosk: { capacity: 6, radius: 50, weight: 1.1 },
  shopfront: { capacity: 4, radius: 40, weight: 0.8 },
  metro: { capacity: 24, radius: 90, weight: 1.8 },
  gym: { capacity: 8, radius: 45, weight: 0.7 },
  court: { capacity: 14, radius: 70, weight: 1.2 },
  beachPost: { capacity: 10, radius: 90, weight: 1.3 },
}

const finite = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback)
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
// Caps keep a malformed record (or a hand-built registry entry) from
// turning the density field or a query into an unbounded scan/sum.
const MAX_WEIGHT = 10
const MAX_RADIUS = 500
const MAX_CAPACITY = 1000
const boundedWeight = (v: number, fallback: number) => clamp(finite(v, fallback), 0, MAX_WEIGHT)

export function attractorId(kind: AttractorKind, x: number, z: number, detail = ''): string {
  return `${kind}:${Math.round(x * 10)}:${Math.round(z * 10)}${detail ? `:${detail}` : ''}`
}

function make(point: AttractorPoint): Attractor | undefined {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.z)) return undefined
  const d = DEFAULTS[point.kind]
  if (!d) return undefined
  const detail = point.detail ?? ''
  return {
    id: attractorId(point.kind, point.x, point.z, detail),
    kind: point.kind,
    x: point.x,
    z: point.z,
    ...(point.yaw !== undefined && Number.isFinite(point.yaw) ? { yaw: point.yaw } : {}),
    capacity: clamp(
      Math.round(finite(point.capacity ?? d.capacity, d.capacity)),
      0,
      MAX_CAPACITY,
    ),
    radius: clamp(finite(point.radius ?? d.radius, d.radius), 1, MAX_RADIUS),
    weight: boundedWeight(point.weight ?? d.weight, d.weight),
    ...(point.label ? { label: point.label } : {}),
    ...(detail ? { detail } : {}),
  }
}

// Shop kinds that draw a standing crowd vs a passing glance.
const SHOP_WEIGHT: Record<string, number> = {
  restaurant: 1.2,
  fast_food: 1.15,
  cafe: 1.1,
  bar: 1.15,
  pub: 1.15,
  bakery: 1.05,
  supermarket: 1.1,
  mall: 1.5,
  department_store: 1.3,
  pharmacy: 0.85,
  convenience: 0.9,
  ice_cream: 1,
  beverages: 0.9,
}

const FACILITY_KIND: Record<string, AttractorKind> = {
  bench: 'bench',
  metro: 'metro',
  gym: 'gym',
}

/** Build attractors from bundled-data rows plus explicit prop points. */
export function buildAttractors(sources: AttractorSources): Attractor[] {
  const out: Attractor[] = []
  const push = (point: AttractorPoint) => {
    const a = make(point)
    if (a) out.push(a)
  }
  for (const [x, z, name, kind] of sources.shops ?? [])
    push({
      kind: kind === 'kiosk' ? 'kiosk' : 'shopfront',
      x,
      z,
      label: name,
      detail: kind,
      weight: (SHOP_WEIGHT[kind] ?? 0.75) * (kind === 'kiosk' ? 1.1 : 1),
    })
  for (const [x, z, kind, name] of sources.facilities ?? []) {
    const mapped = FACILITY_KIND[kind]
    if (mapped) push({ kind: mapped, x, z, label: name || undefined, detail: kind })
  }
  for (const [x, z, angle, length, width, sport] of sources.courts ?? []) {
    const area = Math.abs(finite(length, 0) * finite(width, 0))
    push({
      kind: 'court',
      x,
      z,
      yaw: angle,
      detail: `sport${sport}`,
      capacity: clamp(Math.round(area / 90), 6, 30),
      weight: 0.9 + clamp(area / 4000, 0, 0.7),
    })
  }
  // Bus stops are control/fixture kind 3 (scripts/roads.py); dir is the
  // travel direction sign, not a yaw, so it is kept only as detail.
  for (const [x, z, kind, dir] of sources.controls ?? [])
    if (kind === 3) push({ kind: 'busStop', x, z, detail: dir < 0 ? 'rev' : 'fwd' })
  for (const [x, z, kind] of sources.fixtures ?? [])
    if (kind === 3) push({ kind: 'busStop', x, z })
  for (const point of sources.points ?? []) push(point)
  return mergeAttractors(out)
}

/**
 * Dedupe by id (same kind/site/detail), keeping the strongest record.
 * Overlapping tiles therefore merge without double-counting a site.
 * Output order is deterministic: by id.
 */
export function mergeAttractors(attractors: Iterable<Attractor>): Attractor[] {
  const byId = new Map<string, Attractor>()
  for (const raw of attractors) {
    // Records can arrive hand-built (registry merge, tests, future
    // callers), bypassing make(): re-validate so NaN/Infinity/negative
    // weights, radii or capacities never reach queries or density sums.
    const a = make(raw)
    if (!a) continue
    const prev = byId.get(a.id)
    if (!prev) {
      byId.set(a.id, a)
      continue
    }
    byId.set(a.id, {
      ...prev,
      yaw: prev.yaw ?? a.yaw,
      label: prev.label ?? a.label,
      capacity: Math.max(prev.capacity, a.capacity),
      radius: Math.max(prev.radius, a.radius),
      weight: Math.max(prev.weight, a.weight),
    })
  }
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

// --- Activity curves -------------------------------------------------------
// Anchor tables [hour, level]; linearly interpolated, wrapping at 24.
// Levels are relative: 1 ≈ the site's normal busy hour.

type Curve = readonly (readonly [hour: number, level: number])[]

const CURVES: Record<AttractorKind, Curve> = {
  // Commute peaks, midday shoulder, thin late evening.
  busStop: [[0, 0.08], [5, 0.25], [7, 0.95], [9, 0.7], [12, 0.65], [17, 1], [19, 0.8], [21, 0.35], [24, 0.08]],
  bench: [[0, 0.05], [6, 0.35], [9, 0.6], [12, 0.55], [16, 0.85], [19, 0.9], [21, 0.4], [24, 0.05]],
  kiosk: [[0, 0.05], [7, 0.45], [10, 0.8], [13, 1], [16, 0.95], [19, 0.85], [21, 0.35], [24, 0.05]],
  shopfront: [[0, 0.04], [7, 0.35], [9, 0.75], [12, 1], [15, 0.9], [18, 0.95], [20, 0.55], [22, 0.15], [24, 0.04]],
  metro: [[0, 0.06], [5.5, 0.4], [7.5, 1], [9.5, 0.7], [12, 0.65], [17.5, 1], [20, 0.55], [22, 0.2], [24, 0.06]],
  // Outdoor gyms: dawn exercisers and after-work peak, midday heat dip.
  gym: [[0, 0.03], [5.5, 0.7], [7.5, 0.9], [10, 0.4], [13, 0.25], [16, 0.6], [18.5, 1], [20.5, 0.6], [24, 0.03]],
  court: [[0, 0.02], [7, 0.35], [10, 0.55], [13, 0.35], [16, 0.8], [18.5, 1], [20.5, 0.7], [24, 0.02]],
  beachPost: [[0, 0.02], [6, 0.3], [8, 0.65], [11, 1], [14, 1], [17, 0.85], [19, 0.45], [21, 0.12], [24, 0.02]],
}

// Shop-kind overrides on the shopfront curve shape.
const SHOP_CURVES: Record<string, Curve> = {
  bakery: [[0, 0.05], [6, 0.9], [8, 1], [10, 0.6], [12, 0.5], [16, 0.75], [19, 0.6], [21, 0.15], [24, 0.05]],
  cafe: [[0, 0.04], [7, 0.85], [9, 0.9], [12, 0.7], [15, 0.85], [18, 0.7], [20, 0.3], [24, 0.04]],
  restaurant: [[0, 0.05], [11, 0.7], [12.5, 1], [14.5, 0.45], [18, 0.6], [20, 1], [22, 0.4], [24, 0.05]],
  fast_food: [[0, 0.1], [11, 0.75], [13, 1], [16, 0.6], [19, 0.95], [22, 0.4], [24, 0.1]],
  bar: [[0, 0.15], [11, 0.3], [13, 0.45], [17, 0.8], [19, 1], [22, 0.9], [24, 0.15]],
  pub: [[0, 0.15], [11, 0.3], [13, 0.45], [17, 0.8], [19, 1], [22, 0.9], [24, 0.15]],
  pharmacy: [[0, 0.15], [7, 0.6], [9, 0.85], [13, 0.8], [18, 0.9], [21, 0.5], [24, 0.15]],
  supermarket: [[0, 0.05], [8, 0.6], [11, 0.85], [14, 0.8], [18, 1], [20.5, 0.7], [22, 0.2], [24, 0.05]],
  mall: [[0, 0.02], [10, 0.55], [13, 0.85], [16, 1], [19, 0.95], [21, 0.5], [24, 0.02]],
  department_store: [[0, 0.02], [9, 0.6], [13, 0.9], [17, 1], [20, 0.6], [24, 0.02]],
  ice_cream: [[0, 0.03], [11, 0.6], [14, 1], [17, 0.9], [20, 0.5], [24, 0.03]],
  convenience: [[0, 0.25], [7, 0.7], [12, 0.8], [18, 0.9], [22, 0.5], [24, 0.25]],
}

// Weather multipliers: rain empties outdoor leisure, slightly concentrates
// transit/shelter; mist is a mild version; clearing is near-clear.
const WEATHER: Record<AttractorWeather, Partial<Record<AttractorKind, number>>> = {
  clear: {},
  clearing: { beachPost: 0.8, court: 0.85, gym: 0.9, kiosk: 0.9 },
  mist: { beachPost: 0.55, court: 0.75, gym: 0.8, bench: 0.7, kiosk: 0.85 },
  rain: {
    beachPost: 0.08,
    court: 0.15,
    gym: 0.3,
    bench: 0.25,
    kiosk: 0.45,
    shopfront: 0.75,
    busStop: 1.15,
    metro: 1.1,
  },
}

const WEEKEND: Partial<Record<AttractorKind, number>> = {
  beachPost: 1.45,
  court: 1.4,
  kiosk: 1.3,
  bench: 1.2,
  gym: 1.1,
  shopfront: 1.1,
  busStop: 0.65,
  metro: 0.6,
}

function sampleCurve(curve: Curve, hour: number): number {
  const h = ((finite(hour, 12) % 24) + 24) % 24
  for (let i = 1; i < curve.length; i++) {
    const [h1, v1] = curve[i]
    if (h <= h1) {
      const [h0, v0] = curve[i - 1]
      return h1 === h0 ? v1 : v0 + ((v1 - v0) * (h - h0)) / (h1 - h0)
    }
  }
  return curve[curve.length - 1][1]
}

/**
 * Relative activity of a site kind at an hour/weather/weekend, ~0–1.5.
 * `detail` refines shopfronts by OSM shop kind. Pure and total: every
 * finite or non-finite hour yields a finite level.
 */
export function activityWeight(
  kind: AttractorKind,
  context: ActivityContext,
  detail = '',
): number {
  const curve =
    (kind === 'shopfront' || kind === 'kiosk' ? SHOP_CURVES[detail] : undefined) ?? CURVES[kind]
  if (!curve) return 0
  let level = sampleCurve(curve, context.hour)
  level *= (WEATHER[context.weather ?? 'clear'] ?? WEATHER.clear)[kind] ?? 1
  if (context.weekend) level *= WEEKEND[kind] ?? 1
  return clamp(level, 0, 1.6)
}

/** Expected scenario agents at a site right now (capacity × activity). */
export function expectedOccupancy(attractor: Attractor, context: ActivityContext): number {
  const capacity = clamp(finite(attractor.capacity, 0), 0, MAX_CAPACITY)
  return capacity * clamp(activityWeight(attractor.kind, context, attractor.detail), 0, 1)
}

// --- Registry --------------------------------------------------------------

export interface QueryOptions {
  kinds?: readonly AttractorKind[]
  limit?: number
}

const CELL = 50

export class AttractorRegistry {
  readonly attractors: Attractor[]
  private grid = new Map<string, Attractor[]>()
  private maxRadius = 0

  constructor(attractors: Iterable<Attractor> = []) {
    this.attractors = mergeAttractors(attractors)
    for (const a of this.attractors) {
      this.maxRadius = Math.max(this.maxRadius, a.radius)
      const key = `${Math.floor(a.x / CELL)}:${Math.floor(a.z / CELL)}`
      const cell = this.grid.get(key)
      if (cell) cell.push(a)
      else this.grid.set(key, [a])
    }
  }

  static build(sources: AttractorSources): AttractorRegistry {
    return new AttractorRegistry(buildAttractors(sources))
  }

  get size(): number {
    return this.attractors.length
  }

  /** New registry combining both; overlapping sites dedupe by id. */
  merge(other: AttractorRegistry | Iterable<Attractor>): AttractorRegistry {
    return new AttractorRegistry([
      ...this.attractors,
      ...(other instanceof AttractorRegistry ? other.attractors : other),
    ])
  }

  /**
   * Unsorted candidates within radius. A radius of Infinity (or one so
   * large the grid span dwarfs the registry) scans the record list
   * directly — bounded by registry size — instead of iterating an
   * unbounded range of grid cells. NaN/negative radii match nothing.
   */
  private candidates(
    x: number,
    z: number,
    radius: number,
    kinds?: ReadonlySet<AttractorKind>,
  ): { a: Attractor; d: number }[] {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !(radius >= 0)) return []
    const found: { a: Attractor; d: number }[] = []
    const consider = (a: Attractor) => {
      if (kinds && !kinds.has(a.kind)) return
      const d = Math.hypot(a.x - x, a.z - z)
      if (d <= radius) found.push({ a, d })
    }
    const span = Number.isFinite(radius) ? Math.floor((2 * radius) / CELL) + 1 : Infinity
    if (!Number.isFinite(radius) || span * span > Math.max(1024, this.attractors.length * 4)) {
      for (const a of this.attractors) consider(a)
      return found
    }
    const x0 = Math.floor((x - radius) / CELL),
      z0 = Math.floor((z - radius) / CELL)
    // Iterate by offset, not by cell coordinate: with a huge finite
    // centre (1e308) `cx++` never advances and the loop hangs. The span
    // is already bounded by the scan fallback above.
    for (let i = 0; i < span; i++)
      for (let j = 0; j < span; j++)
        for (const a of this.grid.get(`${x0 + i}:${z0 + j}`) ?? []) consider(a)
    return found
  }

  /** All attractors within radius, nearest first (ties by id). */
  query(x: number, z: number, radius: number, options: QueryOptions = {}): Attractor[] {
    const kinds = options.kinds ? new Set(options.kinds) : undefined
    const found = this.candidates(x, z, radius, kinds)
    const byDistance = (p: { a: Attractor; d: number }, q: { a: Attractor; d: number }) =>
      p.d - q.d || (p.a.id < q.a.id ? -1 : p.a.id > q.a.id ? 1 : 0)
    if (options.limit === undefined) return found.sort(byDistance).map(({ a }) => a)
    const limit = clamp(Math.floor(finite(options.limit, 0)), 0, found.length)
    if (!limit) return []
    if (limit >= found.length) return found.sort(byDistance).map(({ a }) => a)
    // Bounded top-k: keep only the `limit` nearest (insertion into a
    // short sorted list) instead of sorting every candidate when the
    // caller asked for one or a handful.
    const best: { a: Attractor; d: number }[] = []
    for (const entry of found) {
      if (best.length === limit && byDistance(entry, best[best.length - 1]) >= 0) continue
      let i = best.length
      while (i > 0 && byDistance(entry, best[i - 1]) < 0) i--
      best.splice(i, 0, entry)
      if (best.length > limit) best.pop()
    }
    return best.map(({ a }) => a)
  }

  nearest(
    x: number,
    z: number,
    options: QueryOptions & { maxDistance?: number } = {},
  ): Attractor | undefined {
    return this.query(x, z, options.maxDistance ?? 400, { ...options, limit: 1 })[0]
  }

  /**
   * Crowd-pressure field at a point: Gaussian falloff per site scaled by
   * weight × activity. `density` soft-caps via raw/(raw+2.5) so a lone
   * bench reads ~0.1, a commercial corner ~0.5, a metro+shops cluster ~0.8.
   */
  densityAt(x: number, z: number, context: ActivityContext, kinds?: readonly AttractorKind[]): DensitySample {
    const byKind: Partial<Record<AttractorKind, number>> = {}
    let raw = 0
    // Falloff drops under the 0.01 cutoff at ~1.52 radii, so reach that
    // far for the widest site present (default sites: 90 m -> ~137 m;
    // the old fixed 270 m query also paid for a full sort per call).
    // Density is a sum: candidate order does not matter, no sort.
    const reach = Math.max(1, 1.52 * this.maxRadius)
    for (const { a, d } of this.candidates(x, z, reach, kinds ? new Set(kinds) : undefined)) {
      const sigma = a.radius / 2
      const falloff = Math.exp(-(d * d) / (2 * sigma * sigma))
      if (falloff < 0.01) continue
      const contribution =
        a.weight * activityWeight(a.kind, context, a.detail) * falloff
      raw += contribution
      byKind[a.kind] = (byKind[a.kind] ?? 0) + contribution
    }
    return { density: raw / (raw + 2.5), raw, byKind }
  }

  /**
   * Pick a scenario site near a point, weighted by weight × activity ×
   * proximity. `random` must be the caller's seeded rng (roads.ts rng).
   */
  weightedPick(
    x: number,
    z: number,
    radius: number,
    context: ActivityContext,
    random: () => number,
    options: QueryOptions = {},
  ): Attractor | undefined {
    if (!(radius >= 0)) return undefined
    const candidates = this.query(x, z, radius, options)
    let total = 0
    const weights = candidates.map((a) => {
      const d = Math.hypot(a.x - x, a.z - z)
      const w =
        boundedWeight(a.weight, 0) *
        activityWeight(a.kind, context, a.detail) *
        (Number.isFinite(radius) ? Math.exp(-d / Math.max(radius, 1)) : 1)
      total += w
      return w
    })
    if (!(total > 0)) return undefined
    let roll = clamp(finite(random(), 0), 0, 0.999999) * total
    for (let i = 0; i < candidates.length; i++) {
      roll -= weights[i]
      if (roll < 0) return candidates[i]
    }
    return candidates[candidates.length - 1]
  }
}

/** Standalone density field over a plain attractor list. */
export function densityField(
  attractors: Iterable<Attractor>,
  x: number,
  z: number,
  context: ActivityContext,
): DensitySample {
  return new AttractorRegistry(attractors).densityAt(x, z, context)
}

/**
 * Ambient spawn multiplier for a street slot at (x, z): a quiet residential
 * slot still spawns occasionally (0.25 floor), a hot cluster up to ~2.2.
 * Multiply into the seeded slot acceptance weight; do not raise the cap.
 */
export function spawnMultiplier(sample: DensitySample): number {
  return 0.25 + 1.95 * clamp(finite(sample.density, 0), 0, 1)
}
