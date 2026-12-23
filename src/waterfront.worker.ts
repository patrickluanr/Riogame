import { bakeLandmarks } from './waterfront'

const models = bakeLandmarks()
const transfer: Transferable[] = []
for (const model of models) {
  for (const m of [model.base, model.detail, ...(model.moving ?? [])])
    transfer.push(m.p.buffer, m.tint.buffer, m.uv.buffer, m.fx.buffer, m.ix.buffer)
}
self.postMessage(models, { transfer })
