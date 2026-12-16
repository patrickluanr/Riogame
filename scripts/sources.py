"""Fetch Copernicus and OpenFreeMap source tiles."""

from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import requests, threading, time, itertools
import mercantile

root = Path("../scratch/data")
(root / "osm").mkdir(parents=True, exist_ok=True)
local = threading.local()


def save(args):
    url, dest = args
    if dest.exists():
        return
    if not hasattr(local, "s"):
        local.s = requests.Session()
    for i in range(5):
        try:
            r = local.s.get(url, timeout=90)
            if r.status_code in (204, 404) and dest.suffix == ".pbf":
                dest.touch()
                return
            r.raise_for_status()
            dest.write_bytes(r.content)
            time.sleep(0.23)
            return
        except Exception as e:
            print(e, flush=True)
            time.sleep(2**i)
    raise Exception(url)


def inputs():
    for sq in [
        "S23_00_W044",
        "S23_00_W043",
        "S24_00_W044",
        "S22_00_W044",
        "S23_00_W045",
        "S24_00_W045",
    ]:
        fn = "Copernicus_DSM_COG_10_" + sq + "_00_DEM"
        yield f"https://copernicus-dem-30m.s3.amazonaws.com/{fn}/{fn}.tif", root / (sq + ".tif")
    for grid in ["PQ", "QQ"]:
        yield f"https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/23/K/{grid}/2024/8/S2B_23K{grid}_20240805_0_L2A/TCI.tif", root / (
            grid + ".tif"
        )
    for x, y in itertools.product(range(6196, 6236), range(9252, 9276)):
        yield f"https://tiles.openfreemap.org/planet/20261122_124456_pt/14/{x}/{y}.pbf", root / f"osm/{x}-{y}.pbf"


if __name__ == "__main__":
    with ThreadPoolExecutor(6) as pool:
        for i, _ in enumerate(pool.map(save, inputs())):
            if i % 100 == 0:
                print(i, flush=True)
