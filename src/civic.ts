// Reconstructed exteriors in the surveyed local frames of landmarkSites.
// Base batches carry silhouettes. Grilles, mouldings and railings are near-only.
import type { Batch, XYZ } from './mesh'
import { civic } from './landmarkSites'

const stone = 0xe4d6b9,
  cream = 0xf4ead2,
  granite = 0x85796b,
  iron = 0x344043
const bronze = 0x526f62,
  gold = 0xeab950,
  copper = 0x59968c,
  pane = 0x28424a
const tau = Math.PI * 2

function column(b: Batch, d: Batch, x: number, y: number, z: number, h: number, r: number, c = cream) {
  b.bar([x, y, z], [x, y + h, z], r, c)
  for (const top of [0, 1]) {
    const t = y + h * top
    b.box(x, t, z, 2.86 * r, 0.68 * r, 2.86 * r, c)
    d.box(x, t + (top ? -0.63 : 0.63) * r, z, 2.4 * r, 0.42 * r, 2.4 * r, stone)
  }
}
// Surfaces of revolution with raised seams. A profile can include a
// cylindrical drum and a lantern as well as the dome itself.
function crown(
  b: Batch,
  d: Batch,
  x: number,
  z: number,
  profile: [number, number][],
  c: number,
  ribs: number,
  n = 24,
) {
  function at(j: number, i: number, extra = 0): XYZ {
    const [y, r] = profile[j],
      a = (tau * i) / n
    return [x + (r + extra) * Math.cos(a), y, z + (r + extra) * Math.sin(a)]
  }
  for (let j = 1; j < profile.length; j++) {
    for (let i = 0; i < n; i++) {
      b.quad(at(j - 1, i), at(j - 1, i + 1), at(j, i + 1), at(j, i), c, 80)
      if (i % 2 === 0) d.bar(at(j - 1, i, 0.045), at(j, i, 0.045), 0.115, ribs, 3, false)
    }
  }
  const [y, r] = profile[profile.length - 1]
  b.bar([x, y - 0.14, z], [x, y + 0.12, z], r * 1.02, ribs, 3)
}
function pediment(b: Batch, d: Batch, x: number, y: number, z: number, w: number, h: number) {
  const a: XYZ = [x - w / 2, y, z],
    m: XYZ = [x, y + h, z],
    e: XYZ = [x + w / 2, y, z]
  const i = b.p.length / 3
  for (const p of [a, m, e]) b.point(...p, stone, 0)
  b.ix.push(i, i + 1, i + 2)
  for (const p of [a, e]) b.bar(p, m, 0.52, cream, 0, false)
  b.box(x, y, z, w + 0.7, 0.68, 1.1, cream)
  d.sphere(x, y + h * 0.38, z + 0.08, h * 0.32, h * 0.32, 0.18, granite)
  for (const s of [-1, 1])
    for (let j = 0; j < 4; j++)
      d.sphere(x + s * (h * 0.48 + j * 0.98), y + 0.63, z + 0.09, 0.66, 0.54 - j * 0.08, 0.21, cream)
}
// Ground-level dado, upper-storey rhythm and projecting stone cornice.
// Place windows on all elevations so oblique and aerial views stay legible.
function wing(
  b: Batch,
  d: Batch,
  x: number,
  z: number,
  w: number,
  l: number,
  h: number,
  c: number,
  levels = 3,
) {
  b.box(x, h / 2 - 0.95, z, w, h + 1.9, l, c)
  b.box(x, 1.44, z, w + 0.16, 4.86, l + 0.16, granite)
  b.box(x, h, z, w + 0.85, 0.65, l + 0.85, cream)
  b.box(x, h + 0.42, z, w - 0.48, 0.33, l - 0.48, 0x75695a)
  const step = (h - 4) / levels
  for (let j = 0; j < levels; j++) {
    const y = 4 + step * j
    d.box(x, y, z, w + 0.48, 0.32, l + 0.48, stone)
  }
  for (const side of [-1, 1])
    for (const horizontal of [true, false]) {
      const span = horizontal ? w : l,
        count = Math.max(2, Math.round(span / 4.2))
      const box = (
        u: number,
        y: number,
        depth: number,
        width: number,
        height: number,
        t: number,
        col: number,
        k = 0,
      ) => {
        const offset = side * ((horizontal ? l : w) / 2 + depth)
        d.box(
          x + (horizontal ? u : offset),
          y,
          z + (horizontal ? offset : u),
          horizontal ? width : t,
          height,
          horizontal ? t : width,
          col,
          0,
          k,
        )
      }
      for (let i = 0; i < count; i++) {
        const u = span * ((i + 0.5) / count - 0.5)
        for (let j = -1; j < levels; j++) {
          const y = j < 0 ? 2.05 : 4 + step * (j + 0.49),
            ht = j < 0 ? 2.55 : step * 0.66
          box(u, y, 0.11, 1.95, ht, 0.14, pane, 78)
          if (j >= 0) {
            box(u, y - ht / 2, 0.23, 2.45, 0.23, 0.42, cream)
            box(u, y + ht / 2, 0.21, 2.3, 0.25, 0.38, stone)
          }
        }
      }
    }
}
function steps(b: Batch, x: number, z: number, w: number, count: number) {
  for (let i = 0; i < count; i++) {
    const h = 0.17 * (count - i)
    b.box(x, h / 2 - 0.52, z + 0.36 * i, w, h + 1.04, 0.38, granite)
  }
}
function eagle(b: Batch, x: number, y: number, z: number, size: number, c: number) {
  b.sphere(x, y, z, 0.26 * size, 0.57 * size, 0.26 * size, c, 3)
  b.sphere(x, y + 0.48 * size, z + 0.13 * size, 0.23 * size, 0.23 * size, 0.23 * size, c, 3)
  for (const s of [-1, 1])
    for (let i = 0; i < 4; i++)
      b.bar(
        [x, y - 0.09 * size, z],
        [x + s * size * (0.8 + i * 0.16), y + size * (0.24 + i * 0.24), z - 0.17 * size],
        0.19 * size,
        c,
        3,
        false,
      )
}

function arch(d: Batch, x: number, y: number, z: number, r: number, c: number) {
  const at = (i: number): XYZ => [
    x + r * Math.cos((i * Math.PI) / 10),
    y + r * Math.sin((i * Math.PI) / 10),
    z,
  ]
  for (let i = 0; i < 10; i++) d.bar(at(i), at(i + 1), 0.27, c, 0, false)
  d.box(x, y + r, z, 0.4, 0.55, 0.4, cream)
}

function candelaria(b: Batch, d: Batch) {
  const lime = 0xeee7d4
  wing(b, d, 0, -1, 36, 70, 12, lime, 2)
  b.box(0, 15.8, 4, 18.7, 14, 59, stone)
  b.box(0, 16, -5, 42, 14, 17, lime)
  for (const s of [-1, 1]) {
    b.box(s * 4.8, 24, 5, 10.35, 0.55, 58, 0x91523e, 0, 0, 0, -s * 0.29)
    const x = s * 14.1
    b.box(x, 14.4, 30.7, 8.4, 31.5, 8.5, lime)
    for (const y of [10, 19.5, 23.5, 30.3, 31.4]) b.box(x, y, 30.7, 9.2, 0.61, 9.3, granite)
    for (const side of [-1, 1]) {
      for (const a of [-3.45, 3.45]) d.box(x + a, 15, 30.7 + side * 4.3, 0.74, 30, 0.46, granite)
      d.box(x, 26.7, 30.7 + side * 4.34, 2.6, 4.4, 0.22, iron)
      d.box(x + side * 4.3, 26.7, 30.7, 0.28, 4.4, 2.6, iron)
    }
    for (const y of [4.3, 14.4]) {
      d.box(x, y, 35.02, 3.48, 5.46, 0.31, granite)
      d.box(x, y, 35.21, 2.79, 4.94, 0.18, y < 10 ? 0x493326 : pane, 0, y < 10 ? 0 : 78)
      arch(d, x, y + 2.49, 35.22, 1.64, granite)
      d.box(x + s * 4.31, y, 30.7, 0.27, 4.96, 2.86, pane, 0, 78)
    }
    arch(d, x, 28.83, 35, 1.41, granite)
    d.bar([x, 21.5, 34.92], [x, 21.5, 35.06], 1.65, granite)
    d.bar([x, 21.5, 35], [x, 21.5, 35.36], 1.35, cream)
    d.box(x, 21.97, 35.4, 0.13, 1, 0.12, iron)
    d.box(x + 0.36, 21.5, 35.4, 0.85, 0.12, 0.12, iron)
    crown(
      b,
      d,
      x,
      30.7,
      [
        [31.6, 4.1],
        [34, 3.4],
        [35, 2.1],
        [36.8, 1.35],
        [39, 0.19],
      ],
      bronze,
      stone,
      12,
    )
    b.box(x, 40, 30.7, 0.21, 2.5, 0.21, bronze)
    b.box(x, 40.3, 30.7, 1.43, 0.18, 0.18, bronze)
  }
  b.box(0, 9.5, 34.3, 20, 20, 1.5, lime)
  for (const x of [-9, -4, 4, 9]) column(b, d, x, 0.72, 35.3, 18.9, 0.55, granite)
  for (const x of [-6.5, 0, 6.5])
    for (const y of [4.2, 14]) {
      d.box(x, y, 35.2, x === 0 ? 4.6 : 3.1, 6, 0.31, granite)
      d.box(x, y, 35.4, x === 0 ? 3.73 : 2.45, 5.4, 0.19, y < 10 ? 0x4c372a : pane, 0, y < 10 ? 0 : 78)
    }
  b.box(0, 9.69, 35.38, 20, 0.64, 1.28, granite)
  for (const x of [-6.5, 0, 6.5]) arch(d, x, 7.13, 35.55, x === 0 ? 2.1 : 1.53, granite)
  b.box(0, 26, 35.35, 0.26, 3.57, 0.28, bronze)
  b.box(0, 26.65, 35.35, 1.89, 0.21, 0.25, bronze)
  pediment(b, d, 0, 19.7, 35.35, 20, 5)
  crown(
    b,
    d,
    0,
    -5,
    [
      [22, 10.8],
      [23.2, 11],
      [23.4, 9.7],
      [31, 9.7],
      [31.6, 10.38],
    ],
    stone,
    cream,
  )
  for (let i = 0; i < 16; i++) {
    const a = (i * tau) / 16
    d.box(Math.sin(a) * 9.68, 27.2, -5 + Math.cos(a) * 9.68, 1.56, 5, 0.26, pane, a, 78)
  }
  crown(
    b,
    d,
    0,
    -5,
    [
      [31.6, 10.33],
      [35, 9.8],
      [39, 7.84],
      [42, 4.55],
      [43, 1.7],
      [46, 1.32],
      [47, 0.28],
    ],
    0x9ab3a3,
    cream,
    32,
  )
  b.box(0, 48, -5, 0.23, 2.55, 0.23, bronze)
  b.box(0, 48.4, -5, 1.46, 0.2, 0.2, bronze)
}
function theatre(b: Batch, d: Batch) {
  wing(b, d, 5, -23, 59, 30, 20, stone)
  wing(b, d, 6, 3.7, 45, 23.4, 19.8, cream)
  wing(b, d, 7, 24, 37, 17.5, 20.2, stone)
  b.box(6, 25, -21, 31, 11, 26, 0xbcb49c)
  b.box(6, 30.9, -21, 32, 0.97, 27, copper)
  crown(
    b,
    d,
    6,
    1,
    [
      [19.9, 13.6],
      [23, 13.1],
      [28, 10.5],
      [31, 6.4],
      [32.3, 2.6],
    ],
    copper,
    gold,
    32,
  )
  eagle(b, 6, 33.7, 1, 2.85, gold)
  steps(b, 7, 36.1, 22, 12)
  b.box(7, 11, 34, 20, 18, 3, 0x665548)
  for (const x of [-1, 3, 7, 11, 15]) {
    column(b, d, x, 2, 36, 17.8, 0.69)
    d.box(x, 19, 36, 1.65, 0.82, 1.66, gold, 0, 3)
  }
  for (const x of [1, 5, 9, 13]) d.box(x, 10, 35.65, 3.4, 13, 0.21, pane, 0, 78)
  b.box(7, 20.2, 36, 23, 1.37, 3, cream)
  pediment(b, d, 7, 21, 36.4, 22, 3.3)
  for (const x of [-6.5, 20.5]) {
    crown(
      b,
      d,
      x,
      33,
      [
        [0, 6.2],
        [6, 6.2],
        [6.4, 5.8],
        [18.9, 5.8],
        [19.2, 6.34],
        [20.6, 6.34],
      ],
      granite,
      stone,
      20,
    )
    crown(
      b,
      d,
      x,
      33,
      [
        [20.6, 6.3],
        [23, 5.75],
        [26, 4.37],
        [27.3, 2.5],
        [27.9, 0.8],
      ],
      copper,
      gold,
      20,
    )
    for (let i = -3; i <= 3; i++) {
      const a = (i * Math.PI) / 7
      d.box(x + 6.14 * Math.sin(a), 2.62, 33 + 6.14 * Math.cos(a), 1.9, 4.8, 0.28, pane, a, 78)
    }
    for (const y of [6.72, 18.62, 20.56]) {
      const at = (j: number): XYZ => [
        x + 6.43 * Math.sin((tau * j) / 24),
        y,
        33 + 6.43 * Math.cos((tau * j) / 24),
      ]
      for (let i = -6; i < 6; i++) d.bar(at(i), at(i + 1), 0.27, gold, 3, false)
    }
    b.sphere(x, 28.5, 33, 0.7, 0.94, 0.7, gold, 3)
    for (let i = -4; i <= 4; i++) {
      const a = (i * Math.PI) / 8
      column(b, d, x + 5.93 * Math.sin(a), 6.5, 33 + 5.93 * Math.cos(a), 12.5, 0.39)
      if (i < 4)
        d.box(
          x + 5.82 * Math.sin(a + 0.196),
          12.5,
          33 + 5.82 * Math.cos(a + 0.196),
          1.91,
          10,
          0.28,
          pane,
          a + 0.196,
          78,
        )
    }
  }
  for (const x of [1, 5, 9, 13]) arch(d, x, 16.4, 36.13, 1.88, gold)
  for (let j = 0; j < 31; j++) d.box(-3 + j * 0.67, 22, 37, 0.24, 1.68, 0.24, cream)
  d.box(7, 22.9, 37, 21, 0.24, 0.4, gold, 0, 3)
}

function petrobras(b: Batch, d: Batch) {
  // EDISE. Four service cores flank alternating recessed office modules.
  const concrete = 0xaaa79b,
    shade = 0x505653
  b.box(0, 1, 0, 74, 8, 74, concrete, 0, 24)
  b.box(0, 6.1, 0, 63, 4.5, 63, pane, 0, 79)
  b.box(0, 54, 0, 43, 100, 43, shade)
  for (const s of [-1, 1])
    for (const t of [-1, 1]) {
      b.box(s * 26, 54, t * 26, 19, 98, 19, concrete)
      b.box(s * 26, 105, t * 26, 13, 6.76, 13, granite)
      for (const q of [-1, 1]) {
        b.box(s * (26 + q * 8), 54, t * 35.7, 2.1, 97, 1.2, stone)
        b.box(s * 35.7, 54, t * (26 + q * 8), 1.2, 97, 2.1, stone)
      }
    }
  for (let face = 0; face < 4; face++) {
    const a = (face * Math.PI) / 2
    const box = (
      batch: Batch,
      u: number,
      y: number,
      v: number,
      w: number,
      h: number,
      l: number,
      c: number,
      k = 0,
    ) => batch.box(u * Math.cos(a) + v * Math.sin(a), y, v * Math.cos(a) - u * Math.sin(a), w, h, l, c, a, k)
    for (let j = 0; j < 6; j++) {
      const y = 8 + j * 15.65
      const cut = (j + face) % 3
      for (const s of [-1, 1]) {
        const inset = cut === (s < 0 ? 0 : 1),
          z = inset ? 24 : 36.6
        box(b, s * 8.25, y + 7.86, (z + 20) / 2, 16.47, 15.45, z - 20, pane, 79)
        box(b, s * 8.25, y, 29, 16.55, 0.84, 16.8, concrete)
        box(b, s * 8.25, y + 15.15, z, 16.4, 0.97, 1.04, concrete)
        for (let k = 1; k < 4; k++) box(d, s * 8.25, y + 3.88 * k, z + 0.12, 16.47, 0.37, 0.83, shade)
        for (let k = 0; k < 8; k++) box(d, s * (k * 2 + 1), y + 7.73, z + 0.27, 0.32, 14.32, 0.89, concrete)
        if (inset) {
          box(b, s * 8.25, y + 0.83, 35.8, 15.9, 1.04, 2.4, concrete)
          for (let k = 0; k < 8; k++) {
            const u = s * (1 + k * 2)
            d.sphere(
              u * Math.cos(a) + 35.4 * Math.sin(a),
              y + 1.77 + 0.5 * Math.sin(2 * k),
              35.4 * Math.cos(a) - u * Math.sin(a),
              1.77,
              1.22,
              1.64,
              k % 2 ? 0x496c42 : 0x638346,
            )
          }
        }
      }
      for (const u of [-26, 26]) box(b, u, y + 7.6, 35.56, 12, 12.6, 0.27, shade, 79)
    }
  }
  b.box(0, 102.6, 0, 74, 1.58, 74, concrete)
}
function catete(b: Batch, d: Batch) {
  wing(b, d, 0, 1.65, 26, 29, 18.36, 0xf1e8d5, 2)
  b.box(-0.5, 7, -14.44, 15, 16, 3.6, stone)
  b.box(0, 2, 16.22, 6, 6, 0.65, granite)
  d.box(0, 2.35, 16.64, 3.53, 4.84, 0.31, 0x493a2b)
  b.box(0, 5.39, 16.48, 7, 1.14, 1.77, cream)
  for (const s of [-1, 1]) {
    for (const x of [3.22, 11.8]) column(b, d, x * s, 5.6, 16.38, 11.75, 0.38)
    if (s > 0)
      for (const y of [6, 13]) {
        d.box(0, y, 16.73, 24, 0.27, 1.06, granite)
        d.box(0, y + 1, 17.24, 24, 0.085, 0.1, iron)
        for (let j = -36; j <= 36; j++) d.box(j / 3, y + 0.5, 17.24, 0.054, 1, 0.075, iron)
      }
    for (let j = -2; j <= 2; j++) eagle(b, 5.63 * j, 19.52, s * 14.17 + 1.65, 0.84, iron)
  }
  b.box(0, 19.2, 0, 8, 2, 7, 0x89938e)
  b.box(7, 20, -6, 3, 5, 3, stone)
  b.box(7, 22.55, -6, 3.45, 0.31, 3.45, granite)
}

function capanema(b: Batch, d: Batch) {
  const wall = 0xeee9d9
  b.box(21, 5.12, 1, 24, 12.4, 96, wall)
  b.box(21, 11.63, 1, 24.86, 0.68, 96.5, cream)
  b.box(21, 6, 49.12, 22, 8, 0.33, pane, 0, 79)
  b.box(8.88, 5, 23, 0.38, 9, 45, 0x487795, 0, 81)
  b.box(-8.5, 4.1, -9.5, 11, 10.6, 11, 0x416c94, 0, 81)
  for (const x of [-31, -24, -17, -10, -3, 4])
    for (const z of [-16, -2]) b.bar([x, -1, z], [x, 10.6, z], 0.59, cream)
  b.box(0, 41.9, -9, 67, 63.8, 19.8, 0x386171, 0, 79)
  for (const s of [-1, 1]) b.box(33.4 * s, 41.8, -9, 1.28, 64.5, 21, wall)
  for (let j = 0; j <= 14; j++) {
    const y = 10.3 + 4.51 * j
    b.box(0, y, -19.52, 66, 0.37, 2.1, wall)
    d.box(0, y, 0.94, 66, 0.15, 0.27, iron)
    if (j < 14)
      for (let k = 0; k < 3; k++)
        d.box(0, y + 0.87 + 1.26 * k, -19.93, 65.75, 0.15, 1.26, 0x829da6, 0, 3, 0.42)
  }
  for (let j = -15; j <= 15; j++) {
    b.box(j * 2.16, 41.8, -19.47, 0.22, 63.45, 2.25, wall)
    d.box(j * 2.16, 41.8, 1.06, 0.11, 63, 0.27, iron)
  }
  b.box(0, 74, -9, 68, 0.94, 21, cream)
  for (const x of [-24, 22]) b.bar([x, 74, -14], [x, 82.15, -14], 4.08, wall)
  b.box(0, 75.4, -9, 46, 2.64, 8, stone)
  for (let i = 0; i < 12; i++)
    d.sphere(14 + 3 * Math.sin(i), 12.3, i * 2.65 + 10, 2.65, 1.17, 2.86, i % 2 ? 0x5f8542 : 0x466734)
}

function library(b: Batch, d: Batch) {
  wing(b, d, 0, 10, 85, 26, 24.2, 0xe2ccaa)
  wing(b, d, 0, -15.52, 28, 24.95, 23.4, stone)
  for (const x of [-40, 40]) {
    for (const z of [0, 21]) {
      crown(
        b,
        d,
        x,
        z,
        [
          [-1, 4.2],
          [23.9, 4.2],
          [24.5, 4.58],
          [25.4, 4.15],
        ],
        stone,
        cream,
        16,
      )
      for (const y of [7, 14, 20])
        for (let i = 0; i < 8; i++) {
          const a = (i * tau) / 8
          d.box(x + 4.1 * Math.sin(a), y, z + 4.1 * Math.cos(a), 1.3, 3, 0.23, pane, a, 78)
        }
    }
  }
  for (const s of [-1, 1]) {
    b.box(0, 25.7, 10 + s * 6.5, 77, 0.41, 13.52, 0x925a42, 0, 0, s * 0.19)
    b.box(s * 6.86, 25, -15, 14, 0.39, 25, 0x995d43, 0, 0, 0, -s * 0.21)
  }
  b.box(0, 28.1, 10, 18, 6, 17, stone)
  // The library has a square, bell-shaped copper roof.
  for (const [y, r, t, h] of [
    [31, 9, 7.8, 3],
    [34, 7.8, 6, 2],
    [36, 6, 2, 2.8],
  ])
    for (let j = 0; j < 4; j++) {
      const p = (i: number, a: number, l: number): XYZ => [
        Math.sign(Math.cos((i * tau) / 4 + 0.785)) * a,
        l,
        10 + Math.sign(Math.sin((i * tau) / 4 + 0.785)) * a,
      ]
      b.quad(p(j, r, y), p(j + 1, r, y), p(j + 1, t, y + h), p(j, t, y + h), copper, 80)
    }
  b.box(0, 38.92, 10, 4.35, 0.45, 4.35, bronze)
  steps(b, 0, 23, 20, 17)
  for (const x of [-9, -5.4, -1.8, 1.8, 5.4, 9]) column(b, d, x, 2.8, 27.6, 15.83, 0.63, granite)
  b.box(0, 18.7, 25.8, 20.5, 1, 6.1, stone)
  pediment(b, d, 0, 19.4, 28.65, 21.6, 5)
}
function tiradentes(b: Batch, d: Batch) {
  wing(b, d, 0, -1.7, 69, 27, 19.44, 0xe5d6b6, 2)
  for (const s of [-1, 1]) {
    b.box(s * 24.45, 10, 14.26, 11, 22, 7.4, stone)
    d.box(s * 24.45, 11.8, 18.07, 6.7, 12.45, 0.29, granite)
    for (const j of [-1, 0, 1]) d.box(s * 24.45 + j * 1.94, 11.8, 18.29, 1.45, 11.6, 0.23, pane, 0, 78)
    d.box(s * 24.45, 7.2, 18.6, 7.65, 0.54, 1.03, cream)
    for (let i = -4; i <= 4; i++) d.box(s * 24.45 + i * 0.78, 8, 18.99, 0.15, 1.61, 0.19, granite)
    d.box(s * 24.45, 8.78, 19.03, 7.7, 0.22, 0.26, cream)
    b.box(s * 24.45, 21.43, 14.26, 11.7, 1.06, 8.2, cream)
    for (const j of [-1, 1]) column(b, d, s * 24.45 + 4.43 * j, 4.52, 18.1, 15.97, 0.64)
    for (let j = 0; j < 3; j++) {
      const x = s * 24.45 + (j - 1) * 2.8,
        h = j === 1 ? 5.9 : 4.2
      b.bar([x, 22, 14], [x, 22 + h * 0.76, 14], 0.68, granite)
      b.sphere(x, 22 + h * 0.86, 14, 0.67, 0.81, 0.63, stone)
      d.bar([x, 24, 14], [x + s * 1.65, 25 + j, 14.8], 0.22, stone)
    }
  }
  steps(b, 0, 11.7, 37, 20)
  for (let i = -4; i < 4; i++) column(b, d, (i + 0.5) * 4.32, 3.45, 16.93, 16.43, 0.83)
  for (let j = -3; j < 4; j++) d.box(j * 4.32, 9.56, 12, 3.42, 13, 0.44, iron, 0, 78)
  for (const u of [-9, 9]) {
    d.bar([u, 3.5, 18.71], [u, 21.5, 18.71], 0.084, bronze)
    d.box(u, 14, 18.69, 0.21, 10, 1.51, u < 0 ? 0x21613a : 0x305078)
  }
  b.box(0, 20.98, 14.1, 39, 2.32, 8.2, cream)
  b.box(0, 22.6, 14.1, 40, 0.94, 8.78, stone)
  crown(
    b,
    d,
    0,
    -1,
    [
      [19.4, 11.3],
      [24.1, 11.3],
      [24.6, 11.85],
      [28.2, 10.2],
      [31.2, 7.8],
      [33.5, 4],
      [34, 2.1],
    ],
    bronze,
    stone,
    32,
  )
  b.sphere(0, 34.36, -1, 1.23, 1.12, 1.23, gold, 3)
  for (const x of [-14, -9, -4, 4, 9, 14]) d.box(x, 24.12, 16, 1.38, 2.23, 1.53, cream)
}

export const civicModels = [candelaria, theatre, petrobras, catete, capanema, library, tiradentes].map(
  (model, i) => ({ ...civic[i], model }),
)
