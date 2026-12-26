// The two workers read the same outer ring in decimetres. Keep the form
// in the low three bits of the existing 9-bit facade variation, so LOD and
// close geometry agree without expanding the GPU vertex format.
export const Form = {
  mixed: 0,
  infill: 1,
  tiled: 2,
  conjunto: 3,
  sobrado: 4,
  ribbon: 5,
  glass: 6,
  varanda: 7,
} as const

export function parcelStyle(src: Int16Array, at: number, tile: number, profile: number, height: number) {
  const h = height * 0.1
  let seed =
    Math.imul(src[at + 1], 3253) ^
    Math.imul(src[at + 2], 13331) ^
    Math.imul(tile, 13933) ^
    Math.imul(height, 16061)
  seed = Math.imul(seed ^ (seed >>> 16), 0x45d9f3b)
  seed = (seed ^ (seed >>> 16)) >>> 0
  const chance = (seed >>> 9) / 8388608
  let form: number = Form.mixed
  // Use the actual shell area to separate apartment slabs from narrow
  // houses of the same height. Neither storeys nor walls are added here.
  if (profile !== 8 && profile !== 10 && profile !== 13 && h > 2.5) {
    let twice = 0
    const end = at + 1 + 2 * src[at]
    for (let i = at + 1, j = end - 2; i < end; j = i, i += 2)
      twice += src[j] * src[i + 1] - src[i] * src[j + 1]
    const area = Math.abs(twice) * 0.005
    const low = profile === 0 || profile === 1 || profile === 5 || profile === 6 || profile === 11
    if (profile === 9 || (profile === 2 && h > 18) || (profile === 4 && h > 12 && chance < 0.14))
      form = chance < 0.58 ? Form.glass : Form.ribbon
    // The two coastal profiles come from the IPP boundaries. Keep short
    // houses and shallow additions out of the tower vocabulary.
    else if (profile === 14 && h > 9 && area > 54)
      form = chance < 0.51 ? Form.ribbon : chance < 0.79 ? Form.varanda : Form.mixed
    else if (profile === 15 && h > 9 && area > 54)
      form = chance < 0.66 ? Form.varanda : chance < 0.89 ? Form.ribbon : Form.mixed
    else if ((low || profile === 12) && area > 176 && h >= 9 && h < 22 && chance < 0.78) form = Form.conjunto
    else if (profile === 1 && h < 17)
      form = chance < 0.73 ? Form.infill : chance < 0.87 ? Form.tiled : Form.mixed
    else if (
      h < 17 &&
      (profile === 2 ||
        (profile === 7 && chance < 0.54) ||
        ((profile === 3 || profile === 14) && h < 12 && chance < 0.25) ||
        (profile === 0 && chance < 0.17))
    )
      form = Form.sobrado
    else if (h < 11.6 && profile !== 12) {
      if (area > 260 && chance < 0.32) form = Form.glass
      else if (chance < 0.67) form = Form.tiled
      else if (profile === 5 || profile === 6) form = chance < 0.82 ? Form.infill : Form.mixed
    } else if (h > 8.5) {
      if (profile === 4) form = chance < 0.87 ? Form.varanda : Form.ribbon
      else if (profile === 3 || profile === 12)
        form = chance < 0.43 ? Form.ribbon : chance < 0.86 ? Form.varanda : Form.mixed
      else
        form =
          chance < 0.33
            ? Form.ribbon
            : chance < 0.61
              ? Form.varanda
              : chance < 0.79 && h > 20
                ? Form.glass
                : Form.mixed
    }
  }
  // Packed signed short = 4 * (3 + profile * 512 + variation) + roof.
  // Reserve the last palette on profile 15 to avoid overflowing 32767.
  const palette = seed & 504
  return (profile === 15 && palette === 504 ? 496 : palette) | form
}
