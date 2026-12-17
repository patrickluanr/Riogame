import { elevation, file } from './data'
import { grid } from './relief'
// Message boundary with city.ts (its onmessage destructures the reply
// and passes it to geometry()). Local types, not exported, so importing
// this module from the main thread is never needed for them.
type ReliefRequest = { id: number; tolerance: number }
type ReliefReply =
  | {
      id: number
      tolerance: number
      p: Float32Array
      normal: Float32Array
      ix: Uint32Array
      heights: Int16Array
    }
  | { id: number; error: string }
const post = (reply: ReliefReply, transfer?: ArrayBuffer[]) =>
  self.postMessage(reply, transfer ? { transfer } : undefined)
// Keep decoded elevations across coarse-to-fine remeshing and short revisits.
// Device-class cache cap: low-core / low-memory devices retain fewer
// decoded elevation tiles; desktop cap unchanged.
const constrained =
  typeof navigator !== 'undefined' &&
  ((navigator.hardwareConcurrency || 8) <= 4 ||
    ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4)
const cacheCap = constrained ? 12 : 20
const resident = new Map<number, Int16Array>()
const pending = new Map<number, Promise<Int16Array>>()
function load(id: number) {
  let loading = pending.get(id)
  if (!loading) {
    loading = elevation(file('land', id), 401).finally(() => pending.delete(id))
    pending.set(id, loading)
  }
  return loading
}
self.onmessage = async (e: MessageEvent<ReliefRequest>) => {
  const { id, tolerance } = e.data
  try {
    const stored = resident.get(id) ?? (await load(id))
    resident.delete(id)
    resident.set(id, stored)
    if (resident.size > cacheCap) resident.delete(resident.keys().next().value!)
    const heights = stored.slice()
    const { p, normal, ix } = grid(heights, 401, 0, tolerance, 400, 5, true)
    post({ id, tolerance, p, normal, ix, heights }, [
      p.buffer,
      normal.buffer,
      ix.buffer,
      heights.buffer,
    ])
  } catch (error) {
    post({ id, error: String(error) })
  }
}
