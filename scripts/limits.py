"""Extract explicit OSM highway speed tags on ways represented by the route layer."""

import json, gzip, sys, osmium, re
from pathlib import Path

root = Path("public/data")
roads = {
    row[0]
    for f in (root / "routes").glob("*.bin")
    for row in json.load(gzip.open(f))[0]
    if row[0] > 0 and row[2] > 0
}
limits = {}


class Speed(osmium.SimpleHandler):
    def way(self, w):
        if w.id not in roads:
            return
        speed = w.tags.get("maxspeed", "").strip().lower()
        m = re.fullmatch(r"(\d{1,3})(?:\s*km/h)?", speed)
        if m and 5 <= int(m[1]) <= 120:
            limits[w.id] = int(m[1])


Speed().apply_file(sys.argv[1])
print(len(limits), sorted(set(limits.values())))
with gzip.GzipFile(root / "limites.bin", "wb", mtime=0) as f:
    f.write(json.dumps(limits, separators=(",", ":"), sort_keys=True).encode())
