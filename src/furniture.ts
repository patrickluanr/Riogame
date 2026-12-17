import { Batch, type XYZ } from './mesh'
export function lamp(
  b: Batch,
  x: number,
  y: number,
  z: number,
  angle: number,
  signal = false,
  axis = 0,
  face = 1,
) {
  const c = Math.cos(angle),
    s = Math.sin(angle)
  const point = (u: number, v: number): XYZ => [x + u * c, y + v, z + u * s]
  const pole = 0x83898b
  const h = signal ? 5.35 : 8.4
  b.bar(point(0, -0.47), point(0, 0.21), 0.19, 0x727572)
  b.bar(point(0, 0.16), point(0, 1.24), 0.124, pole)
  b.bar(point(0, 1.2), point(0, h), 0.084, pole, 3)
  if (signal) {
    b.bar(point(0, h), point(4.6, h), 0.065, 0x464849)
    for (const [u, v] of [
      [0.04, 3.42],
      [4.35, 5.36],
    ]) {
      const [px, py, pz] = point(u, v)
      b.box(px, py, pz, 0.41, 1.14, 0.35, 0x1b2125, -angle)
      for (let i = 0; i < 3; i++) {
        b.sphere(
          px - s * 0.18 * face,
          py + 0.347 * (1 - i),
          pz + c * 0.18 * face,
          0.131,
          0.136,
          0.124,
          [0xff2821, 0xff9913, 0x38f897][i],
          31 + axis * 3 + i,
        )
        b.box(
          px - s * 0.18 * face,
          py + 0.49 - 0.347 * i,
          pz + c * 0.18 * face,
          0.35,
          0.036,
          0.276,
          0x111516,
          -angle,
        )
      }
    }
  } else {
    b.bar(point(0, h - 1.55), point(1.3, h + 0.32), 0.051, pole)
    b.bar(point(0, h - 0.32), point(2.8, h + 0.51), 0.06, pole)
    b.bar(point(1.25, h + 0.306), point(3.23, h + 0.57), 0.053, pole)
    const [px, py, pz] = point(3.22, h + 0.57)
    b.box(px, py, pz, 1.01, 0.136, 0.396, 0x696d70, -angle)
    b.box(px, py - 0.071, pz, 0.785, 0.068, 0.313, 0xffedb9, -angle, 4)
  }
}
export function bench(b: Batch, x: number, y: number, z: number, heading: number) {
  const c = Math.cos(heading),
    s = Math.sin(heading)
  for (const u of [-0.81, 0.81]) {
    b.box(x + u * c, y + 0.21, z + u * s, 0.12, 0.49, 0.57, 0x394742, -heading)
    b.box(x + u * c + s * 0.25, y + 0.57, z + u * s - c * 0.25, 0.085, 0.82, 0.069, 0x283536, -heading)
  }
  for (let j = 0; j < 5; j++) {
    const v = j * 0.113 - 0.23
    b.box(x - s * v, y + 0.49, z + c * v, 2.08, 0.055, 0.1, 0xa67040, -heading)
  }
  for (let j = 0; j < 3; j++)
    b.box(x + s * 0.23, y + 0.65 + j * 0.115, z - c * 0.23, 2.07, 0.083, 0.042, 0xb27b4a, -heading)
}
export function bin(b: Batch, x: number, y: number, z: number) {
  b.bar([x, y - 0.23, z], [x, y + 0.91, z], 0.248, 0xe16d22)
  b.bar([x, y + 0.89, z], [x, y + 0.94, z], 0.264, 0x45423a)
  b.bar([x, y + 0.93, z], [x, y + 0.95, z], 0.2, 0x151811)
}
export function parasol(b: Batch, x: number, y: number, z: number, shade: number) {
  b.bar([x, y - 0.41, z], [x, y + 2.43, z], 0.034, 0xcabf98)
  function point(i: number, r: number, h: number): XYZ {
    return [x + Math.cos((i * Math.PI) / 6) * r, y + h, z + Math.sin((i * Math.PI) / 6) * r]
  }
  for (let i = 0; i < 12; i++) {
    const color = i % 2 ? shade : 0xf5f0d5
    b.quad(point(i, 0, 2.43), point(i, 1.22, 2.03), point(i + 1, 1.22, 2.03), point(i + 1, 0, 2.43), color)
    b.quad(
      point(i, 1.22, 2.03),
      point(i, 1.22, 1.89),
      point(i + 1, 1.22, 1.89),
      point(i + 1, 1.22, 2.03),
      color,
    )
  }
  for (const s of [-1, 1]) {
    b.box(x + s * 0.6, y + 0.36, z, 0.54, 0.075, 0.51, 0xf3e9d7)
    b.box(x + s * 0.6, y + 0.65, z - 0.24, 0.54, 0.62, 0.085, 0xf3e9d7, 0, 0, -0.24)
    for (const a of [-1, 1]) b.box(x + s * 0.6 + a * 0.216, y + 0.15, z, 0.051, 0.34, 0.48, 0xe0dcca)
  }
}
export function kiosk(b: Batch, x: number, y: number, z: number, angle: number, paint: number) {
  const c = Math.cos(angle),
    s = Math.sin(angle)
  b.box(x, y + 1.15, z, 4, 2.5, 3, 0xf1ead8, -angle)
  b.box(x, y + 1.62, z, 4.05, 1.12, 3.084, 0x193138, -angle, 2)
  b.box(x, y + 1.12, z, 4.62, 0.153, 3.58, 0x945927, -angle)
  b.box(x, y + 2.52, z, 5, 0.32, 4, paint, -angle)
  for (const dir of [-1, 1]) {
    const point = (u: number, h: number): XYZ => [
      x + dir * (c * u - s * 2.012),
      y + h,
      z + dir * (s * u + c * 2.012),
    ]
    b.quad(
      point(-1.69, 2.367),
      point(1.69, 2.367),
      point(1.69, 2.676),
      point(-1.69, 2.676),
      paint,
      28,
      1,
      1,
      paint === 0x168188 ? 4 : 9,
    )
    for (const u of [-1.05, 0, 1.05]) {
      const px = x + c * u - s * dir * 1.696,
        pz = z + s * u + c * dir * 1.696
      b.bar([px, y + 1.2, pz], [px, y + 1.49, pz], 0.047, 0x639756)
      b.bar([px, y + 1.49, pz], [px, y + 1.571, pz], 0.027, 0x436343)
    }
  }
  b.box(x, y + 2.735, z, 4.56, 0.18, 3.74, 0xddded2, -angle)
  for (const side of [-1, 1])
    for (const offset of [-1.4, 1.4]) {
      const u = 1.9 * side
      b.box(x + c * u - s * offset, y + 1.17, z + s * u + c * offset, 0.12, 2.6, 0.12, 0x60452e, -angle)
    }
}
export function planter(b: Batch, x: number, y: number, z: number, angle: number) {
  b.box(x, y + 0.225, z, 0.74, 0.46, 1.31, 0xc9c3b0, -angle, 15)
  b.box(x, y + 0.471, z, 0.65, 0.052, 1.19, 0x3a3526, -angle)
  for (let j = 0; j < 16; j++) {
    const a = j * 2.4,
      r = 0.34 + 0.17 * Math.cos(j * 23)
    const p: XYZ = [x + Math.cos(a) * r, y + 0.68 + 0.22 * Math.sin(a), z + Math.sin(a) * r]
    b.quad(
      [x, y + 0.43, z],
      [x + 0.08, y + 0.48, z + 0.05],
      p,
      [p[0] - 0.194, p[1] + 0.012, p[2] - 0.084],
      j % 3 ? 0x467937 : 0x6b9535,
      22,
    )
  }
}
export function bollard(b: Batch, x: number, y: number, z: number) {
  b.bar([x, y - 0.12, z], [x, y + 0.825, z], 0.092, 0x434a49)
  b.bar([x, y + 0.64, z], [x, y + 0.73, z], 0.095, 0xf2d171)
  b.bar([x, y + 0.807, z], [x, y + 0.87, z], 0.099, 0x939691)
}
export function streetSign(b: Batch, x: number, y: number, z: number, angle: number, slot: number) {
  const c = Math.cos(angle),
    s = Math.sin(angle)
  const p = (u: number, h: number, v: number): XYZ => [x + u * c - v * s, y + h, z + u * s + v * c]
  b.box(...p(0, 2.68, 0), 1.78, 0.379, 0.12, 0x174064, -angle)
  for (const side of [-1, 1]) {
    const u = 0.882 * side,
      v = 0.069 * side
    b.quad(p(-u, 2.5, v), p(u, 2.5, v), p(u, 2.86, v), p(-u, 2.86, v), 0xffffff, 30, 1, 1, slot)
  }
}
export function shelter(b: Batch, x: number, y: number, z: number, a: number, side: number) {
  const s = Math.sin(a),
    c = Math.cos(a)
  const box = (u: number, v: number, h: number, w: number, l: number, d: number, color: number, mat = 0) =>
    b.box(x + u * c * side + v * s, y + h, z + u * s * side - v * c, w, d, l, color, -a, mat)
  for (const v of [-1.53, 1.53]) box(0.36, v, 1.3, 0.084, 0.094, 2.77, 0x48535b, 3)
  box(0.38, 0, 1.51, 0.046, 3.02, 1.72, 0x3b5964, 2)
  box(0, 0, 2.655, 1.55, 3.62, 0.145, 0x52626b, 3)
  box(-0.713, 0, 2.551, 0.115, 3.61, 0.21, 0x19658f)
  box(0, 0, 0.47, 0.49, 2.42, 0.081, 0xb58455)
  for (const v of [-0.94, 0.94]) box(0, v, 0.23, 0.158, 0.118, 0.512, 0x455358)
  box(0, -1.51, 1.46, 0.916, 0.119, 1.84, 0x166277)
  box(0, -1.51, 2.24, 0.84, 0.133, 0.17, 0xf6c659)
}

// Beach concession cart. All parts fit inside the registered footprint.
export function carrinho(b: Batch, x: number, y: number, z: number, angle: number, coco: boolean) {
  const s = Math.sin(angle),
    c = Math.cos(angle)
  const pt = (u: number, v: number, h: number): XYZ => [x + c * u - s * v, y + h, z + s * u + c * v]
  const body = coco ? 0x187951 : 0xd94124
  b.box(x, y + 0.59, z, 1.38, 0.704, 0.746, body, -angle)
  b.box(x, y + 0.95, z, 1.48, 0.074, 0.83, 0xece8d8, -angle, 3)
  for (const dir of [-1, 1]) {
    for (const u of [-0.51, 0.51]) {
      b.bar(pt(u, dir * 0.336, 0.195), pt(u, dir * 0.423, 0.195), 0.186, 0x202124)
      b.bar(pt(u, dir * 0.423, 0.195), pt(u, dir * 0.433, 0.195), 0.109, 0xd1ccbb, 3)
    }
    b.bar(pt(dir * 0.65, 0, 0.97), pt(dir * 0.65, 0, 2.13), 0.023, 0x989a93, 3)
    const v = dir * 0.61
    b.quad(
      pt(-dir * 0.905, v, 1.941),
      pt(dir * 0.905, v, 1.941),
      pt(dir * 0.905, v, 2.18),
      pt(-dir * 0.905, v, 2.18),
      body,
      28,
      1,
      1,
      coco ? 9 : 4,
    )
  }
  b.box(x, y + 2.2, z, 1.87, 0.065, 1.24, body, -angle)
  for (let j = 0; j < 9; j++)
    b.box(...pt((j - 4) * 0.204, 0, 2.239), 0.203, 0.021, 1.23, j % 2 ? body : 0xfff6d6, -angle)
  b.box(...pt(-0.32, 0, 1.186), 0.54, 0.383, 0.46, 0xf0efdc, -angle)
  b.box(...pt(-0.32, 0, 1.39), 0.56, 0.055, 0.47, body, -angle)
  for (let i = 0; i < 6; i++) {
    const p = pt(0.16 + 0.144 * (i % 3), i < 3 ? -0.124 : 0.115, 1.086)
    if (coco) b.sphere(...p, 0.085, 0.094, 0.084, i % 2 ? 0x95aa34 : 0x809738)
    else
      b.bar(p, pt(0.16 + 0.144 * (i % 3), i < 3 ? -0.124 : 0.115, 1.315), 0.054, i % 2 ? 0xf7a512 : 0x71404f)
  }
}

// R-19 speed plates. The route supplies the number, the curb supplies the location.
export function speedPlate(b: Batch, x: number, y: number, z: number, angle: number, limit: number) {
  const c = Math.cos(angle),
    s = Math.sin(angle)
  const point = (u: number, h: number, v: number): XYZ => [x + u * c - s * v, y + h, z + u * s + c * v]
  b.bar(point(0, -0.15, 0), point(0, 2.61, 0), 0.042, 0x979995, 3)
  b.bar(point(0, 2.48, 0.035), point(0, 2.48, 0.078), 0.36, 0x787d7c, 3)
  const r = 0.362
  b.quad(
    point(-r, 2.48 - r, 0.081),
    point(r, 2.48 - r, 0.081),
    point(r, 2.48 + r, 0.081),
    point(-r, 2.48 + r, 0.081),
    0xffffff,
    43,
    1,
    1,
    limit / 5 - 1,
  )
}

// The sign face shares the road-name atlas. Its back is unprinted galvanized steel.
export function trafficPlate(b: Batch, x: number, y: number, z: number, angle: number, kind: number) {
  const c = Math.cos(angle),
    s = Math.sin(angle),
    r = kind === 0 ? 0.383 : 0.444
  const face = (u: number, h: number): XYZ => [x + c * u - s * 0.052, y + 2.53 + h, z + s * u + c * 0.052]
  b.bar([x, y - 0.2, z], [x, y + 2.67, z], 0.038, 0x969891, 3)
  b.quad(face(-r, -r), face(r, -r), face(r, r), face(-r, r), 0xffffff, 44, 1, 1, kind)
}

// Follow the actual outline of the upper lifeguard station. Trim and glazing
// replace generic apartment detailing without replacing the measured roof.
export function posto(b: Batch, v: number[], roof: number, slot: number) {
  const last = v.length - 2
  for (let i = 0, j = last; i < v.length; j = i, i += 2) {
    const dx = v[i] - v[j],
      dz = v[i + 1] - v[j + 1],
      len = Math.hypot(dx, dz)
    if (len < 0.18) continue
    const c = dx / len,
      s = dz / len
    const x = (v[j] + v[i]) * 0.5,
      z = (v[j + 1] + v[i + 1]) * 0.5
    const a = -Math.atan2(s, c)
    const frame = (h: number, depth: number, height: number, color: number, k = 0) =>
      b.box(x + s * depth * 0.46, roof - h, z - c * depth * 0.46, len + 0.025, height, depth, color, a, k)
    frame(0.34, 0.24, 0.71, 0xf2f0e7)
    frame(0.75, 0.201, 0.124, 0xbc4228)
    frame(1.47, 0.116, 1.32, 0x356678, 2)
    frame(2.24, 0.35, 0.208, 0xeee5d4)
    for (let u = -len * 0.5; u < len * 0.5 - 0.04; u += 1.19) {
      b.box(x + c * u + s * 0.112, roof - 1.47, z + s * u - c * 0.112, 0.077, 1.33, 0.092, 0xe5e1cb, a, 3)
    }
    if (slot < 0 || len < 2.07) continue
    const p = (u: number, h: number): XYZ => [x + c * u + s * 0.245, roof - h, z + s * u - c * 0.245]
    b.quad(p(0.99, 0.61), p(-0.99, 0.61), p(-0.99, 0.087), p(0.99, 0.087), 0xffffff, 30, 1, 1, slot)
  }
}
