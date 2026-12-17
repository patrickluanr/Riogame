import { at, lanePoint } from './roads'
import type { Strip } from './surface'
import type { Court } from './espacos'

export const mapSize = 1024
export function paintMask(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  z: number,
  segments: Strip[],
  cuts: Float32Array,
  courts: Court[],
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
let offscreen: OffscreenCanvas | undefined
export function workerMask(x: number, z: number, segments: Strip[], cuts: Float32Array, courts: Court[]) {
  if (typeof OffscreenCanvas === 'undefined') return
  try {
    offscreen ??= new OffscreenCanvas(mapSize, mapSize)
    const ctx = offscreen.getContext('2d')
    if (!ctx || !offscreen.transferToImageBitmap) return
    paintMask(ctx, x, z, segments, cuts, courts)
    return offscreen.transferToImageBitmap()
  } catch {
    // Older embedded browsers can expose OffscreenCanvas without 2D support.
    return
  }
}
