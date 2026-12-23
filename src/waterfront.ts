import { read } from './data'
import { civicModels } from './civic'
// Bespoke exteriors in metre-scale local frames. See DATA.md for the
// footprint references and which details are reconstructed.
import * as T from 'three'
import earcut from 'earcut'
import { Batch, type XYZ } from './mesh'
import {
  cabins,
  coast,
  orbit,
  pier,
  mar,
  wheel,
  cathedral,
  noite,
  bins,
  visconde,
  deckY,
  pierEdge,
  pools,
  racks,
  benches,
  trees,
  type Point2,
} from './landmarkSites'
const ivory = 0xf8f7ee,
  white = 0xffffff,
  trim = 0xd7dad3,
  metal = 0x506365,
  glass = 0x27464a
const tau = Math.PI * 2
const polar = (a: number) => [Math.cos(a), Math.sin(a)] as const
function line(b: Batch, p: XYZ, q: XYZ, w: number, c = ivory, k = 3) {
  b.bar(p, q, w, c, k, false)
}
function slab(b: Batch, ring: Point2[], y: number, depth: number, c: number, k = 0, edge = c) {
  const base = b.p.length / 3
  for (const [x, z] of ring) b.point(x, y, z, c, k, x, z)
  for (const i of earcut(ring.flat())) b.ix.push(base + i)
  if (!depth) return
  for (let i = 0; i < ring.length; i++) {
    const [x, z] = ring[i],
      [a, d] = ring[(i + 1) % ring.length]
    b.quad([x, y, z], [a, y, d], [a, y - depth, d], [x, y - depth, z], edge, 24)
  }
}
function circle(b: Batch, x: number, y: number, z: number, r: number, h: number, c: number, k = 0, n = 48) {
  slab(
    b,
    Array.from(
      { length: n },
      (_, i): Point2 => [x + r * Math.cos((tau * i) / n), z + r * Math.sin((tau * i) / n)],
    ),
    y,
    h,
    c,
    k,
  )
}
// A continuous tapered girder with vertical sides. Explicit faces keep
// long diagonal seams closed, including where two arches meet.
function girder(b: Batch, p: XYZ, q: XYZ, w: number, h: number, c = ivory) {
  const a = Math.atan2(q[2] - p[2], q[0] - p[0])
  const dx = -Math.sin(a) * w * 0.5,
    dz = Math.cos(a) * w * 0.5
  const f = ([x, y, z]: XYZ, u: number, v: number): XYZ => [x + u * dx, y + (v * h) / 2, z + u * dz]
  for (const s of [-1, 1]) {
    b.quad(f(p, s, -1), f(q, s, -1), f(q, s, 1), f(p, s, 1), c)
    b.quad(f(p, -1, s), f(q, -1, s), f(q, 1, s), f(p, 1, s), c)
  }
}
const width = (u: number) => (u < 120 ? 7.05 + u * 0.128 : 22.41 - (u - 120) * 0.059)
const height = (u: number) => 13.75 + 2.1 * Math.sin((Math.PI * (u + 8)) / 354)
const mid = (u: number) => Math.min(1.16, u * 0.0095)
const edge = (u: number, s: number): XYZ => [u, height(u), mid(u) + s * width(u)]

function endWindow(b: Batch, detail: Batch, u: number, sign: number) {
  const m = mid(u),
    w = width(u),
    h = height(u)
  const fan = (a: number, r = 1, offset = 0): XYZ => [
    u + offset * sign,
    h - 0.6 - (h - 4.18) * Math.sin(a) * r,
    m + w * 0.81 * r * Math.cos(a),
  ]
  const center = fan(0, 0, 0.055)
  for (let i = 0; i < 24; i++) {
    const a = (i * Math.PI) / 24,
      t = ((i + 1) * Math.PI) / 24
    const p = fan(a, 1, 0.05),
      q = fan(t, 1, 0.05)
    const f = b.p.length / 3
    for (const v of [center, p, q]) b.point(...v, i % 2 ? glass : 0x20383e, 72)
    b.ix.push(f, f + 1, f + 2)
    b.quad(p, q, [u, 3.29, q[2]], [u, 3.29, p[2]], ivory)
    line(b, p, q, 0.28)
    line(b, fan(a, 0.05, 0.174), fan(a, 1, 0.174), 0.134, white)
    for (const r of [0.44, 0.72]) line(detail, fan(a, r, 0.08), fan(t, r, 0.08), 0.054, metal)
  }
  for (const s of [-1, 1]) {
    const a = m + s * w * 0.81,
      r = m + s * w
    b.quad([u, 0, a], [u, 0, r], [u, h, r], [u, h, a], ivory)
    b.quad([u, 0, a], [u, 3.3, a], [u, 3.3, m + w * 0.65 * s], [u, 0, m + w * 0.73 * s], ivory)
  }
  b.box(u - sign * 1.03, 1.635, m, 2.02, 3.27, 1.58 * w, glass, 0, 72)
  b.box(u + sign * 0.58, 3.28, m, 1.4, 0.21, w * 1.42, ivory)
  for (let j = -8; j <= 8; j++) {
    const z = m + j * w * 0.087
    b.box(u, 1.58, z, 0.16, 3.16, 0.08, metal, 0, 3)
    if (j % 3 === 0) b.box(u + sign * 0.28, 3.14, z, 0.55, 0.04, 0.18, 0xffedb7, 0, 73)
    if (j % 4 === 1) detail.box(u + sign * 0.115, 1.18, z + 0.11, 0.055, 0.87, 0.055, ivory, 0, 3)
  }
  for (let j = -3; j <= 3; j++) {
    const z = m + j * w * 0.165
    detail.box(u + sign * 0.3, 1.4, z, 0.59, 2.8, 0.115, 0x9dadae, 0, 3)
    detail.box(u + sign * 0.35, 2.65, z, 0.69, 0.122, w * 0.16, trim, 0, 3)
    detail.box(u + sign * 0.08, 1.27, z + 0.51, 0.14, 0.84, 0.051, white)
    detail.box(u + sign * 0.164, 2.47, z + 0.68, 0.08, 0.11, 0.79, 0xffeacb, 0, 73)
  }
  b.box(u, 2.41, m, 0.14, 0.085, w * 1.45, metal)
  b.box(u, h - 0.36, m, 0.8, 0.63, w * 1.8, white)
}

function museum(b: Batch, d: Batch) {
  endWindow(b, d, 73, -1)
  endWindow(b, d, 230, 1)
  // Paired banks of open louvres. Bays converge into a white spine above
  // the shaded forecourt, and open onto the pool at the far end.
  const stations = [0, 18, 36, 54, 73, 97, 120, 142, 164, 186, 208, 230, 250, 270, 290, 310, 327]
  for (let i = 0; i < stations.length - 1; i++) {
    const u = stations[i],
      v = stations[i + 1],
      covered = u >= 73 && v <= 230
    const center = (t: number): XYZ => [t, height(t) - 0.14, mid(t)]
    girder(b, center(u), center(v), 1.15, 0.87)
    for (const s of [-1, 1]) {
      const p = edge(u, s),
        q = edge(v, s)
      girder(b, p, q, 0.82, 1.28)
      girder(b, center(u), q, 0.57, 0.73)
      girder(b, center(v), q, 0.6, 0.9)
      const rim = (t: number, f: number, dy: number): XYZ => [t, height(t) + dy, mid(t) + s * f * width(t)]
      if (covered) {
        b.quad(rim(u, 0, -0.38), rim(v, 0, -0.38), rim(v, 1, -0.38), rim(u, 1, -0.38), trim, 3)
        // A triangular curtain wall between solid, swept concrete haunches.
        const foot = (t: number, h: number): XYZ => [t, h, mid(t) + s * (width(t) - 0.74)]
        b.quad(foot(u, 0.02), foot(v, 0.02), foot(v, height(v) - 0.4), foot(u, height(u) - 0.4), glass, 72)
        for (let j = 0; j <= 12; j++) {
          const t = u + ((v - u) * j) / 12
          const f = 1 - j / 12
          const low = 3.6 + f * f * 10
          line(d, foot(t, 0.06), foot(t, low), 0.095, metal)
          line(b, [t, low, mid(t) + s * (width(t) - 0.57)], rim(t + 0.98, 0.986, -0.43), 0.31)
        }
        const base = (t: number, y: number): XYZ => [t, y, mid(t) + s * (width(t) - 0.65)]
        b.quad(base(u, 0), base(v, 0), base(v, 3.75), base(u, 3.75), ivory)
        line(b, foot(u, 3.8), foot(v, 3.8), 0.29)
        line(b, foot(u, 3.8), q, 0.58)
        for (let j = 0; j < 12; j++) {
          const at = (idx: number): XYZ => {
            const t = u + ((v - u) * idx) / 12
            return [t, 3.61 + 9.95 * (1 - idx / 12) ** 2, mid(t) + s * (width(t) - 0.5)]
          }
          line(b, at(j), at(j + 1), 0.46)
        }
      } else {
        const f = (t: number) => (u < 73 ? t / 73 : (327 - t) / 97)
        const end = (t: number): XYZ => rim(t, 1, -0.65 - f(t) ** 2 * 9.45)
        girder(b, end(u), end(v), 0.59, 0.83)
        for (let j = 0; j < 10; j++) {
          const t = u + ((v - u) * j) / 10
          line(d, end(t), rim(t + 1.05, 1, -0.38), 0.166)
        }
      }
      // Rib rhythm fans outward in each mechanical roof bay. Photovoltaic
      // surfaces sit on separate blades, with open slots between them.
      const blades = 14
      for (let j = 0; j < blades; j++) {
        const f = (j + 0.5) / blades
        const t = u + (v - u) * f,
          lift = 1.46 * Math.sin(f * Math.PI) * Math.min(1, width(t) / 13)
        const a = rim(t, 0.034, 0.54 + lift),
          e = rim(t + (1 - f) * 1.7, 0.973, 0.49)
        const w = ((v - u) / blades) * 0.68
        girder(b, a, e, w, 0.22, white)
        const panel = (r: number, h: number): XYZ => [
          a[0] + (e[0] - a[0]) * r + h,
          a[1] + (e[1] - a[1]) * r + 0.13,
          a[2] + (e[2] - a[2]) * r,
        ]
        d.quad(
          panel(0.08, -w * 0.38),
          panel(0.93, -w * 0.38),
          panel(0.93, w * 0.38),
          panel(0.08, w * 0.38),
          0x667787,
          71,
          9,
          2,
        )
        if (j % 3 === 0) line(d, rim(t, 0.064, 0), a, 0.093, metal)
      }
      line(d, rim(u, 0.915, -0.67), rim(v, 0.915, -0.67), 0.079, 0xffe7b2, 73)
    }
  }
  // Rounded edge beams close the cantilevers at either end.
  for (const [u, dir] of [
    [0, -1],
    [327, 1],
  ]) {
    const nose = (t: number): XYZ => [
      u + dir * (dir < 0 ? 3 : 6.35) * Math.sin(t),
      height(u),
      mid(u) + width(u) * Math.cos(t),
    ]
    for (let i = 0; i < 20; i++) {
      const a = nose((i * Math.PI) / 20),
        c = nose(((i + 1) * Math.PI) / 20)
      girder(b, a, c, 0.9, 1.28)
      if (i % 4 === 0) line(d, [a[0], a[1] - 0.66, a[2]], [c[0], c[1] - 0.66, c[2]], 0.21, 0xfff8de, 73)
    }
    girder(b, edge(u, 1), edge(u, -1), 0.72, 0.95)
  }
}
// The steel star over the rear pool is represented with open, faceted
// pyramids on the twenty face normals of an icosahedron.
function poolStar(b: Batch) {
  const g = new T.IcosahedronGeometry(2.1, 0)
  const pos = g.getAttribute('position')
  const pt = (v: T.Vector3): XYZ => [340 + v.x, 4.34 + v.y, 0.98 + v.z]
  const V = (i: number) => new T.Vector3().fromBufferAttribute(pos, i)
  for (let j = 0; j < pos.count; j += 3) {
    const p = [V(j), V(j + 1), V(j + 2)]
    const tip = p[0].clone().add(p[1]).add(p[2]).setLength(4.52)
    for (let i = 0; i < 3; i++) {
      const a = p[i],
        e = p[(i + 1) % 3]
      line(b, pt(a), pt(tip), 0.091, 0x91adb2, 3)
      b.quad(
        pt(a),
        pt(e),
        pt(e.clone().lerp(tip, 0.53)),
        pt(a.clone().lerp(tip, 0.53)),
        i === 1 ? 0x87b9c3 : 0xbcd9d3,
        2,
      )
      if (j % 2 === 0) line(b, pt(a), pt(e), 0.052, 0xdfcaff, 73)
    }
  }
  g.dispose()
}
function promenade(b: Batch, d: Batch) {
  slab(b, pierEdge, 0, deckY + 1.2, 0xdcd6c9, 70, 0xa9aba5)
  for (let i = 1; i < pierEdge.length; i++) {
    const [x, z] = pierEdge[i - 1],
      [u, v] = pierEdge[i]
    const len = Math.hypot(u - x, v - z)
    const pt = (k: number, h: number): XYZ => [x + k * (u - x), h, z + k * (v - z)]
    girder(b, pt(0, 0.095), pt(1, 0.095), 0.31, 0.21, trim)
    for (const h of [0.52, 0.93, 1.15]) line(d, pt(0, h), pt(1, h), 0.045, 0x76858a)
    const n = Math.ceil(len / 2.6)
    for (let j = 0; j < n; j++) line(d, pt(j / n, 0.08), pt(j / n, 1.16), 0.066, 0x717e84)
    for (let j = 0; j < len - 3; j += 6) {
      const p = pt((j + 1) / len, -1.44)
      b.box(...p, 0.54, 3.02, 0.54, 0x726c60, 0, 24)
    }
  }
  for (const ring of pools) {
    slab(b, ring, 0.113, 0, 0x83d7db, 74)
    for (let i = 0; i < ring.length; i++) {
      const [x, z] = ring[i],
        [u, v] = ring[(i + 1) % ring.length]
      girder(b, [x, 0.11, z], [u, 0.11, v], 0.32, 0.238, ivory)
      line(d, [x, 0.247, z], [u, 0.247, v], 0.046, 0xffecc1, 73)
    }
  }
  for (let j = 0; j < 48; j++) {
    const rim = (i: number): XYZ => [
      11 + 5.1 * Math.cos((tau * i) / 48),
      0.226,
      5.1 * Math.sin((tau * i) / 48),
    ]
    girder(b, rim(j), rim(j + 1), 0.41, 0.48)
  }
  circle(b, 11, 0.341, 0, 5.07, 0, 0x83cece, 74)
  poolStar(b)
  // Long grass verge, tree wells, cycle strip and low seating.
  b.box(186, 0.06, 44, 335, 0.12, 4.07, 0x648144, 0, 5)
  b.box(186, 0.031, 37.52, 333, 0.062, 2.98, 0xb26950, 0, 24)
  for (let i = 22; i < 350; i += 5) d.box(i, 0.075, 37.52, 2.44, 0.019, 0.071, ivory)
  for (const u of benches) {
    for (const x of [u - 1.13, u + 1.13]) d.box(x, 0.21, 40.6, 0.27, 0.42, 0.69, trim, 0, 24)
    for (let j = -2; j <= 2; j++) d.box(u, 0.449, 40.6 + j * 0.135, 2.98, 0.092, 0.111, 0x966444, 0, 5)
    d.box(u, 0.78, 40.94, 2.96, 0.29, 0.087, 0xa97753, 0, 5)
    for (const x of [u - 1.13, u + 1.13]) d.box(x, 0.65, 40.94, 0.061, 0.61, 0.06, metal, 0, 3)
  }
  for (const [u, v] of racks) {
    for (let j = -2; j <= 2; j++) {
      const x = u + j * 0.82
      for (const z of [v - 0.28, v + 0.28]) line(d, [x, 0, z], [x, 0.76, z], 0.055, metal)
      line(d, [x, 0.76, v - 0.28], [x, 0.76, v + 0.28], 0.055, metal)
    }
  }
  for (let i = 0; i < 14; i++) {
    const u = 12 + i * 25,
      v = 26.3 + (i > 3 ? 1.35 : 0)
    line(b, [u, 0, v], [u, 6.45, v], 0.145, metal)
    line(b, [u, 6.45, v], [u, 6.53, v + 1.73], 0.13, metal)
    b.box(u, 6.39, v + 1.37, 0.44, 0.139, 1.18, 0xfff0c8, 0, 73)
  }
  for (let i = 0; i < trees.length; i++) {
    const [x, z] = trees[i]
    if (z < 40) circle(d, x, 0.087, z, 0.7, 0.089, 0x756853, 5, 12)
    if (z > 40 && i % 3 === 1)
      for (let j = 0; j < 7; j++) {
        const a = j * 2.4
        const q = x + 1.94 * Math.cos(a),
          r = z + 1.28 * Math.sin(a)
        for (let k = 0; k < 6; k++) {
          const [f, h] = polar(k * 2.4 + i)
          d.quad(
            [q, 0.094, r],
            [q + 0.23 * h, 0.34, r - 0.23 * f],
            [q + 0.7 * f, 0.54 + 0.23 * h, r + 0.7 * h],
            [q - 0.23 * h, 0.36, r + 0.23 * f],
            j % 2 ? 0x568343 : 0x6b9343,
            62,
            1,
            1,
            j % 3,
          )
        }
      }
  }
  for (const [x, z] of bins) {
    d.box(x, 0.56, z, 0.55, 1.1, 0.54, 0x284d4d, 0, 3)
    d.box(x, 1.16, z, 0.6, 0.12, 0.62, 0xe08b37, 0, 3)
  }
  // Freestanding dark enamel wayfinding totem at the edge of the forecourt.
  d.box(23, 1.52, -8, 0.36, 3.04, 4.94, 0x1e3238, 0, 3)
  d.box(22.79, 2.71, -8, 0.061, 0.046, 4.57, 0x97ddd9, 0, 73)
  const letters: Record<string, string> = {
    M: '00 06 23 46 40',
    U: '06 01 10 30 41 46',
    S: '46 16 05 04 13 33 42 41 30 00',
    E: '46 06 00 40/03 33',
    D: '00 06 26 45 41 20 00',
    O: '10 01 05 16 36 45 41 30 10',
    A: '00 26 40/12 32',
    N: '00 06 40 46',
    H: '00 06/03 43/46 40',
    Ã: '00 26 40/12 32/17 18 37 38',
  }
  function sign(text: string, h: number, scale: number) {
    let z = -10.15
    for (const glyph of text) {
      if (glyph !== ' ')
        for (const path of letters[glyph].split('/')) {
          let prev: XYZ | undefined
          for (const node of path.split(' ')) {
            const next: XYZ = [22.794, h + Number(node[1]) * scale, z + Number(node[0]) * scale]
            if (prev) line(d, prev, next, 0.48 * scale, white, 73)
            prev = next
          }
        }
      z += 6.7 * scale
    }
  }
  sign('MUSEU DO', 1.81, 0.081)
  sign('AMANHÃ', 0.73, 0.109)
  // Low approach bollards leave the centre and perimeter paths accessible.
  for (let k = -8; k <= 8; k++) {
    if (k === 0) continue
    const z = k * 3.89
    d.box(-3, 0.39, z, 0.16, 0.78, 0.16, 0x73868b, 0, 3)
    d.box(-3, 0.69, z, 0.17, 0.08, 0.17, 0xfdf8e7, 0, 73)
  }
}

function artMuseum(b: Batch, d: Batch) {
  const sandstone = 0xe8d7b7
  // Palacete Dom João VI. Stone courses, cornices and the domed corner.
  b.box(0, 9.4, 26.35, 19.65, 22.6, 52.7, sandstone, 0, 24)
  for (const h of [0.93, 6.52, 6.9, 13.74, 19.62, 20.37]) {
    b.box(0, h, 26.35, 20.53, 0.32, 53.5, ivory)
  }
  for (const side of [-1, 1]) {
    for (let j = 0; j < 14; j++) {
      const z = 2.1 + 3.72 * j
      const fx = side * 9.93
      for (const y of [3.49, 10.2, 16.6]) {
        b.box(fx, y, z, 0.19, 3.9, 2.16, 0x384044, 0, 72)
        d.box(fx + side * 0.124, y, z, 0.08, 3.9, 0.12, metal)
        d.box(fx + side * 0.124, y + 0.89, z, 0.08, 0.136, 2.17, metal)
        d.box(fx + side * 0.15, y - 2.03, z, 0.57, 0.235, 2.41, ivory)
        for (const k of [-1, 1]) d.box(fx, y, z + k * 1.13, 0.32, 4.25, 0.18, ivory)
        if (y !== 10.2) {
          for (let k = 0; k < 8; k++) {
            const pt = (i: number): XYZ => [
              fx + side * 0.105,
              y + 1.91 + 0.84 * Math.sin((i * Math.PI) / 8),
              z + 1.22 * Math.cos((i * Math.PI) / 8),
            ]
            line(d, pt(k), pt(k + 1), 0.162, ivory)
          }
        } else {
          d.quad(
            [fx + 0.327 * side, y - 2, z - 1.26],
            [fx + 0.327 * side, y - 2, z + 1.26],
            [fx + 0.327 * side, y - 0.95, z + 1.26],
            [fx + 0.327 * side, y - 0.95, z - 1.26],
            metal,
            65,
            2.5,
            1,
          )
        }
      }
      if (j % 3 === 0) b.box(fx, 10.3, z - 1.72, 0.74, 19.8, 0.74, ivory)
    }
    for (let i = -2; i <= 2; i++) {
      for (const h of [3.6, 10.2, 16.6]) {
        const z = 26.35 + side * 26.37
        b.box(3.7 * i, h, z, 2.22, 4.11, 0.162, glass, 0, 72)
        d.box(3.7 * i, h + 2.12, z, 2.55, 0.27, 0.58, ivory)
      }
    }
  }
  for (let j = 0; j < 3; j++) b.box(0, 20.73 + j * 0.39, 26, 20.24 - j * 1.28, 0.42, 53 - j * 1.28, trim)
  b.box(6, 12, 4.7, 8.58, 24, 8.58, sandstone)
  for (const h of [1.2, 6.55, 13.8, 19.65, 22.7]) {
    b.box(6, h, 4.7, 9, 0.35, 9, ivory)
  }
  for (const y of [3.62, 10.14, 16.56]) {
    for (const q of [-1, 1]) {
      d.box(10.34, y, 4.7 + q * 1.54, 0.2, 4.1, 2.1, glass, 0, 72)
      d.box(6 + q * 1.54, y, 0.32, 2.1, 4.1, 0.2, glass, 0, 72)
      for (const k of [-1, 1]) {
        d.box(10.45, y, 4.7 + q * 1.54 + k * 1.16, 0.27, 4.3, 0.22, ivory)
        d.box(6 + q * 1.54 + k * 1.16, y, 0.22, 0.22, 4.3, 0.27, ivory)
      }
    }
  }
  b.box(6, 23.65, 4.7, 9.28, 0.64, 9.28, ivory)
  b.sphere(6, 24.1, 4.7, 4.5, 4.8, 4.5, 0x4c575b, 3)
  line(b, [6, 28.82, 4.7], [6, 30.21, 4.7], 0.125, metal)
  for (let i = 0; i < 8; i++) {
    const [a, c] = polar((i * tau) / 8)
    for (let k = 0; k < 7; k++) {
      const pt = (j: number): XYZ => [
        6 + 4.54 * a * Math.cos(j * 0.222),
        24.1 + 4.81 * Math.sin(j * 0.222),
        4.7 + 4.54 * c * Math.cos(j * 0.222),
      ]
      line(d, pt(k), pt(k + 1), 0.105, metal)
    }
  }
  // Escola do Olhar and glazed walkway between the two original buildings.
  b.box(-2.35, 10.74, 85.8, 14.8, 21.3, 48.4, 0x597979, 0, 72)
  for (let i = 0; i <= 6; i++) {
    const h = 3.43 * i + 0.98
    b.box(-2.35, h, 85.8, 15.57, 0.297, 49.1, ivory)
    if (i === 6) break
    for (let j = 0; j < 25; j++) d.box(5.18, h + 1.8, 62.1 + j * 1.97, 0.23, 3.47, 0.106, trim)
  }
  for (let j = 0; j < 11; j++) b.box(5.54, 11.53, 62.35 + 4.71 * j, 0.2, 23.06, 0.211, white)
  b.box(-1, 18.36, 57, 5.67, 3.7, 10, 0x4c706e, 0, 72)
  for (const y of [16.55, 20.18]) b.box(-1, y, 57, 5.96, 0.28, 10, ivory)
  // Thin wave canopy, independent of the palace's cupola.
  const roof = (u: number, v: number, offset = 0): XYZ => [
    u,
    25.52 + 1.43 * Math.sin(0.103 * v + 0.05 * u) + 0.52 * Math.cos(0.24 * u) + offset,
    v,
  ]
  for (let j = 0; j < 54; j++) {
    const v = 10 + j * 1.91
    for (let i = 0; i < 8; i++) {
      const u = -13 + i * 3.13
      b.quad(roof(u, v), roof(u + 3.13, v), roof(u + 3.13, v + 1.91), roof(u, v + 1.91), ivory)
    }
    for (const u of [-13, 12.04])
      b.quad(roof(u, v), roof(u, v + 1.91), roof(u, v + 1.91, -0.32), roof(u, v, -0.32), trim)
    if (j % 4 === 1) for (const u of [-8.4, 4.7]) line(b, [u, v < 55 ? 20 : 19, v], roof(u, v), 0.198, white)
  }
}
function cathedralChurch(b: Batch, d: Batch) {
  const n = 80,
    H = 74.7
  const pt = (u: number, h: number, r = 0): XYZ => [
    Math.cos((tau * u) / n) * (53 - h * 0.461 + r),
    h,
    Math.sin((tau * u) / n) * (53 - h * 0.461 + r),
  ]
  for (let j = 0; j < n; j++) {
    const window = j % 20 === 0 || j % 20 === 19
    const c = window ? [0x3d9a91, 0xd9a846, 0xb25146, 0x557bb9][Math.round(j / 20) % 4] : 0xaea493
    b.quad(pt(j, 0), pt(j + 1, 0), pt(j + 1, 12), pt(j, 12), 0x776459, 41, 6, 3)
    b.quad(pt(j, 12), pt(j + 1, 12), pt(j + 1, H), pt(j, H), c, window ? 75 : 76, 4, 33)
    if (j % 20 === 1 || j % 20 === 19) line(b, pt(j, 10, 0.2), pt(j, H, 0.2), 0.95, 0xdad5c9)
    for (let i = 0; i <= 16; i++) {
      if (window && i !== 0 && i !== 16) continue
      const h = 11.72 + i * 3.92
      d.quad(pt(j, h, 0.91), pt(j + 1, h, 0.91), pt(j + 1, h + 0.48, 0.94), pt(j, h + 0.48, 0.94), 0xc0b6a8)
      d.quad(pt(j, h + 0.48, 0.94), pt(j + 1, h + 0.48, 0.94), pt(j + 1, h + 0.54), pt(j, h + 0.54), 0xccc5b4)
    }
    if (j % 20 < 2 || j % 20 >= 18) {
      b.quad(pt(j, 6, 0.22), pt(j + 1, 6, 0.22), pt(j + 1, 11.8, 0.24), pt(j, 11.8, 0.24), 0x483322, 5)
      girder(b, pt(j, 12, 1.5), pt(j + 1, 12, 1.5), 3.15, 0.63, 0xded6ca)
    }
  }
  circle(b, 0, H, 0, 18.7, 0.72, 0x898987, 24, 80)
  b.box(0, H + 0.21, 0, 37, 0.36, 2.68, 0xe7ead9, 0, 73)
  b.box(0, H + 0.24, 0, 2.68, 0.39, 37, 0xe7ead9, 0, 73)
}
function monument(b: Batch, d: Batch) {
  const bronze = 0x31554d
  for (const [r, y] of [
    [4.45, 0.34],
    [4, 0.57],
    [3.6, 0.82],
    [3.1, 1.14],
    [2.5, 1.57],
  ])
    circle(b, 0, y, 0, r, 1.67, 0x898880, 24, 16)
  for (const [r, y, h] of [
    [1.98, 2.51, 1.05],
    [1.68, 3.1, 0.6],
    [1.29, 7.5, 4.4],
    [1.6, 7.83, 0.34],
    [1.34, 8.24, 0.42],
  ])
    circle(b, 0, y, 0, r, h, 0x5a696e, 3, 12)
  for (let i = 0; i < 4; i++) {
    const [x, z] = polar((tau * i) / 4)
    d.box(1.3 * x, 4.63, 1.3 * z, 1.01, 1.6, 0.12, 0x99683c, (-i * tau) / 4 + Math.PI / 2, 3)
  }
  b.sphere(0, 10.14, 0, 0.59, 1.01, 0.428, bronze)
  b.sphere(0, 11.34, 0, 0.288, 0.39, 0.3, bronze)
  for (const s of [-1, 1]) {
    b.bar([s * 0.244, 8.12, 0], [s * 0.19, 9.6, 0], 0.203, bronze)
    b.bar([s * 0.483, 10.5, 0], [s * 0.72, 9.45, 0.33], 0.15, bronze)
  }
}
function starWheel(b: Batch, d: Batch) {
  const hub: XYZ = [0, 45, 0]
  for (const s of [-1, 1]) {
    for (const t of [-1, 1]) {
      b.box(21 * s, 0.21, 12 * t, 4.2, 2.68, 3.7, trim, 0, 24)
      line(b, [21 * s, 1.4, 12 * t], [0, 45, 3.5 * t], 1.74, white)
      line(b, [21 * s, 1.4, 12 * t], [0, 5, 7 * t], 0.7, trim)
    }
    b.bar(hub, [0, 45, 6 * s], 2.61, ivory, 3)
    b.bar([0, 45, 6 * s], [0, 45, 6.17 * s], 2.23, 0x26b6c9, 73)
  }
  b.box(0, 1.92, 0, 31, 4.1, 9.6, 0x2f7280, 0, 72)
  b.box(0, 4, 0, 32, 0.38, 10, ivory)
  for (let i = -7; i <= 7; i++) {
    for (const s of [-1, 1]) d.box(i * 2, 2, 4.85 * s, 0.12, 4, 0.12, white)
  }
}
function rotatingParts() {
  const b = new Batch(),
    c = new Batch()
  const rim = (i: number, s: number, r = orbit): XYZ => [
    Math.cos((tau * i) / cabins) * r,
    Math.sin((tau * i) / cabins) * r,
    s,
  ]
  for (let i = 0; i < cabins; i++) {
    for (const s of [-1, 1]) {
      line(b, rim(i, 2 * s), rim(i + 1, 2 * s), 0.39)
      line(b, rim(i, 2 * s), rim(i + 0.5, s, 38.7), 0.27)
      line(b, rim(i + 0.5, s, 38.7), rim(i + 1, 2 * s), 0.27)
      line(b, rim(i + 0.5, s, 38.7), rim(i + 1.5, s, 38.7), 0.24)
      line(b, rim(i, 0.15), rim(i, 2.24 * s), 0.25)
      line(b, rim(i, 2.18 * s), rim(i + 0.85, 2.18 * s), 0.094, i % 3 ? 0xf4f8ff : 0x7dceff, 73)
      line(b, rim(i + 0.5, s, 38.7), rim(i + s * 5, s * 4.49, 1.87), 0.079, trim)
      if (i % 3 === 0) line(b, rim(i, 2 * s), rim(i - 5 * s, 4.5 * s, 1.72), 0.103, white)
    }
  }
  c.box(0, -1.52, 0, 2.46, 2.1, 3.19, 0x375467, 0, 72)
  for (const s of [-1, 1]) {
    c.box(0, -1.57 + s * 1.09, 0, 2.58, 0.36, 3.32, white)
    c.box(0, -1.57, 1.618 * s, 2.52, 0.113, 0.06, white)
    for (const t of [-1, 1]) c.box(1.21 * t, -1.59, 1.56 * s, 0.135, 2.15, 0.15, white)
  }
  c.box(0, -0.14, 0, 0.37, 0.55, 2.31, trim)
  return [pack(b), pack(c)] as const
}

function pack(b: Batch) {
  return {
    p: new Float32Array(b.p),
    tint: new Uint8Array(b.rgb),
    uv: new Float32Array(b.uv),
    fx: new Float32Array(b.fx),
    ix: b.p.length < 3 * 65536 ? new Uint16Array(b.ix) : new Uint32Array(b.ix),
  }
}
export type Packet = ReturnType<typeof pack>
const places = [
  { name: 'Museu do Amanhã', f: pier, y: deckY, model: museum },
  { name: 'Píer Mauá', f: pier, y: deckY, model: promenade },
  { name: 'Museu de Arte do Rio', f: mar, y: 2.52, model: artMuseum },
  { name: 'Visconde de Mauá', f: visconde, y: 3.32, model: monument },
  { name: 'Edifício A Noite', f: noite, y: 2.8, model: newsTower },
  { name: 'Catedral Metropolitana', f: cathedral, y: 5, model: cathedralChurch },
  { name: 'Yup Star Rio', f: wheel, y: 3.27, model: starWheel },
  ...civicModels,
]
function standardLandmarks() {
  return places.map(({ name, f, y, model }) => {
    const base = new Batch(),
      detail = new Batch()
    model(base, detail)
    return {
      name,
      x: f.x,
      z: f.z,
      angle: f.angle,
      y,
      near: f === pier ? 988 : 720,
      base: pack(base),
      detail: pack(detail),
      moving: f === wheel ? rotatingParts() : undefined,
    }
  })
}
export type Models = ReturnType<typeof standardLandmarks>

// Two indexed packets per Blender collection. Decode in the landmark
// worker, with independent buffers for the one-time transfer to Three.
export async function bakeLandmarks(): Promise<Models> {
  const pending = read('data/coast.bin')
  const models = standardLandmarks()
  const buffer = await pending
  const stream = new DataView(buffer)
  if (stream.getUint32(0) !== 0x52494f31) throw new Error('Invalid RIO1 header')
  let at = 4
  function packet(): Packet {
    const n = stream.getUint32(at, true)
    const count = stream.getUint32(at + 4, true)
    at += 8
    if (at + n * 12 + count * 4 > buffer.byteLength) throw new Error('Truncated Blender packet')
    const p = new Float32Array(n * 3)
    const tint = new Uint8Array(n * 3)
    const fx = new Float32Array(n * 2)
    const uv = new Float32Array(n * 2)
    for (let i = 0; i < n; i++, at += 12) {
      for (let axis = 0; axis < 3; axis++) {
        p[i * 3 + axis] = stream.getInt16(at + axis * 2, true) / 100
        tint[i * 3 + axis] = stream.getUint8(at + 6 + axis)
      }
      fx[i * 2] = stream.getUint8(at + 9)
      uv[i * 2] = stream.getUint8(at + 10)
      uv[i * 2 + 1] = stream.getUint8(at + 11)
    }
    const indices = new Uint32Array(buffer, at, count)
    at += count * 4
    const ix = n < 65536 ? new Uint16Array(indices) : indices.slice()
    return { p, tint, fx, uv, ix }
  }
  for (const { name, f, y } of coast) {
    models.push({
      name,
      x: f.x,
      z: f.z,
      angle: f.angle,
      y,
      near: 570,
      base: packet(),
      detail: packet(),
      moving: undefined,
    })
  }
  if (at !== buffer.byteLength) throw new Error('Unexpected Blender packet')
  return models
}

// First tall landmark of the waterfront. Vertical stone fins and setbacks
// break up the broad facade facing the square.
function newsTower(b: Batch, d: Batch) {
  const stone = 0xc5b8a0
  b.box(0, 3.71, 0, 68, 9.7, 20.2, 0x756e62, 0, 24)
  b.box(0, 45.9, 0, 67.2, 75.7, 19.7, 0x7f887e, 0, 77)
  for (const s of [-1, 1]) {
    for (let i = -10; i <= 10; i++) {
      const u = i * 3.1,
        z = s * 9.97
      b.box(u, 45.6, z, 0.54, 76.4, 0.44, stone)
      d.box(u, 46, z + s * 0.24, 0.156, 73, 0.115, ivory)
      d.box(u, 4, z, 0.88, 8.56, 0.71, stone)
      d.box(u + 1.52, 3.73, z, 2.12, 6.77, 0.45, glass, 0, 72)
    }
    for (let i = -3; i <= 3; i++) b.box(s * 33.63, 46, i * 2.84, 0.43, 75.8, 0.47, stone)
    if (s === 1) for (const y of [8.39, 9.11, 81.95, 83.91]) b.box(0, y, 0, 68.3, 0.62, 20.68, trim)
    b.box(s * 32.24, 46, 0, 2.75, 77.6, 20.5, stone, 0, 24)
    b.box(s * 10.96, 50, 0, 1.29, 84.38, 20.79, ivory, 0, 24)
  }
  b.box(0, 86.13, 0, 55, 4.76, 17.87, stone, 0, 77)
  b.box(0, 89.65, 0, 30.55, 2.61, 15.22, stone, 0, 24)
  b.box(0, 94, 0, 16.49, 11.2, 13.68, 0xb5aaa0, 0, 77)
  for (const s of [-1, 1])
    for (let i = -3; i <= 3; i++) b.box(i * 2.44, 94, 6.9 * s, 0.56, 11.43, 0.74, ivory)
  b.box(0, 100, 0, 17.2, 1, 14.3, trim)
  b.box(0, 101, 0, 13, 2, 10.3, stone)
  line(b, [0, 102, 0], [0, 111, 0], 0.154, metal)
  b.box(0, 111, 0, 0.32, 0.42, 0.32, 0xe5442f, 0, 73)
}
