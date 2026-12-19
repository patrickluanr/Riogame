import { defineConfig } from 'vite'
import { createHash } from 'node:crypto'
import { closeSync, openSync, readSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const allowedHosts = ['.preview.chatgpt.site']
if (process.env.RIO_PREVIEW_HOST) allowedHosts.push(process.env.RIO_PREVIEW_HOST)

// Normalize the deployment base to leading+trailing slash form. asset() in
// src/data.ts concatenates base + path, so '/Riogame' (no trailing slash)
// would silently produce '/Riogamedata/...' URLs and a black loading
// screen instead of a build error.
const normalizeBase = (base) => {
  const raw = String(base ?? '/')
  // Relative ('./', '../') and absolute-URL bases (CDN deploys,
  // protocol-relative '//host/path') are legitimate Vite bases; pass
  // them through untouched instead of mangling them into '/./' or
  // '/https://…/'.
  if (raw.startsWith('.') || raw.startsWith('//') || /^[a-z][a-z0-9+.-]*:\/\//i.test(raw))
    return raw
  const trimmed = raw.replace(/^\/+|\/+$/g, '')
  return trimmed ? `/${trimmed}/` : '/'
}

// Data version stamp: hash of every public/data + public/materials file
// name and CONTENTS (~4k files, ~240 MB streamed through the hash at
// config load). Contents, not sizes: a regenerated tile or catalogue
// with identical byte length must still change the stamp, because the
// service worker serves stamped URLs cache-first indefinitely. Data
// files have stable URLs and GitHub Pages serves short cache lifetimes,
// so without a stamp a returning visitor can pair new JS with stale
// tiles (formats are coupled, e.g. clearance.json offsets vs building
// tiles). src/data.ts appends ?v=<stamp> to data/materials URLs.
const root = path.dirname(fileURLToPath(import.meta.url))
const dataVersion = (() => {
  const hash = createHash('sha256')
  for (const dir of ['public/data', 'public/materials']) {
    const abs = path.join(root, dir)
    let entries
    try {
      entries = readdirSync(abs, { recursive: true })
    } catch {
      continue
    }
    const buffer = Buffer.alloc(1024 * 1024)
    for (const entry of entries.map(String).sort()) {
      const file = path.join(abs, entry)
      try {
        if (!statSync(file).isFile()) continue
        hash.update(`${dir}/${entry}\n`)
        const fd = openSync(file, 'r')
        try {
          let read
          while ((read = readSync(fd, buffer, 0, buffer.length, null)) > 0)
            hash.update(buffer.subarray(0, read))
        } finally {
          closeSync(fd)
        }
      } catch {
        // A file deleted/broken-symlinked mid-scan must not fail the
        // whole build at config load; hash its name as a marker so the
        // stamp still changes when it reappears.
        hash.update(`${dir}/${entry}:unreadable\n`)
      }
    }
  }
  return hash.digest('hex').slice(0, 12)
})()

export default defineConfig({
  // Deployment base path. Default '/' serves at a domain root; GitHub
  // Pages project sites live under '/<repo>/' (here '/Riogame/'), so the
  // deploy workflow builds with that base. Runtime asset URLs resolve
  // through asset() in src/data.ts using import.meta.env.BASE_URL;
  // Vite itself rewrites index.html and CSS public-asset references.
  base: normalizeBase(process.env.RIO_BASE_PATH),
  define: {
    'import.meta.env.VITE_DATA_VERSION': JSON.stringify(dataVersion),
  },
  server: { allowedHosts },
  preview: { allowedHosts },
  build: {
    // Evergreen target (Chrome/Safari 15.4+ class, which WebGL2 +
    // DecompressionStream already require): fewer syntax transforms to
    // ship and parse on the A54. No visual/behaviour change.
    target: 'es2022',
    // Native modulepreload is universal in that class; the polyfill
    // only adds bytes to the entry chunk.
    modulePreload: { polyfill: false },
    reportCompressedSize: false,
    // CI's subpath sanity build only greps dist/index.html; copying the
    // ~240 MB public/ corpus a second time per PR is wasted runner time.
    // RIO_COPY_PUBLIC=0 skips the copy for that check only — never use it
    // for a deployable build.
    copyPublicDir: process.env.RIO_COPY_PUBLIC !== '0',
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }] } },
    },
    chunkSizeWarningLimit: 850,
  },
})
