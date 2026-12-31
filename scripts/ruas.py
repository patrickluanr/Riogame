"""Rebuild the supplementary OSM street, power and surface rail features."""

import re, sys, math, osmium, json, gzip
from pathlib import Path
from collections import Counter
from functools import lru_cache
import numpy as np
from pyproj import Transformer

out = Path("public/data")
transform = Transformer.from_crs(4326, 31983, always_xy=True)


def point(n):
    x, y = transform.transform(n.lon, n.lat)
    # Use the route grid for junction identity and duplicate suppression.
    return round(x - 660000, 1), round(7464000 - y, 1)


def inside(x, z):
    return abs(x) < 40000 and abs(z) < 24000


@lru_cache(24)
def land(i, j):
    p = out / "land" / f"{i}_{j}.bin"
    if p.exists():
        return (
            np.maximum(
                0,
                np.frombuffer(gzip.decompress(p.read_bytes()), "<i2")
                .reshape(401, 401)
                .cumsum(1),
            )
            * 0.25
        )


def ground(x, z):
    # Far ends of transmission lines may lie outside the loaded terrain tiles.
    u, v = (x + 40000) / 5, (z + 24000) / 5
    tile = land(int(u // 400), int(v // 400))
    if tile is None:
        return 0
    i, j = int(u % 400), int(v % 400)
    a, b = u % 1, v % 1
    return round(
        float(
            (tile[j, i] * (1 - a) + tile[j, i + 1] * a) * (1 - b)
            + (tile[j + 1, i] * (1 - a) + tile[j + 1, i + 1] * a) * b
        ),
        2,
    )


nodes = []
lines = []
towers = {}
spans = []
walks = []
posts = []
crossings = []
known = {
    (x, z)
    for row in json.load(gzip.open(out / "streetscape.bin")).values()
    for x, z, k, d in row[-1]
    if k in (0, 1)
}


class Streets(osmium.SimpleHandler):
    def node(self, n):
        if not len(n.tags):
            return
        t = n.tags
        # Match route crossing fixtures by their same decimetre grid position.
        # 1: no zebra, 2: no tactile paving, 4: no dropped kerb, 8: no crossing.
        # Missing tags deliberately keep the game's existing estimates.
        if t.get("highway") == "crossing":
            markings = t.get("crossing:markings")
            crossing = t.get("crossing")
            flags = int(markings == "no" or (
                not markings and crossing in ("unmarked", "informal")
            ))
            if t.get("tactile_paving") == "no":
                flags |= 2
            if t.get("kerb") in ("raised", "normal"):
                flags |= 4
            if crossing == "no":
                flags |= 8
            if flags:
                x, z = point(n)
                if inside(x, z):
                    crossings.append([x, z, flags])
        if t.get("power") == "tower":
            x, z = point(n)
            if inside(x, z):
                try:
                    h = float(t.get("height", "0").replace(" m", ""))
                except ValueError:
                    h = 0
                towers[n.id] = [x, z, h if 18 <= h <= 100 else 0]
            return
        kind = {"street_lamp": "lamp", "stop": "stop", "give_way": "yield"}.get(
            t.get("highway")
        )
        if (
            t.get("power") in ("pole", "street_pole")
            or t.get("man_made") == "utility_pole"
        ):
            kind = "pole"
        if t.get("railway") in ("level_crossing", "tram_level_crossing"):
            kind = "rail"
        if t.get("barrier") == "bollard":
            kind = "bollard"
        match = re.fullmatch(r"Posto (\d{1,2})", t.get("name", ""))
        if match and t.get("amenity") == "toilets":
            kind = "posto" + match.group(1)
        if t.get("man_made") == "street_cabinet":
            kind = "cabinet"
        kind = {
            "school": "school",
            "parking_entrance": "parking",
            "hospital": "hospital",
            "post_box": "post",
        }.get(t.get("amenity"), kind)
        if (
            not kind
            or t.get("location") in ("underground", "indoor")
            or t.get("indoor") == "yes"
        ):
            return
        x, z = point(n)
        if kind in ("stop", "yield") and (x, z) in known:
            return
        if inside(x, z):
            nodes.append([x, z, kind])

    def way(self, w):
        t = w.tags
        if (
            t.get("indoor") == "yes"
            or t.get("location") in ("underground", "indoor")
            or t.get("tunnel", "no") != "no"
            or t.get("bridge", "no") != "no"
        ):
            return
        name = re.fullmatch(r"Posto (\d{1,2})", t.get("name", ""))
        if t.get("building") == "yes" and name and w.is_closed():
            pts = [point(n) for n in w.nodes][:-1]
            if pts and 0 < pts[0][0] < 28000 and 4600 < pts[0][1] < 11000:
                if (
                    sum(
                        a[0] * b[1] - b[0] * a[1]
                        for a, b in zip(pts, pts[1:] + pts[:1])
                    )
                    < 0
                ):
                    pts.reverse()
                posts.append(
                    [
                        "posto" + name.group(1),
                        int(t.get("building:levels", "2")),
                        [c for p in pts for c in p],
                    ]
                )
            return
        # Roads already contains named paths, crossings and separate cycleways.
        if t.get("highway") == "footway" and not t.get("name"):
            if (
                t.get("area") == "yes"
                or t.get("footway") in ("crossing", "traffic_island")
                or t.get("foot") in ("no", "private")
                or t.get("access")
                in ("private", "no", "customers", "permissive", "military")
                or t.get("level", "0") != "0"
                or t.get("layer", "0") != "0"
                or t.get("covered") == "yes"
            ):
                return
            try:
                width = max(0.91, min(5, float(t.get("width", "1.68").replace(",", ".").removesuffix(" m"))))
            except ValueError:
                width = 1.68
            pts = [point(n) for n in w.nodes]
            if len(pts) < 2 or not all(inside(*p) for p in pts):
                return
            if sum(math.dist(a, b) for a, b in zip(pts, pts[1:])) < 3:
                return
            finish = {
                "concrete": 1,
                "concrete:plates": 1,
                "asphalt": 5,
                "unhewn_cobblestone": 3,
                "cobblestone:flattened": 3,
                "compacted": 4,
                "gravel": 4,
                "fine_gravel": 4,
                "paving_stones": 2,
                "cobblestone": 3,
                "sett": 3,
                "unpaved": 4,
                "ground": 4,
                "dirt": 4,
            }.get(t.get("surface"), 0)
            row = [w.id, width, finish, [v for p in pts for v in p]]
            if t.get("tactile_paving") == "yes":
                row.append(1)
            walks.append(row)
            return
        if t.get("power") == "line":
            large = t.get("voltage") in ["345000", "500000"]
            count = int(t.get("cables", "3"))
            for a, b in zip(w.nodes, list(w.nodes)[1:]):
                if a.ref not in towers or b.ref not in towers:
                    continue
                ends = [towers[a.ref], towers[b.ref]]
                length = math.dist(ends[0][:2], ends[1][:2])
                if length < 12:
                    continue
                for p in ends:
                    if len(p) == 3:
                        p[2] = p[2] or (49 if large else 32)
                        p.append(ground(*p[:2]))
                if min(p[3] for p in ends) < 0.15:
                    continue
                # Test the lowest conductor against the 5 m terrain lattice along its span.
                top = [p[2] * 0.63 + p[3] for p in ends]
                sag = min(18, length * 0.033)
                a, b = ends
                for j in range(5, int(length), 5):
                    f = j / length
                    h = top[0] * (1 - f) + top[1] * f - 4 * sag * f * (1 - f)
                    if (
                        h
                        < ground(a[0] * (1 - f) + b[0] * f, a[1] * (1 - f) + b[1] * f)
                        + 7
                    ):
                        break
                else:
                    spans.append([count, *ends])
            return
        rail = t.get("railway")
        if rail in ("rail", "tram", "subway", "light_rail"):
            if (
                t.get("layer", "0") != "0"
                or t.get("service") in ("yard", "crossover")
                or t.get("usage") == "tourism"
                and t.get("access") == "private"
            ):
                return
            if rail == "tram":
                mode = (
                    "bonde"
                    if t.get("gauge") == "1100"
                    else "vlt" if t.get("gauge") == "1435" else None
                )
            else:
                mode = (
                    "corcovado"
                    if rail == "light_rail"
                    else (
                        "electric"
                        if t.get("electrified") == "contact_line"
                        else "track"
                    )
                )
            width = {"1000": 1, "1100": 1.1, "1435": 1.435, "1600": 1.6}.get(
                t.get("gauge"), 1.6
            )
        else:
            mode = (
                "wire"
                if t.get("power") == "minor_line"
                else (
                    "steps"
                    if t.get("highway") == "steps"
                    else "roundabout" if t.get("junction") == "roundabout" else None
                )
            )
            if not mode:
                return
            try:
                width = max(0.9, min(4, float(t.get("width", "1.65"))))
            except ValueError:
                width = 1.65
        if not mode:
            return
        pts = [point(n) for n in w.nodes]
        if len(pts) < 2 or not any(inside(*p) for p in pts):
            return
        if mode == "roundabout":
            nodes.extend([x, z, mode] for x, z in pts if inside(x, z))
            return
        # Bound index rectangles while keeping each original segment intact.
        part = []
        station = 0
        for a, b in zip(pts, pts[1:]):
            if not inside(*a) or not inside(*b):
                if part:
                    lines.append([mode, width, part])
                part = []
                station = 0
                continue
            if a == b:
                continue
            if not part:
                part.append(a)
            part.append(b)
            station += math.dist(a, b)
            if station >= 310 and mode not in ("wire", "steps"):
                lines.append([mode, width, part])
                part = []
                station = 0
        if part:
            lines.append([mode, width, part])


Streets().apply_file(sys.argv[1], locations=True)
# A numbered post can be tagged at both a facility node and its shell.
for label, levels, ring in posts:
    x, z = [round(sum(ring[k::2]) * 2 / len(ring), 1) for k in [0, 1]]
    if not any(k == label and math.dist((x, z), (a, b)) < 30 for a, b, k in nodes):
        nodes.append([x, z, label])
(out / "ruas.bin").write_bytes(
    gzip.compress(
        json.dumps([nodes, lines, spans, walks, posts, crossings], separators=(",", ":")).encode(),
        mtime=0,
    )
)
print(
    Counter(p[2] for p in nodes),
    Counter(p[0] for p in lines),
    len(spans),
    len(walks),
    len(posts),
)
for k in ("bonde", "vlt", "track", "electric", "corcovado"):
    print(
        k,
        round(
            sum(
                math.dist(a, b)
                for mode, _, pts in lines
                if mode == k
                for a, b in zip(pts, pts[1:])
            )
            / 1000,
            2,
        ),
        "km",
        next((pts[0] for mode, _, pts in lines if mode == k), None),
    )
