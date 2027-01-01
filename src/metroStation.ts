import { Kit, Materials, steel, light, yellow, blue, ink, halfPi } from './metroArt'
import { sectionAt, modern, surface, nameOf, services, lineAt, lineColor, terminal, floorAt } from './metro'

function stairs(b: Kit, start: number, id: number) {
  const m = b.m
  const dir = start === 52 && surface(id) ? -1 : 1
  const tile = m.tile('paving', 4, 2)
  for (let i = 0; i < 2; i++) {
    const z = start + i * 8.4,
      y = floorAt(z, id)
    for (let j = 0; j < 16; j++) {
      const level = y + dir * (j + 0.5) * 0.17,
        k = z + j * 0.4
      b.box(0, level - 0.11, k + 0.2, 4.76, 0.22, 0.404, 0xb6b1a4)
      b.box(0, level + 0.005, k + (dir > 0 ? 0.043 : 0.357), 4.72, 0.014, 0.062, j % 15 === 0 ? yellow : 0x50555a)
      b.box(0, level - 0.11, k + (dir > 0 ? -0.003 : 0.403), 4.75, 0.166, 0.02, 0x64686a)
    }
    for (const s of [-1, 1]) {
      for (const h of [0.67, 0.94]) b.rod([s * 2.11, y + h, z], [s * 2.11, y + h + dir * 2.72, z + 6.4], 0.032)
      for (let k = 0; k <= 4; k++)
        b.rod(
          [s * 2.11, y + dir * k * 0.68 - 0.092, z + k * 1.6],
          [s * 2.11, y + dir * k * 0.68 + 0.94, z + k * 1.6],
          0.024,
        )
    }
    if (i === 0) {
      b.box(0, y + dir * 2.72 - 0.111, z + 7.4, 4.76, 0.222, 2, 0xadac9e)
      b.panel(0, y + dir * 2.72 + 0.004, z + 7.4, 4.71, 2, 0, tile, 0xffffff, -halfPi)
      for (const s of [-1, 1])
        for (const h of [0.67, 0.94])
          b.rod([s * 2.11, y + dir * 2.72 + h, z + 6.4], [s * 2.11, y + dir * 2.72 + h, z + 8.4], 0.032)
    }
  }
}
function hall(b: Kit, id: number) {
  const m = b.m,
    name = nameOf(id)
  const accent = surface(id) ? '#0aa554' : modern(id) ? '#f5bf2b' : '#ec8017'
  stairs(b, 22, id)
  stairs(b, 52, id)
  const top = floorAt(67, id)
  b.box(0, 5.24, 44.4, 4.78, 0.4, 15.2, 0x595f61)
  b.panel(0, 5.446, 44.4, 4.76, 15.2, 0, m.tile('paving', 4, 13), 0xffffff, -halfPi)
  b.panel(0, 5.452, 44.4, 0.31, 15.2, 0, m.tile('tactile', 1, 24), 0xffffff, -halfPi)
  b.box(0, top - 0.126, 68.8, 4.83, 0.25, 4, steel)
  b.panel(0, top + 0.005, 68.8, 4.77, 4, 0, m.tile('paving', 4, 4), 0xffffff, -halfPi)
  b.panel(0, top + 0.01, 67, 4.42, 0.34, 0, m.tile('tactile', 7, 1), 0xffffff, -halfPi)
  b.box(0, top + 1.64, 70.89, 4.94, 3.44, 0.23, ink)
  b.panel(0, top + 1.69, 70.75, 4.8, 3.35, Math.PI, m.tile('tile', 4, 3))
  b.panel(0, top + 1.87, 70.73, 3.62, 0.54, Math.PI, m.sign('Saída  ↑', 'Rua  /  Exit', accent))
  for (const s of [-1, 1]) {
    for (const [z, base, height, len] of [
      [29.4, 0, 8.9, 14.8],
      [44.4, 0, 8.9, 15.2],
      [61.4, 0, Math.max(8.9, top + 3.36), 18.8],
    ]) {
      b.box(2.386 * s, base + height * 0.5, z, 0.144, height, len, 0xa09c91)
      b.panel(
        2.304 * s,
        base + height * 0.5,
        z,
        len,
        height,
        -s * halfPi,
        m.tile('tile', Math.round(len), Math.round(height)),
      )
    }
    for (const start of [22, 52]) {
      const a = floorAt(start, id),
        d = Math.sign(floorAt(start + 15, id) - a)
      for (const k of [0, 8.4]) {
        const h = floorAt(start + k, id)
        b.box(2.29 * s, h + 2.93 + d * 1.36, start + k + 3.2, 0.036, 0.26, 6.99, blue, m.paint, -d * 0.402)
        b.box(2.26 * s, h + 2.62 + d * 1.36, start + k + 3.2, 0.065, 0.055, 6.91, light, m.bright, -d * 0.402)
      }
      b.box(2.29 * s, a + 2.72 * d + 2.93, start + 7.4, 0.036, 0.26, 2, blue)
    }
    b.panel(2.292 * s, 7.11, 41.74, 1.62, 1.216, -s * halfPi, m.diagram)
    b.panel(2.292 * s, 7.13, 48.68, 2.97, 0.452, -s * halfPi, m.sign(name, 'MetrôRio', accent))
    for (let k = 0; k < 2; k++) {
      const x = s * (0.5 + k)
      b.soft(x, 5.971, 44.6, 0.264, 1.06, 1.53, steel, m.metal)
      b.soft(x, 6.51, 44.6, 0.238, 0.047, 1.466, 0x333d44)
      b.box(x, 6.55, 45.03, 0.167, 0.031, 0.25, 0x29e69e, m.bright)
      b.oval(x, 6.221, 45.35, 0.145, 0.156, 0.051, 0x55e788, m.bright)
      b.rod([x, 6.03, 44.73], [x - s * 0.142, 6.03, 44.9], 0.032)
    }
    for (let i = 0; i < 2; i++) {
      const z = 46.85 + i * 0.86
      b.soft(s * 2.09, 6.34, z, 0.37, 1.81, 0.813, blue, m.metal)
      b.box(s * 1.89, 6.71, z, 0.049, 0.643, 0.707, ink)
      b.box(s * 1.848, 6.761, z, 0.042, 0.351, 0.569, 0x63cbdb, m.bright)
      b.box(s * 1.824, 6.259, z, 0.149, 0.096, 0.57, steel)
      b.box(s * 1.883, 6.008, z, 0.071, 0.114, 0.356, ink)
    }
  }
  b.box(0, 9.03, 36.95, 4.73, 0.26, 30.1, 0x35424b)
  const topRoof = Math.max(8.9, top + 3.31)
  b.box(0, topRoof + 0.1, 61.42, 4.78, 0.2, 19.03, 0x38434c)
  if (topRoof > 9) {
    b.box(0, 8.9 + (topRoof - 8.9) * 0.5, 51.93, 4.79, topRoof - 8.9, 0.19, 0x146097)
    b.panel(0, 10.22, 52.041, 4.56, 0.72, 0, m.sign('Embarque  ↑', 'Bilheteria   /   Plataformas', accent))
    b.box(0, 9.01, 52.1, 4.55, 0.08, 0.12, light, m.bright)
  }
  for (let i = 0; i < 17; i++)
    for (const s of [-1, 1]) {
      const z = 20 + i * 3
      b.box(s * 1.45, (z > 52 ? topRoof : 8.9) - 0.09, z, 0.154, 0.095, 2.67, light, m.bright)
    }
  for (const [z, h] of [
    [65, Math.max(top, floorAt(65, id)) + 2.52],
    [44.5, 7.953],
    [36.85, 7.945],
    [21.91, 2.89],
  ]) {
    b.box(0, h, z, 3.94, 0.598, 0.128, ink)
    b.panel(0, h, z + 0.07, 3.86, 0.546, 0, m.sign(z === 44.5 ? 'Embarque  ↑' : 'Plataformas  ↑', name, accent))
    b.panel(0, h, z - 0.07, 3.86, 0.546, Math.PI, m.sign('Saída  ↑', 'Exit   /   Rua', accent))
  }
}
export function stationModel(m: Materials, id: number) {
  const b = new Kit(m),
    out = surface(id),
    newer = modern(id)
  const title = nameOf(id)
  const band = out ? 0x08885b : newer ? 0x187bb1 : [0x3169a3, 0x962f29, 0xd88734, 0x236d62][id % 4]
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
    const options = services(id, s)
    const info = options.map((p) => nameOf(terminal(p, s))).join('  /  ') || 'Desembarque'
    const number = options.map((p) => lineAt(p, id, s)).join(' · ')
    for (const z of [-55, -32, -10, 9, 20, 53]) {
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
  for (let i = -5; i <= 1; i++) {
    const z = i * 12 - 5
    b.rod([0, 0, z], [0, 5.9, z], 0.443, 0xc5cacb)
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
  hall(b, id)
  return b.build()
}

export function rightOfWay(m: Materials, service: number, origin: number) {
  const b = new Kit(m)
  for (const s of [-1, 1]) {
    const x = s * 6.57
    b.box(x, -1.499, 0, 5.72, 0.43, 416, 0x5c6163)
    b.panel(x, -1.284, 0, 5.7, 416, 0, m.tile('rock', 5, 260), 0xffffff, -halfPi)
    for (const k of [-1, 1]) {
      b.box(x + k * 0.8, -1.201, 0, 0.065, 0.147, 414, 0x797675)
      b.box(x + k * 0.8, -1.142, 0, 0.088, 0.038, 414, steel, m.metal)
    }
    b.box(x + s * 1.415, -0.979, 0, 0.149, 0.114, 416, 0xc6bdac)
    for (let z = -204; z < 204; z += 0.68) b.box(x, -1.268, z, 2.562, 0.119, 0.224, 0x686561)
    for (let j = -12; j <= 12; j++) {
      const z = j * 16.32
      const section = sectionAt(service, origin - z)
      if (section) {
        b.box(s * 9.16, -0.78, z, 0.189, 1.23, 16.32, 0x848986)
        b.rod([s * 9.16, 0.682, z - 8.16], [s * 9.16, 0.682, z + 8.16], 0.036)
        b.box(s * 79, -6.27, z, 141, 0.26, 16.32, section === 3 ? 0x327989 : 0x748061)
        if (section === 3) {
          b.rod([s * 10.45, -6.4, z], [s * 10.45, 4.53, z], 0.178, steel)
          b.rod([s * 10.45, 4.53, z], [s * 10.45, -1.12, z + 7.9], 0.078, steel)
          b.rod([s * 10.45, 4.53, z], [s * 10.45, -1.12, z - 7.9], 0.078, steel)
        }
        if (section === 1) {
          // Tie vegetation to the survey, so it does not jump when
          // the moving corridor advances by four sections.
          const key = Math.round((origin - z) / 16.32) + s * 719
          for (let q = 0; q < 2; q++) {
            const u = s * (12.81 + Math.sin(key * 7 + q) * 1.31),
              v = z + q * 7 - 3.8
            const h = 1.89 + Math.cos(8 * key + q * 43) * 2.23
            b.rod([u, -6.3, v], [u, h, v], 0.166, 0x544b3d)
            for (let k = 0; k < 4; k++) {
              const a = k * 2.36 + key + q
              b.oval(
                u + Math.cos(a) * 1.12,
                h + k * 0.34,
                v + Math.sin(a) * 1.17,
                3.78,
                3.47,
                4.11,
                [0x264332, 0x3f6847, 0x55794a, 0x668554][k],
              )
            }
          }
        }
        b.rod([s * 9.16, -1.26, z], [s * 9.16, 0.689, z], 0.043)
        b.rod([s * 9.4, -1.18, z], [s * 9.4, 3.94, z], 0.074)
        b.box(s * 9.21, 3.86, z, 0.716, 0.172, 0.36, 0xcccfcf)
      } else {
        b.panel(s * 10.32, 1.992, z, 16.32, 7, -s * halfPi, m.tile('rock', 4, 2), 0x6b7479)
        b.box(s * 6.8, 5.26, z, 7.33, 0.26, 16.32, 0x10151d)
        for (let i = 0; i < 6; i++)
          b.box(s * 10.024, -0.19 + i * 0.18, z, 0.112, 0.112, 16.32, i === 4 ? 0x90371a : ink)
        b.box(s * 10.156, 1.477, z, 0.23, 5.66, 0.241, 0x55585c)
        b.box(s * 9.975, 2.16, z, 0.27, 0.48, 2.14, ink)
        b.box(s * 9.815, 2.16, z, 0.098, 0.123, 1.79, 0xf4d497, m.bright)
        b.box(s * 9.983, 1.235, z + 1.89, 0.283, 0.399, 0.947, yellow)
      }
    }
  }
  return b.build()
}
