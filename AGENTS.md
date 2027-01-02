# AGENTS.md — Riogame

Guidance for AI agents and new contributors. User-facing behaviour, controls,
the public `window.rio` API and data provenance already live in
[README.md](README.md) and [DATA.md](DATA.md) — link to them, do not duplicate
them here. Deeper references: [docs/agent-playbook.md](docs/agent-playbook.md)
(task recipes), [docs/architecture.md](docs/architecture.md),
[docs/shaders.md](docs/shaders.md), [docs/data-pipeline.md](docs/data-pipeline.md),
[docs/testing-deployment.md](docs/testing-deployment.md).

## Start here (agent task routing)

Read this file, then only the rows you need. Do not re-derive architecture
from scratch; the pitfalls section below lists traps that already bit us.

| If the task is about… | Edit first | Also check | Verify with |
| --- | --- | --- | --- |
| Pedestrian behaviour/crossings/groups | `src/pedestrians.ts` | `src/walkGraph.ts` (signal/gap helpers), `src/attractors.ts`, `src/barks.ts`, `src/world.ts` wiring | `npm test`, browser probe |
| Traffic yielding/queues/signals | `src/traffic.ts` | `src/ground.ts` stimuli, `src/pedestrians.ts` obstacles | `npm test`, controls |
| Breakable poles/props, hitboxes | `src/breakables.ts`, `src/breakableMath.ts` | `src/furniture.ts`, `src/utilities.ts`, `src/streetscape.ts`, `src/avenue.ts` collision (`fixed`/`bodies`) | `npm test` (breakables suite), browser drive-into-prop |
| Settings/save/pause UI | `src/settings.ts`, `src/ui.ts` | `src/world.ts` consumers, `src/audio.ts` mute | `npm test` (settings suite), browser pause probe |
| Audio/barks/horn | `src/audio.ts`, `src/barks.ts` | `src/flight.ts` (shared singleton), `src/ground.ts` horn | `npm test` (barks suite) |
| Flight model/crash/landing | `src/flight.ts` | `src/ground.ts`, `src/audio.ts`, controls flight suite | controls |
| Driving/walking/camera | `src/ground.ts`, `src/navigation.ts` | `src/collision.ts`, `src/vehicle.ts` | controls |
| Streets/sidewalks/props geometry | `src/streetscape.ts`, `src/paving.ts`, `src/furniture.ts` | `src/surface.ts`, `src/roads.ts`, paving worker | `npm test`, districts, browser |
| Buildings/terrain streaming | `src/city.ts`, workers | `src/data.ts`, docs/data-pipeline.md | `npm test`, districts |
| Shading/sky/water/grade/post-FX | `src/shaders.ts`, `src/physical.ts`, `src/fsr.ts`, `src/world.ts` passes | docs/shaders.md uniform registry; colour-pipeline rules below | browser A/B screenshots, `?perf` |
| Performance/frame cost | `src/perf.ts`, `src/world.ts`, `src/resolution.ts`, `src/fsr.ts` | Fixed 1× + quality tiers (below); `?perf` overlay; SwiftShader is never perf evidence | build sizes, real device |
| Missing/faulty map data, procedural fill | `scripts/`, `src/typology.ts`, `src/pracas.ts`, street-layer modules | Data policy (below); docs/data-pipeline.md; DATA.md provenance | districts, browser screenshots of the filled area |
| Deployment/base path/cache | `src/data.ts`, `src/main.ts` | docs/testing-deployment.md | `npm run build:pages`, basepath suite |
| Public API | `src/game.ts` | README API section | `npm test`, browser console |

## What this is

A browser driving/walking sandbox of geographically registered Rio de Janeiro:
Three.js + WebGL 2, strict TypeScript, Vite, no backend and no remote tile
service. Terrain, ~2.28M surveyed building roof polygons, streets, names,
materials and fonts are bundled under `public/` (~251 MB) and streamed by tile.
Custom `ShaderMaterial`s everywhere; almost no stock Three.js materials.
The world is **procedural on top of real geography**: surveyed/mapped data
anchors it, and where that data is missing, faulty or too coarse the game
repairs, extrapolates or invents plausible Rio detail (see Data policy).
Empty, broken or obviously fake beats nothing only when invention would be
worse — which is rare; a believable street beats a hole in the map.

## Commands (Node 24, npm; run from repo root)

| Command | Purpose |
| --- | --- |
| `npm ci` | Install exact deps from `package-lock.json` |
| `npm test` | `npm run check:docs` + `tsc --noEmit` + `node --test tests/*.mjs` |
| `npm run check:docs` | Docs links/paths/module-table consistency (`scripts/checkDocs.mjs`) |
| `npm run dev` | Vite dev server, `0.0.0.0:3000` |
| `npm run build` | `tsc --noEmit` + `vite build` → `dist/` (base `/`) |
| `npm run build:pages` | Same, with base `/Riogame/` for GitHub Pages |
| `npm run preview` | Serve `dist/` on `0.0.0.0:3000` |
| `node --experimental-transform-types tests/controls.js` | Vehicle/flight-control / LOD / storefront simulation (not in `npm test`; run in CI, **not** in the Pages deploy workflow) |
| `python tests/game.py` etc. | Playwright browser suites against preview on port 3000; set `CHROME` if Chromium is not `/usr/bin/chromium` |

Browser suites: `tests/game.py`, `tests/mobile_controls.py`, `tests/weather.py`,
`tests/browser.py` (helper `tests/frames.py`); screenshots to `/tmp/rio-check`.
They use SwiftShader — interaction/geometry only, never perf evidence.
Full inventory and tiered recipe: docs/testing-deployment.md.

## Repo map

- Entry/UI/API: `src/main.ts` boot (lazy-loads UI/API chunks in parallel
  with world construction), `src/ui.ts` HUD/menus, `src/game.ts`
  public `window.rio` API, `src/style.css`, `index.html`.
- City map and routing use `src/cityMap.ts`, `src/gps.ts` and `src/gps.worker.ts`.
- Orchestration: `src/world.ts` renderer/frame loop/passes/shared uniforms,
  `src/city.ts` tile streaming, `src/navigation.ts` camera/pilot,
  `src/ground.ts` player walk/drive state.
- MetrôRio uses `src/metro.ts`, `src/metroNetwork.ts`, `src/metroHUD.ts`,
  `src/metroPlan.ts`, `src/metroSurvey.ts`, `src/metroCuts.ts`,
  `src/metroView.ts`, `src/metroArt.ts`, `src/metroStation.ts` and `src/metroTrain.ts`.
- Street layer: `src/avenue.ts` (local street scene), `src/streetscape.ts`,
  `src/fuelRoofs.ts`, `src/fuelSurvey.ts`,
  `src/servicos.ts`, `src/pracas.ts`, `src/groundcover.ts`, `src/litter.ts`, `src/typology.ts`,
  `src/paving.ts`, `src/surface.ts`, `src/roads.ts`, `src/roadbed.ts`,
  `src/junctions.ts`, `src/decks.ts`, `src/tunnels.ts`, `src/streetMap.ts`,
  `src/streetMask.ts`, `src/espacos.ts`, `src/furniture.ts`, `src/lojas.ts`,
  `src/frontages.ts`, `src/rail.ts`, `src/utilities.ts`, `src/transmission.ts`, `src/regulation.ts`,
  `src/aerials.ts`, `src/showroom.ts`, `src/maracana.ts`, `src/marina.ts`, `src/details.ts`.
- Agents/props: `src/vehicle.ts`, `src/fleet.ts`, `src/fleetMeshes.ts`, `src/traffic.ts`, `src/pedestrians.ts`,
  `src/districtLife.ts` (mapped sites), `src/rioForms.ts`, `src/casario.ts`, `src/orla.ts`, `src/mata.ts` (local detail models),
  `src/trees.ts`, `src/canopy.ts`, `src/foliage.ts`, `src/grass.ts`, `src/environment.ts`, `src/streetLight.ts` (worker lighting and roof field), `src/solar.ts`,
  `src/collision.ts` (rotated-box bodies), `src/plates.ts` (sign symbols),
  `src/attractors.ts` (pedestrian density field; live use is a density
  scalar at the player, scenario agents are not site-placed yet),
  `src/barks.ts` (PT-BR/EN barks), `src/settings.ts` (settings/save spine;
  language drives barks, reduced-motion/camera-shake drive flight shake,
  traffic-density slider in pause),
  `src/walkGraph.ts` (sidewalk graph; only its signal/gap
  helpers are live, A* routing is not wired into agents yet),
  `src/breakables.ts` (breakable street props: poles/posts/hydrants/
  benches/bins/bollards/shelters/planters/mailboxes/bike racks/gym bars/
  phone booths/kiosks knocked over by impacts, sparks, repair respawn;
  cone/fence/newspaper-box kinds exist in math but have no placed data),
  `src/breakableMath.ts` (pure impact thresholds, topple curve, spark/
  debris parameters), `src/roof.ts` (hip-roof decisions).
- Water: `src/speedboat.ts` (hull, cameras, foam and spray),
  `src/hydrodynamics.ts` (motion and coastal collision),
  `src/swell.ts` (wave coefficients and displaced sea grid).
- Flight: `src/flight.ts` (Cessna 172, helicopter dynamics, landing/crash states, cameras), `src/helicopter.ts` (helicopter mesh),
  `src/audio.ts` (synthesized shared audio: flight + ambient/footsteps/horns/barks, no assets).
- Rendering core: `src/shaders.ts` (atmosphere/sky/earth/facade/ocean GLSL),
  `src/physical.ts` (street/props material + material textures),
  `src/mesh.ts` (Batch builder), `src/packets.ts` (spatial draw ranges),
  `src/captures.ts`, `src/instances.ts`, `src/visibility.ts`, `src/resolution.ts` (fixed 1×
  policy, explicit override only), `src/relief.ts`,
  `src/fsr.ts` (retained MSAA scene target + present; 1:1 blit at the
  current equal render/output ratios),
  `src/perf.ts` (`?perf` instrumentation, lazy-loaded).
- City landmarks: `src/landmarkSites.ts` owns metric frames, access and
  collision, `src/waterfront.ts` and `src/civic.ts` build the meshes, `src/landmarkRenderer.ts`
  binds geometry and animates the wheel. See `tests/landmarks.mjs`.
- Workers (module workers, geometry off main thread): `src/blocks.worker.ts`
  buildings, `src/relief.worker.ts` terrain, `src/paving.worker.ts` streets,
  `src/waterfront.worker.ts` one-time landmark assembly.
- Data access: `src/data.ts` (gzip fetch/decode, tile paths, clearance
  filter, bounded in-memory body LRU + in-flight de-duplication).
- Types: `src/delatin.d.ts` (declarations for the untyped delatin package).
- `scripts/` Python offline data pipeline (+ `.mjs` helpers); `public/data/`,
  `public/materials/` generated assets; `tests/` Node + Playwright suites.

Every module, one line each: docs/architecture.md.

## Coordinates cheat-sheet

- CRS SIRGAS 2000 / UTM 23S (EPSG:31983), units metres.
- World `X = easting − 660000`, `Z = 7464000 − northing` (so +Z is south),
  `Y` = elevation. Yaw in radians, clockwise from north
  (`dx = sin(yaw)`, `dz = −cos(yaw)`). Speed signed m/s.
- Geographic API is latitude-first; conversions in `src/game.ts` (proj4).
- Tiles: 2 km squares, 40 columns, NW world corner `X −40000, Z −24000`;
  column `i`, row `j` → id `40j + i`, file `i_j.bin`
  (`src/data.ts: cellName/file`, `src/roads.ts: zone`).
- Central grid 80×48 km; coarser 176×144 km context terrain beyond it.

## Never hand-edit

- `public/data/**` and `public/materials/**` — generated by `scripts/`
  (see docs/data-pipeline.md); regenerate instead. `dist/` — build output.
- Building geometry is scaled ×0.1 at draw time (decimetre records); do not
  "fix" coordinates in the data to metres.

## Data policy: real first, then extrapolate, then invent — never leave holes

This project must stay procedural and geographically honest, but real data
is incomplete: OSM coverage is uneven, surveyed footprints age, interiors,
alleys, stairs, informal housing, shopfronts, vegetation and street
furniture are patchy or absent. **Missing/faulty data is not a reason to
ship emptiness, floating geometry, dead streets or missing neighbourhoods.**
Fill the gap at the highest tier available:

1. **Real, accurate data wins.** Surveyed footprints, mapped roads/names,
   measured terrain, documented landmarks. Never override, move or
   "improve" good data with invention; if sources conflict, prefer the
   more recent/surveyed one and note the conflict.
2. **Repair and extrapolate.** Fix faulty records (broken rings, wrong
   heights, disconnected ways) and infer missing values from neighbours,
   the same street/block, building typology, land use, terrain, district
   statistics and known Rio patterns — e.g. heights from adjacent
   footprints, sidewalk/furniture from street class, vegetation from
   slope/land cover, shop kinds from the surrounding mix.
3. **Curated procedural invention.** When no extrapolation is available,
   make it up — deliberately, in the best curated way possible: seeded,
   typology-driven generation that looks like what Rio would actually
   have there. Favelas are the canonical case: alleys (becos), stairways,
   stacked self-built housing, water tanks, wiring and small commerce are
   hard to map and largely absent from source data, so inventing them
   procedurally is expected and correct, not a fallback to apologise for.
   Same for interiors behind glass, courtyards, beach furniture, market
   stalls, church/school yards and other unmapped everyday detail.

Rules for tiers 2–3, all mandatory:

- **Deterministic:** seeded `rng`/hash only (see Determinism invariant);
  the same tile rebuilds identically on every device and visit.
- **Labelled provenance:** code, generator comments and docs/DATA.md must
  say what is surveyed, repaired, extrapolated or invented, and from what
  evidence/typology. Invented data is never presented — in UI, docs or
  commit messages — as surveyed or real. New generators document their
  inputs, parameters and failure modes in docs/data-pipeline.md.
- **Plausible, then pretty:** validate against reality — heights, widths,
  densities, materials and mixes must sit inside ranges observed in
  comparable real Rio districts (use `references/` photos and mapped
  neighbours as the check). No generic-city filler, no imported
  first-world suburbia, no impossible slopes/structures.
- **Respectful, not stereotyped:** favelas and poorer districts are
  ordinary neighbourhoods with ordinary life — homes, commerce, churches,
  football, people going about their day. Never encode crime, danger,
  decay-as-spectacle or poverty porn; never map skin tone, clothing
  quality, body type or behaviour to district/income. Invention quality
  (geometry, materials, care) is the same in Alemão as in Leblon.
- **Gameplay-safe:** invented geometry gets collision, walkability and
  streaming behaviour like real geometry; invented routes must connect
  (or visibly dead-end), never strand agents or block real roads.
- **Replaceable:** structure generators so better real data can supersede
  invention later without code surgery — invention fills gaps, it does
  not entrench itself against future surveys.

## Invariants (breaking these breaks the game silently)

- **Determinism of content, not of load:** no `Math.random` for world
  content (currently zero uses in `src/`). Use seeded `rng(seed)` in
  `src/roads.ts` (Park–Miller) or integer hash styles, so streamed
  rebuilds — including extrapolated/invented detail — are identical.
  How much of that content a device simulates/renders at once (agent
  counts, shadow size, reflection cadence) is a quality-tier decision
  and may adapt to the device; *what exists* may not.
- **Strict TS, no `any`:** `tsconfig.json` is `strict`; keep `tsc --noEmit`
  clean and do not introduce `any` casts.
- **Colour pipeline — post-FX is allowed, double-grading is not.** Current
  implementation (not an invariant): palette authored display-referred,
  single tone grade `grade()` inside `aerial()` in `src/shaders.ts`,
  scene rendered into a retained MSAA target (`src/fsr.ts`) and presented
  with a 1:1 blit at fixed 1×. Evolving this is welcome: `EffectComposer`,
  HDR render targets, ACES/filmic tone mapping, sRGB output, bloom, SSAO,
  depth of field, vignette/grain and similar post-FX may be added when
  they make Rio look more like Rio. Rules for any such change:
  (a) exactly one tone grade in the chain — if a composer/ACES stage
  grades, `grade()` in `aerial()` must be removed, bypassed or reduced to
  the atmospheric blend only; never grade twice;
  (b) know which space each stage works in (linear HDR vs display) and
  convert once, explicitly — raw `ShaderMaterial`s ignore renderer tone
  mapping/colour space, so every custom shader's output space must be
  stated in docs/shaders.md;
  (c) reflections/mirror/wet/shadow auxiliary passes must not be graded
  as if they were the final image (grade once, at present);
  (d) perf budget stated up front and measured with `?perf` on a real
  device — post passes are fragment cost at fixed 1×, and lower quality
  tiers may reduce/disable them (see Performance notes);
  (e) A/B screenshots (same camera/time/weather, before/after, day +
  night + rain) in the PR/report; a post chain that only looks good at
  noon is not done;
  (f) graceful fallback: if the chain fails (context loss, unsupported
  float targets), fall back to the direct present path, never a black
  screen.
  The default framebuffer keeps `antialias: false` and
  `preserveDrawingBuffer: false` (`src/world.ts`) — the retained target's
  colour+depth is what water-only frames redraw over. Do not re-enable
  preserve/MSAA on the canvas; MSAA belongs on the scene target and is a
  quality-tier knob there.
- **Fixed 1× resolution:** render and canvas are one pixel per CSS pixel
  by default, regardless of DPR, touch, window size or frame cadence. No
  dynamic scaling, no megapixel cap, no DPR-triggered reallocations.
  `?resolution=<0.5–2>` (alias `?ratio=`; `?resolution=` wins) is an
  explicit A/B override that sets render and output to the same ratio,
  `full` means 2×, and invalid/out-of-range values fall back to 1×.
  Because ratios are always equal, FSR EASU+RCAS never upscales in the
  current policy; do not reintroduce cadence/DPR scaling as a perf fix.
- **One shared uniforms object:** `World.uniforms` (`src/world.ts`) is spread
  into every material; entries are shared `{value}` objects, so mutate
  `.value`, never replace an entry after materials exist. Per-material extras
  (e.g. terrain `corner`) are added on top of the spread.
- **Integer node joins:** road connectivity joins only on `nodeKey(x, z)`
  (decimetre-rounded integer key, `src/roads.ts`). A geometric crossing
  without a shared OSM node must never join carriageways (bridge over road).
- **Building records:** per tile, sorted by decreasing surveyed height;
  outer rings counterclockwise in X/Z. Workers rely on the sort for
  height-band LOD early-exit (`src/blocks.worker.ts`); tests validate
  winding/order. Layout: docs/data-pipeline.md.
- **Same profile everywhere:** bridge/tunnel/road heights come from one
  fitted profile shared by physics, AI, local pavement and distant geometry;
  do not fork a second height source.
- **Swap atomically:** the current street neighbourhood stays live until the
  replacement geometry + collision data are ready (`src/avenue.ts`).

## Common pitfalls (each of these already caused a real bug)

- **Shared uniforms:** replacing a `{value}` entry instead of mutating
  `.value` silently disconnects every material that spread the object.
  Why it exists: one World-owned object drives sky, water, facades, street
  and effects in lockstep (time, weather, fog) with zero per-frame wiring.
- **Decimetre records:** building/roof data is integer decimetres, scaled
  ×0.1 only at draw. "Fixing" data or a consumer to metres makes buildings
  10× too big or invisible. Same family: `nodeKey` is decimetre-rounded.
- **Station units:** road stations exist in strip-local and path-global
  forms (`station + hit.offset - s.offset` vs `offset + local`).
  `Strip.crossings` are strip-local; walker stations are path-global.
  Comparing them directly made most mapped crossings never trigger, and
  clamping out-of-range neighbouring-strip crossings creates phantom
  crossings — drop out-of-range entries, never clamp. Convert explicitly
  at the boundary and name variables `localStation`/`globalStation`.
  Preferred long-term fix: branded types (`type LocalStation = number &
  { readonly __station: 'local' }`, likewise `GlobalStation`) so mixing
  them is a compile error, not a naming convention — adopt incrementally
  in new/touched code rather than a flag-day rewrite.
- **Signal phase:** pedestrians cross a road during that road's vehicle
  red. Use `pedSignal`/`gapAcceptable` from `src/walkGraph.ts`; do not
  reimplement phase math (the first live version was inverted).
- **Tile/neighbourhood swap:** street geometry, collision (`fixed`
  circles, `bodies`), props and registries are rebuilt on swap. Anything
  keyed by object identity dies at swap; key persistent state by
  kind + decimetre position and re-apply after swap. The old
  neighbourhood stays live until the replacement is ready. The street
  worker records each supported prop's triangle and hitbox ranges.
  A damaged prop keeps its original geometry as it moves. Degenerate
  the original triangles and move standing hitboxes out of reach when
  it breaks. Restore them on repair and reapply damage at tile swaps.
- **Determinism vs wall clock:** world *content* (what spawns where, with
  what identity) must be seeded/slice-count based so rebuilds match.
  Load *pacing* (how much integration/upload work lands per frame, how
  many agents a weak device simulates) may use wall-clock budgets and
  quality tiers — a slow phone admitting fewer pedestrians is correct
  behaviour, a slow phone inventing different streets is not. Stimulus
  timestamps are session timing, not world content — keep that boundary.
- **Settings single source of truth:** mute/volumes/language live in the
  settings store; the M key routes through it. A second toggle path
  desyncs checkbox, engine and persistence.
- **Audio singleton:** flight and ground share one `sharedAudio` engine.
  Constructing a second `FlightAudio` double-toggles mute and splits buses.
- **Approval batching (shipping):** finish and verify everything locally
  first, state the expected approval count up front, then GitHub writes
  back-to-back: branch (1) + **one snapshot push** of all changed text
  files via `/opt/hatch/bin/github push-files` with a NUL-delimited
  `--paths-file` manifest outside the source dir (1; up to 2,000 files /
  16 MiB UTF-8) + PR (1) + merge (1, only on explicit user approval —
  implementation approval is not merge approval). Never assemble local
  file contents into JSON `push_files` batches and never per-file
  commits; both caused approval fatigue and are superseded. Binaries
  (JPG/KTX2) cannot ride the snapshot: one GitHub web upload per
  destination folder on the working branch, verify branch/folder before
  committing, compare names/sizes after. Verify the pushed branch is
  byte-identical to local (`git diff HEAD origin/<branch>` empty) before
  opening the PR. The GitHub App cannot write workflow files; disclose
  that instead of promising CI changes (Dependabot workflow PRs are the
  sanctioned route around it).

## Working in a swarm (multi-agent changes)

- One owner per file per wave; disjoint slices only. Shared files
  (`src/world.ts`, `src/ui.ts`, docs) get a single integrator after the
  slices land, not concurrent editors.
- Pure modules first (math/parsers with Node tests), wiring second,
  adversarial re-analysis third, fix wave fourth. The re-analysis wave
  is not optional on large changes: it caught the crossing-unit,
  signal-inversion, yield-corridor and shader-uniform bugs.
- Every slice reports: files touched, API added, verification run,
  unverified remainder. "Tests pass" without naming the suite is not a
  report. Browser claims need screenshots/telemetry, not vibes.
- Do not push, open PRs or merge from a slice; the coordinator owns
  outward steps and the approval batching above.

## Deployment contract

- Serve `dist/` over HTTPS at the base it was built for: domain root by
  default, or a subpath (GitHub Pages project site `/Riogame/`) when
  built with that base (`npm run build:pages`, or `RIO_BASE_PATH=/x/`).
  Runtime asset URLs must go through `asset()`/`read()`/`fetchJson()` in
  `src/data.ts` (prepends `import.meta.env.BASE_URL`); never hard-code
  `/data/...` or `/materials/...` literals — `tests/basepath.mjs`
  enforces this. Vite rewrites index.html/CSS references itself.
- `.bin` files are gzip payloads the app inflates itself via
  `DecompressionStream` (`src/data.ts: read`). The host must **not** add
  `Content-Encoding: gzip` (or otherwise transcode) — double-gzip breaks
  decoding. Serve bytes intact.
- Workers must be served as JavaScript modules (`{type: 'module'}`).
- Data/material URLs carry a build version stamp (`?v=…`, from
  `VITE_DATA_VERSION` or the constant in `src/data.ts`): data files keep
  stable names across deploys while JS/CSS are hashed, and the tile
  layout and clearance offsets are coupled, so a returning visitor must
  never mix new code with cached tiles from a previous deploy. The
  stamp is added by `asset()` — another reason runtime URLs go through
  it, never hard-coded literals.
- Production builds register a runtime-caching service worker
  (`public/sw.js`, registered in `src/main.ts` after load, scope = build
  base) so revisited tiles load from disk; it must be served from the
  same base path as the app, and registration failure must never block
  startup. Policy/kill switch: docs/testing-deployment.md.
- Static textures ship as KTX2/Basis (`.ktx2` beside the originals in
  `public/materials/` + `public/data/city.ktx2`/`surrounds.ktx2`, encoded by
  `node scripts/encodeKtx2.mjs [--force] [name ...]`); loaders try KTX2
  first and fall back to the original JPG/WebP on any failure, so a
  missing/stale `.ktx2` degrades, never breaks; GPUs without
  ASTC/ETC2/BC7 also get the originals (RGBA32 transcode would be worse).
  ALL `.ktx2` files are encoded vertically flipped — compressed textures
  cannot flipY, while the originals load with `flipY=true`, so an
  unflipped encode renders mirrored in V (sky/atlases visibly wrong);
  city/surrounds additionally feed a shader sampling `1-uv.y`. The script
  handles the flip, do not "fix" it. Re-run the script after replacing a
  source texture.
- WebGL 2 + hardware acceleration required; no server-side code, tokens or
  remote tiles at runtime. Checklist: docs/testing-deployment.md.

## Performance notes (authored top tier, adaptive load)

- The authored look is the top quality tier and must not be degraded to
  make weak devices fast. Below it, **explicit quality tiers are allowed
  and encouraged**: shadow-map size/cadence, MSAA samples on the scene
  target, mirror/wet reflection cadence and resolution, post-FX
  presence/resolution, pedestrian/traffic density and tick rates, LOD
  distances, texture mip floors. Tier selection may probe the device
  (GPU, cores, memory, measured frame times) and adapt at runtime with
  hysteresis; it must be inspectable (`?perf` shows the tier) and
  overridable (`?quality=` or settings) for A/B. Fixed 1× resolution
  stays fixed across tiers — tiers change work per pixel and agent load,
  not sampling density.
- Within a tier, prefer removing redundant work before cutting features:
  allocation pooling,
  spatial indexes over quadratic scans, partial buffer uploads, cached
  static queries/gradients/geometries, sliced disposal, bounded upload
  concurrency, parallel fetches, gated shader terms, suppressed no-op
  audio/DOM/resize writes. No frame-rate claim without a real-device
  `?perf` log; SwiftShader timings are not evidence.
- `src/data.ts` caches decompressed/raw bodies in memory: in-flight
  de-duplication plus a 24 MiB LRU (4 MiB per item), private `read()`
  copies, per-caller JSON parsing, failures never cached. `asset()`
  resolution is memoised (cleared at 1,024 entries). This sits in front
  of the service-worker cache, not instead of it.
- Lazy chunks: `src/main.ts` starts `src/ui.ts` and `src/game.ts`
  dynamic imports in parallel with world construction/init and attaches
  them when ready (`window.world` is exposed immediately; `window.rio`
  lands with its chunk). `src/perf.ts` loads only for `?perf`. Build
  target is ES2022 with no modulepreload polyfill (`vite.config.js`).

## Verification recipe (tiered; cheapest first)

1. `npm run check:docs` — after any docs/module change (seconds).
2. `npm test` — docs check + types + Node suites (geometry, tiles, rings,
   pedestrians-adjacent pure modules, breakables, settings, barks…).
   Note: live wiring (world/ui/pedestrian behaviour) has no Node coverage;
   green `npm test` does not prove behaviour. Closing that gap is valued
   work: extract pure decision logic from `world.ts`/`ui.ts` into tested
   modules, add telemetry assertions to browser probes, and treat every
   escaped regression as a missing test to add, not just a bug to fix.
3. `node --experimental-transform-types tests/controls.js` — controls/LOD/
   flight. Add `tests/districts.js` for streaming/street changes.
4. `npm run build:pages`, serve `dist/` under `/Riogame/`, then Playwright
   with manual-frame stepping (`tests/frames.py` pattern): step
   `update(1/30)` deterministically instead of waiting on SwiftShader
   wall-clock; assert telemetry (`window.rio.pedestrians`,
   `window.rio.breakables`, `window.rio.settings`) and zero console
   errors; screenshot the actual subject, not just the HUD.
5. Real device for GPU perf/thermals/touch/audio — automation cannot
   prove these; say so in the report instead of implying coverage.

## Docs maintenance

When you change a module's role, a uniform, a record layout, a command or a
deployment requirement, update the matching doc in the same change:
architecture (module table should list every `src/*.ts` exactly once;
  `check:docs` enforces presence/no-stale via a Set, so duplicates are
  a review catch, not a checker failure),
shaders (uniform registry/attributes), data-pipeline (layouts/rebuild order),
testing-deployment (suites/checklist), and this file for invariants/commands.
Mark anything you could not verify as unverified instead of guessing.
