// All dimensions are in metres and use vehicle.ts's local X and negative Z.
export type Body = { x: number; z: number; c: number; s: number; halfWidth: number; halfLength: number }
export const parkedScale = [0.97, 0.865, 1.01, 0.897, 0.94]
export const trafficScale = [0.97, 0.86, 1.01, 0.94, 0.91]
export function body(x: number, z: number, yaw: number, halfWidth: number, halfLength: number): Body {
  return { x, z, c: Math.cos(yaw), s: Math.sin(yaw), halfWidth, halfLength }
}
export function carBody(x: number, z: number, yaw: number, style = -1, parked = false) {
  const i = style % 5
  return body(
    x,
    z,
    yaw,
    style < 0 ? 0.974 : (i === 1 ? 0.93 : 0.974) * 0.94,
    2.265 * (style < 0 ? 1 : (parked ? parkedScale : trafficScale)[i]),
  )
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
export function crosses(a: Body, ring: number[]) {
  const w = a.halfWidth,
    h = a.halfLength
  let dx = ring[ring.length - 2] - a.x,
    dz = ring[ring.length - 1] - a.z
  let x = dx * a.c + dz * a.s,
    z = dx * a.s - dz * a.c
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
    )
      return true
    x = u
    z = v
  }
  return false
}
