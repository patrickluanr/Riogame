"""Export public storefront nodes from the BBBike Rio OSM extract."""
import gzip, json, sys, osmium
from pyproj import Transformer

project = Transformer.from_crs(4326, 31983, always_xy=True)
rows = []
class Shops(osmium.SimpleHandler):
    def node(self, node):
        t = node.tags
        kind = t.get('shop') or t.get('amenity')
        if kind not in {'pharmacy','fast_food','restaurant','cafe','ice_cream','pub','bar','bank','bakery','convenience','supermarket','clothes','shoes','books','electronics','hairdresser','beauty','optician','cosmetics','kiosk','greengrocer','mall','department_store','butcher','pet','mobile_phone','sports','jewelry','laundry','florist','furniture','variety_store','bicycle','hardware','beverages'}: return
        name = t.get('name') or t.get('brand')
        if not name or len(name)>48: return
        e,n = project.transform(node.location.lon,node.location.lat)
        x,z = round(e-660000,1), round(7464000-n,1)
        if abs(x)<40000 and abs(z)<24000: rows.append([x,z,name,kind])
Shops().apply_file(sys.argv[1])
rows.sort()
with gzip.GzipFile('public/data/lojas.bin','wb',mtime=0) as f:
    f.write(json.dumps(rows,ensure_ascii=False,separators=(',',':')).encode())
print(len(rows), [r for r in rows if (r[0]-26352)**2+(r[1]-5360)**2<100**2][:20])
