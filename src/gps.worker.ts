import { Network } from './gps'
import { asset, fetchJson, urbanParcels } from './data'

// Keep the decompressed city graph out of the main thread asset cache.
async function load() {
  const response = await fetch(asset('data/gps.bin'))
  if (!response.ok || !response.body) throw new Error('GPS unavailable')
  return new Network(
    await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(),
  )
}
let graph: Promise<Network> | undefined
self.onmessage = async ({ data }) => {
  const { id, type } = data
  try {
    const net = await (graph ??= load())
    if (type === 'view') {
      const { lines, names } = net.view(data.x, data.z, data.w, data.h, data.scale)
      self.postMessage({ type, id, lines, names }, { transfer: [lines.buffer] })
      void blocks(id, data.cells).catch(() => {
        catalog = undefined
      })
    } else self.postMessage({ type, id, route: net.route(data.start, data.end, data.walk) })
  } catch {
    graph = undefined
    self.postMessage({ type, id, error: true })
  }
}

// Rasterize only the blocks visible at street scale. One transparent tile
// represents a 2 km survey cell. Keep polygon decoding off the HUD thread.

let catalog: Promise<{ cells: Record<number, number[]> }> | undefined
let latest = 0
async function blocks(id: number, cells: number[]) {
  latest = id
  if (!cells.length || typeof OffscreenCanvas === 'undefined') return
  const table = await (catalog ??= fetchJson<{ cells: Record<number, number[]> }>('data/buildings.json'))
  for (const cell of cells) {
    if (latest !== id) return
    if (!table.cells[cell]) continue
    const src = await urbanParcels(cell)
    if (latest !== id) return
    const canvas = new OffscreenCanvas(1024, 1024)
    const c = canvas.getContext('2d')
    if (!c) return
    c.scale(1024 / 20000, 1024 / 20000)
    let i = 0
    while (i < src.length) {
      const rings = src[i],
        h = src[i + 2]
      i += 4
      c.beginPath()
      for (let j = 0; j < rings; j++) {
        const n = src[i++]
        c.moveTo(src[i++], src[i++])
        for (let k = 1; k < n; k++) c.lineTo(src[i++], src[i++])
        c.closePath()
      }
      c.fillStyle = h >= 250 ? '#60656a' : h >= 90 ? '#50565c' : '#41484e'
      c.fill('evenodd')
    }
    const tile = canvas.transferToImageBitmap()
    self.postMessage({ type: 'block', cell, tile }, { transfer: [tile] })
  }
}
