import { decks } from './decks'
import * as T from 'three'
import type { City } from './city'
type Vec = [number, number, number]
// Architectural details are illustrative. Locations and dimensions are in metres.
class Parts {
  vertices: number[] = []
  attrs: number[] = []
  indices: number[] = []
  triangle(a: number, b: number, c: number) {
    this.indices.push(a, b, c)
  }
  shape(g: T.BufferGeometry, at: Vec, kind = 6, yaw = 0, pitch = 0) {
    g.rotateX(pitch)
      .rotateY(yaw)
      .translate(...at)
    const pos = g.getAttribute('position'),
      idx = g.getIndex()
    const start = this.vertices.length / 3
    for (let i = 0; i < pos.count; i++) {
      this.vertices.push(pos.getX(i), pos.getY(i), pos.getZ(i))
      this.attrs.push(0, 0, kind)
    }
    for (let i = 0; i < (idx?.count ?? pos.count); i++) this.indices.push(start + (idx?.getX(i) ?? i))
    g.dispose()
  }
  box(dim: Vec, at: Vec, kind = 6, yaw = 0) {
    this.shape(new T.BoxGeometry(...dim), at, kind, yaw)
  }
  bar(a: Vec, b: Vec, r: number, kind = 6) {
    const v = new T.Vector3(...a),
      end = new T.Vector3(...b),
      axis = end.clone().sub(v)
    const g = new T.CylinderGeometry(r, r, axis.length(), 6)
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), axis.normalize()))
    this.shape(g, v.lerp(end, 0.5).toArray(), kind)
  }
  mesh(mat: T.Material) {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.vertices, 3))
    g.setAttribute('axis', new T.BufferAttribute(new Int16Array((this.vertices.length / 3) * 2), 2))
    g.setAttribute('metrics', new T.Float32BufferAttribute(this.attrs, 3))
    g.setIndex(this.indices)
    return new T.Mesh(g, mat)
  }
}
function corcovado(city: City) {
  // Cristo Redentor. 8 m pedestal, 30 m statue, 28 m arm span.
  const a = new Parts()
  a.box([10, 3, 9], [0, 1.5, 0], 5)
  a.shape(new T.CylinderGeometry(4.3, 5.65, 6, 8), [0, 5, 0], 5)
  a.box([7.3, 0.55, 6.8], [0, 8, 0])
  const rings = [
    [8, 3.7, 2.6],
    [10, 3.6, 2.7],
    [18, 2.9, 2.25],
    [23, 3.0, 1.98],
    [28, 3.5, 2.12],
    [31, 3.5, 1.98],
    [32.5, 1.75, 1.6],
  ]
  const n = 64
  for (let k = 0; k < rings.length; k++) {
    const [y, rx, rz] = rings[k]
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2,
        r = 1 + 0.047 * Math.sin(t * 14 + k * 0.18)
      a.vertices.push(Math.cos(t) * rx * r, y, Math.sin(t) * rz * r)
      a.attrs.push(0, 0, 6)
      const b = k * n + i,
        c = k * n + ((i + 1) % n)
      if (k) {
        a.triangle(b, c, b - n)
        a.triangle(b - n, c, c - n)
      }
    }
  }
  for (const sign of [-1, 1]) {
    const base = a.vertices.length / 3
    for (const [j, [x, hi, lo, d]] of [
      [1.6, 32.1, 24.4, 1.6],
      [4.4, 31.8, 26.7, 1.5],
      [8.3, 31.8, 29, 1.25],
      [11.8, 32, 29.2, 0.86],
      [12.05, 32, 30.9, 0.63],
      [13.8, 31.9, 31, 0.25],
    ].entries()) {
      for (let i = 0; i < 16; i++) {
        const t = (i / 8) * Math.PI
        a.vertices.push(sign * x, (hi + lo) / 2 + ((hi - lo) / 2) * Math.sin(t), d * Math.cos(t))
        a.attrs.push(0, 0, 6)
        const b = base + j * 16 + i,
          c = base + j * 16 + ((i + 1) % 16)
        if (j) {
          a.triangle(b, c, b - 16)
          a.triangle(b - 16, c, c - 16)
        }
      }
    }
    a.box([0.4, 3.1, 1], [1.27 * sign, 35, 0])
    a.bar([sign * 1.64, 31.7, 1.5], [sign * 0.68, 14, 2.45], 0.135)
    for (let i = 0; i < 4; i++)
      a.bar([13 * sign, 31.3 + 0.15 * i, 0.25], [(13.85 + 0.06 * i) * sign, 31.33 + 0.16 * i, 0.27], 0.082)
  }
  a.shape(new T.CylinderGeometry(1.1, 1.57, 2.6, 18), [0, 33, 0])
  a.shape(new T.SphereGeometry(1, 18, 16).scale(1.55, 2.13, 1.52), [0, 35.9, 0.17])
  a.shape(new T.ConeGeometry(0.32, 1.2, 6), [0, 35.95, 1.72])
  a.shape(new T.SphereGeometry(1, 12, 10).scale(0.85, 0.91, 0.85), [0, 34.62, 0.95])
  a.shape(new T.SphereGeometry(1, 16, 10).scale(2.56, 0.94, 1.8), [0, 32, 0])
  const model = a.mesh(city.buildingMat)
  model.position.set(23480.7, 700, 3314.7)
  model.rotation.y = 1.73
  city.blocks.add(model)
}
function tram(city: City) {
  // OSM cable way endpoints; station clearances and sag are visual estimates.
  const part = new Parts()
  const routes: [Vec, Vec][] = [
    [
      [27938.2, 20, 3788.5],
      [28140.2, 228, 3345.6],
    ],
    [
      [28289.6, 228, 3285.5],
      [29003.3, 395, 3119.4],
    ],
  ]
  for (const [a, b] of routes)
    for (const side of [-1, 1]) {
      function cable(t: number): Vec {
        return [
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t - 60 * t * (1 - t),
          a[2] + (b[2] - a[2]) * t + side * 4,
        ]
      }
      for (let i = 0; i < 20; i++) part.bar(cable(i / 20), cable((i + 1) / 20), 0.09, 7)
      const [x, y, z] = cable(side > 0 ? 0.34 : 0.66)
      part.box([0.3, 3, 0.3], [x, y - 1.5, z], 7)
      part.box([4, 2.8, 3.1], [x, y - 4, z], 8)
      part.box([4.3, 0.35, 3.3], [x, y - 2.74, z], 6)
      part.box([4.1, 0.65, 3.2], [x, y - 5.23, z], 6)
    }
  city.blocks.add(part.mesh(city.buildingMat))
}
export async function details(city: City) {
  corcovado(city)
  tram(city)
  const group = new T.Group()
  group.name = 'bridges'
  group.visible = city.roads
  city.root.add(group)
  // The distant mesh and local collision use identical elevation samples.
  // Keep the soffit and supports when the pavement replaces the top face.
  const sections = new Map<number, Parts>()
  for (const [width, , , , line] of Object.values(await decks())) {
    for (let i = 1; i < line.length; i++) {
      const [x, z, h, base] = line[i],
        [ax, az] = line[i - 1]
      const id = Math.floor(x / 650) + 200 * Math.floor(z / 650)
      if (!sections.has(id)) sections.set(id, new Parts())
      const part = sections.get(id)!
      const depth = width > 10 ? 1.35 : 0.72
      const start = part.vertices.length / 3
      for (const k of [i - 1, i]) {
        const [u, v, y] = line[k],
          prev = line[Math.max(0, k - 1)],
          next = line[Math.min(line.length - 1, k + 1)]
        const dx = next[0] - prev[0],
          dz = next[1] - prev[1],
          scale = (width * 0.5) / Math.max(0.001, Math.hypot(dx, dz))
        for (const sign of [-1, 1])
          for (const level of [0, -depth]) {
            part.vertices.push(u - dz * scale * sign, y + level - 0.06, v + dx * scale * sign)
            part.attrs.push(0, 0, 5.25)
          }
      }
      for (const j of [0, 2, 4, 2, 6, 4, 0, 4, 1, 1, 4, 5, 2, 3, 6, 3, 7, 6, 1, 5, 3, 3, 5, 7])
        part.indices.push(start + j)
      if (base !== null) {
        const s = Math.min(2.2, width * 0.28),
          top = h - depth - 0.35
        part.box([s, top - base, s], [x, (top + base) * 0.5, z], 5)
        part.box([width * 0.74, 0.68, s + 0.28], [x, top, z], 5, -Math.atan2(z - az, x - ax) - Math.PI * 0.5)
      }
    }
  }
  for (const batch of sections.values()) group.add(batch.mesh(city.buildingMat))
  city.changed = true
}
