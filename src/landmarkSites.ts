// Horizontal frames use metres, +X east and +Z south. Pier X runs from
// Praça Mauá out to Guanabara Bay. Dimensions from the local BBBike extract.
import type { Footprint } from './streetMap'
import { body, type Body } from './collision'
export type Point2 = [number, number]
export function frame(x: number, z: number, angle: number) {
  const dx = Math.cos(angle),
    dz = Math.sin(angle)
  return {
    x,
    z,
    angle,
    dx,
    dz,
    point: (u: number, v: number): Point2 => [x + dx * u - dz * v, z + dz * u + dx * v],
  }
}
export const pier = frame(26686.123, -2901.591, Math.atan2(-0.933443, 0.358715))
export const mar = frame(26503.35, -2821.62, Math.atan2(0.368, 0.93))
export const cabins = 54,
  orbit = 41.17
export const wheel = frame(25231.65, -3177.8, 0.029)
export const cathedral = frame(26590, -1201, 0.315)
export const noite = frame(26565.46, -2700.2, Math.atan2(22.9, 64.2))
export const squareSeats: Point2[] = [
  [26640.8, -2810.0],
  [26641.7, -2812.0],
  [26637.3, -2801.1],
  [26630.2, -2782.6],
  [26629.2, -2780.1],
  [26627.3, -2775.0],
  [26626.0, -2771.6],
  [26643.3, -2816.2],
  [26644.4, -2819.1],
  [26648.8, -2830.4],
  [26649.8, -2833.0],
  [26567.5, -2779.1],
  [26560.5, -2779.3],
  [26558.8, -2771.9],
  [26561.7, -2770.8],
  [26571.0, -2775.4],
  [26569.2, -2780.8],
  [26535.5, -2806.7],
  [26528.4, -2801.9],
  [26534.3, -2800.7],
  [26535.9, -2798.8],
  [26529.8, -2790.1],
  [26527.4, -2789.9],
  [26523.6, -2784.7],
  [26524.8, -2787.7],
  [26517.8, -2787.1],
  [26518.8, -2789.6],
]
export const visconde = frame(26585.6, -2814.7, 0)
export const deckY = 2.93
export const pierEdge: Point2[] = [
  [-5, -50],
  [4.1, -44.5],
  [14.2, -39.9],
  [25.8, -37.3],
  [34.6, -36.6],
  [353.2, -36.6],
  [356.4, -35.2],
  [358.1, -32.2],
  [358.3, 42.6],
  [357.3, 45.4],
  [354.6, 46.7],
  [-5, 46.8],
]
export const pools: Point2[][] = [
  [
    [94.9, -18.2],
    [95.1, -29.2],
    [21.5, -31.2],
    [33.8, -10.8],
  ],
  [
    [94, 19.9],
    [30.9, 11.1],
    [20.2, 23.4],
    [93.8, 25.4],
  ],
  [
    [101.9, -29.4],
    [101.7, -19],
    [120.4, -21.3],
    [216.2, -15.6],
    [216.8, -30.3],
  ],
  [
    [102.6, 21.1],
    [102, 26.7],
    [116.4, 28.4],
    [116.3, 25.1],
    [216, 24],
    [216.4, 17.8],
    [120.3, 23.6],
  ],
  // Pool continues under the unoccupied cantilever at the seaward end.
  [
    [230.4, -29.3],
    [355.1, -29.1],
    [355.3, 24.2],
    [230.5, 23.8],
  ],
]
export const racks: Point2[] = [
  [21, 28],
  [56, 31],
  [88, 32],
  [121, 34.7],
  [149, 34.7],
  [176, 34.7],
]
export const bins: Point2[] = [
  [55, 35],
  [95, 39.8],
  [107, 40],
  [175, 43],
  [220, 43],
]
export const benches = [39, 74, 108, 136, 163, 199, 242, 281, 319, 342]
export const trees: Point2[] = []
for (let i = 0; i < 34; i++) {
  const u = 12 + 10 * i
  trees.push([u, 44.1])
  if (i % 2 === 0) trees.push([u, -34])
  if (i % 3 === 1) trees.push([u, 29.75])
}
// OSM outlines fitted to the IPP survey. Local +Z faces the main approach.
// Collision rectangles use [west, north, east, south] in the local frame.
type Bounds = [number, number, number, number]
function site(
  slug: string,
  name: string,
  f: ReturnType<typeof frame>,
  y: number,
  h: number,
  blocks: Bounds[],
  u: number,
  v: number,
  pitch: number,
) {
  const walk = [slug, name, ...f.point(u, v), f.angle + Math.atan2(-u, v), pitch] as const
  return { name, f, y, h, blocks, walk }
}
export const civic = [
  site(
    'candelaria',
    'Igreja da Candelária',
    frame(26900.86, -2298.94, -1.9127),
    2.8,
    49,
    [
      [-18, -36, 18.9, 35.5],
      [-21, -13, 21, 4],
    ],
    0,
    80,
    -0.34,
  ),
  site(
    'theatro',
    'Theatro Municipal',
    frame(27004.98, -1390.04, -0.5),
    4.9,
    38,
    [
      [-25, -38, 34, -8],
      [-17, -8, 29, 16],
      [-12, 16, 26, 35],
      [-9, 35, 24, 40],
    ],
    6,
    86,
    -0.31,
  ),
  site(
    'petrobras',
    'Edifício Sede da Petrobras',
    frame(26728.9, -1332.22, -0.3327),
    11.3,
    108.38,
    [[-37, -37, 37, 37]],
    -63,
    92,
    -0.52,
  ),
  site(
    'catete',
    'Palácio do Catete',
    frame(27031.05, 475.7, 1.504),
    2.9,
    23.8,
    [
      [-13, -13, 13, 16.4],
      [-8, -16.4, 7, -13],
    ],
    -6,
    36,
    -0.32,
  ),
  site(
    'capanema',
    'Palácio Gustavo Capanema',
    frame(27303.48, -1366.41, -0.297),
    6.4,
    82.2,
    [
      [9, -48, 33, 49],
      [-14, -15, -3, -4],
    ],
    -34,
    56,
    -0.51,
  ),
  site(
    'biblioteca',
    'Biblioteca Nacional',
    frame(27136.13, -1319.13, 1.2418),
    5.5,
    39.3,
    [
      [-43, -3, 43, 23],
      [-10, 23, 10, 29],
      [-14, -28, 14, -3],
    ],
    0,
    68,
    -0.37,
  ),
  site(
    'tiradentes',
    'Palácio Tiradentes',
    frame(27298.13, -1956.13, 2.541),
    2.7,
    35,
    [
      [-35, -15, 35, 15],
      [-30, -18, 30, 18],
    ],
    -42,
    44,
    -0.38,
  ),
]
// The ministry's free-standing pilotis leave most of the plaza open.
for (const u of [-31, -24, -17, -10, -3, 4])
  for (const v of [-16, -2]) civic[4].blocks.push([u - 0.6, v - 0.6, u + 0.6, v + 0.6])

// Keep export order in sync with the collection order in scripts/coast.py.
export const coast = [
  site(
    'copacabana-palace',
    'Copacabana Palace',
    frame(26700, 5030, -0.508),
    3.5,
    38.5,
    [[-36, -14.5, 36, 15.8]],
    -6,
    52,
    -0.33,
  ),
  site(
    'ilha-fiscal',
    'Castelo da Ilha Fiscal',
    frame(28078.8, -2721.4, -0.284),
    2,
    36,
    [
      [-36, 4.5, 32, 14.5],
      [-36, -12.5, -28, 5],
      [24, -12.5, 32, 5],
      [-8, 14, 4, 16.5],
    ],
    -15,
    24,
    -0.57,
  ),
  site(
    'mam',
    'Museu de Arte Moderna',
    frame(27494.5, -866.2, -0.044),
    4,
    17.2,
    [
      [-65, -4.5, -55, 4.5],
      [0, -4.5, 10, 4.5],
      [-30, -1, -22, 7],
    ],
    -38,
    49,
    -0.14,
  ),
  site(
    'forte',
    'Forte de Copacabana',
    frame(26072.2, 7104.4, 0.144),
    3.5,
    10.7,
    [
      [-53, -19, -38, 18],
      [-51, 4, 39, 29],
      [-27, -26, 41, 13],
      [-19, -34, 26, -22],
      [-44, 28, 25, 35],
      [40, -17, 50, 16],
      [49, -8, 53, 10],
    ],
    -62,
    -26,
    -0.09,
  ),
  site(
    'nacional',
    'Hotel Nacional',
    frame(18636.9, 8338.2, -0.112),
    5.5,
    106,
    [
      [-17, -8, 17, 8],
      [-13, -13, 13, 13],
      [-8, -17, 8, 17],
      [-32, 4, 43, 41],
      [-45, 30, -26, 47],
      [13, 40, 43, 65],
      [22, 64, 43, 78],
      [-48, 43, -40, 61],
      [-29, 48, 0, 67],
      [-43, 65, -6, 73],
    ],
    -16,
    98,
    -0.38,
  ),
  site(
    'outeiro',
    'Glória do Outeiro',
    frame(27118.9, -7.6, -2.80659),
    32.1,
    27.5,
    [
      [-7.7, -3, 7.7, 7],
      [-5, -6, 5, 10],
      [-6, -13, 6, -5],
      [-4, -16, 4, -12],
      [-3.3, 9, 3.3, 17.5],
    ],
    10,
    32,
    -0.55,
  ),
  site(
    'guanabara',
    'Palácio Guanabara',
    frame(26206.3, 1765.1, -2.016),
    7.3,
    23,
    [
      [-14, -24, 14, 0],
      [-26, 0, 26, 20],
      [-5, 20, 5, 24.6],
      [-24, 20, -15, 23],
      [15, 20, 24, 23],
    ],
    5,
    44,
    -0.18,
  ),
]
for (let u = -65; u <= 65; u += 10)
  for (const z of [-12, 12]) coast[2].blocks.push([u - 0.55, z - 0.74, u + 0.55, z + 0.74])
const buildings = [...civic, ...coast]
const quay: Point2[] = [
  [-51, -25],
  [-50, 28],
  [32, 29],
  [53, 23],
  [71, 13],
  [72, 7],
  [48, -21],
]

// The coastal DEM rolls down towards sea level underneath the masonry.
// Limit corrections to the actual platform, including its clipped east end.
export function landmarkFloor(x: number, z: number, ground: number) {
  if (x > 28014 && x < 28163 && z > -2770 && z < -2676) {
    const { f, y } = coast[1]
    const u = (x - f.x) * f.dx + (z - f.z) * f.dz
    const v = (z - f.z) * f.dx - (x - f.x) * f.dz
    for (let i = 0; i < quay.length; i++) {
      const [a, b] = quay[i],
        [c, d] = quay[(i + 1) % quay.length]
      if ((c - a) * (v - b) > (d - b) * (u - a)) return ground
    }
    return Math.max(ground, y + 0.05)
  }
  if (x > 27484 && x < 27512 && z > -855 && z < -820) {
    const { f, y } = coast[2]
    const u = (x - f.x) * f.dx + (z - f.z) * f.dz
    const v = (z - f.z) * f.dx - (x - f.x) * f.dz
    if (Math.abs(u - 5) <= 3.05 && Math.abs(v - 28) < 11) {
      const tread = Math.max(0, Math.floor((Math.abs(v - 28) - 9.5) / 0.36))
      return Math.max(ground, y + 0.46 - 0.164 * tread)
    }
  }
  if (x > 27114 && x < 27138 && z > -41 && z < -20) {
    const { f, y } = coast[5]
    const u = (x - f.x) * f.dx + (z - f.z) * f.dz
    const v = (z - f.z) * f.dx - (x - f.x) * f.dz
    const step = Math.floor((v - 17.915) / 0.33)
    if (step >= 0 && step < 34 && Math.abs(u) <= 3 + step * 0.0465)
      return Math.max(ground, y + 1.15 - step * 0.184)
  }
  return ground
}
export const entries = [
  ['maua', 'Museu do Amanhã · Praça Mauá', ...pier.point(-38, 6), pier.angle + Math.PI / 2 - 0.06, -0.117],
  ['pier', 'Píer Mauá · Baía de Guanabara', ...pier.point(346, 31), pier.angle - Math.PI / 2 + 0.31, -0.13],
  ['anoite', 'Edifício A Noite', ...noite.point(-12, -87), noite.angle + Math.PI - 0.14, -0.416],
  ['mar', 'Museu de Arte do Rio', ...mar.point(55, 16), mar.angle - Math.PI / 2 - 0.48, -0.17],
  ['roda', 'Yup Star Rio · Porto Maravilha', ...wheel.point(-19, 75), wheel.angle + 0.25, -0.431],
  ['catedral', 'Catedral Metropolitana', ...cathedral.point(12, 79), cathedral.angle - 0.15, -0.43],
  ...buildings.map((place) => place.walk),
] as const
// Matching full signatures makes this fail safely if a survey tile is rebuilt.
// Both geometry and obstacle workers skip only the replaced IPP records.
const replaced: Record<number, number[][]> = {
  433: [
    // Igreja de Nossa Senhora da Candelária
    [1, 26, 370, 5, 9387, 17073],
    [1, 26, 358, 5, 9298, 16797],
    [1, 28, 352, 8, 9027, 16953],
    [2, 28, 230, 20, 9003, 16905],
    [1, 28, 116, 8, 8586, 16956],
    [1, 28, 116, 5, 9316, 17092],
    [1, 28, 116, 5, 9200, 16746],
    [1, 29, 83, 4, 7043, 10468],
    [1, 26, 42, 60, 7438, 10621],
    [1, 26, 34, 4, 7439, 10706],
    [1, 24, 308, 19, 4989, 12140],
    [2, 26, 285, 7, 5102, 11844],
    [1, 24, 264, 6, 4931, 11929],
  ],
  473: [
    // MAM
    [1, 40, 173, 5, 15596, 11185],
    [1, 39, 171, 5, 14398, 11432],
    [1, 40, 169, 11, 15611, 11515],
    [1, 40, 167, 4, 15096, 11402],
    [2, 40, 137, 10, 14398, 11432],
    // Glória
    [1, 321, 154, 12, 11188, 19781],
    [1, 321, 104, 8, 11108, 19984],
    [1, 50, 741, 1534, 5801, 7477],
    // Theatro Municipal
    [1, 48, 322, 88, 10104, 5695],
    [2, 49, 207, 66, 10189, 5607],
    // Edifício Sede da Petrobras
    [2, 113, 1059, 26, 7523, 6192],
    [1, 113, 977, 18, 6974, 6910],
    [1, 113, 977, 10, 6812, 6434],
    [1, 113, 977, 4, 7506, 6882],
    // Palácio Gustavo Capanema
    [1, 64, 822, 154, 12777, 6236],
    [1, 64, 820, 35, 13261, 6082],
    [2, 64, 761, 26, 12853, 6237],
    [2, 64, 726, 9, 12649, 6241],
    [1, 65, 131, 12, 13212, 5838],
    [1, 61, 114, 13, 13238, 6692],
    [1, 61, 114, 12, 12995, 5912],
    // Biblioteca Nacional
    [1, 55, 393, 4, 11368, 6887],
    [2, 56, 308, 221, 11238, 6378],
    [1, 54, 245, 317, 11234, 6359],
    [1, 54, 245, 237, 11505, 7136],
    [1, 54, 245, 13, 11047, 6795],
    // Palácio Tiradentes
    [1, 27, 289, 47, 13007, 323],
    [1, 27, 276, 12, 13187, 314],
    [1, 26, 259, 7, 13105, 254],
    [4, 26, 236, 39, 13041, 212],
    [1, 28, 217, 4, 12889, 690],
    [1, 27, 216, 4, 12748, 477],
    [1, 27, 196, 4, 13364, 359],
    [1, 27, 196, 18, 13196, 506],
    [1, 27, 196, 19, 13045, 170],
    [1, 27, 196, 26, 12911, 639],
    [1, 27, 196, 22, 12785, 362],
    [4, 27, 174, 34, 12982, 207],
  ],
  513: [
    // Guanabara
    [2, 73, 122, 26, 2184, 17342],
    // Palácio do Catete
    [1, 29, 238, 6, 10406, 4841],
    [1, 29, 213, 4, 10330, 4774],
    [3, 29, 194, 10, 10116, 4629],
  ],
  593: [
    // Main hotel and its separate survey roof, façade and terrace records.
    [1, 35, 426, 6, 6922, 10307],
    [1, 36, 421, 6, 7069, 10278],
    [1, 35, 410, 4, 7055, 10326],
    [1, 35, 287, 4, 6899, 10194],
    [1, 35, 287, 5, 6602, 10379],
    [1, 35, 287, 4, 6677, 10515],
    [1, 35, 287, 17, 6792, 10605],
    [1, 35, 287, 12, 7179, 10389],
    [1, 35, 287, 9, 7378, 10210],
    [1, 36, 42, 4, 7254, 9975],
    [1, 35, 34, 20, 6634, 10439],
    [1, 37, 50, 11, 6292, 10404],
    [4, 34, 384, 46, 7155, 10073],
    [1, 36, 351, 64, 6948, 10151],
    [1, 36, 42, 29, 7015, 10492],
  ],
  434: [
    // Ilha Fiscal
    [1, 20, 163, 78, 853, 12839],
    [1, 20, 90, 15, 1128, 12842],
    [1, 20, 90, 10, 481, 12756],
  ],
  633: [
    // Forte de Copacabana
    [1, 35, 83, 405, 600, 10677],
  ],
  669: [
    // Hotel Nacional
    [1, 55, 1058, 540, 6371, 3208],
    [1, 56, 82, 715, 6856, 3895],
    [1, 56, 32, 31, 5989, 4157],
  ],
}
export function bespoke(id: number, src: Int16Array, at: number) {
  const set = replaced[id]
  if (!set) return false
  for (const s of set)
    if (
      s[0] === src[at - 4] &&
      s[1] === src[at - 3] &&
      s[2] === src[at - 2] &&
      s[3] === src[at] &&
      s[4] === src[at + 1] &&
      s[5] === src[at + 2]
    )
      return true
  return false
}
export function onPier(x: number, z: number) {
  if (x < 26635 || x > 26865 || z < -3252 || z > -2878) return false
  const a = x - pier.x,
    b = z - pier.z
  const u = a * pier.dx + b * pier.dz,
    v = b * pier.dx - a * pier.dz
  if (u < -5 || u > 358.25 || v > 46.74 || v < -50) return false
  if (u >= 35) return v >= -36.6
  for (let i = 1; i <= 4; i++) {
    const [l, y] = pierEdge[i - 1],
      [r, t] = pierEdge[i]
    if (u <= r) return v >= y + ((t - y) * (u - l)) / (r - l)
  }
  return v >= -36.6
}
export function underMuseum(x: number, y: number, z: number) {
  if (y > deckY + 12 || !onPier(x, z)) return false
  const a = x - pier.x,
    b = z - pier.z
  const u = a * pier.dx + b * pier.dz,
    v = b * pier.dx - a * pier.dz
  return (
    u > 0 &&
    u < 327 &&
    Math.abs(v - Math.min(1.16, u * 0.0095)) < Math.min(7.05 + 0.128 * u, 22.41 - 0.059 * (u - 120))
  )
}
export function landmarksNear(x: number, z: number, obstacles: Footprint[]) {
  function add(f: ReturnType<typeof frame>, base: number, h: number, points: Point2[]) {
    const a = points.map(([u, v]) => f.point(u, v))
    const cx = a.reduce((s, p) => s + p[0], 0) / a.length,
      cz = a.reduce((s, p) => s + p[1], 0) / a.length
    const radius = Math.max(...a.map(([u, v]) => Math.hypot(u - cx, v - cz)))
    obstacles.push({ landmark: true, x: cx, z: cz, radius, h, y: base, v: a.flat(), holes: [] })
  }
  for (const { f, y, h, blocks } of buildings) {
    if (Math.hypot(x - f.x, z - f.z) > 470) continue
    for (const [l, a, r, b] of blocks)
      add(f, y, h, [
        [l, a],
        [r, a],
        [r, b],
        [l, b],
      ])
  }
  if (Math.hypot(x - 26749, z + 3060) < 555) {
    add(pier, deckY, 18, [
      [73, -16],
      [120, -21],
      [220, -15.3],
      [230, -12],
      [230, 14],
      [220, 17.3],
      [120, 23],
      [73, 17],
    ])
  }
  if (Math.hypot(x - mar.x, z - mar.z) < 480) {
    add(mar, 2.55, 23, [
      [-10, 0],
      [10, 0],
      [10, 52.7],
      [-10, 52.7],
    ])
    add(mar, 2.5, 23, [
      [-9.9, 61.5],
      [5.2, 61.5],
      [5.2, 110.2],
      [-9.9, 110.2],
    ])
  }
  if (Math.hypot(x - noite.x, z - noite.z) < 405)
    add(noite, 2.8, 102, [
      [-34, -10.1],
      [34, -10.1],
      [34, 10.1],
      [-34, 10.1],
    ])
  if (Math.hypot(x - cathedral.x, z - cathedral.z) < 440) {
    add(
      cathedral,
      5,
      74.7,
      Array.from(
        { length: 56 },
        (_, i): Point2 => [52.8 * Math.cos((i * Math.PI) / 28), 52.8 * Math.sin((i * Math.PI) / 28)],
      ),
    )
  }
}
// Low fixtures and pool edges are obstacles, not buildings or occluders.
export function fixturesNear(x: number, z: number, solid: (b: Body) => void) {
  const add = (f: ReturnType<typeof frame>, u: number, v: number, w: number, d: number, a = 0) => {
    const [px, pz] = f.point(u, v)
    if (Math.hypot(x - px, z - pz) < 300 + w) solid(body(px, pz, f.angle + a, w, d))
  }
  if (Math.abs(x - coast[1].f.x) < 390 && Math.abs(z - coast[1].f.z) < 390) {
    const f = coast[1].f
    for (let i = 0; i < quay.length; i++) {
      if (i === 1) continue
      const [a, b] = quay[i],
        [c, d] = quay[(i + quay.length - 1) % quay.length]
      add(f, (a + c) / 2, (b + d) / 2, Math.hypot(c - a, d - b) / 2, 0.27, Math.atan2(d - b, c - a))
    }
    for (const u of [-39, -17, 13, 33]) add(f, u, 20, 0.25, 0.25)
    for (let i = 0; i < 7; i++) add(f, -45 + i * 13, 25, 0.13, 0.13)
  }
  if (Math.abs(x - coast[0].f.x) < 390 && Math.abs(z - coast[0].f.z) < 390) {
    add(coast[0].f, -49.55, -6.8, 6.6, 13.35)
    for (const s of [-1, 1]) {
      for (const u of [4, 8]) add(coast[0].f, u * s, 24, 0.29, 0.29)
      for (const u of [10, 32]) add(coast[0].f, u * s, 19.5, 0.26, 0.26)
    }
  }
  if (Math.abs(x - coast[2].f.x) < 390 && Math.abs(z - coast[2].f.z) < 390) {
    add(coast[2].f, -15.35, 28, 17.15, 7.47)
    add(coast[2].f, 39.35, 28, 31.15, 7.47)
    for (let i = 0; i < 10; i++) {
      const u = -29 + i * 10
      if (Math.abs(u - 5) > 6) add(coast[2].f, u, 37.93, 4, 2.54)
    }
  }
  for (const s of [-1, 1]) {
    add(coast[6].f, 17.5 * s, 31, 12.5, 0.2)
    add(coast[6].f, 12 * s, 28, 0.29, 0.29)
    add(coast[6].f, 26 * s, 26, 0.29, 0.29)
    add(coast[5].f, 11.6 * s, 1, 0.12, 17)
  }
  if (Math.hypot(x - 26749, z + 3060) < 545) {
    for (const ring of [pierEdge, ...pools]) {
      for (let i = ring === pierEdge ? 1 : 0; i < ring.length; i++) {
        const [u, v] = ring[i],
          [a, b] = ring[(i + ring.length - 1) % ring.length]
        add(
          pier,
          (u + a) / 2,
          (v + b) / 2,
          Math.hypot(u - a, v - b) / 2 + 0.04,
          0.17,
          Math.atan2(b - v, a - u),
        )
      }
    }
    for (const [u, v] of trees) add(pier, u, v, 0.26, 0.26)
    for (const [u, v] of racks) add(pier, u, v, 1.96, 0.37)
    for (const u of benches) add(pier, u, 40.6, 1.48, 0.41)
    for (let i = 0; i < 14; i++) add(pier, 12 + i * 25, 26.3 + (i > 3 ? 1.35 : 0), 0.14, 0.14)
    for (let k = -8; k <= 8; k++) if (k) add(pier, -3, k * 3.89, 0.087, 0.087)
    for (const [u, v] of bins) add(pier, u, v, 0.288, 0.28)
    add(pier, 23, -8, 0.42, 2.49)
    add(pier, 11, 0, 5.25, 5.25)
  }
  if (Math.hypot(x - visconde.x, z - visconde.z) < 330) add(visconde, 0, 0, 4.6, 4.6)
  if (Math.hypot(x - wheel.x, z - wheel.z) < 360) {
    for (const a of [-1, 1]) for (const b of [-1, 1]) add(wheel, 21 * a, 12 * b, 2.1, 1.86)
    add(wheel, 0, 0, 16, 5)
  }
}

// Pedestrian guidance only. Follow the existing deck between the mapped
// basins and rails. The end mitres coincide for any lateral offset. Do
// not add these paths to the street, terrain, traffic or paving networks.
export function pierWalk(): import('./surface').Strip[] {
  const points = [
    pier.point(1, -32.56),
    pier.point(356.52, -32.56),
    pier.point(356.52, 33.23),
    pier.point(1, 33.23),
  ]
  const road = {
    id: -316897830,
    name: 'Píer Mauá',
    kind: 0,
    lanes: 0,
    tier: -2,
    width: 2.4,
    one: false,
    points: points.flat(),
  }
  let offset = 0
  return points.slice(1).map(([x, z], i) => {
    const [a, b] = points[i]
    const length = Math.hypot(x - a, z - b)
    const strip = {
      road,
      a,
      b,
      length,
      dx: (x - a) / length,
      dz: (z - b) / length,
      offset,
      start: i ? 1 : 0,
      end: i === 2 ? 0 : -1,
      heights: [],
    }
    offset += length
    return strip
  })
}

// Walking viewpoints beside the procedural details, separate from landmarks.
export const districtWalks = [
  ['shell', 'Barra da Tijuca · Posto Shell', 772.6163, 9038.3087, .9263, -.042],
  ['posto', 'Campo Grande · Posto ALE', -11738.29, -5499.27, 1.24948, -.09],
  ['delegacia', 'Copacabana · 12ª DP', 26138.33, 5068.94, -.89523, .015],
  ['volley', 'Ipanema · Vôlei de praia', 23889.4, 7189.66, 0.351, 0.018],
  ['feira', 'Centro · Feira livre', 25785.74, -773.293, -1.128, 0.106],
  ['primatas', 'Tijuca · Cachoeira dos Primatas', 21669.93, 4013.52, -0.38, -0.16],
  ['cafe', 'Ipanema · Esplanada', 24073.994, 6914.568, -3.076, 0.057],
  ['barra', 'Barra · Comércio', 9029.019, 8550.519, 2.356, -0.21],
  ['beco', 'Rocinha · Fachadas', 19509.49, 7214.858, -0.121, -0.14],
  ['oficina', 'Bangu · Garagens', -2443.44, -5332.4, 0, 0.006],
] as const
