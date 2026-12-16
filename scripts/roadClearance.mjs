import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
registerHooks({
  resolve(id, context, next) {
    if (id.startsWith('.') && context.parentURL?.includes('/src/') && !id.endsWith('.ts'))
      return next(id + '.ts', context)
    return next(id, context)
  },
})
import { writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
globalThis.fetch = async (p) => new Response(readFileSync('public' + p))
const { Roads, closest } = await import('../src/roads.ts')
const { roadIndex } = await import('../src/surface.ts')
const roads = new Roads(),
  out = {}
let count = 0
for (const key of Object.keys(JSON.parse(readFileSync('public/data/buildings.json')).cells)) {
  const id = +key,
    col = id % 40,
    row = Math.floor(id / 40),
    x = col * 2000 - 40000,
    z = row * 2000 - 24000
  const { segments } = await roads.local(x + 1000, z + 1000, 1040)
  const index = roadIndex(
    segments.filter((s) => !s.road.kind && s.road.tier > 0),
    1,
  )
  const src = new Int16Array(
    Uint8Array.from(gunzipSync(readFileSync('public/data/buildings/' + col + '_' + row + '.bin'))).buffer,
  )
  for (let i = 0; i < src.length;) {
    const start = i,
      rings = src[i],
      h = src[i + 2]
    i += 4
    const n = src[i],
      first = i + 1
    for (let j = 0; j < rings; j++) i += 1 + 2 * src[i]
    if (h > 125 || rings !== 1 || n > 32) continue
    let u = 0,
      v = 0,
      area = 0
    for (let j = 0; j < n; j++) {
      const k = first + j * 2,
        l = first + ((j + 1) % n) * 2
      u += src[k]
      v += src[k + 1]
      area += src[k] * src[l + 1] - src[k + 1] * src[l]
    }
    if (Math.abs(area) > 24000) continue
    u = x + u / (10 * n)
    v = z + v / (10 * n)
    // Require the centre and a majority of centre-to-outline samples in the carriageway.
    const inside = (a, b) => index.near(a, b).some((s) => closest(s, a, b).dist < s.road.width * 0.5 - 0.35)
    if (!inside(u, v)) continue
    let hits = 0
    for (let j = first; j < first + n * 2; j += 2)
      if (inside((u + x + src[j] / 10) / 2, (v + z + src[j + 1] / 10) / 2)) hits++
    if (hits * 2 < n) continue
    ;(out[id] ??= []).push(start)
    count++
  }
}
writeFileSync('public/data/clearance.json', JSON.stringify(out))
console.log(count)
