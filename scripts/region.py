"""Prepare the lower-resolution imagery around Rio and fill the southern ocean margin."""

import requests, rasterio, mercantile
from rasterio.warp import reproject, Resampling
from geodata import *
from affine import Affine
from concurrent.futures import ThreadPoolExecutor
from sources import save


def get(zone):
    if (root / (zone + ".tif")).exists():
        return
    for cal in ["20240805", "20240904", "20240909", "20240616"]:
        craft = "S2A" if cal == "20240909" else "S2B"
        url = f"https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/23/K/{zone}/{cal[:4]}/{int(cal[4:6])}/{craft}_23K{zone}_{cal}_0_L2A/TCI.tif"
        r = requests.get(url, stream=True, timeout=40)
        if r.status_code != 200:
            continue
        with open(root / (zone + ".tif"), "wb") as f:
            for data in r.iter_content(1048576):
                f.write(data)
        print("Saved", zone, url, flush=True)
        return
    print("Missing", zone, flush=True)


if __name__ == "__main__":
    grid = ["NR", "PR", "QR", "NQ", "QQ", "PQ"]
    with ThreadPoolExecutor(3) as ex:
        list(ex.map(get, grid))
    result = np.zeros((3, 1800, 2200), np.uint8)
    for key in grid:
        if not (root / (key + ".tif")).exists():
            continue
        with rasterio.open(root / (key + ".tif")) as src:
            for channel in range(3):
                reproject(
                    rasterio.band(src, channel + 1),
                    result[channel],
                    dst_transform=Affine(80, 0, west - 48000, 0, -80, north + 48000),
                    dst_crs="EPSG:31983",
                    resampling=Resampling.bilinear,
                    init_dest_nodata=False,
                    src_nodata=0,
                )
    bgr = result[::-1].transpose(1, 2, 0)
    cv2.imwrite(str(out / "surrounds.webp"), bgr, [cv2.IMWRITE_WEBP_QUALITY, 88])
