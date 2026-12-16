"""Fuse IPP's 5m DTM, Copernicus GLO-30, Sentinel and the OSM shoreline in UTM."""

from geodata import *
from lidar import tiles
from rasterio.warp import reproject, Resampling
from affine import Affine
from PIL import Image
import rasterio, lerc, mercantile, os, json, gzip

cv2.setNumThreads(2)


def warp_cop(stride, shape, margin):
    arr = np.full(shape, -3, np.float32)
    for file in sorted(root.glob("S2*_00_W*.tif")):
        with rasterio.open(file) as ds:
            reproject(
                rasterio.band(ds, 1),
                arr,
                dst_transform=Affine(
                    stride, 0, west - margin - stride / 2, 0, -stride, north + margin + stride / 2
                ),
                dst_crs="EPSG:31983",
                resampling=Resampling.bilinear,
                init_dest_nodata=False,
            )
    return arr


def binary(data, path):
    a = np.rint(data * 4).astype("<i2")
    a[:, 1:] -= a[:, :-1]
    path.write_bytes(gzip.compress(a.tobytes(), 5, mtime=0))


def color(orb, land):
    # Expand the dark tropical greens in the visible composite and soften baked shadows.
    b, g, r = cv2.split(orb.astype(np.float32))
    forest = np.clip((g - r * 0.92 - 5) * 0.08, 0, 1)
    forest = np.maximum(
        forest, np.where((land >= 50) & (land <= 110), np.clip((140 - r) / 110, 0.0, 1.0), 0.0)
    )
    s = (r + g + b) / 3.0
    lift = np.clip((138 - s) * 0.26, 0, 36)
    result = np.stack(
        [
            (b * 0.78 + lift + 7) - forest * 14,
            g * 0.90 + lift + 8 + forest * 19,
            r * 0.89 + lift + 7 - forest * 4,
        ],
        -1,
    )
    sand = land == 180
    result[sand] = np.array([158, 200, 220]) + np.expand_dims(
        np.clip((s[sand] - 145) * 0.21, -28, 26), -1
    )
    result = np.uint8(result.clip(3, 248))
    result[(land == 255)] = [80, 96, 70]  # submerged terrain
    return result


def images(surface):
    full = np.zeros((depth // 10, width // 10, 3), np.uint8)
    with rasterio.open(root / "PQ.tif") as ds:
        full[:] = ds.read(window=rasterio.windows.Window(2000, 1204, 8000, 4800))[::-1].transpose(
            1, 2, 0
        )
    for y in range(0, 4800, 400):
        full[y : y + 400] = color(full[y : y + 400], surface[y * 5 + 2 : y * 5 + 2000 : 5, 2::5])
    cv2.imwrite(
        str(out / "city.webp"),
        cv2.resize(full, (4000, 2400), interpolation=cv2.INTER_AREA),
        [cv2.IMWRITE_WEBP_QUALITY, 88],
    )
    return full


def lidar():
    left = min(t.x for t in tiles)
    top = min(t.y for t in tiles)
    heights = np.full(
        ((max(t.y for t in tiles) - top + 1) * 256 + 1, (max(t.x for t in tiles) - left + 1) * 256 + 1),
        -99,
        np.float32,
    )
    for t in tiles:
        file = root / f"lidar/{t.x}-{t.y}.pbf"
        if not file.stat().st_size:
            continue
        r, a, m = lerc.decode(file.read_bytes())
        assert r == 0
        i = (t.x - left) * 256
        j = (t.y - top) * 256
        block = heights[j : j + 257, i : i + 257]
        if m is None:
            block[:] = a
        else:
            block[m] = a[m]
    bounds = mercantile.xy_bounds(left, top, 15)
    s = (bounds.right - bounds.left) / 256
    projected = np.zeros((depth // 5 + 1, width // 5 + 1), np.float32)
    reproject(
        heights,
        projected,
        src_transform=Affine(s, 0, bounds.left - s / 2, 0, -s, bounds.top + s / 2),
        src_crs="EPSG:3857",
        src_nodata=-99,
        dst_transform=Affine(5, 0, west - 2.5, 0, -5, north + 2.5),
        dst_crs="EPSG:31983",
        dst_nodata=-99,
        resampling=Resampling.bilinear,
        num_threads=2,
    )
    return projected


surface = np.memmap(root / "surface.bin", "uint8", mode="r", shape=(depth // 2, width // 2))
full = images(surface)
print("Imagery", flush=True)
ocean = cv2.resize(surface, (width // 5, depth // 5), interpolation=cv2.INTER_NEAREST)
ocean = cv2.copyMakeBorder((ocean == 255).astype("uint8"), 0, 1, 0, 1, cv2.BORDER_REPLICATE)
dist = cv2.distanceTransform(ocean, cv2.DIST_L2, 3)
dist = np.uint8(np.clip(dist[::4, ::4] * 2, 0, 255))
cv2.imwrite(str(out / "shore.png"), dist)
cop = warp_cop(20, (2401, 4001), 0)
print("Lidar", flush=True)
dem = lidar()
print("Reprojected", dem.min(), dem.max(), flush=True)
mask = np.uint8(dem <= -90)
# Smoothly feather to the regional DSM where municipal measurements end
transition = cv2.distanceTransform(1 - mask, cv2.DIST_L1, 3)
for i in range(0, dem.shape[0], 400):
    a = dem[i : i + 400]
    z = np.arange(i, i + len(a), dtype=np.float32) / 4
    x = np.arange(a.shape[1], dtype=np.float32) / 4
    c = cv2.remap(cop, *np.meshgrid(x, z), cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    w = np.clip(transition[i : i + 400] / 5, 0, 1)
    a[:] = np.maximum(c * (1 - w) + a * w, 0.85)
    a[ocean[i : i + 400] > 0] = -2.0
del mask, transition
binary(dem[::8, ::8], out / "region.bin")
outer = warp_cop(160, (901, 1101), 48000)
outer[outer < 0.25] = -3
outer[300:601, 300:801] = dem[::32, ::32]
binary(outer, out / "horizon.bin")
meta = {}
for i, j in cells():
    h = dem[j * 400 : j * 400 + 401, i * 400 : i * 400 + 401]
    if h.max() < 0:
        continue
    binary(h, tile(i, j, "land").with_suffix(".bin"))
    cv2.imwrite(
        str(tile(i, j, "color").with_suffix(".webp")),
        full[j * 200 : j * 200 + 200, i * 200 : i * 200 + 200],
        [cv2.IMWRITE_WEBP_QUALITY, 91],
    )
    meta[j * 40 + i] = round(float(h.max()))
(out / "region.json").write_text(json.dumps(meta, separators=(",", ":")))
for x, y in [(688926, 7460941), (683466, 7460687), (680000, 7462000)]:
    i = round((x - west) / 5)
    j = round((north - y) / 5)
    a = dem[j - 40 : j + 41, i - 40 : i + 41]
    print(x, y, dem[j, i], a.max(), np.unravel_index(a.argmax(), a.shape))
print(len(meta))
