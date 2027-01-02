import { shelters } from './fuelRoofs'
// Local service entrances use the same surveyed points as the GPS.
import { read } from './data'
import { Bucket } from './surface'
import { body, type Body } from './collision'
import type { Footprint, StreetMap } from './streetMap'
import type { Batch, XYZ } from './mesh'

const styles: Record<string, [number, number]> = {
  Posto: [0x126761, 0xffb932],
  Polícia: [0x173f78, 0xeeeeea],
  Bombeiros: [0xae2223, 0xf8bc36],
  Hospital: [0x086888, 0xfafafa],
  Clínica: [0x008677, 0xeaeee9],
  Correios: [0xfbbb17, 0x125394],
  Escola: [0x195497, 0x89ceeb],
  Biblioteca: [0x87382b, 0xffdc93],
  Mercado: [0xa9392f, 0xffbe40],
}
type Site = [string, number, number, string]
export async function serviceIndex() {
  const index = new Bucket<Site>(100)
  const rows: Site[] = JSON.parse(new TextDecoder().decode(await read('data/destinations.bin')))
  for (const row of rows) {
    const [, x, z, k] = row
    if (Object.hasOwn(styles, k)) index.add(row, x - 170, z - 170, x + 170, z + 170)
  }
  return index
}

function identity(name: string, k: string): [string, number, number] {
  if (k === 'Posto') {
    if (/ipiranga/i.test(name)) return ['Ipiranga', 0xffc20a, 0x164a93]
    if (/shell/i.test(name)) return ['Shell', 0xfac326, 0xd32d23]
    if (/petrobr|\bbr\b/i.test(name)) return ['BR', 0x00815b, 0xffd631]
    if (/^al[eê](?: |$)/i.test(name)) return ['ALE', 0x174686, 0xe52f36]
  }
  if (k === 'Polícia' && /delegacia|polícia civil|\bDP\b/i.test(name)) return ['POLÍCIA CIVIL', 0x272a2c, 0xe0b457]
  if (k === 'Polícia' && /militar|PMERJ|UPP|BPM/i.test(name)) return ['PMERJ', 0x174784, 0xeeeeef]
  return [k.toUpperCase(), ...styles[k]]
}
const white = 0xebece6,
  dark = 0x23303b,
  steel = 0xa0aaaf
type Pose = { x: number; y: number; z: number; a: number }
type Fix = (q: Body) => void
function kit(b: Batch, pose: Pose, fix: Fix) {
  const { x, y, z, a } = pose,
    c = Math.cos(a),
    s = Math.sin(a)
  const p = (u: number, h: number, v = 0): XYZ => [x + c * u + s * v, y + h, z + s * u - c * v]
  function box(u: number, h: number, v: number, w: number, t: number, d: number, color: number, m = 0) {
    b.box(...p(u, h, v), w, t, d, color, -a, m)
  }
  function solid(u: number, v: number, w: number, d: number) {
    const [x, , z] = p(u, 0, v)
    fix(body(x, z, a, w / 2, d / 2))
  }
  function plate(h: number, v: number, w: number, t: number, slot: number) {
    for (const side of [1, -1]) {
      const q = (u: number, r: number) => p(u * side, h + r, side * v)
      b.quad(q(w / 2, -t / 2), q(-w / 2, -t / 2), q(-w / 2, t / 2), q(w / 2, t / 2), 0xffffff, 30, 1, 1, slot)
    }
  }
  return { box, solid, p, plate }
}

// Local Y follows each island's pavement. The canopy remains level across bays.
function island(
  b: Batch,
  pose: Pose,
  fix: Fix,
  slot: number,
  base: number,
  accent: number,
  w: number,
  d: number,
  map: StreetMap,
  free: (x: number, z: number, r: number) => boolean,
  signs: string[],
  label: string,
  lights: XYZ[],
) {
  const roof = kit(b, pose, fix),
    { box, p, plate } = roof
  const height = w > 10 ? 5.35 : 4.72
  const reserve = (key: string) => {
    const found = signs.indexOf(key)
    return found >= 0 ? found : signs.length < 47 ? signs.push(key) - 1 : slot
  }
  const display = reserve('@pump|' + label + '|' + base + '|' + accent)
  const price = reserve('@price|' + label + '|' + base + '|' + accent)
  const roofSign = slot
  signs[slot] = '@brand|' + label + '|' + base + '|' + accent
  const steelWhite = 0xd9dedc
  box(0, height, 0, w, 0.77, d, base)
  box(0, height + 0.413, 0, w + 0.08, 0.095, d + 0.08, steel, 3)
  box(0, height - 0.322, 0, w + 0.08, 0.153, d + 0.08, accent)
  box(0, height - 0.432, 0, w - 0.09, 0.092, d - 0.09, steelWhite)
  box(0, height - 0.49, 0, w - 0.16, 0.026, d - 0.16, dark)
  for (let i = 0, n = Math.ceil(d / 0.41); i < n; i++)
    box(0, height - 0.524, d * ((i + 0.5) / n - 0.5), w - 0.17, 0.06, d / n - 0.017, 0xeeeae0)
  // Folded fascia returns and vertical expansion joints.
  for (const r of [-1, 1]) {
    for (let i = 1; i < w / 2; i++)
      box(w * (i / Math.ceil(w / 2) - 0.5), height + 0.049, r * (d / 2 + 0.005), 0.015, 0.54, 0.012, steel)
    for (let i = 1; i < d / 2; i++)
      box(r * (w / 2 + 0.005), height + 0.049, d * (i / Math.ceil(d / 2) - 0.5), 0.012, 0.54, 0.015, steel)
    box(0, height - 0.225, r * (d / 2 + 0.02), w, 0.039, 0.042, white)
    box(r * (w / 2 + 0.02), height - 0.225, 0, 0.042, 0.039, d, white)
  }
  plate(height + 0.07, d / 2 + 0.028, Math.min(2.95, w - 0.2), 0.54, roofSign)
  kit(b, { ...pose, a: pose.a + Math.PI / 2 }, fix).plate(
    height + 0.07,
    w / 2 + 0.028,
    Math.min(2.92, d - 0.2),
    0.54,
    roofSign,
  )
  const count = Math.min(5, Math.max(1, Math.round(w / 6.6)))
  const rows = d > 15 ? 2 : 1
  const placed: number[][] = []
  for (let i = 0; i < count; i++)
    for (let j = 0; j < rows; j++) {
      let found = false
      const x = w * ((i + 0.5) / count - 0.5),
        z = d * ((j + 0.5) / rows - 0.5)
      for (const shift of [0, -0.9, 0.9, -1.65, 1.65]) {
        const u = x + shift
        if (Math.abs(u) > w / 2 - 0.82 || placed.some(([a, v]) => Math.hypot(a - u, v - z) < 4.4)) continue
        const [px, , pz] = p(u, 0, z)
        const y = map.locate(px, pz, false).ground
        if (y < 0.22 || Math.abs(y - pose.y) > 0.94) continue
        let ok = true
        for (const l of [-1.7, -0.86, 0, 0.86, 1.7]) {
          const [sx, , sz] = p(u, 0, z + l)
          if (!free(sx, sz, 0.731) || Math.abs(map.locate(sx, sz, false).ground - y) > 0.21) {
            ok = false
            break
          }
        }
        if (!ok) continue
        const at = { x: px, y, z: pz, a: pose.a }
        const number = i + 1 + count * j
        dispenser(
          b,
          at,
          fix,
          base,
          accent,
          display,
          height + pose.y - y,
          number,
          reserve('@bay|' + String(number).padStart(2, '0') + '|' + base + '|' + accent),
        )
        placed.push([u, z])
        found = true
        break
      }
      if (!found) continue
      box(x, height - 0.612, z, Math.min(w / count, 4.7), 0.118, 0.345, steel, 3)
      for (const s of [-1, 1]) {
        const dx = x + s * Math.min((w / count) * 0.36, 2.27)
        for (const k of [-1, 1]) {
          box(dx, height - 0.573, z + k * 1.48, 0.61, 0.06, 0.729, steel, 3)
          box(dx, height - 0.614, z + k * 1.48, 0.54, 0.03, 0.662, 0xfffcec)
        }
      }
      lights.push(p(x, height - 0.8, z))
    }
  // Cast concrete panels drape across the lot. Keep road and pavement edges.
  if (w > 7) {
    const nx = Math.ceil(w / 2.15),
      nz = Math.ceil(d / 2.15)
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < nz; j++) {
        const u = w * (i / nx - 0.5),
          v = d * (j / nz - 0.5)
        const sample = (a: number, c: number): XYZ => {
          const [x, , z] = p(a, 0, c)
          return [x, map.locate(x, z, false).ground + 0.035, z]
        }
        const corners = [
          sample(u + 0.014, v + 0.014),
          sample(u + w / nx - 0.014, v + 0.014),
          sample(u + w / nx - 0.014, v + d / nz - 0.014),
          sample(u + 0.014, v + d / nz - 0.014),
        ]
        if (corners.some(([x, y, z]) => Math.abs(y - pose.y) > 0.36 || map.buildingAt?.(x, z, 0.01))) continue
        const shade = (i * 3 + j * 7) % 4
        b.quad(corners[0], corners[1], corners[2], corners[3], 0xaca9a3 - shade * 0x030303, 0)
      }
  }
  // A suspended price board, seen from either drive-in direction.
  if (w > 8) {
    const u = -w / 2 + Math.min(2.72, w * 0.22)
    const v = d / 2 - 0.42
    for (const s of [-1, 1])
      b.bar(p(u + s * 1.09, height - 0.46, v), p(u + s * 1.09, height - 1.07, v), 0.022, steel, 3)
    const board = kit(b, { ...pose, x: p(u, 0, v)[0], z: p(u, 0, v)[2] }, fix)
    board.box(0, height - 1.35, 0, 2.86, 0.74, 0.16, dark, 3)
    board.plate(height - 1.35, 0.09, 2.78, 0.665, reserve('@tarifa|' + label + '|' + base + '|' + accent))
  }
  // Freestanding roadside mast with an illuminated stack of product prices.
  for (const side of [-1, 1])
    for (const end of [1, -1]) {
      const u = side * (w / 2 - 0.83),
        v = end * (d / 2 + 1.24)
      const [x, , z] = p(u, 0, v)
      if (!free(x, z, 0.98) || placed.some(([a, t]) => Math.hypot(a - u, t - v) < 3.5)) continue
      const y = map.locate(x, z, false).ground
      if (Math.abs(y - pose.y) > 0.46) continue
      const mast = kit(b, { x, y, z, a: pose.a + Math.PI / 2 }, fix)
      mast.solid(0, 0, 1.53, 0.58)
      mast.box(0, 0.09, 0, 1.57, 0.46, 0.68, 0x888989)
      for (const s of [-1, 1]) mast.box(s * 0.686, 2.95, 0, 0.131, 5.75, 0.366, steel, 3)
      mast.box(0, 4.99, 0, 1.69, 1.55, 0.45, base)
      mast.plate(5, 0.235, 1.61, 0.87, roofSign)
      mast.box(0, 4.25, 0, 1.72, 0.17, 0.47, accent)
      mast.box(0, 2.56, 0, 1.4, 2.81, 0.38, dark)
      mast.plate(2.57, 0.201, 1.33, 2.72, price)
      return
    }
}

function dispenser(
  b: Batch,
  pose: Pose,
  fix: Fix,
  base: number,
  accent: number,
  display: number,
  height: number,
  number: number,
  bay: number,
) {
  const { box, p, solid } = kit(b, pose, fix)
  solid(0, 0, 1.16, 4.18)
  box(0, 0, 0, 1.16, 0.34, 4.18, accent)
  box(0, 0.174, 0, 1.11, 0.04, 4.12, 0x878e92)
  box(0, height * 0.5 - 0.2, 0, 0.54, height - 0.44, 0.52, white)
  box(0, 1.4, 0, 0.55, 0.23, 0.53, base)
  for (let i = 0; i < 5; i++) box(0, height - 0.8 - i * 0.108, 0, 0.59, 0.052, 0.57, steel, 3)
  // Aisle flags, extinguisher and engine-oil rack integrated with each pedestal.
  const rack = number % 2 === 0
  for (const side of [-1, 1]) {
    const face = kit(b, { ...pose, a: pose.a + Math.PI / 2 }, fix)
    if (side === 1) {
      face.box(0, height - 1.41, 0, 0.69, 0.69, 0.572, base)
      face.plate(height - 1.41, 0.299, 0.64, 0.63, bay)
    }
    if (rack && side > 0) {
      box(side * 0.352, 1.39, 0, 0.15, 1.42, 0.731, steel)
      for (let l = 0; l < 4; l++) {
        const h = 0.71 + l * 0.332
        box(side * 0.406, h, 0, 0.281, 0.038, 0.776, base)
        for (let i = -2; i <= 2; i++) {
          const v = i * 0.14,
            c = [0x243644, 0xd9a322, 0xb5b4a9, 0x963628][(i + 2 + l) % 4]
          box(side * 0.455, h + 0.127, v, 0.092, 0.214, 0.115, c)
          box(side * 0.455, h + 0.254, v, 0.053, 0.044, 0.061, dark)
          box(side * 0.506, h + 0.125, v, 0.013, 0.079, 0.089, white)
        }
      }
    } else {
      const x = side * 0.399
      b.bar(p(x, 0.41, 0), p(x, 1.008, 0), 0.109, 0xbd241b, 3)
      b.sphere(...p(x, 1.009, 0), 0.11, 0.087, 0.11, 0xbd241b)
      b.bar(p(x, 0.62, 0), p(x, 0.798, 0), 0.111, white, 3)
      box(x, 1.12, -0.056, 0.062, 0.052, 0.203, dark)
      b.bar(p(x, 1.11, -0.1), p(x, 0.61, -0.162), 0.016, dark, 3)
      box(x, 1.94, 0, 0.063, 0.31, 0.321, 0xc73529)
      box(x + side * 0.034, 1.94, 0, 0.012, 0.198, 0.072, white)
    }
  }
  for (const side of [-1, 1]) {
    const v = side * 0.985
    box(0, 0.8, v, 0.61, 1.24, 0.922, base)
    box(0, 0.276, v, 0.68, 0.13, 0.978, dark)
    box(0, 1.52, v, 0.688, 0.72, 1.06, white)
    box(0, 1.91, v, 0.72, 0.107, 1.09, accent)
    box(0, 1.975, v, 0.724, 0.035, 1.1, dark)
    const face = kit(b, { ...pose, x: p(0, 0, v)[0], z: p(0, 0, v)[2], a: pose.a + Math.PI / 2 }, fix)
    face.plate(1.535, 0.348, 0.994, 0.59, display)
    for (const s of [-1, 1]) {
      const nozzle = s < 0 ? 0x259853 : 0xd34426
      for (let i = 0; i < 6; i++) box(s * 0.309, 0.46 + 0.043 * i, v, 0.017, 0.016, 0.53, dark)
      box(s * 0.318, 1.078, v, 0.042, 0.128, 0.84, white)
      box(s * 0.338, 1.078, v, 0.018, 0.09, 0.69, nozzle)
      const z = v + side * 0.536
      // Weighted hose sag with a raised loop and a metal spout.
      let last = p(s * 0.205, 1.79, z)
      for (let i = 1; i <= 13; i++) {
        const t = i / 13
        const q = p(
          s * (0.205 + 0.15 * t + 0.147 * Math.sin(t * Math.PI)),
          1.79 - 0.54 * t - 1.106 * Math.sin(Math.PI * t),
          z + side * (0.207 * Math.sin(t * Math.PI) + 0.08 * t),
        )
        b.bar(last, q, 0.022, 0x161c1e, 3)
        last = q
      }
      const top = p(0.371 * s, 1.46, z + 0.033 * side)
      b.bar(last, top, 0.052, nozzle, 3)
      b.bar(top, p(0.255 * s, 1.51, z - 0.046 * side), 0.018, steel, 3)
      b.bar(p(s * 0.33, 0.24, 1.806 * side), p(s * 0.33, 0.81, 1.806 * side), 0.053, accent, 3)
    }
    b.bar(p(-0.33, 0.81, 1.806 * side), p(0.33, 0.81, 1.806 * side), 0.053, accent, 3)
  }
}

function entry(b: Batch, pose: Pose, fix: Fix, w: number, k: string, slot: number, base: number, accent: number) {
  const { box, solid, p, plate } = kit(b, pose, fix)
  const fire = k === 'Bombeiros',
    health = k === 'Clínica' || k === 'Hospital',
    school = k === 'Escola'
  solid(0, 0.135, w, 0.31)
  box(0, 1.52, 0.074, w, 3.44, 0.17, white)
  box(0, 2.94, 0.205, w, 0.7, 0.22, base)
  box(0, 2.54, 0.47, w + 0.12, 0.124, 0.98, accent)
  plate(2.95, 0.323, Math.min(4.9, w - 0.18), 0.61, slot)
  for (const s of [-1, 1]) {
    box(s * (w * 0.5 - 0.14), 1.23, 0.18, 0.28, 2.66, 0.24, base)
    box(s * w * 0.32, 2.47, 0.78, 0.7, 0.032, 0.125, white)
  }
  if (k === 'Posto') {
    // Narrow urban stations where the mapped roof already occupies the parcel.
    // Recess the equipment against the existing building, keeping the lane open.
    for (const r of [-1, 1]) {
      const u = r * w * 0.235
      box(u, 1.13, 0.18, w * 0.44, 2.49, 0.09, 0x384d55, 2)
      box(u, 0.72, 0.305, 0.73, 1.59, 0.26, base)
      box(u, 1.43, 0.328, 0.74, 0.51, 0.29, white)
      box(u, 1.45, 0.48, 0.53, 0.32, 0.03, dark)
      for (let i = 0; i < 3; i++) box(u, 1.36 + i * 0.09, 0.5, 0.34, 0.03, 0.02, 0xb5e99e)
      for (const side of [-1, 1]) {
        const t = u + side * 0.39
        b.bar(p(t, 1.46, 0.32), p(t + side * 0.12, 0.39, 0.34), 0.019, dark, 3)
        b.bar(p(t + side * 0.12, 0.39, 0.34), p(t, 0.22, 0.35), 0.019, dark, 3)
        b.bar(p(t, 0.22, 0.35), p(t, 1.06, 0.42), 0.019, dark, 3)
        box(t, 1.06, 0.42, 0.076, 0.27, 0.09, side > 0 ? 0x16994c : 0xe84e2b)
      }
      solid(u, 0.36, 1.07, 0.28)
    }
  } else if (fire) {
    for (let i = 0; i < 13; i++) box(0, 0.08 + i * 0.19, 0.19, w - 0.62, 0.183, 0.052, i === 5 ? accent : base)
    for (let i = -1; i <= 1; i++) box(i * w * 0.24, 1.6, 0.226, w * 0.19, 0.31, 0.044, dark, 2)
    for (const s of [-1, 1])
      for (let i = 0; i < 6; i++)
        box(s * (w / 2 - 0.135), 0.15 + i * 0.31, 0.314, 0.24, 0.155, 0.02, i % 2 ? dark : accent)
  } else {
    const d = Math.min(0.91, w * 0.208)
    for (const s of [-1, 1]) {
      box(s * d * 0.5, 1.22, 0.19, d - 0.025, 2.43, 0.052, 0x244452, 2)
      box(s * 0.072, 1.18, 0.244, 0.031, 0.65, 0.052, steel, 3)
      box(s * d * 0.5, 0.92, 0.22, d, 0.117, 0.018, accent)
      if (w > 4.4) {
        const u = s * (w * 0.25 + d * 0.5 - 0.06),
          span = w * 0.5 - d - 0.53
        box(u, 1.49, 0.192, span, 1.45, 0.067, 0x355369, 2)
        box(u, 0.75, 0.227, span + 0.07, 0.079, 0.14, steel)
        for (let i = -2; i <= 2; i++) box(u + span * i * 0.19, 1.49, 0.235, 0.032, 1.45, 0.041, steel, 3)
        if (health) {
          box(u, 1.5, 0.265, 0.46, 0.147, 0.03, white)
          box(u, 1.5, 0.266, 0.147, 0.46, 0.033, white)
        }
      }
    }
    if (school || k === 'Polícia') {
      for (let i = -6; i <= 6; i++) box((i * d) / 6, 1.25, 0.267, 0.029, 2.48, 0.038, base, 3)
      box(0, 0.56, 0.268, d * 2, 1.12, 0.04, base)
    }
    if (k === 'Correios') {
      box(w * 0.36, 0.88, 0.285, 0.49, 0.69, 0.2, base)
      box(w * 0.36, 1.066, 0.39, 0.36, 0.061, 0.02, dark)
    }
    if (k === 'Mercado')
      for (let i = -6; i <= 6; i++) box((w * i) / 13, 2.46, 0.98, w / 13, 0.275, 0.06, i % 2 ? white : base)
    if (k === 'Polícia') {
      box(0, 0.36, 0.212, w - 0.15, 0.51, 0.12, base)
      box(0, 0.706, 0.228, w - 0.22, 0.064, 0.128, accent)
      for (const s of [-1, 1]) {
        const x = s * (w * 0.5 - 0.14)
        box(x, 1.43, 0.315, 0.215, 0.42, 0.11, steel, 3)
        box(x, 1.47, 0.379, 0.157, 0.19, 0.026, dark)
        for (let i = 0; i < 5; i++) box(x, 1.437 + i * 0.026, 0.397, 0.113, 0.008, 0.017, steel)
        box(x, 1.305, 0.384, 0.063, 0.061, 0.033, accent)
        box(x, 2.068, 0.31, 0.149, 0.286, 0.129, white)
      }
      for (const s of [-1, 1]) box(s * 0.114, 1.201, 0.317, 0.039, 0.46, 0.053, steel, 3)
      b.bar(p(-w * 0.42, 2.55, 0.84), p(-w * 0.42, 2.28, 0.84), 0.025, dark)
      box(-w * 0.42, 2.29, 0.868, 0.12, 0.105, 0.277, white)
      box(-w * 0.42, 2.29, 1.015, 0.081, 0.068, 0.02, dark)
    }
  }
}

export function services(
  b: Batch,
  map: StreetMap,
  rows: Site[],
  x: number,
  z: number,
  signs: string[],
  fix: Fix,
  free: (x: number, z: number, r: number) => boolean,
  lights: XYZ[] = [],
) {
  const used = new Map<Footprint, number>()
  for (const [name, u, v, k] of rows) {
    if (Math.hypot(x - u, z - v) > 165 || signs.length >= 45) continue
    const [label, base, accent] = identity(name, k)
    const key = '@' + [label, name, base, accent].join('|')
    const slot = () => signs.push(key) - 1
    const road = map.locate(u, v, false).nearest
    const a = road ? Math.atan2(road.dz, road.dx) : 0
    function fit(w: number, d: number, across = false) {
      const angle0 = a + (across ? Math.PI / 2 : 0)
      const c = Math.cos(angle0),
        s = Math.sin(angle0)
      for (const r of [0, 3, 6, 9, 12, 15]) {
        for (let j = 0; j < (r ? 12 : 1); j++) {
          const angle = (j * Math.PI) / 6
          const x = u + r * Math.cos(angle),
            z = v + r * Math.sin(angle)
          const y = map.locate(x, z, false).ground
          if (y < 0.35 || !free(x, z, 0.7)) continue
          let ok = true
          for (let i = -w / 2; ok && i <= w / 2 + 0.01; i += w / Math.ceil(w / 1.2))
            for (let l = -d / 2; l <= d / 2 + 0.01; l += d / Math.ceil(d / 1.2)) {
              const px = x + c * i + s * l,
                pz = z + s * i - c * l
              if (!free(px, pz, 0.79) || Math.abs(map.locate(px, pz, false).ground - y) > 0.135) {
                ok = false
                break
              }
            }
          if (ok) return { x, y, z, a: angle0 }
        }
      }
    }
    if (k === 'Posto') {
      const measured = shelters.get([u, v].join(','))
      if (measured) {
        const [x, z, a, w, d] = measured
        const y = map.locate(x, z, false).ground
        island(b, { x, y, z, a }, fix, slot(), base, accent, w, d, map, free, signs, label, lights)
        continue
      }
      const wide = fit(10.8, 5.6) ?? fit(10.8, 5.6, true)
      const standard = wide ? undefined : fit(5.3, 5.6)
      const pose = wide ?? standard ?? fit(3.26, 4.46) ?? fit(3.26, 4.46, true)
      if (pose) {
        island(
          b,
          pose,
          fix,
          slot(),
          base,
          accent,
          wide ? 10.8 : standard ? 5.3 : 3.26,
          wide || standard ? 5.6 : 4.46,
          map,
          free,
          signs,
          label,
          lights,
        )
        continue
      }
    }
    let best = Infinity,
      wall: { pose: Pose; f: Footprint; w: number; edge: number } | undefined
    const host = map.buildingAt(u, v, 0)
    for (const f of map.obstacles) {
      if (
        f.landmark ||
        used.has(f) ||
        f.h < 3.26 ||
        Math.hypot(f.x - u, f.z - v) > f.radius + 13 ||
        (host && host !== f)
      )
        continue
      const ring = f.v
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        const dx = ring[i] - ring[j],
          dz = ring[i + 1] - ring[j + 1],
          len = Math.hypot(dx, dz)
        if (len < 3.4) continue
        const a = Math.atan2(dz, dx),
          c = dx / len,
          s = dz / len
        const x = ring[j] + dx * 0.5,
          z = ring[j + 1] + dz * 0.5,
          w = Math.min(len - 0.35, k === 'Bombeiros' ? 6.8 : 5.8)
        const dist = Math.hypot(x - u, z - v)
        if (dist > (host ? 55 : 14)) continue
        const street = map.locate(x, z, false)
        const score = dist + Math.min(30, Math.abs(street.off)) * 0.7
        if (score >= best) continue
        const y = map.locate(x + s * 0.48, z - c * 0.48, false).ground
        if (y < 0.35 || y + 3.22 > f.y + f.h + 0.15) continue
        let ok = true
        for (let n = -4; n <= 4; n++) {
          const px = x + (c * w * n) / 8 + s * 0.62,
            pz = z + (s * w * n) / 8 - c * 0.62
          if (!free(px, pz, 0.42) || Math.abs(map.locate(px, pz, false).ground - y) > 0.32) {
            ok = false
            break
          }
        }
        if (ok) {
          best = score
          wall = { pose: { x, y, z, a }, f, w, edge: j }
        }
      }
    }
    if (wall) {
      used.set(wall.f, wall.edge)
      entry(b, wall.pose, fix, wall.w, k, slot(), base, accent)
    } else {
      const pose = fit(0.97, 0.43)
      if (!pose) continue
      const { box, solid, plate } = kit(b, pose, fix)
      solid(0, 0, 1.02, 0.34)
      for (const r of [-1, 1]) box(r * 0.433, 1.85, 0, 0.085, 4.14, 0.145, steel, 3)
      box(0, 3.17, 0, 1.19, 1.48, 0.26, base)
      box(0, 2.42, 0, 1.22, 0.15, 0.28, accent)
      plate(3.21, 0.14, 1.125, 1.31, slot())
    }
  }
  return used
}
