import * as T from 'three'
import earcut from 'earcut'
import type { City } from './city'
import { swellGLSL } from './swell'
import { physical } from './physical'
import { Batch, type XYZ } from './mesh'
import { fetchJson } from './data'

type Deck = [rock: number, rings: number[][]]
type Vessel = [x: number, z: number, kind: number, length: number, bearing: number]
export type Marine = { piers: Deck[]; boats: Vessel[]; buoys: [number, number][] }
const white = 0xefece1,
  rubber = 0x20232b,
  navy = 0x12283d,
  teak = 0xb18c63,
  steel = 0xb3bec4
const fleet = [0x172f58, 0x25596a, 0xa24538, 0x4b6e96, 0xe3e2dd, 0xd9e2de, 0xeceae1, 0x226985, 0x167d70]
const containers = [0x477783, 0xb54837, 0x4d617e, 0xa76a42, 0x33726e, 0x9ca8a7]

// Compartments are built along hull stations. The first station is the bow.
// Water is at Y = 0. The keel extends below it to meet the surface at any angle.
function hull(b: Batch, sections: number[][], base: number, paint: number) {
  for (let j = 1; j < sections.length; j++) {
    const [a, w, r] = sections[j - 1],
      [d, u, h] = sections[j]
    for (const s of [-1, 1]) {
      b.quad(
        [s * w * 0.56, base, a],
        [s * u * 0.56, base, d],
        [s * u * 0.91, 0.085, d],
        [s * w * 0.91, 0.085, a],
        paint,
      )
      b.quad([s * w * 0.91, 0.085, a], [s * u * 0.91, 0.085, d], [s * u, h, d], [s * w, r, a], 0xffffff, 1)
      b.quad([s * w, r, a], [s * u, h, d], [s * u, h + 0.066, d], [s * w, r + 0.066, a], rubber)
    }
    b.quad([-w, r + 0.066, a], [w, r + 0.066, a], [u, h + 0.066, d], [-u, h + 0.066, d], white)
  }
  for (const [d, w, h] of [sections[0], sections[sections.length - 1]]) {
    b.quad([-w * 0.56, base, d], [w * 0.56, base, d], [w * 0.91, 0.085, d], [-w * 0.91, 0.085, d], paint)
    b.quad([-w * 0.91, 0.085, d], [w * 0.91, 0.085, d], [w, h, d], [-w, h, d], 0xffffff, 1)
  }
}
function cruiser(kind: number, fine: boolean) {
  const b = new Batch(),
    sail = kind === 0,
    sport = kind === 1
  const beam = sail ? 1.48 : sport ? 1.61 : 1.28
  const deck = sail ? 0.78 : sport ? 0.96 : 0.58
  if (!fine) {
    // Preserve hull, cabin, mast and deck silhouettes in 26–30 triangles
    // where the entire 10 m boat projects to a few screen pixels.
    const h = deck + 0.09
    for (const side of [-1, 1]) {
      const bow: XYZ = [0, h + 0.22, -5],
        mid: XYZ = [side * beam, h, -1],
        end: XYZ = [side * beam * 0.87, h, 4.74]
      b.quad(bow, mid, end, [0, h, 4.74], white)
      b.quad(bow, [0, 0, -5], [side * beam, 0, -1], mid, 0xffffff, 1)
      b.quad(mid, [side * beam, 0, -1], [side * beam * 0.87, 0, 4.74], end, 0xffffff, 1)
    }
    b.quad(
      [-beam * 0.87, h, 4.74],
      [-beam * 0.87, 0, 4.74],
      [beam * 0.87, 0, 4.74],
      [beam * 0.87, h, 4.74],
      0xffffff,
      1,
    )
    b.box(
      0,
      h + (sport ? 0.84 : 0.51),
      0,
      beam * 1.26,
      sport ? 1.71 : 1.06,
      sport ? 4.51 : 3.35,
      sport ? white : navy,
    )
    if (sail) {
      b.quad([-0.077, h, -0.67], [0.077, h, -0.67], [0.06, h + 13, -0.67], [-0.06, h + 13, -0.67], steel)
      b.quad([0, h, -0.73], [0, h, -0.61], [0, h + 13, -0.61], [0, h + 13, -0.73], steel)
    }
    return b.geo()
  }
  hull(
    b,
    [
      [-5, 0.045, deck + 0.42],
      [-3.96, 0.7, deck + 0.24],
      [-2.18, beam * 0.846, deck + 0.092],
      [0, beam, deck],
      [2.06, beam * 0.978, deck],
      [4.35, beam * (sail ? 0.75 : 0.91), deck + 0.055],
      [4.84, beam * (sail ? 0.67 : 0.86), deck + 0.07],
    ],
    -0.72,
    sail ? 0xa94438 : navy,
  )

  const strut = (p: XYZ, q: XYZ, w: number, c: number) => b.bar(p, q, w, c, 0, false)
  const z = sail ? -0.315 : sport ? 0 : -1.4,
    width = sail ? 1.92 : sport ? 2.53 : 1.69
  const base = sail ? 0.41 : sport ? 0.86 : 0.64,
    glass = sail ? 0.27 : sport ? 0.59 : 0.69
  const extent = sail ? 4.1 : sport ? 4.9 : 2.55
  b.box(0, deck + base * 0.5, z, width, base, extent, white)
  b.box(0, deck + base + glass * 0.5, z, width * 0.945, glass, extent * 0.863, navy, 0, 2)
  b.box(
    0,
    deck + base + glass + 0.045,
    z,
    width * 0.98,
    0.111,
    extent * 0.925,
    sport ? white : sail ? 0xe6ede9 : 0x486e8a,
  )
  if (sail) {
    b.box(0, deck + 6.65, -0.69, 0.102, 13.3, 0.102, steel)
    b.box(0, deck + 2.28, 1.22, 0.155, 0.202, 3.96, navy)
    for (const y of [deck + 6.04, deck + 9.12]) b.box(0, y, -0.69, 1.88, 0.069, 0.081, steel)
    b.box(0, deck + 2.08, 2.69, 2.04, 0.13, 1.59, navy)
    if (fine) {
      strut([0, deck + 0.43, -4.9], [0, deck + 13.24, -0.69], 0.026, steel)
      strut([0, deck + 0.22, 4.77], [0, deck + 13.24, -0.69], 0.024, steel)
      // Sails are stowed at a mooring.
      strut([0, deck + 0.43, -4.92], [0, deck + 11.84, -1.08], 0.095, 0xe8e6d9)
      for (const side of [-1, 1]) {
        strut([side * 1.35, deck + 0.12, 0], [side * 0.91, deck + 6, -0.69], 0.023, steel)
        strut([side * 0.91, deck + 6, -0.69], [0, deck + 12.7, -0.69], 0.024, steel)
        for (const v of [1.95, 3.36])
          strut([side * 0.954, deck + 0.1, v], [side * 0.954, deck + 2.01, v], 0.05, steel)
      }
      b.quad(
        [0, deck + 13.28, -0.69],
        [0.87, deck + 13.18, -0.69],
        [0.78, deck + 12.91, -0.69],
        [0, deck + 12.89, -0.69],
        0xce3b26,
      )
    }
  } else if (sport) {
    b.box(0, deck + 1.85, 0.18, 1.86, 0.71, 2.8, white)
    b.box(0, deck + 2.25, -0.72, 1.77, 0.41, 0.075, navy, 0, 2, 0.33)
    b.box(0, deck + 2.961, 0.52, 2.21, 0.147, 2.83, white)
    b.box(0, deck + 3.19, 0.695, 0.72, 0.322, 0.362, 0xe3e1d8)
    for (const s of [-1, 1]) strut([s * 0.91, deck + 1.61, 0.98], [s * 0.91, deck + 2.92, 1.75], 0.16, white)
    if (fine) {
      b.box(0, deck + 3.54, 0.69, 0.038, 0.84, 0.038, steel)
      for (let j = 0; j < 3; j++)
        b.box(0, deck + 0.82 + j * 0.21, -2.4 + 0.12 * j, 2.07, 0.23, 0.1, navy, 0, 2, 0.54)
      for (const s of [-1, 1]) b.box(s * 0.83, deck + 0.267, -3.06, 0.55, 0.088, 0.91, 0xc4caca)
    }
  } else {
    b.box(0, deck + 0.36, 4.71, 0.731, 0.63, 0.881, rubber)
    for (const side of [-1, 1]) b.box(side * 0.82, deck + 0.26, 2.3, 0.48, 0.29, 2.81, teak)
    b.box(0, deck + 0.27, 1, 0.826, 0.435, 0.63, 0x4a88ae)
    if (fine) {
      b.box(0, deck + 1.93, -1.83, 0.07, 1.41, 0.076, steel)
      for (const side of [-1, 1])
        strut([side * 0.72, deck + 0.21, 3.56], [side * 1.1, deck + 2.74, 4.87], 0.053, rubber)
    }
  }
  if (fine) {
    b.box(0, deck + 0.161, 3.64, beam * 1.26, 0.061, 1.8, teak)
    for (const side of [-1, 1]) {
      for (const t of [-0.36, -0.124, 0.117, 0.36])
        b.box(side * width * 0.474, deck + base + glass * 0.5, z + t * extent, 0.04, glass, 0.054, white)
      b.box(
        side * width * 0.49,
        deck + base + glass,
        -0.88,
        0.098,
        0.108,
        0.23,
        side === 1 ? 0x45d597 : 0xd54830,
        0,
        4,
      )
      const rail: XYZ[] = [
        [side * 0.14, deck + 0.95, -4.81],
        [side * beam * 0.8, deck + 0.73, -2.15],
        [side * beam * 0.97, deck + 0.62, 0],
        [side * beam * 0.95, deck + 0.65, 2.0],
        [side * beam * (sail ? 0.7 : 0.86), deck + 0.66, 4.4],
      ]
      for (let j = 0; j < rail.length; j++) {
        const p = rail[j]
        if (j) strut(rail[j - 1], p, 0.037, steel)
        strut([p[0], p[1] - 0.589, p[2]], p, 0.036, steel)
      }
      for (const v of [-0.45, 1.81])
        b.box(side * (beam + 0.038), deck - 0.09, v, 0.166, 0.617, 0.196, white, 0, 0, 0.12)
    }
  }
  return b.geo()
}

// A neutral freighter silhouette for large elongated targets in mapped anchorages.
function freighter(fine: boolean) {
  const b = new Batch()
  hull(
    b,
    [
      [-50, 0.39, 8.22],
      [-44, 6.36, 7.63],
      [-34, 9.11, 6.73],
      [34, 9.23, 6.73],
      [46, 8.64, 6.78],
      [50, 6.66, 6.86],
    ],
    -3.25,
    0xb9482f,
  )
  b.box(0, 7, 1, 17.42, 0.68, 69, 0x756c60)
  b.box(0, 12.64, 34.8, 14.66, 11.81, 12.83, white)
  b.box(0, 19.61, 33, 18, 2.16, 8.1, navy, 0, 2)
  b.box(0, 20.91, 33, 18.52, 0.532, 8.49, white)
  b.box(0, 17.21, 42, 5.32, 6.33, 3.77, 0xba522b)
  b.box(0, 21.571, 42, 5.28, 2.42, 3.77, rubber)
  b.box(0, 23.11, 33, 0.48, 5.18, 0.48, white)
  b.box(0, 24.81, 33, 5.6, 0.29, 0.29, white)
  b.box(0, 10.48, -44, 0.34, 6.41, 0.34, white)
  for (let i = 0; i < 9; i++) {
    if (!fine) {
      b.box(0, 9.79, -30 + i * 6.28, 14.81, 5.03, 6.05, containers[i % containers.length])
      continue
    }
    for (let j = 0; j < 6; j++) {
      const count = (i * 3 + j * 7) % 6 === 0 ? 1 : 2
      for (let k = 0; k < count; k++)
        b.box(
          (j - 2.5) * 2.46,
          8.56 + k * 2.57,
          -30 + i * 6.28,
          2.4,
          2.51,
          6.07,
          containers[(i * 5 + j * 2 + k) % containers.length],
        )
    }
  }
  if (fine) {
    for (let i = 0; i < 4; i++) b.box(0, 10.6 + i * 2.35, 34.8, 14.98, 0.33, 13.23, white)
    for (const s of [-1, 1]) {
      for (let i = 0; i < 5; i++) b.box(s * 7.39, 16, 30.5 + i * 2.16, 0.15, 0.62, 0.97, navy)
      b.box(s * 7.29, 11.53, 38, 2.51, 1.7, 5.41, 0xce4f19)
    }
  }
  return b.geo()
}
// Deck fenders, posts and rubble have no UV seams. Reuse their eight
// corners instead of allocating a full 24-vertex box for every bollard.
const cubeSides = [0, 1, 3, 2, 4, 5, 7, 6, 0, 1, 5, 4, 2, 3, 7, 6, 0, 2, 6, 4, 1, 3, 7, 5]
class Trim extends Batch {
  private rot = new T.Quaternion()
  private euler = new T.Euler()
  private v = new T.Vector3()
  box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: number,
    angle = 0,
    kind = 0,
    rx = 0,
    rz = 0,
  ) {
    const o = this.p.length / 3
    const rot = this.rot.setFromEuler(this.euler.set(rx, angle, rz, 'YXZ'))
    for (let i = 0; i < 8; i++) {
      const a = this.v
        .set(i & 1 ? w * 0.5 : -w * 0.5, i & 2 ? h * 0.5 : -h * 0.5, i & 4 ? d * 0.5 : -d * 0.5)
        .applyQuaternion(rot)
      this.point(x + a.x, y + a.y, z + a.z, color, kind)
    }
    for (let j = 0; j < 24; j += 4) {
      const a = o + cubeSides[j],
        c = o + cubeSides[j + 2]
      this.ix.push(a, o + cubeSides[j + 1], c, a, c, o + cubeSides[j + 3])
    }
  }
}
function deck(b: Batch, [rock, rings]: Deck, x0: number, z0: number, details: Trim) {
  const coords: number[] = [],
    holes: number[] = []
  const top = rock ? 1.48 : 0.917
  const surface = rock ? 0x797b79 : 0xc8baa6
  const base = b.p.length / 3
  for (const v of rings) {
    if (coords.length) holes.push(coords.length / 2)
    for (let k = 0; k < v.length; k += 2) {
      const x = v[k] - x0,
        z = v[k + 1] - z0
      coords.push(x, z)
      b.point(x, top, z, surface, rock ? 5 : 24)
    }
  }
  for (const i of earcut(coords, holes, 2)) b.ix.push(base + i)
  for (const v of rings)
    for (let k = 0; k < v.length; k += 2) {
      const j = (k + 2) % v.length
      const x = v[k] - x0,
        z = v[k + 1] - z0,
        u = v[j] - x0,
        w = v[j + 1] - z0
      b.quad([x, 0.024, z], [u, 0.024, w], [u, top, w], [x, top, z], rock ? 0x494d50 : 0x655b50, 5)
      const length = Math.hypot(u - x, w - z)
      if (length < 1.3) continue
      const n = Math.floor(length / (rock ? 1.47 : 6.1))
      const yaw = -Math.atan2(w - z, u - x)
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n
        const a = x + (u - x) * t,
          c = z + (w - z) * t
        if (rock)
          details.box(
            a,
            0.8,
            c,
            1.5,
            0.96 + (i % 4) * 0.168,
            1.46,
            i % 2 ? 0x807e74 : 0x595851,
            yaw,
            5,
            0.19 + Math.sin(i),
            i * 0.538,
          )
        else {
          details.box(a, 0.651, c, 0.289, 1.38, 0.271, 0x403f3a, yaw)
          details.box(a, 1.277, c, 0.351, 0.141, 0.3, 0xdcdad5, yaw)
        }
      }
      if (!rock) details.box((x + u) * 0.5, top - 0.14, (z + w) * 0.5, length, 0.128, 0.128, rubber, yaw)
    }
}
type Sector = { x: number; z: number; piers: Deck[]; boats: Vessel[]; buoys: [number, number][] }

function level(root: T.Group, x: number, z: number, near: T.Group, far: T.Group, range: number) {
  if (!near.children.length && !far.children.length) return
  const lod = new T.LOD()
  lod.position.set(x, 0, z)
  lod.addLevel(near, 0)
  lod.addLevel(far, range, 0.065)
  lod.addLevel(new T.Group(), range + 8300, 0.035)
  root.add(lod)
}
export async function marinas(city: City, index?: (data: Marine) => void) {
  // fetchJson carries the shared timeout/retry; a raw fetch here could
  // hang forever on a stalled connection.
  const data = await fetchJson<Marine>('data/marina.json')
  index?.(data)
  const root = new T.Group()
  root.name = 'Marinas'
  const material = physical(city.shared)
  // Only near leisure vessels need wave motion. Keep decks, freighters
  // and far LOD batches on the cheaper static program.
  const afloat = physical(city.shared)
  afloat.defines.MOORED = 1
  afloat.vertexShader = swellGLSL + afloat.vertexShader
  const bins = new Map<string, Sector>()
  const bin = (x: number, z: number) => {
    x = Math.floor(x / 2400) * 2400 + 1200
    z = Math.floor(z / 2400) * 2400 + 1200
    const key = x + ' ' + z
    if (!bins.has(key)) bins.set(key, { x, z, piers: [], boats: [], buoys: [] })
    return bins.get(key)!
  }
  for (const d of data.piers) bin(d[1][0][0], d[1][0][1]).piers.push(d)
  for (const q of data.boats) bin(q[0], q[1]).boats.push(q)
  for (const q of data.buoys) bin(q[0], q[1]).buoys.push(q)
  const models = [true, false].map((fine) => [
    cruiser(0, fine),
    cruiser(1, fine),
    cruiser(2, fine),
    freighter(fine),
  ])
  const matrix = new T.Matrix4(),
    q = new T.Quaternion(),
    position = new T.Vector3(),
    scale = new T.Vector3()
  const up = new T.Vector3(0, 1, 0),
    color = new T.Color()
  let start = performance.now()
  for (const { x, z, piers, boats, buoys } of bins.values()) {
    // Let camera controls and the terrain pipeline run between larger batches.
    if (performance.now() - start > 5) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      start = performance.now()
    }
    const near = new T.Group(),
      far = new T.Group()
    if (piers.length || buoys.length) {
      const solid = new Batch(),
        trim = new Trim()
      for (const d of piers) deck(solid, d, x, z, trim)
      for (const [u, v] of buoys) {
        trim.box(u - x, 0.31, v - z, 1.14, 0.682, 1.16, 0xc59328)
        trim.box(u - x, 0.87, v - z, 0.209, 0.68, 0.21, steel)
        trim.box(u - x, 1.314, v - z, 0.27, 0.29, 0.27, 0xf7bc36, 0, 4)
      }
      if (solid.ix.length) {
        const m = new T.Mesh(solid.geo(), material)
        far.add(m)
        near.add(m.clone())
      }
      if (trim.ix.length) near.add(new T.Mesh(trim.geo(), material))
    }
    for (let kind = 0; kind < 4; kind++) {
      const items = boats.filter((a) => a[2] === kind)
      if (!items.length) continue
      const copies = models.map((variants) => new T.InstancedMesh(variants[kind], material, items.length))
      items.forEach(([u, v, _, length, yaw], i) => {
        matrix.compose(
          position.set(u - x, 0, v - z),
          q.setFromAxisAngle(up, -yaw),
          scale.setScalar(length / (kind === 3 ? 100 : 10)),
        )
        color.setHex(fleet[Math.round(Math.abs(17 * u + v)) % fleet.length], T.LinearSRGBColorSpace)
        for (const mesh of copies) {
          mesh.setMatrixAt(i, matrix)
          mesh.setColorAt(i, color)
        }
      })
      if (kind < 3) copies[0].material = afloat
      near.add(copies[0])
      far.add(copies[1])
    }
    level(root, x, z, near, far, 1698)
  }
  city.root.add(root)
  city.changed = true
}
