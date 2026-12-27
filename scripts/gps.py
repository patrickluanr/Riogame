"""Pack the playable road network and label anchors for the optional GPS."""

import gzip
import json
import struct
from pathlib import Path

root = Path("public/data")
seen = set(json.loads((root / "overlaps.json").read_text()))
nodes = {}
edges = []
labels = {}
for file in sorted((root / "routes").glob("*.bin")):
    for uid, name, tier, _, one, _, kind, coords in json.load(gzip.open(file))[0]:
        if uid in seen:
            continue
        seen.add(uid)
        prev = None
        for x, z in zip(coords[::2], coords[1::2]):
            point = (round(x * 10), round(z * 10))
            node = nodes.setdefault(point, len(nodes))
            if prev is not None and prev != node:
                flags = tier + 2 + (16 if one else 0)
                edges.append((prev, node | flags << 24))
                if name and tier >= 1:
                    cell = (name, int(x // 800), int(z // 800))
                    if cell not in labels or labels[cell][0] < tier:
                        labels[cell] = (tier, prev, node)
            prev = node

assert len(nodes) < 2**24
data = bytearray(struct.pack("<II", len(nodes), len(edges)))
for pair in (*nodes, *edges):
    data.extend(struct.pack("<II", pair[0] & 0xFFFFFFFF, pair[1] & 0xFFFFFFFF))
data.extend(
    json.dumps(
        [[n, *v] for (n, _, _), v in labels.items()], ensure_ascii=False, separators=(",", ":")
    ).encode()
)
(root / "gps.bin").write_bytes(gzip.compress(data, compresslevel=5, mtime=0))
print(len(nodes), len(edges), len(labels))

# District labels stay inside their surveyed polygon, including coastal bairros.
import sys
from shapely.geometry import Polygon

districts = []
for feature in json.loads(Path(sys.argv[1]).read_text())["features"]:
    shape = Polygon()
    for ring in feature["geometry"]["rings"]:
        if len(ring) >= 4:
            shape = shape.symmetric_difference(Polygon(ring).buffer(0))
    pt = shape.representative_point()
    districts.append(
        (shape.area, [feature["attributes"]["nome"], round(pt.x - 660000), round(7464000 - pt.y)])
    )
(root / "bairros.json").write_text(
    json.dumps(
        [row for _, row in sorted(districts, reverse=True)], ensure_ascii=False, separators=(",", ":")
    )
)
