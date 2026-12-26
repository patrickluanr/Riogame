import { Form } from './typology'
import type { Body } from './collision'
// A single linear RGBA8 field, evaluated once per street tile in the paving worker.
// R/G warm and cool emitters, B contact occlusion, A fraction of diffuse sky blocked.
// Units are world metres, with texel centres anchored to the same grid across swaps.
import type { XYZ } from './mesh'
import type { Footprint } from './streetMap'
import { gradeAt, type Grade } from './surface'

export const lightSize = 1024
export const lightSpan = 560
const step = lightSpan / lightSize
const scale = 4
export const probeSize = lightSize / scale
const n = probeSize
const pitch = step * scale
const pad = 24
const stride = n + pad * 2

function ramp(stops: number[], values: number[]) {
  // Store a radial falloff indexed by squared distance. No square root in the splat loop.
  const a = new Uint8Array(1025)
  let j = 1
  for (let i = 0; i <= 1024; i++) {
    const t = Math.sqrt(i / 1024)
    while (t > stops[j]) j++
    const f = (t - stops[j - 1]) / (stops[j] - stops[j - 1])
    a[i] = Math.round(values[j - 1] + f * (values[j] - values[j - 1]))
  }
  return a
}
const warm = ramp([0, 0.038, 0.355, 0.702, 1], [255, 255, 153, 54, 0])
const cool = ramp([0, 0.038, 0.355, 0.702, 1], [249, 249, 128, 41, 0])
const windowWarm = ramp([0, 0.038, 0.577, 1], [110, 110, 39, 0])
const windowCool = ramp([0, 0.038, 0.577, 1], [105, 105, 37, 0])
const contact = ramp([0, 0.03, 1], [192, 192, 0])

type Sources = {
  lights: XYZ[]
  windows: XYZ[]
  fixed: XYZ[]
  obstacles: Footprint[]
  bodies?: Body[]
  trees?: [number, number, number, number, boolean, number?][]
}

// Approximate diffuse reflectance in linear space, keyed to the same forms
// as the facade shader. Store only a byte per donor on the padded lattice.
const finishes = [
  [0, 0, 0], [0.49, 0.44, 0.37], [0.45, 0.16, 0.075], [0.12, 0.195, 0.217],
  [0.72, 0.70, 0.62], [0.58, 0.395, 0.204], [0.256, 0.41, 0.39],
]
function reflector(b: Footprint) {
  const form = (b.facade ?? 0) & 7
  if (form === Form.glass || b.profile === 9) return 3
  if (form === Form.infill || b.profile === 1) return 2
  if (form === Form.sobrado || form === Form.tiled) return (b.facade ?? 0) & 16 ? 5 : 6
  if (form === Form.varanda || form === Form.ribbon || b.profile === 4 || b.profile === 15 || b.profile === 14) return 4
  return 1
}

export function bakeLight(x: number, z: number, grade: Grade, src: Sources) {
  const cx = Math.round(x / pitch) * pitch,
    cz = Math.round(z / pitch) * pitch
  const ox = cx - lightSpan / 2,
    oz = cz - lightSpan / 2
  const pixels = new Uint8Array(lightSize * lightSize * 4)
  function stamp(u: number, v: number, radius: number, channel: number, lut: Uint8Array, amber = false) {
    const a = (u - ox) / step - 0.5,
      b = (v - oz) / step - 0.5,
      r = radius / step
    const left = Math.max(0, Math.ceil(a - r)),
      right = Math.min(lightSize - 1, Math.floor(a + r))
    const top = Math.max(0, Math.ceil(b - r)),
      bottom = Math.min(lightSize - 1, Math.floor(b + r))
    if (left > right || top > bottom) return
    const k = 1024 / (r * r)
    for (let j = top; j <= bottom; j++) {
      const dy = (j - b) * (j - b)
      let at = (j * lightSize + left) * 4 + channel
      for (let i = left; i <= right; i++, at += 4) {
        const d = ((i - a) * (i - a) + dy) * k
        if (d >= 1024) continue
        const c = lut[d | 0]
        pixels[at] = Math.min(255, pixels[at] + c)
        if (amber) pixels[at + 1] = Math.min(255, pixels[at + 1] + Math.round(c * 0.145))
      }
    }
  }
  const positions = new Float32Array(src.lights.length * 3),
    temperature = new Float32Array(src.lights.length)
  for (let i = 0; i < src.lights.length; i++) {
    const [u, h, v] = src.lights[i]
    const blue = Math.abs(Math.round(u * 3 + v)) % 5 === 1
    positions.set([u, h, v], 3 * i)
    temperature[i] = +blue
    stamp(u, v, 20, +blue, blue ? cool : warm)
  }
  for (const [u, cold, v] of src.windows) stamp(u, v, 4.76, +!!cold, cold ? windowCool : windowWarm, !cold)
  for (const [u, v, r] of src.fixed) stamp(u, v, r + 1.48, 2, contact)

  // Bake contact under oriented props and parked cars into the existing
  // ground channel. Fade over the footprint edge without darkening aisles.
  for (const { x, z, c, s, halfWidth: w, halfLength: l } of src.bodies ?? []) {
    if (Math.max(w, l) > 2.65) continue
    const a = (x - ox) / step - 0.5, b = (z - oz) / step - 0.5
    const radius = (Math.hypot(w, l) + 0.72) / step
    const strength = Math.min(224, 79 + 174 * Math.min(w, l))
    const left = Math.max(0, Math.ceil(a - radius)), right = Math.min(lightSize - 1, Math.floor(a + radius))
    const bottom = Math.min(lightSize - 1, Math.floor(b + radius))
    for (let j = Math.max(0, Math.ceil(b - radius)); j <= bottom; j++)
      for (let i = left; i <= right; i++) {
        const dx = (i - a) * step, dz = (j - b) * step
        const u = Math.max(0, Math.abs(dx * c + dz * s) - w * 0.78)
        const v = Math.max(0, Math.abs(dz * c - dx * s) - l * 0.78)
        const alpha = 1 - (u * u + v * v) / 0.5184
        if (alpha <= 0) continue
        const k = (j * lightSize + i) * 4 + 2
        pixels[k] = Math.max(pixels[k], strength * alpha * alpha)
      }
  }

  // Scan-convert the actual building rings with even/odd fill, including courtyards.
  // Pad the height field to keep the sky integral continuous near the edge.
  const roofs = new Float32Array(stride * stride)
  const donors = new Uint8Array(stride * stride)
  const foliage = new Uint8Array(stride * stride)
  // Small canopy footprints modulate the ground bounce. Keep
  // these out of the solid reflection field and out of the sky silhouette.
  for (const [u, , v, size, palm] of src.trees ?? []) {
    const i = Math.floor((u - ox) / pitch) + pad
    const j = Math.floor((v - oz) / pitch) + pad
    if (i < 2 || i >= stride - 2 || j < 2 || j >= stride - 2) continue
    const amount = Math.min(1, size * (palm ? 0.43 : 0.82))
    for (let dz = -2; dz <= 2; dz++)
      for (let dx = -2; dx <= 2; dx++) {
        const k = (j + dz) * stride + i + dx
        const cover = amount * (255 - 54 * (dx * dx + dz * dz))
        foliage[k] = Math.max(foliage[k], cover)
      }
  }
  const crosses: number[] = []
  const wall = new Uint8Array(lightSize * lightSize)
  wall.fill(32)
  for (const b of src.obstacles) {
    const reach = lightSpan / 2 + pitch * pad + b.radius
    if (Math.abs(b.x - cx) > reach || Math.abs(b.z - cz) > reach) continue
    const rings = [b.v, ...b.holes]
    const y = b.y + (b.eave ?? b.h)
    const finish = reflector(b)
    let lo = Infinity,
      hi = -Infinity
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        const a = (ring[j] - ox) / step - 0.5,
          c = (ring[j + 1] - oz) / step - 0.5
        const du = (ring[i] - ring[j]) / step,
          dv = (ring[i + 1] - ring[j + 1]) / step
        lo = Math.min(lo, ring[i + 1])
        hi = Math.max(hi, ring[i + 1])
        // Mark the centreline once. A pair of linear distance sweeps below
        // replaces dozens of overlapping strokes per pixel in dense blocks.
        const length = Math.max(1, Math.ceil(Math.max(Math.abs(du), Math.abs(dv))))
        const dx = du / length,
          dz = dv / length
        for (let k = 0; k <= length; k++) {
          const p = Math.round(a + k * dx),
            q = Math.round(c + k * dz)
          if (p >= 0 && q >= 0 && p < lightSize && q < lightSize) wall[q * lightSize + p] = 0
        }
      }
    }
    const end = Math.min(stride, Math.ceil((hi - oz) / pitch + pad - 0.5))
    for (let q = Math.max(0, Math.ceil((lo - oz) / pitch + pad - 0.5)); q < end; q++) {
      const v = oz + (q - pad + 0.5) * pitch
      crosses.length = 0
      for (const ring of rings)
        for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
          if (v < ring[i + 1] === v < ring[j + 1]) continue
          crosses.push(ring[j] + ((ring[i] - ring[j]) * (v - ring[j + 1])) / (ring[i + 1] - ring[j + 1]))
        }
      crosses.sort((a, b) => a - b)
      for (let k = 1; k < crosses.length; k += 2) {
        const left = Math.max(0, Math.ceil((crosses[k - 1] - ox) / pitch + pad - 0.5))
        const right = Math.min(stride, Math.ceil((crosses[k] - ox) / pitch + pad - 0.5))
        for (let p = left; p < right; p++) {
          const idx = q * stride + p
          if (y > roofs[idx]) {
            roofs[idx] = y
            donors[idx] = finish
          }
        }
      }
    }
  }
  distanceSweep(wall, 1)
  distanceSweep(wall, -1)
  return finishLight(cx, cz, ox, oz, pixels, positions, temperature, grade, roofs, wall, donors, foliage)
}

// Orthogonal steps cost four, diagonals six. Outer texels fade to zero
// in the shader long before the one-pixel gutter can enter a visible draw.
function distanceSweep(wall: Uint8Array, dir: number, size = lightSize) {
  const row = size * dir
  for (let z = 1; z < size - 1; z++) {
    let i = dir === 1 ? z * size + 1 : (size - z) * size - 2
    for (let x = 1; x < size - 1; x++, i += dir) {
      const a = wall[i - dir] + 4,
        b = wall[i - row] + 4
      const c = wall[i - row - dir] + 6,
        d = wall[i - row + dir] + 6
      wall[i] = Math.min(wall[i], a, b, c, d)
    }
  }
}
const falloff = Uint8Array.from({ length: 33 }, (_, i) => {
  const d = (i / 4) ** 2
  return Math.round((188 / (1 + d * 0.3)) * (1 - d / 64))
})

function finishLight(
  cx: number,
  cz: number,
  ox: number,
  oz: number,
  pixels: Uint8Array<ArrayBuffer>,
  positions: Float32Array<ArrayBuffer>,
  temperature: Float32Array<ArrayBuffer>,
  grade: Grade,
  roofs: Float32Array,
  wall: Uint8Array,
  donors: Uint8Array,
  foliage: Uint8Array,
) {
  // Cosine-weighted hemispherical obstruction is mean sin²(horizon elevation).
  // Evaluate eight directions at increasing radii, then tent filter onto the
  // finer contact grid. Occlusion affects indirect daylight, never direct sun.
  // Upper half is the existing roof probe. Lower half stores RGB diffuse
  // transfer and sqrt(grade) so steep streets shade at their own elevation.
  const probe = bakeProbe(roofs)
  const field = new Float32Array((n + 1) * (n + 1))
  const directions = [1, -1, stride, -stride, stride + 1, stride - 1, 1 - stride, -1 - stride]
  const radii = [1, 2, 4, 7, 11, 16, 22]
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const origin = gradeAt(grade, ox + (i + 0.5) * pitch, oz + (j + 0.5) * pitch) + 1.4
      const start = (j + pad) * stride + i + pad
      let sum = 0, red = 0, green = 0, blue = 0
      for (let k = 0; k < 8; k++) {
        const dir = directions[k]
        let slope = 0, covered = 0
        const width2 = pitch * pitch * (k < 4 ? 1 : 2)
        for (let t = 0; t < radii.length; t++) {
          const r = radii[t], sample = start + r * dir
          const rise = (roofs[sample] - origin) / r
          if (rise <= slope) continue
          slope = rise
          // Only the newly visible solid angle contributes. A distant wall
          // hidden by a nearer one cannot tint the shaded side of the street.
          const horizon = rise * rise / (rise * rise + width2)
          const weight = (horizon - covered) / (1 + 0.003 * r * r * width2)
          const color = finishes[donors[sample]]
          red += color[0] * weight
          green += color[1] * weight
          blue += color[2] * weight
          covered = horizon
        }
        sum += covered
      }
      if (i < n && j < n) {
        const k = 4 * (n * n + j * n + i)
        // Diffuse sky illuminates the visible portion of walls and ground.
        // The live sun/sky colour and cloud cover are applied at shading time.
        const sky = 1 - sum / 8
        const leaf = foliage[start] / 255
        const walls = (0.29 + 0.71 * sky) * 255 / 8
        const floor = 255 * sky
        probe[k] = Math.round(red * walls + floor * (0.115 - 0.067 * leaf))
        probe[k + 1] = Math.round(green * walls + floor * (0.103 + 0.046 * leaf))
        probe[k + 2] = Math.round(blue * walls + floor * (0.086 - 0.051 * leaf))
        probe[k + 3] = Math.min(255, Math.round(7.5 * Math.sqrt(Math.max(0, origin - 1.4))))
      }
      field[j * (n + 1) + i] = sum * (255 / 8)
    }
  for (let j = 0; j < lightSize; j++) {
    const v = Math.max(0, (j + 0.5) / scale - 0.5),
      f = v - (v | 0)
    for (let i = 0; i < lightSize; i++) {
      const u = Math.max(0, (i + 0.5) / scale - 0.5),
        g = u - (u | 0)
      const a = (v | 0) * (n + 1) + (u | 0),
        b = a + n + 1
      const k = j * lightSize + i
      pixels[k * 4 + 2] = Math.min(255, pixels[k * 4 + 2] + falloff[wall[k]])
      pixels[k * 4 + 3] = Math.round(
        (field[a] * (1 - g) + field[a + 1] * g) * (1 - f) + (field[b] * (1 - g) + field[b + 1] * g) * f,
      )
    }
  }
  return { cx, cz, pixels, positions, temperature, probe }
}

// A low-resolution height field for short reflected rays. Store roof elevation
// in quarter metres across RG, occupancy in B, and clearance in A. Bilinear
// interpolation of RG divided by B preserves elevations across silhouettes.
function bakeProbe(roofs: Float32Array) {
  const map = new Uint8Array(n * n * 8)
  const clearance = new Uint8Array(n * n)
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = i + j * n
      const roof = roofs[i + pad + (j + pad) * stride]
      const y = Math.min(65535, Math.round(Math.max(0, roof) * 4))
      map[4 * k] = y >> 8
      map[4 * k + 1] = y & 255
      map[4 * k + 2] = y > 0 ? 255 : 0
      clearance[k] = y > 0 ? 0 : 128
    }
  // Same chamfer metric, at the coarser pitch. Rays stop well inside the border.
  distanceSweep(clearance, 1, n)
  distanceSweep(clearance, -1, n)
  for (let i = 0; i < n * n; i++) map[4 * i + 3] = clearance[i]
  return map
}
