"""Join IPP districts and SABREN boundaries to roofs. Subtract the rendered street
strips once, on the same 10 cm coordinate grid as the source, for every LOD.
Run after streetscape.py and roadClearance.mjs. See DATA.md for sources.
"""

from pathlib import Path
from collections import Counter
import numpy as np
import shapely as sh
import gzip, json, os, subprocess, requests

root = Path(os.getenv("RIO_DATA", "../scratch/data"))
out = Path("public/data")
target = out / "context"
target.mkdir(exist_ok=True)
clear = json.loads((out / "clearance.json").read_text())
# Architectural families, not guesses at the identity of individual owners.
families = {
    2: "Centro|Saúde|Gamboa|Santo Cristo|Lapa|Glória|Catete|Cidade Nova|Paquetá",
    14: "Copacabana|Leme",
    15: "Ipanema|Leblon",
    3: "Flamengo|São Conrado|Botafogo|Laranjeiras",
    4: "Barra da Tijuca|Recreio dos Bandeirantes|Barra Olímpica|Camorim|Jacarepaguá",
    6: "Campo Grande|Santa Cruz|Cosmos|Paciência|Inhoaíba|Guaratiba|Pedra de Guaratiba|Sepetiba|Senador Vasconcelos|Santíssimo|Bangu|Padre Miguel|Realengo|Senador Camará|Magalhães Bastos|Vargem Grande|Vargem Pequena|Jardim Sulacap|Deodoro|Grumari|Vila Militar|Barra de Guaratiba",
    7: "Santa Teresa|Cosme Velho|Jardim Botânico|Gávea|Alto da Boa Vista|Urca|Itanhangá|Joá|Humaitá|Lagoa",
    13: "Caju|Benfica|São Cristóvão|Manguinhos|Bonsucesso|Cordovil|Pavuna|Parada de Lucas|Vigário Geral|Fazenda Botafogo|Galeão|Acari|Cidade Universitária",
    0: "Vila Isabel|Tijuca|Maracanã|Grajaú|Andaraí|Méier|Praça da Bandeira|Cachambi|Rio Comprido",
}
profiles = {n: k for k, names in families.items() for n in names.split("|")}


def zones(name, service):
    f = root.parent / (name + ".json")
    if not f.exists():
        response = requests.get(
            "https://pgeo3.rio.rj.gov.br/arcgis/rest/services/" + service + "/query",
            params=dict(
                where="1=1",
                outFields="nome",
                outSR=31983,
                geometryPrecision=1,
                f="json",
            ),
            timeout=180,
        )
        response.raise_for_status()
        f.write_bytes(response.content)
    data = json.loads(f.read_bytes())
    assert not data.get("exceededTransferLimit")
    codes = []
    shapes = []
    for feature in data["features"]:
        rings = feature["geometry"]["rings"]
        parts = [
            sh.make_valid(
                sh.Polygon(np.asarray(r) * [1, -1] + [-660000, 7464000])
            ).buffer(0)
            for r in rings
            if len(r) > 3
        ]
        geo = parts[0]
        for part in parts[1:]:
            geo = geo.symmetric_difference(part)
        for p in sh.get_parts(geo):
            shapes.append(p)
            codes.append(
                profiles.get(feature["attributes"]["nome"], 5)
                if name == "bairros"
                else 1
            )
    return sh.STRtree(shapes), np.array(codes)


districts = zones("bairros", "Cartografia/Limites_administrativos/MapServer/4")
communities = zones("favelas", "SABREN/Limites_de_Favelas/FeatureServer/13")
tags, polys = zip(*json.load(gzip.open(root / "uses.json.gz")))
uses = sh.STRtree([sh.Polygon(p) for p in polys]), np.array(tags)
summary = Counter()
stats = Counter()


def process(key, quads, corners):
    col, row = key % 40, key // 40
    origin = np.array([col * 2000 - 40000, row * 2000 - 24000])
    name = f"{col}_{row}.bin"
    src = np.frombuffer(gzip.open(out / "buildings" / name).read(), "<i2").tolist()
    skip = set(clear.get(str(key), []))
    coords = []
    ends = [0]
    polys = [0]
    start = []
    i = 0
    while i < len(src):
        k = i
        i += 4
        for _ in range(src[k]):
            m = src[i]
            i += 1
            if k not in skip:
                coords.extend(src[i : i + 2 * m])
                ends.append(ends[-1] + m)
            i += 2 * m
        if k not in skip:
            polys.append(polys[-1] + src[k])
            start.append(k)
    if not start:
        (target / name).write_bytes(gzip.compress(b"", mtime=0))
        return
    pts = np.asarray(coords).reshape(-1, 2) * 0.1 + origin
    roofs = sh.from_ragged_array(
        sh.GeometryType.POLYGON, pts, (np.array(ends), np.array(polys))
    )
    centers = sh.point_on_surface(roofs)
    codes = np.zeros(len(roofs), int)
    for tree, values in (districts, communities):
        a, b = tree.query(centers, predicate="covered_by")
        codes[a] = values[b]
    areas = sh.area(roofs)
    height = np.array([src[k + 2] for k in start])
    codes[(codes == 13) & ((areas < 470) | (height > 182))] = 5
    codes[(codes == 6) & (areas > 1300) & (height < 170)] = 13
    tree, values = uses
    a, b = tree.query(centers, predicate="within")
    ratio = sh.area(tree.geometries[b]) / np.maximum(areas[a], 1)
    ok = (ratio > 0.4) & (ratio < 2.4) & ((values[b] < 11) | (codes[a] == 0))
    codes[a[ok]] = values[b[ok]]
    stats["typed"] += int(ok.sum())
    summary.update(codes.tolist())
    repl = {}
    if quads:
        roads = sh.polygons(np.asarray(quads))
        if corners:
            roads = np.concatenate((roads, [sh.Polygon(c) for c in corners]))
        bad = ~sh.is_valid(roads)
        if bad.any():
            roads[bad] = sh.buffer(roads[bad], 0)
        a, b = sh.STRtree(roads).query(roofs, predicate="intersects")
        keys, ix = np.unique(a, return_index=True)
        if len(keys):
            bad = ~sh.is_valid(roofs[keys])
            roofs[keys[bad]] = sh.buffer(roofs[keys[bad]], 0)
            # Remove only the overlap with an at-grade carriageway. No cutting underneath viaducts.
            masks = sh.buffer(roads, 0.16, join_style="mitre", mitre_limit=1.5)
            blocks = np.array(
                [
                    sh.union_all(masks[b[l:r]]) if r - l > 1 else masks[b[l]]
                    for l, r in zip(ix, [*ix[1:], len(a)])
                ]
            )
            cuts = sh.difference(roofs[keys], blocks, grid_size=0.1)
            cuts = sh.orient_polygons(sh.set_precision(cuts, 0.1))
            for j, g in zip(keys, cuts):
                k = start[j]
                if (
                    key == 470
                    and src[k : k + 3] == [3, 80, 254]
                    and src[k + 4 : k + 7] == [372, 16444, 8085]
                ):
                    continue
                words = []
                for p in sh.get_parts(g):
                    if p.geom_type != "Polygon" or p.area < max(
                        7.5, min(18, areas[j] * 0.13)
                    ):
                        continue
                    words.extend([len(p.interiors) + 1, *src[k + 1 : k + 4]])
                    for ring in (p.exterior, *p.interiors):
                        xy = (
                            np.rint((np.asarray(ring.coords)[:-1] - origin) * 10)
                            .astype(int)
                            .ravel()
                            .tolist()
                        )
                        assert len(xy) >= 6 and min(xy) >= -32768 and max(xy) < 32768
                        words.extend([len(xy) // 2, *xy])
                assert len(words) < 32768
                repl[j] = words
                stats["trimmed" if words else "occluded"] += 1
    packed = []
    for j, code in enumerate(codes.tolist()):
        if j in repl:
            words = repl[j]
            packed.extend([-code - 1, len(words), *words])
        else:
            packed.append(code)
    (target / name).write_bytes(
        gzip.compress(
            np.asarray(packed, dtype="<i2").tobytes(), compresslevel=6, mtime=0
        )
    )
    stats["roofs"] += len(start)


proc = subprocess.Popen(
    ["node", "--experimental-transform-types", "scripts/carriageways.mjs"],
    stdout=subprocess.PIPE,
)
for i, line in enumerate(proc.stdout):
    key, quads, corners = json.loads(line)
    process(key, quads, corners)
    if i % 20 == 0:
        print(i, key, stats, flush=True)
assert proc.wait() == 0
print(summary, stats)
