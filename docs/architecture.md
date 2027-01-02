# Architecture

How Riogame is put together. Start with [AGENTS.md](../AGENTS.md) for commands, [agent-playbook.md](agent-playbook.md) for task recipes,
and invariants; user/API docs are in [README.md](../README.md), data provenance
in [DATA.md](../DATA.md), GLSL in [shaders.md](shaders.md), offline generation
in [data-pipeline.md](data-pipeline.md), tests/hosting in
[testing-deployment.md](testing-deployment.md).

## How to use this document (agents)

- Task routing ("where do I edit for X") lives in AGENTS.md § Start here;
  step-by-step recipes live in [agent-playbook.md](agent-playbook.md).
- This file answers "how does it fit together": dependency direction,
  frame loop, streaming, and the wiring of the agent-facing subsystems
  below. The module table is the complete inventory — every `src/*.ts`
  exactly once by convention; `npm run check:docs` enforces that every
  module is named and none are stale (Set-based, so a duplicate row
  passes the checker — keep exactly-once by review). When you add a module,
  add its row here and its name to the AGENTS.md repo map in the same
  change, or the checker fails.
- Pitfalls that look like architecture (station units, tile swap,
  shared uniforms, decimetre records) are catalogued in AGENTS.md
  § Common pitfalls with the bug each one caused. Read that before
  touching crossings, collision, props or materials.

## Agent-facing subsystems (pedestrians, breakables, settings)

- **Pedestrians:** `src/pedestrians.ts` owns simulation + instanced
  rendering; `src/world.ts` feeds it context each dynamic tick (hour,
  rain, weekend, density, player state, horn/crash/near-miss stimuli)
  and publishes its obstacle list to `src/traffic.ts` for yielding.
  Crossing decisions use `pedSignal`/`gapAcceptable` from
  `src/walkGraph.ts` (the graph/A* itself is built and tested but not
  yet driving agents — do not claim routing exists). Density comes from
  settings × an `src/attractors.ts` scalar sampled at the player;
  scenario states are proportion-assigned at spawn, not site-placed.
  Barks (`src/barks.ts`) are targeted at the nearest pedestrian from
  `src/world.ts`; language comes from settings (PT-BR default).
- **Breakables:** the street worker records the geometry and collision ranges
  for each supported prop. `src/breakables.ts` moves the exact mesh, removes
  its standing hitboxes on a break and adds a collider once the wreck settles.
  Damage is keyed by kind and decimetre position and reapplied at tile swaps.
  Thresholds and fall curves are in `src/breakableMath.ts`.
- **Settings/save:** `src/settings.ts` is the single source of truth
  (versioned envelope, injectable storage); `src/ui.ts` renders the
  pause controls, `src/world.ts` applies consumers, the M key routes
  through the store. Newer-version stored data is never overwritten.
  `window.rio.settings` returns a frozen copy.

## Dependency flow

```
index.html ──► main ──► World ──┬─► City ──────► blocks worker (buildings)
                                │        ├─────► relief worker (terrain)
                                │        └─────► earth/facade materials
                                ├─► Pilot ─► Ground ─► Avenue ─► paving worker
                                │                          (streets, facades,
                                │                           props, collision)
                                ├─► Forest / Pedestrians / StreetLight / rain
                                ├─► Breakables (registry from Avenue
                                │    collision; exact mesh extraction)
                                ├─► Settings store ─► density/volumes/mute/
                                │    language/reduced-motion consumers
                                └─► shared uniforms ─► every ShaderMaterial
ui ──► World/Pilot/Ground          game (window.rio) ──► World
pedestrians ──► obstacles ──► traffic (yield)   ground ──► stimuli ──► world
walkGraph/attractors/barks/breakableMath/settings: pure, Node-tested
data (gzip fetch) ◄── workers + City + Roads + Streetscape + UI
roads/surface/junctions/decks/roadbed: pure geometry, shared by main thread,
paving worker and Node tests (no DOM/Three.js dependency in the math core)
```

Key direction rules:

- The road/surface math core is environment-agnostic so the paving worker and
  Node tests import the same code the game runs. Keep DOM/Three.js out of it.
- Workers return transferable typed arrays; the main thread only wraps them
  in `BufferGeometry`/meshes. Geometry construction does not happen on the
  main thread for streamed content.
- One shared uniforms object flows from World into City, Avenue, forest,
  pedestrians and effects; see shaders.md for the registry and the
  mutate-`.value`-only rule.
- The public API wraps World; nothing internal depends on the API layer.

## Loading, retry and caching

All runtime fetches go through `src/data.ts`: `asset()` resolves paths
against the build base and stamps data/material URLs with a build
version (`?v=…`), because data files keep stable names across deploys
while JS/CSS are hashed and the tile layout is coupled to
`clearance.json` offsets. Each fetch carries a timeout and transient
failures (network error, timeout, 5xx) retry twice with backoff; 4xx
returns immediately so a missing tile degrades instead of hammering the
host. Cached catalogue promises reset on reject, so one transient
failure does not disable a subsystem for the session — the next caller
retries. In front of the network/service worker, `read()` (gzip bodies)
and `fetchJson()` (raw text bodies) share in-flight de-duplication and a
bounded in-memory LRU (24 MiB total, 4 MiB per item; raw and gzipped
forms keyed separately). `read()` returns a private copy because
consumers mutate their views in place; JSON is parsed per caller so no
caller can mutate another's object graph; failures are never cached.
`asset()` string resolution is likewise memoised, cleared at 1,024
entries so minted paths cannot grow it without bound. Production builds also register a runtime-caching service
worker (`public/sw.js`, from `src/main.ts` after load, scope = build
base) so revisited tiles load from disk; registration is fire-and-forget
and never blocks startup. Cache policy and the kill switch live in
[testing-deployment.md](testing-deployment.md).

## Module table

Every TypeScript module under `src/`, exactly once (checker enforces
presence/no-stale, not duplicate-freedom — see above).

| Module | Role |
| --- | --- |
| `aerials.ts` | Builds roof-mounted dishes, TV antennas and flag meshes. |
| `attractors.ts` | Pure pedestrian attractor registry + activity/density field from shops/facilities/courts/controls; live use is one density scalar sampled at the player scaling pedestrian spawn density — scenario agents are not yet placed at attractor sites. |
| `audio.ts` | Synthesized shared audio: flight engine/wind/stall plus ambient bed, footsteps, player horn, traffic pass-bys, bark mumbles; no audio assets. |
| `avenue.ts` | Local street scene owner: paving-worker client, atomic neighbourhood swap, traffic/trees/parking roots, street visibility. |
| `barks.ts` | Deterministic PT-BR/EN pedestrian bark pools + greet/insult reactions (language from settings). |
| `landmarkSites.ts` | Shared projected coordinates, named walks, pier surfaces and fixtures, and survey replacement signatures. |
| `landmarkRenderer.ts` | Receives landmark buffers, groups distant and nearby details and updates the instanced wheel cabins. |
| `civic.ts` | Builds the seven historic and modern civic exteriors in Centro and Catete. |
| `waterfront.ts` | Builds the museum, pier, MAR, Visconde de Mauá monument, A Noite, cathedral and observation wheel. Decodes the seven Blender exteriors from the [landmark pack](data-pipeline.md#blender-exteriors). |
| `waterfront.worker.ts` | Transfers the assembled static and animated landmark buffers to World once at startup. |
| `blocks.worker.ts` | Building worker: decodes survey records, earcut-triangulates rings into height-band chunks with bounds. |
| `breakableMath.ts` | Pure breakable-prop math: per-kind specs, scrape/bend/break impact thresholds with prior-damage weakening, fall direction/duration/state curve, seeded spark/debris parameters. |
| `breakables.ts` | Uses the original street prop geometry for falling and bent objects, with sparks, debris, wreck colliders and timed repairs. |
| `city.ts` | Tile streaming manager: cells, terrain/building/street-mask residency, LOD goals, hysteresis eviction, earth/facade materials. |
| `collision.ts` | Rotated-box vehicle bodies (metres, vehicle-local axes) and overlap/touch tests for car collision. |
| `data.ts` | Tile path helpers (memoised `asset()` base resolution + data-version stamp), gzip `read()` via `DecompressionStream`, in-flight de-duplication + 24 MiB body LRU, fetch timeout/retry, elevation delta decode, building clearance filtering. |
| `decks.ts` | Bridge deck profiles from `decks.bin`; station profile lookup shared by physics/AI/rendering. |
| `delatin.d.ts` | Type declarations for the untyped `delatin` terrain triangulator. |
| `details.ts` | Illustrative architectural detail geometry (rooftop/landmark dressing) added after load. |
| `environment.ts` | Weather presets (`climates`), street-light texture coordinates and lamp points, rain particles. |
| `metro.ts` | Network, itinerary, passenger movement, platform clearance, train clocks and track sampling. |
| `metroNetwork.ts` | Generated station, access, service, track and span data. |
| `metroArt.ts` | Instanced parts, shared materials, signage, passengers and resource disposal. |
| `metroStation.ts` | Halls, stairs, platforms, running tunnels, viaducts and surface corridors. |
| `metroTrain.ts` | Six-car trains, entrances, moving door leaves, interiors and displays. |
| `metroView.ts` | Streams station groups and rail spans into the city scene. Animates individual cars in world coordinates. |
| `metroPlan.ts` | Station and track coordinates, grade, stair movement and floor boundaries. |
| `metroSurvey.ts` | Generated entrances, corridor polygons and smoothed rail profiles. |
| `metroCuts.ts` | Indexed triangle clipping for physical stair wells in terrain and pavement. |
| `metroHUD.ts` | Touch and key actions, service selection, itinerary and exits. |
| `espacos.ts` | Public-space data (`espacos.bin`): facilities, sports courts, court paint/equipment placement. |
| `helicopter.ts` | Batched helicopter airframe and independently animated rotors. |
| `flight.ts` | Helicopter hover, vertical landing and cyclic controls, Cessna 172 mesh, GTA-style arcade energy flight model (pitch, throttle, stall), landing/crash/ditching states, smoke/fire and cameras. |
| `grass.ts` | Instanced turf and wind shader. Samples the rendered ground mesh on each terrain change and packs a visible subset for the main camera. |
| `groundcover.ts` | Decodes mapped vegetation in the pavement worker, excludes obstructions and places understory. |
| `litter.ts` | Seeds dry leaf drifts and grade-aligned loose objects from kerbs and bin locations. |
| `foliage.ts` | Procedural leaf-spray cutout texture and tree materials (canopy/trunk/shadow variants). |
| `fsr.ts` | Retained MSAA scene target + present pipeline. FSR 1 EASU/RCAS code remains, but display scaling keeps render/output equal, so present is a 1:1 blit (or the post-FX chain when active) and the EASU target is freed/not retained. |
| `frontages.ts` | OSM address and site index, driveway cuts, work fences and neighborhood-specific facade geometry. |
| `furniture.ts` | Street furniture geometry builders: lamps, benches, bins, parasols, kiosks, planters. |
| `game.ts` | Public integration API (`window.rio`): proj4 conversions, enter/surface/blocked/lanes/tick. Lazy chunk, loaded in parallel with world boot. |
| `ground.ts` | Player state machine: walk/drive modes, car placement/recall, collision-aware movement, horn/impact/near-miss stimulus bus, player-state snapshot for pedestrian reactions. |
| `instances.ts` | Per-instance frustum/occlusion culling for instanced trees and parked cars, restored for other passes. |
| `junctions.ts` | Junction corner fillets, curb offsets and corner construction from road strips. |
| `lojas.ts` | Shop records: brand colours from names, storefront interior category selection. |
| `main.ts` | Boot: start lazy `ui.ts`/`game.ts` imports in parallel with World construction/init, expose `window.world` immediately (`window.rio`/UI attach when chunks land), fade loading card, register the service worker (production only). |
| `maracana.ts` | Modelled Maracanã stadium geometry and fitted pitch frame constants. |
| `speedboat.ts` | Player runabout, helm and chase cameras, spray particles and wake history. |
| `hydrodynamics.ts` | Four-point buoyancy, thrust, drift, bank, land and marine collisions. |
| `swell.ts` | Shared CPU and vertex wave model and camera-centred water grid. |
| `marina.ts` | Waterfront piers/breakwaters/boats/buoys from `marina.json`. |
| `mesh.ts` | `Batch` geometry builder (position/tint/uv/fx) and `attach()` for packet draw ranges. |
| `navigation.ts` | Pilot: camera rig, destinations/fast-travel views, pause and mode transitions. |
| `packets.ts` | Worker-side spatial binning of triangles into draw ranges with exact bounds. |
| `paving.ts` | Pavement builder: carriageway/sidewalk/curb/crossing geometry and terrain cut polygons. |
| `paving.worker.ts` | Street worker: loads routes/DTM/canopy/buildings, builds pavement + streetscape, returns packets + mask bitmap. |
| `pedestrians.ts` | Animated instanced pedestrians: corridor steering, states, mapped crossings (signal/gap helpers from the walk graph module), groups/scenarios, trait/pose shader; publishes obstacle positions for traffic yielding. |
| `perf.ts` | `?perf` instrumentation (lazy chunk, only with the flag): frame percentiles/hitches, long tasks, session log export incl. device details and first-vs-last-minute p95 thermal trend, GPU timer queries, pass-disable flags. |
| `physical.ts` | Street/props `ShaderMaterial` (incl. storefront shader), material texture registry (KTX2/Basis variants with original-image fallback), sign/shop atlases. |
| `plates.ts` | Brazilian regulatory/warning sign symbols painted once into the lower sign-atlas row. |
| `rail.ts` | Reconstructs surface rail and tram tracks, their contact wires and clearances. |
| `regulation.ts` | Places surveyed and inferred signs and associates them with incoming traffic. |
| `relief.ts` | Terrain meshing from elevation grids (Delatin adaptive triangulation, normals). |
| `relief.worker.ts` | Terrain worker: decodes/caches elevation tiles, returns fine mesh + heights. |
| `captures.ts` | Schedules cached shadow, water and wet-street targets, including invalidation, deadlines and staggered refresh. |
| `resolution.ts` | Fixed ratio per view, selected by Auto, manual scale or a URL override. |
| `roadbed.ts` | Road-fitted elevation grid: resamples DEM along street axes, welds junctions. |
| `roads.ts` | Route data model/loading, seeded `rng`, integer `nodeKey`, curve softening, lane geometry. |
| `roof.ts` | Hip-roof eligibility/geometry decision for simple near-rectangular surveyed houses (decimetre integers). |
| `settings.ts` | Versioned settings/save persistence spine (pure parse/merge, injectable storage). Live consumers: pedestrian density, volumes, mute, bark subtitles + language, reduced-motion + camera-shake (flight shake), traffic density (pause-menu slider), save/continue. |
| `shaders.ts` | Core GLSL: shared vertex, atmosphere chunk, sky/earth/facade/ocean fragments, noise/leaf textures. |
| `showroom.ts` | Shared ray-box intersection, storefront interior GLSL, aperture packing and Ipanema walk start. |
| `solar.ts` | Rio solar and approximate lunar directions from civil time and date (UTC−3), sky and ground irradiance. |
| `streetLight.ts` | Bakes lamps, contacts, sky obstruction, single-bounce diffuse transfer, grade and reflection probes in the paving worker. |
| `streetMap.ts` | Shares footprints, stair treads and street collision heights between the worker and simulation. |
| `streetMask.ts` | Terrain cut-mask painting (canvas/OffscreenCanvas): cuts, courts, surface parking, bridges, tunnel ceilings. |
| `pracas.ts` | Indexes OSM open spaces. Builds nearby water basins, newsstands, playgrounds, kerb furniture, shop terraces and undergrowth with local clearance checks. |
| `typology.ts` | Selects a deterministic architectural style shared by the building and paving workers from a parcel ring, profile and height. |
| `fuelSurvey.ts` | Generated open-roof signatures and dimensions. |
| `fuelRoofs.ts` | Matches open fuel roofs in both street and block workers. |
| `servicos.ts` | Fits mapped service entrances, fuel islands and roadside signs to available street space. |
| `streetscape.ts` | Street-scene assembly in worker: facades, shops, signs, trees, props, parking rows, collision footprints. |
| `surface.ts` | Road strips/grades: heights, crossings, curb/walk widths, spatial buckets, surface queries. |
| `traffic.ts` | Ambient AI traffic: lane following, signals, queues, level-aware blocking, yielding/braking for published pedestrian obstacles, near-miss events. |
| `transmission.ts` | Builds lattice towers and conductors along mapped transmission spans. |
| `canopy.ts` | Shared deterministic placement of primary and secondary trees in mapped canopy cells. |
| `districtLife.ts` | Worker-side spatial index for district sites, frontage association, beach and market placement, bus routes and median searches. |
| `rioForms.ts` | Shared local coordinates, swept tubes, profiled sections, smooth normals and articulated figures. |
| `orla.ts` | Beach rally, curved surfboards, striped parasols, rescue equipment, rental bikes and folding chairs. |
| `casario.ts` | Residential and commercial frontage kits, rooftop scenes, sidewalk cafés, produce stalls and scaffolding. |
| `mata.ts` | Slope-aligned waterfall, granite, fallen logs, vines and understory plants. |
| `trees.ts` | Tree forms and LOD including ficus, ipê, flamboyant and guapuruvu, canopy-tile forest streaming and near-tree placement (Nursery/Forest). |
| `tunnels.ts` | Tunnel liner geometry following deck stations. |
| `cityMap.ts` | Paused chart, touch gestures, waypoint selection and remaining distance on the rotating radar. |
| `gps.ts` | Indexed road graph and driving or walking A* search with endpoint projection. |
| `gps.worker.ts` | Lazy graph loader. Returns visible road geometry, computes routes and rasterizes surveyed footprints for up to nine visible cells at street zoom on supported browsers. |
| `ui.ts` | HUD, radar, pause menu (incl. settings/save/continue), search/fast travel, touch controls (incl. driving horn button), time/weather controls, bark bubble. Lazy chunk, loaded in parallel with world boot. |
| `utilities.ts` | Indexes the supplementary survey and builds footpaths, stairs, utility poles and service drops. |
| `vehicle.ts` | Decodes Blender meshes, smooths finish normals, assembles independently steerable wheels and instanced traffic and parking templates. |
| `fleet.ts` | Brazilian fleet dimensions and axle positions shared by rendering, steering and collision. |
| `fleetMeshes.ts` | Millimetre-packed Blender meshes. Regenerate with `blender -b --factory-startup -P scripts/frota.py` to also write `models/Frota.blend`. |
| `visibility.ts` | Angular building occlusion and frustum tests trim contiguous index ranges for each camera. |
| `walkGraph.ts` | Pure sidewalk graph: nodes/edges, A* routing, destination weighting, crossing signal/gap logic. Only the signal-phase (`pedSignal`) and gap-acceptance (`gapAcceptable`) helpers are wired into live pedestrians; graph construction/routing is not yet used by agents. |
| `world.ts` | Renderer, shared uniforms, sky/sea, frame loop, shadow/reflection/wet passes, weather/time; wires settings, attractor density, pedestrian context/stimuli, traffic obstacles, ambient audio and barks. |

Non-TypeScript source: `src/style.css` (HUD/menu styling), `index.html`
(canvas, loading card, font/image preloads).

## Frame loop and passes

World owns a render-on-demand loop (`renderer.setAnimationLoop(draw)`):

- Each tick: pilot/player update, external `tick` callbacks, streaming
  refresh (only after meaningful camera motion), traffic/pedestrian/signal
  updates at throttled rates (slower under SwiftShader/`slow` detection).
- A full scene render happens only when the camera moved, streamed content
  changed (`city.changed`), state is dirty, or an animated system requests
  redraw (signals, traffic, sky clock, rain…). Otherwise, at most ~30 Hz
  (400 ms when slow), only the water-only scene is redrawn into the retained
  scene target (`src/fsr.ts`, colour + depth kept between frames), which is
  then re-presented. The default framebuffer therefore needs neither MSAA
  nor `preserveDrawingBuffer` (both `false` in `src/world.ts`); MSAA lives
  on the retained target, and presentation is a 1:1 blit to the canvas.
- Paused with at least one frame drawn: the loop returns early.
- Render scale defaults to Auto. High effects use the display ratio
  clamped to 1–2×. Other presets use 1×. Manual 1×, 1.25×, 1.5×
  and 2× choices persist independently. A valid `?resolution=` or
  `?ratio=` takes priority. Frame rate never changes scale.
  Scene and output buffers share the same ratio.

`src/captures.ts` schedules the auxiliary cameras. Empty or reset targets refresh
together before presentation. Once warm, at most one auxiliary capture runs
per frame. Deferred captures retain their original projection and run before
the next group. A camera jump over 120 m or context restore invalidates all
targets. Resizing and weather changes also refresh reflections. Each camera
uses its own frustum for world-space box rejection. Only the main camera
uses wall occlusion and instance packing.

| Pass | Target | When | Notes |
| --- | --- | --- | --- |
| Sun shadow | 3072² on High, 1024² on Medium | Sun above the horizon outside full rain. Movement beyond 15% of the radius or radius change above 30%, streamed edits throttled to 350 ms | Orthographic, texel-snapped; override depth material; car/traffic/pedestrians/rain excluded; forest excluded at street level. |
| Moving shadows | 1024² in the same atlas | Each full sunlit High draw on GPUs supporting 4096 textures | 80 m camera neighbourhood with posed pedestrians, vehicles and aircraft. |
| Water reflection | Up to 1600×1024 | After scene or view changes, 160 ms in flight, 650 ms coastal, 5.5 s inland | Planar mirror at Y=0 with the street layer hidden. High includes the 32 m skyline band with distant shading. Uses base terrain beyond 1.9 km and disables grading. |
| Wet-road reflection | ≤1280 px long edge | Rain/clearing on exposed streets, ~85 ms while moving | Mirrored about local road plane; receiving pavement/terrain hidden; projective lookup in street shader. |
| Main | Retained MSAA scene target (`src/fsr.ts`) | On change/redraw | Frustum and wall culling trim hidden building ranges. Ranges are restored immediately. Instances stay packed until a pass needs the full set. Depth is resolved when SSAO is enabled. RGBA16F retains highlights where supported at the chosen MSAA setting. |
| Present | Canvas | Every presented frame | SSAO, diffuse bounce and reflections share the filmic lens composite. Velocity blur runs on moving frames before the DOM HUD. |

Signal clock advances continuously (36 s cycle) but only forces redraws at
phase boundaries. The sky updates on full redraws with a minimum idle cadence of 8 Hz on hardware renderers.

## Streaming, workers, caches, failure behaviour

Four module workers build geometry and return transferable buffers.

- **Landmarks** (World → waterfront worker) starts alongside City. It sends
  local meshes once, then terminates. A loading or transfer error, or a
  nine-second timeout, runs the same builder locally. The scene keeps the
  major silhouettes within 14 km, with a shorter detail radius per model.
  Within 2.4 km the wheel rotates and 54 cabins stay upright.

- **Tile integration** starts on the next animation frame, reprioritizing
  queued work by current visibility, distance and age. A drain runs up to
  12 jobs with soft limits of 0.9 MB and 1.35 ms on smaller devices,
  1.2 MB and 2 ms otherwise. One oversized job can always progress.
  Above 3.6 MB or 7.2 MB pending respectively, new requests concentrate
  on the two nearest ranked cells. Each building band has a revision so
  an old reply cannot repopulate a reloaded band.
- **Buildings** (City → blocks worker): per tile, records sorted by height;
  request carries `threshold` (goal) and `ceiling` (already resident), worker
  returns only missing height bands (0/8/15/32 m). Decoded tile cache capped
  at ~42 tiles. Concurrency follows the device cap. Inside each batch the worker
  groups whole parcels into a Morton-ordered 4×4 grid. The renderer checks
  exact bounds and skips an invisible prefix and suffix of the index buffer.
  Interior gaps stay in the draw, preserving one submission per batch.
  Only the main camera tests nearby wall occlusion. Each view reselects
  the shader and index range, including reflections and the sun pass.
- **Terrain** (City → relief worker): fine 5 m tile mesh at tolerance 3/8
  (Delatin) plus decoded heights for ground queries. LRU of 20 decoded tiles.
  Max 3 concurrent. Coarse base geometry from the regional grid is always
  available as fallback.
- **Streets** (Avenue → paving worker): 384 m radius neighbourhood; refresh
  triggered after 68 m movement, lead-shifted ahead of a moving car. Builds
  pavement, facades, props, trees, collision, local light and roof fields, and the terrain cut mask
  (OffscreenCanvas bitmap when available, else raw cut polygons for the main
  thread to paint). Elevation cache capped at 16 tiles. One request at a
  time; a version counter discards stale replies.

City residency policy: cells ranked by distance/direction priority each scan;
terrain precision, building band goals and street-mask loading are
distance/altitude dependent; unload uses hysteresis (keep resident through
small direction changes; evict only lower building bands first). Street
masks load within 3.4 km (max 2 concurrent), colour tiles with fine terrain.

World-data policy: the city is procedural over real data, with a strict
provenance hierarchy — surveyed/mapped data first, extrapolation from
real anchors second, curated invention last where data is missing,
faulty or unmappable (favela interiors/alleys are the canonical case).
Invention must stay realistic for Rio, be seeded/deterministic, and be
labelled as invented, never passed off as surveyed. Full rules:
[data-pipeline.md](data-pipeline.md) § Procedural completion.

Performance shape (redundant work first, quality tiers allowed): the
frame and streaming paths first favour removing redundant work over
reducing content —
pooled/scratch buffers instead of per-frame allocations (pedestrians,
traffic, flight, ground, audio, UI, perf stats), spatial indexes instead
of quadratic scans (breakables, paving), partial GPU uploads (populated
prefixes; static pedestrian/traffic attributes only when a slot's
occupant/style changes; no pedestrian re-stamp between 30 Hz ticks when
nothing moved), cached falloff tables, geometry and static-pose queries,
time-sliced GPU disposal on cell eviction, at most two concurrent
colour-tile uploads, parallel cell fetches in the street worker, bulk
reparenting on neighbourhood swap, integer-power shader terms as
multiplications with light/cloud terms gated to contributing conditions,
and suppressed no-op audio-parameter/DOM/resize writes. Boot splits
lazy chunks (`ui.ts`, `game.ts` in parallel with world init; `perf.ts`
only under `?perf`) off the entry chunk; the build targets ES2022
without the modulepreload polyfill. None of this is a measured
frame-rate claim — that needs a real-device `?perf` log.

Quality tiers are allowed and expected as the next lever: when removing
redundant work is not enough for a weak device, a tier may deliberately
trade cost — shadow-map resolution/cadence, reflection target size and
refresh rate, MSAA samples, pedestrian/traffic density, LOD distances,
post-FX chain length (including falling back to the display-referred
grade) — provided the top tier keeps the authored graphics, the tier is
selected explicitly (setting and/or device capability, never silently
mid-frame), and the trade is documented where the knob lives. What stays
deterministic is world *content* (seeded generation, identical rebuilds);
adaptive *load* per device is fine and preferable to a fixed-cost scene
hitching. Display scaling changes only with settings or a resize.

Failure degradation (by design — a missing layer must not blank the city):

- Worker error (buildings): tile marked `canBuild=false`, warning logged,
  other layers continue. Terrain error: tolerance pinned, coarse base stays.
  Street-mask fetch error: `canRoad=false`, distant road paint omitted.
- Paving-worker error: previous neighbourhood stays live; `ready` unchanged.
- No OffscreenCanvas 2D: mask painted on main thread from cut polygons.
- Missing optional data files generally reject only their own layer;
  `region.bin`/`horizon.bin`/index JSONs/`city.webp` are load-critical
  (init awaits them).

Unverified: exact behaviour when a worker script itself fails to load
(module-worker load error path) — not exercised by the test suites.

## Coordinates, tiles, units

- SIRGAS 2000 / UTM 23S (EPSG:31983). `X = easting − 660000`,
  `Z = 7464000 − northing` (+Z south), `Y` elevation, all metres.
  Yaw radians clockwise from north. Geographic API latitude-first.
- Tile grid: 40 columns × 24 rows of 2 km tiles, NW corner (−40000, −24000);
  id `40j + i`, file `i_j.bin`. Central grid 80×48 km; horizon context
  176×144 km in 16 km outer meshes. Only populated tiles exist on disk
  (indexes: `region.json`, `buildings.json`, `streets.json`, `routes.json`,
  `trees.json`).
- Fine elevation tile: 401×401 samples at 5 m, quarter-metre Int16,
  row-wise horizontal deltas. Building records in decimetres (drawn ×0.1).
  Route coordinates flattened world X/Z metres. See data-pipeline.md.
- Player surface/obstacle queries are valid within ~230 m of the loaded
  street centre; outside that they return null (unavailable, not "empty").
