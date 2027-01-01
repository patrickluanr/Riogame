// One rigid frame per station in city metres. X is across the platform, -Z follows service.
import survey from './metroSurvey'
import network from './metroNetwork'

export const { plans, rails, cuttings } = survey
export type Frame = { x: number; z: number; yaw: number }
export type Portal = Frame & { y: number; station: number; access: number }
export const landing = 7.48
export const lip = 41.68
export function localPoint(p: Frame, x: number, z: number) {
  const c = Math.cos(p.yaw),
    s = Math.sin(p.yaw)
  return { x: (x - p.x) * c + (z - p.z) * s, z: (z - p.z) * c - (x - p.x) * s }
}
export function streetPoint(p: Frame, x: number, z: number) {
  const c = Math.cos(p.yaw),
    s = Math.sin(p.yaw)
  return { x: p.x + c * x - s * z, z: p.z + c * z + s * x }
}
export const portals: Portal[] = plans.flatMap((p, station) =>
  p.gates.map((g, access) => ({
    ...streetPoint(p, g.x, g.z),
    yaw: p.yaw + g.yaw,
    y: g.y,
    station,
    access,
  })),
)
export function crossing(p: Portal, x: number, z: number, dx: number, dz: number) {
  const a = localPoint(p, x, z),
    b = localPoint(p, x + dx, z + dz)
  if (a.z < 0 || b.z >= 0) return
  const u = a.x + ((b.x - a.x) * a.z) / (a.z - b.z)
  if (Math.abs(u) < 0.93) return b
}
export function stairFraction(distance: number, n: number) {
  const flight = Math.max(0, Math.floor(distance / 5.68))
  const steps = flight * 14 + Math.max(0, Math.min(14, (distance - flight * 5.68) / 0.32))
  return Math.min(1, steps / n)
}
export function inHall(id: number, x: number, z: number) {
  let inside = false
  const p = plans[id]
  for (const ring of p.rings) {
    let a = ring[ring.length - 1]
    for (const b of ring) {
      if (a[1] > z !== b[1] > z && x < a[0] + ((z - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) inside = !inside
      a = b
    }
  }
  return inside
}
export const stops = rails.map((line) => {
  const distances = [0]
  for (const r of line)
    distances.push(
      distances[distances.length - 1] +
        r.slice(1).reduce((n, b, j) => n + Math.hypot(b[0] - r[j][0], b[2] - r[j][2]), 0),
    )
  return distances
})
const tracks = rails.map((line) =>
  line.map((rows) => {
    const ds = [0]
    for (let j = 1; j < rows.length; j++)
      ds.push(ds[j - 1] + Math.hypot(rows[j][0] - rows[j - 1][0], rows[j][2] - rows[j - 1][2]))
    return { ds, rows }
  }),
)
export function chain(service: number, id: number) {
  return stops[service][network.routes[service].order.indexOf(id)]
}
export function railPoint(service: number, at: number) {
  const starts = stops[service]
  let k = 0
  while (k < starts.length - 2 && starts[k + 1] < at) k++
  const { ds, rows } = tracks[service][k]
  const t = at - starts[k]
  let i = 0,
    j = ds.length - 1
  while (j > i + 1) {
    const m = (i + j) >> 1
    if (ds[m] < t) i = m
    else j = m
  }
  const a = rows[i],
    b = rows[j],
    w = (t - ds[i]) / Math.max(0.0001, ds[j] - ds[i])
  return { x: a[0] + (b[0] - a[0]) * w, y: a[1] + (b[1] - a[1]) * w, z: a[2] + (b[2] - a[2]) * w, kind: a[3] }
}
export function railFrame(service: number, at: number) {
  const l = railPoint(service, at - 8),
    r = railPoint(service, at + 8)
  return { ...railPoint(service, at), yaw: Math.atan2(r.x - l.x, l.z - r.z), pitch: Math.atan2(r.y - l.y, 16) }
}
export function carFrame(service: number, at: number, side: number, center: number) {
  const f = railFrame(service, at - center)
  const p = streetPoint(f, 6.57 * side, 0)
  return { ...f, ...p }
}
