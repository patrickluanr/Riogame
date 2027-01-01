import type { Batch } from './mesh'
import type { BreakableKind } from './breakableMath'

export type PropPart = {
  kind: BreakableKind
  x: number
  y: number
  z: number
  vertex: number
  vertices: number
  first: number
  faces: Uint32Array
  circles: [first: number, end: number]
  bodies: [first: number, end: number]
}
export type RecordProp = (kind: BreakableKind, x: number, y: number, z: number, emit: () => void) => void
type Geometry = {
  stops?: Int16Array
  p: Float32Array
  rgb: Uint8Array
  uv: Float32Array
  fx: Float32Array
  ix: Uint32Array | Uint16Array
}
type Range = { first: number; count: number; box: number[] }
export type Packets = Geometry & { ranges: Range[] }

// Run in the streaming worker. Bin each triangle once and compute exact bounds
// (even for long walls spanning cells). No per-triangle arrays or Three objects.
export function packets(source: Batch | Geometry, span: number, parts: PropPart[] = []): Packets {
  const g: Geometry =
    source.p instanceof Float32Array
      ? (source as Geometry)
      : {
          p: new Float32Array(source.p),
          rgb: new Uint8Array(source.rgb),
          fx: new Float32Array(source.fx),
          uv: new Float32Array(source.uv),
          ix: source.p.length < 3 * 65535 ? new Uint16Array(source.ix) : new Uint32Array(source.ix),
        }
  const { p, ix } = g
  const bins = new Map<number, number>(),
    ranges: Range[] = []
  const cells = new Uint16Array(ix.length / 3)
  for (let i = 0; i < ix.length; i += 3) {
    const a = 3 * ix[i]
    const key = Math.floor(p[a] / span) + 20000 * Math.floor(p[a + 2] / span)
    let slot = bins.get(key)
    if (slot === undefined) {
      slot = ranges.length
      bins.set(key, slot)
      ranges.push({
        first: 0,
        count: 0,
        box: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity],
      })
    }
    cells[i / 3] = slot
    const range = ranges[slot],
      box = range.box
    range.count += 3
    // Unrolled exact bounds (was a 3x3 inner loop per triangle).
    for (let j = i; j < i + 3; j++) {
      const k = ix[j] * 3,
        px = p[k],
        py = p[k + 1],
        pz = p[k + 2]
      // Broad phase must include the whole animated beach rally arc.
      const kind = g.fx[2 * ix[j]]
      if (kind === 97) {
        box[0] = Math.min(box[0], px - 3.5)
        box[2] = Math.min(box[2], pz - 3.5)
        box[3] = Math.max(box[3], px + 3.5)
        box[4] = Math.max(box[4], py + 2.3)
        box[5] = Math.max(box[5], pz + 3.5)
      } else if (kind >= 101 && kind <= 104) {
        box[0] = Math.min(box[0], px - 0.9)
        box[1] = Math.min(box[1], py - 1.2)
        box[2] = Math.min(box[2], pz - 0.9)
        box[3] = Math.max(box[3], px + 0.9)
        box[4] = Math.max(box[4], py + 0.53)
        box[5] = Math.max(box[5], pz + 0.9)
      } else if (kind === 108) {
        box[0] = Math.min(box[0], px - 0.5)
        box[2] = Math.min(box[2], pz - 0.5)
        box[3] = Math.max(box[3], px + 0.5)
        box[4] = Math.max(box[4], py + 0.46)
        box[5] = Math.max(box[5], pz + 0.5)
      } else if (kind === 96) {
        box[1] = Math.min(box[1], py - 0.16)
        box[4] = Math.max(box[4], py + 0.44)
      }
      if (px < box[0]) box[0] = px
      if (py < box[1]) box[1] = py
      if (pz < box[2]) box[2] = pz
      if (px > box[3]) box[3] = px
      if (py > box[4]) box[4] = py
      if (pz > box[5]) box[5] = pz
    }
  }
  let n = 0
  for (const range of ranges) {
    range.first = n
    n += range.count
    range.count = 0
  }
  const sorted = p.length < 3 * 65535 ? new Uint16Array(n) : new Uint32Array(n)
  let partIndex = 0
  for (let i = 0; i < n; i += 3) {
    const r = ranges[cells[i / 3]],
      k = r.first + r.count
    sorted[k] = ix[i]
    sorted[k + 1] = ix[i + 1]
    sorted[k + 2] = ix[i + 2]
    r.count += 3
    while (partIndex < parts.length && i >= parts[partIndex].first + parts[partIndex].faces.length * 3)
      partIndex++
    const part = parts[partIndex]
    if (part && i >= part.first) part.faces[(i - part.first) / 3] = k
  }
  return { stops: g.stops, p: g.p, rgb: g.rgb, fx: g.fx, uv: g.uv, ix: sorted, ranges }
}

export const buffers = (g: Packets) => [
  g.p.buffer,
  g.rgb.buffer,
  g.fx.buffer,
  g.uv.buffer,
  g.ix.buffer,
  ...(g.stops ? [g.stops.buffer] : []),
]
