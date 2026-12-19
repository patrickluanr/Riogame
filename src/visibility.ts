import type { Box3, Vector3 } from 'three'
import type { Avenue } from './avenue'

// Angular spans of nearby opaque survey walls. Each stored sample represents
// a *whole* sector covered from below the eye to a conservative roof slope.
// A partially covered sector never hides a packet of distant geometry.
const n = 1024,
  unit = n / (2 * Math.PI),
  blocks = 32,
  blockSize = n / blocks
function relative(theta: number, center: number) {
  if (theta - center > n / 2) return theta - n
  if (theta - center < -n / 2) return theta + n
  return theta
}
export class Visibility {
  slopes = new Float32Array(n)
  lower = new Float32Array(n)
  // Per-block minima/maxima so hides() can skip whole 32-sector blocks
  // instead of scanning every sector of a wide distant packet.
  private blockSlope = new Float32Array(blocks)
  private blockLower = new Float32Array(blocks)
  active = false
  eye!: Vector3
  private lastEye = { x: NaN, y: NaN, z: NaN }
  private lastObstacles: Avenue['obstacles'] | undefined
  prepare(eye: Vector3, avenue: Avenue, enabled: boolean) {
    this.active = enabled && avenue.ready
    if (!this.active) return
    this.eye = eye
    const { x, y, z } = eye
    // Exact-position cache: stationary redraws (traffic/ped ticks under a
    // still camera) reuse the sector field instead of rebuilding it.
    if (
      x === this.lastEye.x &&
      y === this.lastEye.y &&
      z === this.lastEye.z &&
      avenue.obstacles === this.lastObstacles
    )
      return
    this.lastEye.x = x
    this.lastEye.y = y
    this.lastEye.z = z
    this.lastObstacles = avenue.obstacles
    this.slopes.fill(0)
    this.lower.fill(0)
    for (const b of avenue.obstacles) {
      const high = b.y + (b.eave ?? b.h) - y - 0.15,
        low = b.y - 3.05 - y,
        dx = x - b.x,
        dz = z - b.z,
        reach = 110 + b.radius
      if (high <= 0 || low >= 0 || Math.abs(dx) > reach || Math.abs(dz) > reach) continue
      // Whole-building reject before the per-edge loop: every edge point
      // is within b.radius of the centre, so if the centre is beyond
      // 110 + radius no edge can pass the range2 <= 12100 test below.
      if (dx * dx + dz * dz > reach * reach) continue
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
    for (let b = 0; b < blocks; b++) {
      let minSlope = Infinity,
        maxLower = -Infinity
      const base = b * blockSize
      for (let k = 0; k < blockSize; k++) {
        const s = this.slopes[base + k],
          l = this.lower[base + k]
        if (s < minSlope) minSlope = s
        if (l > maxLower) maxLower = l
      }
      this.blockSlope[b] = minSlope
      this.blockLower[b] = maxLower
    }
  }
  hides(box: Box3) {
    return this.hidesBox(box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z)
  }
  hidesBox(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number) {
    if (!this.active) return false
    const { x, y, z } = this.eye
    const x0 = minX - x,
      x1 = maxX - x,
      z0 = minZ - z,
      z1 = maxZ - z
    const nearX = Math.max(0, x0, -x1),
      nearZ = Math.max(0, z0, -z1)
    if (nearX * nearX + nearZ * nearZ < 14884) return false
    const near = Math.hypot(nearX, nearZ)
    // One atan2 + asin instead of five atan2 (centre + four corners):
    // every corner angle lies within centre +/- asin(halfDiagonal /
    // centreDistance), so scanning that slightly wider span is
    // conservative — it can only decline to hide, never hide wrongly.
    const cx = (x0 + x1) / 2,
      cz = (z0 + z1) / 2,
      centerDist = Math.hypot(cx, cz),
      halfDiag = Math.hypot(x1 - x0, z1 - z0) / 2
    if (centerDist <= halfDiag) return false
    const center = Math.atan2(cz, cx) * unit,
      span = Math.asin(Math.min(1, halfDiag / centerDist)) * unit
    const high = Math.max(0, (maxY - y) / near) + 0.001,
      low = Math.min(0, (minY - y) / near) - 0.001
    let first = Math.floor(center - span)
    const last = Math.ceil(center + span)
    if (last - first >= n) return false
    while (first <= last) {
      const idx = first & (n - 1)
      // Skip a whole aligned block when it lies inside the span and
      // every sector in it passes.
      if (idx % blockSize === 0 && first + blockSize - 1 <= last) {
        const b = idx / blockSize
        if (this.blockSlope[b] < high || this.blockLower[b] > low) return false
        first += blockSize
        continue
      }
      if (this.slopes[idx] < high || this.lower[idx] > low) return false
      first++
    }
    return true
  }
}
