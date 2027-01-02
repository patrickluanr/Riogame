import roofs from './fuelSurvey'
const byTile = new Map<number, number[][]>()
export const shelters = new Map<string, number[]>()
for (const { tile, sig, at, pose } of roofs) {
  const list = byTile.get(tile) ?? []
  list.push(sig)
  byTile.set(tile, list)
  shelters.set(at.join(','), pose)
}
export function fuelRoof(tile: number, src: Int16Array, at: number) {
  const matches = byTile.get(tile)
  if (!matches || src[at - 4] !== 1) return false
  return matches.some(
    (sig) => sig[4] === src[at] && sig[5] === src[at + 1] && sig.every((v, i) => v === src[at - 4 + i]),
  )
}
