// Runtime-caching service worker (copied verbatim to dist/sw.js; registered
// from src/main.ts in production builds only, scope = the build base, so the
// same file works at a domain root and under /Riogame/).
//
// Why: the map corpus under data/ + materials/ is ~240 MB of stable-named
// files streamed by tile. Without a service worker a returning visitor
// re-downloads every tile they revisit; with one, tiles already seen load
// from disk. This is runtime caching only — nothing is precached, so first
// load cost is unchanged and storage grows only with places actually visited.
//
// Policy by path (relative to the registration scope):
//   scope root / index.html  network-first, cached copy is offline fallback
//                            only, so a deploy is picked up on next load.
//                            Other navigations (a data file or image opened
//                            directly) are not intercepted, so they can
//                            never poison the offline shell.
//   data/, materials/        cache-first. Safe because src/data.ts stamps
//                            these URLs with ?v=<build data version>; a
//                            data change is a new URL, never a stale hit.
//                            Byte-capped (below), oldest entries evicted.
//   assets/                  stale-while-revalidate. Vite content-hashes
//                            these names, so a cached copy is never wrong
//                            for its URL; revalidation is belt-and-braces.
//   everything else          not intercepted (opening.jpg, fonts, … pass
//                            through to the network / HTTP cache).
// Non-GET, cross-origin, range, redirected and non-200 responses are
// never cached; data/materials responses served as text/html (SPA
// fallback or login page with a 200) are never cached either.
//
// Eviction is approximate LRU: entries evict in Cache Storage key order
// (insertion order; hits do not promote), and sizes come from the
// Content-Length header when present (the stored body is measured only
// when the host sends no length; entries whose size cannot be measured
// are never evicted by accounting). The cap is therefore a soft bound,
// not an exact byte account. Bump VERSION to invalidate every cache at
// once. Cache names carry a hash of the scope path: Cache Storage is
// shared per origin, so a root deploy, /Riogame/ and a staging path on
// the same host must not share caches, accounting or activation
// cleanup. Activate deletes only this scope's older caches.
const VERSION = 'v1'
const scopePath = new URL(self.registration.scope).pathname
let scopeHash = 5381
for (let i = 0; i < scopePath.length; i++)
  scopeHash = ((scopeHash * 33) ^ scopePath.charCodeAt(i)) >>> 0
const PREFIX = 'rio-' + scopeHash.toString(36) + '-'
const DATA_CACHE = PREFIX + 'data-' + VERSION
const ASSET_CACHE = PREFIX + 'assets-' + VERSION
const SHELL_CACHE = PREFIX + 'shell-' + VERSION
const CURRENT = [DATA_CACHE, ASSET_CACHE, SHELL_CACHE]
const DATA_CAP = 200 * 1024 * 1024 // ~200 MB of visited tiles/materials
const ASSET_MAX_ENTRIES = 64 // hashed names; old deploys age out

self.addEventListener('install', () => {
  // Safe to activate immediately: navigation is network-first and every
  // cache-first URL is version-stamped or content-hashed, so a new worker
  // can never pair new code with stale data.
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith(PREFIX) && !CURRENT.includes(name)) await caches.delete(name)
      await self.clients.claim()
    })(),
  )
})

// --- data-cache size bookkeeping -------------------------------------------
// Sizes/total are rebuilt lazily from the cache after a worker restart
// (workers are killed and revived routinely; module state is not durable).
// All mutations run through one promise chain so parallel tile fetches
// cannot race the accounting or the eviction pass.
let sizes = null // Map<url, bytes> once rebuilt; unknown sizes separate
let unknown = new Set() // urls whose size could not be measured
let total = 0
let chain = Promise.resolve()
const unstoreable = new Set() // put() keeps failing (e.g. Vary: *); stop retrying
const enqueue = (job) => {
  chain = chain.then(job, job)
  return chain
}

// Bytes, or null when unmeasurable. Callers must not treat null as 0:
// subtracting 0 for a deleted entry (or adding 0 for a stored one)
// corrupts the account and can mass-evict.
async function responseSize(res) {
  const length = Number(res.headers.get('content-length'))
  if (Number.isFinite(length) && length > 0) return length
  try {
    return (await res.clone().blob()).size
  } catch {
    return null
  }
}

// Build the account locally and publish it only when complete, so a
// concurrent store never sees a half-rebuilt map.
async function rebuildSizes(cache) {
  const nextSizes = new Map()
  const nextUnknown = new Set()
  let nextTotal = 0
  for (const request of await cache.keys()) {
    const res = await cache.match(request)
    if (!res) continue
    const size = await responseSize(res)
    if (size === null) nextUnknown.add(request.url)
    else {
      nextSizes.set(request.url, size)
      nextTotal += size
    }
  }
  sizes = nextSizes
  unknown = nextUnknown
  total = nextTotal
}

// Resync if the cache changed under us (external purge, another worker
// version during an update): any key-set mismatch rebuilds the account
// instead of trusting stale totals.
async function syncSizes(cache) {
  if (!sizes) return rebuildSizes(cache)
  const keys = await cache.keys()
  if (keys.length !== sizes.size + unknown.size) return rebuildSizes(cache)
  for (const request of keys)
    if (!sizes.has(request.url) && !unknown.has(request.url)) return rebuildSizes(cache)
}

// Evict oldest (key order) until under cap; never evict `keepUrl`, the
// entry just stored, and never evict unknown-size entries — deleting
// one cannot be accounted, so it would not move total toward the cap.
async function evict(cache, cap, keepUrl) {
  if (total <= cap) return
  for (const request of await cache.keys()) {
    if (total <= cap) break
    if (request.url === keepUrl || unknown.has(request.url)) continue
    const size = sizes.get(request.url)
    if (size === undefined) continue
    if (await cache.delete(request)) {
      total -= size
      sizes.delete(request.url)
    }
  }
}

function storeData(request, response) {
  if (unstoreable.has(request.url)) return Promise.resolve()
  return enqueue(async () => {
    const cache = await caches.open(DATA_CACHE)
    await syncSizes(cache)
    const size = await responseSize(response)
    // Keep a second copy for the quota retry: a rejected put may already
    // have consumed the first body, and clone() after that throws.
    const retry = response.clone()
    try {
      await cache.put(request, response)
    } catch {
      // Quota pressure (device storage full / browser cap below ours):
      // shed to three-quarters of the cap and retry once. Caching is an
      // optimisation — failure must never break the fetch that fed it.
      await evict(cache, (DATA_CAP * 3) / 4, request.url)
      try {
        await cache.put(request, retry)
      } catch {
        // Still failing after shedding (Vary: *, opaque variant, …):
        // remember for this worker's lifetime instead of shedding the
        // cache on every fetch of this tile.
        unstoreable.add(request.url)
        return
      }
    }
    if (size === null) {
      total -= sizes.get(request.url) ?? 0
      sizes.delete(request.url)
      unknown.add(request.url)
    } else {
      total += size - (sizes.get(request.url) ?? 0)
      sizes.set(request.url, size)
      unknown.delete(request.url)
    }
    await evict(cache, DATA_CAP, request.url)
  }).catch(() => {})
}

async function trimEntries(cacheName, max) {
  const cache = await caches.open(cacheName)
  const keys = await cache.keys()
  for (const request of keys.slice(0, Math.max(0, keys.length - max)))
    await cache.delete(request)
}

// Redirected responses are never cached: a redirect to a login/portal
// page must not be stored under the tile or shell URL it replaced.
const cacheable = (res) =>
  res && res.ok && res.status === 200 && res.type === 'basic' && !res.redirected
// A 200 text/html body for a data/materials URL is an SPA fallback or
// captive-portal page, not a tile; caching it cache-first would serve
// it forever under that stamp.
const cacheableData = (res) =>
  cacheable(res) && !(res.headers.get('content-type') ?? '').includes('text/html')

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || request.headers.has('range')) return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  const scope = new URL(self.registration.scope)
  if (!url.pathname.startsWith(scope.pathname)) return
  const rel = url.pathname.slice(scope.pathname.length)
  if (rel === 'sw.js') return

  // Scope root / index.html only: network-first so deploys land
  // immediately; the cached shell (keyed without query string, so
  // ?start=flight etc. all share it) is only the offline fallback.
  // Any other navigation (data file, image opened directly) passes
  // through untouched and can never overwrite the shell.
  if (rel === '' || rel === 'index.html') {
    const shellKey = new URL('index.html', scope).href
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(request)
          if (cacheable(res)) {
            const copy = res.clone()
            event.waitUntil(
              caches
                .open(SHELL_CACHE)
                .then((cache) => cache.put(shellKey, copy))
                .catch(() => {}),
            )
          }
          return res
        } catch (err) {
          const cached = await caches.match(shellKey, { cacheName: SHELL_CACHE })
          if (cached) return cached
          throw err
        }
      })(),
    )
    return
  }

  // Map data/materials: cache-first under the byte cap. The ?v= stamp is
  // part of the URL, hence part of the cache key.
  if (rel.startsWith('data/') || rel.startsWith('materials/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(DATA_CACHE)
        const hit = await cache.match(request, { ignoreVary: true })
        if (hit) return hit
        const res = await fetch(request)
        if (cacheableData(res)) event.waitUntil(storeData(request, res.clone()))
        return res
      })(),
    )
    return
  }

  // Hashed JS/CSS/workers: stale-while-revalidate.
  if (rel.startsWith('assets/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(ASSET_CACHE)
        const hit = await cache.match(request, { ignoreVary: true })
        const network = fetch(request)
          .then(async (res) => {
            if (cacheable(res)) {
              await cache.put(request, res.clone()).catch(() => {})
              await trimEntries(ASSET_CACHE, ASSET_MAX_ENTRIES).catch(() => {})
            }
            return res
          })
          .catch(() => null)
        if (hit) {
          event.waitUntil(network)
          return hit
        }
        const res = await network
        if (res) return res
        throw new Error('Cannot load ' + url.pathname)
      })(),
    )
  }
})
