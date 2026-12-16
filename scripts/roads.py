"""Build the drivable vector layer. OSM via BBBike in the east, OpenFreeMap to the west."""

from geodata import *
import osmium, mercantile, json, collections, gzip, math, requests
from mapbox_vector_tile.decoder import TileData

src = root / "rio.osm.pbf"
if not src.exists():
    r = requests.get(
        "https://download.bbbike.org/osm/bbbike/RiodeJaneiro/RiodeJaneiro.osm.pbf", timeout=120
    )
    r.raise_for_status()
    src.write_bytes(r.content)
tr = Transformer.from_crs(4326, 31983, always_xy=True)
tm = Transformer.from_crs(3857, 31983, always_xy=True)
cellsData = collections.defaultdict(lambda: [[], []])


def idx(x, z):
    return int(math.floor((x + 40000) / 2000)) + 40 * int(math.floor((z + 24000) / 2000))


ways = {
    "motorway": 6,
    "trunk": 5,
    "primary": 4,
    "secondary": 3,
    "tertiary": 2,
    "residential": 1,
    "street": 1,
    "unclassified": 1,
    "minor": 1,
    "living_street": 1,
    "service": 0,
    "cycleway": -1,
    "footway": -2,
    "pedestrian": -2,
}


def push(uid, name, typ, lanes, one, span, kind, coords):
    if not coords or len(coords) < 4:
        return
    row = [uid, name, typ, lanes, one, span, kind, coords]
    for c in {idx(x, z) for x, z in zip(coords[::2], coords[1::2])}:
        if 0 <= c < 960:
            cellsData[c][0].append(row)


class Handler(osmium.SimpleHandler):
    def node(self, n):
        key = n.tags.get("highway", "")
        if key not in ["crossing", "traffic_signals", "bus_stop"]:
            if n.tags.get("natural", "") != "tree":
                return
            key = "tree"
        x, z = project(*tr.transform(n.lon, n.lat))
        if abs(x) < 40000 and abs(z) < 24000:
            cellsData[idx(x, z)][1].append(
                [
                    round(x, 1),
                    round(z, 1),
                    {"crossing": 1, "traffic_signals": 2, "bus_stop": 3, "tree": 4}[key],
                ]
            )

    def way(self, w):
        path = w.tags.get("highway", "")
        if not path or len(w.nodes) < 2:
            return
        base = path.split("_link")[0]
        if base not in ways or w.tags.get("area") == "yes":
            return
        name = w.tags.get("name", "")
        if base == "footway" and not name:
            return
        if w.tags.get("service") in ("driveway", "parking_aisle"):
            return
        typ = ways[base]
        one = w.tags.get("oneway", "") in ("yes", "1", "true", "-1") or base == "motorway"
        try:
            lanes = int(w.tags.get("lanes", "0").split(";")[0])
        except:
            lanes = 0
        if not lanes:
            lanes = (
                1
                if path.endswith("link") or typ <= 0
                else (3 if typ >= 5 else 2 if not one or typ >= 3 else 1)
            )
        try:
            span = round(float(w.tags.get("width", "0").split(" ")[0]), 1)
        except:
            span = 0
        kind = (
            1 if w.tags.get("bridge", "no") != "no" else -1 if w.tags.get("tunnel", "no") != "no" else 0
        )
        coords = []
        for n in w.nodes:
            if not n.location.valid():
                continue
            x, z = project(*tr.transform(n.lon, n.lat))
            if abs(x) > 40000 or abs(z) > 24000:
                continue
            coords.extend([round(x, 1), round(z, 1)])
        if w.tags.get("oneway") == "-1":
            coords = [v for i in range(len(coords) - 2, -1, -2) for v in coords[i : i + 2]]
        push(w.id, name, typ, min(lanes, 6), int(one), span, kind, coords)


Handler().apply_file(str(src), locations=True)
print("Eastern roads loaded", len(cellsData), flush=True)
seq = 0
for f in sorted((root / "osm").glob("*.pbf")):
    x, y = map(int, f.stem.split("-"))
    if x > 6210 or not f.stat().st_size:
        continue
    t = mercantile.xy_bounds(x, y, 14)
    d = TileData(f.read_bytes())
    for layer in d.tile.layers:
        if layer.name != "transportation":
            continue
        for ft in layer.features:
            if ft.type != 2:
                continue
            props = {
                layer.keys[k]: d.parse_value(layer.values[v])
                for k, v in zip(ft.tags[::2], ft.tags[1::2])
            }
            key = props.get("class")
            if key not in ways:
                continue
            typ = ways[key]
            one = 1 if props.get("oneway") else 0
            g = d.parse_geometry(ft.geometry, ft.type, 4096, False, None)
            for line in ([g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]):
                xy = np.array(line) * (t.right - t.left) / 4096 + [t.left, t.bottom]
                xs, zs = project(*tm.transform(*xy.T))
                coords = []
                for xx, zz in zip(xs, zs):
                    if xx < -40000 or xx > 4700 or abs(zz) > 24000:
                        continue
                    coords.extend([round(float(xx), 1), round(float(zz), 1)])
                seq += 1
                push(
                    -seq,
                    "",
                    typ,
                    2 if typ >= 2 or not one else 1,
                    one,
                    0,
                    {"bridge": 1, "tunnel": -1}.get(props.get("brunnel"), 0),
                    coords,
                )
meta = []
for cell, (rows, objects) in cellsData.items():
    if not rows and not objects:
        continue
    tile(cell % 40, cell // 40, "routes").with_suffix(".bin").write_bytes(
        gzip.compress(
            json.dumps([rows, objects], ensure_ascii=False, separators=(",", ":")).encode(), 6, mtime=0
        )
    )
    meta.append(cell)
(out / "routes.json").write_text(json.dumps(sorted(meta)))
print(len(meta), sum(len(v[0]) for v in cellsData.values()), sum(len(v[1]) for v in cellsData.values()))
