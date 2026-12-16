"""Derive pier geometry and illustrative berth locations from the local Rio datasets.

Uses the same OSM/BBBike PBF as roads.py, Sentinel-2 TCI as land.py, and
shoreline/bridge layers as streets.py. A contrast peak in the water is a
candidate only, never evidence of an identified vessel or a current location.
"""

from collections import Counter
import json
import math
import gzip
import numpy as np
import cv2
import osmium
import rasterio
import shapely as sh
from geodata import root, out, project, Transformer

tr = Transformer.from_crs(4326, 31983, always_xy=True)
surface = np.memmap(root / "surface.bin", "uint8", mode="r", shape=(24000, 40000))
docks = []
marinas = []
anchorages = []
buoys = []
land_cache = {}


def surface_at(x, z):
    i, j = int((x + 40000) // 2), int((z + 24000) // 2)
    return 0 <= i < 40000 and 0 <= j < 24000 and surface[j, i] == 255


def wet(x, z):
    if not surface_at(x, z):
        return False
    # Check both the 2 m shoreline classification and the final terrain posts.
    i, j = int((x + 40000) // 2000), int((z + 24000) // 2000)
    if (i, j) not in land_cache:
        file = out / "land" / f"{i}_{j}.bin"
        land_cache[i, j] = (
            np.cumsum(
                np.frombuffer(gzip.decompress(file.read_bytes()), "<i2").reshape(401, 401), axis=1
            )
            if file.exists()
            else None
        )
    dem = land_cache[i, j]
    a, b = math.floor((x + 40000) % 2000 / 5), math.floor((z + 24000) % 2000 / 5)
    return dem is None or dem[b : b + 2, a : a + 2].max() < 0


class Marine(osmium.SimpleHandler):
    def node(self, n):
        t = n.tags
        if t.get("leisure") != "marina" and t.get("seamark:type") != "mooring":
            return
        x, z = project(*tr.transform(n.lon, n.lat))
        if abs(x) >= 39000 or abs(z) >= 23000:
            return
        point = sh.Point(x, z)
        if t.get("leisure") == "marina" or "marina" in t.get("name", "").lower():
            # Geographic context for bright offshore targets. Do not infer
            # any berths from the radius alone.
            marinas.append(point.buffer(620))
        if t.get("seamark:type") == "mooring" and wet(x, z):
            buoys.append([round(x, 1), round(z, 1)])

    def way(self, w):
        t = w.tags
        pier = t.get("man_made") in ("pier", "breakwater", "jetty", "quay")
        marina = t.get("leisure") == "marina" or t.get("seamark:harbour:category") == "marina"
        anchorage = t.get("seamark:type") == "anchorage"
        if not (pier or marina or anchorage):
            return
        coords = [project(*tr.transform(n.lon, n.lat)) for n in w.nodes if n.location.valid()]
        if len(coords) < 2 or any(abs(x) > 39990 or abs(z) > 23990 for x, z in coords):
            return
        area = len(coords) > 3 and coords[0] == coords[-1] and t.get("area") != "no"
        obj = sh.Polygon(coords).buffer(0) if area else sh.LineString(coords)
        if marina and not t.get("building"):
            marinas.append(obj.buffer(120))
        if anchorage and area:
            anchorages.append(obj)
        if not pier or t.get("highway") or t.get("building") or t.get("railway"):
            return
        rock = t.get("man_made") == "breakwater"
        if not area:
            try:
                width = float(t.get("width", ""))
            except ValueError:
                width = 1.15 if obj.length < 14 else 2.45
            obj = obj.buffer(max(0.4, min(6, width * 0.5)), cap_style="flat", join_style="bevel")
        for part in sh.get_parts(obj):
            if part.geom_type != "Polygon" or part.area < 2 or part.area > 18000:
                continue
            samples = sh.segmentize(part.exterior, 6).coords
            if not any(surface_at(x, z) for x, z in samples):
                continue
            docks.append((int(rock), part))


Marine().apply_file(str(root / "rio.osm.pbf"), locations=True)
bridges = [
    sh.LineString(path).buffer(w * 0.5 + 3)
    for w, path in json.loads((out / "bridges.json").read_text())
    if len(path) > 1
]
# Exclude piers underneath bridges and clip against existing surfaced routes
# so neither the walking nor the driving mesh receives duplicate decks.
barriers = sh.STRtree(bridges)
decks = []
roads = {}
for rock, p in docks:
    ids = barriers.query(p, predicate="intersects")
    if len(ids):
        p = sh.difference(p, sh.union_all([bridges[j] for j in ids]))
    if p.is_empty:
        continue
    overlap = False
    for x, z in sh.get_coordinates(sh.segmentize(p.boundary, 2)):
        i, j = int((x + 40000) // 2000), int((z + 24000) // 2000)
        if (i, j) not in roads:
            f = out / "streets" / f"{i}_{j}.bin"
            roads[i, j] = (
                np.frombuffer(gzip.decompress(f.read_bytes()), np.uint8).reshape(2000, 2000)
                if f.exists()
                else None
            )
        mask = roads[i, j]
        if mask is not None and mask[int((z + 24000) % 2000), int((x + 40000) % 2000)] > 0:
            overlap = True
            break
    if not overlap:
        decks.append((rock, p))
# Merge intersections between fingers flush with each floating pontoon.
piers = []
for rock in [0, 1]:
    merged = sh.union_all([p for t, p in decks if t == rock], grid_size=0.1)
    for p in sh.get_parts(merged):
        if p.geom_type != "Polygon" or p.area < 1:
            continue
        rings = [
            np.round(np.asarray(r.coords)[:-1], 1).ravel().tolist() for r in (p.exterior, *p.interiors)
        ]
        piers.append([rock, rings])
forbidden = sh.STRtree(bridges + [p for _, p in docks])
locations = []
rng = np.random.default_rng(87247)


def candidate(x, z, kind, length, yaw):
    x, z = round(x, 1), round(z, 1)
    length = round(length, 1)
    radius = length * 0.56
    if not wet(x, z):
        return
    for a in range(8):
        if not wet(x + radius * math.cos(a * math.pi / 4), z + radius * math.sin(a * math.pi / 4)):
            return
    if len(forbidden.query(sh.Point(x, z), predicate="dwithin", distance=radius + 1.5)):
        return
    if any(
        (x - a) ** 2 + (z - b) ** 2 < (radius + length2 * 0.56 + 4) ** 2
        for a, b, _, length2, _ in locations
    ):
        return
    locations.append([x, z, kind, length, round(float(yaw), 3)])


# Restrict all illustrative vessels to water near actual marinas or inside
# mapped anchorage polygons, then use the visible imagery for placement.
with rasterio.open(root / "PQ.tif") as ds:
    for large, areas in [(True, anchorages), (False, marinas)]:
        for area in sh.get_parts(sh.union_all(areas)):
            x0, z0, x1, z1 = area.bounds
            i0, j0 = ds.index(660000 + x0, 7464000 - z0)
            i1, j1 = ds.index(660000 + x1, 7464000 - z1)
            window = rasterio.windows.Window(j0, i0, j1 - j0 + 1, i1 - i0 + 1)
            gray = ds.read(window=window).mean(axis=0).astype("float32")
            backdrop = cv2.medianBlur(gray, 5)
            if large:
                foreground = (gray > 38).astype(np.uint8)
                _, labels, stats, cents = cv2.connectedComponentsWithStats(foreground)
                for k, (_, _, w, h, size) in enumerate(stats[1:], 1):
                    if size < 9 or size > 180 or max(w, h) < 5:
                        continue
                    jj, ii = cents[k]
                    x, z = project(*ds.xy(int(i0 + ii), int(j0 + jj)))
                    if not area.contains(sh.Point(x, z)):
                        continue
                    pts = np.argwhere(labels == k)
                    eig, axis = np.linalg.eigh(np.cov(pts.T))
                    if eig[1] < 2.4 * eig[0]:
                        continue
                    yaw = math.atan2(axis[1, 1], -axis[0, 1])
                    span = np.ptp(pts @ axis[:, 1]) * 10
                    candidate(x, z, 3, max(44, min(158, span)), yaw)
            else:
                unique = gray == cv2.dilate(gray, np.ones((3, 3), np.uint8))
                peaks = np.argwhere(unique & (gray > 19) & (gray - backdrop > 9))
                for ii, jj in sorted(peaks, key=lambda q: -gray[tuple(q)]):
                    x, z = project(*ds.xy(int(i0 + ii), int(j0 + jj)))
                    if not area.contains(sh.Point(x, z)):
                        continue
                    kind = int(rng.choice(3, p=[0.57, 0.24, 0.19]))
                    span = float(
                        np.clip(math.sqrt(float(gray[ii, jj])) * 1.1 + rng.uniform(0.3, 2.5), 6.5, 16.5)
                    )
                    if kind == 2:
                        span *= 0.83
                    yaw = 0.28 + float(rng.normal(0, 0.31))
                    candidate(x, z, kind, span, yaw)

data = {"piers": piers, "boats": locations, "buoys": buoys}
(out / "marina.json").write_text(json.dumps(data, separators=(",", ":")))
print(
    "source piers",
    len(docks),
    "merged piers",
    len(piers),
    "buoys",
    len(buoys),
    "boats",
    Counter(q[2] for q in locations),
)
print("Botafogo", sum(26000 < x < 28700 and 1900 < z < 3500 for x, z, *_ in locations))
print("Gloria", sum(27000 < x < 28700 and -900 < z < 900 for x, z, *_ in locations))
