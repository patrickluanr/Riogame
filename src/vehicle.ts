import { fleetIndex } from './collision'
import { fleet } from './fleet'
import { meshes, finishes } from './fleetMeshes'
import { indexInstances } from './instances'
import * as T from 'three'
import { Batch } from './mesh'

// The loft duplicates vertices for each panel. Blend across matching
// seams, preserving the hard edges at trim, panel folds and wheel arches.
// Mirrored halves have opposite winding, so align each contribution first.
function lacquerNormals(g: T.BufferGeometry) {
  g.computeVertexNormals()
  const xyz = g.getAttribute('position'), fx = g.getAttribute('fx')
  const normals = g.getAttribute('normal')
  const seams = new Map<number, number[]>()
  for (let i = 0; i < xyz.count; i++) {
    const k = fx.getX(i)
    if (k !== 1 && k !== 2) continue
    // Exact millimetre key, including the paint/glazing boundary.
    const key = ((k * 4096 + Math.round(xyz.getX(i) * 1000)) * 4096 +
      Math.round(xyz.getY(i) * 1000)) * 8192 + Math.round(xyz.getZ(i) * 1000)
    const indices = seams.get(key)
    if (indices) indices.push(i)
    else seams.set(key, [i])
  }
  const sample = new T.Vector3(), sum = new T.Vector3(), reference = new T.Vector3()
  const original = normals.clone()
  for (const indices of seams.values()) {
    if (indices.length < 2) continue
    for (const i of indices) {
      reference.fromBufferAttribute(original, i)
      sum.copy(reference)
      for (const j of indices) {
        if (j === i) continue
        sample.fromBufferAttribute(original, j)
        const alignment = sample.dot(reference)
        if (Math.abs(alignment) > .86) sum.addScaledVector(sample, alignment > 0 ? 1 : -1)
      }
      sum.normalize()
      normals.setXYZ(i, sum.x, sum.y, sum.z)
    }
  }
}


// Blender uses Z up. Rotate into game coordinates with the nose facing -Z.
// A face has four uint16 vertex indices plus one material byte. Expand UV
// seams here so glass, plates and paint keep the existing shader contract.
function decode(encoded: string, paint: number, player: boolean) {
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  const batch = new Batch()
  for (let i = 2 + 6 * view.getUint16(0, true); i < bytes.length; i += 9) {
    const [, color, kind] = finishes[bytes[i + 8]]
    const base = batch.p.length / 3
    for (let j = 0; j < 4; j++) {
      const start = 2 + view.getUint16(i + j * 2, true) * 6
      batch.point(view.getInt16(start, true) / 1000, view.getInt16(start + 4, true) / 1000,
        view.getInt16(start + 2, true) / 1000, kind === 1 ? paint : color,
        kind === 27 && !player ? 4 : kind, j === 1 || j === 2 ? 1 : 0, j >= 2 ? 1 : 0)
    }
    batch.ix.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  return batch.geo()
}

export function coupe(body: number, material: T.Material, hero = false, variant = 0) {
  const group = new T.Group()
  const car = fleet[variant]
  group.name = car.name
  const [shell, wheel] = meshes[variant]
  const panels = decode(shell, body, hero)
  let finish = material
  if (hero && material instanceof T.ShaderMaterial) {
    lacquerNormals(panels)
    indexFleet(panels)
    finish = new T.ShaderMaterial({
      defines: { ...material.defines, COUPE: 1 },
      vertexShader: material.vertexShader, fragmentShader: material.fragmentShader,
      uniforms: material.uniforms, side: material.side,
    })
  }
  group.add(new T.Mesh(panels, finish))
  const wheels: T.Mesh[] = []
  const alloy = decode(wheel, body, hero)
  for (const z of [car.front, car.rear])
    for (const side of [-1, 1]) {
      const rim = new T.Mesh(alloy, material)
      rim.position.set((car.width / 2 - .105) * side, car.radius, z)
      rim.scale.x = side
      wheels.push(rim)
      group.add(rim)
    }
  return { group, wheels }
}
// The Blender import expands every quad for paint smoothing and UV seams.
// Re-index after normals are final. The fleet shader reads UVs only on
// plates and interpolated normals only on glass and paint. Keep the original
// triangle order and every attribute that contributes to each finish.
function indexFleet(g: T.BufferGeometry) {
  const { position, tint, fx, normal, uv } = g.attributes
  const size = position.count
  const table = new Int32Array(1 << Math.ceil(Math.log2(size * 2)))
  const mask = table.length - 1
  const remap = new Uint32Array(size)
  const records = Object.values(g.attributes)
  const same = (a: T.BufferAttribute | T.InterleavedBufferAttribute, i: number, j: number) =>
    a.getX(i) === a.getX(j) && a.getY(i) === a.getY(j) && a.getZ(i) === a.getZ(j)
  let n = 0
  for (let i = 0; i < size; i++) {
    const k = fx.getX(i)
    let hash = (Math.imul(Math.round(position.getX(i) * 1000), 73856093) ^
      Math.imul(Math.round(position.getY(i) * 1000), 19349663) ^
      Math.imul(Math.round(position.getZ(i) * 1000), 83492791)) & mask
    while (table[hash]) {
      const j = table[hash] - 1
      if (fx.getX(j) === k && same(position, i, j) && same(tint, i, j) &&
        (k !== 1 && k !== 2 || same(normal, i, j)) &&
        (k !== 85 || (uv.getX(i) === uv.getX(j) && uv.getY(i) === uv.getY(j)))) break
      hash = (hash + 1) & mask
    }
    if (!table[hash]) {
      if (n !== i) for (const a of records) a.array.copyWithin(n * a.itemSize, i * a.itemSize, (i + 1) * a.itemSize)
      table[hash] = ++n
    }
    remap[i] = table[hash] - 1
  }
  for (const [name, a] of Object.entries(g.attributes))
    g.setAttribute(name, new T.BufferAttribute(a.array.slice(0, n * a.itemSize), a.itemSize, a.normalized))
  const indices = g.index!.array
  for (let i = 0; i < indices.length; i++) indices[i] = remap[indices[i]]
}

// Static traffic shares one GPU geometry per silhouette and per-instance paint.
export class Parking {
  templates: T.BufferGeometry[] = []
  parked: { matrix: T.Matrix4; tint: T.Color }[][] = []
  material: T.Material
  constructor(material: T.Material) {
    this.material = material instanceof T.ShaderMaterial ? new T.ShaderMaterial({
      defines: { ...material.defines, FLEET: 1 },
      uniforms: material.uniforms, side: T.DoubleSide,
      vertexShader: material.vertexShader, fragmentShader: material.fragmentShader,
    }) : material
    for (let i = 0; i < fleet.length; i++) {
      const parts = coupe(0xffffff, material, false, i).group
      parts.updateMatrixWorld()
      const b = new Batch()
      for (const mesh of parts.children as T.Mesh[]) {
        const g = mesh.geometry,
          idx = g.index!,
          p = g.getAttribute('position'),
          rgb = g.getAttribute('tint'),
          fx = g.getAttribute('fx'),
          uv = g.getAttribute('uv')
        const v = new T.Vector3()
        const base = b.p.length / 3
        for (let j = 0; j < p.count; j++) {
          v.fromBufferAttribute(p, j).applyMatrix4(mesh.matrixWorld)
          const color =
            (Math.round(rgb.getX(j) * 255) << 16) +
            (Math.round(rgb.getY(j) * 255) << 8) +
            Math.round(rgb.getZ(j) * 255)
          b.point(v.x, v.y, v.z, color, fx.getX(j), uv.getX(j), uv.getY(j))
        }
        for (let j = 0; j < idx.count; j++) b.ix.push(base + idx.getX(j))
      }
      for (const g of new Set((parts.children as T.Mesh[]).map(m => m.geometry))) g.dispose()
      const template = b.geo()
      lacquerNormals(template)
      indexFleet(template)
      this.templates.push(template)
      this.parked.push([])
    }
  }
  add(x: number, y: number, z: number, yaw: number, pitch: number, seed: number) {
    const type = fleetIndex(seed)
    const paint = [
      0xcbc7bf, 0x972a21, 0x15212f, 0xdadddf, 0xc4ccca, 0x215077, 0x454349, 0xf2eee5, 0x32473c, 0xf6f2eb,
      0x73797c, 0x25374b, 0xbd673a, 0xe6ad17, 0x822121, 0xebedeb,
    ]
    const color = paint[Math.floor(seed / 13) % paint.length]
    const tint = new T.Color().setHex(color, T.LinearSRGBColorSpace)
    const matrix = new T.Matrix4().compose(
      new T.Vector3(x, y, z),
      new T.Quaternion().setFromEuler(new T.Euler(pitch, -yaw, 0, 'YXZ')),
      new T.Vector3(1, 1, 1),
    )
    this.parked[type].push({ matrix, tint })
  }
  emit(root: T.Group) {
    this.parked.forEach((cars, i) => {
      if (!cars.length) return
      const m = new T.InstancedMesh(this.templates[i], this.material, cars.length)
      cars.forEach((v, j) => {
        m.setMatrixAt(j, v.matrix)
        m.setColorAt(j, v.tint)
      })
      indexInstances(m)
      root.add(m)
      cars.length = 0
    })
  }
}
