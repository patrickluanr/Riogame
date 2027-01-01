"""Extract site hints from the same OSM PBF as parking.py. Run with the PBF path."""

records = []
import osmium, sys, json
from pyproj import Transformer

p = Transformer.from_crs(4326, 31983, always_xy=True)


class Detail(osmium.SimpleHandler):
    def check(self, obj):
        t = obj.tags
        if t.get("natural") == "beach" and hasattr(obj, "nodes"):
            return "beach"
        if t.get("waterway") == "waterfall" or t.get("natural") == "waterfall":
            return "falls"
        if t.get("shop") == "mall":
            return "mall"
        if t.get("amenity") == "marketplace":
            return "market"
        if (
            t.get("emergency") in ("lifeguard", "lifeguard_tower", "lifeguard_base")
            or t.get("man_made") == "lifeguard_tower"
        ):
            return "guard"
        if (
            t.get("busway") in ("lane", "opposite_lane", "yes")
            or t.get("highway") == "busway"
            or t.get("lanes:bus")
            or t.get("bus:lanes")
        ):
            return "bus"
        if t.get("shop") == "car_repair":
            return "workshop"

    def write(self, a, k, pts):
        xy = [
            (round(x - 660000, 1), round(7464000 - y, 1)) for x, y in p.itransform(pts)
        ]
        records.append([k, a.tags.get("name", ""), xy])

    def node(self, n):
        k = self.check(n)
        if k:
            self.write(n, k, [(n.location.lon, n.location.lat)])

    def way(self, w):
        k = self.check(w)
        if k:
            self.write(w, k, [(n.lon, n.lat) for n in w.nodes if n.location.valid()])


Detail().apply_file(sys.argv[1], locations=True)

import gzip, math
from collections import Counter

rows = []
for k, name, q in records:
    if not q:
        continue
    if k == "beach":
        # Recover sand on stretches where the promenade has no mapped name.
        # Save eroded scanlines, split into blocks so streaming queries stay local.
        from shapely.geometry import Polygon, LineString

        if not (
            q[0] == q[-1]
            and len(q) > 10
            and -4500 < q[0][0] < 26000
            and 6700 < q[0][1] < 12300
        ):
            continue
        poly = Polygon(q).buffer(-3)
        if poly.is_empty:
            continue
        l, t, r, b = poly.bounds
        for z in range(math.ceil(t / 5) * 5, math.floor(b) + 1, 5):
            parts = poly.intersection(LineString([(l - 1, z), (r + 1, z)]))
            for part in getattr(parts, "geoms", [parts]):
                if part.length < 5:
                    continue
                u, _, v, _ = part.bounds
                for x in range(math.floor(u / 90) * 90, math.ceil(v), 90):
                    a = max(x, u)
                    length = min(x + 90, v) - a
                    if length > 1:
                        rows.append([round(a, 1), z, "sand", "", round(length, 1)])
    elif k == "bus":
        # Centre samples on long parts are matched to rendered segment tangents.
        for (x, z), (u, v) in zip(q, q[1:]):
            length = math.hypot(u - x, v - z)
            if length < 4:
                continue
            n = math.ceil(length / 17)
            for i in range(n):
                t = (i + 0.5) / n
                rows.append(
                    [
                        round(x + (u - x) * t, 1),
                        round(z + (v - z) * t),
                        k,
                        "",
                        round(math.atan2(v - z, u - x), 4),
                    ]
                )
    else:
        if k == "mall" and not name:
            continue
        if len(q) > 1 and q[-1] == q[0]:
            q = q[:-1]
        x = sum(a for a, b in q) / len(q)
        z = sum(b for a, b in q) / len(q)
        radius = max(math.hypot(a - x, b - z) for a, b in q)
        rows.append([round(x, 1), round(z, 1), k, name[:48], round(radius, 1)])
rows = [r for r in rows if -40000 <= r[0] < 40000 and -24000 <= r[1] < 24000]
print(Counter(r[2] for r in rows))
open("public/data/districts.bin", "wb").write(
    gzip.compress(
        json.dumps(rows, separators=(",", ":"), ensure_ascii=False).encode(), mtime=0
    )
)
