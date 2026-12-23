"""Blender 4.3+, from the repository root
blender -b --factory-startup --python-exit-code 1 -P scripts/coast.py

The meshes are modelled in local metres, +Z towards the approach, +Y up.
Each collection has a survey anchor. Run the same script with the saved
.blend open and -- export to repack edited meshes without rebuilding them.
"""

import bpy, bmesh, os, gzip, sys, struct
from math import sin, cos, pi, tau, ceil
from mathutils import Vector

# Order also defines the two packets per site in coast.bin.
sites = [
    ("Copacabana Palace", 26700, 5030, -0.508, 3.5),
    ("Ilha Fiscal", 28078.8, -2721.4, -0.284, 2),
    ("MAM Rio", 27494.5, -866.2, -0.044, 4),
    ("Forte de Copacabana", 26072.2, 7104.4, 0.144, 3.5),
    ("Hotel Nacional", 18636.9, 8338.2, -0.112, 5.5),
    ("Glória do Outeiro", 27118.9, -7.6, -2.80659, 32.1),
    ("Palácio Guanabara", 26206.3, 1765.1, -2.016, 7.3),
]
ivory, stone, sand, slate, glass, iron, gold, leaf, wood = (
    0xFFF8E7,
    0xB5A999,
    0xDAC29A,
    0x46505D,
    0x284358,
    0x273537,
    0xDCA644,
    0x407539,
    0x795039,
)
both = (-1, 1)


def rgb(c):
    return tuple((c >> i) & 255 for i in (16, 8, 0))


def material(c, k):
    name = f"{k:02d} • {c:06x}"
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    m = bpy.data.materials.new(name)
    m["surface"] = k
    m.diffuse_color = [(v / 255) ** 2.2 for v in rgb(c)] + [1.0]
    m.use_nodes = True
    shader = m.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = m.diffuse_color
    shader.inputs["Metallic"].default_value = 0.65 if k in (3, 80) else 0.03
    shader.inputs["Roughness"].default_value = 0.18 if k in (72, 78, 82) else 0.66
    return m


def part(label, near=False):
    global batch
    batch = batches.setdefault((label, near), ([], [], []))


def solid(v, f, c, k):
    verts, faces, mats = batch
    off = len(verts)
    verts.extend((x, -z, y) for x, y, z in v)
    for face in f:
        faces.append([off + i for i in face])
        mats.append((c, k))


def loft(low, high, c, k=0):
    n = len(low)
    faces = [list(reversed(range(n))), list(range(n, 2 * n))]
    for i in range(n):
        j = (i + 1) % n
        faces.append([i, j, j + n, i + n])
    solid(low + high, faces, c, k)


def block(x, y, z, w, h, l, c, k=0, a=0, taper=1):
    def ring(height, scale):
        return [
            (
                x + scale * (i * w * cos(a) + j * l * sin(a)) / 2,
                height,
                z + scale * (j * l * cos(a) - i * w * sin(a)) / 2,
            )
            for i, j in [(-1, 1), (1, 1), (1, -1), (-1, -1)]
        ]

    loft(ring(y - h / 2, 1), ring(y + h / 2, taper), c, k)


def drum(x, y, z, r, h, c, k=0, t=None, n=16, a=0):
    def ring(radius, height):
        return [
            (
                x + radius * cos(i * tau / n + a),
                height,
                z - radius * sin(i * tau / n + a),
            )
            for i in range(n)
        ]

    loft(ring(r, y - h / 2), ring(r if t is None else t, y + h / 2), c, k)


def beam(start, end, width, c, k=0, depth=None, sides=4):
    u, v = Vector(start), Vector(end)
    axis = (v - u).normalized()
    x = axis.cross(Vector((0, 1, 0) if abs(axis.y) < 0.99 else (1, 0, 0))).normalized()
    y = axis.cross(x)

    def ring(p):
        return [
            p
            + (
                x * (width * cos(i * tau / sides + pi / sides))
                + y * ((depth or width) * sin(i * tau / sides + pi / sides))
            )
            / (2 * cos(pi / sides))
            for i in range(sides)
        ]

    loft(ring(u), ring(v), c, k)


def rail(x, z, x1, z1, y, h=1, c=iron, spacing=1.8):
    for ht in (0.31, h):
        beam((x, y + ht, z), (x1, y + ht, z1), 0.065, c, 3)
    n = ceil(((x1 - x) ** 2 + (z1 - z) ** 2) ** 0.5 / spacing)
    for i in range(n + 1):
        block(
            x + (x1 - x) * i / n, y + h / 2, z + (z1 - z) * i / n, 0.085, h, 0.085, c, 3
        )


def arch(x, y, z, r, c, th=0.2, rise=None):
    prev = None
    for i in range(11):
        p = (x + r * cos(pi * i / 10), y + (rise or r) * sin(pi * i / 10), z)
        if prev:
            beam(prev, p, th, c, 0, th * 1.2)
        prev = p


def palm(x, z, h, y=0):
    drum(x, y + h * 0.46, z, 0.3, h * 1.12, 0x866E53, 24, 0.15, 8)
    for i in range(13):
        a = i * 2.4

        def point(r, dy, w=0):
            return (
                x + cos(a) * r - sin(a) * w,
                y + h + dy,
                z + sin(a) * r + cos(a) * w,
            )

        length = h * (0.31 + 0.09 * sin(i * 3))
        drop = 1.25 * sin(i * 7)
        for s in both:
            v = [
                point(0, 0),
                point(length * 0.46, 1.32 + drop * 0.4),
                point(length, drop - 0.6),
                point(length * 0.48, 0.92 + drop * 0.4, s * 0.51),
            ]
            solid(v, [(0, 1, 3), (1, 2, 3)], (0x456C28, 0x305831, 0x64843C)[i % 3], 0)


def lamp(x, z, y=0):
    drum(x, y + 1.74, z, 0.105, 3.9, iron, 3, 0.054, 8)
    drum(x, y + 3.85, z, 0.17, 0.48, 0xFFE4AC, 73, 0.28, 6)
    drum(x, y + 4.19, z, 0.35, 0.2, iron, 3, 0.04, 6)


def pool(x, z, w, l, y):
    block(x, y - 0.18, z, w + 1.5, 0.48, l + 1.5, ivory, 70)
    block(x, y + 0.08, z, w, 0.12, l, 0x299894, 82)
    for s in both:
        for i in range(6):
            px, pz = x + s * (w / 2 + 2), z + l * (i - 2.5) / 6
            block(px, y + 0.24, pz, 2, 0.26, 0.72, ivory)
            beam(
                (px + s * 0.42, y + 0.36, pz),
                (px + s * 1.08, y + 0.94, pz),
                0.74,
                ivory,
                0,
                0.15,
            )
            if i % 2:
                drum(px + s, y + 1.2, pz, 0.04, 2.4, wood, 0, None, 6)
                drum(px + s, y + 2.5, pz, 1.5, 0.58, 0xF2DBB7, 0, 0.08, 10)


def window(x, y, z, w, h, s, trim=ivory):
    block(x, y, z, w, h, 0.2, glass, 78)
    for side in both:
        block(x, y + side * h * 0.53, z + s * 0.09, w + 0.35, 0.18, 0.34, trim)
        block(x + side * (w + 0.13) / 2, y, z + s * 0.06, 0.14, h, 0.22, trim)


def stairs(x, z, w, h, n, y=0):
    for i in range(n):
        top = y + h * (1 - i / n)
        block(x, (top + y - 0.5) / 2, z + i * 0.36, w, top - y + 0.5, 0.37, stone, 70)


def palace():
    part("Corpo principal • alas e terraços")
    plaster = 0xEFE8DA
    block(0, 12, 0, 72, 28, 29, plaster, 24)
    block(0, 28.8, -1, 65, 6.1, 24, ivory)
    block(0, 33.55, -2, 58, 4, 18, plaster)
    block(0, 36.4, -1, 13, 3.9, 12, ivory)
    for y, w, z, l in [
        (5, 73, 0, 30),
        (9, 73, 0, 30),
        (24, 73, 0, 30),
        (26, 74, 0, 31),
        (31.8, 67, -1, 25),
        (35.65, 60, -2, 19),
        (38.5, 14, -1, 13),
    ]:
        block(0, y, z, w, 0.48, l, ivory)
        block(0, y - 0.39, z, w - 0.25, 0.2, l - 0.2, stone)
    for s in both:
        for i in range(-4, 4):
            block(i * 10 + 5, 15.5, s * 15.16, 0.79, 20.8, 1.52, ivory)
            block(i * 10 + 5, 23.2, s * 15.73, 1.13, 1.1, 0.75, sand)
        for i in range(-3, 4):
            block(i * 10, 15.45, s * 15, 8.98, 20.7, 1.7, plaster)
            block(i * 10, 25.8, s * 15, 9.45, 0.52, 3, ivory)
    part("Sacadas • balaústres • esquadrias", True)
    for s in both:
        for floor in range(9):
            y = [2.6, 7.1, 11, 14.8, 18.6, 22.35, 28.67, 33.7, 36.9][floor]
            count = [21, 21, 21, 21, 21, 21, 19, 17, 3][floor]
            for i in range(-(count // 2), count // 2 + 1):
                x = i * 3.34
                z = s * (
                    (14.59 if floor == 0 else 15.92)
                    if floor < 6
                    else [12.09, 9.09, 6.08][floor - 6]
                ) - (0 if floor < 6 else [1, 2, 1][floor - 6])
                window(x, y, z, 1.65, 3.86 if not floor else 2.47, s)
                if floor in [1, 3, 5] and i % 3 != 0:
                    block(x, y - 1.29, z + s * 0.38, 2.7, 0.23, 1, ivory)
                    rail(
                        x - 1.18,
                        z + s * 0.85,
                        x + 1.18,
                        z + s * 0.85,
                        y - 1.2,
                        0.82,
                        iron,
                        0.27,
                    )
                if floor == 5:
                    arch(x, y + 1.25, z + s * 0.2, 0.97, ivory, 0.21, 0.42)
            for j in range(-3, 4):
                if floor < 8:
                    block(
                        s * ([36.05] * 6 + [32.56, 29.05])[floor],
                        y,
                        j * 3.56,
                        0.16,
                        2.4,
                        1.76,
                        glass,
                        78,
                    )
    # Raised broken pediments, corbels and inset French doors.
    for side in both:
        for i in range(-3, 4):
            x = i * 10
            for d in both:
                beam(
                    (x + d * 4.37, 26.18, side * 16.25),
                    (x, 27.19, side * 16.25),
                    0.42,
                    ivory,
                    0,
                    0.29,
                )
                for j in range(4):
                    block(
                        x + d * (j + 0.45) * 1.05,
                        25.16,
                        side * 15.97,
                        0.28,
                        0.89,
                        0.71,
                        ivory,
                    )
            block(x, 26.56, side * 15.93, 1.83, 0.96, 0.75, ivory)
            beam(
                (x, 26.63, side * 16.27),
                (x, 26.63, side * 16.38),
                0.65,
                sand,
                3,
                sides=12,
            )
        rail(-31, side * 13.7, 31, side * 13.7, 26.26, 0.78, ivory, 0.51)
        for j in range(-5, 6):
            block(j * 6, 31, side * 11.52 - 1, 0.43, 4, 0.77, ivory)
    part("Entrada e marquise")
    block(0, 4.6, 20, 18, 0.75, 9.8, ivory)
    block(0, 4.2, 20, 18.2, 0.2, 10, gold, 3)
    for s in both:
        for x in (4, 8):
            drum(s * x, 1.82, 24, 0.29, 4.8, ivory)
        for x in (10, 32):
            palm(x * s, 19.5, 11 + x * 0.09)
    part("Portas e lanternas", True)
    for x in (-8, -4, 4, 8):
        block(x, 3.76, 24.02, 0.87, 0.51, 0.94, stone)
        drum(x, 1.63, 24.38, 0.19, 0.65, 0xFFE3AB, 73)
    for i in range(-6, 7):
        block(i * 1.38, 4.04, 20, 0.09, 0.18, 9.82, wood)
    part("Piscina e solário", True)
    block(-52, 0.02, -5, 29, 0.44, 39, 0xE1CEAD, 70)
    pool(-49.55, -6.8, 12, 25.7, 0.24)
    for i in range(5):
        palm(-65, -21 + i * 8, 7 + i % 2)


def fiscal():
    mint, edge, roof = 0x9FCB99, 0xE2DFAF, 0x548975
    part("Cais e muralha")
    perimeter = [
        (-51, -25),
        (-50, 28),
        (32, 29),
        (53, 23),
        (71, 13),
        (72, 7),
        (48, -21),
    ]
    loft(
        [(x, -3, z) for x, z in perimeter],
        [(x, 0.05, z) for x, z in perimeter],
        stone,
        70,
    )
    for i, (x, z) in enumerate(perimeter):
        u, v = perimeter[i - 1]
        beam((u, 0.19, v), (x, 0.19, z), 0.71, 0x8B8271, 24, 0.4)
        if i != 1:
            rail(u, v, x, z, 0.4, 0.79, iron, 3)
    part("Galerias e torre do relógio")
    block(-2, 5, 9.5, 67, 9.8, 10, mint, 24)
    for s in both:
        x = s * 30.15 - 2
        block(x, 4, 0.7, 7.2, 10.6, 26.5, mint)
        for z in (-11, 13):
            drum(x, 5, z, 3.6, 10, mint, 0, None, 8, pi / 8)
            for y in (1, 8.4, 10):
                drum(x, y, z, 3.8, 0.38, edge, 0, None, 8, pi / 8)
            drum(x, 11, z, 3.53, 2, roof, 80, 1.2, 8)
            drum(x, 13.4, z, 0.84, 4, mint, 0, 0.05, 8)
    for y in (1.1, 8.5, 9.89):
        block(-2, y, 9.5, 67.5, 0.43, 10.6, edge)
    block(-2, 8.35, 10.3, 11, 17.5, 12, mint)
    block(-2, 20, 10.3, 7.4, 7.4, 7.4, mint)
    for y, w in ((8, 11.7), (13, 11.8), (17, 11.6), (18, 8.1), (23.7, 8.7)):
        block(-2, y, 10.3, w, 0.41, w + 0.6, edge)
    drum(-2, 29, 10.3, 4.95, 10.4, roof, 80, 0.18, 8, pi / 8)
    drum(-2, 35, 10.3, 0.12, 3.9, gold, 3)
    for s in both:
        for q in both:
            x, z = -2 + 4.82 * s, 10.3 + 5.41 * q
            drum(x, 10.3, z, 0.99, 20.3, mint, 0, None, 8)
            for y in (1, 8.4, 13, 17, 20.5):
                drum(x, y, z, 1.19, 0.38, edge, 0, None, 8)
            drum(x, 23.3, z, 1.12, 5.7, roof, 80, 0.055, 8)
            drum(x, 26.34, z, 0.15, 0.6, gold)
    part("Rendilhados • mostradores • pináculos", True)
    for side in both:
        for end in (-11, 13):
            for j in range(8):
                a = j * tau / 8
                cx = -2 + 30.15 * side
                block(
                    cx + 3.36 * cos(a),
                    4.55,
                    end - 3.36 * sin(a),
                    0.21,
                    4.92,
                    1.42,
                    glass,
                    78,
                    a,
                )
                drum(
                    cx + 3.52 * cos(a),
                    10.94,
                    end - 3.52 * sin(a),
                    0.29,
                    2.23,
                    edge,
                    0,
                    0.045,
                    6,
                )
        for i in range(11):
            block(-2 + side * (6 + i * 2.1), 9.46, 14.62, 0.59, 1.42, 0.31, edge)
        for i in range(5):
            x = -2 + side * (5 + i * 0.61)
            drum(x, 16.8, 16.01, 0.114, 2.73, edge, 0, 0.056, 6)
    for i in range(8):
        a = i * tau / 8 + pi / 8
        beam(
            (-2 + 4.99 * cos(a), 23.79, 10.3 + 4.99 * sin(a)),
            (-2, 34.5, 10.3),
            0.12,
            edge,
        )

    for s in both:
        for i in range(1, 8):
            x = -2 + s * (i * 3 + 4)
            for q in both:
                z = 9.5 + q * 5.08
                window(x, 4.08, z, 1.75, 4.9, q, edge)
                arch(x, 6.45, z + 0.12 * q, 0.98, edge, 0.19, 1.37)
                block(x + 1.44 * s, 5, z, 0.29, 8, 0.48, edge)
                block(x, 10.44, z, 0.83, 0.99, 0.52, mint)
        for j in range(6):
            block(-2 + s * 33.83, 4.47, -7 + 3.61 * j, 0.21, 4.85, 1.75, glass, 78)
        for x in (-5, -2, 1):
            for y in (4, 10.65, 15):
                window(x, y, 10.3 + 6.06 * s, 1.85, 5 if y == 4 else 2.6, s, edge)
                arch(
                    x,
                    y + (2.45 if y == 4 else 1.2),
                    10.3 + 6.29 * s,
                    0.99,
                    edge,
                    0.18,
                    1.21,
                )
        for dx, dz in ((s, 0), (0, s)):

            def face(d):
                return (-2 + d * dx, 20.97, 10.3 + d * dz)

            beam(face(3.62), face(3.91), 4.47, iron, 3, sides=24)
            beam(face(3.88), face(4), 3.88, ivory, sides=24)
            for i in range(12):
                a = tau * i / 12

                def tick(r, d):
                    return (
                        -2 + dx * d + dz * r * sin(a),
                        20.97 + r * cos(a),
                        10.3 + dz * d - dx * r * sin(a),
                    )

                beam(tick(1.46, 4.04), tick(1.8, 4.04), 0.13, iron)
                if i in [2, 10]:
                    beam(face(4.13), tick(1.36 if i == 2 else 1.03, 4.13), 0.16, iron)
    stairs(-2, 16.6, 10, 1.12, 7)
    for x in (-39, -17, 13, 33):
        palm(x, 20, 10 + x % 3)
    for i in range(7):
        lamp(-45 + i * 13, 25)


def mam():
    raw = 0xBCB4A4
    part("Pórticos em V • Reidy")
    for x in range(-65, 66, 10):
        block(x, 16.45, 0, 1.02, 1.26, 40, raw, 24)
        for s in both:
            beam((x, -0.52, 12 * s), (x, 17, 19.5 * s), 1, raw, 24, 1.17)
            beam((x, 0, 12 * s), (x, 5.56, 7.67 * s), 1.06, raw, 24, 1.35)
            block(x, 5.49, s * 6.1, 1, 0.7, 12.25, raw, 24)
            block(x, 12, s * 12.9, 0.18, 8.91, 0.19, iron, 3)
    for y in (6, 10.65, 14.2):
        block(0, y, 0, 131, 0.59, 25.9, raw, 24)
    block(0, 10.08, 0, 130.7, 7.95, 24.8, glass, 72)
    for x in range(-60, 61, 10):
        block(x, 14.7, 0, 6, 0.92, 21, raw, 24)
        block(x, 15.17, 0, 5, 0.19, 19, glass, 72)
    for x in [-60, 5]:
        block(x, 4, 0, 10, 10, 9, 0x886151, 24)
    part("Caixilharia • brises • escada helicoidal", True)
    for s in both:
        for i in range(-32, 33):
            block(i * 2, 10.14, s * 12.47, 0.079, 7.9, 0.17, 0x8A9699, 3)
        for y in (9.47, 13.04):
            block(0, y, s * 12.5, 130.9, 0.105, 0.15, iron)
        rail(-65, s * 13, 65, s * 13, 6.26)
        for j in range(7):
            block(s * 65.47, 11, -10 + j * 3.3, 0.17, 8, 1.56, raw, 24)
    drum(-26, 2.8, 3, 0.48, 6.6, raw, 24)
    for i in range(36):
        a = i * 0.164
        x, z = -26 + cos(a) * 2, 3 - sin(a) * 2
        block(x, i * 0.174, z, 3.8, 0.23, 0.68, raw, 24, a)
        block(
            -26 + cos(a) * 3.8, i * 0.174 + 0.54, 3 - sin(a) * 3.8, 0.1, 1.1, 0.1, iron
        )
        beam(
            (-26 + cos(a) * 3.8, i * 0.174 + 1, 3 - sin(a) * 3.8),
            (-26 + cos(a + 0.164) * 3.8, i * 0.174 + 1.17, 3 - sin(a + 0.164) * 3.8),
            0.078,
            iron,
        )
    part("Espelho d’água e passarela")
    block(19, -0.23, 28, 103, 0.9, 15, stone, 70)
    block(19, 0.26, 28, 102, 0.12, 14, 0x396B65, 82)
    block(5, 0.31, 28, 6.1, 0.31, 19, raw, 24)
    for i in range(4):
        for side in both:
            block(
                5,
                0.23 - i * 0.164,
                28 + side * (9.69 + i * 0.36),
                6.1,
                0.41,
                0.38,
                raw,
                70,
            )
    part("Jardins e bancos", True)
    for i in range(10):
        x = -29 + i * 10
        if abs(x - 5) > 6:
            block(x, 0.01, 39, 8, 0.85, 3, 0x517733)
            block(x, 0.47, 36.55, 4, 0.34, 0.8, raw, 24)
            for j in both:
                block(x + j * 1.5, 0.1, 36.55, 0.38, 0.6, 0.59, raw, 24)
            if i % 2 == 0:
                palm(x, 39, 8 + i * 0.27)
        for j in range(14):
            drum(
                x + sin(j * 4) * 3,
                0.34,
                28 + cos(j) * 5,
                0.42,
                0.05,
                0x719342,
                0,
                None,
                7,
            )


def flag(x, y, z, h):
    drum(x, y + h / 2, z, 0.09, h, ivory, 3, 0.045, 8)
    drum(x, y + h, z, 0.12, 0.24, gold, 3, None, 8)

    def fly(u, v, offset=0):
        return (
            x + u * 3.36,
            y + h - 1.36 + v * 1.13 - 0.24 * u,
            z + 0.21 * sin(8 * u) + offset,
        )

    for i in range(16):
        a, b = i / 16, (i + 1) / 16
        solid(
            [fly(a, -1), fly(b, -1), fly(b, 1), fly(a, 1)], [(0, 1, 2, 3)], 0x168147, 0
        )
        if 1 <= i < 15:
            for side in both:

                def point(t, d):
                    return fly(t, d * 0.85 * (1 - abs(t - 0.5) * 2.23), side * 0.028)

                solid(
                    [point(a, -1), point(b, -1), point(b, 1), point(a, 1)],
                    [(0, 1, 2, 3)],
                    0xFFCE31,
                    0,
                )
    for side in both:
        disk = [
            fly(
                0.5 + 0.124 * cos(tau * i / 18), 0.374 * sin(tau * i / 18), side * 0.061
            )
            for i in range(18)
        ]
        solid(disk, [range(18)], 0x1F427A, 0)
        for i in range(4):
            a, b = 0.39 + 0.055 * i, 0.445 + 0.055 * i
            beam(
                fly(a, 0.43 - a, side * 0.086),
                fly(b, 0.43 - b, side * 0.086),
                0.058,
                ivory,
            )


def fort():
    armor = 0x535E52
    part("Casamata • couraça")
    outline = [
        (-53, -19),
        (-43, -21),
        (-38, -17),
        (-37, 3),
        (-28, 3),
        (-27, -26),
        (-18, -35),
        (24, -34),
        (33, -31),
        (43, -25),
        (51, -13),
        (54, 0),
        (52, 11),
        (44, 23),
        (34, 31),
        (21, 35),
        (-44, 35),
        (-51, 29),
        (-53, 15),
    ]
    loft(
        [(x, -5, z) for x, z in outline],
        [(x, 6.4, z) for x, z in outline],
        0x938976,
        24,
    )
    for i, (x, z) in enumerate(outline):
        u, v = outline[i - 1]
        beam((u, 6.5, v), (x, 6.5, z), 0.97, stone, 24, 0.63)
        if x > -26:
            rail(u, v, x, z, 6.8, 1, iron, 3)
    part("Cantaria • base de granito")
    for i, (x, z) in enumerate(outline):
        u, v = outline[i - 1]
        if i in (3, 4, 5):
            continue
        length = ((u - x) ** 2 + (v - z) ** 2) ** 0.5
        for y in (-0.8, 4.81, 5.79):
            beam((x, y, z), (u, y, v), 0.39, stone, 24, 0.27)
        n = ceil(length / 4.7)
        for j in range(n):
            block(
                x + (u - x) * j / n, 2, z + (v - z) * j / n, 0.44, 6.01, 0.44, stone, 24
            )
    part("Cúpulas Krupp e canhões")
    for x, z, r, a in [
        (23, 0, 9, 0.19),
        (-7, 1, 7, 0.62),
        (-3, 23, 3, 1.45),
        (2, -23, 3, -1.26),
    ]:
        drum(x, 6.55, z, r + 1.94, 0.39, stone, 24, None, 32)
        drum(x, 6.84, z, r + 0.58, 0.38, iron, 3, None, 32)
        drum(x, 8.12, z, r, 2.32, armor, 3, r * 0.87, 32)
        drum(x, 9.65, z, r * 0.88, 0.92, armor, 3, r * 0.55, 32)
        drum(x - 1, 10.29, z, r * 0.29, 0.47, iron, 3)
        for s in (both if r > 4 else [0]):

            def at(d):
                return (
                    x + cos(a) * d - s * sin(a) * 1.62,
                    8.16 + 0.064 * d,
                    z + sin(a) * d + s * cos(a) * 1.62,
                )

            for start, end, w in [
                (0.64, 1.22, 0.185),
                (1.2, 1.58, 0.141),
                (1.56, 2.28, 0.099),
                (2.27, 2.37, 0.113),
            ]:
                beam(at(r * start), at(r * end), w * r, armor, 3, sides=12)
            beam(at(2.37 * r), at(2.38 * r), 0.083 * r, 0x111311, sides=12)
        for i in range(32):
            drum(
                x + (r + 0.2) * cos(i * pi / 16),
                7.07,
                z + (r + 0.2) * sin(i * pi / 16),
                0.1,
                0.14,
                iron,
                3,
                None,
                6,
            )
    part("Pátio de acesso • ventilação", True)
    flag(-32, 6.4, 16, 12)
    block(-32.4, -0.32, -9, 9, 0.87, 24, stone, 70)
    for i in range(6):
        z = -22 + i * 4.2
        block(-27.3, 2.46, z, 0.99, 4.8, 2.4, iron)
        for j in range(8):
            block(-27.91, 1.34 + j * 0.39, z, 0.35, 0.13, 2.5, stone)
    for i in range(8):
        x = -38 + i * 9
        drum(x, 7, 30, 0.51, 1.5, armor, 3)
        drum(x, 7.85, 30, 0.78, 0.4, iron, 3, 0.49)
        if i % 2:
            lamp(x, 32, 6.4)
    for i in range(37):
        block(
            -42, i * 0.087 - 1.1, -32.8 + i * 0.38, 4, i * 0.174 + 2.4, 0.39, stone, 70
        )
    for side in both:
        beam((-42 + side * 2, 0.95, -32.8), (-42 + side * 2, 7.23, -19.12), 0.12, iron)
        for j in range(10):
            block(
                -42 + side * 2,
                0.45 + j * 0.696,
                -32.8 + j * 1.52,
                0.11,
                1.05,
                0.11,
                iron,
            )
        for i in range(4):
            x = side * 14
            z = -15 + i * 10
            block(x, 6.67, z, 3, 0.56, 2, stone)
            for j in range(6):
                block(x - 1 + j * 0.4, 7, z, 0.34, 0.16, 1.57, armor, 3)
    for x in (-19, 19):
        for z in (-23, 21):
            drum(x, 6.69, z, 3.1, 0.53, stone, 24, None, 24)
            drum(x, 7.36, z, 2.46, 1.13, armor, 3, 2.12, 24)
            drum(x, 7.84, z, 2.15, 0.24, iron, 3, None, 24)
            drum(x, 8.06, z, 2.37, 0.38, armor, 3, 1.88, 24)


def nacional():
    part("Torre cilíndrica • Niemeyer")
    drum(0, 54, 0, 17.43, 102, 0x223543, 72, None, 96)
    for y in (8.46, 100.8, 104.9, 105.76):
        drum(0, y, 0, 18.73, 0.35, ivory, 24, None, 96)
    for i in range(30):
        drum(0, 9 + i * 3.12, 0, 17.57, 0.21, 0x919398, 3, None, 96)
    part("Grelha de alumínio e coroamento", True)
    for i in range(96):
        a = tau * i / 96
        block(17.45 * cos(a), 54, -17.45 * sin(a), 0.32, 99, 0.13, 0xB8B6B1, 3, a)
        if i % 4 == 0:
            block(17 * cos(a), 102.86, -17 * sin(a), 1.4, 3.61, 0.28, ivory, 24, a)
    drum(0, 105.39, 0, 13, 0.59, slate, 3, None, 48)
    for s in both:
        block(s * 2, 106, 0, 0.6, 0.08, 7, ivory)
    block(0, 106, 0, 4, 0.09, 0.57, ivory)
    for i in range(40):
        a = i * tau / 40
        block(10 * cos(a), 106, -10 * sin(a), 0.43, 0.09, 1.62, ivory, 0, a)
    part("Embasamento • marquise de chegada")
    deck = [
        (-6, -27),
        (-32, 3),
        (-47, 29),
        (-52, 52),
        (-53, 72),
        (-25, 47),
        (-17, 42),
        (-11, 41),
        (-3, 45),
        (11, 65),
        (21, 76),
        (30, 80),
        (45, 80),
        (42, 27),
        (46, 6),
        (57, -17),
        (46, -10),
        (23, -16),
        (10, -14),
    ]
    loft([(x, -3, z) for x, z in deck], [(x, 7.7, z) for x, z in deck], 0x536264, 72)
    for i, (x, z) in enumerate(deck):
        u, v = deck[i - 1]
        for y in [3.3, 7.78]:
            beam((u, y, v), (x, y, z), 1.72, ivory, 24, 0.55)
        for j in range(6):
            block(x + (u - x) * j / 6, 3, z + (v - z) * j / 6, 0.28, 9, 0.28, stone, 24)
    loft([(x, 7.71, z) for x, z in deck], [(x, 7.83, z) for x, z in deck], 0xBBBAA5, 70)
    part("Jardins suspensos • piscina", True)
    block(-3, 7.74, 29, 45, 0.29, 20, stone, 70)
    # The pool sits on the lower, recessed apron facing Av. Niemeyer.
    apron = [
        (-46, 73),
        (-5, 73),
        (-5, 67),
        (12, 67),
        (-3, 45),
        (-14, 41),
        (-28, 49),
        (-46, 68),
    ]
    loft([(x, -2, z) for x, z in apron], [(x, 3.24, z) for x, z in apron], stone, 70)
    pool(-6, 56, 16.4, 13, 3.27)
    rail(-45, 72, -6, 72, 3.28)
    for i in range(6):
        x = -22 + i * 6
        drum(x, 7.93, 27, 2.8, 0.32, leaf, 0, None, 16)
        palm(x, 27, 6 + i % 3, 8)
    for j in range(14):
        block(-20, 1.49 - j * 0.094, 73 + j * 0.39, 7, 3.49 - j * 0.188, 0.4, stone, 70)
    for i in range(7):
        x = 23 + sin(i * 1.6) * 7
        z = 14 + 8 * i
        drum(x, 7.85, z, 5, 0.6, 0x53773A, 0, None, 16)
        palm(x, z, 7 + i % 3, 8)
        lamp(x + 5, z, 7.8)
    for i in range(4):
        palm(-30, 17 + 7 * i, 8, 7.8)


def gloria():
    trim = 0x9A795A
    part("Nave e capela-mor octogonais")
    for z, r, h in [(2, 8.38, 15.4), (-10, 6.64, 10.46)]:
        drum(0, h / 2 - 3, z, r, h + 6, ivory, 24, None, 8, pi / 8)
        for y in [1, h - 1, h]:
            drum(0, y, z, r + 0.33, 0.35, trim, 0, None, 8, pi / 8)
        drum(0, h + 1.7, z, r + 0.62, 3.28, 0xAE5640, 24, r * 0.29, 8, pi / 8)
        for i in range(8):
            a = i * pi / 4 + pi / 8
            block(r * cos(a), h / 2, z - r * sin(a), 0.55, h, 0.58, trim, 24, a)
            drum(r * cos(a), h + 1, z - r * sin(a), 0.56, 2.3, trim, 0, 0.055, 8)
            b = a - pi / 8
            for y in [4.4, h - 3.58]:
                block(
                    0.93 * r * cos(b),
                    y,
                    z - 0.93 * r * sin(b),
                    0.24,
                    2.62,
                    1.47,
                    glass,
                    78,
                    b,
                )
    part("Torre sineira • portal")
    block(0, 9, 13, 6.44, 23, 8.8, ivory, 24)
    for y in (1, 14.6, 15.34, 20.4, 21):
        block(0, y, 13, 7, 0.38, 9.34, trim)
    for s in both:
        for q in both:
            block(s * 3.06, 10.67, 13 + q * 4.3, 0.47, 21.4, 0.5, trim)
            drum(s * 3.06, 22.2, 13 + q * 4.3, 0.54, 2.7, trim, 0, 0.065, 8)
        block(3.25 * s, 17.75, 13, 0.25, 3.96, 2, iron)
        window(1.67 * s, 10.42, 17.46, 1.32, 2.95, 1, trim)
    block(0, 17.61, 17.46, 1.96, 3.4, 0.31, iron)
    arch(0, 19.14, 17.69, 1, trim, 0.21)
    drum(0, 22, 13, 4.37, 1.93, ivory, 0, 2.32, 8, pi / 8)
    drum(0, 24.28, 13, 2.32, 2.64, ivory, 0, 0.28, 8, pi / 8)
    block(0, 26.29, 13, 0.14, 2.25, 0.16, iron)
    block(0, 26.62, 13, 1.41, 0.14, 0.16, iron)
    block(0, 3, 17.61, 3, 4.53, 0.33, wood)
    arch(0, 5.11, 17.82, 1.78, trim, 0.52)
    for s in both:
        drum(1.73 * s, 3, 17.86, 0.3, 4.4, trim)
    part("Adro • escadaria e mirante", True)
    for side in both:
        for i in range(3):
            block(
                side * 1.75,
                1.12 + i * 0.28,
                17.96,
                1.05 - 0.13 * i,
                0.23,
                1 - 0.1 * i,
                trim,
            )
        for y in (2.3, 4.19):
            block(side * 0.75, y, 17.82, 1.19, 1.58, 0.19, 0x52372C)
            block(side * 0.75, y, 17.93, 0.97, 1.33, 0.12, wood)
        drum(side * 2.89, 21.27, 17.12, 0.57, 0.41, stone)
    block(0, 3.06, 17.94, 0.094, 4.33, 0.22, gold, 3)
    for i in range(9):
        a = i * pi / 8
        beam(
            (0, 5.12, 17.79), (1.48 * cos(a), 5.12 + 1.47 * sin(a), 17.79), 0.065, wood
        )
    # Continuous approach matched to the 5 m fall on the north face.
    for i in range(34):
        top = 1.15 - i * 0.184
        block(
            0,
            top / 2 - 3.6,
            18.08 + i * 0.33,
            6 + i * 0.093,
            top + 7.2,
            0.34,
            stone,
            70,
        )
    for s in both:
        beam((s * 2.94, 2.13, 18.08), (s * 4.48, -3.942, 28.97), 0.29, trim)
        for i in range(12):
            block(
                s * (2.94 + i * 0.14),
                1.62 - i * 0.552,
                18.08 + i * 0.99,
                0.17,
                1.1,
                0.17,
                ivory,
            )
    for s in both:
        block(s * 9.7, -1.47, 1, 3.9, 3.48, 34, stone, 70)
        rail(s * 11.6, -16, s * 11.6, 18, 0.26)
        for i in range(4):
            lamp(s * 10.85, -14 + i * 10, 0.25)


def guanabara():
    plaster = 0xF0D69E
    part("Alas e pavilhões")
    block(0, 4, -12, 28, 14, 24, plaster, 24)
    block(0, 4, 10, 51.8, 15, 20.3, plaster, 24)
    for y, w in [(1, 52), (5, 52.2), (10.56, 52.3), (11.6, 52.7)]:
        block(0, y, 10, w, 0.45, 21, ivory)
    block(0, 11.99, -12, 29, 2, 25, 0xAE674D, 24, 0, 0.66)
    for s in both:
        x = s * 19.25
        block(x, 5.39, 16, 12.21, 15.77, 12.22, plaster, 24, pi / 4)
        for y in [1.2, 5.32, 12.76, 13.46]:
            block(x, y, 16, 12.85, 0.48, 12.85, ivory, 0, pi / 4)
        for y, r, t, h in [(14, 9, 8, 1), (16.4, 8, 6.4, 4), (19.14, 6.4, 3.6, 1.5)]:
            drum(x, y, 16, r, h, slate, 3, t, 8)
            drum(x, y + h / 2, 16, t + 0.16, 0.21, stone, 3, None, 8)
        drum(x, 20.44, 16, 1.51, 1.2, iron, 3, 0.31, 8)
        drum(x, 22, 16, 0.105, 2.4, gold, 3)
        for i in range(8):
            a = i * pi / 4
            beam(
                (x + cos(a) * 8.2, 14, 16 + sin(a) * 8.2),
                (x + cos(a) * 6.37, 18.48, 16 + sin(a) * 6.37),
                0.13,
                ivory,
            )
        for j in range(6):
            for y in [3, 8.13]:
                block(s * 25.95, y, 1.22 + j * 2.44, 0.2, 2.86, 1.45, glass, 78)
        for q in both:
            a = q * pi / 4
            for j in (-1, 0, 1):
                for y in (2.77, 8.53):

                    def pos(u, d):
                        return (
                            x + cos(a) * u + sin(a) * d,
                            y,
                            16 - sin(a) * u + cos(a) * d,
                        )

                    block(*pos(j * 3.52, 6.19), 1.97, 3.56, 0.18, glass, 78, a)
                    for dy in both:
                        u, v, w = pos(j * 3.52, 6.33)
                        block(u, v + dy * 1.91, w, 2.55, 0.25, 0.36, ivory, 0, a)
                        u, v, w = pos(j * 3.52 + dy * 1.29, 6.35)
                        block(u, v, w, 0.24, 4.1, 0.42, ivory, 0, a)
                u, v, w = pos(j * 3.52, 6.44)
                block(u, 5.68, w, 2.87, 0.69, 0.47, ivory, 0, a)
                block(u, 12.04, w, 0.46, 0.89, 0.56, ivory, 0, a)
    part("Pórtico • frontão")
    block(0, 6.1, 21, 9.22, 12, 3, plaster)
    for y in [5.22, 11.23, 12.18]:
        block(0, y, 23, 11, 0.39, 4, ivory)
    for x in (-4.39, -3.29, 3.29, 4.39):
        drum(x, 6, 24.45, 0.36, 11.68, ivory)
        for y in (0.9, 5.53, 10.68):
            block(x, y, 24.45, 0.94, 0.59, 0.92, sand)
    for s in both:
        beam((s * 5.75, 12.28, 24.48), (0, 15.4, 24.48), 1.07, ivory, 0, 0.45)
    beam((0, 13, 23), (0, 13, 24.84), 2.15, gold, 3, sides=12)
    part("Serralheria • varanda • gradil", True)
    flag(0, 12.33, 22, 11)
    for i in range(-4, 5):
        x = i * 3
        for y in [2.75, 7.99]:
            z = 22.64 if abs(i) < 2 else 20.23
            window(x, y, z, 1.94, 3.3, 1)
            arch(x, y + 1.56, z + 0.22, 1.09, ivory, 0.25, 0.67)
            block(x * 1.05, y, -24.09, 1.85, 2.97, 0.21, glass, 78)
    rail(-12, 21, 12, 21, 5.13, 1.26, iron, 0.28)
    rail(-4.22, 24.93, 4.22, 24.93, 5.35, 1.07, iron, 0.21)
    stairs(0, 24.65, 11, 0.97, 6)
    for s in both:
        palm(s * 12, 28, 13)
        palm(s * 26, 26, 10)
        rail(s * 5, 31, s * 30, 31, 0, 2, iron, 0.22)
        for i in range(5):
            x = s * (5 + i * 6.25)
            block(x, 0.98, 31, 0.64, 2.85, 0.64, ivory)
            drum(x, 2.57, 31, 0.43, 0.39, sand, 0, 0.19, 8)
            if not i:
                lamp(x, 31, 1.39)
    for i in range(14):
        block(i * 2 - 13, 12.37, 20.23, 0.46, 1.46, 0.46, ivory)


def create():
    global batches
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    for (name, x, z, a, y), build in zip(
        sites, [palace, fiscal, mam, fort, nacional, gloria, guanabara]
    ):
        coll = bpy.data.collections.new(name)
        scene.collection.children.link(coll)
        root = bpy.data.objects.new(name, None)
        root.location = (x, -z, y)
        root.rotation_euler.z = -a
        coll.objects.link(root)
        batches = {}
        build()
        for (label, near), (verts, faces, tints) in batches.items():
            mesh = bpy.data.meshes.new(label)
            mesh.from_pydata(verts, [], faces)
            slots = {}
            for poly, key in zip(mesh.polygons, tints):
                if key not in slots:
                    slots[key] = len(slots)
                    mesh.materials.append(material(*key))
                poly.material_index = slots[key]
            bm = bmesh.new()
            bm.from_mesh(mesh)
            bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
            bm.to_mesh(mesh)
            bm.free()
            assert not mesh.validate(), label
            mesh.update()
            obj = bpy.data.objects.new(label, mesh)
            obj["detail"] = near
            obj.parent = root
            coll.objects.link(obj)
    scene.cursor.location = bpy.data.objects[sites[0][0]].location
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                view = area.spaces.active
                view.clip_end = 20000
                view.region_3d.view_location = scene.cursor.location + Vector(
                    (0, 0, 14)
                )
                view.region_3d.view_distance = 102
                view.shading.color_type = "MATERIAL"
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(
        filepath=os.path.abspath("models/rio-coast.blend"), compress=True
    )


def export():
    # Indexed local centimetres, RGB8, material ID and two window UV bytes.
    data = bytearray(b"RIO1")
    bpy.context.view_layer.update()
    for name, *_ in sites:
        anchor = bpy.data.objects[name].matrix_world.inverted()
        for detail in (False, True):
            vertices = {}
            indices = []
            for obj in bpy.data.collections[name].objects:
                if obj.type != "MESH" or obj["detail"] != detail:
                    continue
                mesh = obj.data
                mat = (
                    obj.matrix_local
                    if obj.parent == bpy.data.objects[name]
                    else anchor @ obj.matrix_world
                )
                palette = [
                    (
                        *[round(255 * v ** (1 / 2.2)) for v in m.diffuse_color[:3]],
                        m["surface"],
                    )
                    for m in mesh.materials
                ]
                coords = [mat @ v.co for v in mesh.vertices]
                for tri in mesh.loop_triangles:
                    color = palette[tri.material_index]
                    face = mesh.polygons[tri.polygon_index]
                    side = abs(face.normal.x) > abs(face.normal.y)
                    for idx in tri.vertices:
                        x, y, z = coords[idx]
                        u = v = 0
                        if color[3] == 78:
                            local = mesh.vertices[idx].co
                            u = 255 * int(
                                (local.y if side else local.x)
                                > (face.center.y if side else face.center.x)
                            )
                            v = 255 * int(local.z > face.center.z)
                        key = struct.pack(
                            "<3h6B",
                            round(100 * x),
                            round(100 * z),
                            round(-100 * y),
                            *color,
                            u,
                            v,
                        )
                        indices.append(vertices.setdefault(key, len(vertices)))
            data.extend(struct.pack("<II", len(vertices), len(indices)))
            data.extend(b"".join(vertices))
            data.extend(struct.pack(f"<{len(indices)}I", *indices))
    with open("public/data/coast.bin", "wb") as out:
        out.write(gzip.compress(data, 7, mtime=0))


if sys.argv[-1] != "export":
    create()
export()
