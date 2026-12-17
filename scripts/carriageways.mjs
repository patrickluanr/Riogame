import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
registerHooks({
  resolve(id, context, next) {
    if (id.startsWith('.') && context.parentURL?.includes('/src/') && !id.endsWith('.ts'))
      return next(id + '.ts', context)
    return next(id, context)
  },
})
globalThis.fetch = async (p) => new Response(readFileSync('public' + p))
const { Roads, lanePoint } = await import('../src/roads.ts')
const { buildCorners, pointOn } = await import('../src/junctions.ts')
const roads = new Roads()
for (const key of Object.keys(JSON.parse(readFileSync('public/data/buildings.json')).cells)) {
  const x = (+key % 40) * 2000 - 39000,
    z = Math.floor(+key / 40) * 2000 - 23000
  const { segments } = await roads.local(x, z, 1690)
  const strips = [],
    corners = []
  buildCorners(segments)
  for (const s of segments) {
    if (s.road.kind || s.road.tier < 1) continue
    for (const c of s.corners ?? []) {
      const n = Math.ceil(c.sweep / 0.235)
      corners.push([c.tip, ...Array.from({ length: n + 1 }, (_, i) => pointOn(c, i / n))])
    }
    const w = s.road.width * 0.5
    strips.push([
      lanePoint(s, 0, -w),
      lanePoint(s, s.length, -w),
      lanePoint(s, s.length, w),
      lanePoint(s, 0, w),
    ])
  }
  if (!process.stdout.write(JSON.stringify([+key, strips, corners]) + '\n'))
    await new Promise((r) => process.stdout.once('drain', r))
}
