"""Pack the 2 m OSM surface and Sentinel park vegetation into 8 km sheets."""
import gzip
import sys
from pathlib import Path

import numpy as np
import rasterio

root = Path(sys.argv[1])
out = Path('public/data/groundcover')
out.mkdir(exist_ok=True)
land = np.memmap(root / 'surface.bin', dtype='uint8', mode='r', shape=(24000, 40000))
totals = np.zeros(4, dtype=np.int64)
with rasterio.open(root / 'PQ.tif') as satellite:
    for j in range(6):
        for i in range(10):
            surface = land[j*4000:(j+1)*4000, i*4000:(i+1)*4000]
            r, g, b = satellite.read(window=rasterio.windows.Window(
                2000 + i*800, 1204 + j*800, 800, 800)).astype('int16')
            vegetated = (g-r > 4) & (g > b) & (g > 18) & (r < 126)
            park = (surface == 50) & vegetated.repeat(5, 0).repeat(5, 1)
            # 1 lawn, 2 rough, 3 forest. Do not reinterpret water or sand.
            mask = ((surface == 70) | park).astype('uint8')
            # A green park polygon can be densely wooded. Use the same
            # spectral criteria as canopy.py, reserving shorter turf for
            # open, brighter areas and rough grass for intermediate cover.
            dense = vegetated & (g-r > 6) & (r < 82)
            mask[park & (r < 102).repeat(5, 0).repeat(5, 1)] = 2
            mask[park & dense.repeat(5, 0).repeat(5, 1)] = 3
            mask[surface == 95] = 2
            mask[surface == 110] = 3
            # Four adjacent samples per byte. Keep row offsets constant
            # even on unoccupied sheets to avoid lookups or missing URLs.
            packed = mask[:, ::4] | mask[:, 1::4] << 2 | mask[:, 2::4] << 4 | mask[:, 3::4] << 6
            totals += np.bincount(mask.ravel(), minlength=4)
            (out / f'{j*10+i}.bin').write_bytes(gzip.compress(packed.tobytes(), 6, mtime=0))
print(totals)
