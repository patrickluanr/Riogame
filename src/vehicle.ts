import { parkedScale } from './collision'
import { indexInstances } from './instances'
import * as T from 'three'
import { Batch, type XYZ } from './mesh'

const graphite = 0x1e2227,
  black = 0x101419,
  chrome = 0xc6d0d5,
  smoke = 0x0b1c2c
const axles = [-1.424, 1.432]
const { smoothstep, lerp } = T.MathUtils
const tau = Math.PI * 2
const base = 0.355
const clamp = (x: number) => Math.min(1, Math.max(0, x))
const curve = (x: number) => Math.sin((clamp(x) * Math.PI) / 2)

/** Revolved tire, sidewall, alloy and recessed brake disc. Local X is the spin axis. */
function wheel(side: number, hero: boolean, utility: boolean) {
  const w = new Batch(),
    n = hero ? 32 : 10
  const point = (x: number, r: number, a: number): XYZ => [side * x, r * Math.cos(a), r * Math.sin(a)]
  const rim = utility ? 0.216 : 0.256
  const profile = [
    [-0.126, 0.001, black, 0],
    [-0.126, 0.319, black, 0],
    [-0.1, 0.355, 0x202125, 0],
    [0.1, 0.355, 0x1d1e22, 0],
    [0.124, 0.337, 0x28282a, 0],
    [0.14, rim + 0.024, 0x212124, 0],
    [0.139, rim, 0x303135, 0],
    [0.137, rim - 0.018, chrome, 3],
    [0.089, rim - 0.031, graphite, 0],
    [0.085, 0.001, 0x43454a, 0],
  ]
  if (!hero)
    profile.splice(
      0,
      profile.length,
      [-0.126, 0.001, black, 0],
      [-0.126, 0.348, black, 0],
      [0.118, 0.355, 0x1d1e22, 0],
      [0.14, rim + 0.024, 0x212124, 0],
      [0.139, rim - 0.01, chrome, 3],
      [0.106, 0.001, 0x343540, 0],
    )
  if (hero) {
    for (const x of [0.072, 0.015, -0.015, -0.072]) {
      const pos = profile.findIndex((p) => p[0] > x)
      profile.splice(
        pos,
        0,
        [x - 0.004, 0.355, 0x191b1d, 0],
        [x, 0.349, black, 0],
        [x + 0.004, 0.355, black, 0],
      )
    }
  }
  for (let i = 1; i < profile.length; i++) {
    const [x0, r0] = profile[i - 1],
      [x1, r1, c, k] = profile[i]
    for (let j = 0; j < n; j++) {
      const a = (tau * j) / n,
        b = (tau * (j + 1)) / n
      w.quad(point(x0, r0, a), point(x1, r1, a), point(x1, r1, b), point(x0, r0, b), c, k)
    }
  }
  const count = hero ? 10 : 5
  for (let i = 0; i < count; i++) {
    const a = (i * tau) / count
    const theta = a + (i % 2 ? 0.056 : -0.056)
    const p = hero ? 0.056 : 0.138
    const finish = hero && i % 2 ? 0x76828e : chrome
    w.quad(
      point(0.143, 0.032, theta - 0.35),
      point(0.132, rim - 0.014, a - p),
      point(0.132, rim - 0.014, a + p),
      point(0.143, 0.032, theta + 0.35),
      finish,
      3,
    )
    if (hero) {
      w.quad(
        point(0.143, 0.032, theta - 0.35),
        point(0.132, rim - 0.014, a - p),
        point(0.101, rim - 0.014, a - p),
        point(0.109, 0.032, theta - 0.35),
        graphite,
      )
    }
  }
  if (hero) w.bar([side * 0.101, 0, 0], [side * 0.145, 0, 0], 0.051, graphite)
  if (hero) w.bar([side * 0.145, 0, 0], [side * 0.148, 0, 0], 0.028, chrome, 3)
  return w.geo()
}

// The loft duplicates vertices for each panel. Blend across matching
// seams, preserving the hard edges at trim, panel folds and wheel arches.
// Mirrored halves have opposite winding, so align each contribution first.
function lacquerNormals(g: T.BufferGeometry) {
  g.computeVertexNormals()
  const xyz = g.getAttribute('position'), fx = g.getAttribute('fx')
  const normals = g.getAttribute('normal')
  const seams = new Map<string, number[]>()
  for (let i = 0; i < xyz.count; i++) {
    const k = fx.getX(i)
    if (k !== 1 && k !== 2) continue
    const key = [k, xyz.getX(i), xyz.getY(i), xyz.getZ(i)].join('/')
    const indices = seams.get(key)
    if (indices) indices.push(i)
    else seams.set(key, [i])
  }
  const sample = new T.Vector3(), sum = new T.Vector3(), reference = new T.Vector3()
  const original = normals.clone()
  for (const indices of seams.values()) {
    if (indices.length < 2) continue
    for (const i of indices) {
      reference.fromBufferAttribute(original, i)
      sum.copy(reference)
      for (const j of indices) {
        if (j === i) continue
        sample.fromBufferAttribute(original, j)
        const alignment = sample.dot(reference)
        if (Math.abs(alignment) > .86) sum.addScaledVector(sample, alignment > 0 ? 1 : -1)
      }
      sum.normalize()
      normals.setXYZ(i, sum.x, sum.y, sum.z)
    }
  }
}

/** Longitudinal loft of an original fastback, compact, crossover, sedan and panel van.
 * The outside of the body, window surrounds and inner wheel wells share seam vertices.
 * Forward is local -Z and the physical wheelbase is 2.856 m.
 */
export function coupe(body: number, material: T.Material, hero = false, variant = 0) {
  const group = new T.Group(),
    shell = new Batch()
  const hatch = variant === 1 || variant === 2 || variant === 4,
    van = variant === 4,
    utility = variant === 2 || van
  const sports = variant === 0
  const roof = [1.361, 1.491, 1.671, 1.448, 1.972][variant]
  const hoodH = [0.721, 0.775, 0.846, 0.791, 0.903][variant]
  const trunkH = [0.931, 0.992, 1.084, 0.962, 1.16][variant]
  const terminal = 0.897,
    halfLength = 2.234
  const corners = (u: number) => 0.175 * u ** 4
  const terminalDepth = (y: number, top: number) =>
    0.087 * (1 - smoothstep(y, 0.135, 0.47)) + 0.057 * smoothstep(y, top - 0.089, top)
  const sill = (z: number) =>
    0.137 + 0.082 * smoothstep(Math.abs(z), 1.73, halfLength) + (utility ? 0.055 : 0)
  const edge = (z: number) => 0.809 + (0.065 * (z + 1.67)) / 3.5 + (van ? 0.225 : utility ? 0.127 : 0)
  const nose = -1.024 - (utility ? 0.155 : 0)
  const brow = -0.24 - (van ? 0.24 : 0)
  const rear = hatch ? 1.76 : sports ? 0.61 : 0.814
  const trunk = hatch ? 2.159 : sports ? 1.695 : 1.49
  const pillars = [nose, brow, 0.313, 0.42, rear, trunk]
  const markers = [
    -halfLength,
    -2.157,
    -2.026,
    -1.89,
    ...pillars,
    0.0,
    0.95,
    1.89,
    2.022,
    2.126,
    2.185,
    halfLength,
  ]
  if (hero) {
    markers.push(
      -1.933,
      -1.75,
      -1.581,
      -1.35,
      -1.184,
      -1.086,
      -0.892,
      -0.76,
      -0.54,
      -0.399,
      -0.12,
      0.197,
      0.51,
      0.759,
      0.88,
      1.055,
      1.264,
      1.52,
      1.812,
      1.957,
      2.075,
      2.16,
      2.209,
    )
  }
  const clearance = 0.407
  for (const axle of axles) {
    const steps = hero ? 18 : 6
    markers.push(axle - clearance - 0.009, axle + clearance + 0.009)
    for (let i = 0; i <= steps; i++) markers.push(axle - clearance * Math.cos((i * Math.PI) / steps))
  }
  function section(z: number, s: number) {
    const offset = Math.min(...axles.map((a) => Math.abs(z - a)))
    const end = smoothstep(Math.abs(z), 1.83, halfLength)
    const arch = offset <= clearance + 0.00001
    const low = sill(z),
      under = arch ? base + Math.sqrt(Math.max(0, clearance ** 2 - offset ** 2)) : low
    const curved = 0.928 + 0.051 * (1 - smoothstep(offset, 0.02, 0.96)) - (variant === 1 ? 0.049 : 0)
    const w = lerp(curved, terminal, end)
    const top = z < 0 ? hoodH : trunkH
    const waist = lerp(edge(z), top, end)
    const front = clamp((z - nose) / (brow - nose))
    const back = clamp((trunk - z) / (trunk - rear))
    const hood = lerp(edge(z) + 0.051, top, smoothstep(-z, 1.08, halfLength))
    const lid = lerp(trunkH + 0.022, trunkH, end)
    const deck = z < 0 ? hood : lid
    const high = lerp(
      deck,
      roof - (hatch ? 0.018 : 0.073) * (z - 0.193) ** 2,
      Math.min(curve(front), curve(back)),
    )
    const h = high - waist,
      wrap = 1 - end
    const contour = (x: number, y: number): XYZ => [
      x * s,
      y,
      z - Math.sign(z) * end * (corners(x / terminal) + terminalDepth(y, top)),
    ]
    const roofWidth = lerp(w * 0.784, van ? 0.761 : utility ? 0.712 : 0.617, Math.min(front, back))
    const upper = waist - h * 0.001
    const points = [
      contour(w - 0.045 * wrap, under),
      contour(w - 0.012 * wrap, lerp(under, upper, 0.175)),
      contour(w - 0.036 * wrap, lerp(under, upper, 0.389)),
      contour(w - 0.008 * wrap, lerp(under, upper, 0.754)),
      contour(w, lerp(under, upper, 0.894)),
      contour(w - 0.023 * wrap, upper),
      contour(w * (1 - 0.12 * wrap) - end * 0.074, waist + h * 0.041),
      contour(lerp(w * 0.844, roofWidth, 0.09), waist + h * 0.11),
      contour(lerp(w * 0.844, roofWidth, 0.91), waist + h * 0.862),
      contour(roofWidth, waist + h * 0.933),
      contour(roofWidth * 0.934, waist + h * 0.964),
      contour(roofWidth * 0.825, waist + h * 0.98),
      contour(roofWidth * 0.551, waist + h * 0.992),
      contour(roofWidth * 0.29, waist + h * 0.998),
      contour(0, high),
    ]
    if (!hero) {
      points.splice(11, 3)
      points.splice(4, 1)
      points.splice(2, 1)
    }
    const underside = contour(0.526, under)
    return { points, underside, inner: contour(0.526, low), low, arch }
  }
  markers.sort((a, b) => a - b)
  for (const side of [-1, 1]) {
    let prev = section(markers[0], side)
    for (let k = 1; k < markers.length; k++) {
      const z = markers[k],
        mid = (markers[k - 1] + z) * 0.5
      if (z - markers[k - 1] < 1e-5) continue
      const next = section(z, side),
        a = prev.points,
        b = next.points
      const windscreen = mid > nose && mid < brow
      const rearWindow = !van && mid > rear && mid < trunk
      const sideWindow =
        mid > nose && mid < (van ? 0.313 : rear + 0.7 * (trunk - rear)) && (mid < 0.313 || mid > 0.42)
      const panoramic = hero && mid > -0.12 && mid < 0.51
      for (let i = 0; i < a.length - 1; i++) {
        const j = hero ? i : i <= 1 ? i : i === 2 ? 3 : i + 2
        const glass = j === 7 ? sideWindow : j >= 10 && (windscreen || rearWindow || (panoramic && j >= 11))
        const trim = ((j === 6 || j === 8) && sideWindow) || (j === 7 && mid >= 0.313 && mid < 0.42 && !van)
        const dark = i === 0 && (!prev.arch || !next.arch)
        const paint = glass ? (panoramic ? 0x09141e : smoke) : trim ? graphite : dark ? black : body
        shell.quad(a[i], a[i + 1], b[i + 1], b[i], paint, glass ? 2 : trim ? 3 : dark ? 0 : 1)
      }
      if (hero && mid > rear && mid < trunk) {
        const at = (t: number, i: number): XYZ => [
          lerp(a[i][0], b[i][0], t),
          lerp(a[i][1], b[i][1], t) + 0.005,
          lerp(a[i][2], b[i][2], t) + 0.005,
        ]
        for (let i = 10; i < 14; i++) {
          if (mid < 0.759 && i >= 13)
            shell.quad(at(0.19, i), at(0.19, i + 1), at(0.47, i + 1), at(0.47, i), 0xef2820, 27)
          if (mid > 0.759) shell.quad(at(0.42, i), at(0.42, i + 1), at(0.457, i + 1), at(0.457, i), 0x4d687e)
        }
      }
      shell.quad(a[0], prev.underside, next.underside, b[0], black)
      if (prev.arch || next.arch) {
        shell.quad(prev.underside, prev.inner, next.inner, next.underside, black)
      }
      const center = (point: XYZ): XYZ => [0, point[1], point[2]]
      shell.quad(prev.inner, center(prev.inner), center(next.inner), next.inner, black)
      if ((prev.arch || next.arch) && (hero || utility)) {
        const rim = (p: XYZ): XYZ => [p[0] + 0.008 * side, p[1], p[2]]
        const wide = (p: XYZ): XYZ => [p[0] + 0.014 * side, p[1] + 0.018, p[2]]
        shell.quad(rim(a[0]), wide(a[0]), wide(b[0]), rim(b[0]), utility ? black : body, utility ? 0 : 1)
      }
      prev = next
    }
    // Mirror stems, body-coloured shells and flush pulls.
    const y = edge(-0.688) + 0.061
    shell.bar([side * 0.752, y, -0.7], [side * 1.053, y + 0.067, -0.679], 0.024, black, 0, hero)
    if (hero) {
      shell.sphere(side * 1.035, y + 0.088, -0.688, 0.138, 0.069, 0.117, body, 1)
      shell.sphere(side * 1.035, y + 0.093, -0.619, 0.114, 0.051, 0.06, smoke, 2)
      shell.box(side * 1.041, y + 0.08, -0.798, 0.098, 0.012, 0.012, 0xf9ebce, 0, 4)
    } else shell.box(side * 1.011, y + 0.065, -0.689, 0.21, 0.121, 0.127, body, 0, 1)
    for (const z of sports ? [0.358] : van ? [0.17] : [0.207, 0.865]) {
      const p = section(z, side).points[hero ? 4 : 2]
      shell.box(p[0], p[1], z, 0.031, 0.037, 0.17, hero ? chrome : black, 0, hero ? 3 : 0)
    }
    if (variant === 2) shell.box(0.526 * side, roof - 0.009, 0.57, 0.05, 0.063, 1.83, graphite)
    if (hero) {
      // Doors, sculpted sill and the black front fender extractor.
      shell.box(side * 0.922, 0.17, 0.0, 0.082, 0.062, 1.98, graphite)
      const seam = section(0.798, side).points
      for (let i = 1; i < 5; i++) {
        const q = (v: XYZ): XYZ => [v[0] + side * 0.003, v[1], v[2]]
        shell.bar(q(seam[i]), q(seam[i + 1]), 0.008, 0x553726, 0, false)
      }
      shell.quad(
        [0.964 * side, 0.57, -0.977],
        [0.969 * side, 0.67, -0.96],
        [0.947 * side, 0.625, -0.652],
        [0.94 * side, 0.587, -0.655],
        graphite,
      )
    }
  }
  // Curved bumper faces. Each strip follows the same crease grid across
  // its width, so lamps and recesses follow the fenders under oblique views.
  for (const front of [false, true]) {
    const f = front ? -1 : 1,
      top = front ? hoodH : trunkH,
      low = sill(halfLength)
    const face = (x: number, y: number, depth = 0): XYZ => [
      x,
      y,
      f * (halfLength - corners(x / terminal) - terminalDepth(y, top) + depth),
    ]
    const band = (
      left: number,
      right: number,
      bottom: number,
      height: number,
      depth: number,
      color: number,
      kind = 0,
      rake = 0,
      slope = 0,
    ) => {
      const n = Math.max(1, Math.ceil((right - left) / (hero ? 0.059 : 0.203)))
      function vertex(i: number, high: boolean) {
        const x = lerp(left, right, i / n),
          u = Math.abs(x) / terminal
        return face(x, bottom + rake * u ** 3 + (high ? height + slope * u : 0), depth)
      }
      for (let j = 0; j < n; j++)
        shell.quad(vertex(j, false), vertex(j + 1, false), vertex(j + 1, true), vertex(j, true), color, kind)
    }
    const apron = low + (front ? 0.155 : 0.14)
    const breaks = hero
      ? [low, low + 0.06, apron, apron + 0.035, top - 0.207, top - 0.089, top - 0.048, top - 0.019, top]
      : [low, low + 0.046, apron, top - 0.089, top]
    // Stitch the bumper to the existing loft contour. Using a different
    // subdivision along these curved borders would leave hairline cracks.
    const tip = section(halfLength * f, 1)
    const roofEdge = [
      ...new Set(tip.points.filter((p) => Math.abs(p[1] - top) < 1e-6).map((p) => p[0])),
    ].sort((a, b) => a - b)
    const wall = tip.points.filter((p) => p[1] < top - 0.00001).map((p) => p[1])
    const steps = hero ? 15 : 6
    const regular = Array.from({ length: steps + 1 }, (_, i) => (terminal * i) / steps)
    const rows = [...new Set([...breaks, ...wall])].sort((a, b) => a - b)
    for (const sign of [-1, 1]) {
      let prev = [0, tip.inner[0], terminal]
      for (let j = 1; j < rows.length; j++) {
        const next = j === rows.length - 1 ? roofEdge : regular
        const dark = rows[j] <= apron
        const vertex = (x: number, y: number) => {
          const onEdge = x === terminal && y < top
          const p = face(x * sign, y)
          if (onEdge) {
            const h = wall.findIndex((t) => t > y)
            const y0 = wall[h === -1 ? wall.length - 1 : Math.max(0, h - 1)],
              y1 = h === -1 ? top : wall[h]
            if (y1 > y0) p[2] = lerp(face(x, y0)[2], face(x, y1)[2], (y - y0) / (y1 - y0))
          }
          return p
        }
        let a = 0,
          b = 0
        while (a + 1 < prev.length || b + 1 < next.length) {
          const left = vertex(prev[a], rows[j - 1]),
            right = vertex(next[b], rows[j])
          const lower = (prev[a + 1] ?? Infinity) < (next[b + 1] ?? Infinity)
          const tip = lower ? vertex(prev[++a], rows[j - 1]) : vertex(next[++b], rows[j])
          const start = shell.p.length / 3
          for (const p of [left, right, tip]) shell.point(...p, dark ? graphite : body, dark ? 0 : 1)
          shell.ix.push(start, start + 1, start + 2)
        }
        prev = next
      }
    }
    if (front) {
      const scoop = utility ? 0.375 : 0.298
      const grille = (a: number, b: number, d: number, paint: number) => {
        const h = scoop / 4
        for (let i = 0; i < 4; i++) band(a, b, low + 0.045 + i * h, h, d, paint)
      }
      grille(-0.457, 0.457, 0.014, black)
      for (const s of [-1, 1]) {
        if (hero)
          for (let i = 0; i < 6; i++) {
            const x = s * (0.04 + i * 0.073)
            grille(x - 0.008, x + 0.008, 0.024, 0x39414a)
          }
        const blade = (l: number, r: number, b: number, h: number, d: number, color: number, kind = 0) => {
          band(s > 0 ? l : -r, s > 0 ? r : -l, b, h, d, color, kind, 0.067)
        }
        blade(0.56, 0.847, low - 0.008, 0.178, 0.016, black)
        blade(0.571, 0.819, low + 0.018, 0.018, 0.024, 0x65707a, 3)
        blade(0.393, 0.872, top - 0.207, 0.103, 0.021, graphite)
        blade(0.436, 0.838, top - 0.149, 0.026, 0.033, 0xdbeeff, 4)
        if (hero) blade(0.736, 0.816, top - 0.184, 0.026, 0.036, 0xff9e34, 4)
      }
      continue
    }
    // Tinted full-width lens on the fastback, vertical clusters on the
    // taller vehicles and separated swept lamps on the smaller saloon.
    if (sports) {
      band(-0.884, 0.884, top - 0.236, 0.141, 0.014, 0x26171e, 0, 0.035)
      band(-0.87, 0.87, top - 0.233, 0.013, 0.019, black, 0, 0.035)
      band(-0.826, 0.826, top - 0.156, 0.018, 0.024, 0xe3271d, 4, 0.036)
      if (hero) {
        band(-0.841, 0.841, top - 0.098, 0.014, 0.022, chrome, 3, 0.015)
        // Diamond badge with a dark enamel inset.
        const diamond = (size: number, z: number, c: number, k: number) => {
          const center = top - 0.163
          shell.quad(
            face(-size, center, z),
            face(0, center + 0.53 * size, z),
            face(size, center, z),
            face(0, center - 0.53 * size, z),
            c,
            k,
          )
        }
        diamond(0.084, 0.035, chrome, 3)
        diamond(0.053, 0.04, graphite, 0)
      }
    }
    for (const side of [-1, 1]) {
      const lamp = (
        l: number,
        r: number,
        y: number,
        h: number,
        depth: number,
        color: number,
        kind = 0,
        slope = 0,
      ) => {
        band(side > 0 ? l : -r, side > 0 ? r : -l, y, h, depth, color, kind, sports ? 0.035 : 0.019, slope)
      }
      if (sports) {
        lamp(0.368, 0.854, top - 0.219, 0.095, 0.028, 0x741114)
        lamp(0.377, 0.844, top - 0.21, 0.034, 0.034, 0xe82619, hero ? 27 : 4)
        lamp(0.363, 0.831, top - 0.158, 0.026, 0.033, 0xff3728, 4)
        lamp(0.797, 0.845, top - 0.197, 0.067, 0.037, 0xff2619, hero ? 27 : 4)
        if (hero) {
          lamp(0.39, 0.781, top - 0.148, 0.009, 0.039, 0xff8570, 4)
          for (let i = 0; i < 6; i++) {
            const a = 0.418 + 0.062 * i
            lamp(a, a + 0.019, top - 0.198, 0.016, 0.041, 0xff6550, 27)
          }
        }
      } else if (hatch) {
        const h = van ? 0.444 : utility ? 0.207 : 0.277
        lamp(0.682, 0.88, top - h - 0.078, h, 0.024, 0x4a1014)
        lamp(0.701, 0.86, top - h - 0.05, h - 0.06, 0.03, 0xde2319, 4)
        lamp(0.712, 0.85, top - 0.208, 0.043, 0.039, 0xe7d7c2)
        if (utility) lamp(0.382, 0.697, top - 0.186, 0.073, 0.025, 0xce1d13, 4)
      } else {
        lamp(0.42, 0.866, top - 0.259, 0.088, 0.018, 0x501017, 0, 0.054)
        lamp(0.433, 0.851, top - 0.238, 0.062, 0.034, 0xe3201a, 4, 0.028)
      }
      if (hero) {
        lamp(0.63, 0.861, apron + 0.061, 0.032, 0.017, 0x86161a, 4)
        lamp(0.374, 0.744, apron - 0.02, 0.082, 0.022, black, 0, 0.071)
        lamp(0.767, 0.834, apron + 0.127, 0.07, 0.02, graphite, 0, 0.023)
        for (let i = 0; i < 3; i++) lamp(0.777, 0.827, apron + 0.149 + i * 0.022, 0.008, 0.027, 0x50545b)
      }
    }
    // Plate and folded surround, with an original decorative registration.
    const center = top - 0.34
    shell.box(0, center, 2.215, 0.598, 0.204, 0.064, black)
    shell.box(0, center, 2.251, 0.505, 0.146, 0.016, 0xeeeae1)
    shell.box(0, center + 0.057, 2.263, 0.502, 0.028, 0.013, 0x22528e)
    if (!hero) {
      shell.quad([-0.224, center - 0.056, 2.263], [0.224, center - 0.056, 2.263],
        [0.224, center + 0.037, 2.263], [-0.224, center + 0.037, 2.263], 0xeeeae1, 85)
    }
    if (hero) {
      const registration = [
        '111101111110101',
        '111010010010111',
        '111101101101111',
        '111001111001111',
        '111101111101101',
        '111001111001111',
        '110101101101110',
      ]
      registration.forEach((bits, i) => {
        for (let j = 0; j < bits.length; j++)
          if (bits[j] === '1') {
            shell.box(
              -0.194 + i * 0.056 + (j % 3) * 0.016,
              center + 0.024 - Math.floor(j / 3) * 0.018,
              2.264,
              0.015,
              0.017,
              0.01,
              0x142028,
            )
          }
      })
      for (const sign of [-1, 1]) shell.box(0.227 * sign, center - 0.01, 2.264, 0.011, 0.011, 0.01, graphite)
    }
  }

  if (hero) {
    // Smooth raised aerofoil with molded end plates and two support pylons.
    const foil = (u: number, fraction: number, top: boolean): XYZ => {
      const end = u * u
      return [
        u * 0.897,
        0.992 + 0.026 * end + 0.049 * fraction + (top ? 0.032 : 0),
        1.917 + 0.204 * fraction - 0.169 * end,
      ]
    }
    for (let j = 0; j < 22; j++) {
      const a = -1 + j / 11,
        b = a + 1 / 11
      for (const top of [false, true]) {
        shell.quad(
          foil(a, 0, top),
          foil(b, 0, top),
          foil(b, 1, top),
          foil(a, 1, top),
          top ? 0x262a2e : graphite,
          top ? 3 : 0,
        )
      }
      for (const t of [0, 1])
        shell.quad(foil(a, t, true), foil(b, t, true), foil(b, t, false), foil(a, t, false), black)
    }
    for (const s of [-1, 1]) {
      shell.box(0.536 * s, 0.968, 1.94, 0.072, 0.131, 0.112, graphite, 0, 3, 0.392)
      shell.quad(foil(s, 0, true), foil(s, 1, true), foil(s, 1, false), foil(s, 0, false), body, 1)
      shell.box(0.887 * s, 1.043, 1.844, 0.021, 0.09, 0.211, graphite, 0, 0, -0.218)
      // Rolled twin tailpipes and lower diffuser.
      for (const x of [0.542, 0.706]) {
        const point = (angle: number, r: number, length: number): XYZ => [
          s * x + Math.cos(angle) * r,
          0.298 + Math.sin(angle) * r,
          length,
        ]
        for (let i = 0; i < 20; i++) {
          const a = (tau * i) / 20,
            b = (tau * (i + 1)) / 20
          shell.quad(
            point(a, 0.074, 1.965),
            point(b, 0.074, 1.965),
            point(b, 0.074, 2.246),
            point(a, 0.074, 2.246),
            0x7e8389,
            3,
          )
          shell.quad(
            point(a, 0.074, 2.246),
            point(b, 0.074, 2.246),
            point(b, 0.06, 2.254),
            point(a, 0.06, 2.254),
            chrome,
            3,
          )
          shell.quad(
            point(a, 0.06, 2.254),
            point(b, 0.06, 2.254),
            point(b, 0, 2.234),
            point(a, 0, 2.234),
            0x090e14,
          )
        }
      }
    }
    for (let i = -3; i <= 3; i++) shell.box(i * 0.133, 0.219, 2.078, 0.022, 0.12, 0.324, black, 0, 0, -0.117)
  }
  const panels = shell.geo()
  let finish = material
  if (hero && material instanceof T.ShaderMaterial) {
    lacquerNormals(panels)
    finish = new T.ShaderMaterial({
      defines: { ...material.defines, COUPE: 1 },
      vertexShader: material.vertexShader, fragmentShader: material.fragmentShader,
      uniforms: material.uniforms, side: material.side,
    })
  }
  group.add(new T.Mesh(panels, finish))
  const wheels: T.Mesh[] = []
  for (const z of axles)
    for (const side of [-1, 1]) {
      const rim = new T.Mesh(wheel(side, hero, utility), material)
      rim.position.set((variant === 1 ? 0.802 : 0.839) * side, base - (hero ? 0.01 : 0.017), z)
      wheels.push(rim)
      group.add(rim)
    }
  return { group, wheels }
}
// Static traffic shares one GPU geometry per silhouette and per-instance paint.
export class Parking {
  templates: T.BufferGeometry[] = []
  parked: { matrix: T.Matrix4; tint: T.Color }[][] = []
  material: T.Material
  constructor(material: T.Material) {
    this.material = material
    for (let i = 0; i < 5; i++) {
      const parts = coupe(0xffffff, material, false, i).group
      parts.updateMatrixWorld()
      const b = new Batch()
      for (const mesh of parts.children as T.Mesh[]) {
        const g = mesh.geometry,
          idx = g.index!,
          p = g.getAttribute('position'),
          rgb = g.getAttribute('tint'),
          fx = g.getAttribute('fx'),
          uv = g.getAttribute('uv')
        const v = new T.Vector3()
        const base = b.p.length / 3
        for (let j = 0; j < p.count; j++) {
          v.fromBufferAttribute(p, j).applyMatrix4(mesh.matrixWorld)
          const color =
            (Math.round(rgb.getX(j) * 255) << 16) +
            (Math.round(rgb.getY(j) * 255) << 8) +
            Math.round(rgb.getZ(j) * 255)
          b.point(v.x, v.y, v.z, color, fx.getX(j), uv.getX(j), uv.getY(j))
        }
        for (let j = 0; j < idx.count; j++) b.ix.push(base + idx.getX(j))
        g.dispose()
      }
      this.templates.push(b.geo())
      this.parked.push([])
    }
  }
  add(x: number, y: number, z: number, yaw: number, pitch: number, seed: number) {
    const type = seed % 5,
      size = parkedScale[type]
    const paint = [
      0xcbc7bf, 0x972a21, 0x15212f, 0xdadddf, 0xc4ccca, 0x215077, 0x454349, 0xf2eee5, 0x32473c, 0xf6f2eb,
      0x73797c, 0x25374b, 0xbd673a, 0xe6ad17, 0x822121, 0xebedeb,
    ]
    const color = paint[Math.floor(seed / 13) % paint.length]
    const tint = new T.Color().setHex(color, T.LinearSRGBColorSpace)
    const matrix = new T.Matrix4().compose(
      new T.Vector3(x, y, z),
      new T.Quaternion().setFromEuler(new T.Euler(pitch, -yaw, 0, 'YXZ')),
      new T.Vector3(0.94, 1, size),
    )
    this.parked[type].push({ matrix, tint })
  }
  emit(root: T.Group) {
    this.parked.forEach((cars, i) => {
      if (!cars.length) return
      const m = new T.InstancedMesh(this.templates[i], this.material, cars.length)
      cars.forEach((v, j) => {
        m.setMatrixAt(j, v.matrix)
        m.setColorAt(j, v.tint)
      })
      indexInstances(m)
      root.add(m)
      cars.length = 0
    })
  }
}
