from geodata import *
import gzip

for file in sorted((out / "streets").glob("*.png")):
    im = cv2.imread(str(file), 0)
    im = np.where(im > 250, 255, im // 24 * 24).astype("uint8")
    file.with_suffix(".bin").write_bytes(gzip.compress(im.tobytes(), 5, mtime=0))
    file.unlink()
