"""Join contextual OSM details to the original roads.py extract and retain typed buildings for context.py."""

import gzip, json, os
from collections import Counter, defaultdict
from pathlib import Path
import osmium
from pyproj import Transformer
from shapely.geometry import Polygon

src = Path(os.getenv("RIO_DATA", "../scratch/data"))
out = Path("public/data")
tr = Transformer.from_crs(4326, 31983, always_xy=True)
ways = {
    row[0]
    for f in (out / "routes").glob("*.bin")
    for row in json.load(gzip.open(f))[0]
    if row[0] > 0 and row[2] >= 0
}
buildings = []
controls = {}
roads = {}
candidates = defaultdict(list)


def xy(n):
    x, y = tr.transform(n.lon, n.lat)
    return round(x - 660000, 1), round(7464000 - y, 1)


class Survey(osmium.SimpleHandler):
    def node(self, n):
        h = n.tags.get("highway")
        c = n.tags.get("traffic_calming")
        kind = {"stop": 0, "give_way": 1, "mini_roundabout": 3, "speed_camera": 7}.get(
            h
        )
        if c in ("hump", "bump", "table", "cushion"):
            kind = 2
        if kind is None:
            return
        controls[n.id] = (
            *xy(n),
            kind,
            {"forward": 1, "backward": -1}.get(n.tags.get("direction"), 0),
        )

    def way(self, w):
        t = w.tags
        if w.id not in ways:
            kind = {
                "industrial": 8,
                "warehouse": 8,
                "hangar": 8,
                "factory": 8,
                "office": 9,
                "commercial": 9,
                "retail": 9,
                "supermarket": 9,
                "school": 10,
                "university": 10,
                "kindergarten": 10,
                "college": 10,
                "house": 11,
                "terrace": 11,
                "detached": 11,
                "apartments": 12,
                "hotel": 12,
            }.get(t.get("building"))
            if kind and len(w.nodes) > 3 and w.is_closed():
                pts = [xy(n) for n in w.nodes]
                if Polygon(pts).area > 15:
                    buildings.append((kind, pts))
            return
        surf = t.get("surface")
        surface = (
            1
            if surf in ("concrete", "concrete:plates", "concrete:lanes")
            else (
                2
                if surf in ("paving_stones", "bricks")
                else (
                    3
                    if surf
                    in (
                        "cobblestone",
                        "sett",
                        "unhewn_cobblestone",
                        "cobblestone:flattened",
                    )
                    else (
                        4
                        if surf
                        in (
                            "earth",
                            "sand",
                            "dirt",
                            "unpaved",
                            "gravel",
                            "compacted",
                            "fine_gravel",
                            "ground",
                        )
                        else 0
                    )
                )
            )
        )
        walk = {
            "yes": 3,
            "no": 4,
            "none": 4,
            "separate": 4,
            "both": 3,
            "right": 1,
            "left": 2,
        }.get(t.get("sidewalk:both", t.get("sidewalk")), 0)
        parking = 0
        for key, bit in [("right", 1), ("left", 2)]:
            side = t.get("sidewalk:" + key)
            if side == "yes":
                walk = (walk & 3) | bit
            elif side in ("separate", "no"):
                walk = ((walk or 3) & 3 & ~bit) or 4
            for p in ("both", key):
                if t.get("parking:" + p) in (
                    "no",
                    "no_parking",
                    "no_stopping",
                ) or t.get("parking:" + p + ":restriction") in (
                    "no_parking",
                    "no_stopping",
                ):
                    parking |= bit
        reverse = t.get("oneway") == "-1"
        if reverse:
            walk, parking = [{1: 2, 2: 1}.get(x, x) for x in (walk, parking)]
        row = [surface, walk, parking, []]
        if surface or walk or parking:
            roads[w.id] = row
        for i, n in enumerate(w.nodes):
            if n.ref not in controls:
                continue
            x, z, k, d = controls[n.ref]
            if reverse:
                d = -d
            j = len(w.nodes) - 1 - i if reverse else i
            one = t.get("oneway") in ("yes", "1", "true", "-1")
            if not d:
                d = 1 if one or j >= len(w.nodes) // 2 else -1
            approach = j > 0 if d == 1 else j < len(w.nodes) - 1
            score = (approach, t.get("highway") != "service", len(w.nodes))
            candidates[n.ref].append((score, w.id, row, [x, z, k, d]))


Survey().apply_file(str(src / "rio.osm.pbf"), locations=True)
counts = Counter()
for records in candidates.values():
    _, uid, row, sign = max(records)
    roads[uid] = row
    row[-1].append(sign)
    counts[sign[2]] += 1
for path, obj in [(out / "streetscape.bin", roads), (src / "uses.json.gz", buildings)]:
    path.write_bytes(
        gzip.compress(json.dumps(obj, separators=(",", ":")).encode(), mtime=0)
    )
print(len(roads), counts, len(buildings))
