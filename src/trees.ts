import { indexInstances } from './instances'
import * as T from 'three'
import { Batch, type XYZ } from './mesh'
import { rng } from './roads'
import { fetchJson, read, file } from './data'
import type { City } from './city'
import { atmosphere } from './shaders'
import { treeMaterials } from './foliage'

const tau = 2 * Math.PI
// Yield to the next frame so sliced work spreads across frames; the
// timeout arm keeps progress in a hidden tab (rAF paused) and in Node
// tests (no rAF), where it degrades to a plain macrotask yield.
export const yieldFrame = () =>
  new Promise<void>((resolve) => {
    let done = false
    const finish = () => {
      if (!done) {
        done = true
        resolve()
      }
    }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(finish)
    setTimeout(finish, typeof requestAnimationFrame === 'function' ? 50 : 0)
  })
type Joint = [number, number, number, number]

// Continuous tapered rings follow the centerline. Transport the section along
// each bend to prevent the visible joints of stacked cylindrical segments.
function limb(b: Batch, path: Joint[], sides: number, paint: number, palm = false) {
  let d = 0
  const tangent = new T.Vector3(),
    u = new T.Vector3(1, 0, 0),
    v = new T.Vector3()
  for (let j = 0; j < path.length; j++) {
    const [x, y, z, r] = path[j]
    const p = path[j ? j - 1 : 0],
      q = path[Math.min(j + 1, path.length - 1)]
    tangent.set(q[0] - p[0], q[1] - p[1], q[2] - p[2]).normalize()
    if (Math.abs(tangent.dot(u)) > 0.997) u.set(0, 0, 1)
    v.crossVectors(tangent, u).normalize()
    u.crossVectors(v, tangent).normalize()
    d += Math.hypot(x - p[0], y - p[1], z - p[2])
    for (let k = 0; k <= sides; k++) {
      const t = k / sides,
        a = tau * t,
        w = r * (1 + 0.045 * Math.sin(4 * a + 0.4 * d) + 0.027 * Math.cos(3 * a))
      const l = w * Math.cos(a),
        m = w * Math.sin(a)
      b.point(
        x + u.x * l + v.x * m,
        y + u.y * l + v.y * m,
        z + u.z * l + v.z * m,
        paint,
        0,
        t,
        d,
        palm ? 0 : paint === 0xc7b99c ? -2 : -1,
      )
      if (j && k) {
        const c = b.p.length / 3 - 1,
          a = c - sides - 1
        b.ix.push(a - 1, a, c, c, c - 1, a - 1)
      }
    }
  }
}
// Bromeliads nest in a selection of low, mature branch forks. The outer
// leaves curve down while the narrow, brighter inner rosette points up.
function bromeliad(b: Batch, joint: Joint, seed: number) {
  const r = rng(523079 * seed + 557)
  const [x, y, z, rad] = joint
  const ph = r() * tau
  const ox = x + Math.cos(ph) * rad * 0.95,
    oz = z + Math.sin(ph) * rad * 0.95
  for (let j = 0; j < 14; j++) {
    const a = ph + j * 2.4,
      dx = Math.cos(a),
      dz = Math.sin(a)
    const reach = (0.24 + r() * 0.24) * (j < 4 ? 0.31 : 1)
    const h = r() * 0.29 + 0.43
    const fall = j < 4 ? 0.21 : 0.29 + 0.43 * r()
    const tone = j < 4 ? 0xcb6436 : j % 2 === 0 ? 0x718e39 : 0x446d38
    for (let k = 0; k < 5; k++) {
      const t = k * 0.25
      const spread = 0.007 + 0.044 * Math.sin(2.76 * t + 0.38)
      const rise = h * t - fall * t * t
      for (const side of [-1, 1]) {
        b.point(
          ox + dx * reach * t - dz * side * spread,
          y + rise,
          oz + dz * reach * t + dx * side * spread,
          tone,
          4,
          0.5 + side * 0.5,
          t,
          t * 0.34,
        )
      }
      if (k > 0) {
        const n = b.p.length / 3
        b.ix.push(n - 4, n - 3, n - 2, n - 2, n - 3, n - 1)
      }
    }
  }
}
function leafPoint(
  b: Batch,
  pt: XYZ,
  slot: number,
  u: number,
  v: number,
  pigment: number,
  wind: number,
  kind = 1,
) {
  b.point(...pt, pigment, kind, ((slot % 2) + u) * 0.5, (Math.floor(slot / 2) + v) * 0.5, wind)
}
function finish(b: Batch) {
  const geo = b.geo()
  geo.computeVertexNormals()
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}
function palm(seed: number, lod: boolean) {
  const b = new Batch()
  const r = rng(Math.imul(seed, 1561097))
  const kind = seed % 8
  const height = [7.8, 9.2, 7.12, 8.38, 10.4, 11.4, 8.9, 23.1][kind],
    lean = [0.57, 1.26, 0.83, 1.71, 0.29, 0.32, 0.18, 0.15][kind]
  const size = [0.95, 0.88, 0.93, 0.84, 1.05, 0.94, 0.55, 1.62][kind]
  const bark = [0xb6a28b, 0xa69987, 0xc4ad90, 0xb5a080, 0xb7b3a0, 0x998a70, 0x778775, 0xc1b9ac][kind]
  const path: Joint[] = []
  for (const [t, width] of [
    [-0.057, 0.328],
    [0.013, 0.287],
    [0.071, 0.225],
    [0.28, 0.198],
    [0.53, 0.177],
    [0.75, 0.161],
    [0.93, 0.149],
    [0.979, 0.179],
    [1.012, 0.142],
  ]) {
    path.push([lean * t * t * (1.73 - 0.73 * t), height * t, 0.26 * Math.sin(t * 3.2) * t, width * size])
  }
  limb(b, lod ? path.filter((_, i) => i % 2 === 0) : path, lod ? 5 : 13, bark, true)
  const top = path[path.length - 1]
  // Jerivá and juçara have different crownshafts and fruit from coconut palms.
  if (kind === 7)
    limb(
      b,
      [
        [top[0], height - 2.12, top[2], 0.298],
        [top[0], height - 0.94, top[2], 0.361],
        [top[0], height + 0.48, top[2], 0.213],
      ],
      11,
      0x5c8842,
    )
  if (kind === 6)
    limb(
      b,
      [
        [top[0], height - 1.29, top[2], 0.109],
        [top[0], height - 0.24, top[2], 0.138],
        [top[0], height + 0.44, top[2], 0.063],
      ],
      7,
      0x749246,
    )
  if ((kind === 5 || kind === 6) && !lod) {
    for (let j = 0; j < 4; j++) {
      const x = Math.cos(j * 2.4),
        z = Math.sin(j * 2.4)
      for (let k = 0; k < 7; k++) {
        const y = height - 0.31 - k * 0.092
        const u = top[0] + x * (0.27 + 0.04 * k),
          v = top[2] + z * (0.27 + 0.04 * k)
        limb(
          b,
          [
            [u, y - 0.083, v, 0.024],
            [u, y, v, 0.09 - 0.006 * k],
            [u, y + 0.08, v, 0.025],
          ],
          5,
          kind === 5 ? 0xda9326 : 0x352040,
        )
      }
    }
  }
  const count = [19, 18, 21, 17, 23, 26, 14, 23][kind]
  for (let l = 0; l < count; l++) {
    const age = l / (count - 1)
    const a = l * 2.4 + r() * 0.21,
      dx = Math.cos(a),
      dz = Math.sin(a)
    const reach =
      (2.55 + 0.97 * r() + 1.14 * Math.sin(age * 3.36)) *
      (kind === 7 ? 1.22 : kind === 6 ? 0.7 : kind === 5 ? 0.89 : kind === 4 ? 0.93 : 1)
    const arc = (kind === 7 ? 5.5 : kind === 5 ? 4.7 : kind === 6 ? 3.88 : 3.5) + r() * 0.84,
      fall = (kind === 5 ? 1.9 : 1.02) + age * (kind === 6 ? 4.35 : 5.42) + r() * 0.38
    const twist = r() * 0.75 - 0.375
    const width = ((kind === 6 ? 0.39 : 0.58) + r() * 0.27) * (lod ? 1.09 : 1)
    const shade =
      age > 0.878
        ? kind === 1 || l % 2 === 1
          ? 0x918046
          : 0x3e5a24
        : [0x577d2a, 0x85a543, 0x519035, 0x6d972d, 0x407730, 0x41652a][l % 6]
    const segments = lod ? 3 : 8
    if (lod && l % 5 === 4) continue
    for (let j = 0; j <= segments; j++) {
      const t = j / segments
      const midY = top[1] - 0.31 * age + arc * t - fall * t * t
      const bend = (kind === 5 ? 0.46 : 0.18) * Math.sin(t * 3.75) * twist
      for (const side of [-1, 0, 1]) {
        const w = width * side
        const pt: XYZ = [
          top[0] + dx * reach * t - dz * (w + bend),
          midY + w * twist * t - 0.38 * Math.abs(w) * (0.34 + t),
          top[2] + dz * reach * t + dx * (w + bend),
        ]
        leafPoint(b, pt, 3, side * 0.5 + 0.5, t, shade, t)
        if (j && side !== -1) {
          const k = b.p.length / 3 - 1
          b.ix.push(k - 4, k - 3, k, k, k - 1, k - 4)
        }
      }
    }
  }
  if (!lod && kind < 5)
    for (let i = 0; i < 7; i++) {
      const a = i * 2.4,
        dx = Math.cos(a),
        dz = Math.sin(a),
        h = top[1] - 0.36 - r() * 0.19
      const x = top[0] + dx * 0.225,
        z = top[2] + dz * 0.225
      const skin = i % 2 ? 0xb39343 : 0x87983c
      limb(
        b,
        [
          [x, h - 0.167, z, 0.013],
          [x, h - 0.13, z, 0.086],
          [x, h, z, 0.143],
          [x, h + 0.132, z, 0.077],
          [x, h + 0.166, z, 0.01],
        ],
        7,
        skin,
      )
    }
  return finish(b)
}

// Cecropia: stilt roots and rosettes of deeply divided leaves on long petioles.
function embauba(lod: boolean) {
  const b = new Batch(),
    r = rng(510327)
  const bark = 0xa6a691
  limb(
    b,
    [
      [0, -0.6, 0, 0.176],
      [0, 1.35, 0, 0.145],
      [0.21, 4.7, 0, 0.111],
      [0.09, 6.2, 0.11, 0.083],
      [0.33, 9.3, 0.1, 0.047],
    ],
    lod ? 5 : 9,
    bark,
  )
  if (!lod)
    for (let j = 0; j < 5; j++) {
      const u = Math.sin(j * 2.4),
        v = Math.cos(j * 2.4)
      limb(
        b,
        [
          [0, 1.57, 0.01, 0.068],
          [u * 0.44, 0.77, v * 0.44, 0.053],
          [u * 0.68, -0.29, v * 0.68, 0.035],
        ],
        5,
        bark,
      )
    }
  for (let j = 0; j < 6; j++) {
    const a = j * 2.4,
      radius = j === 5 ? 0 : 1.74 + 0.43 * r()
    const x = 0.33 + Math.cos(a) * radius,
      z = 0.1 + Math.sin(a) * radius,
      y = j === 5 ? 9.3 : 6.52 + j * 0.45
    if (j < 5)
      limb(
        b,
        [
          [0.15, 4.85 + j * 0.48, 0.05, 0.082],
          [x * 0.77, y - 1.56, z * 0.77, 0.067],
          [x, y, z, 0.039],
        ],
        5,
        bark,
      )
    for (let k = 0; k < (lod ? 4 : 11); k++) {
      const az = k * 2.4 + a,
        dx = Math.cos(az),
        dz = Math.sin(az)
      const size = (0.48 + 0.22 * r()) * (lod ? 1.34 : 1)
      const ox = x + dx * size * 1.24,
        oz = z + dz * size * 1.24,
        oy = y + 0.6 - k * 0.094
      if (!lod)
        limb(
          b,
          [
            [x, y - 0.18 - k * 0.05, z, 0.018],
            [ox, oy, oz, 0.011],
          ],
          3,
          0x849c52,
        )
      const n = lod ? 5 : 9
      for (let l = 0; l < n; l++) {
        const t = az + (l * tau) / n,
          u = Math.cos(t),
          v = Math.sin(t),
          scale = size * (0.75 + 0.26 * Math.cos(t - az))
        const tone = (l + k) % 3 ? 0x528945 : 0x739e59
        const w = scale * (lod ? 0.42 : 0.29)
        const base = b.p.length / 3
        b.point(ox, oy, oz, tone, 5, 0.5, 0, 0.3)
        for (const side of [-1, 1])
          b.point(
            ox + u * scale * 0.56 + side * w * v,
            oy - 0.066,
            oz + v * scale * 0.56 - side * w * u,
            tone,
            5,
            0.5 + side * 0.5,
            0.53,
            0.6,
          )
        b.point(ox + u * scale, oy - (0.19 + 0.1 * r()) * scale, oz + v * scale, tone, 5, 0.5, 1, 1)
        b.ix.push(base, base + 1, base + 3, base, base + 3, base + 2)
      }
    }
  }
  return finish(b)
}

// The profiles vary crown height, spread, branch habit and foliage colors.
// Flowering pink and yellow ipê are illustrative accents, not survey attributes.
const species = [
  { spread: 1.19, height: 0.88, bark: 0x8a7e6d, shadow: 0x285133, sun: 0x75a242, spray: 0 },
  { spread: 0.81, height: 1.22, bark: 0x908571, shadow: 0x325326, sun: 0x95ac42, spray: 0 },
  { spread: 1.14, height: 0.94, bark: 0x746051, shadow: 0x2a5c30, sun: 0x87b24b, spray: 1 },
  { spread: 0.94, height: 1.08, bark: 0x9a8572, shadow: 0x305531, sun: 0x829839, spray: 1 },
  { spread: 0.82, height: 0.93, bark: 0xa18f78, shadow: 0x396028, sun: 0x84a438, spray: 2 },
  { spread: 0.98, height: 1.07, bark: 0x826c59, shadow: 0x295335, sun: 0x648939, spray: 2 },
  { spread: 1.01, height: 1.02, bark: 0x807765, shadow: 0x254525, sun: 0x639439, spray: 0 },
  // Quaresmeira and pau-ferro.
  { spread: 0.89, height: 0.93, bark: 0x826e5e, shadow: 0x234c34, sun: 0x649247, spray: 2 },
  { spread: 1.36, height: 1.36, bark: 0xc7b99c, shadow: 0x234e2c, sun: 0x95b956, spray: 1 },
  // Pitangueira, aroeira-vermelha, sibipiruna and a tall jequitibá form.
  { spread: 0.72, height: 0.671, bark: 0xaa7962, shadow: 0x244937, sun: 0x699043, spray: 0 },
  { spread: 1.08, height: 0.776, bark: 0x75604d, shadow: 0x22482b, sun: 0x6c9736, spray: 1 },
  { spread: 1.38, height: 1.16, bark: 0x96846b, shadow: 0x385a33, sun: 0x98ad51, spray: 1 },
  { spread: 1.08, height: 1.69, bark: 0x736455, shadow: 0x213e29, sun: 0x74964f, spray: 0 },
  // Figueira with spreading buttresses, flamboyant, pink ipê and a
  // tall, broken forest canopy (guapuruvu). Embaúba reserves id 9.
  { spread: 1.48, height: 1.31, bark: 0x857e70, shadow: 0x1a4429, sun: 0x638d40, spray: 0 },
  { spread: 1.54, height: 1.06, bark: 0x756b61, shadow: 0x2f5a26, sun: 0x90b842, spray: 2 },
  { spread: 0.95, height: 1.15, bark: 0x887964, shadow: 0x2e512b, sun: 0x86a63d, spray: 2 },
  { spread: 1.29, height: 1.86, bark: 0x929283, shadow: 0x286038, sun: 0x90c75a, spray: 1 },
]
function crown(seed: number, lod: boolean) {
  if (seed === 9) return embauba(lod)
  const b = new Batch()
  const info = species[(seed > 9 ? seed - 1 : seed) % species.length]
  const r = rng(Math.imul(seed + 97, 1327081))
  const { spread, height, bark } = info
  const fig = seed === 14, flame = seed === 15, pioneer = seed === 17
  const leanX = r() * 0.48 - 0.24,
    leanZ = r() * 0.35 - 0.18
  const trunkY = 2.35 * height
  const trunk: Joint[] = [
    [0, -0.62, 0, 0.325],
    [0, 0.067, 0, 0.293],
    [leanX * 0.13, 0.63, leanZ * 0.09, 0.219],
    [leanX * 0.58, trunkY * 0.73, leanZ * 0.33, 0.195],
    [leanX, trunkY, leanZ, 0.184],
    [leanX * 1.3, trunkY + 0.63, leanZ - 0.081, 0.149],
    [leanX + 0.22, trunkY + 1.24, leanZ - 0.145, 0.064],
  ]
  if (fig) for (const joint of trunk) joint[3] *= 1.51
  if (pioneer) for (let j = 3; j < trunk.length; j++) trunk[j][1] += 2.67
  limb(b, lod ? trunk.filter((_, i) => i % 2 === 0 || i === trunk.length - 1) : trunk, lod ? 5 : 11, bark)
  if (!lod) {
    for (let i = 0; i < 5; i++) {
      const a = (i * tau) / 5 + 0.28 * r(),
        dx = Math.cos(a),
        dz = Math.sin(a)
      const radius = fig ? 0.625 + 0.327 * r() : 0.39 + 0.106 * r()
      limb(
        b,
        [
          [dx * radius, -0.04, dz * radius, 0.051],
          [dx * radius * 0.58, fig ? 0.185 : 0.115, dz * radius * 0.58, fig ? 0.162 : 0.098],
          [dx * 0.11, fig ? 1.34 : 0.54, dz * 0.11, fig ? 0.263 : 0.103],
        ],
        5,
        bark,
      )
    }
  }
  if (!lod && (seed === 0 || seed === 6)) bromeliad(b, trunk[4], seed)
  const broad = spread > 1.1
  const arms = fig || flame || seed === 8 || seed === 12 ? 8 : 5 + (seed % 2)
  for (let i = 0; i < arms; i++) {
    // Geometry streams are independent of level of detail. Losing a small
    // twig at distance never changes the parent branch or crown silhouette.
    const random = rng(seed * 7847321 + i * 8349117)
    const a = i * 2.399 + random() * 0.56,
      dx = Math.cos(a),
      dz = Math.sin(a)
    const fork = trunk[4 + (i % 3)]
    const dist = (1.36 + random() * 1.42) * spread
    const tipY = flame ? 5.63 + random() * 0.82 : pioneer ? 10.08 + random() * 2.12 :
      seed === 12
        ? 6.96 + random() * 0.91
        : seed === 11
          ? 4.51 + random() * 1.26
          : seed === 8
            ? 7.8 + random() * 1.24
            : (5.31 + random() * 1.18 + (i > arms - 3 ? 1.63 : 0)) * height
    const tip: Joint = [fork[0] + dx * dist, tipY, fork[2] + dz * dist, 0.033]
    const elbow: Joint = [
      fork[0] + dx * dist * 0.47 + 0.211 * dz,
      fork[1] + (tipY - fork[1]) * (broad ? 0.36 : 0.49),
      fork[2] + dz * dist * 0.42 - dx * 0.211,
      0.087,
    ]
    const shoulder: Joint = [fork[0] + dx * 0.316, fork[1] + 0.38, fork[2] + dz * 0.316, 0.108]
    const join: Joint = [fork[0], fork[1] - 0.13, fork[2], 0.119]
    limb(b, lod ? [join, elbow, tip] : [join, shoulder, elbow, tip], lod ? 3 : 6, bark)
    if (fig && !lod && i % 2 === 0) {
      // Hanging aerial roots stay above head height outside the tree pit.
      for (let k = 0; k < 3; k++) {
        const t = 0.14 * k
        const x = elbow[0] * (1 - t) + tip[0] * t, z = elbow[2] * (1 - t) + tip[2] * t
        const y = elbow[1] * (1 - t) + tip[1] * t
        limb(b, [[x, y, z, 0.036], [x + 0.055, y - 0.62, z, 0.025],
          [x - 0.045, Math.max(2.85, y - 1.74 - 0.43 * k), z + 0.071, 0.012]], 3, bark)
      }
    }
    for (let j = 0; j < 3; j++) {
      const az = a + j * 2.043 - 1.43
      const radius = (0.71 + random() * 0.51) * spread
      const tx = j === 0 ? tip[0] : tip[0] * 0.85 + Math.cos(az) * radius
      const tz = j === 0 ? tip[2] : tip[2] * 0.85 + Math.sin(az) * radius
      const ty = j === 0 ? tip[1] : tip[1] - 0.73 + random() * 1.13
      if (j !== 0 && !lod) {
        const twig: Joint = [tx, ty, tz, 0.018]
        limb(b, [[elbow[0], elbow[1], elbow[2], 0.056], twig], 5, bark)
      }
      const needles = rng(i * 8757 + j * 93887 + seed * 288991)
      const n = lod ? 4 : arms === 8 ? 14 : 19
      for (let k = 0; k < n; k++) {
        const t = k * 2.4 + needles() * 1.21
        const cx = Math.cos(t),
          cz = Math.sin(t)
        const inclination = flame ? needles() * 1.12 - 0.49 : needles() * 2.26 - 0.726
        const length = (1.36 + needles() * 0.693) * (lod ? 1.37 : 1) * Math.sqrt(spread)
        const reach = Math.cos(inclination) * length,
          up = Math.sin(inclination) * length * (broad ? 0.76 : 1)
        const w = length * (0.36 + 0.21 * needles()) * (lod ? 1.08 : 1)
        const pitch = (0.41 - needles()) * 0.69
        const slot = info.spray === 2 ? (needles() < (seed === 7 || seed === 16 ? 0.74 : 0.44) ? 2 : flame ? 1 : 0) : info.spray
        const start: XYZ = [tx - cx * 0.073, ty - 0.14, tz - cz * 0.073]
        const end: XYZ = [tx + reach * cx, ty + up, tz + reach * cz]
        const offset = (v: XYZ, s: number): XYZ => [v[0] - cz * w * s, v[1] + pitch * s, v[2] + cx * w * s]
        const paint = inclination + needles() * 0.41 > 0.41 ? info.sun : info.shadow
        const first = b.p.length / 3
        for (const v of [0, 1])
          for (const u of [0, 1]) {
            leafPoint(
              b,
              offset(v ? end : start, 2 * u - 1),
              slot,
              u,
              v,
              paint,
              0.08 + 0.91 * v,
              flame ? 2.32 : seed === 7 ? 3.4 : seed === 4 ? 3 : 2,
            )
          }
        b.ix.push(first, first + 1, first + 2, first + 2, first + 1, first + 3)
      }
    }
  }
  return finish(b)
}
export type Tree = [number, number, number, number, boolean, number?]
const CHOICES_HIGH = [9, 0, 6, 8, 1, 7, 106, 9, 3, 8, 2, 6, 17, 105, 0, 9, 7, 3, 13, 12, 11, 13, 10, 9, 17, 14]
const CHOICES_LOW = [0, 1, 6, 3, 2, 105, 0, 2, 3, 4, 8, 5, 2, 6, 0, 7, 8, 106, 9, 7, 0, 10, 11, 12, 10, 11, 12, 15, 14, 16, 14]
export class Nursery {
  cache = new Map<number, T.BufferGeometry>()
  mat: T.ShaderMaterial
  shadow: T.ShaderMaterial
  constructor(material: T.Material) {
    const { mat, shadow } = treeMaterials((material as T.ShaderMaterial).uniforms)
    this.mat = mat
    this.shadow = shadow
  }
  plant(list: Tree[], x: number, z: number, group: T.Group) {
    for (const _ of this.plantSteps(list, x, z, group)) {
      // Synchronous drain: identical placement to the sliced path.
    }
  }
  // Placement as a generator so the avenue rebuild can time-slice it
  // across frames. Every tree's style/transform comes from a per-position
  // seeded rng and batches keep Map insertion order, so yielding between
  // batches (or inside a large one) cannot change the result.
  *plantSteps(list: Tree[], x: number, z: number, group: T.Group) {
    const batches = new Map<number, Tree[]>()
    for (const tree of list) {
      const [px, y, pz, , p] = tree
      const dx = px - x
      const dz = pz - z
      const d2 = dx * dx + dz * dz
      const range = p ? 310 : 166
      if (d2 > range * range) continue
      const seed = Math.abs(Math.imul(Math.round(px * 10), 173827) ^ Math.imul(Math.round(pz * 10), 518427))
      const choices = y > 38 ? CHOICES_HIGH : CHOICES_LOW
      const style = tree[5] ?? (p ? 100 + (seed % 6) : choices[seed % choices.length])
      const lodRange = p ? 72 : 67
      const key = (d2 > lodRange * lodRange ? 256 : 0) + style
      let batch = batches.get(key)
      if (!batch) {
        batch = []
        batches.set(key, batch)
      }
      batch.push(tree)
    }
    const matrix = new T.Matrix4(),
      scale = new T.Vector3(),
      color = new T.Color()
    for (const [key, trees] of batches) {
      if (!this.cache.has(key)) {
        const id = key % 256,
          lod = key >= 256
        this.cache.set(key, id >= 100 ? palm(id - 100, lod) : crown(id, lod))
      }
      const mesh = new T.InstancedMesh(this.cache.get(key)!, this.mat, trees.length)
      yield
      for (let i = 0; i < trees.length; i++) {
        if (i && i % 256 === 0) yield
        const [px, y, pz, size] = trees[i]
        const r = rng(Math.imul(Math.round(px * 10), 177871) ^ Math.imul(Math.round(pz * 10), 177827))
        const w = size * (0.88 + r() * 0.21)
        matrix
          .makeRotationY(tau * r())
          .scale(scale.set(w, size, w * (0.89 + r() * 0.22)))
          .setPosition(px, y, pz)
        mesh.setMatrixAt(i, matrix)
        mesh.setColorAt(i, color.setRGB(0.9 + r() * 0.16, 0.92 + r() * 0.13, 0.88 + r() * 0.18))
      }
      indexInstances(mesh, 0.15)
      group.add(mesh)
      yield
    }
  }
}
// Regional crown positions are sampled only from vegetated satellite cells.
export class Forest {
  mask = new Map<number, Uint8Array>()
  chunks = new Map<number, T.Group>()
  waiting = new Set<number>()
  valid = new Set<number>()
  private failed = new Map<number, number>()
  private validRetryAt = Date.now() + 30000
  private validLoading = false
  private validLoaded = false
  // Chunk placement is time-sliced (below); cap how many chunks slice
  // concurrently so their per-frame budgets cannot stack into a hitch.
  private building = 0
  private buildQueue: (() => void)[] = []
  group = new T.Group()
  geo = new T.IcosahedronGeometry(1, 0)
  material: T.ShaderMaterial
  constructor(public city: City) {
    city.root.add(this.group)
    this.loadValid()
    this.material = new T.ShaderMaterial({
      uniforms: city.shared,
      vertexShader: `
      varying vec3 N,P,dim;
      attribute vec4 crown;
      uniform vec3 cut;
      void main(){
        vec2 delta=crown.xz-(cut.z>0.?cut.xy:cameraPosition.xz);
        float range=dot(delta,delta);
        float farWeight=smoothstep(360.*360.,520.*520.,range);
        // Negative sizes identify the secondary crowns in each 20 m grid.
        if((cut.z>0.&&range<162.*162.)||(crown.w<0.&&farWeight>=1.)){
          gl_Position=vec4(2.,2.,2.,1.);
          return;
        }
        float h=abs(crown.w);
        vec3 scale=h*mix(vec3(1.12,1.04,1.),vec3(1.58,1.04,1.62),farWeight);
        if(crown.w<0.) scale*=max(.001,1.-farWeight);
        N=position/scale;
        P=crown.xyz+position*scale;
        dim=vec3(scale.y,position.y,fract(h*7.198+crown.x*.037));
        gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
      }`,
      fragmentShader:
        atmosphere +
        `
      uniform sampler2D leaves;
      void main(){
        vec4 n=texture2D(noiseTex,P.xz*.056+P.y*.023);
        vec3 tufts=texture2D(leaves,P.xz*.017+vec2(.008,-.011)*P.y).rgb;
        vec3 norm=normalize(normalize(N)+(n.agb-.5)*1.07+vec3(tufts.r-.5,.1,tufts.g-.5)*.86);
        vec3 base=mix(vec3(.07,.145,.075),vec3(.27,.40,.185),n.g*.61+dim.z*.29);
        base*=.52+.263*dim.y+(n.a-.5)*.63+tufts.b*.53;
        base=mix(base,base*vec3(.89,1.04,1.15),smoothstep(51.,695.,P.y));
        gl_FragColor=vec4(aerial(lit(base,norm,occult(P,norm))),1.);
      }`,
    })
  }
  private loadValid() {
    if (this.validLoading || this.validLoaded) return
    this.validLoading = true
    fetchJson<number[]>('data/trees.json')
      .then((a) => {
        this.valid = new Set(a)
        this.validLoaded = true
      })
      .catch(() => (this.validRetryAt = Date.now() + 30000))
      .finally(() => (this.validLoading = false))
  }
  update(cx: number, cz: number, _alt: number) {
    if (!this.group.visible) return
    if (!this.validLoaded && !this.validLoading && Date.now() >= this.validRetryAt) {
      this.validRetryAt = Date.now() + 30000
      this.loadValid()
    }
    for (const [id, m] of this.chunks) {
      const c = this.city.cells.get(id)!
      if (c.distance > 3450 || !c.visible) {
        this.group.remove(m)
        for (const obj of m.children) (obj as T.Mesh).geometry.dispose()
        this.chunks.delete(id)
        this.mask.delete(id)
      } else {
        // Secondary crowns share a single contiguous suffix. Moving across
        // a tile only changes the instance count, never the uploaded buffer.
        for (const obj of m.children) {
          const geo = (obj as T.Mesh<T.InstancedBufferGeometry>).geometry
          const box = geo.boundingBox!
          const dx = Math.max(0, box.min.x - cx, cx - box.max.x)
          const dz = Math.max(0, box.min.z - cz, cz - box.max.z)
          const count = dx * dx + dz * dz < 615 * 615 ? geo.attributes.crown.count : obj.userData.coarse
          if (geo.instanceCount !== count) geo.instanceCount = count
        }
      }
    }
    const now = Date.now()
    for (let i = 0, n = Math.min(12, this.city.active.length); i < n; i++) {
      const c = this.city.active[i]
      if (
        !c.data ||
        c.distance > 3000 ||
        !this.valid.has(c.id) ||
        this.chunks.has(c.id) ||
        this.waiting.has(c.id) ||
        (this.failed.get(c.id) ?? 0) > now
      )
        continue
      const id = c.id
      this.waiting.add(id)
      read(file('trees', id))
        .then((data) => this.buildChunk(id, c, data))
        .catch(() => this.failed.set(id, Date.now() + 30000))
        .finally(() => this.waiting.delete(id))
    }
  }
  // Placement loop for one 2 km tile, time-sliced across frames under a
  // ~4 ms budget. Determinism is structural: each cell's rng is seeded by
  // (tile id, cell index), indices are visited in ascending order, and
  // batches keep insertion order, so slicing cannot change counts or
  // positions. The finished group is added atomically; a cell that left
  // range while slicing is discarded instead of added stale.
  private async buildChunk(
    id: number,
    c: { x: number; z: number; data?: unknown; visible: boolean; distance: number },
    data: ArrayBuffer,
  ) {
    if (!c.data || !c.visible) return
    // Reserve the slot synchronously. A queued builder does not
    // increment on wake: the finishing builder hands its slot over
    // directly (finally below), so `building` already counts it.
    // Incrementing after the await would let a fresh arrival slip in
    // during the wake microtask and stack a third slicer.
    if (this.building >= 2) await new Promise<void>((resolve) => this.buildQueue.push(resolve))
    else this.building++
    try {
      // The queue wait may outlast the cell's residency; do not build
      // a chunk only to discard it at the end.
      if (!c.data || !c.visible) return
      const bits = new Uint8Array(data)
      this.mask.set(id, bits)
      // A center and a signed size replace 16 floats per instance.
      const batches = new Map<number, { coarse: number[]; fine: number[]; bounds: T.Box3 }>()
      const center = new T.Vector3()
      let sliceStart = performance.now()
      for (let i = 0; i < bits.length; i++) {
        if (i && i % 512 === 0 && performance.now() - sliceStart > 4) {
          await yieldFrame()
          sliceStart = performance.now()
        }
        if (!bits[i]) continue
        const col = i % 200,
          row = Math.floor(i / 200)
        const r = rng(Math.imul(id + 8, 628937) ^ Math.imul(i, 8157817))
        const x = c.x + col * 10 + 1 + r() * 8,
          z = c.z + row * 10 + 1 + r() * 8
        const height = r()
        if (r() < 0.34) continue
        const y = this.city.ground(x, z)
        if (y < 0.6) continue
        const h = 2.8 + height * 3.6
        const key = Math.floor(col / 50) + 4 * Math.floor(row / 50)
        let batch = batches.get(key)
        if (!batch) {
          batch = { coarse: [], fine: [], bounds: new T.Box3() }
          batches.set(key, batch)
        }
        const extra = !!(col % 2 || row % 2)
        ;(extra ? batch.fine : batch.coarse).push(x, y + h * 0.5, z, extra ? -h : h)
        batch.bounds.expandByPoint(center.set(x, y + h * 0.5, z))
      }
      const group = new T.Group()
      for (const { coarse, fine, bounds } of batches.values()) {
        const g = new T.InstancedBufferGeometry()
        g.setAttribute('position', this.geo.attributes.position.clone())
        const crown = new Float32Array(coarse.length + fine.length)
        crown.set(coarse)
        crown.set(fine, coarse.length)
        g.setAttribute('crown', new T.InstancedBufferAttribute(crown, 4))
        g.boundingBox = bounds.expandByScalar(10.5)
        g.boundingSphere = bounds.getBoundingSphere(new T.Sphere())
        g.instanceCount = g.attributes.crown.count
        const mesh = new T.Mesh(g, this.material)
        mesh.userData.bounds = bounds
        mesh.userData.coarse = coarse.length / 4
        group.add(mesh)
      }
      if (!c.visible || c.distance > 3450) {
        for (const obj of group.children) (obj as T.Mesh).geometry.dispose()
        this.mask.delete(id)
        return
      }
      this.group.add(group)
      this.chunks.set(id, group)
      this.failed.delete(id)
      this.city.changed = true
    } finally {
      // Hand the slot to the head waiter without decrementing: it was
      // reserved for them the moment they queued behind a full house.
      const next = this.buildQueue.shift()
      if (next) next()
      else this.building--
    }
  }

}
