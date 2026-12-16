import Delatin from 'delatin'
export function grid(
  h: Int16Array,
  width: number,
  offset: number,
  step: number,
  count: number,
  size: number,
  adaptive = false,
) {
  const p: number[] = [],
    normals: number[] = [],
    ix: number[] = [],
    borders: number[][] = [[], [], [], []]
  function point(col: number, row: number) {
    const i = offset + row * width + col,
      x = col * size,
      z = row * size
    const l = p.length / 3
    p.push(x, h[i] * 0.25, z)
    let nx = (h[i - (col > 0 ? 1 : 0)] - h[i + (col < count ? 1 : 0)]) * 0.25
    let nz = (h[i - (row > 0 ? width : 0)] - h[i + (row < count ? width : 0)]) * 0.25
    if (col === 0 || col === count) nx *= 2
    if (row === 0 || row === count) nz *= 2
    const d = Math.hypot(nx, nz, 2 * size)
    normals.push(nx / d, (size * 2) / d, nz / d)
    if (!col) borders[0].push(l)
    if (!row) borders[1].push(l)
    if (col === count) borders[2].push(l)
    if (row === count) borders[3].push(l)
  }
  if (adaptive) {
    const t = new Delatin(h, width)
    t.run(step)
    for (let i = 0; i < t.coords.length; i += 2) point(t.coords[i], t.coords[i + 1])
    for (let i = 0; i < t.triangles.length; i++) ix.push(t.triangles[i])
  } else {
    for (let r = 0; r <= count; r += step)
      for (let c = 0; c <= count; c += step) {
        const k = p.length / 3
        point(c, r)
        if (r && c) {
          const j = k - count / step - 1
          ix.push(j - 1, k - 1, j, j, k - 1, k)
        }
      }
  }
  // Vertical edge strips cover the sub-pixel gap between different mesh densities.
  for (const line of borders) {
    line.sort((a, b) => p[a * 3] + p[a * 3 + 2] - p[b * 3] - p[b * 3 + 2])
    for (let j = 0; j < line.length; j++) {
      const i = line[j] * 3,
        b = p.length / 3
      p.push(p[i], p[i + 1] - 70, p[i + 2])
      normals.push(...normals.slice(i, i + 3))
      if (j) ix.push(line[j - 1], b - 1, b, line[j - 1], b, line[j])
    }
  }
  return { p: new Float32Array(p), normal: new Float32Array(normals), ix: new Uint32Array(ix) }
}
