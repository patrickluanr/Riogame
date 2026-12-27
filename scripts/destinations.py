"""Public destinations and street fixtures from the Rio OSM and IPP extracts."""

import gzip
import json
import math
import sys
from collections import Counter
from pathlib import Path

import osmium
from pyproj import Transformer
from shapely import Point, Polygon, STRtree

root = Path(sys.argv[1])
project = Transformer.from_crs(4326, 31983, always_xy=True)
districts = []
names = []
for f in json.loads((root.parent / "bairros.json").read_text())["features"]:
    shape = Polygon()
    for ring in f["geometry"]["rings"]:
        if len(ring) >= 4:
            shape = shape.symmetric_difference(Polygon(ring).buffer(0))
    districts.append(shape)
    names.append(f["attributes"]["nome"])
index = STRtree(districts)
places = []
fixtures = []
seen = {}
labels = {
    "tourism": {
        "museum": "Museu",
        "attraction": "Atração",
        "viewpoint": "Mirante",
        "gallery": "Galeria",
        "aquarium": "Aquário",
        "zoo": "Zoológico",
        "artwork": "Arte",
        "hotel": "Hotel",
        "hostel": "Hostel",
    },
    "historic": {
        "memorial": "Memorial",
        "monument": "Monumento",
        "fort": "Forte",
        "castle": "Castelo",
        "archaeological_site": "Sítio histórico",
        "ruins": "Ruínas",
    },
    "amenity": {
        "arts_centre": "Cultura",
        "library": "Biblioteca",
        "cinema": "Cinema",
        "theatre": "Teatro",
        "marketplace": "Mercado",
        "hospital": "Hospital",
        "clinic": "Clínica",
        "police": "Polícia",
        "fire_station": "Bombeiros",
        "bus_station": "Rodoviária",
        "ferry_terminal": "Barcas",
        "university": "Universidade",
        "college": "Faculdade",
        "place_of_worship": "Templo",
        "community_centre": "Centro comunitário",
        "school": "Escola",
        "fuel": "Posto",
        "post_office": "Correios",
    },
    "leisure": {
        "stadium": "Estádio",
        "sports_centre": "Esporte",
        "park": "Parque",
        "garden": "Jardim",
        "playground": "Parquinho",
        "marina": "Marina",
        "nature_reserve": "Reserva",
        "track": "Pista",
    },
    "railway": {"station": "Estação", "halt": "Estação", "tram_stop": "VLT"},
    "natural": {"beach": "Praia", "peak": "Pico", "waterfall": "Cachoeira"},
    "place": {"square": "Praça"},
    "shop": {"mall": "Shopping"},
    "highway": {"bus_stop": "Ônibus"},
}
objects = {
    "recycling": "recycle",
    "waste_disposal": "dumpster",
    "taxi": "taxi",
    "bicycle_repair_station": "repair",
    "vending_machine": "vending",
    "shower": "shower",
    "charging_station": "charger",
}


def xy(loc):
    x, y = project.transform(loc.lon, loc.lat)
    return round(x - 660000, 1), round(7464000 - y, 1)


def collect(obj, way):
    tags = obj.tags
    if not tags or tags.get("access") in ("private", "no"):
        return
    name = tags.get("name", "").strip()
    category = None
    if name:
        for key, options in labels.items():
            category = options.get(tags.get(key))
            if category:
                break
    kind = None
    if (
        not way
        and tags.get("indoor") != "yes"
        and tags.get("location") not in ("underground", "indoor")
        and tags.get("level", "0") == "0"
    ):
        kind = objects.get(tags.get("amenity"))
        if tags.get("tourism") == "information" and tags.get("information") in (
            "board",
            "map",
            "guidepost",
        ):
            kind = "info"
        if tags.get("man_made") == "surveillance" and tags.get("surveillance") == "public":
            kind = "camera"
        if tags.get("barrier") == "cycle_barrier":
            kind = "chicane"
    if not category and not kind:
        return
    if way:
        if not obj.is_closed() or len(obj.nodes) < 4 or not all(n.location.valid() for n in obj.nodes):
            return
        geo = Polygon([xy(n) for n in obj.nodes]).buffer(0)
        if geo.is_empty:
            return
        p = geo.representative_point()
        x, z = round(p.x, 1), round(p.y, 1)
    else:
        if not obj.location.valid():
            return
        x, z = xy(obj.location)
    matches = index.query(Point(660000 + x, 7464000 - z), predicate="within")
    if not len(matches):
        return
    if kind:
        fixtures.append([x, z, kind])
    if category:
        other = seen.setdefault(name.casefold(), [])
        if any(math.hypot(x - a, z - b) < 75 for a, b in other):
            return
        other.append((x, z))
        places.append([name, x, z, category, names[int(matches[0])]])


class Extract(osmium.SimpleHandler):
    def node(self, n):
        collect(n, False)

    def way(self, w):
        if w.tags.get("name"):
            collect(w, True)


Extract().apply_file(str(root / "rio.osm.pbf"), locations=True)
for file, records in [("destinations", places), ("fixtures", fixtures)]:
    records.sort()
    output = json.dumps(records, ensure_ascii=False, separators=(",", ":")).encode()
    Path("public/data/" + file + ".bin").write_bytes(gzip.compress(output, mtime=0))
    print(file, len(records), Counter(row[3 if file == "destinations" else 2] for row in records))
