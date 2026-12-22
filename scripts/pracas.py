"""Small open spaces, playgrounds and pools from the same BBBike extract as streets.
The point lattice inside parks is a list of planting/furniture *candidates*.
It makes no claim to locate individual benches, flower beds or game tables.
"""
from collections import Counter
import gzip
import json
import math
import os
from pathlib import Path

import osmium
from pyproj import Transformer
from shapely import Polygon, contains_xy, prepare

tr = Transformer.from_crs(4326, 31983, always_xy=True)
rows = []
totals = Counter()


def xy(location):
    e, n = tr.transform(location.lon, location.lat)
    return round(e - 660000, 1), round(7464000 - n, 1)


def inside(x, z):
    return abs(x) < 39990 and abs(z) < 23990


def outdoors(t):
    return (t.get('indoor') != 'yes' and t.get('covered') != 'yes'
            and t.get('level', '0') in ('0', 'ground')
            and t.get('location') not in ('underground', 'indoor', 'roof', 'rooftop')
            and t.get('building') is None)


class Survey(osmium.SimpleHandler):
    def node(self, n):
        shop = n.tags.get('shop')
        if (shop == 'newsagent' or shop == 'kiosk' and
                'banca' in n.tags.get('name', '').lower()) and outdoors(n.tags):
            x, z = xy(n.location)
            if inside(x, z):
                rows.append([x, z, 'banca', n.id])
            return
        tag = n.tags.get('leisure')
        if tag not in ('picnic_table', 'playground') or not outdoors(n.tags):
            return
        x, z = xy(n.location)
        if inside(x, z):
            rows.append([x, z, 'table' if tag == 'picnic_table' else 'play', n.id])

    def way(self, w):
        if not w.is_closed():
            return
        tag = w.tags.get('leisure')
        if w.tags.get('place') == 'square':
            tag = 'square'
        if w.tags.get('amenity') == 'fountain':
            tag = 'fountain'
        if tag not in ('square', 'garden', 'park', 'playground', 'swimming_pool', 'fountain'):
            return
        if not outdoors(w.tags) or not all(n.location.valid() for n in w.nodes):
            return
        polygon = Polygon([xy(n.location) for n in w.nodes])
        if not polygon.is_valid or polygon.area < 4:
            return
        center = polygon.representative_point()
        if not inside(center.x, center.y):
            return
        x, z = round(center.x, 1), round(center.y, 1)
        if tag in ('swimming_pool', 'fountain'):
            if polygon.area > 2300 or polygon.length > 210:
                return
            ring = list(polygon.simplify(.14).exterior.coords)[:-1]
            rows.append([x, z, 'pool' if tag == 'swimming_pool' else tag, w.id,
                         [p for pt in ring for p in pt]])
        elif tag == 'playground':
            small = polygon.buffer(-2)
            if small.is_empty:
                return
            pt = small.representative_point()
            rows.append([round(pt.x, 1), round(pt.y, 1), 'play', w.id])
        else:
            if w.tags.get('access') in ('private', 'no'):
                return
            # Only near paths at run time, even for large conservation parks.
            a, b, c, d = polygon.bounds
            pitch = max(13 if tag == 'garden' else 19, math.sqrt(polygon.area / 380))
            safe = polygon.buffer(-1.75)
            if safe.is_empty:
                return
            prepare(safe)
            points = []
            for i in range(math.ceil((d-b)/pitch)):
                for j in range(math.ceil((c-a)/pitch)):
                    px = round(a + pitch*(j+.25+.5*(i%2)), 1)
                    pz = round(b + pitch*(i+.5), 1)
                    if inside(px, pz) and contains_xy(safe, px, pz):
                        points.append([px, pz, tag, w.id])
            if not points:
                pt = safe.representative_point()
                points.append([round(pt.x, 1), round(pt.y, 1), tag, w.id])
            rows.extend(points)
        totals[tag] += 1


Survey().apply_file(str(Path(os.getenv("RIO_DATA", "../scratch/data")) / "rio.osm.pbf"),
                    locations=True)
data = json.dumps(sorted(rows), separators=(',', ':')).encode()
Path("public/data/pracas.bin").write_bytes(gzip.compress(data, mtime=0))
print(totals, Counter(v[2] for v in rows))
