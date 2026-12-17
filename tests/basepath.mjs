import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

// Subpath-hosting invariant (GitHub Pages serves this repo under
// /Riogame/): Vite rewrites index.html/CSS public references with the
// configured base, but JS string literals are not rewritten, and worker
// fetches resolve against the worker script URL. Every runtime asset
// URL must therefore go through asset()/read()/fetchJson() in
// src/data.ts, which prepend import.meta.env.BASE_URL.
test('no root-absolute runtime asset literals in src', () => {
  const offenders = []
  for (const name of readdirSync('src')) {
    if (!name.endsWith('.ts')) continue
    const text = readFileSync('src/' + name, 'utf8')
    for (const [i, line] of text.split('\n').entries()) {
      if (line.trimStart().startsWith('//')) continue
      if (/['"`](\/data\/|\/materials\/)/.test(line)) offenders.push(name + ':' + (i + 1))
    }
  }
  assert.deepEqual(offenders, [])
})
test('asset resolver and Pages build are wired', () => {
  const data = readFileSync('src/data.ts', 'utf8')
  assert.match(data, /import\.meta\.env\?\.BASE_URL/)
  assert.match(data, /path\.startsWith\(base\)/) // idempotent: read(file(...)) must not double-prefix
  const vite = readFileSync('vite.config.js', 'utf8')
  assert.match(vite, /RIO_BASE_PATH/)
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.match(pkg.scripts['build:pages'], /--base=\/Riogame\//)
  const workflow = readFileSync('.github/workflows/deploy-pages.yml', 'utf8')
  assert.match(workflow, /upload-pages-artifact/)
  assert.match(workflow, /deploy-pages/)
  assert.match(workflow, /base_path/)
})
