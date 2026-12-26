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
| `tests/districts.js` | **Not** in `npm test` and **not** in CI/deploy: `node --experimental-transform-types tests/districts.js` streams real districts and checks road samples, geometry, spawns and repeatable parking at Lagoa. Run it manually for streaming/street changes. |
| `tests/hardening.mjs` | Asset-resolver idempotence/data-version wiring, coordinate round-trip + NaN guard, collision edge cases, stubbed-fetch failure paths (404/retry/timeout/corrupt gzip), no-`Math.random`/no-`any` grep invariants. |
| `tests/rendering.mjs` | Tests angular seams, near-field gaps, per-camera clipping, lighting coordinates, probe holes and retained MSAA depth. |
| `tests/landmarks.mjs` | Checks survey substitutions, mesh buffers, cabin motion, six walking starts and promenade clearance on real paving-worker output. |
| `tests/tiles.mjs` | All published map cells/materials present; building ring lengths, winding, descending height; waterfront roads/fixtures; marina clearances. |
| `tests/paving.mjs` | Crossing planarity/no duplicate overdraw, parallel lanes, grade sharing road↔physics, curve endpoints, junction corners, zebra phantoms, traffic splits/signals, lane lookup = rendered road, instance culling restore, worker packet partitioning. |
| `tests/decks.mjs` | Shared bridge stations, bay profile routing, crossing decks above surface roads, Rio–Niterói joins, storefront categories, viaduct traffic blocking, open space under bridge. |
| `tests/hills.mjs` | Hillside road benching without erasing uphill grade; Túnel Velho floor/liner. |
| `tests/slopes.mjs` | Crossfall limits in three hilly districts. |
| `tests/stream.mjs` | Viaduto Engenheiro Freyssinet deck heights stable across displaced terrain grids. |
| `tests/lod.mjs` | Solar direction/seasons, incremental skyline = full tile, mask worker/fallback parity, clearance filter integrity. |
| `tests/captures.mjs` | Capture scheduling, idle cooldowns, weather and target resets, lunar directions and illumination. |
| `tests/pracas.mjs` | OSM point and outline integrity, pool clearances, newsstand orientation, street furniture bounds and slope rejection. |
| `tests/typology.mjs` | Parcel style packing, record offsets and form eligibility by area and height. |
| `tests/outdoors.mjs` | Maracanã pitch/stadium axes, Ipanema courts/shopfront start, cycle docks/gyms/speed signs, metro entrances/palms. |
| `tests/resolution.mjs` | Fixed-1× policy: default render/output = 1 across DPR/touch/size/cadence; explicit override sets both equally; invalid overrides fall back to 1. |
| `tests/attractors.mjs` | Attractor registry, activity curves, density field. |
| `tests/barks.mjs` | Deterministic bark selection + greet/insult reactions, plus pure audio-parameter mappings (ambient levels, footsteps, horn, voice-cap planning). |
| `tests/settings.mjs` | Settings/save parse, merge, migration, storage failure. |
| `tests/walkGraph.mjs` | Sidewalk graph build, routing, crossing signal/gap logic. |
| `tests/pedestrians.mjs` | Live pedestrian crossing recovery, overlap separation, step height, adult-only spawning and seeded wardrobe/LOD regressions. |
| `tests/perf.mjs` | `?perf` flag parsing, frame-stat percentiles/hitches, long-task entry-type choice, GPU timer queue cap/disjoint handling, fixed-1× resolution defaults/override. |
| `tests/basepath.mjs` | Subpath-hosting invariant: no root-absolute `/data/` or `/materials/` literals in `src/`; asset resolver + Pages build wiring. |
| `tests/breakables.mjs` | Pure breakable-prop math (`src/breakableMath.ts`): specs, scrape/bend/break thresholds, graze immunity, prior-damage weakening, fall curve, spark/debris parameters. |
| `tests/urban.mjs` | Contextual building tiles decode in height order (winding/holes/material IDs), parcel replacements, rotated-body collision, bridge profile breaks, sidewalk/control records, PARE traffic, instance-culling upload stability, pitched roofs. |
| `tests/controls.js` | **Not** in `npm test` but run in CI: `node --experimental-transform-types tests/controls.js` — vehicle/flight controls, both tree LODs (18 original forms; 22 style ids sampled), storefront materials. |

Playwright suites (Python; `pip install playwright`; run against preview
server on port 3000; screenshots in `/tmp/rio-check`):

| Suite | Covers |
| --- | --- |
| `tests/game.py` | Driving/walking/collision state in the built app. |
| `tests/mobile_controls.py` | Multi-touch input, portrait walking joystick centring/drag/release/rotation, fixed timesteps, real WebGL 2 context. |
| `tests/weather.py` | Wet-road/night passes, second neighbourhood. |
| `tests/graphics_ui.py` | Portrait/short-landscape graphics controls, migration of old preferences, exact scene-buffer presentation, and return to walking. |
| `tests/browser.py` | Entry points, pause menu, business search. |
| `tests/frames.py` | Helper: manual frame stepping so software rendering doesn't queue redraws. |

## Tiered verification recipe

Cheapest first; stop when the change is covered, escalate for rendering,
streaming or input changes:

1. `npm test` — always. Docs check + types + geometry/data invariants.
2. `node --experimental-transform-types tests/controls.js` — controls,
   vehicle/flight, tree/storefront changes. CI runs this; the Pages
   deploy workflow does **not** (it runs `check:docs`, `npm test`, the
   Pages-base build and output sanity checks only — no controls, no
   districts, no size budgets). Add
   `node --experimental-transform-types tests/districts.js` manually for
   streaming/street-geometry changes; nothing automated runs it.
3. `npm run build && npm run preview` + Playwright suites — UI, entry
   points, weather/night passes, touch. Needs Chromium (below).
4. Real device (phone GPU) — frame rate, thermals, touch feel, DPR
   behaviour. Automation cannot prove any of these; say so in reports
   instead of extrapolating from SwiftShader timings.

Data regeneration additionally requires the snapshot/count checks to pass
or be deliberately updated (see data-pipeline.md).

## Commands: expected output and duration

Order-of-magnitude on a desktop/CI-class machine; throttled CPUs multiply
these. Treat a silent hang far beyond the range as a bug, not a wait
(except cold-cache `npm ci` and SwiftShader first-frame streaming).

| Command | Success looks like | Typical duration |
| --- | --- | --- |
| `npm run check:docs` | `check:docs OK (8 docs, N links, N backticked paths, N npm mentions)`; failures are `file:line: message`, exit 1 | <1 s |
| `npm test` | check:docs OK, silent `tsc`, node:test summary with `fail 0` (126 tests at last count) | ~30 s–2 min |
| `node --experimental-transform-types tests/controls.js` | Pass output, no assertion traces | ~1 min |
| `node --experimental-transform-types tests/districts.js` | Pass output per district | ~2–3 min |
| `npm run build` / `npm run build:pages` | `✓ built in …`, `dist/` ~251 MB | seconds–1 min (type-check dominates) |
| Playwright suite (`python tests/game.py` etc.) | Assertions pass, screenshots in `/tmp/rio-check` | minutes under SwiftShader; first frame alone can take tens of seconds |

CI (`.github/workflows/ci.yml`, PRs + pushes to `main`): `npm ci`,
`check:docs`, `npm test`, controls, root build + sanity checks, Pages
build + base-path grep. Deploy (`.github/workflows/deploy-pages.yml`,
pushes to `main`): `npm ci`, `check:docs`, `npm test`, Pages-base build,
artifact upload, deploy. Neither runs districts or the Playwright suites;
browser CI is deliberately not a job yet (see the comment block in
`ci.yml` for what enabling it requires).

## Browser probe recipes (agents: copy these patterns)

Serve the production build the way it will be hosted, then probe state —
not pixels — first. Screenshots are for structure; telemetry is truth.

```sh
npm run build:pages
# Serve dist UNDER the /Riogame/ subpath (vite preview serves at root,
# so it 404s the Pages-base assets — do not use it for build:pages):
mkdir -p /tmp/rio-serve && ln -sfn "$PWD/dist" /tmp/rio-serve/Riogame
python3 -m http.server 3000 --directory /tmp/rio-serve
# then open http://127.0.0.1:3000/Riogame/
# (root hosting instead: npm run build && npm run preview)
python -m pip install playwright   # once; set CHROME if Chromium is not /usr/bin/chromium
python tests/game.py         # or mobile_controls.py / weather.py / browser.py
```

Manual-frame pattern (the one that works under SwiftShader): import
`manual_frames` from `tests/frames.py` **before** `page.goto`. It stops
the animation loop after the first complete frame and exposes
`window.renderRio()` to draw exactly one more frame on demand. Without
it, software rendering queues redraws and probes/screenshots time out or
read stale state. Then, in page context:

```js
// Wait for streaming before asserting anything:
await page.wait_for_function("window.rio && window.rio.player.loaded")
// Teleport / change mode (latitude first), then re-wait for loaded:
await page.evaluate("window.rio.enter('walk', -22.9068, -43.1729)")
// Read telemetry instead of guessing from screenshots:
await page.evaluate("({peds: window.rio.pedestrians, props: window.rio.breakables, player: window.rio.player})")
// Draw one frame after a state change, then screenshot:
await page.evaluate("window.renderRio()")
```

Probe rules learned the hard way:

- Pedestrian/breakable telemetry reads zero until the dynamic tick runs;
  step simulation/frames before concluding a system is broken. Density
  settings persist in localStorage — a previous probe's density 0 will
  greet the next one.
- Stimuli (horn/crash/near-miss) expire after ~1.5 s of wall-clock time;
  a manual-frame probe that renders with a future timestamp can silently
  drop them. Keep probe clocks consistent.
- `window.rio.surface/blocked` return null outside ~230 m of the loaded
  street centre: null means data unavailable, not "nothing there".
- Collect console/page errors explicitly and report the count; one
  shader-compile error can blank a whole prop class while the game
  otherwise "works".
- SwiftShader timings, frame rates and screenshot shading are **not**
  performance or visual-quality evidence. Say so; real-device checks
  remain a human/phone step.

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `check:docs` exit 1 | Broken link/anchor, nonexistent backticked path, module missing from architecture table/AGENTS repo map, unknown `npm run …` name | Follow the `file:line:` diagnostic literally; add new modules to both lists in the same change |
| Node test cannot resolve `./data` from a `.ts` import | Extensionless imports need the resolve hook | Import `tests/bootstrap.mjs` before dynamically importing `src/` modules |
| Playwright probe hangs on goto/screenshot | SwiftShader redraw queue; first-frame streaming | `manual_frames(page)` before goto; wait for `rio.player.loaded`; one `renderRio()` per screenshot |
| Telemetry zero / crowd missing in probe | Dynamic tick not stepped, or persisted density 0 | Step frames; clear/reset settings in pause or localStorage |
| All street props vanish after first damage | Shader compile error in the prop-discard material (check console) | Fix the GLSL; telemetry `hideOriginals`/`materialFailed` should report it honestly |
| 404s under `/Riogame/` but fine at root | Wrong build base | `npm run build:pages`; runtime URLs only via `asset()` in `src/data.ts` |
| `.bin` decode failures in production only | Host added `Content-Encoding: gzip` (double-gzip) | Serve `.bin` byte-intact; disable compression for them |
| Stale shell/data after deploy | Service-worker cache or bypassed version stamp | Hard-reload; check for hard-coded asset literals; kill switch below if wedged |
| Deploy job fails, build succeeds | Pages source not set to GitHub Actions | Settings → Pages → Build and deployment → Source: GitHub Actions (one-time) |
| Workflow file push rejected (403) | Integration lacks the workflows permission | Commit `.github/workflows/*` manually via the web UI or grant the permission |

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

## Textures (KTX2), fixed-1× presentation, perf params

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

Presentation: the scene renders into a retained MSAA target at fixed
1× — one render and canvas pixel per CSS pixel, regardless of DPR,
touch, window size or frame cadence; no dynamic scaling, no megapixel
cap — and is presented with a 1:1 blit. The FSR 1 EASU+RCAS code
(`src/fsr.ts`) remains, but render/output ratios are always equal under
this policy, so no upscale/sharpening runs and the EASU target is not
retained; `?fsr=0` is accepted and takes the same blit path. The
retained target replaces `preserveDrawingBuffer` for water-only frames.
A/B override: `?resolution=<0.5–2>` pins render and canvas to that
ratio (`?ratio=` alias; `?resolution=` wins if both are present;
`full` = 2×, not device DPR; invalid/out-of-range → 1×).

Data/boot performance: `src/data.ts` de-duplicates in-flight
`read()`/`fetchJson()` bodies and keeps a 24 MiB in-memory LRU
(4 MiB/item; private copies out of `read()`, per-caller JSON parsing,
failures uncached) in front of the service-worker cache above, and
memoises `asset()` resolution (cleared at 1,024 entries). Boot lazy
chunks: `src/ui.ts` and `src/game.ts` load in parallel with world
construction/init and attach when ready (`window.rio` arrives with its
chunk), `src/perf.ts` only under `?perf`; build target ES2022, no
modulepreload polyfill. The wider perf pass is output-preserving work
removal (pooling, spatial indexes, partial uploads, cached static
queries, sliced disposal, bounded colour-tile load concurrency,
parallel worker cell fetches, gated/multiplication shader terms,
suppressed no-op writes) — see architecture.md. No measured
frame-rate claim is made here; verify on a real device with `?perf`.

Perf measurement: `?perf` lazy-loads `src/perf.ts` (frame percentiles/
hitches, long tasks from a single entry type — `long-animation-frame`
preferred over `longtask` so the same jank is not double-counted, no
buffered backfill — 1 Hz session log with tap-to-copy JSON including
world CPU buckets, scene render size and true render ratio, device/
connection details, a first-vs-last-minute p95 thermal trend, and GPU
timer queries; draw counts in the overlay/export are last-pass
(present) counts, not scene draws). Pass-disable A/B switches for
measuring individual passes on a real device (they ride along with
`?perf`): `?noShadow`, `?noMirror`, `?noWet`. Resolution A/B is the
`?resolution=` override above (`?ratio=` alias). `?perf=0` disables.

## Graphics verification

In Pause → Graphics, Quality preserves the pre-effects 4× MSAA and
capture sizes (subject to GPU support); Balanced uses 2× MSAA and
smaller, less frequent capture passes. Performance disables MSAA and
skips sun-shadow, planar ocean and wet-road captures. It does not change
world data, weather shading, the fallback sky in water, or 1× CSS
resolution. If captures are re-enabled, cold passes regenerate before
their textures can be sampled.

At fixed 1×, the scene target is presented directly. Old effects
preferences don't affect the image; saved anti-aliasing, shadows and
reflections still migrate. The `?perf=1` export includes actual capture
sizes and scene-target MSAA. Use a hardware phone before making
frame-rate claims; software Chromium verifies functionality only.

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
| Render resolution | fixed 1× render + canvas per CSS pixel; override `?resolution=<0.5–2>`/`full`=2 (invalid → 1), render = output, 1:1 blit | `src/resolution.ts` / `src/fsr.ts` |
| In-memory data cache | 24 MiB LRU, 4 MiB/item, in-flight de-duplication; `asset()` memo cleared at 1,024 entries | `src/data.ts` |
| Colour-tile loads | max 2 concurrent (staggers texture uploads); GPU disposal drained in ~2 ms slices | `src/city.ts` |
| Camera | fov 49 (62 portrait), near 1, far 145000 | World |
| Cut-mask span / size | 798 m / 1024² | streetMask |
| Signal cycle | 36 s, two phases | physical shader + World clock |

Changing any of these affects streaming pop-in, memory or battery; measure
on a real device and note the evidence in the change description.

The controls simulation also exercises Cessna GTA flight: pitch direction on keyboard and stick, throttle/energy, stall and recovery, gentle landing, rollout braking, takeoff, hard-arrival and terrain crashes, ditching, boundary turnback, camera cycling and return to driving. For manual checks open `?start=flight`, push the touch stick forward to climb, land on Avenida Atlântica, and crash into the sea to see the wreck state; real-device touch, audio and GPU behaviour still need a phone check.

## Building submission benchmark

Run `node scripts/renderBudget.mjs` from the repository root. Both sides
use current worker geometry. The default isolates index range clipping.
To also compare the angular visibility algorithm, supply an absolute path to
a previous revision of `src/visibility.ts` as the first argument. The module
must export the same Visibility API. Only load trusted local code.

This uses 8 bearings per location, a 56° vertical field of view, a 16:9
viewport and an eye 1.75 m above local grade. It loads the full height range
of the same nearby survey cells on both sides. Live LOD residency varies.
The four totals are building triangles before and after, then building draws
before and after. Worker bake timings are isolated CPU samples. To measure
playable frame rate and streaming hitches use the real-device procedure above.
The graphics telemetry also reports `trimmedBuildingTriangles` (range clipping
alone) and `distantBuildingPackets` for the most recent full main view.
