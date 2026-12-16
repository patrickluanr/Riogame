import { elevation, file } from './data'
import { grid } from './relief'
// Keep decoded elevations across coarse-to-fine remeshing and short revisits.
const resident = new Map<number, Int16Array>()
self.onmessage = async (e) => {
  const { id, tolerance } = e.data
  try {
    const stored = resident.get(id) ?? (await elevation(file('land', id), 401))
    resident.delete(id)
    resident.set(id, stored)
    if (resident.size > 20) resident.delete(resident.keys().next().value!)
    const heights = stored.slice()
    const { p, normal, ix } = grid(heights, 401, 0, tolerance, 400, 5, true)
    self.postMessage(
      { id, tolerance, p, normal, ix, heights },
      { transfer: [p.buffer, normal.buffer, ix.buffer, heights.buffer] },
    )
  } catch (error) {
    self.postMessage({ id, error: String(error) })
  }
}
