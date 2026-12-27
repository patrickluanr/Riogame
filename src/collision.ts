import { fleet } from './fleet'
// All dimensions are in metres and use vehicle.ts's local X and negative Z.
export type Body = { x: number; z: number; c: number; s: number; halfWidth: number; halfLength: number }
// Mix high bits so paint, travel direction and model are independent.
export function fleetIndex(seed: number) {
  if (seed >= 0 && seed < fleet.length) return seed
  const mixed = Math.imul(seed ^ (seed >>> 16), 0x45d9f3b)
  return ((mixed ^ (mixed >>> 16)) >>> 0) % fleet.length
}
export function body(x: number, z: number, yaw: number, halfWidth: number, halfLength: number): Body {
  return { x, z, c: Math.cos(yaw), s: Math.sin(yaw), halfWidth, halfLength }
}
export function carBody(x: number, z: number, yaw: number, style = -1, _parked = false) {
  const car = fleet[style < 0 ? 0 : fleetIndex(style)]
  // Include bumper plates and a partial mirror allowance.
  return body(x, z, yaw, car.width * .5 + .036, car.length * .5 + .05)
}
export function touches(a: Body, x: number, z: number, r: number) {
  const dx = x - a.x,
    dz = z - a.z
  const u = Math.max(0, Math.abs(dx * a.c + dz * a.s) - a.halfWidth)
  const v = Math.max(0, Math.abs(dx * a.s - dz * a.c) - a.halfLength)
  return u * u + v * v <= r * r
}
// Separating axes from both vehicles. Rotated boxes can overlap at a
// bumper corner even if none of the centers lies inside the other.
export function overlaps(a: Body, b: Body, pad = 0) {
  const x = b.x - a.x,
    z = b.z - a.z
  const c = Math.abs(a.c * b.c + a.s * b.s),
    s = Math.abs(a.s * b.c - a.c * b.s)
  return (
    Math.abs(x * a.c + z * a.s) <= a.halfWidth + c * b.halfWidth + s * b.halfLength + pad &&
    Math.abs(x * a.s - z * a.c) <= a.halfLength + s * b.halfWidth + c * b.halfLength + pad &&
    Math.abs(x * b.c + z * b.s) <= b.halfWidth + c * a.halfWidth + s * a.halfLength + pad &&
    Math.abs(x * b.s - z * b.c) <= b.halfLength + s * a.halfWidth + c * a.halfLength + pad
  )
}
export function crosses(a: Body, ring: number[], contact?: Contact) {
  const w = a.halfWidth,
    h = a.halfLength
  let dx = ring[ring.length - 2] - a.x,
    dz = ring[ring.length - 1] - a.z
  let x = dx * a.c + dz * a.s,
    z = dx * a.s - dz * a.c
  let nearest = Infinity
  for (let i = 0; i < ring.length; i += 2) {
    dx = ring[i] - a.x
    dz = ring[i + 1] - a.z
    const u = dx * a.c + dz * a.s,
      v = dx * a.s - dz * a.c
    // Local X and Z, then the normal of this particular wall segment.
    if (
      Math.min(x, u) <= w &&
      Math.max(x, u) >= -w &&
      Math.min(z, v) <= h &&
      Math.max(z, v) >= -h &&
      Math.abs(x * v - z * u) <= w * Math.abs(v - z) + h * Math.abs(u - x)
    ) {
      if (!contact) return true
      const ex = u - x,
        ez = v - z
      const length = Math.hypot(ex, ez)
      if (length > 1e-6) {
        const signedDistance = (x * ez - z * ex) / length
        const station = Math.max(0, Math.min(1, -(x * ex + z * ez) / (length * length)))
        const distance = (x + station * ex) ** 2 + (z + station * ez) ** 2
        if (distance < nearest) {
          nearest = distance
          const sign = signedDistance < 0 ? -1 : 1
          contact.x = (sign * (-ez * a.c + ex * a.s)) / length
          contact.z = (sign * (-ez * a.s - ex * a.c)) / length
        }
      }
    }
    x = u
    z = v
  }
  return nearest < Infinity
}

// The contact points out of the obstacle, toward the vehicle. Reuse the
// same footprint tests for damage and rigid collisions so their timing agrees.
export type Contact = { x: number; z: number }
export function circleContact(a: Body, x: number, z: number, radius: number, out: Contact) {
  const dx = x - a.x,
    dz = z - a.z
  const u = dx * a.c + dz * a.s,
    v = dx * a.s - dz * a.c
  let du = Math.max(-a.halfWidth, Math.min(a.halfWidth, u)) - u
  let dv = Math.max(-a.halfLength, Math.min(a.halfLength, v)) - v
  const squared = du * du + dv * dv
  if (squared > radius * radius) return false
  if (squared < 1e-12) {
    if (a.halfLength - Math.abs(v) < a.halfWidth - Math.abs(u)) dv = v >= 0 ? -1 : 1
    else du = u >= 0 ? -1 : 1
  }
  const inverseLength = 1 / Math.hypot(du, dv)
  out.x = (a.c * du + a.s * dv) * inverseLength
  out.z = (a.s * du - a.c * dv) * inverseLength
  return true
}

const boxAxes = [0, 1, 2, 3]
export function boxContact(a: Body, b: Body, out: Contact) {
  const dx = a.x - b.x,
    dz = a.z - b.z
  let minimum = Infinity,
    nx = 0,
    nz = 0
  for (const i of boxAxes) {
    const basis = i < 2 ? a : b
    const x = i % 2 ? basis.s : basis.c
    const z = i % 2 ? -basis.c : basis.s
    const da = Math.abs(x * a.c + z * a.s) * a.halfWidth + Math.abs(x * a.s - z * a.c) * a.halfLength
    const db = Math.abs(x * b.c + z * b.s) * b.halfWidth + Math.abs(x * b.s - z * b.c) * b.halfLength
    const offset = dx * x + dz * z
    const depth = da + db - Math.abs(offset)
    if (depth < 0) return false
    if (depth < minimum) {
      minimum = depth
      nx = x * (offset < 0 ? -1 : 1)
      nz = z * (offset < 0 ? -1 : 1)
    }
  }
  out.x = nx
  out.z = nz
  return true
}

export function rebound(vx: number, vz: number, normal: Contact) {
  const impact = Math.max(0, -vx * normal.x - vz * normal.z)
  // Keep most of the tangential motion. Restitution falls at higher speed
  // as the bodywork absorbs more of the normal impulse.
  const retention = 1 - Math.min(0.23, impact * 0.017)
  const bounce = impact < 0.9 ? 0 : impact * (0.12 + 0.17 / (1 + impact * 0.17))
  return {
    x: (vx + impact * normal.x) * retention + bounce * normal.x,
    z: (vz + impact * normal.z) * retention + bounce * normal.z,
    impact,
  }
}
