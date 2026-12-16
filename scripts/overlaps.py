"""Suppress duplicate OpenFreeMap fallback ways only if another centerline covers them."""

from pathlib import Path
import gzip, json
from shapely import STRtree, LineString

root = Path("public/data")
ways = {}
for p in sorted((root / "routes").glob("*.bin")):
    for row in json.load(gzip.open(p))[0]:
        if row[0] < 0 or min(row[7][::2]) < 4750:
            ways[row[0]] = row
items = list(ways.values())
lines = [LineString(zip(r[7][::2], r[7][1::2])) for r in items]
tree = STRtree(lines)
skip = set()
for i, r in sorted(enumerate(items), key=lambda kv: -lines[kv[0]].length):
    if r[0] >= 0:
        continue
    line = lines[i]
    if line.length < 0.2:
        skip.add(r[0])
        continue
    for j in tree.query(line, predicate="dwithin", distance=1.2):
        q = items[j]
        if j == i or q[0] in skip or q[6] != r[6] or (r[2] < 0) != (q[2] < 0):
            continue
        if q[0] < 0 and (
            lines[j].length < line.length or (lines[j].length == line.length and j > i)
        ):
            continue
        if abs(q[2] - r[2]) > 2:
            continue
        if lines[j].length < line.length * 0.95:
            continue
        # Flat caps prevent a mere intersection or continuation qualifying.
        if (
            lines[j].buffer(1.25, cap_style=2).intersection(line).length
            >= line.length * 0.957
        ):
            skip.add(r[0])
            break
print(len(skip), "duplicates", sum(ways[i][6] == 1 for i in skip), "bridges")
(root / "overlaps.json").write_text(json.dumps(sorted(skip), separators=(",", ":")))
