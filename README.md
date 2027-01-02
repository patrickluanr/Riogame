# Rio de Janeiro 3D

A browser-based street driving and walking game set in geographically registered Rio de Janeiro. The scene uses Three.js and WebGL 2. Terrain tiles, building geometry, map layers, names, materials and fonts are bundled in the project. Running the app uses no remote tile service, API token or account.

## City map and GPS

The radar widens smoothly as you accelerate and shows more of the road ahead.
Zoom in on the city map to see individual buildings and tap a place icon to route there.
Tap the minimap or press **N**. Pan by dragging, zoom with pinch, wheel or
+/−, then tap a point or choose a search result. **Resume** keeps the route
and remaining distance on the minimap. **◎** centers on you, **↔** fits the
route or city, and **Clear** removes the destination. The pause menu still
offers Fast Travel. Driving respects mapped one-way streets. Walking can
use paths. The dashed final stretch indicates the gap from the road to the
pin. GPS uses the game map and is unsuitable for real-world navigation.

## Riding MetrôRio

Open [Nossa Senhora da Paz](https://patrickluanr.github.io/Riogame/?start=metro&street=1) or find **Metrô** in the pause menu or on the city map. Walk under the station sign and take the stairs. You can turn around at any point and walk back outside. Use the stick or WASD and drag to look. Walk through the gates and follow **Plataformas**, or tap **Walk to platform** for assisted walking. Moving the stick cancels the assist.

- Tap **M** at the top left or press **T** to choose a destination or a street exit. The game guides you to the right train and gets you off at transfers and your destination. Board the connecting train yourself.
- Walk through an open door, or choose the **Board** or **Wait** action. **E** uses the first action and **Q** the second. During the trip **E** toggles 8× travel speed. **Free ride** lets you choose where to get off.
- Follow the **Saída** signs or tap **Saída** to walk to the selected street exit. Saves resume outside the last station.

The simulation uses weekday service with through trains between lines 1 and 4 and line 2 via Cidade Nova. Station layouts, departures, depths and travel times are approximate. See [the data notes](docs/data-pipeline.md#metrôrio) for coverage and sources.

## AI-agent quickstart (read this first)

You are in a Three.js/WebGL 2 browser game of geographically registered
Rio de Janeiro. No backend, no remote tiles, no API tokens: terrain,
~2.28M building polygons, streets, names, materials and fonts are bundled
under `public/` (~251 MB) and streamed by 2 km tile. Entry point is
`index.html` → `src/main.ts`; the public integration API is `window.rio`
(`src/game.ts`); the frame loop/renderer is `src/world.ts`.

Reading order for a new agent (10 minutes, in this order):

1. [AGENTS.md](AGENTS.md) — commands, repo map, coordinates, invariants
   that break the game silently, deployment contract. **Mandatory.**
2. This README — controls, `window.rio` API, data layout, limits.
3. [docs/architecture.md](docs/architecture.md) — every `src/*.ts` module
   in one line, frame loop, streaming. Find your module here before editing.
4. Topic docs as needed: [docs/shaders.md](docs/shaders.md) (GLSL, colour
   pipeline, uniforms), [docs/data-pipeline.md](docs/data-pipeline.md)
   (generated assets — never hand-edit `public/data/**` or
   `public/materials/**`), [docs/testing-deployment.md](docs/testing-deployment.md)
   (test tiers, browser probes, hosting/Pages/service worker),
   [DATA.md](DATA.md) (provenance and licences).

Rules that save you a broken build:

- Node 24 exactly (`package.json` engines `24.x`, `.nvmrc`); run every
  command from the repo root. `npm ci`, never `npm install`, unless you are
  deliberately changing dependencies.
- Determinism: no `Math.random` for world content (zero uses in `src/`);
  seeded RNG/hash only, so streamed rebuilds are identical. World
  content is deterministic; per-device quality tiers may adapt load
  (density, shadow/reflection cost, MSAA, post-FX chain) — top tier
  keeps the authored graphics.
- Data policy: procedural over real data. Surveyed/mapped data wins;
  where it is missing, faulty or unmappable (favela alleys/buildings are
  the canonical case), extrapolate from real anchors, and where even
  that fails, invent in a curated, Rio-plausible, seeded way — labelled
  as invented, never passed off as surveyed. See
  [docs/data-pipeline.md](docs/data-pipeline.md).
- Post FX/HDR (composer, ACES, bloom, SSAO) are allowed future work via
  the grade-once migration in [docs/shaders.md](docs/shaders.md); the
  shipped pipeline today is display-referred with a single in-shader
  grade. Don't claim post FX exists until it is wired and verified.
- Strict TypeScript, no `any`; `tsc --noEmit` must stay clean.
- Runtime asset URLs go through `asset()`/`read()`/`fetchJson()` in
  `src/data.ts` (base-path + version stamp); never hard-code `/data/…`.
- Verify in tiers, cheapest first (table below), and say plainly what you
  could not verify — SwiftShader browser checks are interaction/geometry
  evidence, never frame-rate or thermal evidence. Real-device behaviour
  needs a real phone.

## Start the app

Use Node.js 24 and npm. Run these commands in the directory containing package.json.

```sh
npm ci
npm test
npm run dev
```

| Command | What it does | Expected result / typical duration* |
| --- | --- | --- |
| `npm ci` | Install exact deps from the lockfile | Clean install, no audit fix prompts needed; ~10–60 s with warm cache |
| `npm run check:docs` | Docs links/paths/module-table/npm-script consistency (`scripts/checkDocs.mjs`) | `check:docs OK (8 docs, …)` in under a second; failures print `file:line: message` |
| `npm test` | `check:docs` + `tsc --noEmit` (strict, no `any`) + Node suites `tests/*.mjs` | All suites pass (`fail 0`); ~30 s–2 min depending on machine — the geometry/data suites read the packaged snapshot |
| `node --experimental-transform-types tests/controls.js` | Vehicle/flight controls, tree LODs, storefront simulation (not in `npm test`) | Pass line, no assertion output; ~1 min |
| `node --experimental-transform-types tests/districts.js` | Streams 16 neighbourhoods, mesh/spawn/road checks (not in `npm test`, not in CI) | Pass line; ~2–3 min |
| `npm run dev` | Vite dev server on `0.0.0.0:3000` | Serves the game; first street load streams tiles, then Avenida Atlântica |
| `npm run build` | Type-check + Vite build to `dist/` (base `/`) | `✓ built in …`; `dist/` ~251 MB, mostly bundled data |
| `npm run build:pages` | Same, base `/Riogame/` for GitHub Pages | `dist/index.html` references `/Riogame/assets/…` |
| `npm run preview` | Serve `dist/` on `0.0.0.0:3000` | Production build locally; service worker registers (dev never does) |

\* Durations are order-of-magnitude on a desktop/CI-class machine; a slow
or throttled CPU multiplies them. A command that hangs far beyond these
with no output is a bug to investigate, not a wait to endure — except
`npm ci` on a cold cache and the Playwright suites under SwiftShader,
where first-frame streaming legitimately takes tens of seconds.

Open [the game](http://localhost:3000) to drive or [start on foot](http://localhost:3000/#walk). For a production build, stop the development server and run the following commands.

```sh
npm run build
npm run preview
```

For a static host, serve the contents of dist over HTTPS at the base it was built for (domain root by default; `npm run build:pages` builds for the GitHub Pages project subpath `/Riogame/`, deployed by `.github/workflows/deploy-pages.yml` to https://patrickluanr.github.io/Riogame/ once Settings → Pages → Source is set to GitHub Actions). Keep the binary files intact. The app decompresses each .bin payload with DecompressionStream. The host must serve workers as JavaScript modules. Enable hardware acceleration in a WebGL 2 browser. Warning: .bin files are already gzip payloads, so the host must not add Content-Encoding: gzip or otherwise recompress them — double-gzip breaks decoding. Disable on-the-fly compression for .bin files. The loading image is an in-engine capture of Sugarloaf Mountain. The interactive canvas replaces it as soon as the first frame is ready.

## Explore Rio

| Mode | Desktop | Phone or tablet |
| --- | --- | --- |
| Walk | Drag to aim. Use WASD or arrows and hold Shift to run. | Drag to aim and use the joystick. |
| Drive | W accelerates, S brakes and reverses, A and D steer. Space applies the handbrake. Steer with the handbrake held to slide. Hold Q for the rear view. Press C for the hood or chase camera. Drag to look around and scroll for chase distance. | Hold the pedal and steering buttons together. Tap the camera button to switch views and drag to look around. |

The game starts on Avenida Atlântica. Press F or use the pedestrian or car icon to switch between driving and walking. The car stays where you left it. F calls it to a nearby street when you are more than 5.5 meters away. R recovers to a mapped road. Press Escape or tap the radar to pause, search for streets and shops, travel, set the weather and time, adjust the live pedestrian-density, volume, mute, bark-subtitle, bark-language (Português/English), camera-shake and reduced-motion settings, or save/continue. On foot, G greets and H insults a nearby pedestrian (H is the horn while driving); synthesized ambient audio, footsteps and traffic pass-bys play, and bark text is shown when subtitles are on. Rain and residual water reduce tire grip. Street props are breakable: hit an electrical pole, lamp or signal post, sign, hydrant, bench, bin or bollard hard enough and it bends, topples or launches with sparks and debris (a kerb-speed nudge only scrapes, and a bent pole breaks easier next time); broken props are repaired after a few minutes. On mobile hold P for the handbrake, hold the horn button to honk while driving, use the eye to look back and push the walking stick to its edge to run.

Launch the **speedboat** with B or the ship icon. The pause menu offers [Guanabara Bay](http://localhost:3000/?start=boat), [Copacabana](http://localhost:3000/?start=atlantic) and [Lagoa Rodrigo de Freitas](http://localhost:3000/?start=lagoon). Use W/S for throttle and reverse, A/D to turn, Space to slow, C for helm or chase view and V to look back. R relaunches. B or F returns to a road. Touch uses the steering arrows and pedals. The chart uses the mapped shoreline and does not indicate actual water depth.

The boat samples five travelling wave components at four hull stations. Pitch, roll, lift, drag and sideways slip are tuned for arcade play. The wave field is synthetic and weather-dependent. The collision model uses terrain, the shoreline distance field and simplified marina obstacles.

Choose **Helicopter** in the pause menu or press **J** to hover above your current position. [Start directly in the helicopter](http://localhost:3000/?start=helicopter) or call `map.enter('helicopter', latitude, longitude)`. On touchscreens, push the stick forward or back to travel and sideways to turn. Hold the right ↑ to climb or ↓ to descend. Release the controls to let the helicopter slow into a hover, press the dot to brake harder, and drag the scenery to look around. Start braking before your landing spot to account for momentum. Hold ↓ while stationary over clear, level land to touch down. Hold ↑ to lift off again. **Recover** relaunches overhead after impact.

On a keyboard, use ↑/↓ to move, A/D to turn, Q/E to slide, W/S to climb or descend, and Space to brake. On a gamepad, use the left stick, shoulder buttons and triggers respectively. C cycles cameras. Press F or tap the car to return to the road.

Select the plane icon, choose **Cessna 172** in the pause menu or press P to start airborne. Use [the flight start](http://localhost:3000/?start=flight) for a direct approach from offshore. Flight is GTA-style: W/S work the throttle (it stays where you leave it), A/D bank, **Up arrow / push the stick forward to climb, Down arrow / pull back to dive**, and Q/E are the rudder. Pitch attitude and flight path are separate, climbs bleed speed, dives gain it, and the wing stalls below about 86 km/h (faster in a bank) with a warning horn and buffet. You can land on roads, beaches and runways, bounce a sloppy arrival, brake with Space, taxi, and take off again; hard arrivals, terrain, buildings and the sea crash or ditch the plane, with smoke and fire. Press R to recover in the air after a crash and P to return to a road. Drag to look, scroll to zoom, press C to cycle chase/nose/rear cameras and M to mute the synthesized engine audio. On touchscreens push the left stick to climb and pull it to dive, with the right arrows for throttle and the P button as the wheel brake. Gamepads use the left stick to fly (push to climb), LB/RB rudder, triggers for throttle and the right stick for looking. Automatic turnback still keeps you inside the map. The API accepts `window.rio.enter('flight')` and `window.rio.player.flight` exposes state, altitude above ground, vertical speed, throttle, stall and health.

A standard gamepad uses the triggers for acceleration and braking, the left stick for steering or walking, and the right stick for looking around. A engages the handbrake, Y enters or exits the car, B changes the camera, LB/RB work the rudder in flight and Start pauses.

Try [a sunset drive after rain](http://localhost:3000/?weather=clearing&time=17.3#drive) or [a hood view](http://localhost:3000/?camera=hood#drive). Valid URL weather values are `clear`, `mist`, `rain` and `clearing`. Time is a decimal hour from 5 to 20. The weather is simulated locally. The sun direction uses Rio's latitude and longitude with Brasília time (UTC−3). It defaults to 5 August 2024, the date of the satellite imagery. Use `?date=2024-12-21&time=18` to see the evening sun in summer.

The 3D canvas renders at a fixed 1×: one scene pixel and one canvas pixel per CSS pixel, regardless of device pixel ratio, touch input, window size or frame cadence. There is no dynamic scaling and no megapixel cap. The HUD is DOM at CSS resolution. For A/B comparisons only, `?resolution=<0.5–2>` (alias `?ratio=`, with `?resolution=` winning if both are present) pins render and canvas to that same ratio; `?resolution=full` means 2×, and an invalid or out-of-range value falls back to 1×.


The pause menu includes ten walks for seeing neighborhood details up close.
Visit [a Shell forecourt in Barra da Tijuca](http://localhost:3000/?start=shell), [a Campo Grande fuel station](http://localhost:3000/?start=posto) or [the 12ª DP in Copacabana](http://localhost:3000/?start=delegacia). These and other local services use mapped destinations with procedural exteriors. Search the city map for **Posto**, **Polícia**, **Bombeiros**, **Hospital**, **Clínica**, **Correios**, **Escola**, **Biblioteca** or **Mercado**. The buildings are closed and pumps are decorative.
Try [beach volleyball in Ipanema](http://localhost:3000/?start=volley&time=10.5),
[Centro market stalls](http://localhost:3000/?start=feira),
[Cachoeira dos Primatas](http://localhost:3000/?start=primatas&time=10.5),
[sidewalk cafés](http://localhost:3000/?start=cafe),
[Barra shopping entrances](http://localhost:3000/?start=barra),
[Rocinha homes](http://localhost:3000/?start=beco) and
[Bangu garages](http://localhost:3000/?start=oficina).
The rally is an animated scene. The workshop interiors use parallax at the entrance and remain closed to players.

[Visit a residential entrance in Ipanema](http://localhost:3000/?start=portaria) to see a gated apartment building and its portaria. Apartment entrances and garage layouts are procedural. Mapped businesses take priority.

[Walk in Jardim Botânico](http://localhost:3000/?start=jardim&time=10.5) to see the imperial palms, layered understory and grass at walking height. Around street trees and bins, look for dry leaves, fallen blossoms and small pieces of litter. Their positions are illustrative and stay consistent on repeated visits.

[Walk along Rua Vinícius de Moraes in Ipanema](http://localhost:3000/?start=ipanema&time=17.25) to inspect the storefronts at dusk. Move sideways across the windows to see how counters and merchandise occlude the back wall. The window shader traces the view through a room sized to the opening, with distinct floor, side walls, ceiling lights and display surfaces. Generated images supply detail for the back wall and merchandise.

[Start on Praça Mauá](http://localhost:3000/?start=maua) and walk around the Museu do Amanhã to the sculpture at the far end of the pier. The pause menu also has walking starts for Píer Mauá, Museu de Arte do Rio, Edifício A Noite, Yup Star Rio and Catedral Metropolitana. Their URL values are `?start=pier`, `?start=mar`, `?start=anoite`, `?start=roda` and `?start=catedral`. These landmarks have modelled exteriors. The wheel is animated scenery.

Seven additional walking starts cover Igreja da Candelária (`?start=candelaria`), Theatro Municipal (`?start=theatro`), Edifício Sede da Petrobras (`?start=petrobras`), Palácio do Catete (`?start=catete`), Palácio Gustavo Capanema (`?start=capanema`), Biblioteca Nacional (`?start=biblioteca`) and Palácio Tiradentes (`?start=tiradentes`). Select them from the pause menu to see their reconstructed exteriors.

[Seven Blender exteriors](docs/data-pipeline.md#blender-exteriors) have walking starts at Copacabana Palace (`?start=copacabana-palace`), Castelo da Ilha Fiscal (`?start=ilha-fiscal`), Museu de Arte Moderna (`?start=mam`), Forte de Copacabana (`?start=forte`), Hotel Nacional (`?start=nacional`), Glória do Outeiro (`?start=outeiro`) and Palácio Guanabara (`?start=guanabara`).

For neighborhood comparisons, try Rocinha, Cidade de Deus, Bangu, Madureira, Santa Teresa and Centro in the pause menu. The pause menu also takes you onto the Maracanã pitch, to the beach volleyball courts at Ipanema or to the palms of Jardim Botânico. These three stops switch to walking. F returns to a car on a nearby road. Try [a pitch-side start](http://localhost:3000/?start=maracana) or search for Metrô and Bicicletas to find mapped station areas. The radar draws tunnels with dashed lines, stacks flyovers by level and labels metro signs with M. B marks cycle docks when walking.

## Connect game systems

The engine uses meters in SIRGAS 2000 / UTM 23S, EPSG 31983. World X is easting minus 660000. World Z is 7464000 minus northing. World Y is elevation. Yaw is in radians clockwise from north. Vehicle speed is signed meters per second. The geographic API takes latitude first.

The public integration layer lives in src/game.ts. Once the city is ready you can call these methods from another module or the browser console.

```js
const map = window.rio
await map.enter('drive', -22.9701, -43.1822)
const stop = map.tick((dt) => {
  const {x, y, z, loaded} = map.player
  if (!loaded) return
  const road = map.surface(x, z, true)
  const blocked = map.blocked(x + 2, z, 0.3)
  // Update your game components with dt in seconds.
})
// Run stop() to detach the callback.
```

- `map.scene`, `map.camera` and `map.renderer` give access to the running Three.js objects. Use `map.invalidate()` after one-off scene changes. The main frame loop owns the camera and render targets.
- `map.toWorld(latitude, longitude)` returns X and Z. `map.toGeographic(x, z)` converts back. `map.terrain(x, z)` returns the sampled height and whether a fine tile is resident.
- `map.enter(mode, latitude, longitude)` selects a spawn and starts streaming. Wait for `map.player.loaded` before relying on collisions. Local surface and obstacle queries return null outside a 230 m radius of the loaded street center. A null query indicates unavailable data.
- `map.surface(x, z, driving, referenceHeight)` returns height, nearest route name and ID, lane count, bridge and tunnel flags, speedLimitKmh where mapped, and edge offset. Negative offset is inside the road. `map.blocked(x, z, radius, referenceHeight)` tests building footprints, fixed props and nearby traffic. Pass the vehicle's last road height in meters to both methods to stay on the correct level through stacked crossings. Without the optional height, surface roads have priority in close ties. Walls, props and deck edges still use simplified collision shapes.
- `map.lanes(x, z, referenceHeight)` returns the local road ID, name, station along its way, bearing, one-way flag, lane width, closest lane index and an array of lane centers. Each center has X, Y, Z and a direction. Values of 1 and −1 indicate travel along or against the mapped way. A zero means the split is unresolved or the lane can be shared. The optional height helps select the correct deck. Outside loaded road surfaces the result is null. Lane widths, offsets and direction splits are geometric estimates.
- `map.setTime(hours)` accepts a decimal hour from 5 to 20. `map.setWeather(name)` uses the four weather names listed above. Both update the renderer and the clock.
- `map.tick(fn)` runs a simulation callback each frame and returns an unsubscribe function. The game should reuse this loop to avoid conflicting WebGL renders. Keep persistent entities in their own scene group. The road and building groups are streamed and replaced.
- `map.pedestrians` returns pedestrian telemetry (count, visible, per-state counts, ticks) plus the greet/insult reputation counter. `map.breakables` returns breakable-prop telemetry (registered/broken/bent counts and totals, whether original-prop hiding is active). `map.settings` returns a frozen copy of the current settings — mutate settings through the pause UI, not this object.
- For browser probes and screenshots, do not drive the raw animation loop under software rendering: use the manual-frame helper `tests/frames.py` and the recipes in [docs/testing-deployment.md](docs/testing-deployment.md). Wait for `map.player.loaded` (and non-zero pedestrian/breakable telemetry where relevant) before asserting anything about the streamed neighbourhood.

## Rendering and data layout

The central grid spans 80 by 48 km around the municipality. A coarser 176 by 144 km terrain mesh provides context beyond Rio. Tile IDs use 40 columns of 2 km squares with a northwest world corner at X −40000, Z −24000. A tile with integer column i and row j has ID 40j + i and filename i_j.bin. See [the source and license notes](DATA.md) for provenance and reuse terms.

| Layer | Representation |
| --- | --- |
| Elevation | Gzipped little-endian signed 16-bit samples in quarter meters. Decode horizontal deltas independently for each row. Fine tiles are 401 by 401 points spaced 5 m apart. |
| Buildings | Signed 16-bit records sorted by decreasing surveyed height. Each starts with ring count, base elevation, height and type. Each ring contains its point count followed by local X and Z pairs in decimeters. Base and height also use decimeters. Outer rings are counterclockwise in X/Z. |
| Neighborhoods | The context tiles store per-roof profiles and changes to footprints along carriageways. The streetscape file adds side-specific walking and parking rules, materials and traffic controls. See [sources and regeneration](DATA.md#neighborhoods-buildings-and-traffic). |
| Streets | Gzipped JSON containing route rows and fixtures. A route row holds ID, name, road class, lanes, one-way flag, width, structure code and flattened world X/Z coordinates. Negative classes describe paths. Structure codes −1 and 1 identify tunnels and bridges. |
| Trees | A 200 by 200 raster of canopy candidates per tile based on visible vegetation, mapped roads, slope and ground cover. Individual trees are illustrative. |
| Waterfront | public/data/marina.json contains mapped pier and breakwater polygons, mooring markers and illustrative vessels. The vessels have a type, size and heading for rendering. |
| Imagery | Citywide WebP imagery, high-detail WebP tiles and a regional composite. Ground texture detail is added by material shaders. Static textures also ship KTX2/Basis variants (encoded by `scripts/encodeKtx2.mjs`), preferred at runtime with fallback to the original images. |

The relief and building workers generate city geometry. A separate street worker reads local DTM, route, canopy and building tiles. It builds and clips the pavement, places street objects, assembles facade geometry and sorts triangles into spatial batches. It transfers typed arrays to the renderer. The current neighborhood stays active until geometry and collision data are ready to swap together. The street radius is 384 m and a move of 68 m triggers the next refresh.

Buildings stream in four height bands. The worker sends just the missing bands on approach. A margin between load and unload distances keeps geometry resident through small changes of direction. The relief worker caches decoded elevation tiles. Street preparation shifts ahead of a moving car, and browsers supporting OffscreenCanvas can prepare the terrain mask in the paving worker. Surface roads follow sampled ground heights with local grade limits. Bridge decks and tunnel approaches use separate fitted profiles.

The road builder preserves mapped junction vertices and fits tangent arcs to eligible bends. The target displacement limit is 0.6 m. Through lanes share an edge and dash sequence where compatible ways meet end to end. Bridge profiles share stations across connected ways. The solver estimates clearance using ground samples, lower roads, bridge tags and a grade envelope. The same profile feeds physics, AI, local pavement and distant geometry. A mask hides the distant top face under local pavement. Grades, supports and railings are illustrative. Connected junction approaches with enough space receive rounded corners. Mapped crossings lower the curb. The road and wheel queries share a 5 m piecewise planar grade. Lane paint, patch repairs, tactile paving, storm drains, road arrows and curbs are visual interpretations. Signal heads use a simulated 36-second cycle with two opposing phases. The signal timing is independent of Rio's actual traffic control system.

The scene renders at fixed 1× (see above) into a retained MSAA target and is presented to the canvas with a 1:1 presentation pass. **Pause → Graphics → Ambient occlusion (SSAO)** adds contact shading using scene depth. Performance disables it, Balanced takes eight samples and Quality takes sixteen. Turn it off to reduce GPU bandwidth on phones. The FSR 1 EASU+RCAS code in `src/fsr.ts` remains in the pipeline, but the current policy always sets render and output ratios equal, so no upscale or sharpening pass runs and the EASU target is not retained; `?fsr=0` is still accepted and takes the same blit path. Append `?perf` for frame-time percentiles, hitch counts and a copyable session log (frame distribution, world CPU buckets, scene render size/ratio, device/connection details, a first-vs-last-minute p95 thermal trend, and per-pass GPU ms where the timer extension exists); with it, `?noShadow`, `?noMirror` and `?noWet` isolate individual pass costs on a real device.

In **Pause → Graphics**, select Performance, Balanced or Quality, or tune
MSAA, sun shadows and captured reflections individually. Performance skips
the shadow and reflection captures, retaining the procedural water horizon
and wet-surface shading. Quality preserves one pixel per CSS pixel.
Changes take effect on resume and persist locally. Reset graphics does
not change gameplay, audio, or saves.

High reflections include the skyline in water and estimate nearby buildings on glossy paint, glass and shop windows. These reflections use mapped roof heights and approximate materials. They omit moving objects. A street worker estimates how much sky nearby buildings block, which changes the indirect lighting in narrow streets and courtyards.

Run `node scripts/renderBudget.mjs` to compare building triangle submissions over 40 fixed views. The benchmark holds geometry constant and reports worker timings separately. See [rendering measurements](docs/testing-deployment.md#building-submission-benchmark) for the limits of this comparison.

The renderer staggers recurring auxiliary captures, culls each view independently and uses GPU depth comparison for filtered sun shadows. It skips the sun pass at night and in full rain. Solar and approximate lunar direction follow Rio civil time. The drifting cloud layer also casts soft shade, with stronger lowland haze in damp weather. Try `?start=ipanema&date=2024-08-19&time=17.21&weather=clearing` or look east at 19:00 on the same date to see the full moon.

Additional optimizations include pooled/scratch buffers and fewer per-frame allocations in pedestrians, traffic, flight, ground movement, audio and UI; spatial indexes instead of quadratic scans in breakables and paving; partial GPU uploads (populated prefixes, static attributes only on slot change) and skipped re-stamps between simulation ticks; cached gradients, geometries and static-pose queries; time-sliced GPU disposal and at most two concurrent colour-tile loads so eviction/teleports do not land on one frame; parallel cell fetches in the street worker; integer-power shader terms rewritten as multiplications and expensive light/cloud terms gated to when they can contribute; and unchanged audio parameters, DOM writes and buffer resizes suppressed. These are code-level reductions, not measured frame-rate claims: real-device GPU/thermal results still require a phone run with `?perf`.

Data loading has two cache layers. In memory, `src/data.ts` memoises `asset()` path resolution (bounded, cleared at 1,024 entries) and de-duplicates in-flight `read()`/`fetchJson()` bodies into a 24 MiB LRU (items over 4 MiB are not retained); `read()` returns a private copy because consumers mutate their views, JSON is parsed per caller, and failures are never cached. Across visits, the production service worker cache-firsts version-stamped `data/` and `materials/` URLs. Boot is split into lazy chunks: the entry chunk constructs the world while `src/ui.ts` (icons/HUD) and `src/game.ts` (`window.rio`, proj4) load in parallel and attach when ready, and `src/perf.ts` loads only with `?perf`; Three.js, the three module workers and the Basis transcoder are separate assets. The build targets ES2022 and drops the modulepreload polyfill.

Trees, walkers and vehicles share instanced meshes. Frustum checks and conservative wall occlusion tests reject hidden batches before drawing. Regional trees use four floats per crown, with a second group of crowns drawn as the player approaches. Street trees and parked vehicles are culled individually in the main pass and restored for other camera passes. Shadows update as the scene changes. Water and wet-road reflections have separate cameras and update rates.

The paving worker fits court equipment to mapped footprints and keeps nearby props clear. Court markings use a compact index in the green channel of the existing terrain mask. The renderer evaluates the selected sport in local coordinates directly on the terrain. The modeled Maracanã replaces one survey extrusion while retaining its collision rings. Its stands, roof and seating are interpretations. The play surface can be explored on foot. Travel into the stands and stadium interiors is unavailable.

## Verification and limits

`npm test` checks documentation consistency (`npm run check:docs`), type-checks the project (`tsc --noEmit`, strict, no `any`), then runs the Node suites in `tests/*.mjs`: it validates every processed building ring and checks road geometry, duplicate crossing coverage, parallel lanes, grade alignment, curve endpoints, curb transitions, direction changes, red lights, draw ranges, waterfront clearances and map files, plus hardening checks (asset-path/version-stamp idempotence, coordinate round-trip, NaN-coordinate rejection, collision edge cases, stubbed-fetch failure paths including a hung connection, and source invariants such as no `Math.random` and no shared-uniform entry replacement). A streaming regression test compares the same Viaduto Engenheiro Freyssinet deck samples across two displaced terrain grids. Run `node --experimental-transform-types tests/controls.js` to simulate vehicle controls and exercise both levels of detail for the tree forms (18 original forms in the distant-geometry reference set; controls samples 22 style ids) and the storefront materials. Run `node --experimental-transform-types tests/districts.js` to stream 16 neighborhoods, validate mesh indices, test spawn clearance and check for road centerlines inside buildings. Browser tests use Playwright for Python and a local Chromium executable. Set CHROME if it is outside /usr/bin/chromium. Run these against the preview server on port 3000.

```sh
python -m pip install playwright
python tests/game.py
python tests/mobile_controls.py
python tests/weather.py
python tests/browser.py
```

Screenshots go to /tmp/rio-check. Browser automation uses SwiftShader for deterministic graphics availability in a headless environment. These checks cover interaction and geometry. Frame rate and thermal performance on a real mobile GPU still require device testing.

This is an exterior game prototype. The building survey dates from 2013, terrain from 2019 and satellite imagery from 2024. Coverage and vertical alignment vary. Where source data is missing, faulty or unmappable — favela interiors and alley networks especially — content is extrapolated from real anchors or curated invention in a Rio-plausible style, seeded so every visitor sees the same city; such content is illustrative, not surveyed, and per-layer provenance is recorded in DATA.md and docs/data-pipeline.md. Small polygon slivers can survive decimeter quantization. Some roofs are stylized. Mapped shop names are assigned to nearby plausible storefronts, with generic signs elsewhere. Graphics, house details and business frontage are illustrative. Occupancy can change. Shop interiors are illustrative and can only be viewed from the street. Unnamed streets, bridges, complex interchanges, tunnel grades and crossings between survey vintages need local review. Road widths and lane layouts are estimated when absent. Local traffic follows compatible mapped sections with clearance checks and simplified signals. Cars can wait indefinitely at disconnected or ambiguous endpoints. Destination routing, legal turn restrictions and synchronized municipal signals remain open work. Pedestrians are adults and older adults only, with seeded variation in height, build, complexion, hair, garments, footwear and accessories. Eight instanced outfit silhouettes have matching distance LODs. Pedestrians steer around each other, cross at mapped crossings using the shared signal-phase and gap-acceptance helpers, and react to the player; ambient traffic is published their positions and yields/brakes for them. Attractors (shops, stops, benches, courts…) currently feed one density scalar sampled at the player that scales how many pedestrians spawn nearby — scenario states such as sitting, chatting and vending are assigned by proportion at spawn, not placed at those sites — and full sidewalk-graph routing (A* over corners, footways and steps, inferred corner crossings) is built and tested but not yet wired into the agents, so behaviour remains illustrative. The water reflection plane approximates road height locally, so steep streets can show reflection errors. The animated pedestrians, signs, boats and rooftop equipment are illustrative. Breakable-prop thresholds, topple timing and spark behaviour are gameplay-tuned approximations, not structural or electrical simulation, and only props near the player are breakable. Street names come from the source data where available. The player uses a bicycle steering model with substepped contact checks. A production game still needs route-by-route QA, stronger physics, navigation, game-specific assets and device profiling.

## Rebuilding geographic assets

The processed maps are included. Rebuilding is optional and requires several gigabytes of temporary storage, the packages in scripts/requirements.txt and ImageMagick. Run the scripts from the project root in a separate working copy. Source files are cached under ../scratch/data. Upstream archive URLs, extracts and survey availability may change. Respect each source's download limits and terms. The packaged snapshots are the files used by this build.

1. Fetch source inputs with sources.py, region.py, lidar.py and survey.py.
2. Run streets.py and pack.py to build road masks, water, bridge and place datasets. Run land.py, beach.py, nav.py and canopy.py in that order for terrain, imagery and vegetation.
3. Run buildings.py, envelopes.py and check_rings.py in order. The envelope step replaces the intermediate full prisms with exposed roof polygons.
4. Run roads.py for vector routes, marina.py for waterfront geometry and boat candidates, and materials.py for CC0 textures. Regenerate the [neighborhood and road context](DATA.md#regeneration) after building the base tiles. Rebuild and run the tests after any changes. The snapshot count checks may need updating when deliberately switching datasets.

5. With the same OSM extract and new route tiles, rebuild the supplemental layers below. If the IPP survey changes, revisit the Maracanã ring signature and its fitted dimensions before shipping.

```sh
python scripts/shops.py ../scratch/data/rio.osm.pbf
python scripts/publicSpaces.py ../scratch/data/rio.osm.pbf
python scripts/limits.py ../scratch/data/rio.osm.pbf
python scripts/overlaps.py
python scripts/bridgeLayers.py ../scratch/data/rio.osm.pbf
python scripts/decks.py
node scripts/roadClearance.mjs
```

## Troubleshooting (symptom → likely cause → fix)

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Blank page / 404s for `assets/…` under a subpath | Build base does not match the hosting path | Rebuild with the right base (`npm run build:pages` for `/Riogame/`, `RIO_BASE_PATH=/x/` otherwise); never hand-edit asset URLs |
| Tiles fail to decode, gzip/DecompressionStream errors | Host/CDN added `Content-Encoding: gzip` to already-gzipped `.bin` payloads (double-gzip) | Serve `.bin` byte-intact, disable on-the-fly compression for them |
| Old tiles mixed with new code after a deploy | Cached data from a previous deploy | Data URLs carry a `?v=` version stamp via `asset()`; hard-reload, and check no hard-coded `/data/…` literal bypassed it (`tests/basepath.mjs`) |
| Service worker serves a stale shell forever | Worker from an earlier deploy still controlling the scope | Network-first shell should update on next load; if wedged, use the kill-switch procedure in [docs/testing-deployment.md](docs/testing-deployment.md) — deploy no-op `sw.js` **and** remove registration together |
| `check:docs` fails after a docs edit | Broken link/anchor, backticked path that does not exist, module missing from the architecture table or AGENTS repo map, or an `npm run …` name not in `package.json` | Read the `file:line:` diagnostic; it names the exact problem. New `src/*.ts` modules must be added to both module lists in the same change |
| Type errors about extensionless imports in a new Node test | Node cannot resolve `./data`-style imports from `.ts` files unaided | Import `tests/bootstrap.mjs` first in the suite, like the existing suites do |
| Browser probe hangs / screenshots time out headless | SwiftShader software rendering queuing redraws; first-frame streaming is slow | Use `tests/frames.py` manual frames, wait for `window.rio.player.loaded`, step simulation explicitly — recipes in [docs/testing-deployment.md](docs/testing-deployment.md) |
| Game runs but streets/props pop or collision is missing | Neighbourhood still streaming, or queries outside the loaded bubble | Wait for `player.loaded`; surface/blocked queries return null beyond ~230 m of the loaded street centre — null means "unavailable", not "empty" |
| Textures look vertically mirrored | A `.ktx2` was encoded without the baked vertical flip | Re-encode with `node scripts/encodeKtx2.mjs` (it flips); do not "fix" UVs in shaders |
| Pedestrians/breakables telemetry reads zero in a probe | Dynamic tick has not run yet, or density setting is 0 | Step frames/simulation first; check pause-menu density settings (persisted in localStorage) |

## Contributors and AI agents

Start with [AGENTS.md](AGENTS.md): commands, repo map, coordinate conventions, invariants and the deployment contract. Deeper references live in [docs/architecture.md](docs/architecture.md) (modules, frame loop, streaming), [docs/shaders.md](docs/shaders.md) (GLSL, colour pipeline, uniforms), [docs/data-pipeline.md](docs/data-pipeline.md) (generated assets, record layouts, rebuild order) and [docs/testing-deployment.md](docs/testing-deployment.md) (test inventory, verification tiers, hosting checklist). Generated files under public/data and public/materials are never hand-edited; regenerate them with the scripts above.
