from sources import root, save, ThreadPoolExecutor, mercantile

url = "https://tiles.arcgis.com/tiles/OlP4dGNtIcnD3RYf/arcgis/rest/services/Painel_de_Monitoramento_3D_Reviver_Centro__23032022__WEL/ImageServer/tile"
(root / "lidar").mkdir(exist_ok=True)
tiles = sorted(
    mercantile.tiles(-43.797, -23.088, -43.092, -22.745, 15),
    key=lambda t: (t.x - 12455) ** 2 + (t.y - 18531) ** 2,
)
if __name__ == "__main__":
    with ThreadPoolExecutor(6) as pool:
        for i, _ in enumerate(
            pool.map(save, [(f"{url}/15/{t.y}/{t.x}", root / f"lidar/{t.x}-{t.y}.pbf") for t in tiles])
        ):
            if i % 100 == 0:
                print(i, len(tiles), flush=True)
