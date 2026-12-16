# Rio map data and attribution

## Prefeitura da Cidade do Rio de Janeiro, Instituto Pereira Passos

- [Modelo Digital de Terreno](https://www.arcgis.com/home/item.html?id=4dd8af31ff8f4486802613a8d1a22f33), 2019 LiDAR resampled by IPP to a 5 m pixel size. Licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Reprojected, feathered into regional data, clipped along mapped shorelines, quantized to quarter meters and meshed at runtime.
- [Edificações (2013)](https://www.arcgis.com/home/item.html?id=124f1607b57d4292af5c0dfc2ff8572c), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). 2,295,829 source records. The source filter retained 2,127,769 measured polygon records, including multiple roof elevations and roof equipment on the same building. Heights use BASE + ALTURA. The conversion filters by type and measured height, projects into decimeters and partitions the result into tiles. A spatial overlap pass found 733,865 intersecting pairs and cut the lower roofs along the edges of higher parts. This removed 19,340 covered parts. After splitting and checking collapsed rings, the render dataset contains 2,280,409 roof polygons. Several polygons can belong to one building. Short wall extensions cover differences between the terrain and building surveys. See scripts/buildings.py, scripts/envelopes.py and scripts/check_rings.py.

## OpenStreetMap

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). OSM coverage and classification vary.

- Centerlines, names, land cover, parks and water via [OpenFreeMap](https://openfreemap.org/) and [OpenMapTiles](https://openmaptiles.org/), tile archive 20261122_124456_pt, zoom 14.
- Additional route attributes and street fixtures from the [BBBike Rio de Janeiro OSM extract](https://download.bbbike.org/osm/bbbike/RiodeJaneiro/) downloaded December 2026. West of this extract the route layer uses OpenMapTiles, so lane counts and names are less complete. Some ways are represented in adjacent cells, split at map tile edges or clipped.
- scripts/shops.py extracts 7,363 named shop and amenity nodes from the same BBBike extract. public/data/lojas.bin is gzip-compressed ODbL JSON containing projected X and Z, display name and category. Placement on individual walls, color palettes, lettering and street vendors are illustrative. Names and trademarks belong to their respective owners.
- scripts/marina.py uses the BBBike extract and mapped shoreline to produce 305 merged pier, jetty, quay and breakwater polygons and 37 mapped mooring points. It also samples bright areas in the modified 5 August 2024 Sentinel-2 data near marinas or inside mapped anchorages. The 533 boat models are illustrative. The classification cannot establish vessel identity, type, heading or current position. Placement includes clearance tests against the shoreline, terrain, transport structures, docks and other models.
- scripts/overlaps.py removes 9,919 redundant or degenerate fallback records via overlaps.json. scripts/bridgeLayers.py extracts vertical ordering into deck-layers.json. scripts/decks.py uses this ordering and the terrain grid to generate decks.bin for 2,956 connected or freestanding bridge ways. Profiles and 1,964 pier locations are estimates. Screening excludes nearby road corridors and other decks from proposed support locations.
- scripts/publicSpaces.py derives espacos.bin from the BBBike extract. It contains 4,383 facility and vegetation points, including 106 imperial palms, and 2,217 near-rectangular sports surfaces. Sport, position, size, orientation and mapped surface guide rendering. The game omits objects that fail local slope or clearance tests. Station names may come from the nearest subway station. Bike counts, gym equipment, signs and furnishings are illustrative. The Maracanã reconstruction combines the OSM pitch and IPP building outline.
- scripts/limits.py reads 7,827 explicit numeric highway limits into limites.bin. Speed signs use the mapped number with procedural spacing and positioning. Simulated conditions and map details are unsuitable for real-world navigation.
- OSM-derived files in public/data, including the routes, streets, places, bridges, marina.json and map masks, are supplied under ODbL. The original transformations are in scripts/streets.py, scripts/roads.py, scripts/pack.py, scripts/beach.py, scripts/nav.py and scripts/land.py. Keep the notices visible and comply with attribution and database sharing requirements when distributing adaptations.

## Copernicus

Contains modified Copernicus Sentinel data 2024. The [Sentinel-2 L2A](https://registry.opendata.aws/sentinel-2-l2a-cogs/) true-color imagery from 5 August 2024 was resampled, graded and combined with land-cover information. Canopy cells are a heuristic classification of pixels. See the [Copernicus Sentinel legal notice](https://dataspace.copernicus.eu/terms-and-conditions).

Regional terrain uses [Copernicus DEM GLO-30](https://registry.opendata.aws/copernicus-dem/) outside the municipal survey. © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA. All rights reserved. [Product license](https://spacedata.copernicus.eu/collections/copernicus-digital-elevation-model). Elevation data was reprojected, resampled and tiled for rendering. This is a surface model, so trees and structures may affect the sampled height.

## Materials and code

[Poly Haven](https://polyhaven.com/license) public-domain materials and sky, CC0. Source asset names are in scripts/materials.py. They include Kloofendal 48d Partly Cloudy PureSky, asphalt_04, coast_sand_01, dark_rock_02, grass_ground, concrete_wall_004, concrete_pavement_02, bark_brown_01, clay_roof_tiles_02, concrete_tile_facade, brick_wall_006, tree_small_02. These textures provide surface detail. Generic storefronts, facade interiors, roof details, foliage, pedestrians and vehicles were modeled for this application. The street sign text uses mapped way names. Signal phases, road surface markings, lighting and weather are illustrative.

Two ImageGen atlases in public/materials, shop-interiors.png and shop-specialists.png, provide 32 synthetic storefront scenes. Business categories select the imagery. They illustrate common store types and do not document the actual premises.

The application uses Three.js, Earcut, Delatin, proj4js, Inter and Lucide. Their licenses remain with their respective authors. No proprietary game assets are included.

## Road clearance and terrain fitting

Run `node scripts/roadClearance.mjs` after rebuilding either the building or route tiles. The derived ODbL clearance.json file lists 12,824 small roof records by tile and signed 16-bit word offset. The client skips them when the center and at least half the inward outline samples fall in a surface carriageway. This heuristic can hide real roadside structures. The original survey remains unchanged. The roadbed follows a locally adjusted elevation grid. Tunnel alignments come from road records. Tunnel grades, lining and lighting are approximations based on their endpoints.
