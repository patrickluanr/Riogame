"""Identify vegetated 10 m cells from the ungraded Sentinel composite, map, and DTM."""

from geodata import *
import gzip, rasterio, json

forest = np.memmap(root / "surface.bin", "uint8", mode="r", shape=(depth // 2, width // 2))
meta = []
trunks = 0
with rasterio.open(root / "PQ.tif") as ds:
    for i, j in cells():
        path = tile(i, j, "land").with_suffix(".bin")
        if not path.exists():
            continue
        dem = np.cumsum(
            np.frombuffer(gzip.decompress(path.read_bytes()), "<i2").reshape(401, -1), axis=1
        )
        if dem.max() < 0:
            continue
        s = ds.read(window=rasterio.windows.Window(2000 + i * 200, 1204 + j * 200, 200, 200)).astype(
            "float32"
        )
        r, g, b = s
        covers = forest[j * 1000 + 2 : j * 1000 + 1000 : 5, i * 1000 + 2 : i * 1000 + 1000 : 5]
        leaf = (
            ((g - r) > 6)
            & (g > b * 0.97)
            & (g > 17)
            & (r < 99)
            & (covers < 180)
            & (dem[1:400:2, 1:400:2] > 2)
        )
        road = tile(i, j, "streets").with_suffix(".bin")
        if road.exists():
            m = np.frombuffer(gzip.decompress(road.read_bytes()), "uint8").reshape(2000, 2000)
            leaf &= m.reshape(200, 10, 200, 10).mean((1, 3)) < 22
        dz, dx = np.gradient(dem.astype("float32") / 4, 5.0)
        leaf &= np.hypot(dx, dz)[1:400:2, 1:400:2] < 1.08
        if not leaf.any():
            continue
        # 1-byte raster, a value >0 specifies a vegetated pixel. Values distinguish light and dark canopy.
        q = np.where(leaf, (175 - r + g - b).clip(15, 250), 0).astype("uint8")
        tile(i, j, "trees").with_suffix(".bin").write_bytes(gzip.compress(q.tobytes(), 6, mtime=0))
        trunks += int(leaf.sum())
        meta.append(j * 40 + i)
(out / "trees.json").write_text(json.dumps(meta))
print(len(meta), trunks)
