// Subtract the oriented stair wells from indexed triangles, before GPU upload.
// Each new edge vertex inherits the interpolated attributes of its source edge.
import { portals, cuttings, rails, plans, streetPoint, type Frame } from './metroPlan'
type ArrayData = Float32Array | Uint8Array | Int16Array
type MeshData = {
  p: Float32Array
  ix: Uint32Array | Uint16Array
  normal?: Float32Array
  rgb?: Uint8Array
  fx?: Float32Array
  uv?: Float32Array
  stops?: Int16Array
}
const shafts = portals.filter((g) => g.station < 25)
type Aperture = Frame & { length?: number; half?: number }
const terrainOpenings: Aperture[] = [...shafts, ...cuttings]

// Terrain tiles have 70 m stitching skirts. Keep those short along a
// subterranean right of way, so a tile seam cannot wall off a corridor.
const seams = new Map<number, [number, number][]>()
function seam(x: number, z: number) {
  for (const i of [-1, 1])
    for (const j of [-1, 1]) {
      const col = Math.floor((x + i * 20) / 2000),
        row = Math.floor((z + j * 20) / 2000)
      const left = col * 2000,
        top = row * 2000
      if (
        Math.min(Math.abs(x - left), Math.abs(z - top), Math.abs(x - left - 2000), Math.abs(z - top - 2000)) > 20
      )
        continue
      const key = col + row * 100
      if (!seams.has(key)) seams.set(key, [])
      seams.get(key)!.push([x - left, z - top])
    }
}
for (const line of rails) for (const leg of line) for (const [x, , z, kind] of leg) if (!kind) seam(x, z)
for (const p of plans.slice(0, 25))
  for (const g of p.gates) {
    const chain = [[g.x, g.z], ...g.path]
    for (let i = 1; i < chain.length; i++) {
      const [x, z] = chain[i - 1],
        [u, v] = chain[i]
      const n = Math.ceil(Math.hypot(x - u, z - v) / 8)
      for (let k = 0; k < n; k++) {
        const q = streetPoint(p, x + ((u - x) * k) / n, z + ((v - z) * k) / n)
        seam(q.x, q.z)
      }
    }
  }
function skirtClearance(mesh: MeshData, x: number, z: number, size: number) {
  const cuts = seams.get((x + z * 100) / 2000)
  if (size !== 2000 || !cuts) return
  const p = mesh.p
  // grid() appends one duplicate below each boundary vertex, after
  // triangulation. Locate the matching top by its exact planar coordinate.
  const rim = new Map<number, number>()
  for (let i = 0; i < p.length; i += 3) {
    const u = p[i],
      v = p[i + 2]
    if (u !== 0 && v !== 0 && u !== size && v !== size) continue
    const key = u * (size + 1) + v,
      top = rim.get(key)
    if (top === undefined) rim.set(key, p[i + 1])
    else if (p[i + 1] < top - 65 && cuts.some(([a, b]) => (u - a) ** 2 + (v - b) ** 2 < 22 ** 2))
      p[i + 1] = top - 1.5
  }
}
export function cutWells<T extends MeshData>(
  mesh: T,
  x: number,
  z: number,
  size: number,
  wells: Aperture[] = mesh.normal ? terrainOpenings : shafts,
): T {
  if (mesh.normal) skirtClearance(mesh, x, z, size)
  const selected = wells.filter((g) => g.x > x - 48 && g.z > z - 48 && g.x < x + size + 48 && g.z < z + size + 48)
  if (!selected.length) return mesh
  const offsetX = mesh.normal ? x : 0,
    offsetZ = mesh.normal ? z : 0
  const channels: { key: string; data: ArrayData; width: number; tail: number[] }[] = []
  for (const key of ['p', 'normal', 'rgb', 'fx', 'uv', 'stops'] as const) {
    const data = mesh[key]
    if (data) channels.push({ key, data, width: (data.length * 3) / mesh.p.length, tail: [] as number[] })
  }
  const positions = channels[0]
  function get(arr: typeof positions, k: number) {
    return k < arr.data.length ? arr.data[k] : arr.tail[k - arr.data.length]
  }
  function split(a: number, b: number, t: number) {
    const index = (positions.data.length + positions.tail.length) / 3
    for (const arr of channels)
      for (let j = 0; j < arr.width; j++) {
        const l = get(arr, a * arr.width + j),
          r = get(arr, b * arr.width + j)
        arr.tail.push(l + (r - l) * t)
      }
    return index
  }
  let indices: ArrayLike<number> = mesh.ix
  for (const gate of selected) {
    const out: number[] = []
    const len = gate.length ?? 7.36,
      half = gate.half ?? 1.13,
      r = Math.hypot(len, half)
    const c = Math.cos(gate.yaw),
      s = Math.sin(gate.yaw),
      ox = gate.x - offsetX,
      oz = gate.z - offsetZ
    function distance(i: number, plane: number) {
      const u = get(positions, i * 3) - ox,
        v = get(positions, i * 3 + 2) - oz
      const along = u * s - v * c
      return plane === 0 ? along : plane === 1 ? len - along : half + (plane === 2 ? 1 : -1) * (u * c + v * s)
    }
    for (let j = 0; j < indices.length; j += 3) {
      const a = indices[j],
        b = indices[j + 1],
        d = indices[j + 2]
      const ax = get(positions, a * 3),
        bx = get(positions, b * 3),
        cx = get(positions, d * 3)
      if (Math.max(ax, bx, cx) < ox - r || Math.min(ax, bx, cx) > ox + r) {
        out.push(a, b, d)
        continue
      }
      const az = get(positions, a * 3 + 2),
        bz = get(positions, b * 3 + 2),
        cz = get(positions, d * 3 + 2)
      if (Math.max(az, bz, cz) < oz - r || Math.min(az, bz, cz) > oz + r) {
        out.push(a, b, d)
        continue
      }
      let poly = [a, b, d]
      for (let k = 0; k < 4 && poly.length; k++) {
        const inside: number[] = [],
          outside: number[] = []
        let prev = poly[poly.length - 1],
          p = distance(prev, k)
        for (const cur of poly) {
          const q = distance(cur, k)
          if (p >= 0 !== q >= 0) {
            const u = split(prev, cur, p / (p - q))
            inside.push(u)
            outside.push(u)
          }
          ;(q >= 0 ? inside : outside).push(cur)
          prev = cur
          p = q
        }
        for (let i = 2; i < outside.length; i++) out.push(outside[0], outside[i - 1], outside[i])
        poly = inside
      }
    }
    indices = out
  }
  const result: MeshData = { ...mesh, ix: new Uint32Array(indices) }
  for (const { key, data, tail } of channels) {
    const ctor = data.constructor as new (n: number) => ArrayData
    const combined = new ctor(data.length + tail.length)
    combined.set(data)
    combined.set(tail, data.length)
    Object.assign(result, { [key]: combined })
  }
  return result as T
}
