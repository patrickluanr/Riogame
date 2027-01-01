import type { Batch, XYZ } from './mesh'
import type { PropPart } from './packets'
import { at, closest, rng } from './roads'
import { walkWidth, waterfront, type Strip } from './surface'

type Height = (x: number, z: number) => number
type Clear = (x: number, z: number, r: number) => boolean
type Frame = (u: number, h: number, v: number) => XYZ
const ochres = [0x935420, 0xd79c34, 0x784127, 0xab4523, 0x92833d, 0xc57928, 0x795025, 0x6b762e]

// A creased midrib, raised margins and a turned tip. Vary the silhouette
// from narrow lanceolate leaves to the broad red leaves of an amendoeira.
export function fallenLeaf(b: Batch, x: number, y: number, z: number, a: number,
  radius: number, seed: number, color?: number) {
  const c = Math.cos(a), s = Math.sin(a)
  const start = b.p.length / 3, broad = (seed & 3) === 0
  const width = radius * (broad ? .58 : .26 + (seed % 13) * .012)
  const tint = color ?? ochres[seed % ochres.length]
  for (let j = 0; j < 4; j++) for (let i = -1; i <= 1; i++) {
    const t = j / 3
    const u = radius * (2 * t - 1)
    const v = width * i * (j === 0 ? .044 : j === 1 ? .8 : j === 2 ? 1 : broad ? .27 : .035)
    const fold = Math.abs(i) * (.048 + (seed % 11) * .008)
    const h = radius * (fold + (j === 3 ? .19 : j === 0 ? .051 : 0))
    b.point(x + u * c - v * s, y + h, z + u * s + v * c, tint, 91, t, i, seed % 17)
    if (j && i > -1) {
      const k = start + j * 3 + i + 1
      b.ix.push(k - 4, k - 1, k, k - 4, k, k - 3)
    }
  }
}

function paper(b: Batch, p: Frame, random: () => number, receipt: boolean) {
  const color = receipt ? 0xede9cf : [0xc14828, 0x316b96, 0x519052, 0xdba233][Math.floor(random()*4)]
  const l = .048 + random() * .068, w = receipt ? .033 : .061
  const start = b.p.length / 3
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
    const h = (i === 1 ? .017 : i === 3 ? .012 : 0) + random() * .009 + .005
    b.point(...p((i / 1.5 - 1) * l, h, (j - 1) * w), color, 92, i / 3, j / 2, receipt ? 0 : 1)
    if (i && j) {
      const k = start + i * 3 + j
      b.ix.push(k - 4, k - 1, k, k - 4, k, k - 3)
    }
  }
}

// Axial profiles of discarded drinks. The irregular cross-section flattens
// the rim and pinches the centre of the can. The bottle has a stepped neck.
function drink(b: Batch, p: Frame, random: () => number, bottle: boolean) {
  const tint = bottle ? 0x84a9a1 : [0xb83024, 0x2c7246, 0xe4b624][Math.floor(random()*3)]
  const start = b.p.length / 3
  const profile = bottle ? [0, .034, .035, .032, .035, .015, .014, 0] : [0, .031, .035, .026, .035, .031, 0]
  for (let j = 0; j < profile.length; j++) {
    const t = j / (profile.length - 1)
    for (let i = 0; i <= 8; i++) {
      const u = i * Math.PI * .25
      const r = profile[j] * (1 + .09 * Math.sin(u * 3 + j))
      const axis = (t - .5) * (bottle ? .268 : .143)
      b.point(...p(axis, .036 + r * Math.cos(u), r * Math.sin(u)), tint, 93, t, i / 8, +bottle)
      if (i && j) {
        const k = start + j * 9 + i
        b.ix.push(k - 10, k - 1, k, k - 10, k, k - 9)
      }
    }
  }
}

function sack(b: Batch, p: Frame, size: number, seed: number) {
  const start = b.p.length / 3
  const profile = [0, .84, 1, .87, .52, .12, .25, 0]
  const levels = [0, .08, .67, 1.22, 1.54, 1.76, 2.02, 1.98]
  for (let j = 0; j < profile.length; j++) for (let i = 0; i <= 12; i++) {
    const a = i * Math.PI / 6
    const r = profile[j] * size * (1 + .105 * Math.sin(5 * a + seed + j * .39))
    const h = size * (levels[j] + (j > 1 ? .053 * Math.cos(a * 3 + seed) : 0))
    b.point(...p(r * Math.cos(a) + h * .1, h, .89 * r * Math.sin(a)),
      seed % 5 ? 0x25272a : 0x33494b, 94, i / 12, j / 7, seed % 11)
    if (i && j) {
      const k = start + j * 13 + i
      b.ix.push(k - 14, k - 1, k, k - 14, k, k - 13)
    }
  }
}

export function streetLitter(b: Batch, segments: Strip[], parts: PropPart[], x: number, z: number,
  ground: Height, clear: Clear, crossing: Clear) {
  // Follow sidewalk grade and reject pieces straddling a kerb, driveway
  // lip or stair. Small loose items stay out of the solid collision map.
  function drop(u: number, v: number, seed: number, kind: number) {
    const random = rng(seed), h = ground(u, v)
    const size = .168 + .055 * random()
    const radius = kind === 4 ? size + .035 : .132
    if (h < .31 || !clear(u, v, radius)) return
    const a = random() * Math.PI * 2, c = Math.cos(a), s = Math.sin(a)
    const hx = ground(u + radius, v) - h, hz = ground(u, v + radius) - h
    if (Math.abs(hx) + Math.abs(hz) > radius * .29 ||
        Math.abs(ground(u - radius, v) - h + hx) > .018 ||
        Math.abs(ground(u, v - radius) - h + hz) > .018) return
    const p: Frame = (du, dy, dv) => {
      const dx = c * du - s * dv, dz = s * du + c * dv
      return [u + dx, h + dy + (hx * dx + hz * dz) / radius, v + dz]
    }
    if (kind === 4) sack(b, p, size, seed)
    else if (kind < 2) paper(b, p, random, kind === 0)
    else drink(b, p, random, kind === 3)
  }
  for (const part of parts) {
    if (part.kind !== 'trashBin' || (part.x - x) ** 2 + (part.z - z) ** 2 > 112 ** 2) continue
    const seed = Math.abs(Math.imul(Math.round(part.x * 10), 47819) ^ Math.imul(Math.round(part.z * 10), 8353))
    const random = rng(seed)
    if (random() < .28) continue
    const line = segments.find(s => {
      if (s.road.kind || s.road.tier < 1) return false
      const p = closest(s, part.x, part.z), gap = p.dist - s.road.width / 2
      return gap > 0 && gap < walkWidth(s, p.lateral) && p.t > 0 && p.t < 1
    })
    if (!line) continue
    const side = Math.sign(closest(line, part.x, part.z).lateral)
    const q = walkWidth(line, side)
    const bags = q > 1.66 && random() < .36
    for (let j = 0; j < 4; j++) {
      const d = (j % 2 ? 1 : -1) * (.71 + .44 * random() + (j >= 2 ? .76 : 0))
      const off = (line.road.width / 2 + .4 + random() * .25) * side
      const along = (part.x-line.a)*line.dx + (part.z-line.b)*line.dz + d
      if (along < .34 || along > line.length - .34) continue
      const [u, v] = at(line, along, off)
      if (crossing(u, v, line.road.width / 2 + 3)) continue
      drop(u, v, seed + j * 137, bags && j === 0 ? 4 : Math.floor(random() * 4))
    }
  }
  for (const s of segments) {
    if (s.road.kind || s.road.tier < 1 || s.road.tier > 4) continue
    for (let i = Math.ceil((s.offset - 3.7) / 13); i * 13 + 3.7 < s.offset + s.length; i++) {
      const d = i * 13 + 3.7 - s.offset
      if (d < .44 || d > s.length - .44) continue
      const seed = Math.abs(Math.imul(s.road.id, 76231) ^ Math.imul(i + 541, 68917))
      const random = rng(seed), side = random() < .5 ? -1 : 1
      if (walkWidth(s, side) < 1.12 || (side < 0 && waterfront(s))) continue
      const w = s.road.width / 2
      const [u, v] = at(s, d, (w + .36) * side)
      if ((u - x)**2 + (v - z)**2 > 108**2 || crossing(u, v, w + 3)) continue
      if (random() < .42) drop(u, v, seed, Math.floor(random() * 4))
      if (random() < .53) continue
      // Wind rows of dry leaves gather at the kerb, in the gutter and at
      // tree pits. Keep successive drifts tied to the OSM way station.
      for (let j = 0; j < 9; j++) {
        const station = d + (random() - .5) * 2.8
        const offset = random() < .34 ? -.096 - random() * .18 : .135 + random() ** 2 * .38
        const [a, c] = at(s, station, (w + offset) * side)
        if (station < .1 || station > s.length - .1 || !clear(a, c, .054)) continue
        const y = ground(a, c)
        if (y > .27 && Math.abs(ground(a + .08, c) - y) + Math.abs(ground(a, c + .08) - y) < .022)
          fallenLeaf(b, a, y + .012, c, Math.atan2(s.dz, s.dx) + random() * 2 - 1,
            .038 + .067 * random(), seed + 73 * j)
      }
    }
  }
}
