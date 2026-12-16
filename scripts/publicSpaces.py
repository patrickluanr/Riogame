"""Extract outdoor facilities and fit local frames to surveyed sports surfaces."""

from pathlib import Path
import sys, osmium, gzip, json, math
from shapely import Polygon, STRtree
from pyproj import Transformer
from collections import Counter

tr = Transformer.from_crs(4326, 31983, always_xy=True)


def project(n):
    e, north = tr.transform(n.lon, n.lat)
    return round(e - 660000, 2), round(7464000 - north, 2)


def inside(x, z):
    return abs(x) < 40000 and abs(z) < 24000


points = []
courts = []
metro = []
amenities = {
    "bicycle_rental": "bike",
    "bicycle_parking": "rack",
    "telephone": "phone",
    "bench": "bench",
    "drinking_water": "agua",
    "waste_basket": "bin",
}
sports = {
    "soccer": 0,
    "futsal": 1,
    "tennis": 2,
    "basketball": 3,
    "volleyball": 4,
    "beachvolleyball": 5,
    "multi": 6,
}


def outdoor(t):
    return (
        t.get("indoor") != "yes"
        and t.get("covered") != "yes"
        and t.get("location") not in ["roof", "rooftop", "underground", "indoor"]
        and t.get("level", "0") in ("0", "ground")
    )


class Public(osmium.SimpleHandler):
    def node(self, n):
        t = n.tags
        if (
            t.get("railway") == "station"
            and (t.get("station") == "subway" or t.get("subway") == "yes")
            and t.get("name")
        ):
            metro.append((*project(n), t["name"]))
        kind = amenities.get(t.get("amenity"))
        if t.get("leisure") == "fitness_station":
            kind = "gym"
        if t.get("railway") == "subway_entrance":
            kind = "metro"
        if t.get("emergency") == "fire_hydrant":
            kind = "hydrant"
        if t.get("species") == "Roystonea oleracea":
            kind = "imperial"
        if not kind or (kind != "metro" and not outdoor(t)):
            return
        x, z = project(n)
        if not inside(x, z):
            return
        if kind == "bike" and (
            "nit" in t.get("network", "").lower()
            or t.get("rental") in ["boat", "quadricycle"]
        ):
            return
        name = t.get("name", "") if kind in ("bike", "metro") else ""
        if kind == "bike" and (
            "quadriciclo" in name.lower()
            or t.get("network", "").lower() == "integra ufrj"
        ):
            return
        points.append([x, z, kind, name])

    def way(self, w):
        t = w.tags
        if t.get("leisure") != "pitch" or not outdoor(t) or not w.is_closed():
            return
        sport = t.get("sport", "").split(";")[0]
        if sport not in sports or not all(n.location.valid() for n in w.nodes):
            return
        poly = Polygon([project(n) for n in w.nodes])
        if not poly.is_valid or poly.area < 48:
            return
        rect = poly.minimum_rotated_rectangle
        if poly.area < 0.91 * rect.area:
            return
        x, z = rect.centroid.coords[0]
        if not inside(x, z):
            return
        a, b, c = rect.exterior.coords[:3]
        length, width = math.dist(a, b), math.dist(b, c)
        if length < width:
            length, width = width, length
            a, b = b, c
        if (
            length > 132
            or width > 90
            or width < 4
            or length < 9
            or length > width * 3.2
        ):
            return
        if sport in ("tennis", "basketball", "volleyball", "beachvolleyball") and (
            length > 45 or width > 24
        ):
            return
        angle = math.atan2(b[1] - a[1], b[0] - a[0]) % math.pi
        courts.append(
            (
                [
                    round(x, 2),
                    round(z, 2),
                    round(angle, 6),
                    round(length, 2),
                    round(width, 2),
                    sports[sport],
                    t.get("surface", ""),
                ],
                rect,
            )
        )


Public().apply_file(sys.argv[1], locations=True)
for p in points:
    x, z, kind, name = p
    if kind == "metro":
        nearest = min(metro, key=lambda m: math.hypot(x - m[0], z - m[1]), default=None)
        if nearest and math.hypot(x - nearest[0], z - nearest[1]) < 360:
            p[3] = nearest[2]
        else:
            p[3] = name.replace("Estação de Metrô ", "") or "MetrôRio"
courts.sort(key=lambda q: q[1].area)
tree = STRtree([rect for _, rect in courts])
active = set()
for i, (row, r) in enumerate(courts):
    if any(
        j in active
        and courts[j][1].intersection(r).area > min(5, courts[j][1].area * 0.04)
        for j in tree.query(r)
    ):
        continue
    active.add(i)
fields = sorted(courts[i][0] for i in active)
print(len(points), Counter(v[2] for v in points))
print(
    len(fields),
    Counter(v[5] for v in fields),
    Counter(v[6] for v in fields).most_common(13),
)
print(len(metro), metro[:5])
with gzip.GzipFile("public/data/espacos.bin", "wb", mtime=0) as f:
    f.write(
        json.dumps(
            [sorted(points), fields], ensure_ascii=False, separators=(",", ":")
        ).encode()
    )
