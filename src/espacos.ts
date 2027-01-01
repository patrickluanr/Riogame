import { stations } from './metro'
import { bikeDetails } from './orla'
import { read } from './data'
import { Batch, type XYZ } from './mesh'
import { Bucket } from './surface'
import { bench, bin } from './furniture'
import { rng } from './roads'

export type Facility = [
  number,
  number,
  'bench' | 'rack' | 'bike' | 'metro' | 'gym' | 'imperial' | 'phone' | 'hydrant' | 'bin' | 'agua',
  string,
]
export type Court = [
  x: number,
  z: number,
  angle: number,
  length: number,
  width: number,
  sport: number,
  surface: string,
]
export const maxCourts = 44

// Look up the full frame, even when a field or a row of racks crosses a tile seam.
export async function publicSpaces() {
  const [nodes, fields]: [Facility[], Court[]] = JSON.parse(
    new TextDecoder().decode(await read('data/espacos.bin')),
  )
  function index<T extends Facility | Court>(rows: T[], radius: number) {
    const bucket = new Bucket<T>(250)
    for (const row of rows) {
      const [x, z] = row
      bucket.add(row, x - radius, z - radius, x + radius, z + radius)
    }
    return bucket
  }
  const places=nodes.filter(row=>row[2]!=='metro')
  for(const station of stations)
    for(const {x,z} of station.access) places.push([x,z,'metro',station.name])
  return { nodes: index(places, 225), fields: index(fields, 265) }
}

export function inCourt([x, z, a, l, w]: Court, px: number, pz: number, margin = 0) {
  const c = Math.cos(a),
    s = Math.sin(a),
    dx = px - x,
    dz = pz - z
  return Math.abs(dx * c + dz * s) < l * 0.5 + margin && Math.abs(dz * c - dx * s) < w * 0.5 + margin
}

export function courtPaint([, , , length, , sport, surface]: Court) {
  if (surface === 'sand' || sport === 5) return 1
  if (['ground', 'dirt', 'unpaved', 'clay'].includes(surface)) return 2
  if (['grass', 'artificial_turf'].includes(surface)) return 0
  if (['concrete', 'asphalt', 'paved'].includes(surface)) return 3
  if (sport === 0 && length >= 28) return 0
  if (sport === 2) return 4
  return 5
}

type Register = (x: number, z: number, r: number) => void
type Terrain = (x: number, z: number) => number
export function equipment(b: Batch, court: Court, ground: Terrain, register: Register, near: boolean) {
  const [x, z, a, l, w, sport] = court,
    c = Math.cos(a),
    s = Math.sin(a)
  const point = (u: number, v: number, h: number): XYZ => {
    const px = x + u * c - v * s,
      pz = z + u * s + v * c
    return [px, ground(px, pz) + h, pz]
  }
  function pole(u: number, v: number, h: number, color: number, d = 0.09) {
    const base = point(u, v, -0.18)
    b.bar(base, point(u, v, h), d, color, 3, false)
    register(base[0], base[2], 0.085)
  }
  // Model the cord as ribbons. Open spaces in the net cast no solid wall shadow.
  function net(u: number, width: number, bottom: number, top: number) {
    if (!near) return
    const count = Math.ceil(width / 0.147)
    for (let i = 1; i < count; i++) {
      const v = width * (i / count - 0.5)
      b.quad(
        point(u, v, bottom),
        point(u, v + 0.009, bottom),
        point(u, v + 0.009, top),
        point(u, v, top),
        0x6f7675,
      )
    }
    for (let h = bottom + 0.06; h < top; h += 0.14) {
      b.quad(
        point(u, -width / 2, h),
        point(u, width / 2, h),
        point(u, width / 2, h + 0.009),
        point(u, -width / 2, h + 0.009),
        0x727976,
      )
    }
  }
  const white = 0xefece4
  if (sport === 2 || sport === 4 || sport === 5) {
    const tennis = sport === 2
    const span = tennis ? Math.min(w * 0.49, 5.96) : w * 0.48,
      h = tennis ? 1.02 : 2.39
    for (const d of [-1, 1]) pole(0, d * span, h + 0.15, tennis ? 0x265047 : 0xeeb336)
    b.bar(point(0, -span, h), point(0, span, h), 0.05, white, 0, false)
    if (!tennis) b.bar(point(0, -span, h - 0.98), point(0, span, h - 0.98), 0.036, 0xf2c324, 0, false)
    net(0, span * 2, tennis ? 0.05 : h - 0.98, h)
    return
  }
  for (const side of [-1, 1]) {
    const edge = side * l * 0.48
    if (sport === 3) {
      const end = edge - side * Math.min(0.4, l * 0.02),
        rim = end - side * 0.8
      pole(edge, 0, 3.4, 0x236568, 0.13)
      b.bar(point(edge, 0, 3.35), point(end, 0, 3.35), 0.11, 0x465553, 3, false)
      b.box(...point(end, 0, 3.44), 0.088, 1.05, 1.8, 0xeeeae1, -a)
      const ring = (t: number) => point(rim + side * (0.48 + Math.cos(t) * 0.23), Math.sin(t) * 0.23, 3.04)
      for (let i = 0; i < 12; i++)
        b.bar(ring((i * Math.PI) / 6), ring(((i + 1) * Math.PI) / 6), 0.034, 0xe45021, 0, false)
      b.bar(point(end, 0, 3.04), point(end - 0.16 * side, 0, 3.04), 0.068, 0xd74d29, 0, false)
    } else {
      const half = Math.min(w * 0.28, l > 63 ? 3.66 : 1.5),
        h = l > 63 ? 2.44 : 2
      const back = side * l * 0.497
      for (const v of [-half, half]) {
        pole(edge, v, h, white, 0.109)
        b.bar(point(edge, v, h), point(back, v, h * 0.78), 0.056, white, 0, false)
        b.bar(point(back, v, h * 0.78), point(back, v, 0), 0.056, white, 0, false)
      }
      b.bar(point(edge, -half, h), point(edge, half, h), 0.109, white, 0, false)
      b.bar(point(back, -half, h * 0.78), point(back, half, h * 0.78), 0.056, white, 0, false)
      net(back, 2 * half, 0.02, h * 0.78)
    }
  }
}

// Local X runs along the curb. All occupied parts have corresponding colliders.
export const footprint = {
  rack: [1.08, 0.52],
  bike: [2.46, 1],
  metro: [1.18, 0.35],
  gym: [1.45, 0.62],
  bench: [1.06, 0.38],
  imperial: [0.4, 0.4],
  phone: [0.51, 0.53],
  bin: [0.27, 0.27],
  hydrant: [0.31, 0.22],
  agua: [0.32, 0.32],
} as const
export function furnishPoint(
  b: Batch,
  feature: Facility,
  x: number,
  y: number,
  z: number,
  a: number,
  near: boolean,
  labels: string[],
) {
  const [ox, oz, kind, name] = feature,
    c = Math.cos(a),
    s = Math.sin(a)
  const p = (u: number, h: number, v = 0): XYZ => [x + c * u - s * v, y + h, z + s * u + c * v]
  const box = (u: number, h: number, v: number, l: number, t: number, d: number, col: number, k = 3) =>
    b.box(...p(u, h, v), l, t, d, col, -a, k)
  const tube = (start: XYZ, end: XYZ, d: number, col: number) => b.bar(start, end, d, col, 3, false)
  const steel = 0xb9bfbc,
    dark = 0x2c3335,
    orange = 0xed6a12,
    white = 0xf3f0e4
  const random = rng(Math.round(ox * 7381) ^ Math.round(oz * 8197))
  if (kind === 'bench') bench(b, x, y, z, a)
  if (kind === 'bin') bin(b, x, y, z)
  if (kind === 'hydrant') {
    const red = 0xc43829
    b.bar(p(0, -0.16), p(0, 0.78), 0.108, red, 3)
    b.bar(p(0, 0.06), p(0, 0.14), 0.16, dark, 3)
    b.bar(p(0, 0.7), p(0, 0.78), 0.145, red, 3)
    b.bar(p(-0.235, 0.48), p(0.235, 0.48), 0.079, red, 3)
    for (const d of [-1, 1]) box(0.226 * d, 0.48, 0, 0.054, 0.137, 0.137, steel)
    if (near) {
      b.sphere(...p(0, 0.777), 0.147, 0.09, 0.147, 0xd2482d, 3)
      for (const d of [-1, 1]) b.bar(p(0.18 * d, 0.48), p(0.232 * d, 0.48), 0.096, 0xbd8542, 3)
    }
    box(0, 0.856, 0, 0.094, 0.112, 0.094, steel)
  }
  if (kind === 'agua') {
    box(0, 0.49, 0, 0.38, 1.14, 0.38, 0x747f80)
    box(0, 1.05, 0, 0.48, 0.09, 0.47, steel)
    box(0, 1.102, 0, 0.37, 0.012, 0.34, dark)
    tube(p(-0.16, 1.08), p(-0.095, 1.19), 0.057, steel)
  }
  if (kind === 'metro') {
    for (const d of [-1, 1]) {
      box(d * 0.94, 1.52, 0, 0.14, 3.36, 0.16, steel)
      box(d * 0.94, 0.25, 0, 0.182, 0.67, 0.198, 0x333d44)
    }
    box(0, 2.88, 0, 2.28, 0.64, 0.25, 0x095493)
    box(0, 2.525, 0, 2.28, 0.065, 0.235, 0x73bfc6)
    // Curved canopy, edge fascia and stainless steel handrails.
    for (const side of [-1,1]) {
      for (let j=0;j<12;j++) {
        const arc=(t:number)=>p(1.14*Math.cos(t*Math.PI/12),3.17+.366*Math.sin(t*Math.PI/12),side*.42)
        tube(arc(j),arc(j+1),.053,steel)
        if (side===1) {
          const u=Math.PI*(j+.5)/12
          const pane=(t:number,v:number)=>p(1.14*Math.cos(t*Math.PI/12),3.184+.366*Math.sin(t*Math.PI/12),v)
          b.quad(pane(j,-.41),pane(j+1,-.41),pane(j+1,.41),pane(j,.41),u<1.4?0x436778:0x628795,2)
        }
      }
      box(.94*side,1.01,0,.05,.12,.823,0x0c7ba2)
      box(.94*side,.89,0,.05,.08,.823,0x8dd542)
    }
    const title = 'Metrô  ·  ' + name.split(' / ')[0].replace(/^MetrôRio$/, 'Rio')
    let slot = labels.indexOf(title)
    if (slot < 0 && labels.length < 48) slot = labels.push(title) - 1
    if (slot >= 0)
      for (const d of [-1, 1]) {
        const v = d * 0.132
        b.quad(
          p(-d * 1.1, 2.65, v),
          p(d * 1.1, 2.65, v),
          p(d * 1.1, 3.11, v),
          p(-d * 1.1, 3.11, v),
          white,
          30,
          1,
          1,
          slot,
        )
      }
  }
  if (kind === 'gym') {
    const teal = 0x1e747e,
      yellow = 0xf4ae16
    for (let i = -1; i <= 1; i++) {
      box(i * 1.26, 0.97 + i * 0.26, 0, 0.109, 2.24 + i * 0.52, 0.109, teal)
      box(i * 1.26, 0.14, 0, 0.205, 0.31, 0.205, dark)
      box(i * 1.26, 2.11 + i * 0.52, 0, 0.137, 0.09, 0.137, yellow)
      if (i !== 1) tube(p(i * 1.26, 2 + i * 0.52), p((i + 1) * 1.26, 2 + i * 0.52), 0.065, yellow)
    }
    for (const v of [-0.43, 0.43]) {
      for (const u of [-1, 1]) tube(p(u, -0.16, v), p(u, 0.98, v), 0.065, teal)
      tube(p(-1, 0.98, v), p(1, 0.98, v), 0.061, yellow)
    }
  }
  if (kind === 'phone') {
    box(0, 0.85, -0.1, 0.13, 1.98, 0.14, dark)
    box(0, 1.39, -0.09, 0.31, 0.59, 0.21, steel)
    box(0, 1.45, 0.029, 0.21, 0.28, 0.04, dark)
    tube(p(-0.161, 1.22, 0.067), p(-0.161, 1.6, 0.067), 0.083, dark)
    // Open-front fibreglass orelhão, with a curved, flared lip.
    const col = random() < 0.5 ? 0x358bbc : 0xf58a16
    const shell = (i: number, j: number) => {
      const theta = (i * Math.PI) / 13,
        r = (j * Math.PI) / 14
      return p(
        0.46 * Math.sin(theta) * Math.cos(r),
        1.52 + 0.61 * Math.cos(theta),
        0.185 - 0.62 * Math.sin(theta) * Math.sin(r) - (0.13 * i) / 13,
      )
    }
    for (let i = 0; i < 12; i++)
      for (let j = 0; j < 14; j++)
        b.quad(shell(i, j), shell(i + 1, j), shell(i + 1, j + 1), shell(i, j + 1), col, 3)
  }
  if (kind === 'bike' || kind === 'rack') {
    const share = kind === 'bike'
    if (share) {
      box(-2.19, 0.93, 0, 0.39, 2.11, 0.22, dark)
      box(-2.19, 1.83, 0, 0.41, 0.33, 0.236, orange)
      box(-2.19, 1.29, 0.12, 0.31, 0.41, 0.03, 0x8bc9c9)
      box(0, 0.038, -0.52, 4.78, 0.108, 0.32, 0x6e7775)
    }
    const count = share ? 6 : 2
    for (let j = 0; j < count; j++) {
      const center = (j - (count - 1) * 0.5) * 0.744 + (share ? 0.26 : 0)
      if (share) {
        box(center, 0.39, -0.55, 0.147, 0.8, 0.25, steel)
        box(center, 0.79, -0.55, 0.168, 0.19, 0.255, orange)
      } else {
        for (const f of [-1, 1]) tube(p(center, -0.135, f * 0.39), p(center, 0.78, f * 0.39), 0.061, steel)
        tube(p(center, 0.78, -0.39), p(center, 0.78, 0.39), 0.061, steel)
      }
      if (!share || random() > 0.68) continue
      if (near) bikeDetails(b, p(center + 0.109, 0), a)
      const wheel = (v: number, t: number) =>
        p(center + 0.109, 0.335 + 0.325 * Math.cos(t), v + 0.325 * Math.sin(t))
      for (const v of [-0.515, 0.515]) {
        for (let k = 0; k < (near ? 24 : 12); k++)
          tube(
            wheel(v, (k * Math.PI) / (near ? 12 : 6)),
            wheel(v, ((k + 1) * Math.PI) / (near ? 12 : 6)),
            0.056,
            dark,
          )
        if (near)
          for (let k = 0; k < 6; k++)
            tube(wheel(v, (k * Math.PI) / 6), wheel(v, (k * Math.PI) / 6 + Math.PI), 0.01, steel)
      }
      const part = (v: number, h: number) => p(center + 0.109, h, v)
      const frame = [
        [0.515, 0.335],
        [0.16, 0.77],
        [0.05, 0.303],
        [-0.43, 0.73],
        [-0.515, 0.335],
      ]
      tube(part(0.05, 0.303), part(0.515, 0.335), 0.049, orange)
      tube(part(-0.43, 0.73), part(-0.357, 1.04), 0.049, steel)
      for (let k = 1; k < frame.length; k++)
        tube(part(frame[k - 1][0], frame[k - 1][1]), part(frame[k][0], frame[k][1]), 0.049, orange)
      tube(part(0.05, 0.303), part(0.2, 0.94), 0.051, steel)
      tube(p(center - 0.143, 1.04, -0.357), p(center + 0.361, 1.04, -0.357), 0.039, dark)
      box(center + 0.109, 0.94, 0.2, 0.184, 0.074, 0.256, dark)
      box(center + 0.109, 0.835, -0.661, 0.327, 0.209, 0.268, orange)
    }
  }
}
