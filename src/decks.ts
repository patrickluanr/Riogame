import { read, retryable } from './data'
import { bound, type Road } from './roads'

type Sample = [number, number, number, number | null]
export type Deck = [width: number, first: boolean, last: boolean, layer: number, samples: Sample[]]
// retryable: reset-on-reject with a 10 s negative-cache cooldown, so a
// transient failure neither disables deck profiles for the session nor
// becomes a per-frame request storm.
export const decks: () => Promise<Record<number, Deck>> = retryable(() =>
  read('data/decks.bin').then((bytes) => JSON.parse(new TextDecoder().decode(bytes))),
)

// Profile stations belong to the full way, never to a streaming tile.
export function profile(road: Road, d: Deck) {
  const [width, first, last, layer, pts] = d
  const stations = [0]
  let length = 0,
    total = 0
  for (let i = 1; i < pts.length; i++) {
    length += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
    stations.push(length)
  }
  for (let i = 2; i < road.points.length; i += 2)
    total += Math.hypot(road.points[i] - road.points[i - 2], road.points[i + 1] - road.points[i - 1])
  return {
    first,
    last,
    width,
    total,
    layer,
    at(distance: number) {
      const pos = length * bound(distance / Math.max(0.001, total), 0, 1)
      let a = 0,
        b = pts.length - 1
      while (b - a > 1) {
        const mid = (a + b) >> 1
        if (stations[mid] < pos) a = mid
        else b = mid
      }
      return (
        pts[a][2] +
        ((pts[b][2] - pts[a][2]) * (pos - stations[a])) / Math.max(0.001, stations[b] - stations[a])
      )
    },
  }
}
