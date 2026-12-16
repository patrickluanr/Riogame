export const cellName = (id: number) => (id % 40) + '_' + Math.floor(id / 40)
export const file = (kind: string, id: number, ext = 'bin') =>
  '/data/' + kind + '/' + cellName(id) + '.' + ext
export async function read(path: string) {
  const res = await fetch(path)
  if (!res.ok) throw Error('Cannot load ' + path)
  const stream = res.body!.pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).arrayBuffer()
}
export async function elevation(path: string, cols: number) {
  const values = new Int16Array(await read(path))
  for (let i = 1; i < values.length; i++) if (i % cols) values[i] += values[i - 1]
  return values
}

// Offsets reference the unmodified survey tile. Both workers consume the same
// filtered records, including all LODs, collision outlines and facade anchors.
let clearance: Promise<Record<number, number[]>> | undefined
export async function parcels(id: number) {
  clearance ??= fetch('/data/clearance.json').then((r) => r.json())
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
