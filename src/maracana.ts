import { Batch, type XYZ } from './mesh'
import * as T from 'three'

// OSM pitch frame in SIRGAS 2000. Inner and outer radii fitted to the two
// main boundaries of the IPP survey polygon in tile 30_11, roof at 33.4 m.
export const pitch = { x: 21510.61, z: -1113.99, angle: 2.124136 }
export function stadium(material: T.Material) {
  const b = new Batch()
  const bays = 60,
    step = (Math.PI * 2) / bays
  const stone = 0xd2cfc0,
    white = 0xf2eee1,
    edge = 0xbcbfb9,
    dark = 0x2a393c
  const point = (t: number, r: number, h: number): XYZ => [
    (79.3 + r) * Math.cos(t),
    h,
    (60.4 + r) * Math.sin(t),
  ]
  for (let i = 0; i < bays; i++) {
    const t = step * i,
      q = t + step
    const band = (r: number, y: number, u: number, h: number, color: number, mat = 24, s = 1, v = 1) => {
      b.quad(point(t, r, y), point(q, r, y), point(q, u, h), point(t, u, h), color, mat, s, v)
    }
    // Terraced seating. Each strip carries a section of the coloured seat pattern.
    const sector = (Math.floor(i / 5) + 1) % 4
    const tone = [0xe9c73e, 0x6cacca, 0x5a9cb5, 0xe4bd37][sector]
    band(0, 5, 0, 8.78, dark)
    band(-0.08, 7.32, -0.08, 8.26, i % 2 ? 0x176648 : 0x12668a)
    band(0, 8.78, 2.3, 8.87, stone)
    band(2.3, 8.87, 23, 16.74, tone, 40, 17, 26)
    band(23, 16.74, 23, 19.6, dark, 2)
    band(22.65, 19.6, 25.8, 19.86, edge)
    band(25.8, 19.86, 47.2, 29.7, sector % 2 ? 0x82bfd3 : 0xe5c95d, 40, 22, 29)
    band(47.2, 29.7, 52, 30.1, stone)
    band(52, 30.1, 52, 32.3, dark)
    // Recessed perimeter concourses, horizontal concrete fins and paired piers.
    band(73, 3, 73, 31.5, 0x455456, 41, 10, 3)
    for (const h of [12, 18.8, 25.6, 31.5]) {
      band(73, h, 78, h, 0x777c77)
      band(78, h, 78, h + 0.72, stone)
      band(78, h + 0.72, 73, h + 0.72, edge)
    }
    for (const a of [t, t + step * 0.39]) {
      b.bar(point(a, 74, 5), point(a, 79, 32.8), 1.55, stone, 24, false)
      b.bar(point(a, 73.7, 12.8), point(a, 77.5, 17.5), 0.9, edge, 24, false)
    }
    band(79, 31.5, 79, 33.4, white)
    band(79, 33.4, 70, 33.4, stone)
    // Scalloped membrane, tension ribs, twin inner rings and floodlight banks.
    for (let j = 0; j < 4; j++) {
      const panel = (k: number, r: number): XYZ => {
        const f = k / 4
        const y = 37.8 - r * 0.045 + Math.sin(Math.PI * f) * 1.38 * Math.sin((r / 76) * Math.PI)
        return point(t + step * f, r, y)
      }
      for (const r of [0, 19, 38, 57]) {
        b.quad(panel(j, r), panel(j + 1, r), panel(j + 1, r + 19), panel(j, r + 19), j % 3 ? white : 0xe4e2d7)
      }
    }
    b.bar(point(t, 0, 37.85), point(t, 76, 34.42), 0.33, edge, 3, false)
    b.bar(point(t, 76, 31.75), point(t, 76, 34.65), 0.62, edge, 3, false)
    for (const y of [36.4, 37.95]) b.bar(point(t, 0, y), point(q, 0, y), 0.36, edge, 3, false)
    b.bar(point(t, 0, 36.4), point(q, 0, 37.95), 0.15, dark, 3, false)
    if (i % 2 === 0) {
      band(2, 35.34, 2, 36.52, dark)
      band(1.9, 35.52, 1.9, 36.29, 0xffefc4, 42, 13, 2)
    }
  }
  const model = new T.Mesh(b.geo(), material)
  model.name = 'Estádio Jornalista Mário Filho'
  model.rotation.y = -pitch.angle
  model.position.set(pitch.x, 0, pitch.z)
  return model
}
