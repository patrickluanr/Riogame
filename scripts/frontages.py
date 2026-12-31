"""Extract street-facing features from the BBBike Rio OSM PBF in projected metres."""
import gzip
import json
import math
from pathlib import Path
import re
import sys

import osmium
from pyproj import Transformer
from shapely import Polygon, get_parts

project = Transformer.from_crs(4326, 31983, always_xy=True)
numbers = set()
entries = []
sites = []
addresses = {}
postal = {}


def cep(tags):
    raw = tags.get('addr:postcode') or tags.get('postal_code', '')
    return raw.replace('-', '') if re.fullmatch(r'2[0-9]{4}-?[0-9]{3}', raw) else ''


def address(tags, pos):
    street = tags.get('addr:street')
    if street and (number(tags) or cep(tags)) and inside(*pos):
        addresses.setdefault(street, set()).add((*pos, number(tags), cep(tags)))


def xy(node):
    x, y = project.transform(node.lon, node.lat)
    return round(x - 660000, 1), round(7464000 - y, 1)


def inside(x, z):
    return abs(x) < 40000 and abs(z) < 24000


def number(tags):
    value = tags.get('addr:housenumber', '')
    return int(value) if re.fullmatch('[1-9][0-9]{0,3}', value) else 0


class Frontages(osmium.SimpleHandler):
    def node(self, node):
        if node.tags.get('addr:street') and node.location.valid():
            address(node.tags, xy(node))
        n = number(node.tags)
        if n and node.location.valid() and inside(*xy(node)):
            numbers.add((*xy(node), n))

    def way(self, way):
        tags = way.tags
        if tags.get('highway') and cep(tags):
            postal[way.id] = cep(tags)
        drive = tags.get('highway') == 'service' and tags.get('service') == 'driveway'
        site = tags.get('landuse') == 'construction' or tags.get('building') == 'construction'
        n = number(tags) if tags.get('building') else 0
        if not (drive or site or n) or len(way.nodes) < 2 or not all(p.location.valid() for p in way.nodes):
            return
        pts = [xy(p) for p in way.nodes]
        if not inside(*pts[0]):
            return
        if drive and not (tags.get('tunnel') or tags.get('bridge')):
            for origin, seq in [(pts[0], pts[1:]), (pts[-1], pts[-2::-1])]:
                for other in seq:
                    if math.dist(origin, other) > 2:
                        entries.append([*origin, *other])
                        break
        if pts[0] == pts[-1] and len(pts) >= 4:
            shape = Polygon(pts)
            if not shape.is_valid:
                return
            if site and shape.area > 70:
                sites.append([way.id, [v for pair in shape.simplify(0.36).exterior.coords for v in pair]])
            if n and shape.area < 1100:
                p = shape.representative_point()
                numbers.add((round(p.x, 1), round(p.y, 1), n))
                address(tags, (round(p.x, 1), round(p.y, 1)))


Frontages().apply_file(sys.argv[1], locations=True)
# The municipal boundaries use the same UTM zone as the roads.
districts = []
source = Path(sys.argv[1]).parent.parent / 'bairros.json'
for f in json.loads(source.read_text())['features']:
    shape = Polygon()
    for ring in f['geometry']['rings']:
        if len(ring) >= 4:
            shape = shape.symmetric_difference(Polygon(ring).buffer(0))
    for part in get_parts(shape.simplify(3)):
        rings = [[v for x, y in ring.coords for v in (round(x - 660000), round(7464000 - y))]
                 for ring in [part.exterior, *part.interiors]]
        districts.append([f['attributes']['nome'], rings])
data = [sorted(numbers), entries, sites, {k: sorted(v) for k, v in addresses.items()}, postal, districts]
print('street names, road CEPs, district polygons', len(addresses), len(postal), len(districts))
print('addresses, driveway ends, work sites', *map(len, data))
Path('public/data/frontages.bin').write_bytes(gzip.compress(
    json.dumps(data, separators=(',', ':')).encode(), mtime=0))
