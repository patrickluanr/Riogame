import { elevation, file } from './data'
import { grid } from './relief'
self.onmessage = async (e) => {
  const { id, tolerance } = e.data
  try {
    const heights = await elevation(file('land', id), 401)
    const { p, normal, ix } = grid(heights, 401, 0, tolerance, 400, 5, true)
    self.postMessage(
      { id, tolerance, p, normal, ix, heights },
      { transfer: [p.buffer, normal.buffer, ix.buffer, heights.buffer] },
    )
  } catch (error) {
    self.postMessage({ id, error: String(error) })
  }
}
