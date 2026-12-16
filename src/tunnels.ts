import { lanePoint, along } from './roads'
import { roadHeight, type Strip, type Grade } from './surface'
import type { Batch, XYZ } from './mesh'

// A chamfered liner follows the same miter and station samples as the deck.
export function lineTunnel(b: Batch, g: Grade, s: Strip) {
  const w = s.road.width * 0.5,
    count = s.heights.length - 1
  const pt = (t: number, l: number, h: number): XYZ => {
    const [x, z] = lanePoint(s, t * s.length, l)
    return [x, roadHeight(g, s, x, z, t) + h, z]
  }
  for (let i = 0; i < count; i++) {
    const a = i / count,
      c = (i + 1) / count
    const panel = (l: number, y: number, r: number, h: number, color: number, material = 0) =>
      b.quad(pt(a, l, y), pt(c, l, y), pt(c, r, h), pt(a, r, h), color, material)
    for (const side of [-1, 1]) {
      const edge = side * w
      panel(edge, -0.45, edge, 1.06, 0x55565a)
      panel(edge, 1.06, edge, 1.28, 0xe3a32b)
      panel(edge, 1.28, edge, 4.22, 0xb7b9b2, 23)
      panel(edge, 4.22, edge * 0.74, 5.36, 0x777878)
    }
    panel(-w * 0.74, 5.36, w * 0.74, 5.36, 0x383a3b)
  }
  for (let d = Math.ceil(s.offset / 9) * 9; d < s.offset + s.length; d += 9) {
    for (const side of [-1, 1]) {
      const t = (d - s.offset) / s.length
      b.box(...pt(t, side * w * 0.56, 5.26), 0.23, 0.11, 1.95, 0xffebce, -along(s), 4)
      b.box(...pt(t, side * (w - 0.035), 0.65), 0.068, 0.16, 0.22, 0xffad25, -along(s), 4)
    }
  }
}
