"""Build Rio surface lot footprints and candidate parking rows from BBBike OSM."""
import gzip
import json
import math
import sys
from pathlib import Path

import osmium
from pyproj import Transformer
from shapely import Polygon, LineString, STRtree, box, prepare
from shapely.affinity import rotate

project = Transformer.from_crs(4326, 31983, always_xy=True)
lots = []
aisles = []


def coordinates(nodes):
    for node in nodes:
        east, north = project.transform(node.lon, node.lat)
        yield round(east - 660000, 2), round(7464000 - north, 2)


class Parking(osmium.SimpleHandler):
    def way(self, way):
        if way.tags.get('service') in ('parking_aisle', 'driveway') and len(way.nodes) >= 2:
            if all(n.location.valid() for n in way.nodes):
                aisles.append(LineString(coordinates(way.nodes)))

    def area(self, area):
        t = area.tags
        if (t.get('amenity') != 'parking' or t.get('parking', 'surface') != 'surface'
                or t.get('covered') == 'yes' or t.get('building') or t.get('indoor') == 'yes'
                or t.get('location', 'surface') not in ('surface', 'outdoor', 'outside')
                or t.get('level', '0') not in ('0', 'ground') or t.get('access') == 'no'):
            return
        for ring in area.outer_rings():
            p = Polygon(coordinates(ring), [list(coordinates(h)) for h in area.inner_rings(ring)])
            if p.is_valid and p.area > 35 and abs(p.centroid.x) < 39700 and abs(p.centroid.y) < 23700:
                lots.append((area.id, p, t.get('surface', 'asphalt')))


Parking().apply_file(sys.argv[1], locations=True, idx='flex_mem')
print('lots, aisles', len(lots), len(aisles), flush=True)
index = STRtree(aisles)
out = []
for key, polygon, surface in sorted(lots, key=lambda item: item[0]):
    centre = polygon.centroid
    origin = (round(centre.x, 2), round(centre.y, 2))
    local = [aisles[i] for i in index.query(polygon, predicate='intersects')]
    # Follow the longest mapped aisle segment. Fall back to the long lot axis.
    candidates = []
    for line in local:
        for a, b in zip(line.coords, list(line.coords)[1:]):
            if polygon.contains(LineString([a, b]).centroid) and math.dist(a, b) > 9:
                candidates.append((math.dist(a, b), a, b))
    if not candidates:
        corners = list(polygon.minimum_rotated_rectangle.exterior.coords)
        candidates = [(math.dist(a, b), a, b) for a, b in zip(corners, corners[1:])]
    _, a, b = max(candidates)
    angle = round(math.atan2(b[1]-a[1], b[0]-a[0]), 6)
    frame = rotate(polygon, -angle, origin=origin, use_radians=True)
    x0, y0, x1, y1 = frame.bounds
    for line in local:
        frame = frame.difference(rotate(line, -angle, origin=origin, use_radians=True).buffer(2.7))
    prepare(frame)
    # Each 16.4 m module leaves a 6 m driving lane. Shift to the
    # best-fitting mapped aisle where one exists.
    mid = (y0+y1)/2
    if local:
        mid = origin[1] - math.sin(angle)*(a[0]-origin[0]) + math.cos(angle)*(a[1]-origin[1])
    if not local and y1-y0 < 16.6:
        mid = y0 + 8.3
    first = (x0+x1)/2 - math.floor((x1-x0)/2.6)*1.3
    rows = []
    for k in range(math.floor((y0-mid)/16.4), math.ceil((y1-mid)/16.4)+1):
        lane = mid+k*16.4
        for side in (-1, 1):
            y = lane+side*5.6
            if y-2.6 < y0 or y+2.6 > y1:
                continue
            row = None
            for i in range(math.floor((x1-x0)/2.6)):
                x = first+i*2.6
                if frame.contains(box(x, y-2.6, x+2.6, y+2.6)) and polygon.contains(
                    rotate(box(x, min(lane,y), x+2.6, max(lane,y)), angle, origin=origin, use_radians=True)):
                    if row is None:
                        row = [round(x-origin[0], 2), round(y-origin[1], 2), side, 0]
                        rows.append(row)
                    row[3] += 1
                else:
                    row = None
    rings = [[v for point in list(r.coords)[:-1] for v in point] for r in [polygon.exterior, *polygon.interiors]]
    unsealed = surface in ('unpaved', 'grass', 'dirt', 'gravel', 'earth', 'sand', 'compacted', 'ground')
    out.append([key, *origin, angle, rings, rows, int(unsealed)])
print(len(out), 'sites', sum(r[3] for lot in out for r in lot[5]), 'candidate spaces')
Path('public/data/parking.bin').write_bytes(gzip.compress(json.dumps(out, separators=(',', ':')).encode(), mtime=0))
