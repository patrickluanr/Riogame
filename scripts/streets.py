"""Reproject the OpenMapTiles transport, land and water features; tile roads at 1 m."""

from geodata import *
from mapbox_vector_tile.decoder import TileData
import mercantile, json, math, collections

cv2.setNumThreads(1)
tr = Transformer.from_crs(3857, 31983, always_xy=True)
roads = collections.defaultdict(list)
bridges = []
names = {}
surface = np.zeros((depth // 2, width // 2), np.uint8)
water = np.zeros_like(surface)
widths = {
    "motorway": 12,
    "trunk": 11,
    "primary": 10,
    "secondary": 9,
    "tertiary": 8,
    "minor": 6,
    "service": 4,
    "raceway": 9,
    "track": 3,
    "path": 2,
    "rail": 3,
    "transit": 3,
    "busway": 4,
    "runway": 48,
    "taxiway": 20,
}
for file in sorted((root / "osm").glob("*.pbf")):
    x, y = map(int, file.stem.split("-"))
    if not file.stat().st_size:
        continue
    t = mercantile.xy_bounds(x, y, 14)
    # Fit a local affine projection at each tile, to sub-metre accuracy
    a, b = tr.transform([t.left, t.right, t.left], [t.bottom, t.bottom, t.top])
    matrix = np.array(
        [
            [(a[1] - a[0]) / 4096, (a[2] - a[0]) / 4096, a[0] - west],
            [(b[0] - b[1]) / 4096, (b[0] - b[2]) / 4096, north - b[0]],
        ]
    )

    def pts(line):
        return cv2.transform(np.asarray(line, dtype=np.float64)[:, None], matrix).reshape(-1, 2)

    decoder = TileData(file.read_bytes())
    for layer in decoder.tile.layers:
        key = layer.name
        if key not in [
            "water",
            "landcover",
            "transportation",
            "aeroway",
            "place",
            "transportation_name",
            "mountain_peak",
            "park",
        ]:
            continue
        values = [decoder.parse_value(v) for v in layer.values]
        for f in layer.features:
            p = {
                layer.keys[k]: values[v]
                for k, v in zip(f.tags[::2], f.tags[1::2])
                if layer.keys[k]
                in ("class", "name", "subclass", "brunnel", "ramp", "oneway", "service")
            }
            what = p.get("class", "")
            if key == "water" and what in ["swimming_pool"]:
                continue
            if key == "landcover" and what not in ["wood", "sand", "grass", "scrub"]:
                continue
            g = decoder.parse_geometry(f.geometry, f.type, 4096, False, None)
            coords = g.get("coordinates")
            if not coords:
                continue
            if key in ["place", "transportation_name", "mountain_peak"]:
                name = p.get("name")
                if not name or len(name) < 3 or name in names:
                    continue
                while type(coords[0]) == list:
                    coords = coords[len(coords) // 2]
                px, py = pts([coords])[0]
                if 4800 < px < 75800 and 4000 < py < 43000:
                    names[name] = [
                        round(px - 40000),
                        round(py - 24000),
                        {"transportation_name": 0, "place": 1, "mountain_peak": 2}[key],
                    ]
            elif key in ["water", "landcover", "park"]:
                if f.type != 3:
                    continue
                for poly in (coords if g["type"] == "MultiPolygon" else [coords]):
                    lines = [np.rint(pts(r) / 2).astype("int32") for r in poly if len(r) > 2]
                    if not lines:
                        continue
                    if key == "water":
                        cv2.fillPoly(water, lines, 255)
                    else:
                        cv2.fillPoly(
                            surface,
                            lines,
                            {"sand": 180, "wood": 110, "scrub": 95, "grass": 70}.get(what, 50),
                        )
            elif f.type == 2 and what in widths and p.get("brunnel") != "tunnel":
                w = widths[what]
                if p.get("ramp"):
                    w = 6
                if p.get("oneway") and what in ["primary", "secondary"]:
                    w -= 2
                value = 230 if w >= 8 else (170 if w >= 4 else 90)
                for line in (coords if g["type"] == "MultiLineString" else [coords]):
                    a2 = pts(line)
                    if len(a2) < 2:
                        continue
                    if p.get("brunnel") == "bridge" and w >= 3:
                        bridges.append([w, np.round(a2 - [40000, 24000], 1).tolist()])
                    lo = np.floor((a2.min(axis=0) - w) / 2000).astype(int)
                    hi = np.floor((a2.max(axis=0) + w) / 2000).astype(int)
                    for j in range(lo[1], hi[1] + 1):
                        for i in range(lo[0], hi[0] + 1):
                            roads[i, j].append(
                                (w, value, np.rint(a2 - [i * 2000, j * 2000]).astype("int32"))
                            )
    print(x, y, flush=True) if y == 9260 else None
surface[water > 0] = 255
surface.tofile(root / "surface.bin")
del surface, water
(out / "places.json").write_text(
    json.dumps(
        sorted([[name, *rec] for name, rec in names.items()], key=lambda r: -r[3]),
        ensure_ascii=False,
        separators=(",", ":"),
    )
)
(out / "bridges.json").write_text(json.dumps(bridges, separators=(",", ":")))
print("Places", len(names), "Bridges", len(bridges), flush=True)
tiles = []
for i, j in cells():
    lines = roads[i, j]
    if not lines:
        continue
    mask = np.zeros((2000, 2000), np.uint8)
    for w, val, line in sorted(lines, key=lambda a: a[0]):
        cv2.polylines(mask, [line], False, val, w - 1 if w > 2 else 1, lineType=cv2.LINE_AA)
    # Hairline center markings preserve the direction of divided avenues
    for w, val, line in lines:
        if w >= 8:
            cv2.polylines(mask, [line], False, 254, 1)
    cv2.imwrite(str(tile(i, j, "streets")) + ".png", mask, [cv2.IMWRITE_PNG_COMPRESSION, 4])
    tiles.append(j * 40 + i)
(out / "streets.json").write_text(json.dumps(tiles))
