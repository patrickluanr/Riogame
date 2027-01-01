"""Project the city survey onto open rail sections for distant views from trains."""

import gzip
import json
import math
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree
from shapely.geometry import LineString

data = Path("public/data")
source = Path("src/metroNetwork.ts").read_text().split("export default ")[1]
routes = json.loads(source)["routes"]
clearance = json.loads((data / "clearance.json").read_text())
result = []
for service, route in enumerate(routes):
    samples, cells = [], set()
    chainage = 0
    for leg, spans in zip(route["legs"], route["spans"]):
        path = LineString(leg)
        for d in range(0, math.ceil(path.length), 6):
            kind = next((k for u, k in spans if d <= path.length * u), 0)
            if not kind:
                continue
            p = path.interpolate(d)
            q = path.interpolate(min(d + 4, path.length))
            a = math.atan2(q.x - p.x, p.y - q.y)
            samples.append((p.x, p.y, chainage + d, a))
            for dx in [-175, 175]:
                for dz in [-175, 175]:
                    cells.add(
                        (math.floor((p.x + dx + 40000) / 2000), math.floor((p.y + dz + 24000) / 2000))
                    )
        chainage += path.length
    tree = cKDTree([s[:2] for s in samples])
    scenery = []
    for col, row in sorted(cells):
        file = data / f"buildings/{col}_{row}.bin"
        if not file.exists():
            continue
        raw = np.frombuffer(gzip.decompress(file.read_bytes()), dtype="<i2").tolist()
        excluded = set(clearance.get(str(row * 40 + col), []))
        i = 0
        footprints = []
        while i < len(raw):
            index = i
            rings, _, height, _ = raw[i : i + 4]
            i += 4
            for j in range(rings):
                size = raw[i]
                end = i + 1 + size * 2
                if not j and size > 2 and height > 16 and index not in excluded:
                    x, z = raw[i + 1 : end : 2], raw[i + 2 : end : 2]
                    u = (min(x) + max(x)) * 0.05 + col * 2000 - 40000
                    v = (min(z) + max(z)) * 0.05 + row * 2000 - 24000
                    footprints.append((u, v, height * 0.1, x, z))
                i = end
        if not footprints:
            continue
        dist, indices = tree.query([f[:2] for f in footprints], distance_upper_bound=169)
        for k in np.flatnonzero(dist < 169):
            u, v, height, x, z = footprints[k]
            px, pz, d, a = samples[indices[k]]
            c, s = math.cos(a), math.sin(a)
            lateral = (u - px) * c + (v - pz) * s
            along = (u - px) * s - (v - pz) * c
            if abs(along) > 4.5:
                continue
            width = np.ptp(np.array(x) * c + np.array(z) * s) * 0.1
            depth = np.ptp(np.array(x) * s - np.array(z) * c) * 0.1
            if abs(lateral) < 13 + width / 2 or min(width, depth) < 2:
                continue
            scenery.append([round(d + along), round(lateral), round(height), round(width), round(depth)])
    result.append(sorted(scenery))
print([len(s) for s in result])
(data / "metroScenery.bin").write_bytes(
    gzip.compress(json.dumps(result, separators=(",", ":")).encode(), mtime=0)
)
