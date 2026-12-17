import * as T from 'three'
import type { Visibility } from './visibility'

// Whole stands of vegetation and rows of parked cars can straddle the
// camera. Pack only the visible subset, leaving meshes and LODs untouched.
// The sun and mirror passes can still see the original set of instances.
type StaticBatch = {
  bounds: T.Box3[]
  transforms: Float32Array
  colors?: Float32Array
  size: number
  first: number
}
const sources = new WeakMap<T.InstancedMesh, StaticBatch>()
export function indexInstances(m: T.InstancedMesh, sway = 0) {
  const bounds: T.Box3[] = []
  if (!m.geometry.boundingBox) m.geometry.computeBoundingBox()
  const box = new T.Box3(),
    matrix = new T.Matrix4()
  for (let i = 0; i < m.count; i++) {
    m.getMatrixAt(i, matrix)
    const b = m.geometry.boundingBox!.clone().applyMatrix4(matrix).expandByScalar(sway)
    bounds.push(b)
    box.union(b)
  }
  m.boundingBox = box
  m.boundingSphere = box.getBoundingSphere(new T.Sphere())
  m.userData.bounds = box
  m.instanceMatrix.setUsage(T.DynamicDrawUsage)
  m.instanceColor?.setUsage(T.DynamicDrawUsage)
  sources.set(m, {
    bounds,
    transforms: new Float32Array(m.instanceMatrix.array),
    colors: m.instanceColor ? new Float32Array(m.instanceColor.array) : undefined,
    size: m.count,
    first: m.count,
  })
}
// Accumulate the union if a shadow pass was skipped. Only one pending
// range per attribute, even if the mesh is culled again before its upload.
function invalidate(attr: T.InstancedBufferAttribute, first: number, n: number) {
  const prev = attr.updateRanges[0]
  let a = first * attr.itemSize,
    b = n * attr.itemSize
  if (prev) {
    a = Math.min(a, prev.start)
    b = Math.max(b, prev.start + prev.count)
    attr.clearUpdateRanges()
  }
  attr.addUpdateRange(a, b - a)
  attr.needsUpdate = true
}
export class InstanceVisibility {
  private modified: T.InstancedMesh[] = []
  prepare(groups: T.Group[], frustum: T.Frustum, occlusion: Visibility) {
    for (const group of groups) {
      if (!group.visible) continue
      for (const m of group.children) {
        if (!m.visible || !(m instanceof T.InstancedMesh)) continue
        const src = sources.get(m)
        if (!src) continue
        const matrices = m.instanceMatrix.array,
          colors = m.instanceColor?.array
        let n = 0
        src.first = src.size
        for (let i = 0; i < src.size; i++) {
          const b = src.bounds[i]
          if (!frustum.intersectsBox(b) || occlusion.hides(b)) continue
          if (n !== i) {
            if (src.first === src.size) src.first = n
            for (let k = 0; k < 16; k++) matrices[n * 16 + k] = src.transforms[i * 16 + k]
            if (colors && src.colors) for (let k = 0; k < 3; k++) colors[n * 3 + k] = src.colors[i * 3 + k]
          }
          n++
        }
        if (n === src.size) continue
        this.modified.push(m)
        m.count = n
        if (src.first < n) {
          invalidate(m.instanceMatrix, src.first, n)
          if (m.instanceColor) invalidate(m.instanceColor, src.first, n)
        }
      }
    }
  }
  restore() {
    for (const m of this.modified) {
      const src = sources.get(m)!
      const n = m.count,
        first = src.first
      m.count = src.size
      // A visible prefix and complete culls require a count change only.
      if (first >= n) continue
      m.instanceMatrix.array.set(src.transforms.subarray(first * 16, n * 16), first * 16)
      invalidate(m.instanceMatrix, first, n)
      if (src.colors && m.instanceColor) {
        m.instanceColor.array.set(src.colors.subarray(first * 3, n * 3), first * 3)
        invalidate(m.instanceColor, first, n)
      }
    }
    this.modified.length = 0
  }
}
