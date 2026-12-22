// Reproducible geometry counts, independent of driver speed. Load the same
// surveyed cells for each A/B pair, then compare full vs trimmed draws over 8 bearings.
import '../tests/bootstrap.mjs'
import { readFileSync } from 'node:fs'
import * as T from 'three'
import assert from 'node:assert/strict'
const { Visibility, trimRanges } = await import('../src/visibility.ts')
// The default comparison isolates index trimming. An optional baseline
// module from a prior revision also measures the angular visibility change.
const Baseline = process.argv[2] ? (await import(process.argv[2])).Visibility : Visibility
const { bakeLight } = await import('../src/streetLight.ts')
const { gradeAt } = await import('../src/surface.ts')
const region = JSON.parse(readFileSync('public/data/region.json'))
const buildings = JSON.parse(readFileSync('public/data/buildings.json')).cells
const map = Object.keys(region).map((k) => ({
  id: +k,
  x: (k % 40) * 2000 - 40000,
  z: Math.floor(k / 40) * 2000 - 24000,
  canBuild: !!buildings[k],
}))
globalThis.fetch = async (p) => new Response(readFileSync('public' + p))
let tile
globalThis.self = {
  postMessage: (r) => {
    tile = r
  },
}
await import('../src/paving.worker.ts')
const pave = self.onmessage
await import('../src/blocks.worker.ts')
const build = self.onmessage
const overall = [0, 0, 0, 0]
for (const [name, x, z] of [
  ['Centro', 26774, -2063],
  ['Ipanema', 24206.75, 6993.11],
  ['Rocinha', 19502, 7208],
  ['Mauá', 26678, -2864],
  ['Copacabana', 26352, 5360],
]) {
  const cells = map.filter((c) => Math.abs(c.x + 1000 - x) < 1520 && Math.abs(c.z + 1000 - z) < 1520)
  await pave({ data: { x, z, cells } })
  assert(!tile.error, tile.error)
  const { g, scene } = tile
  const times = []
  for (let i = 0; i < 4; i++) {
    const t = performance.now()
    bakeLight(x, z, g, scene)
    times.push(performance.now() - t)
  }
  const eye = new T.Vector3(x, gradeAt(g, x, z) + 1.75, z)
  const a = new Baseline(),
    b = new Visibility()
  for (const v of [a, b]) v.prepare(eye, { ready: true, obstacles: scene.obstacles }, true)
  const views = Array.from({ length: 8 }, (_, i) => {
    const cam = new T.PerspectiveCamera(56, 16 / 9, 0.15, 8000)
    cam.position.copy(eye)
    cam.rotation.y = (i * Math.PI) / 4
    cam.updateMatrixWorld()
    return new T.Frustum().setFromProjectionMatrix(
      new T.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
    )
  })
  const totals = [0, 0, 0, 0]
  for (const c of cells.filter((c) => c.canBuild)) {
    await build({ data: { id: c.id, threshold: 0 } })
    assert(!tile.error, tile.error)
    for (const { ix, spans, bounds: q } of tile.chunks) {
      const box = new T.Box3(
        new T.Vector3(q[0] / 10 + c.x, q[1] / 10, q[2] / 10 + c.z),
        new T.Vector3(q[3] / 10 + c.x, q[4] / 10, q[5] / 10 + c.z),
      )
      for (let i = 0; i < spans.length; i += 7) {
        for (const k of [1, 4]) spans[i + k] += c.x * 10
        for (const k of [3, 6]) spans[i + k] += c.z * 10
      }
      for (const f of views) {
        if (!f.intersectsBox(box)) continue
        if (!a.hides(box)) {
          totals[0] += ix.length / 3
          totals[2]++
        }
        if (b.hides(box)) continue
        const range = { start: 0, count: ix.length }
        if (spans.length && !trimRanges(spans, range, f, b)) continue
        assert(range.start % 3 === 0 && range.count % 3 === 0 && range.start + range.count <= ix.length)
        totals[1] += range.count / 3
        totals[3]++
      }
    }
  }
  totals.forEach((value, i) => (overall[i] += value))
  console.log(
    name,
    'buildings',
    scene.obstacles.length,
    'sum triangles and calls (before/after)',
    totals,
    'saved',
    ((1 - totals[1] / totals[0]) * 100).toFixed(1) + '%',
    'worker lighting ms',
    times.map(Math.round),
  )
}

console.log(
  'Total (40 views)',
  overall,
  'triangle reduction',
  ((1 - overall[1] / overall[0]) * 100).toFixed(1) + '%',
)
