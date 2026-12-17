// Shared data loading for the main thread and workers. Tile ids are
// row * 40 + col over 2 km cells; file names are col_row (cellName).
// Runtime asset paths go through asset() so the same build works at a
// domain root (base '/') and under a subpath such as GitHub Pages'
// project site (base '/Riogame/'). Vite rewrites index.html/CSS public
// references with the configured base, but it does not rewrite string
// literals in JS, and worker fetches resolve against the worker script
// URL — hence this single resolver. Never hard-code '/data/...' or
// '/materials/...' literals outside this module.
// Every .bin read through read() is a gzip body decompressed in-page: the
// host must serve it as-is, since a Content-Encoding: gzip header makes
// the browser decompress first and DecompressionStream then fails.
export const asset = (path: string) => {
  const base = import.meta.env?.BASE_URL ?? '/'
  // Idempotent: file() already returns a resolved path and callers pass
  // it back through read()/elevation(), so never prefix twice.
  return base !== '/' && path.startsWith(base) ? path : base + path.replace(/^\//, '')
}
export const cellName = (id: number) => (id % 40) + '_' + Math.floor(id / 40)
export const file = (kind: string, id: number, ext = 'bin') =>
  asset('data/' + kind + '/' + cellName(id) + '.' + ext)
export async function fetchJson<T>(path: string): Promise<T> {
  const res = await fetch(asset(path))
  if (!res.ok) throw Error('Cannot load ' + asset(path))
  return res.json() as Promise<T>
}
export async function read(path: string) {
  const res = await fetch(asset(path))
  if (!res.ok) throw Error('Cannot load ' + asset(path))
  const stream = res.body!.pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).arrayBuffer()
}
// Int16 heights are delta-coded along each row; cols is the row length.
export async function elevation(path: string, cols: number) {
  const values = new Int16Array(await read(path))
  for (let i = 1; i < values.length; i++) if (i % cols) values[i] += values[i - 1]
  return values
}

// Offsets reference the unmodified survey tile. Both workers consume the same
// filtered records, including all LODs, collision outlines and facade anchors.
// Regenerating building tiles without regenerating clearance.json shifts
// every offset and silently removes the wrong parcels.
let clearance: Promise<Record<number, number[]>> | undefined
export async function parcels(id: number) {
  clearance ??= fetchJson<Record<number, number[]>>('data/clearance.json')
  const [table, buf] = await Promise.all([clearance, read(file('buildings', id))])
  const src = new Int16Array(buf),
    excluded = table[id]
  if (!excluded) return src
  let start = 0,
    dst = 0
  for (const i of excluded) {
    src.copyWithin(dst, start, i)
    dst += i - start
    start = i + 4
    for (let k = 0; k < src[i]; k++) start += 1 + 2 * src[start]
  }
  src.copyWithin(dst, start)
  return src.subarray(0, dst + src.length - start)
}

// One signed word per surveyed roof. A negative profile signals a replacement
// (zero or more complete records). Never merge buildings of different heights.
export function applyContext(src: Int16Array, context: Int16Array) {
  const output = new Int16Array(src.length + context.length)
  let dst = 0,
    at = 0,
    j = 0
  while (at < src.length) {
    const start = at
    at += 4
    for (let k = 0; k < src[start]; k++) at += 1 + 2 * src[at]
    const marker = context[j++]
    if (marker === undefined || at > src.length) throw Error('Parcel metadata mismatch')
    if (marker >= 0) {
      for (let p = start; p < at; p++) output[dst++] = src[p]
      output[dst - (at - start) + 3] += 4 * marker
    } else {
      const length = context[j++],
        stop = j + length
      if (length < 0 || stop > context.length) throw Error('Invalid parcel substitution')
      while (j < stop) {
        const head = j
        j += 4
        for (let k = 0; k < context[head]; k++) j += 1 + 2 * context[j]
        if (!(j <= stop)) throw Error('Truncated parcel substitution')
        const first = dst
        for (let p = head; p < j; p++) output[dst++] = context[p]
        output[first + 3] += 4 * (-marker - 1)
      }
    }
  }
  if (j !== context.length) throw Error('Extra parcel metadata')
  return output.subarray(0, dst)
}
export async function urbanParcels(id: number) {
  const [src, buf] = await Promise.all([parcels(id), read(file('context', id))])
  return applyContext(src, new Int16Array(buf))
}
