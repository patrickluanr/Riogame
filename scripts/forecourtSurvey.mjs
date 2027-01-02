// Supply the post-clearance survey to forecourts.py in stream order.
import '../tests/bootstrap.mjs'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
globalThis.fetch = async (path) => new Response(readFileSync('public' + path))
const { urbanParcels } = await import('../src/data.ts')
const rows = JSON.parse(gunzipSync(readFileSync('public/data/destinations.bin'))).filter((r) => r[3] === 'Posto')
const bins = new Map()
for (const [k, [, x, z]] of rows.entries()) {
  const id = Math.floor((x + 40000) / 2000) + 40 * Math.floor((z + 24000) / 2000)
  if (!bins.has(id)) bins.set(id, [])
  bins.get(id).push(k)
}
for (const [id, list] of bins) {
  const a = await urbanParcels(id),
    ox = (id % 40) * 2000 - 40000,
    oz = Math.floor(id / 40) * 2000 - 24000
  for (let i = 0; i < a.length; ) {
    const start = i,
      count = a[i]
    i += 4
    for (let j = 0; j < count; j++) i += 1 + a[i] * 2
    if (count !== 1 || a[start + 2] > 112 || a[start + 2] < 25) continue
    const x = ox + a[start + 5] / 10,
      z = oz + a[start + 6] / 10
    for (const k of list)
      if (Math.abs(x - rows[k][1]) < 53 && Math.abs(z - rows[k][2]) < 53)
        console.log(JSON.stringify([k, id, Array.from(a.subarray(start, i))]))
  }
}
