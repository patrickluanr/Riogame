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
// Data files keep stable names across deploys while JS/CSS are hashed, so
// stamp data/material URLs with a build version: a returning visitor can
// never mix new code with cached tiles from a previous deploy (the tile
// layout and clearance.json offsets are coupled). The deploy may set
// VITE_DATA_VERSION (e.g. to the commit); otherwise a constant is used and
// bumped manually when the data format changes. Outside a Vite build
// (Node tests reading public/ from disk) there is no env and no stamp.
const DATA_VERSION = '1'
// asset() runs per tile/texture lookup on streaming paths; memoise the
// pure string resolution (bounded: tile/material paths are a finite set,
// but a caller minting unique paths must not grow this forever).
const assetCache = new Map<string, string>()
export const asset = (path: string) => {
  const hit = assetCache.get(path)
  if (hit !== undefined) return hit
  const out = resolveAsset(path)
  if (assetCache.size >= 1024) assetCache.clear()
  assetCache.set(path, out)
  return out
}
const resolveAsset = (path: string) => {
  const base = import.meta.env?.BASE_URL ?? '/'
  // Idempotent: file() already returns a resolved path and callers pass
  // it back through read()/elevation(), so never prefix twice.
  const resolved =
    base !== '/' && path.startsWith(base)
      ? path
      : base === '/' && path.startsWith('/')
        ? path
        : base + path.replace(/^\//, '')
  const version = import.meta.env ? (import.meta.env.VITE_DATA_VERSION ?? DATA_VERSION) : undefined
  if (
    version &&
    !resolved.includes('?v=') &&
    /(^|\/)(data|materials)\//.test(resolved)
  )
    return resolved + (resolved.includes('?') ? '&v=' : '?v=') + encodeURIComponent(version)
  return resolved
}
export const cellName = (id: number) => (id % 40) + '_' + Math.floor(id / 40)
export const file = (kind: string, id: number, ext = 'bin') =>
  asset('data/' + kind + '/' + cellName(id) + '.' + ext)
// One hung connection must not stall streaming forever, but a slow one
// must not be killed either: headers get 15 s, then the deadline extends
// to 60 s total for the body (largest tiles are a few MB; on slow mobile
// that legitimately exceeds 15 s). Transient failures (network error,
// timeout, 429, 5xx) retry twice with backoff, honouring Retry-After
// (capped). Other 4xx is permanent (missing tile) and returns immediately
// so callers degrade instead of hammering the host. Manual
// AbortController (not AbortSignal.timeout) so the deadline can move
// once headers arrive; finish() clears the timer after the body is read.
const HEADER_TIMEOUT_MS = 15000
const BODY_TIMEOUT_MS = 60000
const RETRY_AFTER_CAP_MS = 15000
function retryAfterMs(res: Response): number {
  const header = res.headers.get('retry-after')
  if (!header) return 0
  const seconds = Number(header)
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now()
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), RETRY_AFTER_CAP_MS) : 0
}
async function fetchRetry(url: string): Promise<{ res: Response; finish: () => void }> {
  let failure: unknown
  let wait = 0
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, wait))
    const controller = new AbortController()
    const started = Date.now()
    let timer = setTimeout(() => controller.abort(), HEADER_TIMEOUT_MS) as unknown as {
      unref?: () => void
    }
    timer.unref?.()
    const finish = () => clearTimeout(timer as unknown as ReturnType<typeof setTimeout>)
    try {
      const res = await fetch(url, { signal: controller.signal })
      if (res.ok || (res.status < 500 && res.status !== 429)) {
        // Headers are in: extend the same signal's deadline to the body
        // budget instead of aborting a progressing download at 15 s.
        finish()
        timer = setTimeout(
          () => controller.abort(),
          Math.max(0, BODY_TIMEOUT_MS - (Date.now() - started)),
        ) as unknown as { unref?: () => void }
        timer.unref?.()
        return { res, finish }
      }
      failure = Error('Cannot load ' + url + ' (' + res.status + ')')
      wait = Math.max(300 * 2 ** attempt, retryAfterMs(res))
      // Release the connection before backing off; an unread 5xx body
      // otherwise holds it until GC.
      await res.body?.cancel().catch(() => {})
      finish()
    } catch (error) {
      failure = error
      wait = 300 * 2 ** attempt
      finish()
    }
  }
  throw failure instanceof Error ? failure : Error('Cannot load ' + url)
}
// In-flight dedupe + bounded LRU for decompressed bodies. Several
// subsystems independently read the same catalogues at startup
// (lojas/espacos: world attractors, streetscape, UI search) and tiles
// are re-read when streaming revisits a cell; without this each caller
// pays a full download (or SW hit) plus gzip decompress. Callers get a
// private copy (slice) because parcel/elevation consumers mutate their
// views in place — sharing the cached buffer would corrupt it. The copy
// is memcpy-cheap next to network+inflate. Failures are never cached:
// the in-flight entry is dropped on settle, so retryable() cooldowns
// and later retries behave exactly as before.
const READ_CACHE_MAX_BYTES = 24 * 1024 * 1024
const READ_CACHE_MAX_ITEM = 4 * 1024 * 1024
const readCache = new Map<string, ArrayBuffer>()
let readCacheBytes = 0
const readInflight = new Map<string, Promise<ArrayBuffer>>()
function cacheRead(url: string, buf: ArrayBuffer) {
  if (buf.byteLength > READ_CACHE_MAX_ITEM) return
  const old = readCache.get(url)
  if (old) readCacheBytes -= old.byteLength
  readCache.delete(url)
  readCache.set(url, buf)
  readCacheBytes += buf.byteLength
  while (readCacheBytes > READ_CACHE_MAX_BYTES) {
    const oldest = readCache.keys().next().value as string
    readCacheBytes -= readCache.get(oldest)!.byteLength
    readCache.delete(oldest)
  }
}
async function fetchBody(url: string, gunzip: boolean): Promise<ArrayBuffer> {
  const { res, finish } = await fetchRetry(url)
  try {
    if (!res.ok) throw Error('Cannot load ' + url)
    if (!res.body) throw Error('Cannot load ' + url + ' (empty body)')
    if (!gunzip) return await res.arrayBuffer()
    const stream = res.body.pipeThrough(new DecompressionStream('gzip'))
    return await new Response(stream).arrayBuffer()
  } finally {
    finish()
  }
}
function sharedBody(url: string, gunzip: boolean): Promise<ArrayBuffer> {
  const key = (gunzip ? 'gz:' : 'raw:') + url
  const cached = readCache.get(key)
  if (cached) {
    // Refresh LRU position.
    readCache.delete(key)
    readCache.set(key, cached)
    return Promise.resolve(cached)
  }
  let pending = readInflight.get(key)
  if (!pending) {
    pending = fetchBody(url, gunzip).then((buf) => {
      cacheRead(key, buf)
      return buf
    })
    readInflight.set(key, pending)
    const drop = () => {
      if (readInflight.get(key) === pending) readInflight.delete(key)
    }
    pending.then(drop, drop)
  }
  return pending
}
export async function fetchJson<T>(path: string): Promise<T> {
  // Cache the raw text bytes; parse per caller so no caller can mutate
  // another's object graph.
  const buf = await sharedBody(asset(path), false)
  return JSON.parse(new TextDecoder().decode(buf)) as T
}
export async function read(path: string) {
  const buf = await sharedBody(asset(path), true)
  return buf.slice(0)
}
// Zero-copy read for consumers that never mutate the bytes (street
// masks): read()'s private slice of a 4 MB mask is a main-thread memcpy
// landing on the same frame as the gunzip completion, exactly when a
// fast drive is already integrating other tiles. The returned buffer
// is the shared cache entry - treat it as immutable.
export async function readView(path: string) {
  return sharedBody(asset(path), true)
}
// Shared singleton-catalogue loader with reset-on-reject AND a negative-
// cache cooldown: after a failure, callers for the next 10 s get the same
// rejection with no network traffic (per-frame refresh loops must not
// turn one 404 into a request storm), then the next caller retries for
// real. Success is cached for the session.
export const RETRY_COOLDOWN_MS = 10000
export function retryable<T>(load: () => Promise<T>, cooldownMs = RETRY_COOLDOWN_MS) {
  let pending: Promise<T> | undefined
  let failedAt = 0
  return (): Promise<T> => {
    if (pending && (!failedAt || Date.now() - failedAt < cooldownMs)) return pending
    failedAt = 0
    pending = load().catch((error) => {
      failedAt = Date.now()
      throw error
    })
    return pending
  }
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
const clearance = retryable(() => fetchJson<Record<number, number[]>>('data/clearance.json'))
export async function parcels(id: number) {
  const [table, buf] = await Promise.all([clearance(), read(file('buildings', id))])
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
  // slice, not subarray: cached tiles must not retain the whole buffer.
  return src.slice(0, dst + src.length - start)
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
  return output.slice(0, dst)
}
export async function urbanParcels(id: number) {
  const [src, buf] = await Promise.all([parcels(id), read(file('context', id))])
  return applyContext(src, new Int16Array(buf))
}

// Pace terrain, street and vegetation work together. Keep the timeout
// fallback for hidden tabs, and release it as soon as the frame arrives.
export const yieldFrame = () =>
  new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame !== 'function') {
      setTimeout(resolve, 0)
      return
    }
    const timer = setTimeout(() => {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
      resolve()
    }, 50)
    const frame = requestAnimationFrame(() => {
      clearTimeout(timer)
      resolve()
    })
  })
