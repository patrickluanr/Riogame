"""Fit continuous bridge profiles on the mapped OSM network in projected metres."""

import gzip, json, heapq, math
from pathlib import Path
from collections import defaultdict
from functools import lru_cache
import numpy as np
from shapely import STRtree, LineString, Point

root = Path("public/data")
layers = json.loads((root / "deck-layers.json").read_text())
layers = {int(k): v for k, v in layers.items()}
excluded = set(json.loads((root / "overlaps.json").read_text()))
routes = {}
for p in sorted((root / "routes").glob("*.bin")):
    for row in json.load(gzip.open(p))[0]:
        if row[0] in excluded:
            continue
        if row[6] == 1 or row[2] > 0:
            routes[row[0]] = row


def width(r):
    tier, lanes, span = r[2], r[3], r[5]
    if tier < 0:
        return 2.8 if tier == -2 else 2.85
    return (
        span
        if 1 < span < 27
        else max(
            5.6 if tier == 1 else 3.8, lanes * (3.38 if tier >= 4 else 3.04) + 0.48
        )
    )


@lru_cache(50)
def land(i, j):
    p = root / "land" / f"{i}_{j}.bin"
    if p.exists():
        return (
            np.maximum(
                0, np.frombuffer(gzip.open(p).read(), "<i2").reshape(401, 401).cumsum(1)
            )
            * 0.25
        )


def post(i, j):
    tile = land(i // 400, j // 400)
    return tile[j % 400, i % 400] if tile is not None else 0.0


@lru_cache(100000)
def smooth(i, j):
    h = post(i, j)
    s = (
        sum(
            post(i + dx, j + dz) * (2 - abs(dx)) * (2 - abs(dz))
            for dx in [-1, 0, 1]
            for dz in [-1, 0, 1]
        )
        / 16
    )
    return max(h - 0.8, min(h + 0.8, s)) + 0.058


def dtm(p):
    u, v = (p[0] + 40000) / 5, (p[1] + 24000) / 5
    i, j = math.floor(u), math.floor(v)
    a, b = u - i, v - j
    if a + b <= 1:
        return smooth(i, j) * (1 - a - b) + smooth(i + 1, j) * a + smooth(i, j + 1) * b
    return (
        smooth(i + 1, j + 1) * (a + b - 1)
        + smooth(i + 1, j) * (1 - b)
        + smooth(i, j + 1) * (1 - a)
    )


lines = []
widths = []
surface = set()
graph = defaultdict(list)
paths = {}
count = defaultdict(int)
for uid, r in routes.items():
    points = list(zip(r[7][::2], r[7][1::2]))
    if r[6] == 0:
        surface.update(points)
        lines.append(LineString(points))
        widths.append(width(r) / 2)
    if r[6] != 1:
        continue
    samples = [points[0]]
    for p, q in zip(points, points[1:]):
        d = math.dist(p, q)
        if d < 0.05:
            continue
        n = math.ceil(d / 10)
        for k in range(1, n + 1):
            pt = q if k == n else tuple(a + (b - a) * k / n for a, b in zip(p, q))
            prev = samples[-1]
            graph[prev].append((pt, d / n))
            graph[pt].append((prev, d / n))
            samples.append(pt)
    if len(samples) > 1:
        paths[uid] = samples
        for p in points:
            count[p] += 1

tree = STRtree(lines)


def above_road(p, margin):
    pt = Point(p)
    return any(
        lines[i].distance(pt) < widths[i] + margin
        for i in tree.query(pt.buffer(16).envelope)
    )


def propagate(initial, rate):
    h = defaultdict(lambda: math.inf, initial)
    queue = [(v, p) for p, v in initial.items()]
    heapq.heapify(queue)
    while queue:
        value, p = heapq.heappop(queue)
        if value > h[p]:
            continue
        for q, d in graph[p]:
            v = value + rate * d
            if v < h[q]:
                h[q] = v
                heapq.heappush(queue, (v, q))
    return h


ground = {p: dtm(p) for p in graph}
ends = {p: h for p, h in ground.items() if p in surface or len(graph[p]) == 1}
dist = propagate({p: 0 for p in ends}, 1)
ceiling = propagate(ends, 0.085)
target = ground.copy()
for uid, points in paths.items():
    r = routes[uid]
    for p in points:
        x, z = p
        if p in ends:
            continue
        h = ground[p]
        separation = 6.45 if above_road(p, 1) else 0.84
        if h < 0.4:
            separation = max(separation, 3)
        level = max(0, min(3, layers.get(uid, 1) - 1))
        rise = min(6.3, dist[p] * 0.049) if h < 0.4 else min(2.55, dist[p] * 0.032)
        aim = h + max(separation + level * 5.6, rise)
        if r[1] == "Ponte Rio-Niterói" and r[2] >= 5 and 22900 < x < 33000:
            # Smooth navigation span and constant-height causeway.
            t = min(1, abs(x - 29600) / 2250)
            aim = max(aim, 22.33 + 51 * (1 - t * t * (3 - 2 * t)))
        target[p] = max(target[p], min(aim, ceiling[p]))
# Spread required clearances along connected ramps instead of restarting an arch per way.
envelope = propagate({p: -h for p, h in target.items()}, 0.074)
height = {p: min(ceiling[p], -envelope[p]) for p in graph}
for _ in range(12):
    new = height.copy()
    for p, links in graph.items():
        if p in ends:
            continue
        w = sum(1 / d for q, d in links)
        avg = sum(height[q] / d for q, d in links) / w
        new[p] = max(ground[p] + 0.04, min(ceiling[p], 0.44 * height[p] + 0.56 * avg))
    height = new
height.update(ends)
# Leave room for flyovers below, including curved ramps and crossing decks.
deck_ids = list(paths)
deck_lines = [LineString(paths[uid]) for uid in deck_ids]
deck_tree = STRtree(deck_lines)


def near_other_deck(p, uid):
    pt = Point(p)
    for i in deck_tree.query(pt, predicate="dwithin", distance=18):
        other = deck_ids[i]
        if uid != other and deck_lines[i].distance(pt) < width(routes[other]) / 2 + 3.7:
            return True
    return False


out = {}
supports = 0
for uid, points in paths.items():
    r = routes[uid]
    bay = r[1] == "Ponte Rio-Niterói"
    span = 74 if bay else 37
    since = span * 0.5
    coords = []
    for i, p in enumerate(points):
        if i:
            since += math.dist(points[i - 1], p)
        h = height[p]
        base = None
        if (
            since > span
            and dist[p] > 14
            and h - ground[p] > 2.22
            and r[2] > 0
            and not (bay and abs(p[0] - 29600) < 155)
            and not above_road(p, 3.7)
            and not near_other_deck(p, uid)
        ):
            base = round(ground[p] - 1, 2)
            supports += 1
            since = 0
        coords.append([round(p[0], 2), round(p[1], 2), round(h, 3), base])
    out[uid] = [
        round(width(r), 3),
        points[0] in ends,
        points[-1] in ends,
        layers.get(uid, 1),
        coords,
    ]
with gzip.GzipFile(root / "decks.bin", "wb", mtime=0) as f:
    f.write(json.dumps(out, separators=(",", ":")).encode())
print(
    len(paths),
    "deck ways",
    len(graph),
    "nodes",
    sum(n > 1 for n in count.values()),
    "shared",
    supports,
    "supports",
)

# A terrain post at a tunnel mouth can be the crown of a hill. Trace outward
# along connected surface approaches to estimate pavement height at each portal.
tunnels = {}
links = defaultdict(list)
for uid, r in routes.items():
    if r[6] != -1:
        continue
    coords = list(zip(r[7][::2], r[7][1::2]))
    p, q = coords[0], coords[-1]
    d = LineString(coords).length
    if d < 0.05:
        continue
    tunnels[uid] = (p, q)
    links[p].append((q, d))
    links[q].append((p, d))
approach = {}
for r in routes.values():
    if r[6] != 0:
        continue
    points = list(zip(r[7][::2], r[7][1::2]))
    for path in (points, points[::-1]):
        p = path[0]
        if p not in links:
            continue
        line = LineString(path)
        if line.length < 3:
            continue
        y = approach.get(p, dtm(p))
        for i in [7, 13, 21, 31]:
            d = min(i, line.length)
            y = min(y, dtm(line.interpolate(d).coords[0]) + 0.095 * d)
        approach[p] = max(0.25, y)
anchors = {
    p: approach.get(p, max(0.25, dtm(p)))
    for p in links
    if len(links[p]) == 1 or p in approach
}
# Fill internal OSM way splits by distance from both entrances. Dijkstra
# limits prevent tall mountain tops being interpreted as tunnel elevations.
graph = links
upper = propagate(anchors, 0.072)
bore = {p: min(max(0.25, dtm(p)), upper[p]) for p in graph}
bore.update(anchors)
for _ in range(48):
    bore = {
        p: (
            anchors[p]
            if p in anchors
            else sum(bore[q] / d for q, d in items) / sum(1 / d for q, d in items)
        )
        for p, items in graph.items()
    }
portals = {
    uid: [round(bore[p], 3), round(bore[q], 3), p in anchors, q in anchors]
    for uid, (p, q) in tunnels.items()
}
(root / "portals.json").write_text(json.dumps(portals, separators=(",", ":")))
print(len(portals), "tunnel ways", len(anchors), "portals")
