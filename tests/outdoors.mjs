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
  // Rua Barata Ribeiro at Siqueira Campos: the last few metres before
  // the corner used to lose the entire back of the fitted sidewalk.
  const g = tile.geo
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.BufferAttribute(g.p, 3))
  geo.setIndex(new T.BufferAttribute(g.ix, 1))
  const mesh = new T.Mesh(geo, new T.MeshBasicMaterial({ side: T.DoubleSide }))
  for (const [x, z] of [[26044.23, 5152.20], [26043.83, 5150.89], [26044.61, 5152.04]]) {
    const ray = new T.Raycaster(new T.Vector3(x, 6, z), new T.Vector3(0, -1, 0))
    const hits = ray.intersectObject(mesh)
    assert.equal(hits.length, 1, [x, z])
    assert.equal(Math.floor(g.fx[hits[0].face.a * 2]), 13)
  }
  geo.dispose()
  mesh.material.dispose()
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

test('Generated room atlases are bundled WebP assets', () => {
  for (const name of ['apartamentos', 'lojas-alt']) {
    const bytes = readFileSync('public/materials/' + name + '.webp')
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP')
    assert.equal(bytes.readUInt32LE(4) + 8, bytes.length)
  }
})

test('Ipanema shopfront walk starts on clear pavement facing a dimensioned window', async () => {
  const {
    ipanemaWalk: { x, z, yaw },
  } = await import('../src/showroom.ts')
  const scene = await stream(x, z)
  const s = new StreetMap()
  s.terrain = () => 5
  s.bind(tile.segments, tile.g, scene.obstacles, scene.fixed)
  assert(!s.blocked(x, z, 0.46))
  assert(s.locate(x, z, false).off > 0)
  const { p, rgb, fx } = scene.facades
  const finishes = new Set()
  let seen = false,
    num = 0
  for (let i = 0; i < fx.length; i += 2) {
    if (fx[i] !== 39) continue
    const k = (i / 2) * 3
    finishes.add(rgb[k + 2])
    assert.equal(rgb[k + 2], rgb[k + 11])
    const dx = p[k + 3] - p[k],
      dz = p[k + 5] - p[k + 2]
    const width = Math.hypot(dx, dz),
      height = p[k + 7] - p[k + 1]
    assert(Math.abs(width - rgb[k] / 32) < 0.021)
    assert(Math.abs(height - rgb[k + 1] / 64) < 0.012)
    const u = p[k] + dx * 0.5 - x,
      v = p[k + 2] + dz * 0.5 - z
    if (Math.hypot(u, v) < 8 && Math.abs(Math.atan2(u, -v) - yaw) < 0.05) seen = true
    num++
    i += 6
  }
  assert(seen)
  assert(finishes.size > 8)
  assert.equal(scene.windows.length, 3 * num)
})

test('the residential walk starts on clear pavement and faces a portaria', async () => {
  const { portariaWalk: { x, z, yaw } } = await import('../src/showroom.ts')
  const scene = await stream(x, z)
  const s = new StreetMap()
  s.terrain = () => 5
  s.bind(tile.segments, tile.g, scene.obstacles, scene.fixed, scene.bodies)
  assert(!s.blocked(x, z, .46))
  assert(s.locate(x, z, false).off > 0)
  const { p, fx } = scene.facades
  assert(fx.some((kind, i) => {
    if (i % 2 || kind !== 87) return false
    const j = i * 1.5, u = p[j] - x, v = p[j + 2] - z
    return Math.hypot(u, v) < 8 && Math.abs(Math.atan2(u, -v) - yaw) < .19
  }))
})

test('mapped Rio destinations and fixtures have valid labels, geometry and clearance', async () => {
  const { Batch } = await import('../src/mesh.ts')
  const { Bucket } = await import('../src/surface.ts')
  const { loadFixtures, localFixtures } = await import('../src/pracas.ts')
  const sites = JSON.parse(gunzipSync(readFileSync('public/data/destinations.bin')))
  assert(sites.length > 7000)
  assert(sites.every(([n, x, z, category, district]) => n && Number.isFinite(x + z) && category && district))
  assert(sites.some(([name,,, category]) => category === 'Museu' && name.includes('Amanhã')))
  const fixtures = JSON.parse(gunzipSync(readFileSync('public/data/fixtures.bin')))
  const lookup = await loadFixtures()
  const kinds = new Set()
  const road = new Bucket()
  const emit = (kind, x, y, z, draw) => draw()
  for (const [x, z, kind] of fixtures) {
    assert(lookup.near(x, z).some(([u, v, k]) => u === x && v === z && k === kind))
    if (kinds.has(kind)) continue
    kinds.add(kind)
    const props = new Batch()
    const hits = []
    const build = (clear, height) => localFixtures(props, [[x, z, kind]], x, z, road,
      clear, height, hit => hits.push(hit), emit)
    build(() => false, () => 3)
    build(() => true, (u, v) => 3 + (v - z) * 3)
    assert.equal(props.ix.length + hits.length, 0)
    build(() => true, () => 3)
    assert.equal(hits.length, 1)
    assert(props.ix.length > 0 && props.p.every(Number.isFinite))
    assert(props.ix.every(idx => idx >= 0 && idx < props.p.length / 3))
    for (let i = 0; i < props.fx.length; i += 2)
      if (props.fx[i] === 89) assert(props.fx[i + 1] >= 0 && props.fx[i + 1] < 32)
  }
  assert.equal(kinds.size, 10)
})
