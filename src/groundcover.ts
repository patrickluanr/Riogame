// OSM surface samples are centred on even projected metres. Only the
// local 256 m window crosses the worker boundary, never an 8 km sheet.
import { readView } from './data'
import { closest, rng } from './roads'
import { walkWidth, type Bucket, type Strip } from './surface'
import { rosette } from './pracas'
import type { Batch } from './mesh'

export type GroundCover = { x: number; z: number; pixels: Uint8Array }
export const side = 128

export async function loadCover(x: number, z: number): Promise<GroundCover> {
  const left = Math.round(x / 2) * 2 - side
  const top = Math.round(z / 2) * 2 - side
  const pixels = new Uint8Array(side * side)
  const jobs: Promise<void>[] = []
  for (let j = Math.floor((top + 24000) / 8000); j * 8000 - 24000 < top + side * 2; j++)
    for (let i = Math.floor((left + 40000) / 8000); i * 8000 - 40000 < left + side * 2; i++) {
      if (i < 0 || i >= 10 || j < 0 || j >= 6) continue
      const dx = (left + 40000 - i * 8000) / 2
      const dz = (top + 24000 - j * 8000) / 2
      jobs.push(readView('data/groundcover/' + (j * 10 + i) + '.bin').then(buf => {
        const packed = new Uint8Array(buf)
        for (let v = Math.max(0, -dz); v < Math.min(side, 4000 - dz); v++) {
          const row = (v + dz) * 1000
          for (let u = Math.max(0, -dx); u < Math.min(side, 4000 - dx); u++) {
            const k = dx + u
            pixels[v * side + u] = ((packed[row + (k >> 2)] >> ((k & 3) * 2)) & 3) * 85
          }
        }
      }).catch(() => undefined))
    }
  await Promise.all(jobs)
  return { x: left, z: top, pixels }
}

export function plantCover(cover: GroundCover, b: Batch, index: Bucket<Strip>,
  terrain: (x: number, z: number) => number,
  clear: (x: number, z: number, r: number) => boolean) {
  const { pixels } = cover
  for (let i = 0; i < pixels.length; i++) {
    if (!pixels[i]) continue
    const x = cover.x + (i % side) * 2, z = cover.z + (i >> 7) * 2
    const h = terrain(x, z)
    if (h < .43 || !clear(x, z, .86)) {
      pixels[i] = 0
      continue
    }
    for (const s of index.near(x, z)) {
      if (s.road.kind < 0) continue
      const p = closest(s, x, z)
      if (p.dist < s.road.width * .5 + walkWidth(s, p.lateral) + 1.44) {
        pixels[i] = 0
        break
      }
    }
    // Clusters of broad leaves in rough understory. Keep lawns open.
    if (pixels[i] < 170) continue
    const seed = Math.imul(x, 73856093) ^ Math.imul(z, 19349663)
    const random = rng(seed)
    const colony = Math.sin(x * .19 + z * .08) + Math.cos(z * .31 - x * .07)
    if (random() > (pixels[i] === 255 ? .065 : .029) * Math.max(0, colony)) continue
    const size = .38 + .38 * random()
    rosette(b, x, h - .075, z, size, seed, (seed >>> 6) % 3)
    if (random() < .62) rosette(b, x + .32, terrain(x + .32, z + .2) - .048, z + .2, size * .58, seed + 41, 2)
  }
}
