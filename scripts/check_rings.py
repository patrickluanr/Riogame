"""Discard collapsed survey rings after the final conversion to decimeters."""

from array import array
import gzip, json
from geodata import out

p = out / "buildings.json"
meta = json.loads(p.read_text())
removed = 0
for id, counts in meta["cells"].items():
    path = out / "buildings" / f"{int(id)%40}_{int(id)//40}.bin"
    src = array("h", gzip.open(path).read())
    dst = array("h")
    i = 0
    while i < len(src):
        begin = i
        n, b, h, t = src[i : i + 4]
        i += 4
        good = []
        for m in range(n):
            size = src[i] * 2
            vertices = src[i + 1 : i + 1 + size]
            winding = sum(
                vertices[j - 2] * vertices[j + 1] - vertices[j - 1] * vertices[j]
                for j in range(0, size, 2)
            )
            if winding:
                good.append(m)
            i += 1 + size
        if len(good) == n:
            dst.extend(src[begin:i])
        elif 0 not in good:
            removed += 1
            counts[0] -= 1
            counts[1] -= int(h >= 160)
        else:
            dst.extend([len(good), b, h, t])
            idx = begin + 4
            for m in range(n):
                end = idx + 1 + src[idx] * 2
                if m in good:
                    dst.extend(src[idx:end])
                idx = end
    if len(src) != len(dst):
        print(path, len(src), len(dst), flush=True)
        path.write_bytes(gzip.compress(dst.tobytes(), 6, mtime=0))
meta["envelope"]["roofPolygons"] -= removed
p.write_text(json.dumps(meta, separators=(",", ":")))
