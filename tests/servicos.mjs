import './bootstrap.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
const { Batch } = await import('../src/mesh.ts')
const { services } = await import('../src/servicos.ts')
const { touches } = await import('../src/collision.ts')

function render(kind, free, count = 0) {
  const mesh = new Batch(),
    signs = Array(count).fill('Street'),
    bodies = []
  const f = { x: 0, z: 4, y: 3, h: 5, radius: 6, v: [-4, 0, 4, 0, 4, 8, -4, 8] }
  const map = { locate: () => ({ ground: 3, off: 5 }), buildingAt: () => f, obstacles: [f] }
  const walls = services(mesh, map, [['Example', 0, 0, kind]], 0, 0, signs, (q) => bodies.push(q), free)
  return { mesh, signs, bodies, edge: walls.get(f) }
}
test('fuel islands leave the central vehicle lane open', () => {
  const { mesh, signs, bodies } = render('Posto', () => true)
  assert.equal(bodies.filter((q) => q.halfLength === 2.09).length, 2)
  assert.ok(bodies.every((q) => touches(q, q.x, q.z, 0.2) && !touches(q, 0, 0, 1.1)))
  assert.ok(mesh.p.every(Number.isFinite) && signs.some((t) => t.startsWith('@price|')))
})
test('mapped services fit a single exposed wall and respect occupied sites and atlas capacity', () => {
  for (const kind of [
    'Posto',
    'Polícia',
    'Bombeiros',
    'Hospital',
    'Clínica',
    'Correios',
    'Escola',
    'Biblioteca',
    'Mercado',
  ]) {
    const { mesh, signs, edge, bodies } = render(kind, (_, z) => z < 0 && z > -1)
    assert.equal(edge, 0)
    assert.equal(signs.length, 1)
    assert.ok(bodies.length && mesh.p.length && mesh.ix.every((i) => i * 3 < mesh.p.length))
    assert.equal(render(kind, () => false).mesh.p.length, 0)
    assert.equal(render(kind, () => true, 48).mesh.p.length, 0)
  }
})

test('only a complete, tile-specific survey signature opens a canopy', async () => {
  const {fuelRoof, shelters} = await import('../src/fuelRoofs.ts')
  const {default: roofs} = await import('../src/fuelSurvey.ts')
  assert.equal(shelters.size,28)
  for(const {tile,sig,at} of roofs){
    const src = Int16Array.from(sig)
    assert.ok(shelters.has(at.join(',')))
    assert.ok(fuelRoof(tile,src,4))
    assert.equal(fuelRoof(tile+1,src,4),false)
    src[src.length-1]++
    assert.equal(fuelRoof(tile,src,4),false)
  }
})
