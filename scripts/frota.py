"""blender -b --factory-startup -P scripts/frota.py
Brazilian-market exterior studies. Metres, nose toward -Y in Blender.
Envelope and wheelbase targets in mm, approximate trim and styling stations.
"""
import bpy, math, base64, struct, json
from pathlib import Path
from math import sin, cos, pi, sqrt
root=Path(__file__).resolve().parents[1]
# name, length, width, height, wheelbase, front overhang, tyre radius,
# hood end / roof start / roof end / rear glass end (% length), style, grille, tail, spokes
cars=[
('VW Jetta GLI 2023',4747,1799,1478,2680,919,323,29,45,65,82,'sedan','vw','blade',10),
('Fiat Mobi Like 2023',3596,1666,1552,2305,720,290,26,41,85,97,'hatch','fiat','upright',4),
('Jeep Compass 2022',4404,1819,1641,2636,915,352,31,44,83,96,'suv','jeep','blade',5),
('Chevrolet Onix 2021',4163,1731,1476,2551,850,304,28,44,79,96,'hatch','chevy','wing',5),
('Hyundai HB20 2024',4015,1720,1470,2530,825,303,28,44,80,96,'hatch','hyundai','bridge',8),
('VW Gol G7 2019',3892,1656,1464,2467,810,290,28,43,82,96,'hatch','vw','block',5),
('Fiat Strada Volcano CD 2022',4480,1732,1608,2737,828,326,28,40,67,70,'pickup','fiat','upright',6),
('Renault Kwid 2023',3680,1579,1474,2423,720,296,27,42,82,97,'hatch','renault','block',4),
('Toyota Corolla XEi 2022',4630,1780,1455,2700,935,316,29,45,66,83,'sedan','toyota','wing',10),
('Chevrolet Prisma 2018',4282,1705,1478,2528,833,303,28,44,65,82,'sedan','chevy','block',6),
('Honda Civic G10 2020',4641,1799,1433,2700,910,323,29,46,62,87,'fastback','honda','hook',5),
('Jeep Renegade 2021',4232,1805,1666,2570,875,350,31,42,87,97,'box','jeep','cross',5),
('VW T-Cross 2022',4199,1760,1568,2651,833,332,28,43,84,97,'suv','vw','bridge',5),
('Fiat Uno Mille 2012',3693,1548,1445,2362,742,277,30,43,90,98,'box','uno','upright',4),
('Renault Logan 2020',4359,1733,1529,2635,820,310,27,41,69,84,'sedan','renault','block',5),
('Ford Ka 2019',3941,1695,1525,2491,812,296,27,44,81,97,'hatch','ford','wing',6),
('Fiat Toro Volcano 2022',4945,1845,1735,2990,958,355,30,42,67,70,'pickup','fiat','hook',9),
('Nissan Kicks 2022',4310,1760,1590,2620,903,334,29,45,79,95,'suv','nissan','hook',5)]
bpy.ops.wm.read_factory_settings(use_empty=True)
palette=[
 ('Paint',0xffffff,1),('Privacy glass',0x102233,2),('Piano black',0x131619,0),
 ('Aluminium',0xbac3ca,3),('Tyre',0x222427,0),('Running light',0xe7f4ff,4),
 ('Stop',0xf71d19,27),('Lens',0x870b10,0),('Plate',0xf5f5ef,85),
 ('Mercosul',0x0d359e,0),('Plastic',0x35383c,0),('Reverse',0xdddede,3),
 ('Indicator',0xe98217,0),('Red trim',0xce1e17,0),('Alloy',0x70777d,3)]
mats=[]
for label,rgb,k in palette:
 m=bpy.data.materials.new(label)
 m.diffuse_color=tuple((((rgb>>i)&255)/255)**2.2 for i in (16,8,0))+(1,)
 mats.append(m)
def quad(a,b,c,d,mat=0):
 faces.append(([a,b,c,d],mat))
def box(x,y,z,w,l,h,mat):
 p=[(x+i*w/2,y+j*l/2,z+k*h/2) for k in (-1,1) for j in (-1,1) for i in (-1,1)]
 for a,b,c,d in [(0,2,3,1),(4,5,7,6),(0,1,5,4),(2,6,7,3),(1,3,7,5),(0,4,6,2)]:
  quad(p[a],p[b],p[c],p[d],mat)
def bend(p):
 x,y,z=p
 u=min(1,abs(x)/W)
 q=abs(y)
 # Wrap the painted fascia around the corners. Leave the centre flat for plates.
 blend=min(1,max(0,(q-E+.53)/.46))
 corner=(max(0,u-.34)/.66)**2
 recess=(.19 if kind!='box' else .13)*corner
 tuck=max(0,.34-z)**2*1.4
 y-=math.copysign(blend*(recess+tuck),y)
 # Rising shoulder line above the doors, more pronounced on hatchbacks.
 z+=max(0,min(1,(z-.52)/.35))*max(0,min(1,(H-z)/.28))*((.034 if kind=='box' else .06)*y/E)
 return x,y,z

def split_face(pts,mat):
 # Closely follow the curved bumper on transverse strips.
 a,b,c,d=pts
 if abs(a[0]-d[0])>abs(a[0]-b[0]):a,b,c,d=b,c,d,a
 n=1 if mat==8 or max(abs(a[1]),abs(b[1]))<E-.48 else max(1,math.ceil(abs(a[0]-b[0])/.111))
 def lerp(p,q,t):return tuple(i+(j-i)*t for i,j in zip(p,q))
 for i in range(n):
  yield [bend(lerp(a,b,i/n)),bend(lerp(a,b,(i+1)/n)),bend(lerp(d,c,(i+1)/n)),bend(lerp(d,c,i/n))],mat

def build(label):
 # Export the same Blender polygon loops with millimetre coordinates.
 vertices={}; polys=[]; ids=[]
 for pts,m in (faces if label.endswith("alloy") else (part for pts,m in faces for part in split_face(pts,m))):
  indices=[]
  for p in pts:
   key=tuple(round(v*1000) for v in p)
   indices.append(vertices.setdefault(key,len(vertices)))
  if len(set(indices))>=3:
   polys.append(indices);ids.append(m)
 mesh=bpy.data.meshes.new(label)
 mesh.from_pydata([tuple(v/1000 for v in p) for p in vertices],[],polys)
 for mat in mats:mesh.materials.append(mat)
 for p,m in zip(mesh.polygons,ids):p.material_index=m
 obj=bpy.data.objects.new(label,mesh);collection.objects.link(obj)
 obj.location=offset
 data=bytearray(struct.pack('<H',len(mesh.vertices)))
 for v in mesh.vertices:data.extend(struct.pack('<hhh',*(round(q*1000) for q in v.co)))
 for p in mesh.polygons:data.extend(struct.pack('<HHHHB',*p.vertices,p.material_index))
 faces.clear()
 return obj,base64.b64encode(data).decode()
def wheel():
 n=48 if idx==0 else 24
 def pt(x,r,a):return (x*R,r*R*cos(a),r*R*sin(a))
 def strip(x,r,X,S,m):
  for j in range(n):
   a,b=j*2*pi/n,(j+1)*2*pi/n
   quad(pt(x,r,a),pt(x,r,b),pt(X,S,b),pt(X,S,a),m)
 strip(-.31,.94,-.26,1,4);strip(-.26,1,.26,1,4);strip(.26,1,.32,.94,4)
 strip(.32,.94,.33,.7,4);strip(.33,.7,.34,.65,3);strip(.34,.65,.24,.60,10)
 strip(.24,.6,.24,0,2);strip(.36,.16,.36,0,3)
 strip(.256,.537,.256,.38,14)
 strip(.267,.393,.267,.16,10)
 strip(.369,.088,.369,.023,2)
 strip(.321,.85,.322,.842,10)
 strip(.325,.757,.325,.748,10)
 box(.285*R,.462*R,0,.042*R,.159*R,.39*R,13 if idx==0 else 10)
 for j in range(5):
  a=j*pi*.4
  box(.37*R,.122*R*cos(a),.122*R*sin(a),.018*R,.032*R,.032*R,2)
 for j in range(spokes):
  a=j*2*pi/spokes
  quad(pt(.35,.31,a-.056),pt(.34,.67,a-.234),pt(.34,.67,a-.15),pt(.35,.31,a+.053),14)
 for j in range(spokes):
  a=2*pi*j/spokes
  quad(pt(.36,.12,a-.44),pt(.33,.68,a-.09),pt(.33,.68,a+.16),pt(.36,.12,a+.28),3)
  quad(pt(.36,.12,a+.07),pt(.33,.68,a+.10),pt(.33,.68,a+.16),pt(.36,.12,a+.28),14)
def body():
 truck=kind=='pickup'
 tall=kind in ['suv','box','pickup'] and brand!='uno'
 sedan=kind in ['sedan','fastback']
 belt=H*(.595 if brand=='uno' else .635 if tall else .623)
 sill=.21 if tall else .145
 A,B,C,D=[L*(q/100-.5) for q in stations]
 def arch(y):
  dist=min(abs(y-a) for a in axles)
  radius=R+.048
  return R+sqrt(max(0,radius*radius-dist*dist)) if dist<=radius+.00001 else sill
 def width(y):return W-.092*max(0,(abs(y)-E+.37)/.37)**2
 def top(y):
  if y<A:return belt-(.045 if tall else .102)*((A-y)/(E+A))**2
  if y>D:return belt+.017-.036*((y-D)/(E-D))**2
  return belt
 rows=[-E+.3,E-.3,-E+.4,E-.4,-E,-E+.056,-E+.157,A,B,C,D,E-.16,E-.055,E,0]
 for a in axles:
  rows.extend(a+s*(R+.058) for s in [-1,1])
  rows.extend(a+(R+.048)*cos(j*pi/24) for j in range(25))
 rows=sorted(set(rows))
 for s in (-1,1):
  def section(y):
   x=width(y);bottom=arch(y);h=top(y)
   flare=max(0,1-min(abs(y-a) for a in axles)/.59)**2
   crease=.024 if idx in (3,4,10,17,15) else .012
   def row(dx,f):return (s*(x+dx),y,bottom+(h-bottom)*f)
   return [row(-.03,0),row(.006,.028),row(.007,.054),row(-.003,.074),
     row(-.021,.12),row(-.025,.17),row(-.018,.21),row(-.024+flare*.017,.37),
     row(-.011+flare*.016,.63),row(-crease,.79),row(.001,.866),row(.002,.88),
     row(-.003,.897),row(-.018,.947),row(-.041,1)]
  for a,b in zip(rows,rows[1:]):
   if b-a<.00045:continue
   p,q=section(a),section(b)
   for j in range(len(p)-1):
    m=10 if j<=3 and tall else 2 if j==0 or j==4 and tall else 0
    quad(p[j],q[j],q[j+1],p[j+1],m)
   quad(p[0],q[0],(s*(W-.28),b,arch(b)),(s*(W-.28),a,arch(a)),2)
   if b<=A or a>=D:
    def deck(y,t):
     rise=(.04 if y<A else .022)*(1-t*t)
     if truck and y>=D:rise=0
     crease=.012*max(0,1-abs(t-.76)*15)
     return (s*t*(width(y)-.041),y,top(y)+rise+crease)
    strips=[0,.24,.48,.63,.72,.76,.78,.83,.884,.94,.98,1]
    for u,v in zip(strips,strips[1:]):
     quad(deck(a,u),deck(b,u),deck(b,v),deck(a,v),2 if truck and a>=D and v<=.83 else 0)
  for axle in axles:
   # Circular tub liner above the sill, clear of the tyre contact patch.
   for j in range(24):
    def tub(i,r):
     a=pi*i/24
     return (s*(W-.28),axle+r*cos(a),R+r*sin(a))
    quad(tub(j,0),tub(j,R+.05),tub(j+1,R+.05),tub(j+1,0),2)
   box(s*(W-.28),axle,(R+sill)/2,.01,.76,R-sill,2)
  # Cabin section with tapered glass, pillars and raised roof crown.
  def side(t,v):
   base=A+(D-A)*t
   y=base*(1-v)+(B+(C-B)*t)*v
   # Quarter ellipse fillets on the A and C pillars.
   arc=(.086 if kind=='box' else .157)*(1-(2*t-1)**2)
   y+=(2*t-1)*(.021 if kind=='box' else .024)*sin(v*pi)
   y-= (2*t-1)*.085*v**8
   inset=(.107 if kind=='box' else .173)*(v**1.42)
   x=(width(base)-.041)*(1-v)+(W-.041)*v-inset
   z=belt+v*(H-belt-.046)-(.048+(.043 if sedan else .02))*(2*t-1)**4*v**3
   z+=.008*sin(v*pi)+.019*arc
   return (s*x,y,z)
  cuts=[0,.027,.05,.08,.125,.19,.28,.37,.445,.457,.487,.56,.65,.74,.80,.829,.858,.9,.925,.95,.974,1]
  if truck:cuts=[0,.03,.06,.14,.25,.38,.49,.55,.66,.8,.87,.93,.97,1]
  vs=[0,.035,.052,.078,.115,.2,.34,.5,.67,.785,.84,.885,.925,.955,.98,1]
  for a,b in zip(cuts,cuts[1:]):
   for u,v in zip(vs,vs[1:]):
    window=(.06<=a<.49 or .55<=a<.93) if truck else (.05<=a<.445 or .487<=a<.829 or .858<=a<.925 and not sedan)
    if sedan:window=.05<=a<.445 or .487<=a<.858
    if sedan and a>=.8 and u>=.67:window=False
    if idx==1 and a>=.829:window=False
    pillar=.445<=a<.487 if not truck else .49<=a<.55
    glass=window and u>=.115 and v<=.885
    m=1 if glass else 2 if (window or pillar) and u>=.052 and v<=.925 else 0
    if u==.035 and a>.03 and b<.93:m=3 if sedan or idx in [2,12] else 2
    if a>.8 and (idx in [4,10,17]) and u<.2:m=0
    quad(side(a,u),side(b,u),side(b,v),side(a,v),m)
   def roof(t,k):
    x,y,z=side(t,1)
    return (x*k,y,z+.046*(1-k**4))
   rs=[0,.3,.55,.72,.83,.89,.94,.974,1]
   for u,v in zip(rs,rs[1:]):
    m=2 if u==.89 else 1 if idx==0 and a>=.08 and b<=.457 and v<=.72 else 0
    quad(roof(a,u),roof(b,u),roof(b,v),roof(a,v),m)
  for t in [0,1]:
   for a,b in zip(vs,vs[1:]):
    for u,v in zip(rs,rs[1:]):
     def screen(k,r):
      x,y,z=side(t,r)
      bow=(.016 if kind=='box' or truck and t else .029)
      crown=(.04 if t==0 else 0 if truck else .022)*(1-r)*(1-k*k)+.046*r*(1-k**4)
      return (x*k,y+(2*t-1)*bow*sin(pi*r)*(1-k*k),z+crown)
     m=0 if u>=.94 or a>=.955 else 2 if a<.078 or a>=.885 or u>=.89 else 1
     if idx==1 and t:m=1 if a<.885 else 2
     quad(screen(u,a),screen(v,a),screen(v,b),screen(u,b),m)
     if t==1 and m==1 and a in [.2,.34,.5,.67,.785]:
      def heat(k,r):
       x,y,z=screen(k,r);return (x,y+.002,z+.002)
      quad(heat(u,a),heat(v,a),heat(v,a+.003),heat(u,a+.003),10)
  # Inset door shut lines follow the same rolled section as the fender.
  for t in [.11,.464,.835]:
   y=A+(D-A)*t
   p=section(y)
   for j in range(4,len(p)-1):
    def seam(pt,dy):return (pt[0]+s*.004,pt[1]+dy,pt[2])
    quad(seam(p[j],0),seam(p[j],.007),seam(p[j+1],.007),seam(p[j+1],0),10)
  # Character line at the foot of the doors.
  for i in range(10):
   def rocker(j,h):
    t=j/10
    return (s*(W-.009),axles[0]+R+.12+(axles[1]-axles[0]-2*R-.24)*t,sill+.095+.044*t+h)
   quad(rocker(i,0),rocker(i+1,0),rocker(i+1,.015),rocker(i,.015),14 if tall else 10)
  for t in [.38,.79]:
   y=A+(D-A)*t
   box(s*(W-.006),y,belt-.117,.027,.165,.037,10)
   box(s*(W+.006),y,belt-.111,.025,.153,.027,3 if tall else 0)
   box(s*(W+.02),y+.048,belt-.111,.003,.01,.012,2)
  # Lamp lenses wrap onto the front and rear quarter panels.
  for end in [-1,1]:
   run=(.38 if idx in [0,3,4,10,17] else .29) if end<0 else (.34 if sedan else .22)
   for j in range(8):
    def lens(f,k):
     y=end*(E-run*f)
     z=top(y)-.048-(.118 if end>0 else .103)*(1-f)*k
     return (s*(width(y)+.006),y,z)
    for a,b,m in [(0,.16,6 if end>0 else 5),(.16,1,7 if end>0 else 2)]:
     quad(lens(j/8,a),lens(j/8,b),lens((j+1)/8,b),lens((j+1)/8,a),m)
  if truck:
   box(s*(W-.125),D+.102,belt+.208,.075,.071,.425,10)
   box(s*(W-.125),D+.21,belt+.411,.075,.275,.051,10)
   quad((s*(W-.16),D+.31,belt+.436),(s*(W-.16),D+.54,belt+.046),(s*(W-.16),D+.46,belt+.046),(s*(W-.16),D+.23,belt+.436),2)
  box(s*W,A+.27,belt+.072,.16,.071,.05,2)
  for j in range(16):
   def mirror(angle,k):
    a=angle*pi/8
    x,y,z=[(.02,-.064,.02),(.66,-.051,.59),(.97,-.014,.94),(1,.019,1),(.99,.044,.97),(.87,.047,.82),(.02,.047,.02)][k]
    return (s*(W+.075+.096*x*cos(a)),A+.27+y,belt+.112+.057*z*sin(a))
   for k in range(6):
    m=3 if k==5 else 2 if k>=3 or j>=8 else 0
    quad(mirror(j,k),mirror(j+1,k),mirror(j+1,k+1),mirror(j,k+1),m)
  if tall and not truck:
   for i in range(10):
    def rail(j,h):
     t=j/10
     return (s*(W-.316),B+.08+(C-B-.16)*t,H-.052+.063*sin(pi*t)+h)
    quad(rail(i,0),rail(i+1,0),rail(i+1,.035),rail(i,.035),10)
    a,b=rail(i,.035),rail(i+1,.035)
    quad(a,b,(b[0]+.04,b[1],b[2]),(a[0]+.04,a[1],a[2]),14)
  if truck:box(s*(W-.1),(D+E)/2,belt+.006,.125,E-D,.033,10)
 if not truck and brand!='uno':
  y=C-.22
  for side in (-1,1):
   quad((side*.035,y-.11,H-.058),(side*.035,y+.038,H-.058),(side*.009,y+.024,H+.03),(side*.009,y-.006,H+.024),2)
 box(0,0,sill,2*W-.57,L-.15,.03,2)
 # Front and rear faces. A shallow recess keeps the brightwork off the paint.
 for end in [-1,1]:
  y=end*E;h=top(y);w=width(y)
  # Sculpted cross sections for the trunk, number-plate recess and bumper.
  if end>0:
   cols=sorted(set([0,.18,.23,.26,.31,.34,.375,w*.57,w*.684,w*.71,w*.734,w*.86,w*.94,w*.98,w]))
   levels=[(sill,-.004,0),(sill+.073,.011,0),(sill+.115,.021,0),
     (sill+.15,.029,0),(sill+.192,.034,0),(h-.458,.024,0),
     (h-.446,.003,0),(h-.434,-.016,0),(h-.424,-.001,0),
     (h-.409,.003,0),(h-.385,.008,.045),(h-.254,.008,.054),
     (h-.229,.005,.05),(h-.215,.012,0),(h-.204,.015,0),
     (h-.176,.001,0),(h-.046,.001,0),(h-.019,0,0),(h,-.002,0)]
   levels.sort()
   def panel(x,level):
    z,d,well=level
    recess=max(0,min(1,(.373-abs(x))/.112))*well
    t=abs(x)/w
    seam=.018 if .69<t<.721 and z>h-.439 else 0
    return (x,y+(d-seam-recess)*(1-t**6),z)
   for s in (-1,1):
    for i,j in zip(cols,cols[1:]):
     for a,b in zip(levels,levels[1:]):
      m=10 if h-.447<a[0]<h-.432 else 0
      quad(panel(s*i,a),panel(s*j,a),panel(s*j,b),panel(s*i,b),m)
  else:box(0,y-end*.035,(h+sill)/2,2*w,.069,h-sill,0)
  def bar(x,z,b,d,m,depth=.006):box(x,y+end*depth,z,b,.006,d,m)
  def line(x,z,X,Z,d,m,depth=.014):
   f=y+end*depth
   quad((x,f,z),(X,f,Z),(X,f,Z+d),(x,f,z+d),m)
  bar(0,sill+.042,w*1.99,.079,2)
  bar(0,sill+.085,w*1.97,.018,10,.017)
  if end>0:
   bar(0,sill+.129,w*1.93,.026,10 if tall else 0,.023)
   bar(0,h-.218,.513,.012,2,.019)
   if idx==1:bar(0,h-.103,1.11,.207,2,.02)
   if truck:bar(0,h-.11,.32,.077,2,.02)
   if idx==16:bar(0,(h+sill)/2+.1,.012,h-sill-.2,2,.02)
   if idx==0:
    for x in range(-4,5):bar(x*.113,sill+.058,.016,.097,10,.033)
    bar(0,h-.194,.41,.014,3,.019)
  if end<0:
   grill=.49 if brand in ['vw','uno','honda'] else .58
   bar(0,h-.123,grill*2,.204,2)
   bar(0,sill+.166,w*1.56,.166,2)
   for j in range(4):bar(0,sill+.096+j*.041,w*1.51,.009,10,.016)
   for s in [-1,1]:
    line(s*.39,sill+.254,s*.53,sill+.067,.023,3 if tall else 10,.029)
    if idx in [3,6,7,15,16]:
     line(s*.31,sill+.224,s*.5,h-.18,.129,2,.008)
    if idx==16:bar(s*.642,h-.28,.216,.114,2,.017)
   if idx==0:
    for j in range(-17,18):bar(j*.028,h-.123,.005,.184,10,.01)
   if brand=='jeep':
    bar(0,h-.122,1.19,.213,0,.011)
    for j in range(-3,4):
     bar(j*.151,h-.123,.112,.188,3,.017);bar(j*.151,h-.123,.091,.166,2,.022)
   else:
    for j in range(4):bar(0,h-.064-.043*j,grill*1.98,.009,14,.012)
    for s in [-1,1]:
     if brand in ['nissan','hyundai','ford','toyota']:
      line(s*.52,h-.033,s*.31,sill+.12,.036,3)
     if brand in ['honda','vw','chevy']:bar(s*.279,h-.092,.551,.04,3,.017)
    if idx==0:bar(0,h-.159,1.17,.019,13,.021)
   for s in [-1,1]:
    x=s*(w-.098)
    if idx==11:
     for j in range(16):
      a=j*pi/8;b=a+pi/8
      quad((x,y-.03,h-.12), (x+.105*cos(a),y-.03,h-.12+.105*sin(a)),(x+.105*cos(b),y-.03,h-.12+.105*sin(b)),(x,y-.03,h-.12),5)
    else:
     line(s*.468,h-.197,s*w,h-.133,.119,2,.025)
     line(s*.5,h-.164,s*(w-.016),h-.115,.064,14,.03)
     for j in range(2):
      bar(s*(.552+j*.091),h-.127+j*.014,.055,.05,11,.039)
     line(s*.494,h-.109,s*(w-.018),h-.057,.017,5,.035)
    bar(s*(w-.097),sill+.163,.126,.084,10)
    bar(s*(w-.097),sill+.163,.086,.022,5,.012)
  else:
   if tail=='bridge':bar(0,h-.091,1.47,.064,7)
   for s in [-1,1]:
    if tail in ['upright','cross']:
     x=s*(w-.097);z=h-.145
     bar(x,z,.178,.28,7)
     if tail=='cross':
      for j in [-1,1]:line(x-.068,z+j*.067,x+.068,z-j*.067,.028,11)
     else:bar(x,z,.127,.061,11,.014)
     bar(x,z+.087,.14,.043,6,.019)
    else:
     inner=.49 if tail=='block' else .31
     if idx==0:
      line(s*.234,h-.128,s*w,h-.204,.09,7,.011)
      line(s*.226,h-.088,s*.45,h-.079,.022,6,.036)
     line(s*inner,h-.171,s*w,h-.191,.143,7)
     line(s*inner,h-.093,s*w,h-.078,.034,6,.021)
     line(s*.47,h-.143,s*(w-.048),h-.137,.025,11,.02)
     if tail=='hook':line(s*w,h-.14,s*.55,h-.31,.043,6)
     if idx==0:
      line(s*.37,h-.159,s*.691,h-.161,.018,6,.024)
      for j in range(5):bar(s*(.381+.069*j),h-.113,.012,.058,7,.031)
      bar(s*.457,h-.126,.075,.021,11,.039)
    bar(s*(w-.136),sill+.144,.165,.029,7,.036)
    if idx==0:bar(s*.61,sill+.046,.22,.067,3,.02);bar(s*.61,sill+.046,.19,.049,2,.027)
   if sedan:
    bar(0,h-.009,1.34,.022,2)
    for j in range(16):
     def lip(i,t):
      x=(i-8)/8
      return (x*.692,E-.07+t*.081,h+.015+.034*t-.017*x*x)
     quad(lip(j,0),lip(j,1),lip(j+1,1),lip(j+1,0),2 if idx==0 else 0)
   if not truck:
    bar(0,h-.207,.35,.007,3,.026)
   if idx==0:
    for j in [-1,1]:
     for i in range(20):
      def tip(n,r):
       a=n*pi/10
       return (j*.578+.092*cos(a)*r,E+.05,sill+.059+.042*sin(a)*r)
      quad(tip(i,1),tip(i+1,1),tip(i+1,.81),tip(i,.81),3)
      quad(tip(i,.81),tip(i+1,.81),tip(i,0),tip(i,0),2)
  if brand!='jeep' or end>0:
   z=h-.119
   if brand=='chevy':
    bar(0,z,.177,.043,12,.03);bar(0,z,.078,.08,12,.031)
   elif brand=='fiat' or brand=='jeep':
    for j in range(4):bar((j-1.5)*.038,z,.019,.063,3,.03)
   else:
    n=4 if brand=='renault' else 20
    for j in range(n):
     def badge(i,r):
      a=2*pi*i/n
      return (r*cos(a)*(1.46 if brand in ['ford','toyota','hyundai'] else 1),y+end*.033,z+r*sin(a))
     quad(badge(j,.058),badge(j+1,.058),badge(j+1,.042),badge(j,.042),3)
    if brand=='vw':
     for s in [-1,1]:
      line(0,z,s*.021,z+.04,.009,3,.035);line(s*.019,z-.038,s*.046,z+.02,.009,3,.035);line(0,z,s*.019,z-.038,.009,3,.035)
  z=h-.31 if end>0 else sill+.214
  dz=-.069 if end>0 else 0
  bar(0,z,.457,.156,2,.039+dz)
  bar(0,z+.052,.433,.029,9,.046+dz)
  f=y+end*(.051+dz)
  quad((-end*.216,f,z-.06),(end*.216,f,z-.06),(end*.216,f,z+.034),(-end*.216,f,z+.034),8)
faces=[];models=[];specs=[]
for idx,(name,l,w,h,wb,fo,r,*rest) in enumerate(cars):
 stations=rest[:4];kind,brand,tail,spokes=rest[4:]
 L,W,H,R=l/1000,w/2000,h/1000,r/1000
 E=L/2;axles=[fo/1000-E,(fo+wb)/1000-E]
 offset=((idx%6)*3.3,(idx//6)*6,0)
 collection=bpy.data.collections.new(name);bpy.context.scene.collection.children.link(collection)
 body();obj,bodydata=build(name)
 wheel();rim,rimdata=build(name+' alloy')
 for i,(a,s) in enumerate([(a,s) for a in axles for s in (-1,1)]):
  o=rim if not i else rim.copy()
  if i:collection.objects.link(o)
  o.location=(offset[0]+s*(W-.105),offset[1]+a,R)
  o.scale.x=s
 models.append([bodydata,rimdata])
 specs.append(dict(name=name,length=L,width=2*W,height=H,radius=R,front=round(axles[0],4),rear=round(axles[1],4)))
def write(file,text):
 (root/'src'/file).write_text('// Generated by scripts/frota.py\n'+text)
write('fleet.ts','export const fleet = '+json.dumps(specs,indent=2)+'\n')
write('fleetMeshes.ts','export const finishes = '+json.dumps(palette)+' as const\nexport const meshes = '+json.dumps(models)+'\n')
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(root/'models/Frota.blend'),compress=True)
