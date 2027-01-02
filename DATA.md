# Rio map data and attribution

## Prefeitura da Cidade do Rio de Janeiro, Instituto Pereira Passos

- [Modelo Digital de Terreno](https://www.arcgis.com/home/item.html?id=4dd8af31ff8f4486802613a8d1a22f33), 2019 LiDAR resampled by IPP to a 5 m pixel size. Licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Reprojected, feathered into regional data, clipped along mapped shorelines, quantized to quarter meters and meshed at runtime.
- [Edificações (2013)](https://www.arcgis.com/home/item.html?id=124f1607b57d4292af5c0dfc2ff8572c), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). 2,295,829 source records. The source filter retained 2,127,769 measured polygon records, including multiple roof elevations and roof equipment on the same building. Heights use BASE + ALTURA. The conversion filters by type and measured height, projects into decimeters and partitions the result into tiles. A spatial overlap pass found 733,865 intersecting pairs and cut the lower roofs along the edges of higher parts. This removed 19,340 covered parts. After splitting and checking collapsed rings, the render dataset contains 2,280,409 roof polygons. Several polygons can belong to one building. Short wall extensions cover differences between the terrain and building surveys. See scripts/buildings.py, scripts/envelopes.py and scripts/check_rings.py.

## OpenStreetMap

- Ground vegetation in `public/data/groundcover/` combines the two-metre raster of OpenFreeMap/OpenMapTiles land cover with the Sentinel-2 composite described below. Park polygons require a vegetation signal. Brightness and colour estimate the distinction between open lawns, rough grass and woodland. This classification is approximate. Individual blades, additional crowns, understory plants, leaves and litter are decorative. Litter placement does not describe observed sanitation conditions.

- Street plates use IPP Limites de Bairros polygons and OSM addresses on 2,747 named streets plus postal codes on 749 ways in `frontages.bin`. Numbers show nearby same-side samples, not official block limits. Lettering and brackets are original interpretations of [this Copacabana street plate](https://commons.wikimedia.org/wiki/File:Placa_Nossa_Senhora_de_Copacabana.jpg). No photograph is bundled.
- `public/data/frontages.bin` derives 18,312 numeric address samples, 2,200 driveway endpoints and 242 construction polygons from the BBBike Rio extract, © OpenStreetMap contributors under the [ODbL](https://www.openstreetmap.org/copyright). A sample can be a mapped node or a representative point inside a numbered building. These are candidates. The worker checks geometry before placing a plaque, ramp or fence. Address matches are approximate and work sites reflect the extract date. Vehicle registrations, utility fittings, crash barriers and road repairs are decorative.
- `public/data/districts.bin` derives beach cross sections, bus corridor samples and sites of mapped markets, malls, mechanics, lifeguards and waterfalls from the BBBike Rio extract, © OpenStreetMap contributors under the [ODbL](https://www.openstreetmap.org/copyright). See the [extraction and placement notes](docs/data-pipeline.md#district-details).
- `public/data/parking.bin` derives 2,050 surface parking polygons from the BBBike Rio extract, © OpenStreetMap contributors under the [ODbL](https://www.openstreetmap.org/copyright). The generator excludes structures and covered lots, preserves holes, and reserves mapped driveways and aisles. Bay dimensions, row placement, cars, occupancy, sidewalk finishes and furniture are illustrative. An unspecified parking type is treated as surface parking unless other tags indicate otherwise.

- The landmark frames and simplified outlines in `src/landmarkSites.ts` use © OpenStreetMap contributors via BBBike under the [ODbL](https://www.openstreetmap.org/copyright). The museum and pier use ways 372720167 and 316897830. Pool references are 426492362, 426492363, 497246575, 749805977 and 749805978. The monument uses node 3896708585 and way 749805976. The MAR buildings use ways 49657400 and 49657406, A Noite uses 169404587, the wheel uses 1050242513 and the cathedral uses 30621926. The civic models use Candelária (way 30839484), Theatro Municipal (107748847), Petrobras headquarters (30988647), Palácio do Catete (30789236), Palácio Gustavo Capanema (1229028209), Biblioteca Nacional (1229035013) and Palácio Tiradentes (30838675). IPP roof records inform the massing. Ornament, landscaping, materials, windows and collision envelopes are approximations. Nearby bench nodes guide plaza seating where clearance permits.
- Architectural references include [Calatrava](https://calatrava.com/projects/museu-do-amanha-rio-de-janeiro.html), [Museu de Arte do Rio](https://museudeartedorio.org.br/o-mar/o-museu/) and [Yup Star](https://www.yupstar.com.br/). Original procedural models approximate elevations, façades, structural details, the rear water surface under the canopy, the sculpture, plantings, furnishings and wheel motion. No reference photos are bundled. Newer footprints replace selected older IPP volumes locally.

- `public/data/destinations.bin` and `public/data/fixtures.bin` use © OpenStreetMap contributors via the BBBike Rio extract under the [ODbL](https://www.openstreetmap.org/copyright). IPP Limites de Bairros (credited below) supplies district labels and the municipal clip. There are 7,506 named destinations and 424 candidate street fixtures. A destination is a search point, sometimes an interior point of a mapped polygon. It does not imply an individually modelled building or a verified entrance. Local clearance can shift or omit fixtures. The models, lettering and diagrams are illustrative.
- `public/data/pracas.bin` uses © OpenStreetMap contributors via BBBike under the [ODbL](https://www.openstreetmap.org/copyright). It includes mapped newsagent and picnic table nodes, playground sites and simplified pool and fountain outlines. Public park, square and garden boundaries constrain candidate positions. The game models the planting, equipment and furniture procedurally and skips sites that fail local clearance tests. Building finishes are interpretations of neighborhood references applied to the existing parcel geometry.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). OSM coverage and classification vary.

- Centerlines, names, land cover, parks and water via [OpenFreeMap](https://openfreemap.org/) and [OpenMapTiles](https://openmaptiles.org/), tile archive 20261122_124456_pt, zoom 14.
- Additional route attributes and street fixtures from the [BBBike Rio de Janeiro OSM extract](https://download.bbbike.org/osm/bbbike/RiodeJaneiro/) downloaded December 2026. West of this extract the route layer uses OpenMapTiles, so lane counts and names are less complete. Some ways are represented in adjacent cells, split at map tile edges or clipped.
- scripts/shops.py extracts 7,363 named shop and amenity nodes from the same BBBike extract. public/data/lojas.bin is gzip-compressed ODbL JSON containing projected X and Z, display name and category. Placement on individual walls, color palettes, lettering and street vendors are illustrative. Names and trademarks belong to their respective owners.
- scripts/marina.py uses the BBBike extract and mapped shoreline to produce 305 merged pier, jetty, quay and breakwater polygons and 37 mapped mooring points. It also samples bright areas in the modified 5 August 2024 Sentinel-2 data near marinas or inside mapped anchorages. The 533 boat models are illustrative. The classification cannot establish vessel identity, type, heading or current position. Placement includes clearance tests against the shoreline, terrain, transport structures, docks and other models.
- scripts/overlaps.py removes 9,919 redundant or degenerate fallback records via overlaps.json. scripts/bridgeLayers.py extracts vertical ordering into deck-layers.json. scripts/decks.py uses this ordering and the terrain grid to generate decks.bin for 2,956 connected or freestanding bridge ways. Profiles and 2,214 pier locations are estimates. Screening excludes nearby road corridors and other decks from proposed support locations. Low spans over dry ground follow the local terrain more closely. Water and crossings impose separate height constraints. The 109 tunnel ways in portals.json use profiles tied to the connected surface roads, with 193 adjusted endpoint elevations. These heights are estimates.
- scripts/publicSpaces.py derives espacos.bin from the BBBike extract. It contains 4,383 facility and vegetation points, including 106 imperial palms, and 2,217 near-rectangular sports surfaces. Sport, position, size, orientation and mapped surface guide rendering. The game omits objects that fail local slope or clearance tests. Station names may come from the nearest subway station. Bike counts, gym equipment, signs and furnishings are illustrative. The Maracanã reconstruction combines the OSM pitch and IPP building outline.
- scripts/limits.py reads 7,827 explicit numeric highway limits into limites.bin. Speed signs use the mapped number with procedural spacing and positioning. Simulated conditions and map details are unsuitable for real-world navigation.
- OSM-derived files in public/data, including the routes, streets, places, bridges, marina.json and map masks, are supplied under ODbL. The original transformations are in scripts/streets.py, scripts/roads.py, scripts/pack.py, scripts/beach.py, scripts/nav.py and scripts/land.py. Keep the notices visible and comply with attribution and database sharing requirements when distributing adaptations.

## Copernicus

Contains modified Copernicus Sentinel data 2024. The [Sentinel-2 L2A](https://registry.opendata.aws/sentinel-2-l2a-cogs/) true-color imagery from 5 August 2024 was resampled, graded and combined with land-cover information. Canopy cells are a heuristic classification of pixels. See the [Copernicus Sentinel legal notice](https://dataspace.copernicus.eu/terms-and-conditions).

Regional terrain uses [Copernicus DEM GLO-30](https://registry.opendata.aws/copernicus-dem/) outside the municipal survey. © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA. All rights reserved. [Product license](https://spacedata.copernicus.eu/collections/copernicus-digital-elevation-model). Elevation data was reprojected, resampled and tiled for rendering. This is a surface model, so trees and structures may affect the sampled height.

## Materials and code

[Poly Haven](https://polyhaven.com/license) public-domain materials and sky, CC0. Source asset names are in scripts/materials.py. They include Kloofendal 48d Partly Cloudy PureSky, asphalt_04, coast_sand_01, dark_rock_02, grass_ground, concrete_wall_004, concrete_pavement_02, bark_brown_01, clay_roof_tiles_02, concrete_tile_facade, brick_wall_006, tree_small_02. The ten opaque surfaces also use Poly Haven OpenGL normals, roughness and ambient occlusion. Run `python scripts/surface_maps.py` with Pillow and NumPy, then `node scripts/encodeKtx2.mjs --force surface` to regenerate the lossless WebP and UASTC atlas. Generic storefronts, facade interiors, roof details, foliage, pedestrians and vehicles were modeled for this application. The street sign text uses mapped way names. Signal phases, road surface markings, lighting and weather are illustrative.

Four ImageGen atlases in public/materials provide synthetic interior views. shop-interiors.png and shop-specialists.png cover 32 storefront categories. lojas-alt.webp supplies 16 alternate shop scenes and apartamentos.webp adds 16 residential, school, lobby and office scenes. The two WebP files were encoded at quality 95 from generated 4 × 4 sheets. Room contents, finishes, decorative screens, blinds, AC units and wall paintings are illustrative. Actual premises may differ.

The application uses Three.js, Earcut, Delatin, proj4js, Inter and Lucide. Their licenses remain with their respective authors. No proprietary game assets are included.

## Road clearance and terrain fitting

Run `node scripts/roadClearance.mjs` after rebuilding either the building or route tiles. The derived ODbL clearance.json file lists 12,824 small roof records by tile and signed 16-bit word offset. The client skips them when the center and at least half the inward outline samples fall in a surface carriageway. This heuristic can hide real roadside structures. The original survey remains unchanged. The roadbed follows a locally adjusted elevation grid. Tunnel alignments come from road records. Tunnel grades, lining and lighting are approximations based on their endpoints.

## Neighborhoods, buildings and traffic

The added municipal inputs are [Limites de Bairros](https://www.arcgis.com/home/item.html?id=dc94b29fc3594a5bb4d297bee0c9a3f2) (167 bairros) and [SABREN Limites de Favelas, 2022](https://www.arcgis.com/home/item.html?id=211856b90ba64e3fb6fc0941f5dbda47) (1,072 boundaries), Prefeitura da Cidade do Rio de Janeiro, Instituto Pereira Passos, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The preparation script requests SIRGAS 2000 / UTM 23S polygons and assigns each exposed roof an interior point. It uses the enclosing district and SABREN area, shape, footprint area, height and selected OpenStreetMap building tags. The 16 visual profiles group similar buildings. Copacabana and Leme use profile 14 and Ipanema and Leblon use profile 15 where the more specific parcel and favela classifications do not apply. Balcony screens, exposed masonry, plants and other finishes are procedural interpretations. A district can contain several profiles. Bounds and uses from different years can disagree.

Architectural references include RioOnWatch reporting on [rooftop lajes](https://rioonwatch.org/?p=6620), [Rocinha and São Conrado](https://rioonwatch.org/?p=57417), [water storage in Rocinha](https://rioonwatch.org/?p=77113), [adapted housing in Cidade de Deus](https://rioonwatch.org/?p=14308) and [the Shangri-lá cooperative in Taquara](https://rioonwatch.org/?p=76699). The game includes no photographs from these articles. Individual materials, pitched roofs, cisterns, additions, shutters, ventilation blocks and planted species are artistic interpretations. A location within an official boundary does not establish the appearance of a specific building.

The supplementary OpenStreetMap-derived data in `public/data/streetscape.bin` and `public/data/context` are distributed under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), with the municipal attribution above. The streetscape file associates 9,161 route IDs with surface, sidewalk, parking or traffic information. It contains 760 stops, 188 yields, 5,586 traffic calming points, 70 mini-roundabouts and 362 camera locations. One mapped node may serve more than one approach. Signs are illustrative and use an estimated offset from their associated road. Curve, grade and crossing warnings are generated from local geometry or nearby facilities. This game is unsuitable for real navigation.

After the initial clearance pass, the preprocessing step checks 2,267,585 exposed roof records against the rendered at-grade roads of tier 1 and up, including junction curves. It trims 135,925 records, omits 14,850 records with insufficient remaining area and retains 2,253,110 parts after splits. A 16 cm clearance accounts for the 10 cm storage grid. This resolves conflicts between survey years and estimated carriageway widths. It can also remove legitimate overhangs or roadside structures. Bridges, tunnels and service lanes are excluded from automatic subtraction. An unchanged source tile plus its compact context tile produce the same shapes for drawing and collisions.

### Power, rail and local streets

The supplementary survey in `public/data/ruas.bin` comes from the same BBBike
[OpenStreetMap](https://www.openstreetmap.org/copyright) extract, © OpenStreetMap
contributors, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
The snapshot covers the working map rectangle. Counts refer to records before
runtime distance, safety and overlap filters.

- 11,485 additional outdoor footways and 2,649 stairways fill gaps in the driving graph. Tread sizes follow estimated terrain heights.
- The same file carries 735 crossing exceptions keyed to the route grid. The worker reads mapped exclusions for markings, tactile pads, lowered kerbs and pedestrian crossings. Seven supplementary paths carry positive tactile tags. Mapped surface classes include asphalt, concrete, pavers, setts and unsealed paths.
- Sidewalk widths are estimates. Repeated nearby building fronts can widen the walking surface on one side of a street. The beach walks on OSM ways 962063464 and 962063447 use an estimated 5.4 m where the source lacks a width. Mosaics, planting beds, drains, lids, stains and repairs are illustrative. See the [photographic references](references/README.md#street-surfaces).
- 2,459 street lamps, 242 bollards, 48 postboxes and 114 additional stop or yield points supplement the street furniture layer. School, rail, hospital, parking and bus markers inform sign placement. Signs at unsigned intersections are estimates. Neither sign positions nor implied traffic rules are navigation data.
- 265 pole points, six local distribution ways and 2,659 screened high-voltage spans inform the electrical network. Lower-voltage coverage is sparse. The game estimates additional spans along low-rise blocks, service drops, crossarms, clearance, equipment and heights. It does not map household connections.
- Surface rail includes VLT Carioca, Santa Teresa, Corcovado and suburban rail. Mapping distinguishes gauge and electrification. Yards, tunnels and raised railway sections are excluded. Track materials, supports and overhead lines are illustrative.
- Numbered beach facilities use the municipal roofs where available. In their absence, nine mapped outlines are candidates for infill, subject to clearance checks. Signage, flags, facade finishes and rooftop equipment are modeled details.

### Regeneration

Use Node 24 and the Python dependencies in `scripts/requirements.txt`. After rebuilding the source road, speed, overlap and building datasets, run the following from the project root. Set RIO_DATA to the directory containing the original BBBike extract named rio.osm.pbf. Its default is ../scratch/data. The parent of that directory caches bairros.json and favelas.json. Preserve both files to repeat the same boundary snapshot.

```sh
python scripts/streetscape.py
python scripts/ruas.py "$RIO_DATA/rio.osm.pbf"
node scripts/roadClearance.mjs
python scripts/context.py
```

The context script runs `scripts/carriageways.mjs` to get the same smoothed and joined edges as the game. Context words are little-endian signed 16-bit integers in the filtered parcel order. A nonnegative marker is a profile ID. A negative marker encodes minus one minus the profile ID and is followed by a word count and replacement records. Zero replacement words remove the old record. Regenerate context together with changes to road widths, corner geometry or building records.

## Coastal and hillside landmarks

The seven exterior models in [the Blender scene](models/rio-coast.blend)
use IPP survey shells for building placement and scale and the local BBBike
extract (© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright),
ODbL) for site boundaries and alignment. Reference ways include 1589892514
and 1041128655 (Copacabana Palace and pool), 40941193 and 70601800
(Ilha Fiscal), 1028750379 (MAM), 371926003 (fort), 297278870 and
1444818403 (Hotel Nacional), 30626207 (Glória) and 30086317 (Guanabara).

The forms, colours and rooflines were interpreted from the photographs on
[Copacabana Palace](https://pt.wikipedia.org/wiki/Copacabana_Palace),
[Ilha Fiscal](https://pt.wikipedia.org/wiki/Ilha_Fiscal),
[MAM Rio](https://pt.wikipedia.org/wiki/Museu_de_Arte_Moderna_do_Rio_de_Janeiro),
[Forte de Copacabana](https://pt.wikipedia.org/wiki/Forte_de_Copacabana),
[Hotel Nacional](https://en.wikipedia.org/wiki/Hotel_Nacional_Rio),
[Glória](https://pt.wikipedia.org/wiki/Igreja_de_Nossa_Senhora_da_Glória_do_Outeiro)
and [Palácio Guanabara](https://pt.wikipedia.org/wiki/Palácio_Guanabara).
No photographs are distributed. Secondary structures, stairs, gardens,
roof equipment, armaments, water features and architectural ornament are
approximate reconstructions. The models cover exteriors and selected
adjacent grounds. Nearby blocks and streets retain the city data.

The GPS graph in `public/data/gps.bin` derives from the same OpenStreetMap
road tiles via BBBike and OpenFreeMap, © OpenStreetMap contributors under
the [ODbL](https://www.openstreetmap.org/copyright). District labels in
`public/data/bairros.json` use IPP Limites de Bairros. The routes are for
gameplay and omit live closures and turn restrictions.

## MetrôRio

`src/metroNetwork.ts` derives from © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) via the BBBike Rio extract, under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). It includes relations 285322, 6432700 and 285324, rail geometry, stations and access nodes. Eleven estimated access points are marked `inferred`. The approach poses in `scripts/metroAccess.json` and the generated station plans and rail profiles in `src/metroSurvey.ts` use these alignments and the Prefeitura / IPP height and building data credited above. See [MetrôRio data notes](docs/data-pipeline.md#metrôrio) for derivation and limits.

The fuel roof matches in `src/fuelSurvey.ts` combine the IPP building survey with © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) via BBBike Rio (ODbL). Brand text uses mapped names. Equipment, frontage designs and displayed prices are illustrative. Visual references include [Agência Brasil's Rio fuel coverage](https://agenciabrasil.ebc.com.br/tags/gasolina) and [an ALE station in Belford Roxo](https://commons.wikimedia.org/wiki/File:Posto_ALE_em_Belford_Roxo.jpg). No reference photos are bundled.
