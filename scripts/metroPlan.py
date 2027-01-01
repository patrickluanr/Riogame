"""Lay out physical walkable mezzanines and rail profiles. Run after metro.py."""

import gzip, json, math
from functools import lru_cache
from pathlib import Path
import numpy as np

from scipy.ndimage import gaussian_filter1d
from shapely import LineString, Polygon, Point, box, union_all, get_parts

net = json.loads(Path("src/metroNetwork.ts").read_text().split("export default ")[1])
stations = net["stations"]
routes = net["routes"]


@lru_cache(None)
def tile(c, r):
    file = Path(f"public/data/land/{c}_{r}.bin")
    if not file.exists():
        return np.zeros((401, 401))
    return (
        np.frombuffer(gzip.decompress(file.read_bytes()), "<i2").reshape(401, 401).cumsum(axis=1) * 0.25
    )


def height(x, z):
    x += 40000
    z += 24000
    return float(tile(int(x // 2000), int(z // 2000))[round(z % 2000 / 5), round(x % 2000 / 5)])


def turn(x, z, a):
    return x * math.cos(a) - z * math.sin(a), x * math.sin(a) + z * math.cos(a)


def heading(v, w):
    return math.atan2(w[0] - v[0], v[1] - w[1])


def frame(i):
    s = stations[i]
    x, z = s["x"], s["z"]
    line = routes[int(i >= 25)]
    k = line["order"].index(i)
    lo = (x, z) if not k else LineString(line["legs"][k - 1]).interpolate(-64).coords[0]
    hi = (x, z) if k == len(line["legs"]) else LineString(line["legs"][k]).interpolate(64).coords[0]
    return x, z, heading(lo, hi)


def runs(steps):
    return steps * 0.32 + ((steps - 1) // 14) * 1.2


def stairs(x, z, yaw, d, width, extra=0):
    def at(u, v):
        a, b = turn(u, -v, yaw)
        return (x + a, z + b)

    return Polygon([at(-width, -extra), at(width, -extra), at(width, d + extra), at(-width, d + extra)])


def plan(i, ports):
    x, z, yaw = frame(i)
    surface = i >= 25
    levels = [p[1] for p in ports] + [height(x, z)]
    hall = max(levels) + 13.6 if surface else min(levels) - 8.2
    center = box(-3.4, 21, 3.4, 45.5)
    gates = []
    for px, py, pz, a in ports:
        u, v = turn(px - x, pz - z, -yaw)
        n = round(abs(hall - py) / 0.17)
        gates.append(dict(x=u, z=v, y=py, yaw=a - yaw, n=n, length=runs(n)))
    bodies = [center]
    stubs = []
    for g in gates:
        u, v, a, d = [g[k] for k in ("x", "z", "yaw", "length")]
        sh = stairs(u, v, a, d, 1.24)
        bodies.append(sh)
        dx, dz = turn(0, -d, a)
        ex, ez = turn(0, -d - 2.65, a)
        stubs.append(((u + dx, v + dz), (u + ex, v + ez)))
    target = (0, 49)
    # A visibility graph around stair openings prevents corridors crossing a void.
    blockers = union_all([p.buffer(1.94, join_style=2) for p in bodies])
    pts = [target] + [b for a, b in stubs]
    for p in get_parts(blockers.buffer(0.06, join_style=2)):
        pts.extend(p.exterior.coords[:-1])

    def clear(a, b):
        return not blockers.intersects(LineString([a, b]))

    cost = [math.inf] * len(pts)
    cost[0] = 0
    prev = {}
    done = set()
    while len(done) < len(pts):
        k = min((i for i in range(len(pts)) if i not in done), key=lambda i: cost[i])
        if not math.isfinite(cost[k]):
            break
        done.add(k)
        for j, q in enumerate(pts):
            d = cost[k] + math.dist(pts[k], q)
            if d < cost[j] and clear(pts[k], q):
                cost[j] = d
                prev[j] = k
    floors = [box(-3.12, 41.68, 3.12, 52.35)]
    # tickets are on the straight approach between z 38.48 and z 45.
    for j, (g, (a, b)) in enumerate(zip(gates, stubs)):
        line = [a, b]
        k = j + 1
        while k:
            if k not in prev:
                raise ValueError((i, j, "unreachable", b))
            k = prev[k]
            line.append(pts[k])
        g["path"] = line + [(0, 41.68)]
        floors.append(LineString(line).buffer(1.77, quad_segs=3, cap_style=2))
    # continuous floor around the stair lips, remove the vertical shaft footprints
    cuts = [stairs(g["x"], g["z"], g["yaw"], g["length"], 1.24) for g in gates]
    for a, b in stubs:
        floors.append(Point(b).buffer(1.8, quad_segs=4))
    floor = union_all(floors).difference(union_all(cuts)).buffer(0)
    if floor.geom_type != "Polygon":
        raise ValueError((i, "floor split"))
    open_edges = [LineString([(-2.33, 41.68), (2.33, 41.68)])]
    for g in gates:
        u, v, a, d = [g[k] for k in ("x", "z", "yaw", "length")]
        edge = list(stairs(u, v, a, d, 1.13).exterior.coords)
        open_edges.append(LineString(edge[2:4]))
    walls = floor.boundary.difference(union_all([e.buffer(0.012) for e in open_edges]))
    return dict(
        x=x,
        z=z,
        y=hall - 7.48,
        yaw=yaw,
        gates=gates,
        rings=[list(r.coords[:-1]) for r in [floor.exterior, *floor.interiors]],
        walls=[list(l.coords) for l in get_parts(walls) if l.length > 0.035],
    )


def roundall(v):
    if isinstance(v, (tuple, list)):
        return [roundall(a) for a in v]
    if isinstance(v, dict):
        return {k: roundall(x) for k, x in v.items()}
    if isinstance(v, float):
        return round(v, 5)
    return v


def profiles(plans):
    data = []
    cuttings = []
    for service, route in enumerate(routes):
        profile = []
        for k, (leg, spans) in enumerate(zip(route["legs"], route["spans"])):
            start, end = [plans[id] for id in route["order"][k : k + 2]]
            line = LineString(leg)
            dist = line.length
            count = math.ceil(dist / 8)
            rows = []
            for d in np.linspace(0, dist, count + 1):
                x, z = line.interpolate(d).coords[0]
                for p, t in [(start, d), (end, d - dist)]:
                    blend = max(0, min(1, (160 - abs(t)) / 80))
                    w = blend * blend * (3 - 2 * blend)
                    x = x * (1 - w) + (p["x"] + math.sin(p["yaw"]) * t) * w
                    z = z * (1 - w) + (p["z"] - math.cos(p["yaw"]) * t) * w
                tag = next((a for u, a in spans if d <= dist * u), 0)
                rows.append([x, z, height(x, z), tag])
            rows = np.array(rows)
            xs, zs = [gaussian_filter1d(t, 1.25) for t in rows.T[:2]]
            grade = rows[:, 2]
            open_air = rows[:, 3] > 0
            datum = np.linspace(start["y"], end["y"], count + 1)
            ys = np.where(open_air, grade + 6.2, np.minimum(grade - 12, datum))
            if service == 0 and k == 23:
                # Joatinga rises through the headland then spans the canal.
                ys = np.maximum(
                    datum,
                    np.minimum(
                        8.0,
                        8.0
                        - np.maximum(0, np.abs(np.linspace(0, dist, count + 1) - dist * 0.89) - 182)
                        * 0.055,
                    ),
                )
            # Anchor level station tracks and bound vertical curves in the approaches.
            stride = dist / count
            speed = max(0.052, abs(start["y"] - end["y"]) / (dist - 192) + 0.001)
            for j in [0, -1]:
                for idx in range(1, count + 1):
                    u, v = (idx, idx - 1) if j == 0 else (-idx - 1, -idx)
                    ys[u] = max(ys[u], ys[v] - speed * stride)
            ys = gaussian_filter1d(ys, 3)
            for idx, d in enumerate(np.linspace(0, dist, count + 1)):
                for p, t in [(start, d), (end, dist - d)]:
                    lim = max(0, t - 86) * speed
                    ys[idx] = min(max(ys[idx], p["y"] - lim), p["y"] + lim)
            points = []
            for n, d in enumerate(np.linspace(0, dist, count + 1)):
                x, z, y = xs[n], zs[n], ys[n]
                if min(d, dist - d) < 70:
                    x, z = rows[n, :2]
                # Some span tags describe the portal structure, extending well
                # into the mountain. Keep a liner until both tracks clear rock.
                kind = int(rows[n, 3])
                if service == 0 and k == 23 and height(x, z) - y > -1.6:
                    kind = 0
                points.append([round(x, 3), round(float(y), 3), round(z, 3), kind])
            # Cut the DTM where it would otherwise slice through either bore.
            # Join neighbouring openings to limit triangle subdivisions.
            need = []
            for x, y, z, kind in points:
                need.append(kind == 0 and -4 < height(x, z) - y < 7.5)
            i = 0
            while i < count:
                if not need[i] and not need[i + 1]:
                    i += 1
                    continue
                j = i + 1
                while j < count and j < i + 4 and need[j]:
                    j += 1
                x, y, z, _ = points[i]
                u, _, v, _ = points[j]
                length = math.hypot(x - u, z - v)
                yaw = heading((x, z), (u, v))
                cuttings.append(
                    dict(
                        x=x - 0.45 * math.sin(yaw),
                        z=z + 0.45 * math.cos(yaw),
                        yaw=yaw,
                        length=length + 0.9,
                        half=8.94,
                    )
                )
                i = j
            profile.append(points)
        data.append(profile)
    return data, cuttings


if __name__ == "__main__":
    locations = json.loads(Path("scripts/metroAccess.json").read_text())
    plans = [plan(i, p) for i, p in enumerate(locations)]
    rails, cuttings = profiles(plans)
    text = json.dumps(roundall(dict(plans=plans, rails=rails, cuttings=cuttings)), separators=(",", ":"))
    Path("src/metroSurvey.ts").write_text(
        "// Generated from station plans and the 5 m elevation lattice by scripts/metroPlan.py.\nexport default "
        + text
        + "\n"
    )
