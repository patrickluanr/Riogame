// Encode static textures to KTX2/Basis Universal, alongside the originals.
//
//   node scripts/encodeKtx2.mjs [--force] [name ...]
//
// Optional name filters (exact match on the source basename minus
// extension — substring would make "city" also match opacity.jpg) scope
// the run to matching textures only, e.g. re-encode just the atlases:
//   node scripts/encodeKtx2.mjs --force city surrounds
//
// Outputs (originals are kept as the RGBA8 fallback path):
//   public/materials/<name>.ktx2   for every used .jpg/.webp/.png in
//                                  materials/ (dead sources in DEAD below
//                                  are skipped — nothing in src/ loads them)
//   public/data/city.ktx2, public/data/surrounds.ktx2
//
// Encoding policy (deterministic; same input + same ktx2-encoder version =>
// same bytes):
//   * Albedo / atlases / sky / city / surrounds: ETC1S, qualityLevel 200,
//     compressionLevel 3. Transcodes to ETC2 (4 bpp) on Mali/old Android,
//     ASTC/BC7 elsewhere. ~8x less VRAM than RGBA8+mips.
//   * Normal maps (*_n.jpg): UASTC + RDO (quality 1.0) + zstd
//     supercompression + normal-map preset. Transcodes to ASTC 4x4 / BC7
//     (8 bpp). ETC1S block artifacts are visible on normals, hence UASTC.
//   * Mipmaps are generated and stored in-file for everything EXCEPT sky:
//     sky is sampled with textureLod(...,0) only (shaders.ts skySample) and
//     the JPG path already disables mip generation, so storing mips would
//     add ~33% VRAM for nothing. Loader must keep minFilter=LinearFilter
//     for sky.ktx2.
//   * Sky stays 4096x2048 (not downscaled): ETC1S already takes it from
//     33.6 MB VRAM to ~8.4 MB; halving resolution would soften the sun
//     disc/cloud detail at the horizon for another ~6 MB.
//   * Colour space: this renderer is display-referred (no sRGB decode
//     anywhere; see AGENTS.md). Files are therefore written WITHOUT the
//     sRGB transfer function in the DFD (isSetKTX2SRGBTransferFunc:false),
//     so three's KTX2Loader leaves colorSpace linear and sampling matches
//     the JPG path byte-for-byte in intent. isPerceptual:true is kept for
//     albedo only because it only steers the encoder's error metric toward
//     visually-weighted error; it does not change decoding.
//   * Non-multiple-of-4 dimensions (1254x1254 atlases) are resampled to
//     the next multiple of 4 (1256) with Lanczos3 via sharp. Resampling
//     (not padding) keeps the full-texture UV mapping unchanged.
//   * EVERY texture is encoded VERTICALLY FLIPPED versus its original.
//     Compressed textures cannot use UNPACK_FLIP_Y, while the originals
//     load via TextureLoader with flipY=true (image top at v=1); without
//     a baked flip the .ktx2 would sample mirrored in V (sky upside
//     down, atlas rows reversed, normal-map V gradient inverted). This
//     applies to materials exactly as it does to city/surrounds, whose
//     shader additionally samples with 1-uv.y.
//
// Dependencies (devDependencies): ktx2-encoder (Basis encoder WASM) and
// sharp (image decode/resize; ktx2-encoder's Node build requires a
// caller-supplied imageDecoder).
//
// Re-run after replacing any source texture. Existing .ktx2 outputs are
// skipped unless --force or the source is newer than the output.
// NOTE: a full --force re-encode of all 26 textures took ~45 min on the
// dev VM (ETC1S quality 200 / compression level 3 is slow, city.ktx2
// alone is minutes). Incremental runs only redo changed sources.

import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { encodeToKTX2 } from 'ktx2-encoder'
import sharp from 'sharp'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const force = process.argv.includes('--force')
const filters = process.argv.slice(2).filter((a) => a !== '--force')

const ETC1S = {
  isUASTC: false,
  qualityLevel: 200,
  compressionLevel: 3,
  isPerceptual: true,
  isSetKTX2SRGBTransferFunc: false,
  generateMipmap: true,
  isKTX2File: true,
}
const UASTC_NORMAL = {
  isUASTC: true,
  isNormalMap: true,
  isPerceptual: false,
  isSetKTX2SRGBTransferFunc: false,
  enableRDO: true,
  rdoQualityLevel: 1.0,
  needSupercompression: true,
  uastcLDRQualityLevel: 2,
  generateMipmap: true,
  isKTX2File: true,
}

// Decode (and if needed resample to a multiple of 4) to raw RGBA for the
// Basis encoder. Preserve AO alpha on packed maps. For RGB sources
// an alpha channel would make ETC1S spend codebook entries on it.
async function decode(buffer, flip = true) {
  const image = sharp(buffer)
  const { width, height } = await image.metadata()
  const w4 = Math.ceil(width / 4) * 4
  const h4 = Math.ceil(height / 4) * 4
  let pipeline = w4 === width && h4 === height ? image : image.resize(w4, h4, { kernel: 'lanczos3' })
  // sharp flip() mirrors vertically (top<->bottom); flop() is horizontal.
  if (flip) pipeline = pipeline.flip()
  const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { width: info.width, height: info.height, data: new Uint8Array(data) }
}

const KTX2_MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]
// KTX2 header: 12B magic, then u32s: vkFormat, typeSize, pixelWidth,
// pixelHeight, pixelDepth, layerCount, faceCount, levelCount,
// supercompressionScheme, ...
function verify(bytes, name) {
  if (bytes.length < 80 || !KTX2_MAGIC.every((b, i) => bytes[i] === b))
    throw new Error(`${name}: not a KTX2 file (bad magic)`)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u32 = (off) => view.getUint32(off, true)
  const header = {
    vkFormat: u32(12),
    width: u32(20),
    height: u32(24),
    levels: Math.max(1, u32(40)),
    supercompression: u32(44),
  }
  if (!header.width || !header.height) throw new Error(`${name}: zero dimensions in KTX2 header`)
  return header
}

// Estimated GPU residency after transcode, assuming the best format the
// target devices expose: ETC1S -> ETC2 4bpp, UASTC -> ASTC4x4/BC7 8bpp,
// plus the mip chain actually stored (x4/3 when levels > 1).
function vramEstimate({ width, height, levels }, isUASTC) {
  const bytesPerPixel = isUASTC ? 1 : 0.5
  const mipFactor = levels > 1 ? 4 / 3 : 1
  return width * height * bytesPerPixel * mipFactor
}
const rgba8Vram = ({ width, height, levels }) => width * height * 4 * (levels > 1 ? 4 / 3 : 1)
const mb = (n) => (n / 1048576).toFixed(2).padStart(7)

async function encodeOne(srcPath, options, flip = true) {
  const outPath = srcPath.replace(/\.[^.]+$/, '.ktx2')
  const [srcStat, outStat] = await Promise.all([
    stat(srcPath),
    stat(outPath).catch(() => null),
  ])
  if (!force && outStat && outStat.mtimeMs >= srcStat.mtimeMs) {
    const bytes = new Uint8Array(await readFile(outPath))
    return { name: basename(outPath), skipped: true, srcBytes: srcStat.size, outBytes: bytes.length, header: verify(bytes, outPath), isUASTC: options.isUASTC }
  }
  const source = await readFile(srcPath)
  const bytes = await encodeToKTX2(new Uint8Array(source), {
    ...options,
    imageDecoder: (buffer) => decode(buffer, flip),
  })
  const header = verify(bytes, outPath)
  await writeFile(outPath, bytes)
  return { name: basename(outPath), skipped: false, srcBytes: srcStat.size, outBytes: bytes.length, header, isUASTC: options.isUASTC }
}

// Sources nothing in src/ references; encoding them only bloats dist.
const DEAD = new Set(['foliage', 'opacity', 'grass_n', 'marble_n'])
const jobs = []
const materialsDir = join(root, 'public/materials')
for (const file of (await readdir(materialsDir)).sort()) {
  if (!/\.(jpg|webp|png)$/.test(file)) continue
  if (DEAD.has(file.replace(/\.[^.]+$/, ''))) continue
  // Surface RGBA contains four independent linear channels, including AO.
  const options = file === 'surface.webp'
    ? { ...UASTC_NORMAL, isNormalMap: false }
    : file.endsWith('_n.jpg')
      ? UASTC_NORMAL
      : file === 'sky.jpg'
        ? { ...ETC1S, generateMipmap: false }
        : ETC1S
  // flip=true for everything: see the vertical-flip note in the header.
  jobs.push([join(materialsDir, file), options, true])
}
for (const file of ['city.webp', 'surrounds.webp'])
  jobs.push([join(root, 'public/data', file), ETC1S, true])

const selected = filters.length
  ? jobs.filter(([srcPath]) =>
      filters.some((f) => basename(srcPath).replace(/\.[^.]+$/, '') === f),
    )
  : jobs
if (!selected.length) throw new Error(`no textures match filter: ${filters.join(' ')}`)

let srcTotal = 0
let outTotal = 0
let vramBefore = 0
let vramAfter = 0
console.log('file                     codec   dims        lv  disk MB  ->  ktx2 MB   VRAM MB -> ktx2 MB')
for (const [srcPath, options, flip] of selected) {
  const r = await encodeOne(srcPath, options, flip)
  const before = rgba8Vram(r.header)
  const after = vramEstimate(r.header, r.isUASTC)
  srcTotal += r.srcBytes
  outTotal += r.outBytes
  vramBefore += before
  vramAfter += after
  console.log(
    `${r.name.padEnd(24)} ${r.isUASTC ? 'UASTC' : 'ETC1S'}  ` +
      `${`${r.header.width}x${r.header.height}`.padEnd(11)} ${String(r.header.levels).padStart(2)}  ` +
      `${mb(r.srcBytes)}  -> ${mb(r.outBytes)}   ${mb(before)} -> ${mb(after)}${r.skipped ? '  (up to date)' : ''}`,
  )
}
console.log(
  `TOTAL ${selected.length} files: disk ${mb(srcTotal)} -> ${mb(outTotal)} MB, ` +
    `estimated VRAM ${mb(vramBefore)} -> ${mb(vramAfter)} MB ` +
    `(RGBA8+mips vs ETC2/ASTC transcode; sky counted without mips both sides)`,
)
