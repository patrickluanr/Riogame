"""Build the linear surfaceAtlas from Poly Haven CC0 1K maps (Pillow + NumPy)."""

from pathlib import Path
from urllib.request import urlretrieve
import numpy as np
from PIL import Image

# Shader indices in src/shaders.ts. First row starts at GL v=0.
sources = [
    "asphalt_04", "concrete_pavement_02", "concrete_wall_004",
    "brick_wall_006", "concrete_tile_facade", "clay_roof_tiles_02",
    "dark_rock_02", "coast_sand_01", "grass_ground", "bark_brown_01",
]
cache = Path(".cache/surface")
cache.mkdir(parents=True, exist_ok=True)
atlas = Image.new("RGBA", (3840, 1536))


def channel(source, kind):
    path = cache / f"{source}_{kind}.jpg"
    if not path.exists():
        urlretrieve(f"https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/"
                    f"{source}/{source}_{kind}_1k.jpg", path)
    with Image.open(path) as image:
        assert image.size == (1024, 1024)
        return image.convert("RGB" if kind == "nor_gl" else "L").resize(
            (704, 704), Image.Resampling.LANCZOS)


for i, source in enumerate(sources):
    x, y, _ = channel(source, "nor_gl").split()
    tile = Image.merge("RGBA", (x, y, channel(source, "rough"), channel(source, "ao")))
    # Wrap all four edges through mip 5, including the corners.
    pixels = np.pad(np.asarray(tile), ((32, 32), (32, 32), (0, 0)), mode="wrap")
    atlas.paste(Image.fromarray(pixels), (768 * (i % 5), 768 * (1 - i // 5)))
atlas.save("public/materials/surface.webp", lossless=True, exact=True)
