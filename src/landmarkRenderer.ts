import * as T from 'three'
import type { Models, Packet } from './waterfront'
import { cabins, orbit } from './landmarkSites'

// Start alongside the terrain. Transfer buffers only once and release the
// worker. Browsers without a worker slot get exactly the same geometry.
export async function prepareLandmarks(): Promise<Models> {
  let worker: Worker | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    worker = new Worker(new URL('./waterfront.worker.ts', import.meta.url), { type: 'module' })
    const w = worker
    return await new Promise<Models>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Landmark assembly timed out')), 9000)
      w.onmessage = (e: MessageEvent<Models | { error: string }>) =>
        Array.isArray(e.data) ? resolve(e.data) : reject(new Error(e.data.error))
      w.onerror = (event) => {
        event.preventDefault()
        reject(new Error(event.message))
      }
      w.onmessageerror = () => reject(new Error('Unable to receive landmarks'))
    })
  } catch {
    return (await import('./waterfront')).bakeLandmarks()
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    worker?.terminate()
  }
}
const tau = 2 * Math.PI
function geometry(m: Packet) {
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(m.p, 3))
  g.setAttribute('tint', new T.BufferAttribute(m.tint, 3, true))
  g.setAttribute('uv', new T.BufferAttribute(m.uv, 2))
  g.setAttribute('fx', new T.BufferAttribute(m.fx, 2))
  g.setIndex(new T.BufferAttribute(m.ix, 1))
  return g
}
function rotatingParts(frame: Packet, cabin: Packet, material: T.Material) {
  const ring = new T.Mesh(geometry(frame), material)
  ring.position.y = 45
  const cars = new T.InstancedMesh(geometry(cabin), material, cabins)
  cars.instanceMatrix.setUsage(T.DynamicDrawUsage)
  cars.boundingSphere = new T.Sphere(new T.Vector3(0, 45, 0), 45)
  const mat = new T.Matrix4()
  function turn(phase: number) {
    ring.rotation.z = phase
    ring.updateMatrixWorld()
    for (let i = 0; i < cabins; i++) {
      const t = (i * tau) / cabins + phase
      cars.setMatrixAt(i, mat.makeTranslation(orbit * Math.cos(t), 45 + orbit * Math.sin(t), 0))
    }
    cars.instanceMatrix.needsUpdate = true
  }
  turn(0)
  return { ring, cars, turn }
}

// Separate silhouettes and close detail so small fittings can be skipped
// in distant views. The ring moves as one mesh. Cabins remain upright.
export function waterfront(root: T.Group, material: T.Material, data: Models) {
  const all = data.map(({ name, x, z, y, angle, near, base, detail, moving }) => {
    const group = new T.Group()
    group.name = name
    group.rotation.y = -angle
    group.position.set(x, y, z)
    const fine = new T.Mesh(geometry(detail), material)
    group.add(new T.Mesh(geometry(base), material), fine)
    const rotor = moving ? rotatingParts(moving[0], moving[1], material) : undefined
    if (rotor) group.add(rotor.ring, rotor.cars)
    root.add(group)
    group.updateMatrixWorld()
    return { group, fine, x, z, near, rotor }
  })
  let phase = 0
  return (x: number, z: number, dt: number) => {
    phase = (phase + (dt * tau) / 1080) % tau
    for (const m of all) {
      const distance = (x - m.x) ** 2 + (z - m.z) ** 2
      m.group.visible = distance < 14000 ** 2
      m.fine.visible = distance < m.near ** 2
      if (m.rotor && distance < 2400 ** 2) m.rotor.turn(phase)
    }
  }
}
