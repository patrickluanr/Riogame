// OSM marks a fall, not the shape of each ledge. Infer the direction from
// the local grade and build the lip, wet granite and drop in that frame.
import { Studio, tau } from './rioForms'
import { type Batch, type XYZ } from './mesh'
import { rng } from './roads'
import { rosette } from './pracas'

type Terrain = (x: number, z: number) => number
type Clear = (x: number, z: number, r: number) => boolean
function granite(f: Studio, x: number, y: number, z: number, w: number, h: number, d: number, seed: number) {
  const n = 13,
    r = rng(seed)
  for (let j = 0; j <= 7; j++) {
    const t = Math.PI * (j / 7 - 0.5),
      lean = Math.sin(t) * 0.23
    for (let i = 0; i < n; i++) {
      const a = (i * tau) / n,
        k = (0.83 + 0.22 * r()) * Math.cos(t) ** 0.73
      f.b.point(
        ...f.at(
          x + w * (lean + k * Math.cos(a)),
          y + h * Math.sin(t) * (0.84 + 0.21 * r()),
          z + d * k * Math.sin(a),
        ),
        0x625f54,
        99,
      )
    }
    if (j) f.join(n)
  }
}

export function cascade(b: Batch, x: number, z: number, ground: Terrain, clear: Clear) {
  const dx = ground(x - 4, z) - ground(x + 4, z),
    dz = ground(x, z - 4) - ground(x, z + 4)
  const y = ground(x, z)
  if (y < 1 || !clear(x, z, 1.42)) return false
  const f = new Studio(b, [x, y, z], Math.atan2(dx, -dz))
  const seed = Math.round(127 * x + 361 * z),
    r = rng(seed)
  const level = (u: number, v: number) => {
    const [a, , c] = f.at(u, 0, v)
    return ground(a, c) - y
  }
  const lip = Math.max(1.8, level(0, -2.7) + 1.13)
  const foot = level(0, 2.3)
  for (let j = 0; j < 3; j++)
    for (let k = -2; k <= 2; k++) {
      const u = k * 1.32 + 0.32 * r(),
        v = -2.03 + j * 0.97
      const [a, , c] = f.at(u, 0, v)
      if (!clear(a, c, 1)) continue
      const top = lip - (j === 0 ? 0.02 : j === 1 ? 0.41 : 0.78) * (lip - foot) + 0.43 * r()
      const base = level(u, v) - 1.34
      granite(
        f,
        u,
        (base + top) / 2,
        v,
        1.23,
        Math.max(0.54, (top - base) * 0.58),
        1.24,
        seed + 17323 * (k + j * 5),
      )
      if (Math.abs(k) === 2) rosette(b, ...f.at(u, top - 0.22, v), 1.2, seed + k + j, 1)
    }
  // A sloping bed of stepped boulders splits the stream before the lip.
  for (let j = 0; j < 25; j++) {
    const side = j % 2 === 0 ? 1 : -1
    const u = side * (1.12 + r() * 1.32),
      v = -2.54 + r() * 5.89
    const [a, , c] = f.at(u, 0, v)
    if (!clear(a, c, 0.73)) continue
    const top = lip - (lip - foot) * Math.min(1, Math.max(0, (v + 1.84) / 4.17)) + 0.64 * r()
    const base = level(u, v) - 0.32
    granite(
      f,
      u,
      (top + base) * 0.5,
      v,
      0.52 + 0.42 * r(),
      Math.max(0.39, (top - base) * 0.65),
      0.53 + 0.49 * r(),
      seed + j * 653,
    )
    if (j % 4 === 0) rosette(b, ...f.at(u, top - 0.13, v), 0.72, seed - j, 1)
  }
  // Narrow ribbons accelerate separately. The stream fans out over a
  // second ledge and rejoins the local grade at the toe of the cascade.
  for (let j = 0; j < 23; j++) {
    const u = (j - 11) * 0.091 + 0.051 * r(),
      wide = 0.027 + 0.098 * r()
    const skew = 0.53 * (r() - 0.5),
      drop = 0.36 + r() * 0.2,
      split = u < 0.21 ? -0.14 : 0.19
    const startV = -2.37 + 0.34 * r(),
      endV = 2.64 + 0.73 * r()
    const head = lip + 0.133 + 0.107 * r() + 0.11 * Math.sin(5 * u)
    const curve = (t: number) => {
      const v = startV + (endV - startV) * t
      const k = Math.min(1, t / drop),
        s = Math.max(0, (t - drop) / (1 - drop))
      const dx = u * (0.68 + 0.63 * t) + split * Math.sin(Math.PI * t) + skew * t + 0.027 * Math.sin(t * 16 + j)
      const h = head - (head - foot) * (0.36 * k * k + 0.64 * s * (0.27 + 1.09 * s))
      const width = wide * (1 - 0.45 * k + 0.51 * s + 0.23 * r())
      const y = Math.max(level(dx, v) + 0.047 + 0.046 * r(), h + 0.044 * r())
      return [f.at(dx - width, y, v), f.at(dx + width, y + 0.021 * r(), v)] as const
    }
    let [a, c] = curve(0)
    for (let i = 1; i <= 25; i++) {
      const [l, m] = curve(i / 25)
      const start = b.p.length / 3
      for (const [p, s, t] of [
        [a, 0, i - 1],
        [c, 1, i - 1],
        [m, 1, i],
        [l, 0, i],
      ] as const)
        b.point(...p, 0xc4d7d9, 98, j * 0.439 + s * 0.18, t * 0.182, t / 25)
      b.ix.push(start, start + 1, start + 2, start, start + 2, start + 3)
      a = l
      c = m
    }
    const v = 2.46 + r() * 1.27
    granite(
      f,
      u * 1.72,
      level(u * 1.72, v) - 0.117,
      v,
      0.22 + r() * 0.23,
      0.12 + r() * 0.24,
      0.19 + r() * 0.34,
      j * 8239,
    )
  }
  // Whitewater around the impact rocks. Each droplet follows a short arc
  // in the vertex shader, with no particle simulation or extra render pass.
  for (let j = 0; j < 235; j++) {
    const u = (r() - 0.5) * 2.74,
      v = 2.15 + r() * 0.52
    const y = level(u, v) + 0.086
    const rad = 0.006 + r() * 0.021,
      dx = r() - 0.5,
      dz = r() - 0.5,
      phase = r()
    const i = b.p.length / 3
    for (const [x, h, z] of [
      [0, rad * 1.53, 0],
      [rad, 0, 0],
      [-rad, 0, rad],
      [0, -rad, -rad],
    ]) {
      b.point(...f.at(u + x, y + h, v + z), 0xd7eff0, 108, dx, dz, phase)
    }
    b.ix.push(i, i + 1, i + 2, i + 2, i + 1, i + 3, i + 3, i + 2, i, i + 3, i, i + 1)
  }
  return true
}

// Root on the actual trunk. Hang lianas back towards it, leaving trails
// completely open. Forest-only logs and boulders have clearance and grade tests.
export function forestFloor(
  b: Batch,
  px: number,
  h: number,
  pz: number,
  size: number,
  ground: Terrain,
  clear: Clear,
) {
  const seed = Math.imul(Math.round(px * 10), 31781) ^ Math.imul(Math.round(pz * 10), 63821)
  const random = rng(seed),
    a = random() * tau
  const f = new Studio(b, [px, h, pz], a)
  if (size > 0.9 && random() < 0.68) {
    for (let j = 0; j < 3; j++) {
      const path: XYZ[] = []
      for (let i = 0; i <= 12; i++) {
        const t = i / 12
        const reach = Math.sin(t * Math.PI) * (0.58 + j * 0.28)
        const p: XYZ = [
          reach * Math.cos(j * 2.3 + t),
          size * (3.63 - 2.47 * t + 0.14 * Math.cos(t * 9 + j)),
          reach * Math.sin(j * 2.3 + t),
        ]
        path.push(p)
        if (i === 6 || i === 9) rosette(b, ...f.at(...p), 0.27, seed + i + j, 1)
      }
      f.pipe(path, 0.014 + j * 0.005, 0x485130, 5)
    }
    rosette(b, ...f.at(0.13, 1.62 * size, 0.093), 0.66, seed, 0)
  }
  const [x, , z] = f.at(1.94, 0, 0)
  if (!clear(x, z, 1.34)) return
  const base = ground(x, z)
  const rock = new Studio(b, [x, base, z], a + 1.19)
  if (seed & 1) {
    granite(rock, 0, -0.19, 0, 0.51 + random() * 0.54, 0.56 + random() * 0.59, 0.64, seed)
    granite(rock, 0.53, -0.11, 0.48, 0.48, 0.44, 0.47, seed + 39)
    rosette(b, ...rock.at(0.62, 0.06, 0.13), 0.64, seed, 1)
  } else {
    const path: XYZ[] = []
    for (let i = 0; i < 6; i++) {
      const u = i * 0.418 - 1.05,
        v = 0.088 * Math.sin(i * 1.4)
      const [tx, , tz] = rock.at(u, 0, v),
        y = ground(tx, tz) - base
      if (Math.abs(y) > 0.36 || !clear(tx, tz, 0.33)) return
      path.push([u, y + 0.111, v])
    }
    rock.pipe(path, [0.184, 0.172, 0.169, 0.154, 0.142, 0.123], 0x513926, 11)
    for (const k of [0, 5]) rock.oval(...path[k], 0.052, k ? 0.11 : 0.172, k ? 0.11 : 0.172, 0xb8925b)
    rock.pipe([path[3], [0.29, 0.37, 0.27], [0.39, 0.46, 0.49]], [0.082, 0.056, 0.027], 0x685436)
    rosette(b, ...path[1], 0.49, seed, 2)
  }
}
