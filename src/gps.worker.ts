import { Network } from './gps'
import { asset } from './data'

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
    } else self.postMessage({ type, id, route: net.route(data.start, data.end, data.walk) })
  } catch {
    graph = undefined
    self.postMessage({ type, id, error: true })
  }
}
