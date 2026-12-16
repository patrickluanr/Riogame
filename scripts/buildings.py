"""Convert CC BY IPP survey polygons to local decimetre coordinates per 2 km cell."""

from geodata import *
import gzip, json, struct, collections

data = collections.defaultdict(list)
stats = collections.Counter()
for page in sorted((root / "survey").glob("*.json.gz")):
    for feature in json.load(gzip.open(page))["features"]:
        a = feature["attributes"]
        typ = a["Tipo"][:4] if a["Tipo"] else ""
        stats["records"] += 1
        if typ not in ["A101", "A102", "A103", "A104", "A105", "A121", "A122", "A116", "A119", "H805"]:
            continue
        h = a["ALTURA"]
        if not h or h < 0.5 or h > 250 or a["BASE"] == None:
            stats["rejectedHeights"] += 1
            continue
        rings = feature.get("geometry", {}).get("rings", [])
        if not rings or len(rings[0]) < 4:
            continue
        pts = rings[0]
        i = int((pts[0][0] - west) // 2000)
        j = int((north - pts[0][1]) // 2000)
        x0 = west + i * 2000
        y0 = north - j * 2000
        values = []
        n = 0
        for ring in rings:
            if len(ring) < 4:
                continue
            v = []
            prev = None
            for px, py in ring[:-1]:
                p = (round((px - x0) * 10), round((y0 - py) * 10))
                if p != prev:
                    v.extend(p)
                prev = p
            if len(v) < 6:
                continue
            n += 1
            values.extend([len(v) // 2, *v])
        if n == 0 or max(values) > 32767 or min(values) < -32768:
            continue
        measurements = [
            n,
            round(a["BASE"] * 10),
            round(h * 10),
            1 if typ == "A102" else 2 if typ == "A121" else 0,
            *values,
        ]
        data[i, j].append((h, struct.pack("<%dh" % len(measurements), *measurements)))
        stats["buildings"] += 1
        if h >= 16:
            stats["tall"] += 1
    if stats["records"] % 200000 == 0:
        print(stats, flush=True)
meta = {}
for i, j in cells():
    arr = data[i, j]
    if arr:
        arr.sort(key=lambda a: -a[0])
        path = tile(i, j, "buildings").with_suffix(".bin")
        path.write_bytes(gzip.compress(b"".join(rec for h, rec in arr), 5, mtime=0))
        meta[j * 40 + i] = [len(arr), sum(h >= 16 for h, r in arr), round(arr[0][0])]
(out / "buildings.json").write_text(json.dumps(dict(stats=stats, cells=meta), separators=(",", ":")))
print(stats)
