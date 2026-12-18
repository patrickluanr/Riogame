# Testing and deployment

Verification tiers, browser-test setup, hosting contract and the performance
constants worth knowing before tuning. Commands summary: [AGENTS.md](../AGENTS.md).

## Test inventory

Node suites (`npm test` = `npm run check:docs` + `tsc --noEmit` +
`node --test tests/*.mjs`). The docs check
(`scripts/checkDocs.mjs`, zero dependencies) validates markdown
links/anchors, backticked repo paths, the architecture module table, the
AGENTS.md repo map and
documented npm scripts. The suites import the real `src/` math/worker code
via module hooks and read the packaged `public/data` snapshot — no browser,
no network.

| Suite | Covers |
| --- | --- |
| `tests/utilities.mjs` | Footways, signs, PARE interpolation, wire clearance, stair heights, rail gauges and shared pylons. |
| `tests/districts.js` | **Not** in `npm test` but run in CI and deploy: `node --experimental-transform-types tests/districts.js` streams real districts and checks road samples, geometry and spawns. |
| `tests/hardening.mjs` | Asset-resolver idempotence/data-version wiring, coordinate round-trip + NaN guard, collision edge cases, stubbed-fetch failure paths (404/retry/timeout/corrupt gzip), no-`Math.random`/no-`any` grep invariants. |
| `tests/tiles.mjs` | All published map cells/materials present; building ring lengths, winding, descending height; waterfront roads/fixtures; marina clearances. |
| `tests/paving.mjs` | Crossing planarity/no duplicate overdraw, parallel lanes, grade sharing road↔physics, curve endpoints, junction corners, zebra phantoms, traffic splits/signals, lane lookup = rendered road, instance culling restore, worker packet partitioning. |
| `tests/decks.mjs` | Shared bridge stations, bay profile routing, crossing decks above surface roads, Rio–Niterói joins, storefront categories, viaduct traffic blocking, open space under bridge. |
| `tests/hills.mjs` | Hillside road benching without erasing uphill grade; Túnel Velho floor/liner. |
| `tests/slopes.mjs` | Crossfall limits in three hilly districts. |
| `tests/stream.mjs` | Viaduto Engenheiro Freyssinet deck heights stable across displaced terrain grids. |
| `tests/lod.mjs` | Solar direction/seasons, incremental skyline = full tile, mask worker/fallback parity, clearance filter integrity. |
| `tests/outdoors.mjs` | Maracanã pitch/stadium axes, Ipanema courts/shopfront start, cycle docks/gyms/speed signs, metro entrances/palms. |
| `tests/resolution.mjs` | Adaptive resolution start/scale behaviour, fixed/software modes. |
| `tests/attractors.mjs` | Attractor registry, activity curves, density field. |
| `tests/barks.mjs` | Deterministic bark selection + greet/insult reactions. |
| `tests/settings.mjs` | Settings/save parse, merge, migration, storage failure. |
| `tests/walkGraph.mjs` | Sidewalk graph build, routing, crossing signal/gap logic. |
| `tests/perf.mjs` | `?perf` flag parsing, frame-stat percentiles/hitches, long-task entry-type choice, GPU timer queue cap/disjoint handling. |
| `tests/controls.js` | **Not** in `npm test`: `node --experimental-transform-types tests/controls.js` — vehicle controls, both tree LODs (22 forms), storefront materials. |

Playwright suites (Python; `pip install playwright`; run against preview
server on port 3000; screenshots in `/tmp/rio-check`):

| Suite | Covers |
| --- | --- |
| `tests/game.py` | Driving/walking/collision state in the built app. |
| `tests/mobile_controls.py` | Multi-touch input, fixed timesteps, real WebGL 2 context. |
| `tests/weather.py` | Wet-road/night passes, second neighbourhood. |
| `tests/browser.py` | Entry points, pause menu, business search. |
| `tests/frames.py` | Helper: manual frame stepping so software rendering doesn't queue redraws. |

## Tiered verification recipe

Cheapest first; stop when the change is covered, escalate for rendering,
streaming or input changes:

1. `npm test` — always. Docs check + types + geometry/data invariants.
2. `node --experimental-transform-types tests/controls.js` and
   `node --experimental-transform-types tests/districts.js` — controls,
   vehicle/flight, streaming, tree/storefront changes. CI and the Pages
   deploy both run these simulations plus dist/JS-chunk budget assertions.
3. `npm run build && npm run preview` + Playwright suites — UI, entry
   points, weather/night passes, touch. Needs Chromium (below).
4. Real device (phone GPU) — frame rate, thermals, touch feel, DPR
   behaviour. Automation cannot prove any of these; say so in reports
   instead of extrapolating from SwiftShader timings.

Data regeneration additionally requires the snapshot/count checks to pass
or be deliberately updated (see data-pipeline.md).

## Browser setup and SwiftShader limits

- Chromium executable from `CHROME` env var, default `/usr/bin/chromium`.
- Suites launch with `--no-sandbox --enable-unsafe-swiftshader
  --use-angle=swiftshader`: deterministic software WebGL 2 in headless/CI.
- The app detects SwiftShader/llvmpipe (`WEBGL_debug_renderer_info`) and
  switches to `slow` mode: longer init wait, throttled dynamic updates,
  coarser redraw cadence. Expect different timing, not different geometry.
- SwiftShader validates interaction, state and geometry presence. It does
  **not** validate: GPU frame rate, thermal throttling, MSAA cost,
  texture-memory pressure, or mobile touch latency. Screenshots are
  software-rendered; compare structure, not pixel-perfect shading.

## Deployment checklist

- [ ] `npm ci && npm test && npm run build` clean on Node 24.
- [ ] Serve `dist/` over HTTPS at the base it was built for. Default
      build assumes domain root; subpath hosting (GitHub Pages project
      site) needs a matching base: `npm run build:pages`
      (`--base=/Riogame/`) or `RIO_BASE_PATH=/x/ npm run build`.
      Runtime URLs resolve via `asset()` in `src/data.ts`;
      `tests/basepath.mjs` forbids root-absolute literals.
- [ ] `.bin` payloads served **byte-intact, no `Content-Encoding`**:
      files are already gzip and the app inflates them with
      `DecompressionStream`. A host/CDN adding gzip encoding double-
      compresses and decoding fails. Disable on-the-fly compression for
      `.bin` (and don't transcode `.webp`/`.jpg`).
- [ ] Workers served as JavaScript modules (correct JS MIME type;
      `{type: 'module'}` workers for buildings/terrain/paving).
- [ ] `sw.js` served as JavaScript from the build base (it is copied
      from `public/sw.js` verbatim; registration scope is the base, so
      root and `/Riogame/` builds both work). Production builds only —
      the dev server never registers it. See "Service worker" below.
- [ ] WebGL 2 + hardware acceleration on the client; no server code,
      tokens or remote tiles needed at runtime.
- [ ] Attribution intact: pause-menu footer (OSM/IPP/Copernicus) and
      DATA.md shipped with adaptations (ODbL/CC BY terms).
- [ ] Smoke test: load `/`, `/#walk`, a `?weather=rain&time=…` URL, fast
      travel to a second neighbourhood; confirm streaming swaps and no
      console errors.

Unverified: behaviour behind CDNs that ignore the no-encoding rule, and
non-Chromium module-worker quirks — no evidence in repo tests either way.

## GitHub Pages deployment

`.github/workflows/deploy-pages.yml` publishes
<https://patrickluanr.github.io/Riogame/> on every push to `main`:
`actions/configure-pages` reports the base path (`/Riogame`), the build
runs with `--base=<base_path>/`, and `upload-pages-artifact` +
`deploy-pages` publish `dist/` (~238 MB, under the 1 GB Pages site
limit). One-time setup: repository **Settings → Pages → Build and
deployment → Source: GitHub Actions**. Without that selection the
deploy job fails even though the build succeeds. The workflow file
needs the **workflows** permission to be pushed by an integration;
otherwise commit it manually. Verify after deploy: load the URL, drive,
walk (F), open the pause menu, and confirm no 404s in the network tab —
especially `data/*.bin` (served byte-intact, no `Content-Encoding`)
and the three module workers under `assets/`.

## Service worker (runtime tile cache)

`public/sw.js`, registered fire-and-forget from `src/main.ts` after page
load in production builds only (registration failure never blocks
startup). Runtime caching only — nothing is precached, so first-load
cost is unchanged and storage grows only with places actually visited:

| Path (relative to scope) | Policy |
| --- | --- |
| scope root / `index.html` | Network-first; cached shell is the offline fallback, so deploys land on next load. Other navigations (data file/image opened directly) are not intercepted and cannot poison the shell. |
| `data/`, `materials/` | Cache-first, ~200 MB soft byte cap, oldest entries evicted first. Safe because `asset()` stamps these URLs with `?v=<data version>`, a hash of file names **and contents** — changed data (even same byte length) is a new URL. Redirected or `text/html` 200 responses (SPA fallback, portal) are never cached. |
| `assets/` | Stale-while-revalidate (Vite content-hashes these names), trimmed to 64 entries. |
| everything else | Not intercepted. Non-GET, cross-origin, range, redirected and non-200 responses are never cached. |

Eviction is approximate LRU: entries leave in Cache Storage key order
(insertion order; hits do not promote) and sizes come from
`Content-Length` when the host sends it, so the cap is a soft bound;
entries whose size cannot be measured are never evicted by accounting,
and the account resyncs if the cache is purged externally. On quota
errors the worker sheds to ¾ cap and retries once, then gives up
silently — caching must never break a fetch. Cache names carry a hash
of the scope path (`rio-<scopehash>-…`): Cache Storage is shared per
origin, so a root deploy, `/Riogame/` and a staging path on the same
host never share caches or activation cleanup. Bump `VERSION` in
`public/sw.js` to invalidate this scope's three caches at once.

**Kill switch:** if the worker ever misbehaves in production, deploy
**both** of these in the same release:

1. A no-op `sw.js` at the same URL that unregisters itself and clears
   the `rio-*` caches (snippet below).
2. Removal (or disabling) of the registration in `src/main.ts`.

Step 2 is not optional and must not wait: if the page still registers
`sw.js`, the reloaded page re-registers the kill switch, which
activates, unregisters and — in the naive snippet — navigates clients
again, forever. For the same reason the snippet below does **not**
navigate clients; after unregistration, open pages simply become
uncontrolled on their next navigation.

```js
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith('rio-')) await caches.delete(name)
      await self.registration.unregister()
    })(),
  )
})
```

Browsers fetch `sw.js` for update checks on navigation (bypassing the
old worker), so the no-op replaces it on the next visit. Once it has
propagated, either restore the real worker **and** its registration
together, or leave both out. Do not simply delete `sw.js` from the
deploy — a 404 on the update check leaves the old worker in control
indefinitely.

## Textures (KTX2), FSR upscale, perf params

Static textures (all of `public/materials/` plus `public/data/city.webp`
and `surrounds.webp`) ship KTX2/Basis variants beside the originals,
encoded offline by `node scripts/encodeKtx2.mjs [--force] [name ...]`
(name filters scope a re-encode, e.g. `--force city surrounds`; a full
`--force` run takes ~45 min). ETC1S for albedo/atlases/sky/city/surrounds,
UASTC for normal maps; every `.ktx2` is baked vertically flipped
(compressed textures cannot flipY, while the originals load with
`flipY=true`; the earth shader additionally samples city/surrounds with
`1-uv.y`). Dead sources nothing loads (`foliage`, `opacity`, `grass_n`,
`marble_n`) are skipped by the script.
At runtime the loaders (`src/physical.ts`, `src/city.ts`) try `.ktx2`
first — transcoded to ASTC/ETC2/BC7 per GPU — and fall back to the
original JPG/WebP inside the same slot on any failure (missing file,
transcoder unavailable, or no ASTC/ETC2/BC7 support, where transcoding
would silently produce RGBA32; the city atlas load also times out to
WebP after 8 s so a hung transcoder cannot stall init). Re-run the script
after replacing a source texture; a stale `.ktx2` is a visual bug, a
missing one is only a memory regression.

Presentation: the scene renders into a retained MSAA target at the
dynamic render resolution and is upscaled to the canvas with FSR 1
(EASU+RCAS, `src/fsr.ts`); `?fsr=0` disables the upscale (bilinear blit,
canvas tracks render resolution). The retained target replaces
`preserveDrawingBuffer` for water-only frames.

Perf measurement: `?perf` lazy-loads `src/perf.ts` (frame percentiles/
hitches, long tasks from a single entry type — `long-animation-frame`
preferred over `longtask` so the same jank is not double-counted, no
buffered backfill — 1 Hz session log with tap-to-copy JSON including
world CPU buckets, scene render size and true render ratio, and GPU
timer queries; draw counts in the overlay/export are last-pass
(present) counts, not scene draws). Pass-disable A/B switches for
measuring individual passes on a real device (they ride along with
`?perf`): `?noShadow`, `?noMirror`, `?noWet`, and `?ratio=<0.5–2>`
(or `?ratio=full`) to pin the render-resolution ratio — an alias of
`?resolution=`, which wins if both are present. `?perf=0` disables.

## Performance constants (tune with evidence, not vibes)

| Constant | Value | Where |
| --- | --- | --- |
| Street neighbourhood radius / refresh trigger | 384 m / 68 m move | paving worker / Avenue |
| Building height bands | 0 / 8 / 15 / 32 m thresholds | blocks worker, City goals |
| Concurrent worker requests | buildings 2, terrain 3, street masks 2, paving 1 | City / Avenue |
| Worker tile caches | buildings ~42, terrain 20, paving elevations 16 | workers |
| Shadow map | 2048² (1536² narrow screens), radius 240–6600 m | World |
| Reflection targets | water 768×448→≤900×650; wet ≤640 px wide | World |
| Reflection cadence | water 650 ms coastal / 5.5 s inland; wet ~85 ms moving | World |
| Render resolution | start 1.25× coarse-pointer, floor 0.75×, cap min(device, 2×, ~2.2 Mpx); FSR 1 upscale to presentation (`?fsr=0` off) | resolution controller / `src/fsr.ts` |
| Camera | fov 49 (62 portrait), near 1, far 145000 | World |
| Cut-mask span / size | 798 m / 1024² | streetMask |
| Signal cycle | 36 s, two phases | physical shader + World clock |

Changing any of these affects streaming pop-in, memory or battery; measure
on a real device and note the evidence in the change description.

The controls simulation also exercises Cessna GTA flight: pitch direction on keyboard and stick, throttle/energy, stall and recovery, gentle landing, rollout braking, takeoff, hard-arrival and terrain crashes, ditching, boundary turnback, camera cycling and return to driving. For manual checks open `?start=flight`, push the touch stick forward to climb, land on Avenida Atlântica, and crash into the sea to see the wreck state; real-device touch, audio and GPU behaviour still need a phone check.
