// Pure pedestrian sidewalk graph: nodes/edges built from road strips,
// A* routing, destination weighting, and crossing helpers (signal phase,
// gap acceptance). No imports and no unseeded randomness: the module runs in the
// paving worker, on the main thread, and under Node tests unchanged, and
// identical inputs always produce identical node/edge ids.
//
// Inputs are structural subsets of the real data so callers pass strips
// directly: WalkStripInput matches surface.ts Strip (Segment + crossings /
// signals / corners), WalkStepsInput matches a survey 'steps' path from
// utilities.ts (width + XY polyline). Heights are not stored on edges
// (single height source stays locate()/grade); an optional heightAt probe
// only feeds slope cost at build time.
//
// Geometry conventions mirror roads.ts: a strip runs from (a, b) along
// unit (dx, dz) for `length` metres, `offset` is its station along the
// road, and lateral side s sits at (a + dx*d - dz*s, b + dz*d + dx*s).
// Junction joins use the same decimetre integer node key as roads.nodeKey:
// a geometric crossing without a shared endpoint never joins two roads,
// so a bridge over a street cannot leak pedestrians onto it (kind != 0
// strips are skipped entirely for now; deck sidewalks are unknown data).

export type WalkNodeKind = 'sidewalk' | 'corner' | 'crossing' | 'footway' | 'steps'
export type WalkEdgeKind = 'sidewalk' | 'corner' | 'crossing' | 'footway' | 'steps' | 'link'

export interface WalkRoadInput {
  id: number
  tier: number
  kind: number
  width: number
  name?: string
  walks?: number
  surface?: number
}
export interface WalkStripInput {
  a: number
  b: number
  dx: number
  dz: number
  length: number
  offset: number
  road: WalkRoadInput
  walkSpan?: readonly [left: number, right: number]
  /** Local stations of mapped crossings (Strip.crossings). */
  crossings?: readonly number[]
  /** Signal fixtures, d = global station (Strip.signals). */
  signals?: readonly { d: number; axis: number }[]
  /** Junction corner arcs (Strip.corners); only tip/radius are read. */
  corners?: readonly {
    x: number
    z: number
    radius: number
    from: number
    sweep: number
    tip: readonly [number, number]
  }[]
}
export interface WalkStepsInput {
  id?: number
  width: number
  points: readonly (readonly [number, number])[]
}
export interface WalkAttractor {
  x: number
  z: number
  /** Relative pull (shop cluster ~1, metro entrance ~3, bench ~0.3). */
  weight: number
  kind?: string
}
export interface WalkGraphInput {
  strips: readonly WalkStripInput[]
  steps?: readonly WalkStepsInput[]
  attractors?: readonly WalkAttractor[]
}
export interface WalkGraphOptions {
  /** Real walkWidth() from surface.ts; defaults to a local replica. */
  walkWidth?: (strip: WalkStripInput, side: number) => number
  /** Ground height probe for slope cost; defaults to flat. */
  heightAt?: (x: number, z: number) => number
  /** Cost multiplier per strip (surface quality); defaults to 1. */
  surfaceFactor?: (strip: WalkStripInput) => number
  /** Metre-equivalent penalty per mapped crossing. Default 4. */
  crossingPenalty?: number
  /** Metre-equivalent penalty per inferred corner crossing. Default 6. */
  inferredCrossingPenalty?: number
  /** Snap radius for footway/steps endpoints. Default 3 m. */
  snapRadius?: number
}

export interface WalkNode {
  id: number
  key: string
  kind: WalkNodeKind
  x: number
  z: number
  roadId?: number
  /** Lateral side sign: -1, 0 (centreline), or 1. */
  side: number
  /** Global station along the road, when the node sits on a strip. */
  station?: number
  /** Destination pull from nearby attractors plus a small kind base. */
  attractiveness: number
}
export interface WalkCrossingInfo {
  /** True when from mapped crossing data, false when inferred at a corner. */
  mapped: boolean
  /** Signal axis of the crossed road (streetscape convention), if signalised. */
  signalAxis?: number
  /** Carriageway width being crossed, metres. */
  roadWidth: number
}
export interface WalkEdge {
  id: number
  from: number
  to: number
  kind: WalkEdgeKind
  length: number
  /** Usable width, metres (min of the two sides for crossings). */
  width: number
  /** A* cost in metre-equivalents; always >= 0.6 * length. */
  cost: number
  roadId?: number
  side: number
  /** Suggested speed multiplier (crossings hurry, steps crawl). */
  speedFactor: number
  /** Signed height change from->to when heightAt was supplied. */
  rise: number
  crossing?: WalkCrossingInfo
}
export interface WalkGraph {
  nodes: WalkNode[]
  edges: WalkEdge[]
  /** adjacency[nodeId] = outgoing half-edges (edges are undirected). */
  adjacency: { edge: number; to: number }[][]
}
export interface WalkRoute {
  nodes: number[]
  edges: number[]
  cost: number
  length: number
}

const bound = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const finiteOr = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback)
const nonNegative = (v: number, fallback: number) => Math.max(0, finiteOr(v, fallback))
// Must match roads.nodeKey exactly (decimetre integer join key).
const nodeKey = (x: number, z: number) => Math.round(x * 10) + 1000000 * Math.round(z * 10)
const at = (s: WalkStripInput, d: number, side: number): [number, number] => [
  s.a + s.dx * d - s.dz * side,
  s.b + s.dz * d + s.dx * side,
]

// Replica of surface.walkWidth (kept import-free); callers with the real
// function should inject it via options so the two can never drift.
function defaultWalkWidth(s: WalkStripInput, side = 0): number {
  if (s.walkSpan) return side ? s.walkSpan[side > 0 ? 1 : 0] : Math.max(...s.walkSpan)
  const r = s.road
  const bits = r.walks ?? 0
  if (r.kind || r.tier < 0 || r.tier === 6 || bits === 4 || (!bits && !r.tier)) return 0
  if (bits && side && !(bits & (side > 0 ? 1 : 2))) return 0
  if (/^Avenida (Atlântica|Delfim Moreira|Vieira Souto|Lúcio Costa)$/.test(r.name ?? '')) return 2.16
  if (r.tier === 0) return 1.27
  if (bits === 3 && r.tier > 2) return 2.12
  return 1.69
}

interface ArmEnd {
  strip: WalkStripInput
  first: boolean
  cx: number
  cz: number
  /** Outward direction away from the junction centre. */
  ox: number
  oz: number
  /** Sidewalk end nodes per side sign, filled during strip processing. */
  ends: Map<number, number>
}

export function buildWalkGraph(input: WalkGraphInput, options: WalkGraphOptions = {}): WalkGraph {
  const walkWidth = options.walkWidth ?? defaultWalkWidth
  const heightAt = options.heightAt ?? (() => 0)
  const surfaceFactor = options.surfaceFactor ?? (() => 1)
  const crossingPenalty = nonNegative(options.crossingPenalty ?? 4, 4)
  const inferredPenalty = nonNegative(options.inferredCrossingPenalty ?? 6, 6)
  // Cap the snap search: an unbounded radius would make the grid scan
  // below quadratic in the radius instead of neighbourhood-sized.
  const snapRadius = bound(nonNegative(options.snapRadius ?? 3, 3), 0, 30)

  const nodes: WalkNode[] = []
  const edges: WalkEdge[] = []
  const byKey = new Map<string, number>()
  const edgeSeen = new Set<string>()

  function node(
    key: string,
    kind: WalkNodeKind,
    x: number,
    z: number,
    side: number,
    roadId?: number,
    station?: number,
  ): number {
    const hit = byKey.get(key)
    if (hit !== undefined) return hit
    const id = nodes.length
    byKey.set(key, id)
    nodes.push({
      id,
      key,
      kind,
      x,
      z,
      side,
      roadId,
      station,
      attractiveness: kind === 'crossing' ? 0.2 : kind === 'footway' ? 0.1 : 0,
    })
    return id
  }

  function edge(
    from: number,
    to: number,
    kind: WalkEdgeKind,
    width: number,
    factor: number,
    side: number,
    roadId?: number,
    crossing?: WalkCrossingInfo,
    penalty = 0,
  ): number {
    if (from === to) return -1
    const a = nodes[from]
    const b = nodes[to]
    const length = Math.hypot(b.x - a.x, b.z - a.z)
    if (length < 0.05 && kind !== 'link') return -1
    const dedupe = `${Math.min(from, to)}:${Math.max(from, to)}:${kind}`
    if (edgeSeen.has(dedupe)) return -1
    const rise = finiteOr(heightAt(b.x, b.z) - heightAt(a.x, a.z), 0)
    const grade = length > 0.05 ? Math.abs(rise) / length : 0
    // A non-steps edge steeper than 25% is a data artefact (wall, deck
    // edge), not a walkable slope; drop it rather than route over it.
    if (grade > 0.25 && kind !== 'steps') return -1
    edgeSeen.add(dedupe)
    const safeWidth = bound(nonNegative(width, 1.7), 0.4, 10)
    const widthFactor = bound(1.7 / safeWidth, 0.85, 1.6)
    const slopeFactor = 1 + Math.max(0, grade - 0.08) * 6
    const safeFactor = bound(nonNegative(factor, 1), 0.1, 10)
    const safePenalty = nonNegative(penalty, 0)
    const cost = Math.max(
      0.6 * length,
      length * safeFactor * widthFactor * slopeFactor + safePenalty,
    )
    const id = edges.length
    edges.push({
      id,
      from,
      to,
      kind,
      length,
      width: safeWidth,
      cost,
      roadId,
      side,
      speedFactor: kind === 'crossing' ? 1.25 : kind === 'steps' ? 0.6 : 1,
      rise,
      crossing,
    })
    return id
  }

  // Stable input order so ids are reproducible across tile rebuilds.
  const strips = [...input.strips].sort(
    (p, q) => p.road.id - q.road.id || p.offset - q.offset || p.a - q.a || p.b - q.b,
  )

  // Junction census: shared endpoints of at-grade carriageway strips.
  const joints = new Map<number, ArmEnd[]>()
  for (const s of strips) {
    if (s.road.tier < 0 || s.road.kind) continue
    for (const first of [true, false]) {
      const [x, z] = at(s, first ? 0 : s.length, 0)
      const k = nodeKey(x, z)
      let list = joints.get(k)
      if (!list) joints.set(k, (list = []))
      const sign = first ? 1 : -1
      list.push({ strip: s, first, cx: x, cz: z, ox: s.dx * sign, oz: s.dz * sign, ends: new Map() })
    }
  }
  // A junction is 3+ arms, or 2 arms meeting at a bend/corner. A straight
  // way split (outward directions opposed) is not: chains run through.
  const isJunction = (arms: ArmEnd[]): boolean =>
    arms.length >= 3 ||
    (arms.length === 2 && arms[0].ox * arms[1].ox + arms[0].oz * arms[1].oz > -0.87)
  const junctionInset = (s: WalkStripInput, first: boolean): number => {
    const [x, z] = at(s, first ? 0 : s.length, 0)
    const arms = joints.get(nodeKey(x, z)) ?? []
    if (!isJunction(arms)) return 0
    // Sidewalk chains stop before the junction box so going straight
    // crosses the side street on a crossing edge, not through the centre.
    const widest = Math.max(...arms.map((arm) => arm.strip.road.width))
    return Math.min(widest / 2 + 1.2, s.length * 0.45)
  }
  const signalised = (arms: ArmEnd[]): boolean =>
    arms.some((arm) => {
      const endStation = arm.strip.offset + (arm.first ? 0 : arm.strip.length)
      return (arm.strip.signals ?? []).some((sig) => Math.abs(sig.d - endStation) < 20)
    })

  // Mapped crossing stations per road (global), for inferred suppression.
  const mappedByRoad = new Map<number, number[]>()
  for (const s of strips)
    for (const c of s.crossings ?? []) {
      const list = mappedByRoad.get(s.road.id) ?? []
      list.push(s.offset + c)
      mappedByRoad.set(s.road.id, list)
    }
  const signalsByRoad = new Map<number, { d: number; axis: number }[]>()
  for (const s of strips)
    for (const sig of s.signals ?? []) {
      const list = signalsByRoad.get(s.road.id) ?? []
      list.push(sig)
      signalsByRoad.set(s.road.id, list)
    }
  const signalAxisNear = (s: WalkStripInput, globalStation: number): number | undefined => {
    let best: number | undefined
    let dist = 15
    for (const sig of signalsByRoad.get(s.road.id) ?? [])
      if (Math.abs(sig.d - globalStation) < dist) {
        dist = Math.abs(sig.d - globalStation)
        best = sig.axis
      }
    return best
  }


  // Footway/steps mouths: carriageway chains get a breakpoint where a
  // path meets the calçada mid-strip, so the snap link has a node to land on.
  const snapPoints: [number, number][] = []
  for (const s of strips) {
    if (s.road.tier >= 0 || s.road.kind) continue
    snapPoints.push(at(s, 0, 0), at(s, s.length, 0))
  }
  for (const steps of input.steps ?? [])
    if (steps.points.length) snapPoints.push([...steps.points[0]], [...steps.points[steps.points.length - 1]])

  for (const s of strips) {
    const r = s.road
    if (r.kind) continue // bridges/tunnels: no sidewalk data, never join
    if (r.tier === -1) continue // cycleway: crossable in life, not walkable here
    if (r.tier < 0) {
      // Footway/promenade centreline; endpoints join by shared node key.
      const [ax, az] = at(s, 0, 0)
      const [bx, bz] = at(s, s.length, 0)
      const from = node(`f:${nodeKey(ax, az)}`, 'footway', ax, az, 0, r.id, s.offset)
      const to = node(`f:${nodeKey(bx, bz)}`, 'footway', bx, bz, 0, r.id, s.offset + s.length)
      edge(from, to, 'footway', r.width, 0.8 * surfaceFactor(s), 0, r.id)
      continue
    }
    const widths = new Map<number, number>()
    for (const side of [-1, 1]) {
      const w = walkWidth(s, side)
      if (w > 0) widths.set(side, w)
    }
    if (!widths.size) {
      // Tier-0 shared space (beco/service) with no surveyed sidewalk:
      // centreline at a cost penalty so routes prefer real calçadas.
      if (r.tier === 0) {
        const [ax, az] = at(s, 0, 0)
        const [bx, bz] = at(s, s.length, 0)
        const from = node(`f:${nodeKey(ax, az)}`, 'footway', ax, az, 0, r.id, s.offset)
        const to = node(`f:${nodeKey(bx, bz)}`, 'footway', bx, bz, 0, r.id, s.offset + s.length)
        edge(from, to, 'footway', r.width, 1.3 * surfaceFactor(s), 0, r.id)
      }
      continue
    }

    const lo = junctionInset(s, true)
    const hi = s.length - junctionInset(s, false)
    if (hi - lo < 0.1) continue

    // Breakpoints: chain ends plus mapped crossings on this strip.
    // Paving also stamps a crossing onto neighbouring same-road strips
    // with local stations outside [0, length]; those copies belong to
    // the neighbouring strip and must be dropped, not clamped — clamping
    // invents a phantom crossing at every neighbouring strip end. A
    // crossing inside the strip but within a junction inset is kept at
    // the inset end, where the sidewalk chain actually stops.
    const breaks = new Set<number>([lo, hi])
    const mappedHere: number[] = []
    for (const c of s.crossings ?? []) {
      if (!Number.isFinite(c) || c < 0 || c > s.length) continue
      const d = bound(c, lo, hi)
      if (mappedHere.some((m) => Math.abs(m - d) < 0.01)) continue
      breaks.add(d)
      mappedHere.push(d)
    }
    for (const [px, pz] of snapPoints) {
      const d = (px - s.a) * s.dx + (pz - s.b) * s.dz
      const lateral = Math.abs((pz - s.b) * s.dx - (px - s.a) * s.dz)
      if (d > lo && d < hi && lateral < r.width / 2 + 3) breaks.add(d)
    }
    const stations = [...breaks].sort((p, q) => p - q)

    const sideNodes = new Map<number, Map<number, number>>()
    for (const [side, w] of widths) {
      const lateral = side * (r.width / 2 + w / 2)
      const chain = new Map<number, number>()
      let prev = -1
      for (const d of stations) {
        const [x, z] = at(s, d, lateral)
        const global = s.offset + d
        const isCrossing = mappedHere.some((m) => Math.abs(m - d) < 0.01)
        const id = node(
          `w:${r.id}:${side}:${Math.round(global * 10)}`,
          isCrossing ? 'crossing' : 'sidewalk',
          x,
          z,
          side,
          r.id,
          global,
        )
        chain.set(d, id)
        if (prev >= 0) edge(prev, id, 'sidewalk', w, surfaceFactor(s), side, r.id)
        prev = id
      }
      sideNodes.set(side, chain)
      // Register junction end nodes for corner linking / inferred crossings.
      for (const first of [true, false]) {
        const d = first ? lo : hi
        const [cx, cz] = at(s, first ? 0 : s.length, 0)
        const arms = joints.get(nodeKey(cx, cz)) ?? []
        const arm = arms.find((a) => a.strip === s && a.first === first)
        if (arm) {
          arm.ends.set(side, chain.get(d)!)
        }
      }
    }

    // Mapped crossing edges across the carriageway.
    if (widths.size === 2) {
      for (const d of mappedHere) {
        const from = sideNodes.get(-1)!.get(d)!
        const to = sideNodes.get(1)!.get(d)!
        edge(
          from,
          to,
          'crossing',
          Math.min(widths.get(-1)!, widths.get(1)!),
          1.5,
          0,
          r.id,
          { mapped: true, signalAxis: signalAxisNear(s, s.offset + d), roadWidth: r.width },
          crossingPenalty,
        )
      }
    }
  }

  // Junction linking: corner arcs between arms sharing a quadrant, plus
  // inferred crossings across each arm at its inset station.
  for (const arms of joints.values()) {
    if (arms.length < 2) continue
    const ends: { arm: ArmEnd; side: number; nodeId: number; ox: number; oz: number }[] = []
    for (const arm of arms)
      for (const [side, nodeId] of arm.ends)
        ends.push({
          arm,
          side,
          nodeId,
          // Lateral offset direction of this sidewalk from the centreline.
          ox: -arm.strip.dz * side,
          oz: arm.strip.dx * side,
        })
    for (let i = 0; i < ends.length; i++)
      for (let j = i + 1; j < ends.length; j++) {
        const p = ends[i]
        const q = ends[j]
        if (p.arm.strip === q.arm.strip) continue
        const a = nodes[p.nodeId]
        const b = nodes[q.nodeId]
        const dist = Math.hypot(b.x - a.x, b.z - a.z)
        // Same quadrant of the junction centre: the only pairs a kerb
        // arc can join. Cross-quadrant pairs would cut through the box.
        const sameQuadrant =
          (a.x - p.arm.cx) * (b.x - p.arm.cx) > 0 && (a.z - p.arm.cz) * (b.z - p.arm.cz) > 0
        if (dist < 0.6 && arms.length === 2) {
          edge(p.nodeId, q.nodeId, 'link', 1.7, 1, 0)
          continue
        }
        // Same-quadrant corner pair: offset directions roughly
        // perpendicular. Opposite sides of one arm (angle ~180°) are a
        // crossing, handled below, never a corner link.
        const cos = bound(p.ox * q.ox + p.oz * q.oz, -1, 1)
        if (isJunction(arms) && sameQuadrant && cos > -0.42 && cos < 0.91 && dist < 20) {
          // Explicit corner node at the arc midpoint: routes round the
          // kerb instead of cutting the chord across the corner building.
          const corner = node(
            `c:${Math.min(p.nodeId, q.nodeId)}:${Math.max(p.nodeId, q.nodeId)}`,
            'corner',
            (a.x + b.x) / 2,
            (a.z + b.z) / 2,
            0,
          )
          edge(p.nodeId, corner, 'corner', 1.7, 1, 0)
          edge(corner, q.nodeId, 'corner', 1.7, 1, 0)
        }
        else if (arms.length === 2 && dist < 3) edge(p.nodeId, q.nodeId, 'link', 1.7, 1, 0)
      }

    if (arms.length < 3) continue
    const lights = signalised(arms)
    for (const arm of arms) {
      const s = arm.strip
      const from = arm.ends.get(-1)
      const to = arm.ends.get(1)
      if (from === undefined || to === undefined) continue
      const station = s.offset + (arm.first ? junctionInset(s, true) : s.length - junctionInset(s, false))
      const mapped = (mappedByRoad.get(s.road.id) ?? []).some((m) => Math.abs(m - station) < 6)
      if (mapped) continue
      edge(
        from,
        to,
        'crossing',
        1.7,
        1.5,
        0,
        s.road.id,
        {
          mapped: false,
          signalAxis: lights ? Number(Math.abs(s.dx) > Math.abs(s.dz)) : undefined,
          roadWidth: s.road.width,
        },
        inferredPenalty,
      )
    }
  }

  // Steps polylines (escadarias): own nodes, snapped at the ends below.
  const stepsList = [...(input.steps ?? [])].sort(
    (p, q) => (p.id ?? 0) - (q.id ?? 0) || (p.points[0]?.[0] ?? 0) - (q.points[0]?.[0] ?? 0),
  )
  const snapCandidates: number[] = []
  stepsList.forEach((steps, index) => {
    let prev = -1
    steps.points.forEach(([x, z], i) => {
      const id = node(`s:${steps.id ?? index}:${i}`, 'steps', x, z, 0)
      if (prev >= 0) edge(prev, id, 'steps', steps.width, 1.6, 0)
      if (i === 0 || i === steps.points.length - 1) snapCandidates.push(id)
      prev = id
    })
  })

  // Snap footway/steps endpoints to nearby sidewalk/crossing nodes.
  // Footway centreline nodes that already joined another footway (degree
  // from footway edges) still snap: a beco mouth meets the calçada.
  const grid = new Map<string, number[]>()
  const cell = 4
  nodes.forEach((n) => {
    const k = `${Math.floor(n.x / cell)}:${Math.floor(n.z / cell)}`
    const list = grid.get(k) ?? []
    list.push(n.id)
    grid.set(k, list)
  })
  const nearestNode = (x: number, z: number, radius: number, exclude: (n: WalkNode) => boolean) => {
    let best = -1
    let bestDist = radius
    const reach = Math.ceil(radius / cell)
    for (let i = -reach; i <= reach; i++)
      for (let j = -reach; j <= reach; j++)
        for (const id of grid.get(`${Math.floor(x / cell) + i}:${Math.floor(z / cell) + j}`) ?? []) {
          const n = nodes[id]
          if (exclude(n)) continue
          const d = Math.hypot(n.x - x, n.z - z)
          if (d < bestDist) {
            bestDist = d
            best = id
          }
        }
    return best
  }
  const footwayEnds = new Set<number>(snapCandidates)
  const degree = new Map<number, number>()
  for (const e of edges) {
    degree.set(e.from, (degree.get(e.from) ?? 0) + 1)
    degree.set(e.to, (degree.get(e.to) ?? 0) + 1)
  }
  // Only true footway ends snap; interior joints must not shortcut
  // through whatever wall the beco runs behind.
  for (const n of nodes) if (n.kind === 'footway' && (degree.get(n.id) ?? 0) <= 1) footwayEnds.add(n.id)
  for (const id of footwayEnds) {
    const n = nodes[id]
    const hit = nearestNode(n.x, n.z, snapRadius, (m) => m.id === id || m.kind === 'steps')
    if (hit >= 0 && (n.kind === 'steps' || nodes[hit].kind !== 'footway')) edge(id, hit, 'link', 1.7, 1, 0)
  }

  // Attractor pull onto the nearest node within 30 m, distance-faded.
  for (const attractor of input.attractors ?? []) {
    if (!Number.isFinite(attractor.x) || !Number.isFinite(attractor.z)) continue
    const weight = bound(nonNegative(attractor.weight, 0), 0, 10)
    if (!weight) continue
    const hit = nearestNode(attractor.x, attractor.z, 30, () => false)
    if (hit < 0) continue
    const n = nodes[hit]
    const d = Math.hypot(n.x - attractor.x, n.z - attractor.z)
    n.attractiveness += weight * (1 - d / 30)
  }

  const adjacency: { edge: number; to: number }[][] = nodes.map(() => [])
  for (const e of edges) {
    adjacency[e.from].push({ edge: e.id, to: e.to })
    adjacency[e.to].push({ edge: e.id, to: e.from })
  }
  for (const list of adjacency) list.sort((p, q) => p.to - q.to || p.edge - q.edge)
  return { nodes, edges, adjacency }
}

/** Nearest node id within radius (default 25 m), or -1. Linear scan is
 *  fine at neighbourhood scale; callers cache per agent. */
export function nearestWalkNode(graph: WalkGraph, x: number, z: number, radius = 25): number {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !(radius >= 0)) return -1
  let best = -1
  let bestDist = radius
  for (const n of graph.nodes) {
    const d = Math.hypot(n.x - x, n.z - z)
    if (d < bestDist) {
      bestDist = d
      best = n.id
    }
  }
  return best
}

/** A* over edge costs; deterministic (ties break toward lower node id).
 *  Returns undefined when no route exists in this graph tile. */
export function routeWalk(graph: WalkGraph, from: number, to: number): WalkRoute | undefined {
  if (!graph.nodes[from] || !graph.nodes[to]) return undefined
  if (from === to) return { nodes: [from], edges: [], cost: 0, length: 0 }
  const goal = graph.nodes[to]
  const heuristic = (id: number) =>
    0.6 * Math.hypot(graph.nodes[id].x - goal.x, graph.nodes[id].z - goal.z)
  const gScore = new Float64Array(graph.nodes.length).fill(Infinity)
  const cameFrom = new Int32Array(graph.nodes.length).fill(-1)
  const cameEdge = new Int32Array(graph.nodes.length).fill(-1)
  const closed = new Uint8Array(graph.nodes.length)
  // Binary heap of [fScore, nodeId]; id tie-break keeps it deterministic.
  const heap: [number, number][] = []
  const push = (f: number, id: number) => {
    heap.push([f, id])
    let i = heap.length - 1
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (heap[parent][0] < heap[i][0] || (heap[parent][0] === heap[i][0] && heap[parent][1] < heap[i][1]))
        break
      ;[heap[parent], heap[i]] = [heap[i], heap[parent]]
      i = parent
    }
  }
  const pop = (): number => {
    const top = heap[0][1]
    const last = heap.pop()!
    if (heap.length) {
      heap[0] = last
      let i = 0
      for (;;) {
        const left = i * 2 + 1
        const right = left + 1
        let smallest = i
        if (
          left < heap.length &&
          (heap[left][0] < heap[smallest][0] ||
            (heap[left][0] === heap[smallest][0] && heap[left][1] < heap[smallest][1]))
        )
          smallest = left
        if (
          right < heap.length &&
          (heap[right][0] < heap[smallest][0] ||
            (heap[right][0] === heap[smallest][0] && heap[right][1] < heap[smallest][1]))
        )
          smallest = right
        if (smallest === i) break
        ;[heap[smallest], heap[i]] = [heap[i], heap[smallest]]
        i = smallest
      }
    }
    return top
  }
  gScore[from] = 0
  push(heuristic(from), from)
  while (heap.length) {
    const current = pop()
    if (closed[current]) continue
    closed[current] = 1
    if (current === to) break
    for (const { edge: edgeId, to: next } of graph.adjacency[current]) {
      if (closed[next]) continue
      const tentative = gScore[current] + graph.edges[edgeId].cost
      if (tentative < gScore[next] - 1e-9) {
        gScore[next] = tentative
        cameFrom[next] = current
        cameEdge[next] = edgeId
        push(tentative + heuristic(next), next)
      }
    }
  }
  if (!closed[to]) return undefined
  const routeNodes: number[] = []
  const routeEdges: number[] = []
  let length = 0
  for (let atNode = to; atNode !== -1; atNode = cameFrom[atNode]) {
    routeNodes.push(atNode)
    const e = cameEdge[atNode]
    if (e >= 0) {
      routeEdges.push(e)
      length += graph.edges[e].length
    }
  }
  routeNodes.reverse()
  routeEdges.reverse()
  return { nodes: routeNodes, edges: routeEdges, cost: gScore[to], length }
}

export interface DestinationOptions {
  minDistance?: number
  maxDistance?: number
  /** How strongly attractiveness bends the choice. Default 1. */
  attractivenessWeight?: number
}
/** Weight per node for destination choice from `from` (0 = ineligible).
 *  Mid-range destinations win: too close reads as pacing, too far leaves
 *  the streamed tile before arrival. */
export function destinationWeights(
  graph: WalkGraph,
  from: number,
  options: DestinationOptions = {},
): Float64Array {
  const min = nonNegative(options.minDistance ?? 80, 80)
  const max = Math.max(min, nonNegative(options.maxDistance ?? 250, 250))
  const pull = bound(nonNegative(options.attractivenessWeight ?? 1, 1), 0, 10)
  const origin = graph.nodes[from]
  const weights = new Float64Array(graph.nodes.length)
  if (!origin) return weights
  for (const n of graph.nodes) {
    if (n.id === from) continue
    const d = Math.hypot(n.x - origin.x, n.z - origin.z)
    if (d < min || d > max) continue
    const band = Math.sin((Math.PI * (d - min)) / Math.max(1, max - min))
    const attractiveness = bound(nonNegative(n.attractiveness, 0), 0, 100)
    weights[n.id] = Math.max(0, band) * (1 + pull * attractiveness)
  }
  return weights
}
/** Seeded destination pick; rng is the caller's Park-Miller stream. */
export function pickDestination(
  graph: WalkGraph,
  from: number,
  random: () => number,
  options: DestinationOptions = {},
): number {
  const weights = destinationWeights(graph, from, options)
  let total = 0
  let lastEligible = -1
  for (let i = 0; i < weights.length; i++) {
    if (!(weights[i] > 0) || !Number.isFinite(weights[i])) continue
    total += weights[i]
    lastEligible = i
  }
  if (!(total > 0) || lastEligible < 0) return -1
  // A seeded rng should return [0, 1); clamp defensively so a roll of
  // exactly 1 (or NaN) cannot fall through to an ineligible node.
  let roll = bound(finiteOr(random(), 0), 0, 0.999999) * total
  for (let i = 0; i < weights.length; i++) {
    if (!(weights[i] > 0)) continue
    roll -= weights[i]
    if (roll <= 0) return i
  }
  return lastEligible
}

// Signal clock: 36 s cycle shared with traffic.ts / physical.ts. Vehicles
// on a road with signal axis A are stopped while (clock + 18*A) % 36 >=
// 14.5 (green before that, amber 14.5-17). A pedestrian crossing that
// road may start once the amber has cleared and must finish before the
// next green, with 1 s of buffer.
export const SIGNAL_CYCLE = 36
export type PedSignalState = 'walk' | 'flashing' | 'wait'
export function pedSignal(
  clock: number,
  axis: number,
  crossingSeconds: number,
): { state: PedSignalState; secondsLeft: number } {
  // Fail closed: a NaN clock/axis/crossing time must read as "wait",
  // never as a walk window (the old defaults turned NaN into phase 17+).
  if (!Number.isFinite(clock) || !Number.isFinite(axis) || !Number.isFinite(crossingSeconds) || crossingSeconds < 0)
    return { state: 'wait', secondsLeft: SIGNAL_CYCLE }
  const safeClock = clock
  const safeAxis = axis ? 1 : 0
  const safeCrossing = crossingSeconds
  const phase = (((safeClock + 18 * safeAxis) % SIGNAL_CYCLE) + SIGNAL_CYCLE) % SIGNAL_CYCLE
  // Vehicle green [0, 14.5), amber [14.5, 17), red [17, 36).
  if (phase < 17) return { state: 'wait', secondsLeft: 17 - phase }
  const left = SIGNAL_CYCLE - phase
  if (left >= safeCrossing + 1) return { state: 'walk', secondsLeft: left }
  if (left > 1) return { state: 'flashing', secondsLeft: left }
  return { state: 'wait', secondsLeft: left + 17 }
}

export interface ApproachingVehicle {
  /** Signed distance to the crossing along travel; <= 0 already passed. */
  distance: number
  /** Speed toward the crossing, m/s. */
  speed: number
}
/** Gap acceptance for unsignalised crossings (carioca jaywalking included):
 *  accept when the soonest vehicle arrives after the pedestrian clears,
 *  with a boldness-scaled margin. Stopped vehicles far enough away to
 *  walk around do not block; one stopped on the crossing does. */
export function gapAcceptable(input: {
  crossingLength: number
  walkSpeed: number
  /** 0 cautious .. 1 bold; shrinks the safety margin. Default 0.5. */
  boldness?: number
  vehicles: readonly ApproachingVehicle[]
}): { accept: boolean; requiredGap: number; soonestArrival: number } {
  // Fail closed on any non-finite input: unknown gap = do not cross.
  const invalid =
    !Number.isFinite(input.crossingLength) || input.crossingLength < 0 ||
    !Number.isFinite(input.walkSpeed) || input.walkSpeed <= 0 ||
    (input.boldness !== undefined && !Number.isFinite(input.boldness)) ||
    !Array.isArray(input.vehicles) ||
    input.vehicles.some((v) => !v || !Number.isFinite(v.distance) || !Number.isFinite(v.speed) || v.speed < 0)
  if (invalid) return { accept: false, requiredGap: Infinity, soonestArrival: 0 }
  const boldness = bound(input.boldness ?? 0.5, 0, 1)
  const crossingLength = input.crossingLength
  const walkSpeed = Math.max(0.3, input.walkSpeed)
  const crossingTime = crossingLength / walkSpeed
  const requiredGap = crossingTime + 1.2 - boldness * 0.7
  let soonest = Infinity
  for (const v of input.vehicles) {
    if (v.distance <= 0) continue
    const speed = v.speed
    if (speed < 0.5) {
      if (v.distance < 4) soonest = Math.min(soonest, 0)
      continue
    }
    soonest = Math.min(soonest, v.distance / speed)
  }
  return { accept: soonest > requiredGap, requiredGap, soonestArrival: soonest }
}
