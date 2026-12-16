from geodata import *
from mapbox_vector_tile.decoder import TileData
import mercantile

tr = Transformer.from_crs(3857, 31983, always_xy=True)
s = np.zeros((4800, 8000), "uint8")
for path in (root / "osm").glob("*.pbf"):
    if not path.stat().st_size:
        continue
    x, y = map(int, path.stem.split("-"))
    b = mercantile.xy_bounds(x, y, 14)
    a = TileData(path.read_bytes())
    for layer in a.tile.layers:
        if layer.name != "landcover":
            continue
        for f in layer.features:
            p = {
                layer.keys[k]: a.parse_value(layer.values[v]) for k, v in zip(f.tags[::2], f.tags[1::2])
            }
            if p.get("class") != "sand" or f.type != 3:
                continue
            g = a.parse_geometry(f.geometry, f.type, 4096, False, None)
            for poly in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]):
                lines = []
                for ring in poly:
                    xy = np.array(ring) * (b.right - b.left) / 4096 + [b.left, b.bottom]
                    xx, yy = tr.transform(*xy.T)
                    lines.append(np.int32(np.column_stack(((xx - west) / 10, (north - yy) / 10))))
                cv2.fillPoly(s, lines, 255)
for i, j in cells():
    a = s[j * 200 : j * 200 + 200, i * 200 : i * 200 + 200] > 0
    if not a.any():
        continue
    path = tile(i, j, "color").with_suffix(".webp")
    if not path.exists():
        continue
    im = cv2.imread(str(path))
    im[a] = np.array([161, 200, 224]) + np.expand_dims(
        np.clip((im[a].mean(1) - 165) * 0.14, -11, 20), -1
    )
    cv2.imwrite(str(path), im, [cv2.IMWRITE_WEBP_QUALITY, 94])
