import type { Box3, Vector3 } from 'three'
import type { Avenue } from './avenue'

// Angular spans of nearby opaque survey walls. Each stored sample represents
// a *whole* sector covered from below the eye to a conservative roof slope.
// A partially covered sector never hides a packet of distant geometry.
const n = 1024,
  unit = n / (2 * Math.PI)
function relative(theta: number, center: number) {
  if (theta - center > n / 2) return theta - n
  if (theta - center < -n / 2) return theta + n
  return theta
}
export class Visibility {
  slopes = new Float32Array(n)
  lower = new Float32Array(n)
  active = false
  eye!: Vector3
  prepare(eye: Vector3, avenue: Avenue, enabled: boolean) {
    this.active = enabled && avenue.ready
    if (!this.active) return
    this.eye = eye
    const { x, y, z } = eye
    this.slopes.fill(0)
    this.lower.fill(0)
    for (const b of avenue.obstacles) {
      const high = b.y + (b.eave ?? b.h) - y - 0.15,
        low = b.y - 3.05 - y
      if (high <= 0 || low >= 0 || Math.abs(x - b.x) > 110 + b.radius || Math.abs(z - b.z) > 110 + b.radius)
        continue
      const v = b.v
      for (let i = 0, j = v.length - 2; i < v.length; j = i, i += 2) {
        const ax = v[j] - x,
          az = v[j + 1] - z,
          bx = v[i] - x,
          bz = v[i + 1] - z
        const range2 = Math.max(ax * ax + az * az, bx * bx + bz * bz)
        if (range2 > 12100 || range2 < 1 || ax * bz - az * bx >= -0.01) continue
        const range = Math.sqrt(range2)
        const a = Math.atan2(az, ax) * unit
        const end = relative(Math.atan2(bz, bx) * unit, a)
        if (a - end > n * 0.47) continue
        const slope = high / range,
          horizon = low / range
        for (let k = Math.ceil(end); k < Math.floor(a); k++) {
          const idx = k & (n - 1)
          if (this.slopes[idx] < slope) {
            this.slopes[idx] = slope
            this.lower[idx] = horizon
          }
        }
      }
    }
  }
  hides(box: Box3) {
    if (!this.active) return false
    const { x, y, z } = this.eye
    const x0 = box.min.x - x,
      x1 = box.max.x - x,
      z0 = box.min.z - z,
      z1 = box.max.z - z
    const nearX = Math.max(0, x0, -x1),
      nearZ = Math.max(0, z0, -z1)
    if (nearX * nearX + nearZ * nearZ < 14884) return false
    const near = Math.hypot(nearX, nearZ)
    const center = Math.atan2(z0 + z1, x0 + x1) * unit
    const a = relative(Math.atan2(z0, x0) * unit, center),
      b = relative(Math.atan2(z1, x0) * unit, center)
    const c = relative(Math.atan2(z0, x1) * unit, center),
      d = relative(Math.atan2(z1, x1) * unit, center)
    const high = Math.max(0, (box.max.y - y) / near) + 0.001,
      low = Math.min(0, (box.min.y - y) / near) - 0.001
    const first = Math.floor(Math.min(a, b, c, d)),
      last = Math.ceil(Math.max(a, b, c, d))
    for (let k = first; k <= last; k++) {
      const s = k & (n - 1)
      if (this.slopes[s] < high || this.lower[s] > low) return false
    }
    return true
  }
}
