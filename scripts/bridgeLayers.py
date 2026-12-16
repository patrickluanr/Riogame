"""Read OSM vertical ordering for stacked road decks."""

import osmium, json, sys


class Layers(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.layers = {}

    def way(self, w):
        t = w.tags
        if "highway" in t and "bridge" in t and "layer" in t:
            try:
                self.layers[w.id] = int(t["layer"])
            except ValueError:
                pass


h = Layers()
h.apply_file(sys.argv[1])
print(len(h.layers))
json.dump(h.layers, open("public/data/deck-layers.json", "w"), separators=(",", ":"))
