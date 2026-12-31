// Paints the 798 m cut mask sampled as cutMap by the terrain and facade
// shaders (avenue sets cut.z = 798 and flipY = false to match; canvas
// +y is world +z). Channel packing:
// R = 255 road-cut polygons; terrain discards where R > 0.76, leaving a small underlap.
// G = gravel 7, courts 12..55, asphalt 60, bay rows 62..81, overwritten
//     by 255 bridge footprints (kind 1), which suppress aerial decks.
// B = tunnel roof elevation in metres; terrain discards only below it.
// Paint order and composite modes are load-bearing: lighten keeps the
// highest tunnel roof / bridge mark, lighter saturates the red cuts.
import { at, lanePoint } from './roads'
import type { Strip } from './surface'
import type { Court } from './espacos'

export type Lot = [id: number, x: number, z: number, angle: number, rings: number[][],
  rows: [u: number, v: number, side: number, count: number][], gravel: number]
export type Bay = [x: number, z: number, angle: number, halfWidth: number, side: number]
export const maxBays = 20
export const mapSize = 1024
export function paintMask(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  z: number,
  segments: Strip[],
  cuts: Float32Array,
  courts: Court[],
  lots: Lot[] = [],
  bays: Bay[] = [],
) {
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.fillStyle = 'black'
  ctx.fillRect(0, 0, mapSize, mapSize)
  const m = mapSize / 798
  ctx.setTransform(m, 0, 0, m, mapSize / 2 - x * m, mapSize / 2 - z * m)
  // Blue holds the tunnel roof elevation, leaving higher ground intact.
  ctx.lineCap = 'round'
  ctx.globalCompositeOperation = 'lighten'
  for (const s of segments)
    if (s.road.kind < 0) {
      const half = s.road.width * 0.5 + 0.21
      ctx.lineWidth = 0.36
      ctx.lineJoin = 'round'
      const n = s.heights.length - 1
      for (let i = 0; i < n; i++) {
        const ceiling = Math.min(255, Math.ceil(Math.max(s.heights[i], s.heights[i + 1]) + 5.5))
        ctx.fillStyle = ctx.strokeStyle = 'rgb(0,0,' + ceiling + ')'
        const a = (s.length * i) / n,
          b = (s.length * (i + 1)) / n
        ctx.beginPath()
        ctx.moveTo(...lanePoint(s, a, -half))
        ctx.lineTo(...lanePoint(s, b, -half))
        ctx.lineTo(...lanePoint(s, b, half))
        ctx.lineTo(...lanePoint(s, a, half))
        ctx.closePath()
        ctx.fill()
        ctx.stroke()
      }
    }
  // Use the actual mitered polygons, sidewalk limits and curved corners.
  // A centerline stroke leaves triangular terrain fins on bends and ramps.
  ctx.globalCompositeOperation = 'lighter'
  ctx.fillStyle = '#ff0000'
  for (let i = 0; i < cuts.length;) {
    const n = cuts[i++]
    ctx.beginPath()
    ctx.moveTo(cuts[i++], cuts[i++])
    for (let j = 1; j < n; j++) ctx.lineTo(cuts[i++], cuts[i++])
    ctx.closePath()
    ctx.fill()
  }
  ctx.globalCompositeOperation = 'lighten'
  for (const [, , , , rings, , gravel] of lots) {
    ctx.fillStyle = gravel ? '#000700' : '#003c00'
    ctx.beginPath()
    for (const r of rings) {
      ctx.moveTo(r[0], r[1])
      for (let i = 2; i < r.length; i += 2) ctx.lineTo(r[i], r[i + 1])
      ctx.closePath()
    }
    ctx.fill('evenodd')
  }
  // Pad by half a texel. The shader trims to exact metric bounds.
  bays.forEach(([px, pz, angle, half], i) => {
    ctx.save()
    ctx.translate(px, pz)
    ctx.rotate(angle)
    ctx.fillStyle = 'rgb(0,' + (62 + i) + ',0)'
    ctx.fillRect(-half - 0.52, -3.12, 2 * half + 1.04, 6.24)
    ctx.restore()
  })
  courts.forEach((row, i) => {
    const [px, pz, angle, l, w] = row
    ctx.save()
    ctx.translate(px, pz)
    ctx.rotate(angle)
    ctx.fillStyle = 'rgb(0,' + (i + 12) + ',0)'
    ctx.fillRect(-l / 2 - 0.75, -w / 2 - 0.75, l + 1.5, w + 1.5)
    ctx.restore()
  })
  ctx.strokeStyle = '#00ff00'
  for (const s of segments)
    if (s.road.kind === 1) {
      ctx.lineWidth = s.road.width + 0.34
      ctx.beginPath()
      ctx.moveTo(s.a, s.b)
      ctx.lineTo(...at(s, s.length, 0))
      ctx.stroke()
    }
  ctx.globalCompositeOperation = 'source-over'
}
// Worker entry: undefined when OffscreenCanvas 2D is unavailable, and
// avenue then paints the same mask on the main thread. Never throw here.
let offscreen: OffscreenCanvas | undefined
export function workerMask(x: number, z: number, segments: Strip[], cuts: Float32Array, courts: Court[], lots: Lot[] = [], bays: Bay[] = []) {
  if (typeof OffscreenCanvas === 'undefined') return
  try {
    offscreen ??= new OffscreenCanvas(mapSize, mapSize)
    const ctx = offscreen.getContext('2d')
    if (!ctx || !offscreen.transferToImageBitmap) return
    paintMask(ctx, x, z, segments, cuts, courts, lots, bays)
    return offscreen.transferToImageBitmap()
  } catch {
    // Older embedded browsers can expose OffscreenCanvas without 2D support.
    return
  }
}
