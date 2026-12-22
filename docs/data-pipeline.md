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
| Fix wrong/missing map content | Regenerate the layer with its `scripts/` producer, then rerun coupled layers (below) and the full test tiers | Hand-edit a `.bin`/`.webp`/JSON tile, even "just one value" — offsets, sort order and counts elsewhere assume producer output |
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
Full notices, per-layer sources and reuse terms: [DATA.md](../DATA.md).
Attribution (pause-menu footer + DATA.md) must survive every
regeneration and redistribution; do not strip notices to save bytes.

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
