// Integer decimetres keep both workers on the same decision boundary.
// Only simple, convex, near-rectangular houses can take this roof. The ridge
// stays at the survey height and the eaves drop within the existing prism.
export function hipRoof(profile: number, height: number, outline: number[], scale = 1) {
  if (outline.length !== 8 || height < 37 || height > 116 || ![5, 6, 7, 11].includes(profile)) return
  let short = Infinity,
    long = 0,
    edge = 0
  for (let i = 0; i < 4; i++) {
    const a = i * 2,
      b = (a + 2) % 8,
      c = (a + 4) % 8
    const dx = Math.round((outline[b] - outline[a]) * scale),
      dz = Math.round((outline[b + 1] - outline[a + 1]) * scale)
    const u = Math.round((outline[c] - outline[b]) * scale),
      v = Math.round((outline[c + 1] - outline[b + 1]) * scale)
    const d = dx * dx + dz * dz
    if (dx * v - dz * u <= 0 || (dx * u + dz * v) ** 2 > 0.03 * d * (u * u + v * v)) return
    if (d < short) {
      edge = i
      short = d
    }
    long = Math.max(long, d)
  }
  if (short < 34 ** 2 || short > 132 ** 2 || long > 236 ** 2) return
  const variation = (height * 13 + short * 7 + long) % 17
  if (variation > (profile === 5 ? 7 : profile === 6 ? 12 : 14)) return
  return { edge, drop: Math.min(height - 29, Math.round(Math.sqrt(short) * (0.102 + 0.003 * variation)), 14) }
}
