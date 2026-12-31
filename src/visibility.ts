import type { Box3, Vector3, Frustum } from 'three'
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
  private wallRange = new Float32Array(n)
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
      // Special collision hulls (open arcades, museum canopy) are not opaque.
      if (b.landmark) continue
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
      // A fully nearby, continuous perimeter also covers the sectors that
      // straddle its corners. Bound the entire silhouette by the farthest
      // wall. Never bridge separate buildings or extrapolate past an edge.
      const distance = Math.sqrt(dx * dx + dz * dz)
      const whole = distance > b.radius + 0.1 && distance + b.radius < 110
      const center = whole ? Math.atan2(-dz, -dx) * unit : 0
      let lo = Infinity,
        hi = -Infinity
      let ax = v[v.length - 2] - x,
        az = v[v.length - 1] - z
      let angle = Math.atan2(az, ax) * unit
      for (let i = 0; i < v.length; i += 2) {
        const bx = v[i] - x,
          bz = v[i + 1] - z
        const next = Math.atan2(bz, bx) * unit
        if (whole) {
          const q = relative(next, center)
          lo = Math.min(lo, q)
          hi = Math.max(hi, q)
        }
        if (ax * bz - az * bx < -0.01) {
          const range2 = Math.max(ax * ax + az * az, bx * bx + bz * bz)
          const end = relative(next, angle)
          if (range2 <= 12100 && range2 >= 1 && angle - end <= n * 0.47) {
            const range = Math.sqrt(range2)
            this.cover(end, angle, high / range, low / range, range)
          }
        }
        ax = bx
        az = bz
        angle = next
      }
      if (whole) this.cover(lo, hi, high / (distance + b.radius), low / (distance + b.radius), distance + b.radius)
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
  private cover(lo: number, hi: number, slope: number, horizon: number, range: number) {
    for (let k = Math.ceil(lo); k < Math.floor(hi); k++) {
      const idx = k & (n - 1)
      if (this.slopes[idx] < slope) {
        this.slopes[idx] = slope
        this.lower[idx] = horizon
        this.wallRange[idx] = range
      }
    }
  }
  hides(box: Box3, instance = false) {
    return this.hidesBox(box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z, instance)
  }
  hidesBox(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number, instance = false) {
    if (!this.active) return false
    const { x, y, z } = this.eye
    const x0 = minX - x,
      x1 = maxX - x,
      z0 = minZ - z,
      z1 = maxZ - z
    const nearX = Math.max(0, x0, -x1),
      nearZ = Math.max(0, z0, -z1)
    // Nearby buildings can be the occluder itself. Only test detached
    // instances within the street grid, and require every covering wall
    // to end well before the nearest point of the instance.
    const near2 = nearX * nearX + nearZ * nearZ
    const local = near2 < 122 * 122
    if (local && (!instance || near2 < 18 * 18)) return false
    const near = Math.sqrt(near2)
    // Tight tangent corners of the rectangle. Rotate into the positive X
    // half-plane first so crossing the +/- pi seam is unambiguous.
    let l: number, r: number, bottom: number, top: number, offset: number
    if (x0 > 0) {
      l = x0
      r = x1
      bottom = z0
      top = z1
      offset = 0
    } else if (x1 < 0) {
      l = -x1
      r = -x0
      bottom = -z1
      top = -z0
      offset = n / 2
    } else if (z0 > 0) {
      l = z0
      r = z1
      bottom = -x1
      top = -x0
      offset = n / 4
    } else {
      l = -z1
      r = -z0
      bottom = x0
      top = x1
      offset = -n / 4
    }
    let first = offset + Math.floor(Math.atan2(bottom, bottom < 0 ? l : r) * unit)
    const last = offset + Math.ceil(Math.atan2(top, top > 0 ? l : r) * unit)
    const high = Math.max(0, (maxY - y) / near) + 0.001,
      low = Math.min(0, (minY - y) / near) - 0.001
    if (last - first >= n) return false
    while (first <= last) {
      const idx = first & (n - 1)
      // Skip a whole aligned block when it lies inside the span and
      // every sector in it passes.
      if (!local && idx % blockSize === 0 && first + blockSize - 1 <= last) {
        const b = idx / blockSize
        if (this.blockSlope[b] < high || this.blockLower[b] > low) return false
        first += blockSize
        continue
      }
      if (local && this.wallRange[idx] + 4 >= near) return false
      if (this.slopes[idx] < high || this.lower[idx] > low) return false
      first++
    }
    return true
  }
}

// One seven-word record per index run: exclusive end and min/max XYZ in
// world decimetres. AABB support points avoid allocating Three boxes.
function rejected(spans: Int32Array, i: number, frustum: Frustum, occlusion?: Visibility) {
  const x0 = spans[i + 1] * 0.1 - 0.02,
    y0 = spans[i + 2] * 0.1 - 0.02,
    z0 = spans[i + 3] * 0.1 - 0.02
  const x1 = spans[i + 4] * 0.1 + 0.02,
    y1 = spans[i + 5] * 0.1 + 0.02,
    z1 = spans[i + 6] * 0.1 + 0.02
  for (let k = 0; k < 6; k++) {
    const plane = frustum.planes[k],
      v = plane.normal
    if (
      v.x * (v.x < 0 ? x0 : x1) + v.y * (v.y < 0 ? y0 : y1) + v.z * (v.z < 0 ? z0 : z1) + plane.constant <
      0
    )
      return true
  }
  return !!occlusion?.hidesBox(x0, y0, z0, x1, y1, z1)
}

// Clip only invisible prefixes and suffixes. Interior gaps stay in the draw,
// avoiding separate submissions, dynamic index uploads or WebGL extensions.
export function trimRanges(
  spans: Int32Array,
  range: { start: number; count: number },
  frustum: Frustum,
  occlusion?: Visibility,
) {
  let first = 0,
    last = spans.length - 7
  while (first <= last && rejected(spans, first, frustum, occlusion)) first += 7
  if (first > last) return false
  while (last > first && rejected(spans, last, frustum, occlusion)) last -= 7
  range.start = first === 0 ? 0 : spans[first - 7]
  range.count = spans[last] - range.start
  return true
}
