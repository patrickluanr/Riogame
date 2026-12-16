import earcut from 'earcut'
import { parcels } from './data'
// Vertices for the entire tile are batched. Facade UVs are in metres.
// Store two vertices per survey point, derive flat normals in the fragment shader.
const cache = new Map<number, Int16Array>()
async function build(id: number, threshold: number) {
  const src = cache.get(id) || (await parcels(id))
  if (cache.size > 42) cache.delete(cache.keys().next().value!)
  cache.set(id, src)
  let at = 0
  const bins = new Map<number, { axes: number[]; points: number[]; indices: number[]; uv: number[] }>()
  const size = threshold === 0 ? 2500 : threshold === 8 ? 5000 : 23000
  while (at < src.length) {
    const n = src[at++],
      base = src[at++],
      h = src[at++],
      type = src[at++]
    if (h < threshold * 10) break
    // One dedicated stadium shell replaces this surveyed extrusion at every LOD.
    // Keep its ring in the collision survey, including the open pitch.
    if (
      id === 470 &&
      n === 3 &&
      base === 80 &&
      h === 254 &&
      src[at] === 372 &&
      src[at + 1] === 16444 &&
      src[at + 2] === 8085
    ) {
      for (let i = 0; i < n; i++) at += 1 + 2 * src[at]
      continue
    }
    const cell = Math.floor(src[at + 1] / size) + Math.floor(src[at + 2] / size) * 32
    // Stable parcel styles are independent of LOD, scene position and draw order.
    const style = 3 + ((Math.imul(src[at + 1], 3253) ^ Math.imul(src[at + 2], 13331) ^ (id * 53)) & 1023)
    if (!bins.has(cell)) bins.set(cell, { axes: [], points: [], indices: [], uv: [] })
    const { points, indices, uv, axes } = bins.get(cell)!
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
    const roof = earcut(outline, holes, 2)
    for (let k = roof.length - 1; k >= 0; k--) indices.push(start + roof[k] * 2)
  }
  const transfers: ArrayBuffer[] = []
  const chunks = []
  for (const { points, indices, uv, axes } of bins.values()) {
    const axis = new Int16Array(axes),
      p = new Int16Array(points),
      u = new Int16Array(uv)
    const ix = points.length < 196600 ? new Uint16Array(indices) : new Uint32Array(indices)
    chunks.push({ axis, p, u, ix })
    transfers.push(axis.buffer, p.buffer, u.buffer, ix.buffer)
  }
  self.postMessage({ id, threshold, chunks }, { transfer: transfers })
}
self.onmessage = (event) => {
  const { id, threshold } = event.data
  build(id, threshold).catch((e) => self.postMessage({ id, error: String(e) }))
}
