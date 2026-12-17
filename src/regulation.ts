import { arms, at, closest, type Fixture, type Segment, nodeKey } from './roads'
import { type Strip, Bucket } from './surface'
import type { Survey } from './utilities'

type Post = (list: Strip[], position: number, side: number, kind: number, lead: number) => number | undefined

// Only introduce priority at shared surface nodes. Never infer it from the
// apparent crossing of two projected centerlines or an overpass.
export function junctionSigns(
  segments: Strip[],
  ways: Map<number, Strip[]>,
  index: Bucket<Strip>,
  items: Fixture[],
  survey: Survey,
  x: number,
  z: number,
  post: Post,
) {
  const circles = new Set<number>(),
    protectedNodes = new Bucket<number[]>(20)
  const protect = (x: number, z: number) => protectedNodes.add([x, z], x - 19, z - 19, x + 19, z + 19)
  for (const [a, b, k] of items) if (k === 2) protect(a, b)
  for (const list of ways.values())
    for (const [a, b, k] of list[0].road.controls ?? []) if (k <= 3) protect(a, b)
  const nodes = survey.nodes.near(x, z)
  const rule = (s: Strip, pos: number, dir: number, kind: number, lead: number) => {
    const list = ways.get(s.road.id)!
    const station = post(list, pos, dir, kind, lead)
    if (station === undefined) return
    ;(s.rules ??= []).push({ station, dir, kind, id: nodeKey(...at(s, pos - s.offset, 0)) })
  }
  for (const [a, b, k] of nodes) {
    if (k === 'roundabout') {
      circles.add(nodeKey(a, b))
      continue
    }
    if (k !== 'yield' && k !== 'stop') continue
    protect(a, b)
    let dist = 6,
      best: Strip | undefined
    for (const s of index.near(a, b)) {
      if (s.road.kind || s.road.tier < 1 || s.road.tier > 4) continue
      const d = closest(s, a, b).dist + s.road.tier * 0.35
      if (d < dist) {
        dist = d
        best = s
      }
    }
    if (!best) continue
    const p = closest(best, a, b)
    const dir = best.road.one ? 1 : Math.abs(p.lateral) > 1 ? Math.sign(p.lateral) : p.t > 0.5 ? 1 : -1
    rule(best, best.offset + best.length * p.t, dir, k === 'stop' ? 0 : 1, p.dist > 2 ? 0 : 4)
  }
  const nodesById = arms(segments)
  for (const [id, joint] of nodesById) {
    if (joint.length === 2) {
      for (const arm of joint) {
        const other = joint[0] === arm ? joint[1] : joint[0],
          r = arm.s.road
        if (
          r.tier < 1 ||
          other.s.road.tier < 1 ||
          r.width - other.s.road.width < 2.35 ||
          (arm.first && r.one)
        )
          continue
        if (arm.x * other.x + arm.z * other.z > -0.86) continue
        post(ways.get(r.id)!, arm.s.offset + (arm.first ? 0 : arm.s.length), arm.first ? -1 : 1, 22, 23)
      }
    }
    if (joint.length < 3 || joint.length > 5) continue
    const [u, v] = at(joint[0].s, joint[0].first ? 0 : joint[0].s.length, 0)
    if (
      Math.hypot(u - x, v - z) > 256 ||
      protectedNodes.near(u, v).some(([a, b]) => (a - u) ** 2 + (b - v) ** 2 < 18 ** 2)
    )
      continue
    // A continuous pair forms the priority street. T-junctions on roads of
    // the same class give priority to the through road.
    let best = -Infinity,
      main: Segment[] = []
    for (let i = 0; i < joint.length; i++)
      for (let j = 0; j < i; j++) {
        const a = joint[i],
          b = joint[j],
          dot = a.x * b.x + a.z * b.z
        if (dot > -0.83) continue
        const score =
          Math.min(a.s.road.tier, b.s.road.tier) * 10 + Number(a.s.road.id === b.s.road.id) * 2 - dot
        if (score > best) {
          main = [a.s, b.s]
          best = score
        }
      }
    if (!main.length) continue
    const major = Math.min(...main.map((s) => s.road.tier))
    if (major < 1 || major > 4) continue
    const setback = Math.max(...main.map((s) => s.road.width)) * 0.5 + 2.5
    for (const arm of joint) {
      const s = arm.s as Strip,
        r = s.road
      if (
        main.includes(s) ||
        r.tier < 1 ||
        r.tier > 3 ||
        r.tier > major ||
        (r.tier === major && joint.length !== 3)
      )
        continue
      const dir = arm.first ? -1 : 1
      if (dir < 0 && r.one) continue
      if (Math.abs(main[0].dx * s.dx + main[0].dz * s.dz) > 0.68) continue
      const pos = s.offset + (arm.first ? 0 : s.length)
      rule(s, pos, dir, circles.has(id) ? 1 : 0, setback)
      if (circles.has(id)) continue
      if (
        joint.length === 3 &&
        main[0].road.one &&
        main[1].road.one &&
        main[0].dx * main[1].dx + main[0].dz * main[1].dz > 0.85
      ) {
        const right = dir * (s.dx * main[0].dz - s.dz * main[0].dx) > 0
        post(ways.get(r.id)!, pos, dir, right ? 21 : 20, setback + 10)
      }
      if (r.one && !arm.first) post(ways.get(r.id)!, pos, -1, 14, -setback)
    }
  }
  for (const list of ways.values()) {
    const first = list[0],
      last = list.at(-1)!,
      r = first.road
    if (
      r.tier !== 1 ||
      r.one ||
      first.offset > 0 ||
      last.offset + last.length > 136 ||
      last.offset + last.length < 31
    )
      continue
    const end = at(last, last.length, 0),
      v = r.points
    if (Math.hypot(end[0] - v.at(-2)!, end[1] - v.at(-1)!) > 0.05) continue
    const a = nodesById.get(nodeKey(first.a, first.b))?.length,
      b = nodesById.get(nodeKey(...end))?.length
    if (a && a >= 3 && b === 1) post(list, 0, 1, 19, -11)
    if (b && b >= 3 && a === 1) post(list, last.offset + last.length, -1, 19, -11)
  }
  for (const s of segments) {
    if (s.road.tier !== -1 || s.road.kind) continue
    for (const t of index.near(s.a, s.b)) {
      if (t.road.kind || t.road.tier < 1 || t.road.tier > 4 || Math.abs(s.dx * t.dx + s.dz * t.dz) > 0.52)
        continue
      const p = closest(t, s.a, s.b)
      if (p.dist > 1.75) continue
      const list = ways.get(t.road.id)!,
        pos = t.offset + p.t * t.length
      post(list, pos, 1, 18, 19)
      if (!t.road.one) post(list, pos, -1, 18, 19)
    }
  }
  for (const [a, b, k] of nodes) {
    const kind = k === 'school' ? 12 : k === 'rail' ? 13 : k === 'parking' ? 15 : k === 'hospital' ? 16 : -1
    if (kind < 0 || Math.hypot(a - x, b - z) > 260) continue
    let dist = kind === 12 || kind === 16 ? 42 : 11,
      best: Strip | undefined
    for (const s of index.near(a, b)) {
      if (s.road.kind || s.road.tier < 1 || s.road.tier > 4) continue
      const d = closest(s, a, b).dist
      if (d < dist) {
        dist = d
        best = s
      }
    }
    if (!best) continue
    const p = closest(best, a, b),
      pos = best.offset + p.t * best.length,
      list = ways.get(best.road.id)!
    if (kind === 15) {
      post(list, pos, p.lateral < 0 ? -1 : 1, kind, 1)
      continue
    }
    post(list, pos, 1, kind, 20)
    if (!best.road.one) post(list, pos, -1, kind, 20)
  }
  for (const [a, b, k] of items) {
    if (k !== 3) continue
    let dist = 14,
      best: Strip | undefined
    for (const s of index.near(a, b)) {
      if (s.road.kind || s.road.tier < 1) continue
      const d = closest(s, a, b).dist
      if (d < dist) {
        dist = d
        best = s
      }
    }
    if (best) {
      const p = closest(best, a, b)
      post(ways.get(best.road.id)!, best.offset + p.t * best.length, p.lateral < 0 ? -1 : 1, 17, 3.5)
    }
  }
}
