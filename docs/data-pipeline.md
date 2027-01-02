# Data pipeline

Offline generation of everything under `public/`. Provenance, licences and
attribution are in [DATA.md](../DATA.md) — this file is the engineering view:
what is generated, in what layout, and how to rebuild it safely. The packaged
snapshots in the repo are what the build uses; rebuilding is optional, needs
several GB of scratch (`../scratch/data`), `scripts/requirements.txt`
(numpy, rasterio, osmium, shapely, opencv, …) and ImageMagick, and upstream
availability may have changed. Run scripts from the repo root, in a separate
working copy.

## Generated vs source

| Path | Kind | Produced by |
| --- | --- | --- |
| `src/`, `index.html`, `scripts/`, `tests/` | Source — edit freely | — |
| `public/data/**` (~216 MB) | **Generated — never hand-edit** | `scripts/*.py`, `scripts/roadClearance.mjs` |
| `public/materials/**` (~35 MB incl. `.ktx2` twins) | **Generated — never hand-edit** | `scripts/materials.py` (CC0 Poly Haven); two ImageGen shop atlases are committed artwork |
| `public/anton.ttf`, `opening.jpg`, `mark.svg`, `calcada.svg` | Committed assets | Manual (font OFL notice alongside) |
| `dist/` | Build output | `npm run build` |

Runtime code treats `public/data` as read-only and address-stable: renaming
a layer or changing a layout is a breaking change across `src/data.ts`,
workers and tests.

## Agent decision table: may I edit this?

| You want to… | Do this | Never do this |
| --- | --- | --- |
| Change how a layer is *interpreted* at runtime | Edit the consumer in `src/` (and its tests); keep the on-disk layout stable | Patch tile bytes to match new code |
| Fix wrong/missing map content | Follow the provenance hierarchy below: real data if it exists, extrapolation from real anchors if it doesn't, curated invention if neither works — implemented in the layer's `scripts/` producer (or a seeded runtime generator), then rerun coupled layers and the full test tiers | Hand-edit a `.bin`/`.webp`/JSON tile, even "just one value" — offsets, sort order and counts elsewhere assume producer output. Equally: leave a hole/void just because the source data has one |
| Add a new data layer | Producer script + consumer + layout row in this file + tile-count/index handling + tests, in one change | Drop files into `public/data/` with no producer; the next regeneration silently deletes or desyncs them |
| Replace a material texture | Replace the source, re-run `node scripts/encodeKtx2.mjs` for its `.ktx2` twin (flip is baked in), keep the filename stable | Ship a stale `.ktx2` beside a new original (visual bug), or rename textures casually (`src/physical.ts` references names) |
| Shrink the repo / clean up | Ask first; the snapshot is the product | Delete "unused-looking" tiles — index JSONs, workers and tests treat the snapshot as complete; only populated tiles exist |
| Debug a data-looking bug | Read producer + consumer, check counts/order/winding with the Node suites, probe in browser | Assume the data is wrong before ruling out consumer, streaming radius and caches (in-memory body LRU + service worker + `?v=` stamp) |

## Provenance in one paragraph

Terrain/buildings come from IPP (Instituto Pereira Passos) survey data
(CC BY 4.0; buildings 2013, terrain 2019), streets/places/shops from
OpenStreetMap (ODbL — derived files under `public/data` carry the same
terms), imagery/DEM context from Copernicus Sentinel (2024 imagery),
materials from Poly Haven (CC0) plus committed generated shop atlases.
On top of those sources, some content is extrapolated or curated
invention where the sources are missing/faulty/unmappable (see
"Procedural completion" above) — per-layer provenance must say which.
Full notices, per-layer sources and reuse terms: [DATA.md](../DATA.md).
Attribution (pause-menu footer + DATA.md) must survive every
regeneration and redistribution; do not strip notices to save bytes.

## Procedural completion: real > extrapolated > invented

This project is procedural over real data. Surveyed/mapped data is the
backbone, but it is incomplete, dated (buildings 2013, terrain 2019) and
sometimes simply wrong or unmappable. A hole in the data must not become
a hole in the city. When content is missing, faulty or absent, fill it
by the first rung that works:

1. **Real data.** Survey, OSM, imagery, official records — always wins
   when available and trustworthy. If two real sources disagree, prefer
   the newer/more local one and note the conflict.
2. **Extrapolation.** Derive from real anchors nearby: interpolate
   building heights/footprints from surveyed neighbours, extend a mapped
   alley network along terrain contours, infer lane counts/widths from
   road class and adjacent segments, estimate occupancy/density from
   imagery. The result should be *constrained* by the real data around
   it, not free-floating.
3. **Curated invention.** Where neither exists, make it up — deliberately
   and well. Favelas are the canonical case: dense, steep, largely
   unmapped at alley/building level, so generated becos, escadarias,
   lajes, water tanks, wiring and small commerce are not just acceptable,
   they are the only way the place reads as itself instead of a bald
   hillside. The same applies to interiors, rooftop clutter, signage,
   vegetation and any district the sources cover poorly.

Rules for rungs 2–3, so invention stays honest and Rio-realistic:

- **Plausible for that place.** Density, heights, materials, colours,
  street widths and commerce must match what that neighbourhood actually
  looks like (use the `references/` gradient photos and imagery as the
  bar). A favela is a neighbourhood with ordinary life — homes, bars,
  churches, football, commerce — not a crime diorama; never map
  skin/clothing quality/body type to district or income, in data or in
  generation parameters.
- **Seeded and deterministic.** Generation uses seeded RNG/hash from
  stable keys (tile, way id, decimetre position), never `Math.random` or
  wall clock, so streamed rebuilds and every visitor see the same city.
- **Labelled provenance.** Each layer (and, where the format allows,
  each record) states which rung produced it — surveyed / extrapolated /
  invented — in this file and DATA.md. Invented content is never
  described as surveyed, in docs, UI or API responses. Provenance also
  keeps licences clean: invention must not launder ODbL/CC-BY material
  into supposedly original data, and attribution for the real layers
  survives regardless.
- **Producer-owned.** Invention lives in the `scripts/` producer or a
  seeded runtime generator with tests — never as hand-edited tile bytes
  (see decision table). Regeneration must reproduce it byte-for-byte
  from the same inputs and seeds.
- **Validated like real data.** Generated content passes the same
  checks: rings/winding, collision sanity, no geometry in roads/water,
  counts/density within the range of comparable real districts, and a
  browser probe in the affected neighbourhood. If a real dataset later
  covers the area, it replaces the invention — rung 1 always reclaims
  its territory.

## Regeneration safety checklist

1. Work in a separate copy/worktree; keep the packaged snapshot intact
   until the new one passes tests — it is the only known-good dataset.
2. Expect several GB of scratch under `../scratch/data`, the Python
   packages in `scripts/requirements.txt`, and ImageMagick. Upstream
   archive URLs/extracts may have moved; respect download limits/terms.
3. Follow the rebuild order below exactly; later steps consume earlier
   outputs (supplemental layers key off route ids, clearance offsets
   reference unmodified survey words, canopy reads DTM + roads + imagery).
4. After regenerating: `npm test`, controls, districts, a browser probe
   in at least two neighbourhoods, and a diff summary of tile counts.
   Snapshot count checks in tests may need *deliberate* updating when
   switching datasets — update them in the same change and say why.
5. Ship data and code that interprets it together; the `?v=` version
   stamp (content hash via `asset()` in `src/data.ts`) prevents returning
   visitors mixing new code with cached old tiles — do not bypass it.
   Runtime reads also pass through a bounded in-memory cache in
   `src/data.ts` (in-flight de-duplication, 24 MiB LRU, 4 MiB/item;
   failures uncached) in front of the service-worker cache.

## Tile scheme

2 km tiles, 40 columns, NW world corner (−40000, −24000); column `i`, row
`j` → id `40j + i`, filename `i_j.bin` (`.webp` for colour). Only populated
tiles exist; index JSONs list them (`region.json`, `buildings.json`,
`streets.json`, `routes.json`, `trees.json`). Per-layer tile counts in the
current snapshot: land 672, color 672, trees 666, streets 642, routes 603,
buildings 348. Coordinates/units: see AGENTS.md cheat-sheet.

## Record layouts (runtime contracts)

All `.bin` payloads are gzip streams the app inflates itself
(`DecompressionStream`); JSON inside is UTF-8, compact separators.

| Layer | Layout |
| --- | --- |
| `land/i_j.bin` | Int16 LE, 401×401 @ 5 m, quarter-metres, horizontal deltas per row (decode cumulative within row). |
| `region.bin` / `horizon.bin` | Same encoding; 2001 cols @ 40 m (80×48 km) / 1101 cols @ 160 m (176×144 km context). |
| `buildings/i_j.bin` | Int16 LE records sorted by **decreasing surveyed height**. Record: ring count, base elevation, height, type (decimetres), then per ring: point count + local X/Z decimetre pairs. Outer rings CCW in X/Z. Workers early-exit by height band — sort order is load-bearing. |
| `routes/i_j.bin` | Gzip JSON `[routes, fixtures]`. Route row: `[id, name, class, lanes, oneway, width, structure, flat X/Z…]`; negative class = path; structure −1 tunnel / 1 bridge. Fixture: `[x, z, kind]`. |
| `streets/i_j.bin` | 2000×2000 uint8 distant-road mask (1 m/px), RedFormat texture. |
| `trees/i_j.bin` | 200×200 uint8 canopy candidates (10 m/px). |
| `color/i_j.webp`, `city.webp`, `surrounds.webp`, `chart.webp` | Satellite/land-cover imagery tiles + citywide/regional composites. |
| `decks.bin` | Gzip JSON: bridge id → `[width, first, last, layer, samples…]`, sample = `[station, height, …]` profile for the full way. |
| `ruas.bin` | Gzip JSON `[nodes, paths, spans, walks, posts]`. Nodes are X/Z/type. Paths hold a type, width or gauge and point pairs. A span stores the cable count and two [X, Z, tower height, ground height] tuples. Walks hold source ID, width, surface code and flat coordinates. Beach posts store a label, floor count and outline. |
| `frontages.bin` | Gzip JSON `[addresses, drives, sites]` in projected metres. Records are `[x,z,number]`, `[x,z,nextX,nextZ]` and `[OSM way ID,flat closed XZ ring]`. |
| `districts.bin` | Gzip JSON of OSM site anchors, sand spans and bus corridors. |
| `parking.bin` | Gzip JSON of OSM surface lots and candidate rows. |
| `destinations.bin` | Gzip JSON rows [name, x, z, category, bairro] for fast travel. |
| `fixtures.bin` | Gzip JSON rows [x, z, kind] for the paving worker. |
| `espacos.bin` | Gzip JSON facilities + sports courts (position/size/orientation/sport/surface). |
| `lojas.bin` | Gzip JSON shop rows `[x, z, name, category]` (ODbL). |
| `limites.bin` | Gzip JSON way-id → speed limit km/h. |
| `marina.json`, `places.json`, `bridges.json`, `portals.json`, `overlaps.json`, `deck-layers.json`, `clearance.json`, `shore.png` | Plain JSON/PNG sidecars: waterfront, search places, bridge/tunnel metadata, redundant-route exclusions, deck ordering, building clearance offsets (tile → Int16 word offsets into the *unmodified* survey tile), shoreline mask. |

Exact field semantics for decks/espacos/portals are defined by their
consumers (`src/decks.ts`, `src/espacos.ts`, `src/roads.ts`) and producers —
read both before changing a layout. (Unverified: no standalone schema files
exist; layouts above are as read from producer/consumer code.)

## Rebuild order

From README (canonical), grouped by dependency:

1. **Fetch sources:** `sources.py`, `region.py`, `lidar.py`, `survey.py`
   → `../scratch/data` (IPP DTM/buildings, OSM extracts, Sentinel-2, DEM).
2. **Masks/water/places:** `streets.py`, `pack.py`; then `land.py`,
   `beach.py`, `nav.py`, `canopy.py` in that order (terrain, imagery,
   vegetation). Shared helpers in `geodata.py`.
3. **Buildings:** `buildings.py` → `envelopes.py` (replaces full prisms with
   exposed roof polygons) → `check_rings.py` (validates/fixes rings).
4. **Routes/waterfront/materials:** `roads.py`, `marina.py`, `materials.py`.
5. **Supplemental OSM layers** (same extract, after new route tiles):
   `shops.py`, `publicSpaces.py`, `limits.py`, `overlaps.py`,
   `bridgeLayers.py`, `decks.py`, then `node scripts/roadClearance.mjs`.
6. Regenerate `scripts/streetscape.py` and the context layer as described in
   [DATA.md](../DATA.md). Run `python scripts/ruas.py "$RIO_DATA/rio.osm.pbf"`
   after the land tiles and streetscape controls are current. This combines the
   street and rail survey with terrain heights for tower spans. Rebuild it when
   changing any of those inputs.

Then rebuild and run the full test tiers (testing-deployment.md). Snapshot
count checks in tests may need deliberate updating when switching datasets.

## Coupled regenerations (change one, redo its dependents)

- **Building tiles change** → rerun `roadClearance.mjs` (offsets reference
  unmodified survey words), recheck Maracanã ring signature/fitted
  dimensions if the IPP survey changed, rerun ring tests.
- **Route tiles change** → rerun supplemental layers (shops, publicSpaces,
  limits, overlaps, bridgeLayers, decks) and `roadClearance.mjs`; deck
  profiles/portals/limits key off route ids.
- **OSM extract change** → routes + all supplemental layers + marina +
  places; expect name/lane coverage shifts west of the BBBike extract.
- **Terrain/imagery change** → land/color/trees/streets masks and canopy
  are coupled (canopy reads DTM + roads + imagery); decks/marina clearance
  sample terrain.
- **Materials change** → texture filenames are referenced by
  `src/physical.ts: surfaces()` and shaders.md registry; keep names stable.

## Licence pointer

IPP (CC BY 4.0), OpenStreetMap (ODbL — derived files in `public/data`
included), Copernicus Sentinel/DEM, Poly Haven CC0, plus library licences:
full notices and reuse terms in [DATA.md](../DATA.md). Keep attribution
visible (pause-menu footer + DATA.md) when distributing adaptations; do not
strip notices during regeneration.

## Public spaces and small water features

Run `RIO_DATA=/path/to/extract python scripts/pracas.py` from the repository
root with the same BBBike Rio extract used for roads (`rio.osm.pbf`), osmium,
pyproj and Shapely 2. This writes `public/data/pracas.bin`, gzip JSON sorted
by world position. Each row holds `[x, z, kind, osmId, ring?]` in local metres.
For `pool` and `fountain`, the optional flat XZ list is the open ring of a
closed way simplified within 0.14 m. The source excludes explicitly indoor,
covered and upper-level features. `play` comes from nodes or inset playground
ways. `banca` and `table` come from nodes. `garden`, `park` and `square`
are candidate points at least 1.75 m inside eligible ways, with multiple
points per way possible. The paving worker checks nearby geometry and terrain
before placing anything. This layer omits relation-only sites.

The building files retain their existing layout. Both workers pass the same
offset to the first ring count, tile id, profile and height in decimetres to
`src/typology.ts`. It uses the absolute outer ring area in square metres.
Profiles 14 and 15 distinguish Copacabana/Leme from Ipanema/Leblon.
Profile 15 reserves the last eight style values to leave the packed signed
16-bit material field enough room for the roof and offset bits.

## Praça Mauá and central landmarks

The inputs are the OSM elements listed in [DATA.md](../DATA.md) and the
existing IPP building cells 433, 473 and 513. No tile or image download is added.
To refresh the hand-fitted outlines, project WGS84 nodes to EPSG:31983,
subtract 660000 from easting and subtract northing from 7464000. Rotate
the offsets from each anchor into its local frame in `src/landmarkSites.ts`.
Keep the projected shape of the promenade and the basin edges together.
The pier uses one walking plane at 2.93 m to bridge the water and the
coarse terrain. The pedestrian-only guide strip never enters vehicle routing.

Both building geometry and street collisions skip matching survey records.
A signature stores the four record header words, first ring length and first
coordinate. On a survey refresh, unmatched records remain visible and
can overlap the model. Inspect the old and new outlines before updating the
signatures. Run `node --test tests/landmarks.mjs` to check the replacement
counts and walk the clearance samples. Inspect all twenty starts from the pause
menu in daylight and rain, including the transition between plaza and pier.

## Transient rendering data

Building worker `spans` are Int32 records of seven words. Each holds an
exclusive index end, minimum XYZ and maximum XYZ in tile-local decimetres.
City offsets X and Z to world decimetres once on receipt. Small batches
can have an empty span array. These records do not change the survey files.

The street worker scan-converts footprint rings with even-odd fill at
2.1875 m spacing, including courtyard holes, and uses eave or roof height
above the terrain datum. The probe stores quarter-metre elevation, high
byte first in RG, occupancy in B and chamfer clearance in A (four units
per orthogonal cell) in the first 256 rows. The next 256 store RGB diffuse transfer and square-root encoded local grade. The worker transfers both lighting textures and lamp
buffers. Avenue stages their GPU uploads and swaps them with the matching
street geometry. An aborted tile retains the previous fields. Both
textures use linear filtering, no mipmaps and increasing world Z down the
grid. See [shader details](shaders.md#building-variants-and-indirect-light).

## Blender exteriors

Open [the seven collections](../models/rio-coast.blend) in Blender 4.3.
The empty at each collection root is the projected survey anchor.
Edit the meshes under the empty, keeping the detail custom property, material
surface IDs and collection names. From the repository root run the second
command to pack saved edits. The first command **rebuilds** the scene
from the Python definitions, overwriting manual edits.

```sh
blender -b --factory-startup --python-exit-code 1 -P scripts/coast.py
blender -b models/rio-coast.blend --python-exit-code 1 -P scripts/coast.py -- export
```

The gzipped file at `public/data/coast.bin` starts with RIO1. In the order of
the coast array each collection contributes a base packet and a detail
packet. Each has two little-endian uint32 counts (vertices, indices), then
12 bytes per vertex (three signed int16 local centimetres, three sRGB bytes,
one shader kind, two UV bytes), then uint32 indices. The worker converts to
the same packet layout as the other landmarks. Match survey signatures to
the **processed** parcels, since clearance clipping may change ring lengths.

### Ground cover

Run `python scripts/groundcover.py ../scratch/data` after creating `surface.bin`
with `scripts/streets.py`. Keep the source Sentinel composite `PQ.tif` beside
it. The output under `public/data/groundcover/` is 60 gzip sheets of 8 km
each, numbered west to east and then north to south. Each contains 4,000
rows of 1,000 bytes, four two-metre samples per byte, low bits first.
Codes 0 through 3 denote no planting, lawn, rough cover and woodland.

The paving worker extracts a world-aligned 256 m window, rejects unsuitable
surfaces and sends 16 KiB to the renderer. The grass renderer places roots on
the active terrain triangles. If a sheet is unavailable, the existing terrain
material remains visible and the next street refresh can retry the sheet.

### Street frontages

Run `python scripts/frontages.py ../scratch/data/rio.osm.pbf` with osmium,
pyproj and Shapely 2. Place the IPP Limites de Bairros export (ArcGIS rings in
EPSG 31983) at `../scratch/bairros.json`. Use the street network extract. Keep
only one to four digit addresses. Check the direction of service ways before
projecting onto an eligible sidewalk. Construction panels follow simplified
closed ways. Run the districts suite after regeneration to check placement.

### District details

Run `python scripts/districts.py ../scratch/data/rio.osm.pbf` with osmium,
pyproj and shapely from the repository root. The script uses the same extract
and local coordinates as surface parking. Each row contains X, Z, category,
name and one category-specific value. The current extract has the following
candidates across the atlas, including the region around the city.

- 18,943 samples along tagged busways or lanes carry segment angles in radians.
  Overhead signs require a nearby road with matching direction and offset.
- 2,356 sand spans carry lengths in metres. They come from 5 m slices through
  selected southern beach polygons inset by 3 m. The worker also checks
  ground height, slope and conflicts with courts and other fixtures.
- 369 repair shops, 204 named malls, 84 markets, 27 waterfalls and 16 lifeguard
  sites carry approximate radii. Nodes have radius zero. Building matches
  use proximity, footprint size and neighborhood profile. The existing
  facilities layer also supplies courts, bike stations and lifeguard posts.

These are candidate locations. Workers reject unsuitable sites and generate
nearby detail with stable seeds. A waterfall point anchors the model and
the terrain grade determines its direction. Individual ledges, actors,
stalls, façades and plantings are artistic reconstructions. The
[neighborhood reference photos](../references/README.md) guide the
architectural details. The worker builds the models from geometry.

For comparison, these are some of the additional photographic sources.
No external imagery is fetched during play.

| Reference | Details studied |
| --- | --- |
| [Rua da Carioca](https://commons.wikimedia.org/wiki/File:Conjunto_da_Rua_da_Carioca_-_Rio_de_Janeiro_-_20220923161800.jpg) and [second view](https://commons.wikimedia.org/wiki/File:Conjunto_da_Rua_da_Carioca_-_Rio_de_Janeiro_-_20220923162500.jpg) | Arched openings, pale stone trim, parapets and cornices above the shopfronts |
| [Market by Diego Baravelli](https://commons.wikimedia.org/wiki/File:Mercado_by_Diego_Baravelli.jpg) | Covered stalls and goods displayed along the aisle |
| [Praia do Leme](https://commons.wikimedia.org/wiki/File:Praia_do_Leme_6.jpg) and [Arpoador](https://commons.wikimedia.org/wiki/File:Arpoador_RJ.jpg) | Distribution of umbrellas on the upper beach and open sand near the water |
| [Barra shopping complex](https://commons.wikimedia.org/wiki/File:NYCC.jpg) | Broad entrances and glazing |
| [Floresta da Tijuca](https://commons.wikimedia.org/wiki/File:Floresta_da_Tijuca_60.jpg) and [Estrada do Excelsior](https://commons.wikimedia.org/wiki/File:EstradaExcelsior.jpg) | Understory, exposed stone and plants around tree trunks |

### Surface parking

Run `python scripts/parking.py ../scratch/data/rio.osm.pbf` with osmium,
pyproj and Shapely 2. Each record contains the OSM area ID, centroid X and Z,
angle in radians, absolute XZ rings (outer then holes), rows, and a gravel
flag. Each row contains the start edge U, centre V, lane-facing side sign and
bay count in the centroid frame. The local U axis follows the longest mapped
aisle or lot axis. Bays measure 2.6 × 5.2 m. The paving worker removes spaces
at obstructed or steep sites before painting and adding collision bodies.

## Destinations and street fixtures

Run `python scripts/destinations.py /path/to/extract` from the repository root
with osmium, pyproj and Shapely 2. The input directory contains `rio.osm.pbf`
and its parent holds the IPP `bairros.json` Esri feature set in EPSG:31983.
The extractor selects named nodes and representative points inside closed
ways, suppresses same-name duplicates within 75 m and assigns a district.
The separate fixture index contains ten types of public nodes. At runtime
the builder samples clearance and grade across the footprint and can move
a point less than 3 m laterally out of a road. Signs and illustrated maps
do not supply navigation or transit schedules.

## GPS

Run `python scripts/gps.py /path/to/bairros.json` after rebuilding routes or
overlap exclusions. This uses the same Esri input as the destination directory.
The gzip payload in `gps.bin` starts with two little-endian uint32 counts.
Node pairs are signed decimetre coordinates. Each edge stores two uint32 node
indices. The high byte of the second stores tier + 2 and one-way bit 16.
UTF-8 street labels follow. District anchors in `bairros.json` are representative
points within IPP polygons. The interface loads these datasets on first map use.

## MetrôRio

Run these commands from the project root with osmium, pyproj, shapely, numpy and scipy installed. Use the BBBike Rio PBF matching the street data and build the city building tiles and clearance index first.

```sh
python scripts/metro.py /path/to/rio.osm.pbf
python scripts/metroPlan.py
node --test tests/metro.mjs
```

`src/metroNetwork.ts` contains projected station points, entrances, rail polylines and fractional endpoints for each leg's tunnel, open and bridge sections. Lines [1](https://www.openstreetmap.org/relation/285322) and [4](https://www.openstreetmap.org/relation/6432700) form a through service. Weekday [line 2](https://www.openstreetmap.org/relation/285324) serves Cidade Nova and shares Central do Brasil through Botafogo. The reverse direction uses the same alignment. The game has no separate weekend schedule or live feeds.

Access nodes are associated with the nearest station within 540 m. There are 103 such nodes and 11 stations with only an estimated entrance. The exit selector marks these estimates. The 114 approach poses in `scripts/metroAccess.json` use the same station and access order as the OSM data. They give the X, elevation, Z and heading of the top riser. A clearance search around each mapped node sampled street height, building footprints, objects and traffic lanes. Recheck those placements against changed street data and keep their order in sync when changing the extract.

`scripts/metroPlan.py` joins the stair runs to a shared mezzanine by routing around shaft openings and combining buffered paths. The generator samples the 5 m elevation lattice and fits vertical curves with level station approaches. `src/metroSurvey.ts` contains the resulting geometry. Terrain and pavement triangles are split along the openings before upload. The rail profiles extend the Joatinga tunnel liner to clear the hillside. Additional terrain cuts open the approaches to the tunnel mouths. The pedestrian uses the same flight pitch and floor boundaries as the meshes. Each six-car train follows the line in world space. The carriages, concourses and streets are children of the city scene, with a common camera and depth buffer.

Station depths, grades, circulation paths and architectural details are approximations. The 41 stations share an island platform design, with elevated structures on the northern section of Line 2, tiled older stations and contemporary finishes on the western extension. Real-world stations can have additional levels and side platforms.

Visual references included photos of [Nossa Senhora da Paz](https://commons.wikimedia.org/wiki/File:Acesso_A_da_estação_Nossa_Senhora_da_Paz_%28Ipanema%29_do_MetrôRio.jpg), [General Osório](https://commons.wikimedia.org/wiki/File:Metro_Rio_01_2013_5418.JPG), [Antero de Quental](https://commons.wikimedia.org/wiki/File:Estação_Antero_de_Quental_%2815-07-2016%29_03.jpg), [Cinelândia](https://commons.wikimedia.org/wiki/File:Metrô_Rio_-_Estação_Cinelândia.jpg), [Botafogo](https://commons.wikimedia.org/wiki/File:Metrô_Rio_-_Estação_Botafogo_02.jpg), [Cidade Nova](https://commons.wikimedia.org/wiki/File:Estação_Cidade_Nova_-_Rio_de_Janeiro%2C_Brasil.jpg) and [rolling stock](https://commons.wikimedia.org/wiki/File:946429-rj_metr-C3-B4_050215_4.jpg). The app renders original geometry and signage. No reference photos ship with the game.

## Neighbourhood services

The street worker reads the GPS destination catalogue and fits frontages to nearby measured building edges. For fuel stations, generate the open canopy matches after the clearance and parcel context steps. Use the same Rio PBF as for destinations, with osmium, pyproj and Shapely 2 installed.

```sh
node scripts/forecourtSurvey.mjs | python scripts/forecourts.py /path/to/rio.osm.pbf > src/fuelSurvey.ts
```

The source building must overlap a mapped roof. Both workers check the complete record before suppressing its solid shell. Audit the exclusion coordinates in the generator when changing surveys. Compact sites retain their shells and use a smaller pump cluster, wall-mounted equipment or a marker where there is room.
