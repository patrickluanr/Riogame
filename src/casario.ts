import type { XYZ } from './mesh'
import { aperture } from './showroom'
// Interpret the reference photographs on existing walls and roof pads.
// All dimensions in metres. The Studio origin is at the measured threshold.
import { Studio, tau, resident } from './rioForms'

import { rosette } from './pracas'
import { cable } from './utilities'
import { rng } from './roads'

const bone = 0xeee4d0,
  steel = 0x949da0,
  dark = 0x2b3436,
  brass = 0xb79853
export function hangingService(f: Studio, w: number, h: number, seed: number) {
  const x = (seed & 1 ? 1 : -1) * (w * 0.5 - 0.346),
    y = Math.min(h - 0.24, 4.38),
    v = 0.198
  for (const side of [0, 0.123]) {
    const u = x - Math.sign(x) * side
    f.pipe(
      [
        [u, -0.16, v],
        [u, 0.46, v],
        [u, 0.53, 0.171],
        [u, 0.566, 0.12],
        [u, h - 0.44, 0.12],
        [u, h - 0.36, 0.083],
        [u, h - 0.34, 0.006],
      ],
      side ? 0.022 : 0.047,
      side ? 0x687477 : 0xc3bbaa,
    )
    for (let j = 0.24; j < h - 0.35; j += 1.6)
      f.pipe(
        [
          [u, j, 0.12],
          [u, j + 0.073, 0.12],
        ],
        side ? 0.036 : 0.06,
        0x6d7066,
      )
  }
  const end = x * 0.67
  f.box(end, 1.46, 0.146, 0.236, 0.35, 0.153, 0x9b9e91, 3)
  f.oval(end, 1.484, 0.225, 0.076, 0.079, 0.035, 0x253338)
  f.pipe(
    [
      [end, 1.6, 0.152],
      [end, y - 0.11, 0.174],
      [end - 0.08, y, 0.182],
      [end - 0.23, y, 0.184],
    ],
    0.018,
    0x32332e,
  )
  for (let j = 0; j < 4; j++) {
    const a = f.at(-w * 0.47, y + 0.089 * j, 0.235),
      c = f.at(w * 0.47, y - 0.24 + 0.102 * j, 0.253)
    cable(f.b, a, c, 0.14 + (seed % 4) * 0.078 + j * 0.042, 0.009 + j * 0.0015, 8)
  }
  for (let k = 0; k < 3; k++) {
    const path: XYZ[] = []
    for (let i = 0; i <= 19; i++) {
      const t = (tau * i) / 19
      path.push([
        end + (0.163 + k * 0.016) * Math.sin(t),
        y - 0.327 + (0.225 + k * 0.014) * Math.cos(t),
        0.226 + 0.017 * k,
      ])
    }
    f.pipe(path, 0.011, 0x212729, 5)
  }
}

function chair(f: Studio, x: number, z: number, color: number) {
  for (const s of [-1, 1]) {
    f.pipe(
      [
        [x + s * 0.249, 0.01, z - 0.237],
        [x + s * 0.214, 0.426, z - 0.184],
        [x + s * 0.21, 0.651, z - 0.22],
        [x + s * 0.21, 0.651, z + 0.18],
        [x + s * 0.224, 0.427, z + 0.19],
        [x + s * 0.247, 0.01, z + 0.24],
      ],
      0.023,
      color,
    )
  }
  f.box(x, 0.434, z, 0.457, 0.043, 0.42, color)
  for (let j = -3; j <= 3; j++)
    f.pipe(
      [
        [x + j * 0.059, 0.431, z - 0.182],
        [x + j * 0.055, 0.84, z - 0.249],
      ],
      [0.022, 0.016],
      color,
      6,
    )
  f.oval(x, 0.842, z - 0.25, 0.239, 0.063, 0.034, color)
}

export function laje(f: Studio, seed: number) {
  const color = seed & 1 ? 0xebefdf : 0xb63422
  f.pipe(
    [
      [0, 0.02, 0],
      [0, 0.729, 0],
    ],
    0.044,
    steel,
  )
  for (let j = 0; j < 3; j++) {
    const a = (tau * j) / 3
    f.pipe(
      [
        [0, 0.21, 0],
        [0.33 * Math.cos(a), 0.024, 0.33 * Math.sin(a)],
      ],
      0.026,
      steel,
    )
  }
  f.loft(
    0,
    0,
    [
      [0.71, 0.001],
      [0.712, 0.46],
      [0.733, 0.483],
      [0.768, 0.46],
      [0.769, 0.001],
    ],
    color,
    20,
  )
  for (let j = 0; j < 4; j++) {
    const x = 0.226 * Math.cos(j * 1.9),
      z = 0.226 * Math.sin(j * 1.9)
    f.loft(
      x,
      z,
      [
        [0.77, 0.031],
        [0.89, 0.035],
        [0.936, 0.018],
        [0.99, 0.014],
      ],
      j % 2 ? 0x327041 : 0x753c1d,
      8,
    )
    f.loft(
      x,
      z,
      [
        [0.813, 0.036],
        [0.869, 0.036],
      ],
      j % 2 ? 0xe2c364 : bone,
      8,
    )
  }
  chair(f, 0, -0.89, color)
  for (const s of [-1, 1]) {
    const person = new Studio(f.b, f.at(0.946 * s, 0, 0.121), Math.atan2(f.s, f.c) - s * 1.54)
    resident(person, seed + s * 48293, 'talk', s < 0 ? 0xe1b640 : 0x328b95)
  }
}

// Lean-to over a service yard with clay pantiles, timber purlins and sink.
export function yard(f: Studio, span: number) {
  const n = Math.ceil(span / 0.238)
  for (let j = 0; j < n; j++) {
    const x = ((j + 0.5) * span) / n - span / 2
    const tone = [0xb26441, 0x98452c, 0x9c553c, 0xc6774e][j % 4]
    for (let k = 0; k < 5; k++) {
      const edge = (i: number, v: number) =>
        f.at(
          x + ((Math.cos((Math.PI * i) / 5) * span) / n) * 0.53,
          2.79 - 0.347 * v + 0.083 * Math.sin((Math.PI * i) / 5),
          v,
        )
      f.b.quad(edge(k, 0.03), edge(k + 1, 0.03), edge(k + 1, 1.46), edge(k, 1.46), tone, 24)
    }
  }
  f.box(0, 2.261, 1.31, span, 0.117, 0.112, 0x644532)
  for (const s of [-1, 1])
    f.pipe(
      [
        [s * (span * 0.5 - 0.104), -0.25, 1.31],
        [s * (span * 0.5 - 0.104), 2.29, 1.31],
      ],
      0.047,
      0x564537,
    )
  f.box(0, 0.415, 0.38, 0.434, 0.837, 0.326, 0xc6b29c, 23)
  f.box(0, 0.819, 0.38, 0.876, 0.19, 0.622, bone, 23)
  f.oval(0, 0.91, 0.39, 0.37, 0.02, 0.214, 0x706d67)
  f.pipe(
    [
      [0, 1.123, 0],
      [0, 1.123, 0.273],
      [0, 1.076, 0.312],
      [0, 1.016, 0.312],
    ],
    0.019,
    steel,
  )
}

// Elliptical fanlight, inset voussoirs, radiating muntins, plinths and
// finials from Voluntários da Pátria and the sobrados on Rua da Carioca.
export function sobrados(f: Studio, w: number, h: number, seed: number) {
  const y = h - 1.63,
    r = Math.min(1.026, w * 0.209)
  const color = seed % 2 ? 0xe3ceb0 : 0xedebdd
  const pt = (a: number, s: number, v: number) => f.at(r * s * Math.cos(a), y + 0.88 * s * Math.sin(a), v)
  for (let k = 0; k < 24; k++) {
    const a = (Math.PI * k) / 24,
      b = (Math.PI * (k + 1)) / 24
    f.b.quad(f.at(0, y, 0.146), pt(a, 0.972, 0.146), pt(b, 0.972, 0.146), f.at(0, y, 0.146), 0x1a343d, 2)
    for (const [l, m, v] of [
      [0.94, 1, 0.209],
      [1, 1.16, 0.165],
      [1.16, 1.225, 0.23],
    ])
      f.b.quad(pt(a, l, v), pt(b, l, v), pt(b, m, v), pt(a, m, v), k === 11 || k === 12 ? 0xf4ebd9 : color, 23)
    if (k % 3 === 0) f.b.bar(f.at(0, y, 0.197), pt(a, 0.965, 0.197), 0.016, brass, 3, false)
  }
  f.box(0, y, 0.157, 2.51 * r, 0.117, 0.27, color, 23)
  f.box(0, y + 0.964, 0.237, 0.197, 0.319, 0.157, color, 23)
  f.oval(0, y + 0.948, 0.319, 0.079, 0.089, 0.039, brass)
  for (const side of [-1, 1]) {
    const u = side * (w * 0.5 - 0.29)
    f.loft(
      u,
      0.085,
      [
        [0.01, 0.236],
        [0.285, 0.236],
        [0.321, 0.172],
        [0.37, 0.195],
        [0.445, 0.134],
        [h - 0.71, 0.117],
        [h - 0.642, 0.185],
        [h - 0.58, 0.147],
        [h - 0.52, 0.214],
        [h - 0.36, 0.225],
      ],
      color,
      12,
    )
    for (let j = -2; j <= 2; j++)
      f.pipe(
        [
          [u + j * 0.043, 0.446, 0.196],
          [u + j * 0.043, h - 0.68, 0.182],
        ],
        0.014,
        bone,
        5,
      )
    f.loft(
      u,
      0.063,
      [
        [h - 0.133, 0.189],
        [h + 0.12, 0.153],
        [h + 0.247, 0.082],
        [h + 0.357, 0.141],
        [h + 0.546, 0.008],
      ],
      color,
    )
  }
  for (let i = 0; i < 3; i++) f.box(0, h - 0.35 + 0.104 * i, 0.124, w, 0.087, 0.37 + i * 0.079, color, 23)
  for (let u = -w / 2 + 0.37; u < w / 2 - 0.23; u += 0.39)
    f.box(u, h - 0.493, 0.162, 0.163, 0.23, 0.237, color, 23)
}

export function scaffold(f: Studio, w: number, h: number) {
  const bays = Math.max(2, Math.floor(w / 2.07)),
    pitch = w / bays,
    top = Math.floor(h / 2)
  for (let i = 0; i <= bays; i++) {
    const u = i * pitch - w / 2
    for (const v of [0.236, 1.17])
      f.pipe(
        [
          [u, -0.17, v],
          [u, top * 2 + 0.96, v],
        ],
        0.028,
        steel,
      )
    for (let j = 1; j <= top; j++) {
      const y = j * 2
      f.pipe(
        [
          [u, y - 0.037, 0.11],
          [u, y - 0.037, 1.31],
        ],
        0.032,
        steel,
      )
      if (i === bays) continue
      f.pipe(
        [
          [u, y - 1.93, 1.198],
          [u + pitch, y, 1.198],
        ],
        0.024,
        steel,
        5,
      )
      f.pipe(
        [
          [u, y, 1.201],
          [u + pitch, y - 1.93, 1.201],
        ],
        0.024,
        steel,
        5,
      )
      f.pipe(
        [
          [u, y + 0.82, 1.175],
          [u + pitch, y + 0.82, 1.175],
        ],
        0.023,
        steel,
      )
      f.box(u + pitch * 0.5, y, 0.705, pitch, 0.063, 0.883, 0x907255)
      f.box(u + pitch * 0.5, y + 0.094, 1.121, pitch, 0.132, 0.023, 0xcb781e)
      if (j > 1)
        f.b.quad(
          f.at(u, y - 2, 1.245),
          f.at(u + pitch, y - 2, 1.245),
          f.at(u + pitch, y, 1.245),
          f.at(u, y, 1.245),
          0x447571,
          105,
          pitch,
          2,
        )
    }
  }
}

export function entrance(
  f: Studio,
  width: number,
  seed: number,
  modern: boolean,
  booth: number,
  entry: number,
  drive: number,
  garageCenter: number,
) {
  const span = Math.min(2.29, width * 0.307)
  // Cantilevered stainless canopy, laminated panes and suspension rods.
  for (const s of [-1, 1]) {
    f.pipe(
      [
        [entry + (s * span) / 2, 3.34, 0.07],
        [entry + (s * span) / 2, 2.78, 1.29],
      ],
      0.016,
      steel,
    )
    f.oval(entry + (s * span) / 2, 2.78, 1.29, 0.058, 0.05, 0.046, brass)
    f.pipe(
      [
        [entry + (s * span) / 2, 2.76, 0.04],
        [entry + (s * span) / 2, 2.76, 1.41],
      ],
      0.035,
      steel,
    )
    const u = s * (width * 0.5 - 0.431)
    f.loft(
      u,
      0.542,
      [
        [0.012, 0.176],
        [0.058, 0.205],
        [0.483, 0.273],
        [0.514, 0.292],
        [0.552, 0.27],
        [0.55, 0.007],
      ],
      modern ? 0x544e48 : 0xc1a685,
      16,
    )
    rosette(f.b, ...f.at(u, 0.497, 0.54), 0.684, seed + s, 1)
    rosette(f.b, ...f.at(u, 0.49, 0.54), 0.38, seed + s * 8, 0)
  }
  f.box(entry, 2.767, 0.692, span, 0.037, 1.34, 0x4d7374, 2)
  f.box(entry, 2.773, 1.401, span + 0.13, 0.092, 0.073, brass, 3)
  // Project the existing porter window forward with a rounded rain hood
  // and a granite sill. Leave the pedestrian entrance and garage open.
  f.loft(
    booth,
    0.278,
    [
      [0.032, 0.67, 0.435],
      [0.134, 0.689, 0.431],
      [0.158, 0.605, 0.372],
      [0.887, 0.605, 0.372],
      [0.92, 0.665, 0.411],
      [0.964, 0.661, 0.411],
      [0.966, 0.01, 0.01],
    ],
    0x827970,
    18,
  )
  for (let j = 0; j < 12; j++) {
    const u = 0.606 * Math.cos((j * Math.PI) / 12),
      v = 0.277 + 0.374 * Math.sin((j * Math.PI) / 12)
    f.pipe(
      [
        [booth + u, 0.96, v],
        [booth + u, 2.052, v],
      ],
      0.014,
      dark,
      5,
    )
  }
  f.loft(
    booth,
    0.28,
    [
      [2.037, 0.76, 0.462],
      [2.107, 0.81, 0.481],
      [2.14, 0.671, 0.386],
    ],
    0x565651,
    18,
  )
  // Barra gated compounds use a second, striped barrier across the drive.
  if (modern && drive > 0) {
    const hinge = garageCenter - Math.sign(garageCenter) * (drive * 0.5 - 0.33)
    f.loft(
      hinge,
      0.56,
      [
        [0.01, 0.153],
        [0.076, 0.164],
        [0.929, 0.14],
        [1.045, 0.131],
        [1.118, 0.052],
        [1.12, 0.001],
      ],
      0xdd9322,
    )
    for (let j = 0; j < 14; j++)
      f.box(
        hinge + (Math.sign(garageCenter) * (drive - 0.59) * (j + 0.5)) / 14,
        0.915,
        0.67,
        (drive - 0.59) / 14,
        0.115,
        0.048,
        j % 2 ? 0xededef : 0xc43728,
        3,
      )
    f.oval(hinge, 0.946, 0.714, 0.082, 0.081, 0.024, dark)
    f.oval(hinge, 1.125, 0.56, 0.041, 0.052, 0.041, 0xff841b)
  }
}

export function shopping(f: Studio, w: number, h: number) {
  const count = Math.ceil(w / 2.41)
  for (let j = 0; j < count; j++) {
    const u = ((j + 0.5) * w) / count - w / 2
    f.box(u, h * 0.47, 0.168, w / count - 0.077, h * 0.94, 0.223, 0x285268, 2)
    f.pipe(
      [
        [u - (w / count) * 0.5, -0.23, 0.35],
        [u - (w / count) * 0.5, h, 0.35],
      ],
      0.076,
      steel,
    )
    for (let y = 3; y < h; y += 2.85) f.box(u, y, 0.364, w / count, 0.125, 0.114, 0xeedeca, 3)
  }
  const a = Math.min(w * 0.36, 7.14),
    top = Math.min(h - 0.73, 4.8)
  for (let i = 0; i < 24; i++) {
    const t = (i * Math.PI) / 24,
      k = ((i + 1) * Math.PI) / 24
    const p = (q: number, y: number) => f.at(a * Math.cos(q), y, 0.31 + 1.9 * Math.sin(q))
    f.b.quad(p(t, top), p(k, top), p(k, top + 0.54), p(t, top + 0.54), 0xe4c798, 23)
    f.b.quad(p(t, top), p(k, top), f.at(0, top, 0.31), f.at(0, top, 0.31), 0x4b777d, 2)
    if (i % 3 === 0) f.b.bar(p(t, top), f.at(a * Math.cos(t), top + 1.35, 0.24), 0.033, steel, 3)
  }
  for (const s of [-1, 1]) {
    f.loft(
      s * a,
      0.561,
      [
        [-0.27, 0.341],
        [0.21, 0.34],
        [0.32, 0.226],
        [top - 0.28, 0.204],
        [top, 0.345],
      ],
      bone,
      16,
    )
    for (let i = 0; i < 3; i++) f.box(s * (1.11 + i * 0.92), 1.24, 0.408, 0.051, 2.55, 0.136, 0xbabfc3, 3)
  }
}

// Garages have finite parallax interiors in the physical shader. Keep
// tyres, track guides and the gathered roller shutter in front of the wall.
export function garage(f: Studio, w: number, h: number, workshop: boolean) {
  f.b.quad(
    f.at(w / 2, 0.025, 0.174),
    f.at(-w / 2, 0.025, 0.174),
    f.at(-w / 2, h, 0.174),
    f.at(w / 2, h, 0.174),
    aperture(w, h - 0.025, Math.floor(f.origin[0] * 41 + f.origin[2] * 137)),
    106,
    1,
    1,
    Number(workshop),
  )
  for (let i = 0; i < 5; i++)
    f.pipe(
      [
        [-w * 0.5, h - 0.046 - i * 0.063, 0.228],
        [w * 0.5, h - 0.046 - i * 0.063, 0.228],
      ],
      0.036,
      steel,
    )
  for (const s of [-1, 1]) f.box(w * s * 0.495, h * 0.5, 0.21, 0.078, h, 0.155, steel, 3)
  if (!workshop) return
  const u = w * 0.5 - 0.425
  for (let j = 0; j < 4; j++) {
    const y = 0.026 + j * 0.162
    f.loft(
      u,
      0.49,
      [
        [y, 0.179],
        [y, 0.268],
        [y + 0.043, 0.321],
        [y + 0.121, 0.321],
        [y + 0.16, 0.268],
        [y + 0.16, 0.179],
      ],
      0x202325,
      20,
    )
    for (let k = 0; k < 3; k++)
      f.loft(
        u,
        0.49,
        [
          [y + 0.056 + k * 0.023, 0.324],
          [y + 0.064 + k * 0.023, 0.324],
        ],
        0x121716,
        20,
      )
  }
  f.loft(
    -u,
    0.38,
    [
      [0.014, 0.101],
      [0.081, 0.165],
      [0.782, 0.154],
      [0.846, 0.121],
      [0.887, 0.073],
      [0.894, 0.006],
    ],
    0xb72f22,
    14,
  )
  // Reservoir bands, pressure gauge, valve and the coiled service hose.
  for (const y of [0.12, 0.675]) f.loft(-u, 0.38, [[y, 0.168], [y + 0.031, 0.168]], steel, 20)
  f.pipe([[-u, 0.855, 0.38], [-u, 0.951, 0.38], [-u, 0.951, 0.496]], 0.024, brass, 10)
  f.oval(-u, 0.951, 0.508, 0.062, 0.062, 0.026, dark, 14)
  f.oval(-u, 0.951, 0.524, 0.052, 0.052, 0.018, bone, 14)
  f.pipe([[-u, 0.951, 0.544], [-u - 0.022, 0.977, 0.541]], 0.004, dark)
  const hose: XYZ[] = []
  for (let i = 0; i <= 100; i++) {
    const a = i * tau / 20
    hose.push([-u + 0.226 + 0.131 * Math.sin(a), 0.594 + 0.223 * Math.cos(a), 0.41 + 0.0019 * i])
  }
  f.pipe(hose, 0.016, 0x2b3942, 6)
  f.pipe(
    [
      [-u, 0.86, 0.38],
      [-u, 0.963, 0.38],
      [-u + 0.27, 1.045, 0.346],
      [-u + 0.359, 0.67, 0.289],
      [-u + 0.174, 0.11, 0.32],
      [-u, 0.041, 0.433],
    ],
    0.017,
    0x272727,
  )
}

export function fruit(f: Studio, seed: number) {
  const r = rng(seed)
  for (let i = -2; i <= 2; i++) {
    const x = i * 0.46,
      y = 2.26 - r() * 0.21
    f.pipe(
      [
        [x, 2.68, 0.369],
        [x, y, 0.34],
      ],
      0.007,
      dark,
      4,
    )
    for (let j = 0; j < 5; j++) {
      const a = (tau * j) / 5,
        c = Math.cos(a) * 0.116,
        s = Math.sin(a) * 0.09
      f.pipe(
        [
          [x, y, 0.34],
          [x + c, y - 0.065, 0.34 + s],
          [x + c * 1.13, y - 0.168, 0.34 + s],
          [x + c * 0.8, y - 0.238, 0.34 + s * 0.76],
        ],
        [0.015, 0.032, 0.034, 0.012],
        i % 2 ? 0xefa61c : 0xebd64d,
        7,
      )
    }
  }
}

export function feira(f: Studio, seed: number, canopy = true) {
  const r = rng(seed)
  const tone = [0x295790, 0xbf3c2c, 0x28715c, 0xf0b02e][seed % 4]
  for (const s of [-1, 1]) {
    for (const v of [-0.364, 0.364])
      f.pipe(
        [
          [s * 1.054, -0.101, v],
          [s * 1.054, canopy ? 2.13 : 0.887, v],
        ],
        0.024,
        steel,
      )
    if (canopy)
      f.pipe(
        [
          [s * 1.054, 2.17, -0.76],
          [s * 1.054, 2.49, 0],
          [s * 1.054, 2.17, 0.76],
        ],
        0.023,
        steel,
      )
    if (canopy)
      for (let j = 0; j < 12; j++) {
        const x = -1.23 + j * 0.205
        f.b.quad(
          f.at(x, 2.5, 0),
          f.at(x + 0.205, 2.5, 0),
          f.at(x + 0.205, 2.157, s * 0.78),
          f.at(x, 2.157, s * 0.78),
          j % 2 ? tone : bone,
          100,
        )
        f.b.quad(
          f.at(x, 2.157, s * 0.78),
          f.at(x + 0.205, 2.157, s * 0.78),
          f.at(x + 0.205, 2.016, s * 0.78),
          f.at(x, 2.016, s * 0.78),
          j % 2 ? tone : bone,
          100,
        )
      }
  }
  f.box(0, 0.754, 0, 2.24, 0.087, 0.867, 0x936434)
  f.b.quad(
    f.at(-1.12, 0.742, 0.44),
    f.at(1.12, 0.742, 0.44),
    f.at(1.12, 0.134, 0.479),
    f.at(-1.12, 0.163, 0.479),
    tone,
    100,
  )
  for (let j = 0; j < 4; j++) {
    const x = (j - 1.5) * 0.55
    for (const v of [-0.363, 0.363]) for (const y of [0.831, 0.908]) f.box(x, y, v, 0.528, 0.054, 0.021, 0xc7975c)
    for (const s of [-1, 1]) f.box(x + s * 0.25, 0.864, 0, 0.026, 0.16, 0.737, 0xbc905a)
    // Tomatoes, limes, oranges and papayas, tapered piles with an
    // upper tier nestled between the individual fruits below.
    const type = (j + seed) % 4
    const colors = [
      [0xde3217, 0xec4e16, 0xb93418],
      [0x739524, 0x98b127, 0x92a42f],
      [0xff9715, 0xeca11f, 0xe57e0e],
      [0xeeb82e, 0xa6b53b, 0xb2ac24],
    ][type]
    const columns = type === 1 ? 4 : 3,
      rows = type === 3 ? 3 : type === 1 ? 7 : 5
    for (let layer = 0; layer < 2; layer++) {
      for (let i = 0; i < columns - layer; i++)
        for (let k = 0; k < rows - layer; k++) {
          const u = x + ((i + 0.5 + layer * 0.5) / columns - 0.5) * 0.46 + (r() - 0.5) * 0.017
          const v = ((k + 0.5 + layer * 0.5) / rows - 0.5) * 0.682 + (r() - 0.5) * 0.016
          const size = (0.97 + 0.08 * r()) * (type === 1 ? 0.051 : 0.066)
          const y = 0.824 + size + layer * size * 1.42 + r() * 0.016
          const d = type === 3 ? 0.105 : size
          f.oval(u, y, v, size * 1.04, size * (type === 0 ? 0.85 : 1), d, colors[Math.floor(r() * 3)], 10)
          if (layer && (type === 0 || r() < 0.38)) {
            const top = y + size * (type === 0 ? 0.8 : 0.94)
            f.pipe(
              [
                [u, top, v],
                [u - 0.005, top + 0.015, v + 0.007],
              ],
              0.004,
              0x4b5923,
              5,
            )
            for (const side of [-1, 1]) f.oval(u + side * 0.015, top + 0.002, v, 0.021, 0.005, 0.009, 0x577132, 6)
          }
        }
    }
  }
}

export function esplanada(f: Studio, seed: number) {
  const tone = seed % 2 ? 0xe5b430 : 0x9b2821
  for (const s of [-1, 1])
    chair(new Studio(f.b, f.at(s * 0.657, 0, 0), Math.atan2(f.s, f.c) - (s * Math.PI) / 2), 0, 0, tone)
  f.loft(
    0,
    0,
    [
      [0, 0.259],
      [0.051, 0.266],
      [0.074, 0.046],
      [0.714, 0.035],
      [0.74, 0.389],
      [0.794, 0.405],
      [0.795, 0.007],
    ],
    0xe6dace,
    16,
  )
  for (const s of [-1, 1]) {
    f.loft(
      s * 0.18,
      0,
      [
        [0.795, 0.052],
        [0.846, 0.057],
        [0.884, 0.065],
        [0.887, 0.005],
      ],
      0xf2f1e5,
    )
    f.oval(s * 0.18, 0.889, 0, 0.053, 0.003, 0.053, 0x432410)
  }
}
