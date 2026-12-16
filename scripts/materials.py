"""Retrieve CC0 physical materials and equirectangular sky from Poly Haven."""

from sources import root, save, ThreadPoolExecutor
from pathlib import Path
import requests, subprocess

dest = Path("public/materials")
dest.mkdir(exist_ok=True)
materials = {
    "asphalt": "asphalt_04",
    "sand": "coast_sand_01",
    "rock": "dark_rock_02",
    "grass": "grass_ground",
    "wall": "concrete_wall_004",
    "paving": "concrete_pavement_02",
    "bark": "bark_brown_01",
    "terracotta": "clay_roof_tiles_02",
    "marble": "concrete_tile_facade",
    "brick": "brick_wall_006",
    "sky": "kloofendal_48d_partly_cloudy_puresky",
    "leaf": "tree_small_02",
    "island": "island_tree_01",
}


def get(item):
    key, n = item
    j = requests.get("https://api.polyhaven.com/files/" + n).json()
    if key == "sky":
        save((j["tonemapped"]["url"], root / "sky.jpg"))
        subprocess.run(
            [
                "convert",
                str(root / "sky.jpg"),
                "-resize",
                "4096x2048",
                "-quality",
                "93",
                str(dest / "sky.jpg"),
            ],
            check=True,
        )
    elif key in ("leaf", "island"):
        for p in ["leaves_diff", "leaves_alpha"]:
            save((j[p]["1k"]["jpg"]["url"], root / f"{key}_{p}.jpg"))
        if key == "leaf":
            import shutil

            shutil.copyfile(root / "leaf_leaves_diff.jpg", dest / "foliage.jpg")
            shutil.copyfile(root / "leaf_leaves_alpha.jpg", dest / "opacity.jpg")
    else:
        save((j["Diffuse"]["1k"]["jpg"]["url"], dest / f"{key}.jpg"))
        if key in ("wall", "asphalt", "marble", "paving", "rock", "grass", "sand"):
            save((j["nor_gl"]["1k"]["jpg"]["url"], dest / f"{key}_n.jpg"))
    print(key, flush=True)


with ThreadPoolExecutor(5) as pool:
    list(pool.map(get, materials.items()))
