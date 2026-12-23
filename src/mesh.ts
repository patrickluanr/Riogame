// CPU geometry builder shared by the main thread and workers; attach()
// turns worker Packets into meshes. Per-vertex contract consumed by the
// physical shader: position (vec3), tint (normalized uint8 rgb), uv
// (vec2), fx (vec2: kind, tag). kind selects the shader material branch;
// tag is kind-specific data (atlas index, signed width, ...), not an id.
import * as T from 'three'
export type XYZ = [number, number, number]
type Color = number
const cube = new T.BoxGeometry()
// For materials with world-space shading all faces share eight positions.
// Preserve Three's winding. UV-dependent boxes still use the split cube.
const solid = new T.BufferGeometry()
const xyz: number[] = [],
  indices: number[] = []
for (let i = 0; i < 8; i++) xyz.push((i & 1) - 0.5, ((i >> 1) & 1) - 0.5, ((i >> 2) & 1) - 0.5)
for (const j of cube.index!.array) {
  const v = cube.attributes.position
  indices.push(Number(v.getX(j) > 0) + 2 * Number(v.getY(j) > 0) + 4 * Number(v.getZ(j) > 0))
}
solid.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
solid.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(16), 2))
solid.setIndex(indices)
const wheel = new T.CylinderGeometry(1, 1, 1, 12)
const cap = new T.SphereGeometry(1, 12, 8)
const up = new T.Vector3(0, 1, 0)
const q = new T.Quaternion()
const mtx = new T.Matrix4()
const euler = new T.Euler()
const a = new T.Vector3(),
  b = new T.Vector3()
export class Batch {
  p: number[] = []
  rgb: number[] = []
  uv: number[] = []
  fx: number[] = []
  ix: number[] = []
  point(x: number, y: number, z: number, c: Color, kind = 0, u = 0, v = 0, tag = 0) {
    this.p.push(x, y, z)
    this.rgb.push((c >> 16) & 255, (c >> 8) & 255, c & 255)
    this.uv.push(u, v)
    this.fx.push(kind, tag)
  }
  quad(p0: XYZ, p1: XYZ, p2: XYZ, p3: XYZ, color: Color, kind = 0, u = 1, v = 1, tag = 0) {
    const i = this.p.length / 3
    this.point(...p0, color, kind, 0, 0, tag)
    this.point(...p1, color, kind, u, 0, tag)
    this.point(...p2, color, kind, u, v, tag)
    this.point(...p3, color, kind, 0, v, tag)
    this.ix.push(i, i + 1, i + 2, i, i + 2, i + 3)
  }
  // Applies the shared scratch matrix mtx, set by box/bar/sphere (or the
  // caller) immediately before; building is not reentrant. Tag is always
  // 0 here; only point/quad can set one.
  add(g: T.BufferGeometry, c: Color, kind: number) {
    if (g === cube && (kind <= 5 || kind === 23 || kind === 24 || kind === 27 || kind === 29 || kind === 38))
      g = solid
    const pos = g.getAttribute('position'),
      idx = g.getIndex(),
      base = this.p.length / 3,
      tex = g.getAttribute('uv')
    const r = (c >> 16) & 255,
      g8 = (c >> 8) & 255,
      b8 = c & 255
    for (let i = 0; i < pos.count; i++) {
      a.fromBufferAttribute(pos, i).applyMatrix4(mtx)
      // Inlined point(): same arrays/order, no per-vertex call or re-split.
      this.p.push(a.x, a.y, a.z)
      this.rgb.push(r, g8, b8)
      this.uv.push(tex.getX(i), tex.getY(i))
      this.fx.push(kind, 0)
    }
    for (let i = 0; i < (idx?.count ?? pos.count); i++) this.ix.push(base + (idx?.getX(i) ?? i))
  }
  box(
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    c: Color,
    angle = 0,
    kind = 0,
    rx = 0,
    rz = 0,
  ) {
    mtx.compose(a.set(x, y, z), q.setFromEuler(euler.set(rx, angle, rz, 'YXZ')), b.set(sx, sy, sz))
    this.add(cube, c, kind)
  }
  bar(start: XYZ, end: XYZ, size: number, c: Color, kind = 0, round = true) {
    const d = b.set(...end).sub(a.set(...start)),
      len = d.length()
    q.setFromUnitVectors(up, d.normalize())
    mtx.compose(
      a.set((start[0] + end[0]) * 0.5, (start[1] + end[1]) * 0.5, (start[2] + end[2]) * 0.5),
      q,
      b.set(size, len, size),
    )
    this.add(round ? wheel : cube, c, kind)
  }
  sphere(x: number, y: number, z: number, sx: number, sy: number, sz: number, c: Color, kind = 0) {
    mtx.makeScale(sx, sy, sz).setPosition(x, y, z)
    this.add(cap, c, kind)
  }
  geo() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.p, 3))
    g.setAttribute('tint', new T.Uint8BufferAttribute(this.rgb, 3, true))
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('fx', new T.Float32BufferAttribute(this.fx, 2))
    g.setIndex(this.ix)
    return g
  }
}

// Ranges share GPU buffers. Only their draw ranges and culling bounds differ.
export function attach(data: import('./packets').Packets, mat: T.Material, root: T.Group, road = false) {
  if (!data.ix.length) return
  const p = new T.BufferAttribute(data.p, 3),
    rgb = new T.BufferAttribute(data.rgb, 3, true),
    uv = new T.BufferAttribute(data.uv, 2),
    fx = new T.BufferAttribute(data.fx, 2),
    ix = new T.BufferAttribute(data.ix, 1)
  const stops = data.stops && new T.BufferAttribute(data.stops, 2)
  for (const { box, first, count } of data.ranges) {
    const g = new T.BufferGeometry()
    g.setAttribute('position', p)
    g.setAttribute('tint', rgb)
    g.setAttribute('fx', fx)
    if (stops) g.setAttribute('stopDistances', stops)
    g.setAttribute('uv', uv)
    g.setIndex(ix)
    g.setDrawRange(first, count)
    g.boundingBox = new T.Box3(new T.Vector3().fromArray(box), new T.Vector3().fromArray(box, 3))
    g.boundingSphere = g.boundingBox.getBoundingSphere(new T.Sphere())
    const mesh = new T.Mesh(g, mat)
    // Packet geometry is baked in world space and never moves: skip the
    // per-frame matrix compose/inverse Three would otherwise do per draw.
    mesh.matrixAutoUpdate = false
    mesh.updateMatrix()
    mesh.userData.bounds = g.boundingBox
    if (road) mesh.userData.pavement = true
    root.add(mesh)
  }
  return ix
}
