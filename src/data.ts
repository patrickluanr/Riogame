export const cellName = (id: number) => (id % 40) + '_' + Math.floor(id / 40)
export const file = (kind: string, id: number, ext = 'bin') => '/data/' + kind + '/' + cellName(id) + '.' + ext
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
