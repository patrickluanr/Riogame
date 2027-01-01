import * as T from 'three'
import earcut from 'earcut'
import { Kit, Materials, steel, light, yellow, blue, ink, halfPi } from './metroArt'
import { modern, surface, nameOf, services, lineAt, lineColor, terminal } from './metro'
import { plans, landing, stairFraction } from './metroPlan'

// Colours and profiles reference the vaulted western extension, older tiled
// stations in Centro, exposed steel in the north and granite in the south.
const enamel = [
  0x0b7699, 0xad4526, 0x297865, 0xc89a3e, 0x1b5382, 0x517b52, 0x305a8e, 0xb25038, 0x2394a1, 0x247990, 0xc04324,
  0x4b6c98, 0x884136, 0xcf8231, 0xb0523b, 0x007688, 0x8f7252, 0x3062a5, 0x63587a, 0x1d8d94, 0x1473a7, 0x278471,
  0x467bb0, 0x487575, 0x2098a3, 0x309272, 0x246d8d, 0x398558, 0xb85533, 0x498db4, 0xb58829, 0x458a7d, 0xa63f33,
  0x7e9548, 0x347b95, 0x436679, 0xa96642, 0x2d774e, 0x10845a, 0x277c8a, 0x25779b,
]
function mural(m: Materials, id: number) {
  return m.map(
    'art|' + id,
    1024,
    256,
    (c, w, h) => {
      const palette = ['#ebe4cd', '#122937', '#' + enamel[id].toString(16).padStart(6, '0'), '#f3ad42', '#709d94']
      c.fillStyle = palette[0]
      c.fillRect(0, 0, w, h)
      if (id === 38) {
        c.strokeStyle = palette[2]
        c.lineWidth = 12
        for (let i = 0; i < 8; i++) {
          c.beginPath()
          c.ellipse(512, 145, 440 - i * 36, 129 - i * 13, 0, 0, Math.PI * 2)
          c.stroke()
        }
      } else if (id === 29) {
        for (let k = 0; k < 18; k++) {
          c.fillStyle = palette[2 + (k % 3)]
          c.beginPath()
          c.ellipse(62 * k, 126 + 60 * Math.sin(k * 0.68), 35, 13, k * 0.46, 0, Math.PI * 2)
          c.fill()
        }
      } else if (id % 4 === 0 || id === 17 || id === 21) {
        for (let k = 0; k < 9; k++) {
          c.fillStyle = palette[(k + id) % 5]
          c.beginPath()
          c.moveTo(0, h)
          for (let x = 0; x <= w; x += 3)
            c.lineTo(x, k * 32 - 6 + 29 * Math.sin(0.016 * x + k * 0.35 + id) + 11 * Math.sin(x * 0.037 + k))
          c.lineTo(w, h)
          c.fill()
        }
      } else {
        for (let x = 0; x < 16; x++)
          for (let y = 0; y < 4; y++) {
            c.save()
            c.translate(32 + x * 64, 32 + y * 64)
            c.rotate((((x + 1) * (y + id) + id) % 4) * halfPi)
            c.fillStyle = palette[(x * y + id) % 5]
            c.fillRect(-32, -32, 64, 64)
            c.fillStyle = palette[(x + y + id + 1) % 5]
            c.beginPath()
            c.moveTo(-32, -32)
            c.arc(-32, -32, 64, 0, halfPi)
            c.fill()
            c.restore()
          }
      }
      c.fillStyle = '#23242148'
      for (let x = 0; x < w; x += 16) c.fillRect(x, 0, 1, h)
      for (let y = 0; y < h; y += 16) c.fillRect(0, y, w, 1)
    },
    'stone',
  )
}

// The line 4 entrances have glazed wayfinding boxes. At the earlier stations
// the blue circular sign and the green route stripe sit below the barrel vault.
function accessPanel(m: Materials, id: number, letter: string, accent: string, modernRoof: boolean) {
  return m.map('entry|' + id + letter, 1024, 208, (c, w, h) => {
    c.fillStyle = modernRoof ? '#242429' : '#006bad'
    c.fillRect(0, 0, w, h)
    c.fillStyle = id === 19 || surface(id) ? '#4eb454' : accent
    c.fillRect(0, 0, modernRoof ? 12 : 154, h)
    if (!modernRoof) {
      c.fillStyle = '#0564a0'
      c.beginPath()
      c.arc(88, 104, 58, 0, Math.PI * 2)
      c.fill()
      c.fillStyle = '#fff'
      c.font = 'italic bold 91px Arial'
      c.fillText('M', 47, 137)
    }
    const x = modernRoof ? 42 : 182
    c.fillStyle = '#fff'
    c.font = 'bold 79px Arial'
    c.fillText(nameOf(id), x, 109, w - x - 28)
    c.font = '42px Arial'
    c.fillText('Acesso ' + letter + '    •    MetrôRio', x, 174)
  })
}

function platformDetails(b: Kit, id: number) {
  const m = b.m,
    band = enamel[id]
  const vaulted = id === 16 || id === 18 || id === 23
  const artDeco = id === 9 || id === 10 || id === 12
  const beams = id === 6 || id === 7 || id === 4
  const open = surface(id)
  for (const s of [-1, 1]) {
    if (vaulted) {
      // Rock-cut side walls and segmented ribs of the deeper stations.
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 16,
          t = a + Math.PI / 16
        const x = 8.71 + 1.1 * Math.cos(a),
          u = 8.71 + 1.1 * Math.cos(t)
        const y = 3.4 + 2.13 * Math.sin(a),
          v = 3.4 + 2.13 * Math.sin(t)
        b.box(
          s * (x + u) * 0.5,
          (y + v) * 0.5,
          0,
          Math.hypot(u - x, v - y) + 0.02,
          0.11,
          140,
          id === 16 ? 0x846f59 : 0x747f86,
          m.paint,
          0,
          0,
          s * Math.atan2(v - y, u - x),
        )
      }
    }
    if (id === 20 || id === 21 || id === 22 || id === 24) {
      // Ventilation baffles, graduated ceiling strips and narrow light slots.
      for (let k = 0; k < 10; k++) {
        const x = s * (0.15 + 0.184 * k)
        b.box(
          x,
          4.89 + 0.28 * Math.cos(k * 0.29),
          -24,
          0.124,
          0.36,
          92,
          id === 21 ? (k % 2 ? 0xa77d59 : 0x8f6241) : id === 22 ? 0x728c99 : id === 20 ? 0xe3e1d9 : band,
          m.paint,
        )
      }
      if (id === 21 || id === 24) b.box(1.96 * s, 4.41, -24, 0.102, 0.058, 92, 0xffebc3, m.bright)
    }
    for (let j = -68; j <= 68; j += 4) {
      if (artDeco) {
        const x = 9.66 * s
        b.box(x, 2.61, j, 0.22, 5.66, 0.36, 0xe7d9bb)
        for (const r of [-1, 1]) b.box(x - 0.12 * s, 2.61, j + 0.112 * r, 0.06, 5.66, 0.045, 0xb5915d, m.metal)
        for (let k = 0; k < 3; k++)
          b.box(x - 0.056 * s, 3.74 + 0.14 * k, j, 0.33 + k * 0.07, 0.111, 0.54 + k * 0.16, band)
      }
      if (beams) {
        b.box(9.36 * s, 2.5, j, 0.34, 6.9, 0.32, 0x7d8584)
        b.rod([8.47 * s, 3.94, j], [5.34 * s, 4.91, j], 0.121, band)
        if (j < 22) b.box(2.1 * s, 4.55, j, 4.19, 0.42, 0.38, band)
      }
      if (open) {
        const sports = id === 38 || id === 40
        const w = sports ? 7.82 : 5.7
        const h = 5.02 + (sports ? 0.5 : 0)
        if (j < 68) {
          b.box((w + 5.54) * 0.5 * s, h, j + 2, w - 5.42, 0.118, 4.03, 0xa4b7bd)
          b.box(w * s, h - 0.19, j + 2, 0.128, 0.49, 4.02, band)
          if (sports) {
            b.rod([w * s, h - 0.27, j], [3.26 * s, 4.71, j], 0.082, 0xdee3e1)
            b.rod([w * s, h - 0.27, j], [3.26 * s, 4.71, j + 4], 0.056, 0xdfe2e3)
          }
        }
        if (j % 12 === 0) {
          b.box(9.13 * s, 1.01, j, 0.15, 4.51, 0.16, steel)
          b.panel(9.04 * s, 2.48, j, 4.79, 0.775, -s * halfPi, m.sign(nameOf(id), '', '#08b86d', '#06639b'))
        }
      }
    }
    // Passenger help points, recessed fire hose cases and extinguishers.
    const x = 2.48 * s
    for (const z of [24.47, 38.65]) {
      b.soft(x, 1.24, z, 0.155, 1.22, 0.684, 0xa42725, m.metal)
      b.box(x + 0.086 * s, 1.32, z, 0.018, 0.704, 0.457, ink)
      b.rod([x + s * 0.13, 0.756, z], [x + s * 0.13, 1.439, z], 0.123, 0xdf3e26)
      b.rod([x + s * 0.13, 1.43, z], [x + s * 0.13, 1.59, z], 0.037, steel)
      b.box(x + s * 0.135, 1.58, z - 0.052, 0.061, 0.038, 0.206, ink)
      b.box(x + s * 0.247, 1.19, z, 0.02, 0.148, 0.115, light)
      b.soft(x, 1.32, z + 0.7, 0.184, 0.735, 0.367, 0xe4bb42)
      for (let i = 0; i < 6; i++) b.box(x + 0.096 * s, 1.501 - 0.026 * i, z + 0.7, 0.016, 0.011, 0.23, ink)
      b.rod([x + 0.08 * s, 1.162, z + 0.7], [x + 0.132 * s, 1.162, z + 0.7], 0.062, 0x258767)
    }
  }
  if (id === 38 || id === 40 || id === 29) {
    for (const s of [-1, 1]) {
      b.box(s * 4.65, 5.04, 0, 0.155, 0.84, 140, band)
      for (let j = -64; j <= 64; j += 8) {
        for (const k of [-1, 1]) b.rod([s * 4.65, 4.66, j], [s * 4.65, 5.69, j + 4 * k], 0.061, light)
      }
    }
  }
}

// One riser and nosing per step. The walking slope uses this same pitch,
// flight length and landing interval, including on the elevated approaches.
function flight(b: Kit, n: number, rise: number, half: number, band: number) {
  const m = b.m,
    step = rise / n
  for (let i = 0; i < n; i++) {
    const start = i * 0.32 + Math.floor(i / 14) * 1.2,
      y = (i + 0.5) * step
    b.box(0, y - 0.13, -start - 0.16, half * 2, 0.26, 0.322, i % 2 ? 0xa6a398 : 0xb0aca3)
    b.box(
      0,
      y + 0.006,
      -start - (rise > 0 ? 0.036 : 0.284),
      half * 2,
      0.012,
      0.059,
      i % 14 === 0 || i % 14 === 13 || i === n - 1 ? yellow : 0x353940,
    )
    if (i % 14 === 13 && i < n - 1) b.box(0, y - 0.13, -start - 0.92, half * 2, 0.26, 1.2, 0x999993)
  }
  const end = n * 0.32 + Math.floor((n - 1) / 14) * 1.2
  for (const side of [-1, 1]) {
    const x = side * (half - 0.106)
    for (let i = 0; i < n; i += 14) {
      const a = i * 0.32 + (i / 14) * 1.2,
        d = Math.min(14, n - i),
        y = i * step,
        z = -a - d * 0.16
      for (const h of [0.69, 0.98]) {
        b.rod([x, y + h, -a], [x, y + h + d * step, -a - d * 0.32], 0.031, steel)
        if (i + d < n)
          b.rod([x, y + h + d * step, -a - d * 0.32], [x, y + h + d * step, -a - d * 0.32 - 1.2], 0.031)
      }
      for (const j of [0, d * 0.5, d])
        b.rod([x, y + j * step - 0.11, -a - j * 0.32], [x, y + j * step + 0.98, -a - j * 0.32], 0.022)
      b.box(
        side * (half - 0.012),
        y + d * step * 0.5 + 0.23,
        z,
        0.085,
        0.325,
        Math.hypot(0.32, step) * d,
        band,
        m.paint,
        Math.atan2(step, 0.32),
      )
    }
  }
  return end
}
export function stairModel(m: Materials, id: number, index: number) {
  const plan = plans[id],
    g = plan.gates[index],
    b = new Kit(m),
    up = surface(id),
    band = enamel[id]
  const modernRoof = modern(id) && id !== 19
  const rise = plan.y + landing - g.y
  const len = flight(b, g.n, rise, 1.135, band)
  const trim = up ? 0x248263 : modernRoof ? 0x384652 : 0x085b97
  const accent = up ? '#13be84' : modernRoof ? '#ffbd32' : '#ff8322'
  const letter = String.fromCharCode(65 + index)
  const panel = accessPanel(m, id, letter, accent, modernRoof)
  b.box(0, 2.79, 0.11, 2.69, 0.61, 0.18, trim)
  b.panel(0, 2.796, 0.212, 2.61, 0.55, 0, panel)
  b.panel(0, 2.796, 0.01, 2.61, 0.55, Math.PI, m.sign('Saída   ↑', 'Acesso ' + letter, accent))
  b.box(0, 2.474, 0.147, 2.49, 0.034, 0.061, 0xfff6d6, m.bright)
  b.panel(0, 0.045, 0.215, 2.22, 0.39, 0, m.tile('tactile', 4, 1), 0xffffff, -halfPi)
  for (const s of [-1, 1]) {
    for (let k = 0; k <= 4; k++) {
      const z = -k * 1.84
      b.box(s * 1.204, 1.46, z, 0.112, 3.18, 0.127, modernRoof ? ink : steel, m.metal)
      if (!up && k < 4) b.panel(s * 1.207, 1.76, z - 0.92, 1.74, 2.36, s * halfPi, m.window)
    }
    if (!up) {
      b.box(s * 1.198, 0.122, -3.68, 0.216, 1.24, 7.46, 0x97958a)
      b.box(s * 1.198, 0.759, -3.68, 0.23, 0.092, 7.48, trim)
      b.box(s * 1.193, -1.86, -3.68, 0.168, 5.05, 7.36, 0xaaa896)
      b.panel(s * 1.105, -1.873, -3.68, 7.36, 5.05, -s * halfPi, m.tile('tile', 7, 5))
    }
  }
  if (!up) {
    const arch = id === 19 || id === 16 || id === 0 || id === 15
    for (let j = 0; j < (arch ? 12 : 1); j++) {
      const x = arch ? -1.32 + j * 0.22 : -1.32,
        x2 = x + (arch ? 0.22 : 2.64)
      const h = (a: number) => 3.09 + (arch ? 0.78 * Math.sqrt(Math.max(0, 1 - (a / 1.32) ** 2)) : 0)
      const r = -Math.atan2(h(x) - h(x2), x2 - x)
      b.box(
        (x + x2) * 0.5,
        (h(x) + h(x2)) * 0.5,
        -3.57,
        Math.hypot(x2 - x, h(x) - h(x2)) + 0.02,
        0.085,
        8.05,
        arch ? 0xe5dfd1 : trim,
        m.paint,
        0,
        0,
        r,
      )
      for (let k = 0; k < 5; k++) b.rod([x, h(x) - 0.09, -k * 1.84], [x2, h(x2) - 0.09, -k * 1.84], 0.06, steel)
    }
    b.box(0, 0.41, -7.428, 2.45, 1.63, 0.14, 0x868986)
    b.box(0, 1.88, -7.392, 2.37, 2.59, 0.07, 0x3e545b)
    b.panel(0, 1.58, -7.344, 2.2, 0.55, 0, m.sign('Plataformas  ↓', 'Embarque   /   Boarding', accent))
    b.panel(0, 2.19, -7.437, 2.27, 0.526, Math.PI, panel)
    for (const side of [-1, 1]) b.box(side * 0.84, 2.986, -3.6, 0.076, 0.053, 7, light, m.bright)
  }
  // The cover follows the flights below grade. The retaining walls stop at
  // the pavement lip and the canopy stays open to sunlight above it.
  const start = up ? 0 : 7.36
  for (let v = start; v < len - 0.001; v += 0.8) {
    const d = Math.min(0.8, len - v),
      z = -v - d / 2,
      y = rise * stairFraction(v + d / 2, g.n)
    if (up)
      b.box(
        0,
        y - 0.298,
        z,
        2.391,
        0.327,
        d + 0.1,
        0x9d9e94,
        m.paint,
        Math.atan2(rise * (stairFraction(v + d, g.n) - stairFraction(v, g.n)), d),
      )
    b.box(0, y + 3.04, z, 2.56, 0.42, d + 0.04, up ? 0xa7b2b0 : 0x3d474f)
    if (Math.round((v - start) / 0.8) % 3 === 0) b.box(0, y + 2.76, z, 1.81, 0.055, 0.14, light, m.bright)
    for (const s of [-1, 1]) {
      if (up) {
        b.rod([s * 1.18, y - 0.35, z], [s * 1.18, y + 3, z], 0.052, steel)
        b.panel(s * 1.154, y + 0.58, z, d, 1.44, s * halfPi, m.window)
      } else {
        b.box(s * 1.19, y + 1.23, z, 0.15, 4.25, d + 0.007, 0xabb4b1)
        b.panel(s * 1.11, y + 1.23, z, d, 4.25, -s * halfPi, m.tile('tile', 1, 4))
      }
    }
  }
  if (up)
    for (let k = 4; k < len; k += 6)
      b.rod([0, -2, -k], [0, rise * stairFraction(k, g.n) - 0.18, -k], 0.33, 0x9da196)
  const group = b.build()
  group.position.set(g.x, g.y - plan.y, g.z)
  group.rotation.y = -g.yaw
  return group
}

function hall(b: Kit, id: number) {
  const m = b.m,
    p = plans[id],
    accent = surface(id) ? '#2cbe80' : modern(id) ? '#f2bc30' : '#ff8c28',
    band = enamel[id]
  const H = landing
  const stair = new Kit(m)
  flight(stair, 44, H, 2.29, band)
  const lower = stair.build()
  lower.position.z = 22
  lower.rotation.y = Math.PI
  b.group.add(lower)
  b.box(0, H * 0.5 - 0.24, 41.59, 4.71, H + 0.47, 0.16, 0x737d80)
  b.box(0, H - 0.151, 40.68, 4.64, 0.299, 2.02, 0x96978d)
  for (const s of [-1, 1]) {
    b.box(s * 2.37, 5.43, 31.83, 0.15, 10.92, 19.74, 0xb3b7b4)
    b.panel(s * 2.288, 5.4, 31.83, 19.75, 10.9, -s * halfPi, m.tile('tile', 19, 10))
    b.panel(s * 2.277, 6, 31, 4.3, 1.04, -s * halfPi, mural(m, id))
    b.box(s * 1.51, 10.78, 31.83, 0.138, 0.085, 19.75, light, m.bright)
    for (let j = 0; j < 2; j++) {
      const x = s * (0.5 + j)
      b.soft(x, H + 0.53, 44.6, 0.264, 1.06, 1.53, steel, m.metal)
      b.soft(x, H + 1.075, 44.6, 0.238, 0.047, 1.466, 0x333d44)
      b.box(x, H + 1.113, 45.03, 0.167, 0.031, 0.25, 0x29e69e, m.bright)
      b.oval(x, H + 0.78, 45.35, 0.145, 0.156, 0.051, 0x55e788, m.bright)
      b.rod([x, H + 0.58, 44.73], [x - s * 0.142, H + 0.58, 44.9], 0.032)
      const z = 46.71 + j * 0.83
      b.soft(s * 2.763, H + 0.93, z, 0.47, 1.86, 0.77, blue, m.metal)
      b.box(s * 2.508, H + 1.19, z, 0.086, 0.65, 0.65, ink)
      b.box(s * 2.458, H + 1.24, z, 0.025, 0.363, 0.534, 0x64b7cb, m.bright)
      b.box(s * 2.435, H + 0.76, z, 0.179, 0.086, 0.48, steel)
      b.box(s * 2.505, H + 0.55, z, 0.088, 0.107, 0.31, ink)
    }
    b.box(s * 2.72, H + 0.58, 44.62, 0.776, 1.16, 0.14, steel)
    b.panel(s * 2.72, H + 1.93, 44.62, 0.77, 0.58, 0, m.diagram)
  }
  b.box(0, 10.97, 31.8, 4.92, 0.19, 19.8, 0x363d42)
  b.box(0, 8.04, 22, 4.84, 5.96, 0.21, 0x46576a)
  b.panel(0, 8.16, 22.12, 4.56, 1.18, 0, mural(m, id))
  for (const [z, h] of [
    [21.91, 2.9],
    [40.77, H + 2.63],
    [44.5, H + 2.56],
  ]) {
    b.box(0, h, z, 3.94, 0.598, 0.128, ink)
    b.panel(
      0,
      h,
      z + 0.07,
      3.86,
      0.546,
      0,
      m.sign(z === 44.5 ? 'Embarque  ↑' : 'Plataformas  ↑', nameOf(id), accent),
    )
    b.panel(0, h, z - 0.07, 3.86, 0.546, Math.PI, m.sign('Saída  ↑', 'Rua   /   Exit', accent))
  }
  const holes: number[] = [],
    vertices: number[] = [],
    uv: number[] = []
  for (const ring of p.rings) {
    if (uv.length) holes.push(uv.length / 2)
    for (const [x, z] of ring) {
      vertices.push(x, 0, z)
      uv.push(x, z)
    }
  }
  for (const roof of [false, true]) {
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
    geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    geo.setIndex(earcut(uv, holes))
    geo.computeVertexNormals()
    const mat = m.tile(roof ? 'rock' : 'paving', 1, 1).clone()
    mat.side = T.DoubleSide
    const slab = new T.Mesh(geo, mat)
    slab.userData.local = true
    slab.position.y = H + (roof ? 3.4 : 0)
    b.group.add(slab)
  }
  for (const chain of p.walls)
    for (let i = 1; i < chain.length; i++) {
      const [x, z] = chain[i - 1],
        [u, v] = chain[i]
      const len = Math.hypot(x - u, z - v),
        yaw = -Math.atan2(v - z, u - x)
      b.box(
        (x + u) / 2,
        H + 1.526,
        (z + v) / 2,
        len + 0.038,
        3.85,
        0.145,
        modern(id) ? 0xdddaca : 0xb0babe,
        m.paint,
        0,
        yaw,
      )
      if (len > 1.75) {
        const count = Math.ceil(len / 1.08)
        for (let j = 0; j < count; j++) {
          const t = (j + 0.5) / count
          b.box(
            x + (u - x) * t,
            H + 1.68,
            z + (v - z) * t,
            len / count - 0.019,
            3.33,
            0.158,
            modern(id) ? 0xd9d7ce : 0xc9ceca,
            m.paint,
            0,
            yaw,
          )
        }
        b.box((x + u) / 2, H + 2.94, (z + v) / 2, len, 0.069, 0.22, steel, m.metal, 0, yaw)
        b.box((x + u) / 2, H + 0.86, (z + v) / 2, len, 0.056, 0.24, steel, m.metal, 0, yaw)
      }
      b.box((x + u) / 2, H + 1.52, (z + v) / 2, len + 0.039, 0.195, 0.17, band, m.paint, 0, yaw)
      b.box((x + u) / 2, H + 0.12, (z + v) / 2, len + 0.04, 0.24, 0.178, 0x454b50, m.paint, 0, yaw)
      for (let j = 2; j < len; j += 3.7) {
        const t = j / len
        b.box(x + (u - x) * t, H + 3.28, z + (v - z) * t, 2.53, 0.096, 0.55, light, m.bright, 0, yaw)
      }
    }
  for (const [index, g] of p.gates.entries()) {
    const letter = String.fromCharCode(65 + index)
    b.group.add(stairModel(m, id, index))
    const [x, z] = g.path[0]
    b.box(x, H + 2.603, z, 2.38, 0.452, 0.09, ink, m.paint, 0, -g.yaw)
    b.panel(
      x + Math.sin(g.yaw) * 0.058,
      H + 2.603,
      z - Math.cos(g.yaw) * 0.058,
      2.31,
      0.41,
      Math.PI - g.yaw,
      m.sign('Saída ' + letter + '  ↑', nameOf(id), accent),
    )
    for (let i = 1; i < g.path.length - 1; i++) {
      const [a, c] = g.path[i],
        [u, v] = g.path[i + 1],
        len = Math.hypot(u - a, v - c)
      if (len < 0.1) continue
      const yaw = Math.atan2(u - a, c - v)
      b.panel((u + a) / 2, H + 0.009, (v + c) / 2, 0.264, len, -yaw, m.tile('tactile', 1, 2), 0xffffff, -halfPi)
      for (let j = 3.7; j < len - 3; j += 9) {
        const t = j / len
        b.box(a + (u - a) * t, H + 3.29, c + (v - c) * t, 1.65, 0.08, 0.164, light, m.bright, 0, -yaw)
        if (surface(id))
          b.rod(
            [a + (u - a) * t, -14, c + (v - c) * t],
            [a + (u - a) * t, H - 0.05, c + (v - c) * t],
            0.412,
            0xadb3b2,
          )
        if (j % 27 < 6) {
          const x = a + (u - a) * t,
            z = c + (v - c) * t
          b.box(x, H + 2.62, z, 2.49, 0.384, 0.1, ink, m.paint, 0, -yaw)
          b.panel(
            x - Math.sin(yaw) * 0.059,
            H + 2.62,
            z + Math.cos(yaw) * 0.059,
            2.38,
            0.345,
            -yaw,
            m.sign('Embarque  ↑', 'Plataformas', accent),
          )
          b.panel(
            x + Math.sin(yaw) * 0.059,
            H + 2.62,
            z - Math.cos(yaw) * 0.059,
            2.38,
            0.345,
            Math.PI - yaw,
            m.sign('Saída ' + letter + '  ↑', nameOf(id), accent),
          )
        }
      }
    }
  }
}
export function stationModel(m: Materials, id: number) {
  const b = new Kit(m),
    out = surface(id),
    newer = modern(id)
  const title = nameOf(id)
  const band = enamel[id]
  const accent = out ? '#27b56e' : newer ? '#ffbb2e' : '#ff8421'
  // Platform top and wall. Walkable surface is independent of street grade.
  b.box(0, -0.631, 0, 9.95, 1.253, 140, 0x4c5051)
  b.panel(0, 0, 0, 9.94, 140, 0, m.tile('paving', 9, 123), 0xffffff, -halfPi)
  for (const s of [-1, 1]) {
    b.box(s * 4.85, -0.064, 0, 0.33, 0.14, 140, 0xb4b0a9)
    b.panel(s * 4.394, 0.008, 0, 0.41, 140, 0, m.tile('tactile', 1, 211), 0xffffff, -halfPi)
    b.box(s * 4.714, 0.014, 0, 0.062, 0.014, 140, yellow)
    b.box(s * 4.13, 0.012, 0, 0.059, 0.014, 140, 0x444949)
    b.box(s * 3.79, -0.045, 0, 0.485, 0.1, 140, 0x86857f)
    for (let z = -66; z <= 66; z += 11) {
      for (const k of [-1, 1]) b.box(s * 4.35, 3.263, z + 2.1 * k, 0.034, 1.35, 0.034, steel)
      b.box(s * 4.35, 2.778, z, 0.182, 0.77, 5.83, ink)
      b.panel(s * 4.248, 2.81, z, 5.66, 0.701, -s * halfPi, m.sign(title, 'MetrôRio', accent))
      if (!out) {
        b.panel(s * 9.815, 1.88, z, 5.95, 0.819, -s * halfPi, m.sign(title, '', accent, '#114477'))
        b.box(s * 9.886, 1.92, z, 0.118, 1.082, 10.99, band)
      }
      b.soft(s * 3.805, 3.937, z, 0.316, 0.103, 10.94, 0xfffae8, m.bright)
      if (z < 17) b.soft(s * 1.349, 3.937, z, 0.227, 0.099, 10.94, 0xfafaff, m.bright)
      b.box(s * 3.804, 4.024, z, 0.462, 0.102, 11, ink)
    }
    if (!out) {
      b.box(s * 10.2, 2, 0, 0.4, 8, 143, 0x3b4345)
      b.panel(
        s * 9.986,
        1.99,
        0,
        142,
        6.5,
        -s * halfPi,
        m.tile(newer ? 'tile' : 'rock', 95, 5),
        newer ? 0xabb9be : 0x93969d,
      )
      for (const h of [0.066, 0.217, 0.414, 3.412])
        for (let j = -7; j < 7; j++) b.box(s * 9.71, h, (j + 0.5) * 10, 0.13, 0.13, 10, ink)
      b.soft(s * 9.38, 3.061, 0, 0.14, 0.116, 139, light, m.bright)
    }
    // Patterned porcelain, fluted aluminium, exposed aggregate and ceramic
    // friezes carry a different rhythm along each station.
    for (let z = -60; z <= 60; z += 20) {
      const x = s * (out ? 4.52 : 9.61)
      if (!out) {
        b.panel(x, 1.78, z, 6.56, 1.77, -s * halfPi, mural(m, id))
        for (const k of [-1, 1]) b.box(x, 1.78 + k * 0.94, z, 0.12, 0.078, 6.73, steel, m.metal)
      }
      if (newer || id === 16) {
        for (let k = 0; k < 9; k++)
          b.box(
            s * (5.1 + k * 0.435),
            4.323 + 0.032 * k,
            z,
            0.156,
            0.255,
            19.9,
            id === 16 ? 0x705b47 : 0x99a3a5,
            m.metal,
          )
      }
      if (id === 38 || id === 40) {
        for (let k = 0; k < 4; k++)
          b.rod([s * 2.98, 4.72, z + 5 * k - 9], [s * 5.14, 5.26, z + 5 * k - 6.5], 0.087, band)
      }
    }
    const options = services(id, s)
    const info = options.map((p) => nameOf(terminal(p, s))).join('  /  ') || 'Desembarque'
    const number = options.map((p) => lineAt(p, id, s)).join(' · ')
    for (const z of [-60.5, -38.5, -16.5, 5.5, 16.5, 49.5]) {
      const x = s * 3.081
      for (const k of [-1, 1]) b.rod([x + k, 2.874, z], [x + k, 4.38, z], 0.017)
      b.box(x, 2.81, z, 2.723, 0.615, 0.133, ink)
      const sign = m.sign(
        info,
        'Plataforma ' + (s === 1 ? 1 : 2) + '    •    ' + number,
        options.length ? lineColor[lineAt(options[0], id, s)] : accent,
      )
      for (const dir of [-1, 1]) b.panel(x, 2.815, z + dir * 0.072, 2.68, 0.579, dir > 0 ? 0 : Math.PI, sign)
    }
  }
  // The stair core ends at the mezzanine lip. Close the remaining roof
  // and light the narrow passage around the foot of the stairs.
  b.box(0, 5.21, 55.88, 5.13, 0.212, 28.5, out ? 0x9daaaa : 0x495558)
  for (const s of [-1, 1]) {
    b.box(1.62 * s, 4.36, 55.9, 0.18, 0.11, 27.84, light, m.bright)
    b.panel(s * 2.453, 1.54, 31, 3.04, 0.86, s * halfPi, m.sign('Saída', 'Acessos   /   Exit', accent))
  }
  for (let i = -5; i <= 1; i++) {
    const z = i * 12 - 5
    if (id === 21 || id === 24) {
      b.rod([0, 0, z], [0, 4.18, z], 0.432, 0xdddcd2)
      for (let k = 0; k < 16; k++) {
        const a = (k * Math.PI) / 8
        b.rod(
          [0.365 * Math.cos(a), 2.81, z + 0.365 * Math.sin(a)],
          [1.24 * Math.cos(a), 4.53, z + 1.24 * Math.sin(a)],
          0.063,
          id === 21 ? 0xb88b5f : steel,
          m.metal,
        )
      }
      b.rod([0, 2.78, z], [0, 2.91, z], 0.469, band)
    } else if (id === 10 || id === 6 || (out && id % 2)) {
      b.box(0, 2.78, z, 0.89, 5.56, 0.82, 0xabb2b4)
      b.box(0, 1.62, z, 0.91, 0.47, 0.85, band)
      for (const k of [-1, 1]) b.rod([0, 3.24, z], [k * 2.47, 4.65, z], 0.112, steel)
    } else {
      b.rod([0, 0, z], [0, 5.9, z], 0.443, id === 16 ? 0x79634f : 0xc5cacb)
      if (modern(id))
        for (let j = 0; j < 9; j++)
          b.rod([0, 3.32 + j * 0.112, z], [0, 3.406 + j * 0.112, z], 0.45 + j * 0.068, steel, m.metal)
    }
    b.rod([0, 0, z], [0, 0.271, z], 0.482, 0x454c52)
    b.rod([0, 1.369, z], [0, 1.825, z], 0.449, band)
    b.shadow(0, 0.008, z, 3.41, 3.41)
    if (i % 2 === 0) {
      for (const s of [-1, 1]) {
        b.panel(s * 0.452, 1.45, z, 1.14, 0.859, s * halfPi, m.diagram)
        for (let j = 0; j < 4; j++) {
          const k = z + 1.45 + 0.589 * j
          b.shadow(s * 0.41, 0.005, k, 1.51, 1.09)
          b.soft(s * 0.41, 0.461, k, 0.591, 0.109, 0.553, 0x66767e, m.metal)
          b.soft(s * 0.166, 0.731, k, 0.097, 0.543, 0.553, steel, m.metal, 0, 0, s * 0.144)
          b.box(s * 0.41, 0.21, k, 0.09, 0.423, 0.155, ink)
          if ((id + i + j * s + 12) % 6 === 0)
            b.person(s * 0.412, 0, k, s * halfPi, 120 + id * 7 + j * 8 + i, true)
        }
      }
    }
  }
  // Portal clearance, overhead trusses and the light wells of the newer stops.
  for (const s of [-1, 1]) {
    const w = out ? 5.64 : 9.93
    for (let i = 0; i < 6; i++) {
      const u = ((i + 0.5) * w) / 6
      const h = 5.13 + (newer ? 1.47 : out ? 1.08 : 0.36) * Math.cos((u * 1.51) / w)
      b.box(s * u, h, -24, w / 6 + 0.03, 0.213, 93, out ? 0x9daaaa : newer ? 0x657782 : 0x343a3c)
      b.box(s * (2.44 + u * 0.72), h, 46, w / 6 + 0.03, 0.225, 48, 0x475258)
      if (newer && i === 3) b.box(s * u, h - 0.14, -24, 1.42, 0.042, 92, 0xfff4e1, m.bright)
    }
    for (let j = -68; j <= 68; j += 4) {
      b.box(
        s * (w * 0.51 + (j > 21 ? 1.18 : 0)),
        4.521,
        j,
        w - (j > 21 ? 2.36 : 0),
        0.274,
        0.142,
        steel,
        m.metal,
        0,
        0,
        -s * 0.064,
      )
      if ((newer || out) && j < 22) b.rod([s * 0.53, 4.57, j], [s * w * 0.74, 5.26, j], 0.071, steel)
    }
    b.box(s * 3.68, 4.33, 0, 1.15, 0.261, 141, 0x4f595f)
    b.box(s * 4.541, 4.22, 0, 0.126, 0.129, 140, band)
    for (let k = 0; k < 4; k++) b.box(s * (2.133 + 0.168 * k), 4.23, -25, 0.078, 0.09, 90, 0x263236)
    b.box(0, 0.647, s * 69.47, 9.8, 1.28, 0.09, 0x393f41)
    b.box(0, 1.24, s * 69.47, 9.84, 0.081, 0.099, yellow)
  }
  for (let j = 0; j < 15; j++) {
    const s = j % 2 ? 1 : -1
    b.person(
      s * (j % 3 === 0 ? 2.64 : 3.62),
      0.018,
      12 - 4.96 * j + 0.39 * Math.sin(j * 2),
      s * halfPi + 0.52 * Math.sin(j),
      id * 97 + j + 1,
    )
  }
  if (!out) {
    b.box(0, 6.97, -24, 20.2, 0.32, 93, 0x252834)
    for (const s of [-1, 1]) {
      b.box(6.21 * s, 6.08, 46, 7.54, 0.25, 48, 0x252834)
      b.box(0, 2.63, 70 * s, 7.14, 8.18, 0.22, 0x3f494f)
    }
  } else for (let j = -60; j <= 60; j += 20) b.rod([0, -24, j], [0, -1, j], 0.95, 0x8f9091)
  platformDetails(b, id)
  hall(b, id)
  return b.build()
}
