"""Generate a quiet chart background directly from the street and land layers."""

from geodata import *
import gzip

cv2.setNumThreads(2)
surface = np.memmap(root / "surface.bin", "uint8", mode="r", shape=(depth // 2, width // 2))
s = surface[5::10, 5::10]
road = np.zeros((2400, 4000), np.uint8)
for i, j in cells():
    p = tile(i, j, "streets").with_suffix(".bin")
    if not p.exists():
        continue
    image = np.frombuffer(gzip.decompress(p.read_bytes()), dtype="uint8").reshape(2000, 2000)
    grid = image.reshape(100, 20, 100, 20)
    road[j * 100 : j * 100 + 100, i * 100 : i * 100 + 100] = np.uint8(
        np.clip(grid.mean((1, 3)) * 0.85 + (grid.max((1, 3)) > 220) * 74, 0, 255)
    )
sat = cv2.imread(str(out / "city.webp"))
if sat is None:
    import time

    while not (out / "city.webp").exists():
        time.sleep(2)
    sat = cv2.imread(str(out / "city.webp"))
b, g, r = cv2.split(sat.astype("float32"))
wood = np.clip((g - r - 9) * 0.04, 0.0, 1.0)
light = (0.5 * g + 0.5 * r) * 0.1
chart = np.stack(
    (
        78 - 19 * wood + light + road * 0.51,
        81 + 2 * wood + light + road * 0.53,
        66 - 22 * wood + light + road * 0.53,
    ),
    -1,
)
chart[s == 255] = (69, 48, 24)
cv2.imwrite(str(out / "chart.webp"), chart.astype("uint8"), [cv2.IMWRITE_WEBP_QUALITY, 87])
