// Road network data and geometry helpers, shared by the main thread and
// workers. Tiles use the same 2 km, 40-column grid as data.ts: zone()
// maps world x/z (origin offset -40000/-24000) to a tile id. Road.kind
// is 0 surface, 1 bridge, -1 tunnel; tier < 0 is paths, not carriageways.
import { fetchJson, file, read, retryable, RETRY_COOLDOWN_MS } from './data'
export interface Road {
  id: number
  name: string
  tier: number
  lanes: number
  one: boolean
  width: number
  kind: number
  layer?: number
  speedLimit?: number
  surface?: number
  walks?: number
  noPark?: number
  footway?: boolean
  tactile?: boolean
  controls?: [x: number, z: number, kind: number, dir: number][]
  portals?: [start: number, end: number]
  joinStart?: boolean
  joinEnd?: boolean
  points: number[]
}
export type Fixture = [x: number, z: number, kind: number]
// Serialised route row from a routes tile: one/lane flags are 0/1 numbers,
// width is the surveyed carriageway width (0 when unsurveyed), points is a
// flat [x, z, x, z, ...] polyline.
type Raw = [
  id: number,
  name: string,
  tier: number,
  lanes: number,
  one: number,
  width: number,
  kind: number,
  points: number[],
]
// Tile grid: 2 km squares, 40 columns, NW world corner at
// (GRID_WEST, GRID_NORTH). These are grid offsets, not world clamps.
const GRID_WEST = -40000,
  GRID_NORTH = -24000,
  TILE = 2000,
  COLUMNS = 40
export const zone = (x: number, z: number) =>
  Math.floor((x - GRID_WEST) / TILE) + COLUMNS * Math.floor((z - GRID_NORTH) / TILE)
export const bound = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
// Seeded Park-Miller generator. World content must derive from rng(seed),
// never Math.random, so rebuilds and workers agree on placement.
export const rng = (n: number) => {
  let s = (Math.abs(Math.floor(n)) % 2147483646) + 1
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646
}
// Integer survey keys only. A geometric crossing without a shared OSM node
// must never join two carriageways, in particular a bridge and the road below.
export const nodeKey = (x: number, z: number) => Math.round(x * 10) + 1000000 * Math.round(z * 10)

// Tangent circular fillets. Preserve endpoints and surveyed junctions. Limit
// the actual corner displacement to 60 cm and chord error to about 3 cm.
export function soften(v: number[], fixed?: Set<number>) {
  const out = v.slice(0, 2)
  for (let i = 2; i < v.length - 2; i += 2) {
    const x = v[i],
      z = v[i + 1],
      a = x - v[i - 2],
      b = z - v[i - 1],
      c = v[i + 2] - x,
      d = v[i + 3] - z
    const u = Math.hypot(a, b),
      w = Math.hypot(c, d)
    const turn = Math.atan2(a * d - b * c, a * c + b * d),
      theta = Math.abs(turn)
    if (u < 0.75 || w < 0.75 || theta < 0.034 || theta > 1.46 || fixed?.has(nodeKey(x, z))) {
      if (u > 0.04) out.push(x, z)
      continue
    }
    const tangent = Math.min(u * 0.445, w * 0.445, 12, 0.6 / Math.tan(theta * 0.25))
    const radius = tangent / Math.tan(theta * 0.5)
    const step = Math.min(0.17, 2 * Math.acos(Math.max(-1, 1 - 0.03 / radius)))
    const count = Math.max(2, Math.ceil(theta / step))
    const ax = x - (a * tangent) / u,
      az = z - (b * tangent) / u
    const h = (radius * Math.sign(turn)) / u
    for (let j = 0; j <= count; j++) {
      const t = (turn * j) / count,
        si = Math.sin(t),
        co = 1 - Math.cos(t)
      out.push(ax + (a * si - b * co) * h, az + (b * si + a * co) * h)
    }
  }
  out.push(...v.slice(-2))
  return out
}
type IndexedRoad = Road & { bounds: [left: number, top: number, right: number, bottom: number] }
function indexTile(rows: Raw[]) {
  const anchors = new Set<number>(),
    seen = new Set<number>()
  for (const row of rows) {
    const v = row[7]
    for (let i = 0; i < v.length; i += 2) {
      const key = nodeKey(v[i], v[i + 1])
      if (seen.has(key)) anchors.add(key)
      seen.add(key)
    }
  }
  return rows.map((row) => route(row, anchors))
}
export const isPromenade = (name: string) => /^Calçadão (de Copacabana|do Leme|de Camboinhas)$/.test(name)
function route([id, name, tier, lanes, one, w, kind, points]: Raw, fixed: Set<number>): IndexedRoad {
  const width =
    tier === -2
      ? isPromenade(name)
        ? 7.4
        : 2.8
      : tier < 0
        ? 2.85
        : w > 1 && w < 27
          ? w
          : Math.max(tier === 1 ? 5.6 : 3.8, lanes * (tier >= 4 ? 3.38 : 3.04) + 0.48)
  let a = Infinity,
    b = Infinity,
    c = -Infinity,
    d = -Infinity
  for (let i = 0; i < points.length; i += 2) {
    a = Math.min(a, points[i])
    b = Math.min(b, points[i + 1])
    c = Math.max(c, points[i])
    d = Math.max(d, points[i + 1])
  }
  return {
    id,
    name,
    tier,
    lanes,
    one: !!one,
    width,
    kind,
    points: soften(points, fixed),
    bounds: [a, b, c, d],
  }
}
export interface Segment {
  a: number
  b: number
  dx: number
  dz: number
  length: number
  offset: number
  road: Road
  start: number
  end: number
  phase?: number
  walkSpan?: [left: number, right: number]
}
export type Closest = { dist: number; t: number; x: number; z: number; lateral: number }
// Scratch-filling variant for per-candidate loops (locate, nearest, site):
// callers must consume the fields before the next call reuses the object.
export function closestInto(s: Segment, x: number, z: number, out: Closest) {
  const d = bound((x - s.a) * s.dx + (z - s.b) * s.dz, 0, s.length)
  const ex = x - s.a - s.dx * d,
    ez = z - s.b - s.dz * d
  out.dist = Math.hypot(ex, ez)
  out.t = d / s.length
  out.x = x - ex
  out.z = z - ez
  out.lateral = ez * s.dx - ex * s.dz
  return out
}
export function closest(s: Segment, x: number, z: number): Closest {
  return closestInto(s, x, z, { dist: 0, t: 0, x: 0, z: 0, lateral: 0 })
}
export const at = (s: Segment, d: number, side: number): readonly [x: number, z: number] =>
  [s.a + s.dx * d - s.dz * side, s.b + s.dz * d + s.dx * side] as const
// Limit only the short, inside radius. Truncating the outside edges of
// adjacent short chords independently opens a wedge of missing asphalt.
export const cap = (s: Segment, first: boolean, offset: number) =>
  first
    ? Math.min((s.start ?? 0) * offset, s.length * 0.49)
    : s.length + Math.max((s.end ?? 0) * offset, -s.length * 0.49)
export function lanePoint(s: Segment, d: number, side: number) {
  const a = cap(s, true, side),
    b = cap(s, false, side)
  return at(s, a + (b - a) * bound(d / s.length, 0, 1), side)
}
export function chainage(s: Segment, d: number, lateral: number) {
  const a = cap(s, true, lateral),
    b = cap(s, false, lateral)
  return ((d - a) * s.length) / Math.max(0.001, b - a)
}
export type Arm = { s: Segment; first: boolean; x: number; z: number }
export function arms(segments: Segment[], structures = false) {
  const joints = new Map<number, Arm[]>()
  for (const s of segments) {
    if (s.road.tier < 0 || (!structures && s.road.kind)) continue
    for (const first of [true, false]) {
      const k = nodeKey(...at(s, first ? 0 : s.length, 0))
      let list = joints.get(k)
      if (!list) joints.set(k, (list = []))
      const sign = first ? 1 : -1
      list.push({ s, first, x: s.dx * sign, z: s.dz * sign })
    }
  }
  return joints
}
// Match across OSM way splits only on two-leg nodes with compatible widths.
// Each cap is perpendicular to the angular bisector of the entering and
// leaving tangent. Preserve chainage for markings through short named ways.
export function connect(segments: Segment[]) {
  const starts = new Map<number, Segment>(),
    ends = new Map<number, Segment>()
  for (const list of arms(segments, true).values()) {
    if (list.length !== 2) continue
    let [a, b] = list
    if (a.s.road.id === b.s.road.id) continue
    const cosine = a.x * b.x + a.z * b.z
    if (cosine > -0.25) continue
    const m = (a.x * b.z - a.z * b.x) / (1 - cosine)
    if (a.first) a.s.start = m
    else a.s.end = m
    if (b.first) b.s.start = -m
    else b.s.end = -m
    if (Math.abs(a.s.road.width - b.s.road.width) > 0.05) continue
    if (a.first) [a, b] = [b, a]
    if (a.first || !b.first || a.s.road.lanes !== b.s.road.lanes || a.s.road.one !== b.s.road.one) continue
    starts.set(b.s.road.id, a.s)
    ends.set(a.s.road.id, b.s)
  }
  const offset = new Map<number, number>()
  function follow(s: Segment) {
    let id = s.road.id,
      station = 0
    while (!offset.has(id)) {
      offset.set(id, station)
      const next = ends.get(id)
      if (!next) break
      const last = starts.get(next.road.id)!
      station += last.offset + last.length - next.offset
      id = next.road.id
    }
  }
  for (const s of segments) if (!starts.has(s.road.id)) follow(s)
  for (const s of segments) {
    if (!offset.has(s.road.id)) follow(s)
    s.phase = offset.get(s.road.id)
  }
}
export const along = (s: Segment) => Math.atan2(s.dx, -s.dz)
export function appendSegments(segments: Segment[], road: Road, x: number, z: number, radius: number) {
  let offset = 0
  const v = road.points
  for (let k = 2; k < v.length; k += 2) {
    const a = v[k - 2],
      b = v[k - 1],
      u = v[k] - a,
      w = v[k + 1] - b,
      length = Math.hypot(u, w)
    if (length < 0.05) continue
    // The shared miter at each bend keeps both edges of neighboring strips coincident.
    const dx = u / length,
      dz = w / length
    const miter = (ex: number, ez: number) => {
      const l = Math.hypot(ex, ez)
      if (l < 0.05) return 0
      return bound((dz * ex - dx * ez) / Math.max(0.001, l + dx * ex + dz * ez), -0.8, 0.8)
    }
    const start = k > 2 ? miter(a - v[k - 4], b - v[k - 3]) : 0
    const end = k < v.length - 2 ? miter(v[k + 2] - v[k], v[k + 3] - v[k + 1]) : 0
    const count = Math.ceil(length / 65)
    const probe: Closest = { dist: 0, t: 0, x: 0, z: 0, lateral: 0 }
    for (let step = 0; step < count; step++) {
      const t = step / count
      const s = {
        a: a + t * u,
        b: b + t * w,
        dx,
        dz,
        length: length / count,
        offset: offset + t * length,
        road,
        start: step ? 0 : start,
        end: step === count - 1 ? end : 0,
      }
      if (closestInto(s, x, z, probe).dist < radius) segments.push(s)
    }
    offset += length
  }
}
// Tile promises are cached (LRU, 24) and double as in-flight dedupe.
// Catalogue promises use data.ts retryable(): reset on reject with a
// 10 s negative-cache cooldown — one transient failure must neither
// disable roads for the session nor become a per-frame request storm.
// A failed tile entry is kept for the same cooldown (callers re-throw
// the same rejection, no network), then dropped so a later refresh
// retries it for real.
export class Roads {
  private details = retryable(() =>
    read('data/streetscape.bin').then(
      (buf) =>
        JSON.parse(new TextDecoder().decode(buf)) as Record<
          number,
          [
            surface: number,
            walks: number,
            noPark: number,
            controls: [x: number, z: number, kind: number, dir: number][],
          ]
        >,
    ),
  )
  private speed = retryable(() =>
    read('data/limites.bin').then(
      (buf) => JSON.parse(new TextDecoder().decode(buf)) as Record<number, number>,
    ),
  )
  private excluded = retryable(() =>
    fetchJson<number[]>('data/overlaps.json').then((list) => new Set(list)),
  )
  files = new Map<number, Promise<[IndexedRoad[], Fixture[]]>>()
  private failedTiles = new Map<number, number>()
  private valid = retryable(() => fetchJson<number[]>('data/routes.json').then((a) => new Set(a)))
  async tile(id: number): Promise<[IndexedRoad[], Fixture[]]> {
    if (!(await this.valid()).has(id)) return [[], []]
    const hit = this.files.get(id)
    if (hit) {
      const failedAt = this.failedTiles.get(id)
      if (!failedAt || Date.now() - failedAt < RETRY_COOLDOWN_MS) {
        this.files.delete(id)
        this.files.set(id, hit)
        return hit
      }
      // Cooldown over: drop the negative entry and retry for real.
      this.files.delete(id)
      this.failedTiles.delete(id)
    }
    if (this.files.size > 24) {
      const evicted = this.files.keys().next().value!
      this.files.delete(evicted)
      this.failedTiles.delete(evicted)
    }
    const loading = Promise.all([
      read(file('routes', id)),
      this.excluded(),
      this.speed(),
      this.details(),
    ]).then(([buf, excluded, speed, details]) => {
      const [rows, items]: [Raw[], Fixture[]] = JSON.parse(new TextDecoder().decode(buf))
      const ways = indexTile(rows.filter((row) => !excluded.has(row[0])))
      for (const road of ways) {
        if (speed[road.id]) road.speedLimit = speed[road.id]
        const row = details[road.id]
        if (row) {
          road.surface = row[0]
          road.walks = row[1]
          road.noPark = row[2]
          if (row[3].length) road.controls = row[3]
        }
      }
      return [ways, items] as [IndexedRoad[], Fixture[]]
    })
    this.files.set(id, loading)
    loading.then(
      () => this.failedTiles.delete(id),
      () => {
        // Negative-cache for the cooldown; tile() drops and retries
        // after it. Identity check: an evicted/replaced entry must not
        // mark its successor as failed.
        if (this.files.get(id) === loading) this.failedTiles.set(id, Date.now())
      },
    )
    return loading
  }
  async local(x: number, z: number, radius: number) {
    const requests = []
    const i0 = Math.floor((x - radius - GRID_WEST) / TILE),
      i1 = Math.floor((x + radius - GRID_WEST) / TILE),
      j0 = Math.floor((z - radius - GRID_NORTH) / TILE),
      j1 = Math.floor((z + radius - GRID_NORTH) / TILE)
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++)
        requests.push(this.tile(j * COLUMNS + i))
    // The same way can arrive from several tiles; dedupe by road id so
    // its segments (and any traffic on them) are built only once.
    const seen = new Set<number>(),
      segments: Segment[] = [],
      items: Fixture[] = []
    for (const [roads, fixtures] of await Promise.all(requests)) {
      for (const f of fixtures) if (Math.hypot(f[0] - x, f[1] - z) < radius) items.push(f)
      for (const road of roads) {
        if (seen.has(road.id)) continue
        const [left, top, right, bottom] = road.bounds
        if (left > x + radius || right < x - radius || top > z + radius || bottom < z - radius) continue
        seen.add(road.id)
        appendSegments(segments, road, x, z, radius)
      }
    }
    connect(segments)
    return { segments, items }
  }
  async nearest(x: number, z: number, walking = false) {
    for (const r of [360, 2300, 6800]) {
      const { segments } = await this.local(x, z, r)
      let best = Infinity,
        hit
      const test: Closest = { dist: 0, t: 0, x: 0, z: 0, lateral: 0 }
      for (const s of segments) {
        if (s.road.tier < 1 || s.road.kind < 0) continue
        closestInto(s, x, z, test)
        const score = test.dist + (6 - s.road.tier) * (r === 360 ? 11 : 3) + (s.road.name ? 0 : 40)
        if (score < best) {
          best = score
          const side =
            walking && !s.road.kind
              ? s.road.width / 2 + 0.88
              : s.road.one
                ? s.road.lanes % 2
                  ? 0
                  : s.road.width / s.road.lanes / 2
                : s.road.width * 0.25
          hit = { x: test.x - s.dz * side, z: test.z + s.dx * side, bearing: along(s), s }
        }
      }
      if (hit) return hit
    }
  }
}

// Project an arbitrary world point onto the lane cross-section. Preserve
// unknown direction on single-lane two-way roads and on the middle lane
// where survey tags cannot resolve the split of an odd number of lanes.
export function laneFrame(s: Segment, x: number, z: number) {
  const p = closest(s, x, z),
    r = s.road
  const d = bound(chainage(s, p.t * s.length, p.lateral), 0, s.length)
  const count = Math.max(1, r.lanes),
    width = r.width / count
  const lanes = Array.from({ length: count }, (_, index) => {
    const offset = (index + 0.5) * width - r.width * 0.5
    const [u, v] = lanePoint(s, d, offset)
    const direction = r.one ? 1 : Math.sign(2 * index + 1 - count)
    return { index, x: u, z: v, direction }
  })
  return {
    id: r.id,
    name: r.name,
    station: s.offset + d,
    bearing: along(s),
    oneWay: r.one,
    laneWidth: width,
    laneIndex: bound(Math.floor((p.lateral + r.width * 0.5) / width), 0, count - 1),
    lanes,
  }
}
