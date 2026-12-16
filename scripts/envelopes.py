"""Resolve overlapping IPP building parts into exterior roof surfaces.
Run after buildings.py. Coordinates remain on the survey's 10 cm rendering grid.
Process the original border polygons of neighboring cells as a halo.
"""

from pathlib import Path
from collections import Counter
from functools import lru_cache
import gzip, json, struct, shutil
import numpy as np
import shapely as sh
from geodata import out

source = out / "buildings"
target = out / "envelopes"
target.mkdir(exist_ok=True)
meta = json.loads((out / "buildings.json").read_text())
assert "envelope" not in meta, "Run buildings.py to regenerate the original survey tiles first"
ids = set(map(int, meta["cells"]))


def filename(k):
    return f"{k%40}_{k//40}.bin"


def origin(k):
    return np.array([k % 40 * 20000, k // 40 * 20000])


@lru_cache(maxsize=96)
def load(k):
    src = np.frombuffer(gzip.open(source / filename(k)).read(), "<i2").tolist()
    coords = []
    ends = [0]
    polys = [0]
    features = []
    i = 0
    while i < len(src):
        n, b, h, t = src[i : i + 4]
        i += 4
        features.append([b, h, t])
        for _ in range(n):
            m = src[i]
            i += 1
            coords.extend(src[i : i + m * 2])
            i += m * 2
            ends.append(ends[-1] + m)
        polys.append(polys[-1] + n)
    pts = np.array(coords).reshape((-1, 2)) + origin(k)
    a = sh.from_ragged_array(sh.GeometryType.POLYGON, pts, (np.array(ends), np.array(polys)))
    bad = ~sh.is_valid(a)
    if bad.any():
        a[bad] = sh.make_valid(a[bad], method="structure", keep_collapsed=False)
    return a, np.asarray(features), sh.bounds(a)


def parts(g):
    if g.geom_type == "Polygon":
        if g.area >= 28:
            yield g
    elif g.geom_type in ["MultiPolygon", "GeometryCollection"]:
        for p in g.geoms:
            yield from parts(p)


def run(k):
    stats = Counter()
    own, attrs, bb = load(k)
    first = origin(k)
    lo, hi = np.nanmin(bb[:, :2], axis=0), np.nanmax(bb[:, 2:], axis=0)
    g = [own]
    a = [attrs]
    idx = [np.arange(len(own)) + k * 100000]
    for j in [k + off for off in (-41, -40, -39, -1, 1, 39, 40, 41)]:
        if j not in ids:
            continue
        q, t, b = load(j)
        sel = (b[:, 0] < hi[0]) & (b[:, 1] < hi[1]) & (b[:, 2] > lo[0]) & (b[:, 3] > lo[1])
        g.append(q[sel])
        a.append(t[sel])
        idx.append(np.where(sel)[0] + j * 100000)
    g = np.concatenate(g)
    a = np.concatenate(a)
    idx = np.concatenate(idx)
    rank = (a[:, 0] + a[:, 1]) * 100000000 + idx
    u, v = sh.STRtree(g).query(own)
    sel = rank[u] < rank[v]
    u, v = u[sel], v[sel]
    sel = sh.relate_pattern(g[u], g[v], "T********")
    u, v = u[sel], v[sel]
    stats["overlapPairs"] = len(u)
    roofs = own.copy()
    if len(u):
        order = np.lexsort((-rank[v], u))
        u, v = u[order], v[order]
        repeats = np.arange(len(u)) - np.maximum.accumulate(
            np.where(np.diff(u, prepend=-1) != 0, np.arange(len(u)), 0)
        )
        for r in range(max(repeats) + 1):
            keep = repeats == r
            cuts, high = u[keep], v[keep]
            try:
                roofs[cuts] = sh.difference(roofs[cuts], g[high], grid_size=1.0)
            except sh.GEOSException:
                for i, j in zip(cuts, high):
                    roofs[i] = sh.make_valid(sh.difference(roofs[i], g[j])).buffer(0)
    stats["coveredParts"] = int(sh.is_empty(roofs).sum())
    stats["adjustedParts"] = len(set(u))
    roofs = sh.orient_polygons(roofs)
    data = bytearray()
    count = tall = highest = 0
    for i, f in enumerate(roofs):
        b, h, t = attrs[i]
        for part in parts(f):
            points = []
            rings = 0
            for ring in (part.exterior, *part.interiors):
                v = (np.asarray(ring.coords)[:-1] - first).round().astype(int).flatten().tolist()
                if len(v) < 6 or min(v) < -32768 or max(v) > 32767:
                    continue
                points.extend([len(v) // 2, *v])
                rings += 1
            if not rings:
                continue
            data.extend(struct.pack("<%dh" % (len(points) + 4), rings, b, h, t, *points))
            count += 1
            tall += int(h >= 160)
            highest = max(highest, int(h))
    stats["roofPolygons"] = count
    (target / filename(k)).write_bytes(gzip.compress(data, 6, mtime=0))
    return stats, [count, tall, round(highest / 10)]


total = Counter()
results = {}
for i, k in enumerate(sorted(ids, key=lambda n: (n != 593, n))):
    stats, cell = run(k)
    total.update(stats)
    results[k] = cell
    if i % 12 == 0:
        print(i, len(ids), k, stats, total, flush=True)
meta["cells"] = results
meta["envelope"] = dict(total)
print(total)
shutil.rmtree(source)
target.rename(source)
(out / "buildings.json").write_text(json.dumps(meta, separators=(",", ":")))
