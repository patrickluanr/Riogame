// Shared by the street worker and the aerial forest. Generate in world
// coordinates before radius tests so approaching a stand never re-seeds it.
import { rng } from './roads'

export function canopyCell(mask: Uint8Array, id: number, k: number, left: number, top: number,
  plant: (x: number, z: number, size: number, secondary: boolean) => void) {
  if (!mask[k]) return
  const i = k % 200, j = Math.floor(k / 200)
  const rand = rng(Math.imul(id + 8, 628937) ^ Math.imul(k, 8157817))
  const x = left + i * 10, z = top + j * 10
  const neighbours = Number(i > 0 && !!mask[k - 1]) + Number(i < 199 && !!mask[k + 1]) +
    Number(j > 0 && !!mask[k - 200]) + Number(j < 199 && !!mask[k + 200])
  // Preserve isolated garden trees. In groves, jitter one trunk per
  // quadrant, starting with opposite corners to keep paired trees apart.
  if (!neighbours) {
    plant(x + 1 + rand() * 8, z + 1 + rand() * 8, .79 + rand() * .62, false)
    return
  }
  const start = Math.floor(rand() * 4)
  const count = 2 + Number(rand() < (neighbours - 1) * .31) + Number(neighbours === 4 && rand() < .61)
  for (let n = 0; n < count; n++) {
    const corner = start ^ [0, 3, 1, 2][n]
    const u = x + (corner & 1) * 5 + 1.65 + rand() * 1.7
    const v = z + (corner >> 1) * 5 + 1.65 + rand() * 1.7
    plant(u, v, n ? .57 + rand() * .39 : .89 + rand() * .52, n > 0)
  }
}
