import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
registerHooks({
  resolve(id, context, next) {
    if (id.startsWith('.') && context.parentURL?.includes('/src/') && !id.endsWith('.ts'))
      return next(id + '.ts', context)
    return next(id, context)
  },
})
import * as T from 'three'
globalThis.fetch = async (p) => new Response(readFileSync('public' + p))
const { StreetMap } = await import('../src/streetMap.ts')
const region = JSON.parse(readFileSync('public/data/region.json')),
  buildings = JSON.parse(readFileSync('public/data/buildings.json')).cells
let tile
globalThis.self = {
  postMessage: (r) => {
    tile = r
  },
}
await import('../src/paving.worker.ts')
import { gunzipSync } from 'node:zlib'
const pts = JSON.parse(gunzipSync(readFileSync('public/data/espacos.bin')))[0]
import test from 'node:test'
const { stadium, pitch } = await import('../src/maracana.ts')
const { inCourt } = await import('../src/espacos.ts')
const { closest } = await import('../src/roads.ts')
async function stream(x, z) {
  const cells = Object.keys(region)
    .map((k) => ({
      id: +k,
      x: (k % 40) * 2000 - 40000,
      z: Math.floor(k / 40) * 2000 - 24000,
      canBuild: !!buildings[k],
    }))
    .filter((c) => Math.abs(c.x + 1000 - x) < 1520 && Math.abs(c.z + 1000 - z) < 1520)
  await self.onmessage({ data: { x, z, cells } })
  assert.equal(tile.error, undefined)
  const { scene } = tile
  assert(scene.props.p.every(Number.isFinite))
  assert(scene.props.ix.every((i) => i * 3 < scene.props.p.length))
  for (const [x, z] of scene.amenities)
    for (const s of tile.segments) {
      if (!s.road.kind) assert(closest(s, x, z).dist > s.road.width * 0.5)
    }
  for (const [x, , z] of scene.trees) assert(!scene.courts.some((row) => inCourt(row, x, z)))
  return scene
}
test('Maracanã field matches stadium axes and the surveyed hole is clear', async () => {
  const mesh = stadium(new T.MeshBasicMaterial())
  const geometry = mesh.geometry
  assert(geometry.attributes.position.array.every(Number.isFinite))
  assert(geometry.index.array.every((i) => i < geometry.attributes.position.count))
  const scene = await stream(pitch.x, pitch.z)
  const [field] = scene.courts
  assert.equal(-mesh.rotation.y, field[2])
  assert.equal(field[3], 104.94)
  assert.equal(field[4], 67.96)
  const s = new StreetMap()
  s.bind(tile.segments, tile.g, scene.obstacles, scene.fixed)
  assert(!s.blocked(pitch.x, pitch.z, 0.35))
  assert(!s.buildingAt(pitch.x, pitch.z, 0.35))
  assert(s.buildingAt(pitch.x + 100, pitch.z, 0.35))
})
test('Ipanema volleyball equipment leaves the walk start open', async () => {
  const scene = await stream(23888.2, 7180.98)
  assert(scene.courts.some((v) => v[5] === 5 && inCourt(v, 23888.2, 7180.98)))
  const s = new StreetMap()
  s.bind(tile.segments, tile.g, scene.obstacles, scene.fixed)
  assert(!s.blocked(23888.2, 7180.98, 0.4))
})
test('Copacabana has mapped cycle docks, gym equipment and signed speed limits', async () => {
  const scene = await stream(26352.1, 5360.49)
  for (const key of ['rack', 'bike', 'gym'])
    assert(
      scene.amenities.some((t) => t[2] === key),
      key,
    )
  const tags = scene.props.fx
  const plates = tags.filter((k, i) => i % 2 === 1 && tags[i - 1] === 43)
  assert(plates.length > 0)
  for (const slot of plates) assert(tile.segments.some((s) => s.road.speedLimit === (slot + 1) * 5))
})
test('Metro entrances clear buildings and imperial palms use mapped locations', async () => {
  const metro = await stream(25904.69, 5007.53)
  assert(metro.amenities.some((r) => r[2] === 'metro' && r[3].includes('Siqueira Campos')))
  const garden = await stream(21992.91, 5280.69)
  const gardenMap = new StreetMap()
  gardenMap.bind(tile.segments, tile.g, garden.obstacles, garden.fixed)
  assert(!gardenMap.blocked(21995.8, 5275.2, 0.45))
  const palms = garden.trees.filter((t) => t[5] === 107)
  assert(palms.length > 10)
  for (const [x, , z] of palms) assert(pts.some((p) => p[0] === x && p[1] === z && p[2] === 'imperial'))
})
