from pathlib import Path
import numpy as np
import cv2
from pyproj import Transformer

root = Path("../scratch/data")
out = Path("public/data")
out.mkdir(exist_ok=True, parents=True)
# Metres, SIRGAS 2000 / UTM zone 23S. World Z increases southwards.
west, north = 620000, 7488000
width, depth = 80000, 48000


def cells():
    for j in range(24):
        for i in range(40):
            yield i, j


def tile(i, j, kind):
    path = out / kind
    path.mkdir(exist_ok=True)
    return path / f"{i}_{j}"


def project(x, y):
    return x - 660000, 7464000 - y
