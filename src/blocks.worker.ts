import { fuelRoof } from './fuelRoofs'
import { bespoke } from './landmarkSites'
// Worker hosted by city.ts: extrudes one 2 km tile's surveyed buildings
// into height-band chunks for the facade shader. Positions and heights
// are decimetres local to the tile; city scales the group by 0.1.
import { parcelStyle } from './typology'
import { hipRoof } from './roof'
import earcut from 'earcut'
import { urbanParcels } from './data'
// Message boundary with city.ts (its onmessage destructures the reply).
// Keep these shapes in sync with the postMessage/onmessage pair there;
// they are local types, not exported, so importing this module from the
// main thread (which would bundle the worker) is never needed for them.
type BlocksRequest = { id: number; threshold: number; ceiling?: number }
type BlocksChunk = {
  axis: Int16Array
  p: Int16Array
  u: Int16Array
  ix: Uint16Array | Uint32Array
  band: number
  bounds: number[]
  spans: Int32Array
}
type BlocksReply =
  | { id: number; threshold: number; ceiling: number; chunks: BlocksChunk[] }
  | { id: number; error: string }
const post = (reply: BlocksReply, transfer?: ArrayBuffer[]) =>
  self.postMessage(reply, transfer ? { transfer } : undefined)
// Vertices for the entire tile are batched. Facade UVs are in metres.
// Store two vertices per survey point, derive flat normals in the fragment shader.
// Device-class cache cap: low-core / low-memory devices (typical phones)
// retain fewer decoded building tiles; desktop cap unchanged.
const constrained =
  typeof navigator !== 'undefined' &&
  ((navigator.hardwareConcurrency || 8) <= 4 ||
    ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4)
const cacheCap = constrained ? 24 : 42
const cache = new Map<number, Int16Array>()
const pending = new Map<number, Promise<Int16Array>>()
async function parcels(id: number) {
  const hit = cache.get(id)
  if (hit) {
    cache.delete(id)
    cache.set(id, hit)
    return hit
  }
  let loading = pending.get(id)
  if (!loading) {
    loading = urbanParcels(id)
      .then((src) => {
        if (cache.size > cacheCap) cache.delete(cache.keys().next().value!)
        cache.set(id, src)
        return src
      })
      .finally(() => pending.delete(id))
    pending.set(id, loading)
  }
  return loading
}
async function build(id: number, threshold: number, ceiling = Infinity) {
  const src = await parcels(id)
  let at = 0
  const bins = new Map<
    number,
    {
      band: number
      bounds: number[]
      axes: number[]
      points: number[]
      pages: { indices: number[]; box: number[] }[]
      uv: number[]
    }
  >()

  // Records arrive sorted by descending height (scripts/buildings.py), so
  // the first record below threshold ends the scan. Preserve that order
  // in any upstream filtering; do not re-sort here.
  while (at < src.length) {
    const n = src[at++],
      base = src[at++],
      h = src[at++],
      category = src[at++],
      type = category & 3,
      profile = category >> 2
    if (h < threshold * 10) break
    // Bespoke models replace selected survey shells at every LOD.
    // For Maracanã keep the collision ring, including the open pitch.
    // The signature (tile 470 = 30_11, ring count, base, height, first
    // points) must be re-derived whenever the IPP survey tile is rebuilt,
    // or the surveyed shell reappears inside maracana.ts's stadium.
    if (
      h >= ceiling * 10 ||
      bespoke(id, src, at) || fuelRoof(id, src, at) ||
      (id === 470 &&
        n === 3 &&
        base === 80 &&
        h === 254 &&
        src[at] === 372 &&
        src[at + 1] === 16444 &&
        src[at + 2] === 8085)
    ) {
      for (let i = 0; i < n; i++) at += 1 + 2 * src[at]
      continue
    }
    // Bands are disjoint in height, so approaching a block appends only
    // the newly visible roofs. Previously triangulated towers stay resident.
    // Band edges 8/15/32 m are coupled to city.ts goal/keep thresholds;
    // change both sides together or bands fetch/evict inconsistently.
    const band = h >= 320 ? 32 : h >= 150 ? 15 : h >= 80 ? 8 : 0
    const size = band === 0 ? 2500 : band === 8 ? 5000 : band === 15 ? 10000 : 23000
    const cell = band * 2048 + Math.floor(src[at + 1] / size) + Math.floor(src[at + 2] / size) * 32
    // Stable parcel styles are independent of LOD, scene position and draw order.
    const style = 3 + profile * 512 + parcelStyle(src, at, id, profile, h)
    if (!bins.has(cell))
      bins.set(cell, {
        band,
        bounds: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity],
        axes: [],
        points: [],
        pages: [],
        uv: [],
      })
    // Keep the same GPU buffers and one draw per chunk. Group only the indices
    // by a 4x4 Morton grid so opposite edges of the chunk can be trimmed
    // independently. A roof and every wall of a parcel always travel together.
    const { points, pages, uv, axes } = bins.get(cell)!
    const col = Math.floor((src[at + 1] * 4) / size) & 3
    const row = Math.floor((src[at + 2] * 4) / size) & 3
    const key = (col & 1) | ((row & 1) << 1) | ((col & 2) << 1) | ((row & 2) << 2)
    const { indices, box } = (pages[key] ??= {
      indices: [],
      box: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity],
    })
    box[1] = Math.min(box[1], base - 32)
    box[4] = Math.max(box[4], base + h)
    const start = points.length / 3
    const outline: number[] = [],
      holes: number[] = []
    for (let l = 0; l < n; l++) {
      const count = src[at++]
      if (l) holes.push(outline.length / 2)
      const first = at
      for (let p = 0; p < count; p++) {
        const x = src[at++],
          z = src[at++]
        outline.push(x, z)
        box[0] = Math.min(box[0], x)
        box[2] = Math.min(box[2], z)
        box[3] = Math.max(box[3], x)
        box[5] = Math.max(box[5], z)
        const next = p == count - 1 ? first : at
        const sx = src[next],
          sz = src[next + 1]
        const left = points.length / 3,
          right = p == count - 1 ? left - (count - 1) * 2 : left + 2
        // Decimetre positions local to a cell, preserving the surveyed roof altitude.
        points.push(x, base + h, z, x, base - 32, z)
        uv.push(h, h, type + 4 * style, h, -32, type + 4 * style)
        axes.push(0, 0, sx - x, sz - z)
        if (sx != x || sz != z) indices.push(left, right, left + 1, right, right + 1, left + 1)
      }
    }
    const hip = n === 1 && hipRoof(profile, h, outline)
    if (hip) {
      const wall = h - hip.drop,
        tag = 3 + style * 4
      for (let i = start; i < start + 8; i++) {
        if (i % 2 === start % 2) {
          points[i * 3 + 1] -= hip.drop
          uv[i * 3 + 1] = wall
        }
        uv[i * 3] = wall
        uv[i * 3 + 2] = tag
      }
      const [a, b, c, d] = [0, 1, 2, 3].map((i) => start + 2 * ((i + hip.edge) % 4))
      const mid = (l: number, r: number, k: number) => (points[l * 3 + k] + points[r * 3 + k]) * 0.5
      const ridge = (f: number) => {
        const axis = (k: number) => Math.round(mid(a, b, k) * (1 - f) + mid(c, d, k) * f)
        const index = points.length / 3
        points.push(axis(0), base + h, axis(2))
        axes.push(0, 0)
        uv.push(wall, h, tag)
        return index
      }
      const u = ridge(0.225),
        v = ridge(0.775)
      indices.push(a, u, b, b, u, c, c, u, v, c, v, d, d, v, a, a, v, u)
    } else {
      const roof = earcut(outline, holes, 2)
      for (let k = roof.length - 1; k >= 0; k--) indices.push(start + roof[k] * 2)
    }
  }
  const transfers: ArrayBuffer[] = []
  const chunks: BlocksChunk[] = []
  for (const { points, pages, uv, axes, band, bounds } of bins.values()) {
    const axis = new Int16Array(axes),
      p = new Int16Array(points),
      u = new Int16Array(uv)
    const live = pages.filter(Boolean)
    const count = live.reduce((sum, page) => sum + page.indices.length, 0)
    const ix = points.length < 196600 ? new Uint16Array(count) : new Uint32Array(count)
    const spans = new Int32Array(live.length > 1 && count >= 360 ? 7 * live.length : 0)
    let cursor = 0
    for (let i = 0; i < live.length; i++) {
      const { indices, box } = live[i]
      ix.set(indices, cursor)
      cursor += indices.length
      for (let k = 0; k < 3; k++) {
        bounds[k] = Math.min(bounds[k], box[k])
        bounds[k + 3] = Math.max(bounds[k + 3], box[k + 3])
      }
      if (spans.length) {
        spans[7 * i] = cursor
        spans.set(box, 7 * i + 1)
      }
    }
    chunks.push({ axis, p, u, ix, band, bounds, spans })
    transfers.push(axis.buffer, p.buffer, u.buffer, ix.buffer, spans.buffer)
  }
  post({ id, threshold, ceiling, chunks }, transfers)
}
self.onmessage = (event: MessageEvent<BlocksRequest>) => {
  const { id, threshold, ceiling } = event.data
  return build(id, threshold, ceiling).catch((e) => post({ id, error: String(e) }))
}
