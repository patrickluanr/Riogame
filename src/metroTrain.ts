import { Materials, Kit, steel, ink, blue, halfPi } from './metroArt'
import { lineAt, lineColor, nameOf, terminal } from './metro'

// Six cars. The 5.5 m pitch is also used by the boarding clearance check.
// The door leaves on the far side remain mechanically shut.
export function trainModel(m: Materials, side: number, car: number) {
  const body = new Kit(m),
    leaves = [new Kit(m), new Kit(m)]
  const silver = 0xc4cbce,
    rubber = 0x242a30
  const mark = m.map('M', 128, 128, (c) => {
    c.fillStyle = '#006dac'
    c.beginPath()
    c.arc(64, 64, 62, 0, 2 * Math.PI)
    c.fill()
    c.font = 'italic bold 90px Arial'
    c.fillStyle = 'white'
    c.fillText('M', 21, 95)
  })
  {
    const cz = 22 * car - 55
    body.box(0, -0.145, cz, 3.1, 0.29, 21.65, rubber)
    body.panel(0, 0.007, cz, 3.03, 21.73, 0, m.tile('rubber', 2, 14), 0xd7dbd9, -halfPi)
    body.soft(0, 2.59, cz, 3.06, 0.61, 21.69, silver, m.metal)
    body.box(0, 2.35, cz, 2.69, 0.115, 21.67, 0xe3dfd3)
    for (const end of [-1, 1]) {
      const z = cz + end * 10.82
      body.box(0, 2.16, z, 3, 0.31, 0.12, 0xb2b5af)
      for (const s of [-1, 1]) {
        body.box(s * 1, 1, z, 1, 2, 0.13, 0xb6bcbb)
        body.box(s * 0.5, 0.99, z, 0.055, 2, 0.175, rubber)
        body.rod([s * 0.572, 0.11, z - end * 0.114], [s * 0.572, 2, z - end * 0.114], 0.022)
        body.panel(s * 0.981, 1.51, z - end * 0.071, 0.792, 0.6, end > 0 ? Math.PI : 0, m.diagram)
        for (let j = 0; j < 3; j++) body.box(s * 0.64, 1.02, z + end * (0.045 + j * 0.055), 0.25, 2.08, 0.036, ink)
      }
      body.box(0, -0.035, z + end * 0.085, 1.22, 0.07, 0.21, steel)
      for (const t of [-1, 1]) {
        const axle = cz + end * 7.75 + t * 1.03
        body.rod([-0.96, -0.75, axle], [0.96, -0.75, axle], 0.095, ink)
        for (const s of [-1, 1]) {
          body.rod([s * 0.729, -0.75, axle], [s * 0.875, -0.75, axle], 0.414, 0x454b4c)
          body.rod([s * 0.868, -0.75, axle], [s * 1.018, -0.75, axle], 0.19, steel)
          body.soft(s * 1.1, -0.64, axle, 0.22, 0.322, 1.37, 0x343c43)
        }
      }
    }
    for (const s of [-1, 1]) {
      const x = s * 1.49
      body.box(x, 2.19, cz, 0.134, 0.32, 21.68, silver, m.metal)
      body.box(s * 1.562, 2.24, cz, 0.019, 0.161, 21.66, blue)
      body.box(s * 1.569, 0.046, cz, 0.015, 0.08, 21.68, 0x144679)
      body.box(s * 0.96, 2.267, cz, 0.28, 0.06, 21.61, 0x777b80)
      body.rod([s * 0.53, 2.012, cz - 10.63], [s * 0.53, 2.012, cz + 10.63], 0.021)
      for (let i = -10; i < 11; i += 2) {
        body.soft(s * 0.96, 2.226, cz + i, 0.224, 0.035, 1.93, 0xfffaea, m.bright)
        body.rod([s * 0.53, 2.012, cz + i], [s * 0.53, 2.29, cz + i], 0.019)
        for (const dir of [-1, 1]) {
          const v = cz + i + dir * 0.45
          body.box(s * 0.53, 1.941, v, 0.026, 0.134, 0.045, ink)
          body.rod([s * 0.53, 1.89, v - 0.082], [s * 0.53, 1.878, v + 0.082], 0.017, 0xe5a133)
        }
        for (let f = 0; f < 3; f++) body.box(s * (0.25 + f * 0.045), 2.286, cz + i, 0.02, 0.02, 1.76, 0x58616a)
      }
      for (let j = -2; j <= 2; j++) {
        const full = Math.abs(j) < 2,
          z = cz + j * 5.5 - (full ? 0 : Math.sign(j) * 1.46)
        const w = full ? 3.91 : 1.44,
          glass = full ? 2.81 : 0.82
        body.box(x, 0.443, z, 0.116, 0.877, w, silver, m.metal)
        body.box(x, 1.928, z, 0.116, 0.263, w, 0xdce1de, m.metal)
        for (const dir of [-1, 1]) {
          body.box(x, 1.34, z + dir * (glass + w) * 0.25, 0.116, 0.922, (w - glass) * 0.5, silver, m.metal)
          body.box(x, 1.34, z + dir * glass * 0.5, 0.129, 0.931, 0.066, rubber)
          body.box(x, 1.34 + dir * 0.46, z, 0.13, 0.062, glass, rubber)
        }
        body.panel(x, 1.34, z, glass, 0.92, s * halfPi, m.window)
        if (!full) continue
        body.panel(s * 1.554, 0.52, z, 0.56, 0.56, s * halfPi, mark)
        for (let i = -3; i <= 3; i++) body.box(s * 1.55, 0.478 + i * 0.086, z + 1.02, 0.012, 0.013, 0.85, 0x969da1)
        body.shadow(s * 1.128, 0.014, z, 1.63, 5.12)
        body.box(s * 1.246, 0.308, z, 0.35, 0.28, 3.53, 0x65696a)
        for (let i = -3; i <= 3; i++) {
          const seat = i === -3 ? 0xd56f36 : (car + j) % 2 ? 0x17a9a2 : 0x088f88
          body.soft(s * 1.149, 0.467, z + 0.482 * i, 0.541, 0.108, 0.473, seat)
          body.soft(s * 1.362, 0.733, z + 0.482 * i, 0.101, 0.552, 0.473, seat, m.paint, 0, 0, -s * 0.123)
        }
        for (const dir of [-1, 1]) {
          const v = z + dir * 1.765
          body.rod([s * 0.887, 0.304, v], [s * 0.887, 1.874, v], 0.021)
          body.rod([s * 0.887, 1.874, v], [s * 0.53, 2.012, v], 0.021)
          body.rod([s * 0.887, 0.761, v], [s * 1.415, 0.761, v], 0.021)
          body.rod([s * 0.887, 0.351, v], [s * 1.373, 0.351, v], 0.021)
        }
        const seed = car * 25 + 7 * j + s + 21
        if ((car + j + s + 8) % 4 === 0) body.person(s * 0.733, 0, z, -s * halfPi, seed)
        if (seed % 3 !== 0) body.person(s * 1.122, 0, z + 0.482 * (seed % 2 ? 2 : -2), -s * halfPi, seed + 3, true)
      }
      for (let i = 0; i < 4; i++) {
        const z = cz + (i - 1.5) * 5.5
        body.box(x, 2.072, z, 0.211, 0.079, 1.66, ink)
        body.box(s * 1.52, 0.022, z, 0.151, 0.044, 1.68, 0xe9b93b)
        for (const dir of [-1, 1]) {
          const v = z + dir * 0.4,
            door = s === -side ? leaves[dir === 1 ? 1 : 0] : body
          const dx = s * 1.574
          door.box(dx, 0.445, v, 0.043, 0.828, 0.789, silver, m.metal)
          door.box(dx, 1.926, v, 0.043, 0.19, 0.789, silver, m.metal)
          door.box(dx, 1.34, v, 0.022, 1, 0.608, 0x6794a1, m.window)
          for (const k of [-1, 1]) {
            door.box(dx, 1.34, v + 0.349 * k, 0.055, 1, 0.106, silver, m.metal)
            door.box(dx, 1.34, v + 0.298 * k, 0.061, 0.995, 0.035, ink)
            door.box(dx, 1.34 + 0.493 * k, v, 0.063, 0.054, 0.619, ink)
          }
          door.box(dx, 1.025, v - dir * 0.39, 0.067, 2, 0.021, rubber)
          door.box(dx, 1.04, v, 0.029, 0.049, 0.556, 0xeac339)
          door.box(dx, 0.73, v, 0.048, 0.082, 0.232, 0xd94439)
          body.box(x, 1, z + dir * 0.806, 0.132, 2, 0.028, ink)
          body.rod([s * 1.314, 0.12, z + dir * 0.855], [s * 1.314, 2.14, z + dir * 0.855], 0.021)
        }
      }
    }
  }

  // Windshield and brushed fairing wrap around a leaning, tapered cab.
  for (const end of [-1, 1]) {
    if (car !== (end < 0 ? 0 : 5)) continue
    body.box(0, 1, end * 65.74, 2.73, 2.13, 0.18, ink)
    for (let j = 0; j < 28; j++) {
      const a = Math.PI * ((j + 0.5) / 28 - 0.5)
      const x = 1.49 * Math.sin(a),
        z = end * (65.49 + 1.6 * Math.cos(a))
      const yaw = Math.atan2(Math.sin(a), end * Math.cos(a))
      const pane = Math.abs(a) < 1.12
      body.box(x, 1.51, z, 0.191, 1.88, 0.111, pane ? 0x152733 : silver, m.metal, -0.165, yaw)
      body.box(x, 0.244, z + end * 0.132, 0.191, 0.798, 0.196, silver, m.metal, -0.078, yaw)
      body.box(x, 0.68, z + end * 0.118, 0.191, 0.136, 0.146, 0x101c23, m.metal, -0.12, yaw)
      body.box(x, 2.473, z - end * 0.177, 0.191, 0.26, 0.151, ink, m.metal, -0.36, yaw)
    }
    body.soft(0, -0.24, end * 66.34, 2.61, 0.367, 1.25, ink)
    body.box(0, -0.33, end * 67.075, 0.58, 0.355, 0.63, 0x3c4549)
    body.soft(0, 2.547, end * 65.9, 2.776, 0.45, 1.646, silver, m.metal)
    for (const s of [-1, 1]) {
      body.oval(s * 1.115, 1.253, end * 66.687, 0.381, 1.171, 0.432, 0x626d77, m.metal)
      for (const y of [1.12, 1.41])
        body.oval(s * 1.114, y, end * 66.86, 0.156, 0.196, 0.113, end === -side ? 0xfff7db : 0xe1322c, m.bright)
      body.rod([s * 0.122, 0.988, end * 67.253], [s * 0.716, 1.724, end * 66.988], 0.018, 0x121316)
    }
    body.panel(0, 1.03, end * 67.261, 0.253, 0.253, end > 0 ? 0 : Math.PI, mark)
  }
  const root = body.build(),
    doors = leaves.map((k) => k.build())
  root.add(...doors)
  root.position.z = 55 - 22 * car
  return { root, doors }
}

export function displays(m: Materials, id: number, service: number, side: number, car: number) {
  const b = new Kit(m)
  const dest = nameOf(terminal(service, side)),
    line = lineAt(service, id, side)
  const board = m.sign(line + '  ' + dest, '', lineColor[line], '#0a100f', '#ffb949')
  if (car === (side === 1 ? 0 : 5)) b.panel(0, 2.039, -side * 67.131, 1.628, 0.226, side > 0 ? Math.PI : 0, board)
  {
    const z = car * 22 - 55
    for (const k of [-1, 1]) {
      b.panel(k * 1.575, 1.929, z, 1.76, 0.196, k * halfPi, board)
      for (const j of [-1, 1]) b.panel(k * 1.398, 2.156, z + j * 2.75, 1.804, 0.24, -k * halfPi, board)
    }
  }
  return b.build()
}
