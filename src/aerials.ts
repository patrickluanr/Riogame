import type { Batch, XYZ } from './mesh'

// A receiver and its bracket share a single small base. Positive z is south.
// Dishes look up and roughly northwest. Terrestrial arrays use varied bearings.
export function receiver(b: Batch, x: number, y: number, z: number, seed: number) {
  const dish = seed % 5 < 3
  const phi = dish ? -0.52 + (seed % 31) * 0.009 : (seed % 94) * 0.066
  const sx = Math.sin(phi),
    cz = Math.cos(phi)
  const local = (f: number, l: number, h: number): XYZ => [x + f * sx + l * cz, y + h, z - f * cz + l * sx]
  const metal = 0x8a9091
  const mast = dish ? 1.04 : 1.83 + (seed % 7) * 0.116
  b.box(x, y + 0.038, z, 0.28, 0.084, 0.28, 0x817a6c)
  b.bar(local(0, 0, 0.06), local(0, 0, mast), 0.041, metal, 3, false)
  if (!dish) {
    b.bar(local(-0.39, 0, mast), local(0.67, 0, mast), 0.025, metal, 3, false)
    for (let j = 0; j < 6; j++) {
      const d = -0.37 + j * 0.2,
        l = 0.34 - 0.026 * j
      b.bar(local(d, -l, mast), local(d, l, mast), 0.017, 0xbbc2bc, 3, false)
    }
    return
  }
  const r = seed % 2 ? 0.366 : 0.437,
    hub = local(0.06, 0, mast)
  const rim = (i: number) => {
    const a = (i * Math.PI) / 7,
      h = r * Math.sin(a)
    return local(0.129 - h * 0.76, r * Math.cos(a), mast + 0.059 + h * 0.65)
  }
  const c = seed % 4 ? 0xd5d1c5 : 0x7e8585
  const start = b.p.length / 3
  b.point(...hub, c, 50)
  for (let i = 0; i < 14; i++) {
    b.point(...rim(i), c, 50)
    b.ix.push(start, start + i + 1, start + ((i + 1) % 14) + 1)
  }
  const tip = local(0.494, 0, mast + 0.221)
  b.bar(rim(11), tip, 0.026, metal, 3, false)
  b.bar(tip, local(0.421, 0, mast + 0.173), 0.085, 0x373d43, 3, false)
  b.bar(local(0, 0, mast - 0.18), hub, 0.05, metal, 3, false)
}

// The hoist edge remains fixed. The physical vertex shader moves only the
// cloth, so this does not require per-frame JS updates or a separate mesh.
export function flag(b: Batch, x: number, y: number, z: number, rescue: boolean) {
  const h = rescue ? 3.15 : 3.94
  b.bar([x, y - 0.09, z], [x, y + h, z], 0.043, 0xbabcbc, 3)
  const start = b.p.length / 3
  for (let i = 0; i <= 10; i++) {
    const u = i * 0.1,
      k = start + i * 2
    for (let j = 0; j < 2; j++)
      b.point(x - u * 1.46, y + h - 0.14 - (1 - j) * 1.03, z + u * 0.34, 0xffffff, rescue ? 56 : 57, u, j)
    if (i) b.ix.push(k - 2, k, k + 1, k - 2, k + 1, k - 1)
  }
}
