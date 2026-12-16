"""Download public Rio IPP building measurements (CC BY 4.0) in pages."""

from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
import requests, time, gzip, threading

root = Path("../scratch/data/survey")
root.mkdir(exist_ok=True, parents=True)
src = "https://services5.arcgis.com/mgrvZxGU0bSJbVld/arcgis/rest/services/Quadras_Lotes_Edificacoes/FeatureServer/0/query"
n = 2295829
local = threading.local()


def page(start):
    if not hasattr(local, "s"):
        local.s = requests.Session()
    end = min(start + 1999, n)
    dest = root / f"{start}.json.gz"
    if dest.exists():
        return
    for attempt in range(6):
        try:
            r = local.s.get(
                src,
                params={
                    "f": "json",
                    "where": f"FID BETWEEN {start} AND {end}",
                    "outFields": "BASE,ALTURA,Tipo",
                    "geometryPrecision": 1,
                },
                timeout=45,
            )
            r.raise_for_status()
            j = r.json()
            if len(j.get("features", [])) != end - start + 1:
                raise Exception(r.text[:130])
            dest.write_bytes(gzip.compress(r.content, compresslevel=2))
            time.sleep(0.18)
            return
        except Exception as e:
            print(start, attempt, str(e)[:140], flush=True)
            time.sleep(2**attempt)
    raise Exception("No response for page " + str(start))


with ThreadPoolExecutor(6) as pool:
    for i, p in enumerate(as_completed([pool.submit(page, j) for j in range(1, n + 1, 2000)])):
        p.result()
        if i % 50 == 0:
            print(i, flush=True)
