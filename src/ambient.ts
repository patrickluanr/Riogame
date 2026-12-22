// Local diffuse sky obstruction: baked in the paving worker from the
// same building footprints as the accepted street tile. No render pass.
import { gradeAt, type Grade } from './surface'
import type { Footprint } from './streetMap'

export const ambientSize = 256
export const ambientSpan = 560
const n = ambientSize
const pitch = ambientSpan / n
const pad = 24
const stride = n + 2 * pad
const directions = [1, -1, stride, -stride, stride + 1, stride - 1, 1 - stride, -1 - stride]
const radii = [1, 2, 4, 7, 11, 16, 22]

export function bakeAmbient(x: number, z: number, grade: Grade, buildings: Footprint[]) {
  const cx = Math.round(x / pitch) * pitch
  const cz = Math.round(z / pitch) * pitch
  const ox = cx - ambientSpan / 2
  const oz = cz - ambientSpan / 2
  const roofs = new Float32Array(stride * stride)
  // Empty cells are not roofs: zero would cast occlusion near or below sea level.
  roofs.fill(-Infinity)
  const crosses: number[] = []
  for (const b of buildings) {
    const reach = ambientSpan / 2 + pitch * pad + b.radius
    if (Math.abs(b.x - cx) > reach || Math.abs(b.z - cz) > reach) continue
    const rings = [b.v, ...b.holes]
    const y = b.y + (b.eave ?? b.h)
    let lo = Infinity
    let hi = -Infinity
    for (const ring of rings)
      for (let i = 1; i < ring.length; i += 2) {
        lo = Math.min(lo, ring[i])
        hi = Math.max(hi, ring[i])
      }
    const end = Math.min(stride, Math.ceil((hi - oz) / pitch + pad - 0.5))
    for (let q = Math.max(0, Math.ceil((lo - oz) / pitch + pad - 0.5)); q < end; q++) {
      const v = oz + (q - pad + 0.5) * pitch
      crosses.length = 0
      for (const ring of rings)
        for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
          if (v < ring[i + 1] === v < ring[j + 1]) continue
          crosses.push(ring[j] + ((ring[i] - ring[j]) * (v - ring[j + 1])) / (ring[i + 1] - ring[j + 1]))
        }
      // Even/odd fill preserves courtyard holes.
      crosses.sort((a, b) => a - b)
      for (let k = 1; k < crosses.length; k += 2) {
        const left = Math.max(0, Math.ceil((crosses[k - 1] - ox) / pitch + pad - 0.5))
        const right = Math.min(stride, Math.ceil((crosses[k] - ox) / pitch + pad - 0.5))
        for (let p = left; p < right; p++) {
          const cell = q * stride + p
          roofs[cell] = Math.max(roofs[cell], y)
        }
      }
    }
  }

  // Cosine-weighted hemispherical obstruction is mean sin²(horizon elevation).
  // A bounded horizon sweep uses eight directions and seven fixed distances.
  // Hardware bilinear filtering interpolates the result at render time.
  const pixels = new Uint8Array(n * n)
  if (buildings.length)
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const origin = gradeAt(grade, ox + (i + 0.5) * pitch, oz + (j + 0.5) * pitch) + 1.4
        const start = (j + pad) * stride + i + pad
        let sum = 0
        for (let k = 0; k < directions.length; k++) {
          const dir = directions[k]
          let slope = 0
          for (let t = 0; t < radii.length; t++) {
            const r = radii[t]
            slope = Math.max(slope, (roofs[start + r * dir] - origin) / r)
          }
          const h2 = slope * slope
          sum += h2 / (h2 + pitch * pitch * (k < 4 ? 1 : 2))
        }
        pixels[j * n + i] = Math.round(sum * (255 / directions.length))
      }
  return { cx, cz, pixels }
}
