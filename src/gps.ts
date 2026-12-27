// Edge flags encode road tier + 2 in the low nibble, one-way in bit 4.
export type Point = [number, number]
export type Route = { path: Point[]; distance: number }
type Snap = { edge: number; t: number; gap: number; point: Point }
type Label = [string, number, number, number]

export class Network {
  xy: Int32Array
  edges: Uint32Array
  labels: Label[]
  head: Int32Array
  next: Int32Array
  grid = new Map<number, number[]>()
  constructor(data: ArrayBuffer) {
    const [count, size] = new Uint32Array(data, 0, 2)
    this.xy = new Int32Array(data, 8, count * 2)
    this.edges = new Uint32Array(data, 8 + count * 8, size * 2)
    this.labels = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 8 + (count + size) * 8)))
    this.head = new Int32Array(count).fill(-1)
    this.next = new Int32Array(size * 2)
    for (let i = 0; i < size * 2; i += 2) {
      const a = this.id(i),
        b = this.id(i + 1)
      this.next[i] = this.head[a]
      this.next[i + 1] = this.head[b]
      this.head[a] = i
      this.head[b] = i + 1
      const x = Math.floor(this.xy[a * 2] / 5000),
        y = Math.floor(this.xy[a * 2 + 1] / 5000)
      const u = Math.floor(this.xy[b * 2] / 5000),
        v = Math.floor(this.xy[b * 2 + 1] / 5000)
      for (let j = Math.min(x, u); j <= Math.max(x, u); j++)
        for (let k = Math.min(y, v); k <= Math.max(y, v); k++) {
          const key = j * 1024 + k
          let bin = this.grid.get(key)
          if (!bin) this.grid.set(key, (bin = []))
          bin.push(i)
        }
    }
  }
  id(i: number) {
    return this.edges[i] & 0xffffff
  }
  point(i: number): Point {
    return [this.xy[i * 2] / 10, this.xy[i * 2 + 1] / 10]
  }
  nearby(x: number, z: number, w: number, h: number) {
    const ids = new Set<number>()
    for (let i = Math.floor((x - w) / 500); i <= Math.floor((x + w) / 500); i++)
      for (let j = Math.floor((z - h) / 500); j <= Math.floor((z + h) / 500); j++) {
        const bin = this.grid.get(i * 1024 + j)
        if (bin) for (const id of bin) ids.add(id)
      }
    return ids
  }
  view(x: number, z: number, w: number, h: number, scale: number) {
    const lines: number[] = [],
      names: [string, number, number, number][] = []
    const tier = scale < 0.09 ? 4 : scale < 0.22 ? 2 : scale < 0.55 ? 1 : -2
    if (scale >= 0.045) {
      for (const i of this.nearby(x, z, w, h)) {
        const t = ((this.edges[i + 1] >>> 24) & 15) - 2
        if (t < tier) continue
        lines.push(t, ...this.point(this.id(i)), ...this.point(this.id(i + 1)))
      }
    }
    if (scale > 0.23)
      for (const [name, t, a] of this.labels) {
        if (t < tier || Math.abs(this.xy[2 * a] / 10 - x) > w || Math.abs(this.xy[2 * a + 1] / 10 - z) > h)
          continue
        names.push([name, ...this.point(a), t])
      }
    names.sort((a, b) => b[3] - a[3])
    return { lines: new Float32Array(lines), names }
  }
  // Project onto actual segments. Avoid snapping to the far end of a long
  // block, or routing backwards along a one-way at either endpoint.
  snap([x, z]: Point, walk: boolean) {
    const options: Snap[] = []
    let best = 400
    for (const i of this.nearby(x, z, 400, 400)) {
      const tier = ((this.edges[i + 1] >>> 24) & 15) - 2
      if (walk ? tier >= 6 : tier < 0) continue
      const [u, v] = this.point(this.id(i)),
        [a, b] = this.point(this.id(i + 1))
      const dx = a - u,
        dz = b - v
      const t = Math.min(1, Math.max(0, ((x - u) * dx + (z - v) * dz) / (dx * dx + dz * dz)))
      const point: Point = [u + t * dx, v + t * dz]
      const gap = Math.hypot(point[0] - x, point[1] - z)
      if (gap > best + 25) continue
      best = Math.min(gap, best)
      options.push({ edge: i, t, point, gap })
    }
    return options
      .filter((p) => p.gap <= best + 25 && p.gap <= 400)
      .sort((a, b) => a.gap - b.gap)
      .slice(0, 12)
  }
  route(start: Point, end: Point, walk: boolean): Route | null {
    const sources = this.snap(start, walk),
      goals = this.snap(end, walk)
    if (!sources.length || !goals.length) return null
    // Retry with nearby road access if the closest segment is disconnected.
    return this.search(sources.slice(0, 1), goals.slice(0, 1), walk) ?? this.search(sources, goals, walk)
  }
  private search(sources: Snap[], goals: Snap[], walk: boolean): Route | null {
    const costs = new Float64Array(this.head.length).fill(Infinity)
    const parent = new Int32Array(this.head.length)
    const heap: [number, number, number][] = []
    const [x, z] = goals[0].point
    const length = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])
    const push = (id: number, cost: number, prev: number) => {
      if (cost >= costs[id]) return
      costs[id] = cost
      parent[id] = prev
      const score = cost + Math.hypot(this.xy[id * 2] / 10 - x, this.xy[id * 2 + 1] / 10 - z)
      let i = heap.length
      while (i && heap[(i - 1) >> 1][0] > score) {
        heap[i] = heap[(i - 1) >> 1]
        i = (i - 1) >> 1
      }
      heap[i] = [score, id, cost]
    }
    const forwardOnly = (i: number) => !walk && !!(this.edges[i | 1] & 0x10000000)
    let best = Infinity,
      last = -1,
      finish: Point = goals[0].point
    let path: Point[] = []
    const ends = new Map<number, Snap[]>()
    for (const g of goals) {
      for (const j of [0, 1]) {
        if (j && forwardOnly(g.edge) && g.t < 1) continue
        const id = this.id(g.edge + j),
          list = ends.get(id) ?? []
        list.push(g)
        ends.set(id, list)
      }
    }
    sources.forEach((s, k) => {
      for (const g of goals)
        if (s.edge === g.edge && (g.t >= s.t || !forwardOnly(s.edge))) {
          const cost = length(s.point, g.point) + 4 * (s.gap + g.gap)
          if (cost < best) {
            best = cost
            path = [s.point, g.point]
          }
        }
      for (const j of [0, 1]) {
        if (!j && forwardOnly(s.edge) && s.t > 0) continue
        const id = this.id(s.edge + j)
        push(id, 4 * s.gap + length(s.point, this.point(id)), -k - 1)
      }
    })
    while (heap.length) {
      const [score, id, cost] = heap[0]
      if (score >= best) break
      const tail = heap.pop()!
      if (heap.length) {
        let i = 0
        while (i * 2 + 1 < heap.length) {
          let j = i * 2 + 1
          if (j + 1 < heap.length && heap[j + 1][0] < heap[j][0]) j++
          if (heap[j][0] >= tail[0]) break
          heap[i] = heap[j]
          i = j
        }
        heap[i] = tail
      }
      if (cost !== costs[id]) continue
      const targets = ends.get(id)
      if (targets)
        for (const g of targets) {
          const c = cost + length(this.point(id), g.point) + 4 * g.gap
          if (c < best) {
            best = c
            last = id
            finish = g.point
          }
        }
      for (let i = this.head[id]; i >= 0; i = this.next[i]) {
        const tier = ((this.edges[i | 1] >>> 24) & 15) - 2
        if (walk ? tier >= 6 : tier < 0 || (i & 1 && forwardOnly(i))) continue
        const b = this.id(i ^ 1)
        const d = Math.hypot(this.xy[2 * b] - this.xy[2 * id], this.xy[2 * b + 1] - this.xy[2 * id + 1]) / 10
        push(b, cost + d * (walk ? 1 : 1 + 0.12 * (6 - tier)), id)
      }
    }
    if (last >= 0) {
      path = [finish]
      while (last >= 0) {
        path.push(this.point(last))
        last = parent[last]
      }
      path.push(sources[-last - 1].point)
      path.reverse()
    }
    if (!path.length) return null
    let distance = 0
    for (let i = 1; i < path.length; i++) distance += length(path[i - 1], path[i])
    return { path, distance }
  }
}
