import * as T from 'three'
import type { Visibility } from './visibility'

// Whole stands of vegetation and rows of parked cars can straddle the
// camera. Pack only the visible subset, leaving meshes and LODs untouched.
// The sun and mirror passes can still see the original set of instances:
// restore() puts it back, and World calls it before those passes rather
// than after every main pass, so a steady visible subset is packed and
// uploaded once instead of being unpacked/repacked/re-uploaded per frame.
type StaticBatch = {
  // Flat per-instance bounds: centre+extents for the frustum test and
  // min/max for occlusion, avoiding Box3 property loads in the hot loop.
  center: Float32Array
  extent: Float32Array
  min: Float32Array
  max: Float32Array
  transforms: Float32Array
  colors?: Float32Array
  size: number
  // Which source instance currently occupies each packed slot (-1 =
  // unknown). Lets prepare() copy only slots whose occupant changes,
  // whether the previous state was packed or restored.
  slots: Int32Array
  packedCount: number
}
const sources = new WeakMap<T.InstancedMesh, StaticBatch>()
export function indexInstances(m: T.InstancedMesh, sway = 0) {
  const center = new Float32Array(m.count * 3),
    extent = new Float32Array(m.count * 3),
    min = new Float32Array(m.count * 3),
    max = new Float32Array(m.count * 3)
  if (!m.geometry.boundingBox) m.geometry.computeBoundingBox()
  const box = new T.Box3(),
    matrix = new T.Matrix4(),
    b = new T.Box3()
  for (let i = 0; i < m.count; i++) {
    m.getMatrixAt(i, matrix)
    b.copy(m.geometry.boundingBox!).applyMatrix4(matrix).expandByScalar(sway)
    center.set([(b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2], i * 3)
    extent.set([(b.max.x - b.min.x) / 2, (b.max.y - b.min.y) / 2, (b.max.z - b.min.z) / 2], i * 3)
    min.set([b.min.x, b.min.y, b.min.z], i * 3)
    max.set([b.max.x, b.max.y, b.max.z], i * 3)
    box.union(b)
  }
  m.boundingBox = box
  m.boundingSphere = box.getBoundingSphere(new T.Sphere())
  m.userData.bounds = box
  m.instanceMatrix.setUsage(T.DynamicDrawUsage)
  m.instanceColor?.setUsage(T.DynamicDrawUsage)
  const slots = new Int32Array(m.count)
  for (let i = 0; i < m.count; i++) slots[i] = i
  sources.set(m, {
    center,
    extent,
    min,
    max,
    transforms: new Float32Array(m.instanceMatrix.array),
    colors: m.instanceColor ? new Float32Array(m.instanceColor.array) : undefined,
    size: m.count,
    slots,
    packedCount: m.count,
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
  // Meshes currently holding a packed subset (count < size or slots
  // permuted); restore() returns exactly these to the original set.
  private packed: T.InstancedMesh[] = []
  private planes = new Float32Array(24)
  private scratch = new T.Box3()
  prepare(groups: T.Group[], frustum: T.Frustum, occlusion: Visibility) {
    // Bound the packed set: avenue swaps discard meshes, and a long
    // drive without a shadow/mirror pass must not retain them forever.
    if (this.packed.length > 96) this.restore()
    const planes = this.planes
    // Test doubles may pass a minimal { intersectsBox } frustum and
    // { hides } occlusion instead of the real classes; fall back to
    // those interfaces when the fast-path fields are absent.
    const usePlanes = frustum.planes?.length === 6
    if (usePlanes)
      for (let i = 0; i < 6; i++) {
        const p = frustum.planes[i]
        planes[i * 4] = p.normal.x
        planes[i * 4 + 1] = p.normal.y
        planes[i * 4 + 2] = p.normal.z
        planes[i * 4 + 3] = p.constant
      }
    const occluding = occlusion.active || typeof occlusion.hidesBox !== 'function'
    for (const group of groups) {
      if (!group.visible) continue
      for (const m of group.children) {
        if (!m.visible || !(m instanceof T.InstancedMesh)) continue
        const src = sources.get(m)
        if (!src) continue
        const matrices = m.instanceMatrix.array,
          colors = m.instanceColor?.array,
          { center, extent, min, max, slots } = src
        let n = 0,
          first = src.size
        for (let i = 0; i < src.size; i++) {
          const j = i * 3,
            cx = center[j],
            cy = center[j + 1],
            cz = center[j + 2],
            ex = extent[j],
            ey = extent[j + 1],
            ez = extent[j + 2]
          // Centre/extents form of Frustum.intersectsBox: outside iff
          // some plane's signed centre distance is below the negative
          // projected extent. Same decision, no Box3/Plane calls.
          let outside = false
          if (!usePlanes) {
            this.scratch.min.set(min[j], min[j + 1], min[j + 2])
            this.scratch.max.set(max[j], max[j + 1], max[j + 2])
            outside = !frustum.intersectsBox(this.scratch)
          }
          for (let p = 0; usePlanes && p < 24; p += 4) {
            const nx = planes[p],
              ny = planes[p + 1],
              nz = planes[p + 2]
            if (
              nx * cx + ny * cy + nz * cz + planes[p + 3] <
              -(Math.abs(nx) * ex + Math.abs(ny) * ey + Math.abs(nz) * ez)
            ) {
              outside = true
              break
            }
          }
          if (outside) continue
          if (occluding) {
            let hidden: boolean
            if (typeof occlusion.hidesBox === 'function')
              hidden = occlusion.hidesBox(min[j], min[j + 1], min[j + 2], max[j], max[j + 1], max[j + 2], true)
            else {
              this.scratch.min.set(min[j], min[j + 1], min[j + 2])
              this.scratch.max.set(max[j], max[j + 1], max[j + 2])
              hidden = occlusion.hides(this.scratch)
            }
            if (hidden) continue
          }
          if (slots[n] !== i) {
            if (first === src.size) first = n
            for (let k = 0; k < 16; k++) matrices[n * 16 + k] = src.transforms[i * 16 + k]
            if (colors && src.colors) for (let k = 0; k < 3; k++) colors[n * 3 + k] = src.colors[i * 3 + k]
            slots[n] = i
          }
          n++
        }
        if (n === src.packedCount && first === src.size && m.count === n) continue
        m.count = n
        src.packedCount = n
        if (first < n) {
          invalidate(m.instanceMatrix, first, n)
          if (m.instanceColor) invalidate(m.instanceColor, first, n)
        }
        if (!this.packed.includes(m)) this.packed.push(m)
      }
    }
  }
  // Return every packed mesh to its full original set. World calls this
  // before the shadow/mirror/wet passes, which must see all instances.
  restore() {
    for (const m of this.packed) {
      const src = sources.get(m)!
      const { slots } = src
      let first = src.size
      for (let i = 0; i < src.size; i++) {
        if (slots[i] === i) continue
        if (first === src.size) first = i
        m.instanceMatrix.array.set(src.transforms.subarray(i * 16, i * 16 + 16), i * 16)
        if (src.colors && m.instanceColor)
          m.instanceColor.array.set(src.colors.subarray(i * 3, i * 3 + 3), i * 3)
        slots[i] = i
      }
      m.count = src.size
      src.packedCount = src.size
      if (first < src.size) {
        invalidate(m.instanceMatrix, first, src.size)
        if (m.instanceColor) invalidate(m.instanceColor, first, src.size)
      }
    }
    this.packed.length = 0
  }
}

// Traffic is repacked by the simulation, unlike the static rows above.
// Keep a small swap log so every pass sees the original driver ordering
// (including motion-vector history), without cloning matrices per frame.
function swapSlots(a: T.InstancedBufferAttribute, i: number, j: number) {
  const stride = a.itemSize, data = a.array
  for (let k = 0; k < stride; k++) {
    const value = data[i * stride + k]
    data[i * stride + k] = data[j * stride + k]
    data[j * stride + k] = value
  }
}

export class TrafficVisibility {
  private pose = new T.Matrix4()
  private box = new T.Box3()
  private log = new WeakMap<T.InstancedMesh, { count: number; source: Int32Array }>()
  private changed: T.InstancedMesh[] = []

  prepare(meshes: readonly T.InstancedMesh[], frustum: T.Frustum, occlusion?: Visibility) {
    for (const m of meshes) {
      if (!m.visible || !m.count) continue
      const g = m.geometry
      if (!g.boundingBox) g.computeBoundingBox()
      let entry = this.log.get(m)
      if (!entry) {
        entry = { count: 0, source: new Int32Array(m.instanceMatrix.count) }
        this.log.set(m, entry)
      }
      let n = 0, dirty = false
      for (let i = 0; i < m.count; i++) {
        m.getMatrixAt(i, this.pose)
        this.box.copy(g.boundingBox!).applyMatrix4(this.pose.premultiply(m.matrixWorld))
        if (!frustum.intersectsBox(this.box) || occlusion?.hides(this.box, true)) continue
        entry.source[n] = i
        if (n !== i) {
          swapSlots(m.instanceMatrix, n, i)
          if (m.instanceColor) swapSlots(m.instanceColor, n, i)
          dirty = true
        }
        n++
      }
      if (n === m.count) continue
      entry.count = m.count
      this.changed.push(m)
      m.visible = n > 0
      m.count = n
      if (dirty) {
        invalidate(m.instanceMatrix, 0, n)
        if (m.instanceColor) invalidate(m.instanceColor, 0, n)
      }
    }
  }

  restore() {
    for (const m of this.changed) {
      const { source, count } = this.log.get(m)!
      let dirty = false
      for (let i = m.count - 1; i >= 0; i--) {
        if (source[i] === i) continue
        swapSlots(m.instanceMatrix, i, source[i])
        if (m.instanceColor) swapSlots(m.instanceColor, i, source[i])
        dirty = true
      }
      if (dirty) {
        invalidate(m.instanceMatrix, 0, count)
        if (m.instanceColor) invalidate(m.instanceColor, 0, count)
      }
      m.visible = true
      m.count = count
    }
    this.changed.length = 0
  }
}
