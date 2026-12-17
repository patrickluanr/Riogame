import * as T from 'three'
import type { Avenue } from './avenue'
import { lanePoint, along, closest, closestInto, bound, rng, type Closest } from './roads'
import { type Strip, walkWidth, waterfront, promenade, roadIndex } from './surface'
import { atmosphere } from './shaders'

// Original adult silhouettes in meters. Local -Z faces the direction of travel.
// A ring stores height, half width, half depth and fore/aft offset.
type Ring = [height: number, halfWidth: number, halfDepth: number, foreAft?: number]
const skin = 0,
  hair = 1,
  shirt = 2,
  trousers = 3,
  sole = 4,
  trainer = 5,
  accent = 6,
  shade = 7,
  bag = 8
function silhouette(style: number, far: boolean) {
  const coordinates: number[] = [],
    binding: number[] = [],
    indices: number[] = []
  function loft(joint: number, fabric: number, x: number, rings: Ring[], detail = 9) {
    const sides = far ? 4 : detail >= 10 ? detail + 5 : detail
    if (far && rings.length > 3) {
      // Keep the widest silhouette ring and both ends in the distance.
      const mid = rings.slice(1, -1).reduce((a, b) => (a[1] + a[2] > b[1] + b[2] ? a : b))
      rings = [rings[0], mid, rings[rings.length - 1]]
    }
    // Rounded cross sections follow the different volumes of each limb.
    for (let i = 0; i < rings.length; i++) {
      const [y, width, depth, z = 0] = rings[i],
        start = coordinates.length / 3
      for (let j = 0; j < sides; j++) {
        const a = (2 * Math.PI * j) / sides
        coordinates.push(x + Math.sin(a) * width, y, z - Math.cos(a) * depth)
        binding.push(joint, fabric)
        const k = start + j,
          l = start + ((j + 1) % sides)
        if (i > 0) indices.push(k - sides, k, l, l, l - sides, k - sides)
        if (j > 0 && j < sides - 1) {
          if (i === 0) indices.push(start, k, l)
          else if (i === rings.length - 1) indices.push(start, l, k)
        }
      }
    }
  }
  const shorts = style !== 1 && style !== 3
  const trim = style === 1 || style === 2
  const girth = trim ? 0.151 : 0.169
  loft(
    0,
    trousers,
    0,
    [
      [0.792, 0.118, 0.093, 0.019],
      [0.862, 0.166, 0.118, 0.018],
      [0.966, 0.141, 0.094],
    ],
    11,
  )
  loft(
    0,
    shirt,
    0,
    [
      [0.918, girth + 0.017, 0.115],
      [0.992, girth, 0.108],
      [1.115, girth - 0.018, 0.103, -0.008],
      [1.298, girth + 0.018, 0.122, -0.022],
      [1.394, girth + 0.028, 0.107, -0.017],
      [1.442, 0.103, 0.083, -0.02],
      [1.451, 0.074, 0.076, -0.021],
    ],
    12,
  )
  loft(0, skin, 0, [
    [1.42, 0.065, 0.068, -0.021],
    [1.515, 0.053, 0.059, -0.035],
    [1.566, 0.059, 0.075, -0.029],
  ])
  loft(
    0,
    skin,
    0,
    [
      [1.485, 0.041, 0.049, -0.098],
      [1.519, 0.073, 0.088, -0.059],
      [1.569, 0.087, 0.106, -0.048],
      [1.656, 0.088, 0.103, -0.042],
      [1.706, 0.063, 0.075, -0.033],
      [1.734, 0.014, 0.018, -0.033],
    ],
    12,
  )
  loft(
    0,
    hair,
    0,
    [
      [1.535, 0.079, 0.066, 0.011],
      [1.606, 0.094, 0.088, -0.006],
      [1.661, 0.095, 0.118, -0.036],
      [1.705, 0.082, 0.094, -0.037],
      [1.738, 0.049, 0.063, -0.037],
      [1.743, 0.011, 0.012, -0.04],
    ],
    10,
  )
  if (style === 2) {
    // A tied-up ponytail.
    loft(
      0,
      hair,
      0,
      [
        [1.376, 0.037, 0.036, 0.143],
        [1.525, 0.051, 0.049, 0.097],
        [1.651, 0.031, 0.039, 0.062],
      ],
      7,
    )
  }
  if (style === 0) {
    loft(0, accent, 0, [
      [1.631, 0.101, 0.115, -0.035],
      [1.67, 0.102, 0.122, -0.034],
      [1.72, 0.089, 0.092, -0.041],
      [1.75, 0.035, 0.043, -0.045],
    ])
    loft(0, accent, 0, [
      [1.619, 0.096, 0.076, -0.141],
      [1.635, 0.086, 0.079, -0.137],
    ])
  }
  if (!far) {
    loft(
      0,
      skin,
      0,
      [
        [1.547, 0.019, 0.027, -0.141],
        [1.563, 0.015, 0.03, -0.147],
        [1.603, 0.008, 0.014, -0.141],
      ],
      6,
    )
    for (const side of [-1, 1]) {
      loft(
        0,
        skin,
        0.086 * side,
        [
          [1.541, 0.01, 0.012, -0.027],
          [1.572, 0.016, 0.023, -0.027],
          [1.596, 0.01, 0.011, -0.03],
        ],
        6,
      )
      if (style !== 1)
        loft(
          0,
          shade,
          0.04 * side,
          [
            [1.573, 0.029, 0.01, -0.143],
            [1.595, 0.042, 0.018, -0.138],
            [1.611, 0.039, 0.016, -0.139],
          ],
          7,
        )
      else
        loft(
          0,
          hair,
          0.033 * side,
          [
            [1.592, 0.013, 0.004, -0.149],
            [1.598, 0.018, 0.009, -0.146],
            [1.601, 0.012, 0.008, -0.147],
          ],
          5,
        )
    }
    loft(0, accent, 0, [
      [1.43, 0.107, 0.092, -0.022],
      [1.451, 0.078, 0.079, -0.021],
    ])
    if (style === 3) {
      loft(0, bag, 0, [
        [0.998, 0.106, 0.041, 0.133],
        [1.04, 0.157, 0.077, 0.151],
        [1.286, 0.156, 0.077, 0.146],
        [1.377, 0.092, 0.059, 0.122],
      ])
      loft(0, accent, 0, [
        [1.044, 0.122, 0.035, 0.205],
        [1.145, 0.12, 0.041, 0.197],
        [1.15, 0.102, 0.038, 0.198],
      ])
      for (const side of [-1, 1])
        loft(
          0,
          bag,
          0.107 * side,
          [
            [1.091, 0.018, 0.015, -0.081],
            [1.294, 0.022, 0.016, -0.122],
            [1.4, 0.022, 0.019, -0.099],
            [1.435, 0.023, 0.072, -0.02],
          ],
          6,
        )
    }
  }
  for (let leg = 0; leg < 2; leg++) {
    const side = leg ? 1 : -1,
      x = 0.091 * side,
      a = (trim ? 0.202 : 0.222) * side
    const thigh = 1 + leg,
      shin = 3 + leg,
      shoe = 5 + leg,
      upper = 7 + leg,
      lower = 9 + leg
    loft(thigh, shorts ? skin : trousers, x, [
      [0.411, 0.046, 0.047],
      [0.454, 0.059, 0.067, -0.006],
      [0.545, 0.065, 0.073],
      [0.695, 0.072, 0.091],
      [0.827, 0.082, 0.106, 0.007],
      [0.895, 0.073, 0.092, 0.012],
    ])
    if (shorts)
      loft(thigh, trousers, x, [
        [style === 0 ? 0.548 : 0.632, 0.076, 0.094],
        [0.726, 0.086, 0.104],
        [0.882, 0.083, 0.111, 0.011],
      ])
    loft(shin, shorts ? skin : trousers, x, [
      [0.078, shorts ? 0.031 : 0.058, shorts ? 0.04 : 0.066],
      [0.138, shorts ? 0.037 : 0.062, shorts ? 0.045 : 0.068],
      [0.293, 0.057, 0.065, 0.02],
      [0.346, 0.053, 0.062, 0.018],
      [0.431, 0.055, 0.066],
      [0.465, 0.048, 0.054],
    ])
    loft(
      shoe,
      trainer,
      x,
      [
        [0.027, 0.054, 0.135, -0.056],
        [0.063, 0.057, 0.131, -0.059],
        [0.084, 0.052, 0.106, -0.032],
        [0.122, 0.044, 0.054, 0.005],
      ],
      8,
    )
    loft(
      shoe,
      sole,
      x,
      [
        [0.004, 0.052, 0.132, -0.057],
        [0.03, 0.058, 0.139, -0.057],
      ],
      8,
    )
    loft(
      upper,
      skin,
      a,
      [
        [1.066, 0.03, 0.04],
        [1.12, 0.042, 0.043],
        [1.273, 0.056, 0.056],
        [1.364, 0.055, 0.059],
        [1.397, 0.037, 0.047],
      ],
      8,
    )
    if (style !== 2)
      loft(
        upper,
        shirt,
        a,
        [
          [1.2, 0.064, 0.068],
          [1.328, 0.072, 0.078],
          [1.388, 0.055, 0.063],
          [1.403, 0.035, 0.051],
        ],
        8,
      )
    loft(
      lower,
      skin,
      a,
      [
        [0.733, 0.025, 0.031, -0.01],
        [0.806, 0.031, 0.048, -0.008],
        [0.857, 0.025, 0.032],
        [1.02, 0.042, 0.047],
        [1.102, 0.041, 0.044],
        [1.135, 0.035, 0.037],
      ],
      7,
    )
    if (!far && leg === 1)
      loft(
        lower,
        shade,
        a,
        [
          [0.847, 0.029, 0.036],
          [0.877, 0.035, 0.038],
        ],
        7,
      )
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(coordinates, 3))
  geometry.setAttribute('bindPart', new T.Float32BufferAttribute(binding, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

// Each independently animated walker adds only a palette and one pose vector
// to its instance transform. Knee angles come from the two-link leg solution.
const vertexShader = /* glsl */ `
attribute vec2 bindPart;
attribute vec3 complexion,topColor,pantsColor,hairColor;
attribute vec4 legs, motion;
varying vec3 N,P,dim;
varying vec4 restPoint;
varying float outfit;
mat2 turn(float a){
 float c=cos(a),s=sin(a);
 return mat2(c,s,-s,c);
}
void main(){
  vec3 p=position,n=normal;
  float part=bindPart.x, fabric=bindPart.y;
  restPoint=vec4(position,fabric);
  outfit=fract(dot(topColor,vec3(4.3,9.1,17.8))+complexion.g*8.74);
  bool left=mod(part,2.)>.5;
  float angleA=left?legs.x:legs.z;
  float angleB=left?legs.y:legs.w;
  float shift=motion.x;
  float angle=0.;
  if(part>.5&&part<6.5){
    vec2 hip=vec2(.875+shift,0.);
    vec2 knee=hip+turn(angleA)*vec2(-.397,0.);
    if(part<2.5){p.yz=hip+turn(angleA)*(p.yz-vec2(.875,0.));angle=angleA;}
    else if(part<4.5){
      p.yz=knee+turn(angleB)*(p.yz-vec2(.478,0.));angle=angleB;
    }else{
      vec2 ankle=knee+turn(angleB)*vec2(-.38,0.);
      angle=left?motion.z:motion.w;
      p.yz=ankle+turn(angle)*(p.yz-vec2(.098,0.));
    }
  }else{
    if(part>6.5){
      float swing=(left?-1.:1.)*motion.y;
      angle=swing-.04;
      vec2 shoulder=vec2(1.35,0.);
      if(part<8.5)p.yz=shoulder+turn(angle)*(p.yz-shoulder);
      else{
        vec2 elbow=shoulder+turn(angle)*vec2(-.25,0.);
        angle+=.23+max(swing,0.)*.46;
        p.yz=elbow+turn(angle)*(p.yz-vec2(1.1,0.));
      }
    }
    p.y+=shift;
  }
  n.yz=turn(angle)*n.yz;
  N=normalize(mat3(instanceMatrix)*n);
  P=(instanceMatrix*vec4(p,1.)).xyz;
  vec3 accent=mix(topColor,vec3(.98,.944,.836),.67);
  dim=fabric<.5?complexion:fabric<1.5?hairColor:fabric<2.5?topColor:
    fabric<3.5?pantsColor:fabric<4.5?vec3(.94,.923,.88):fabric<5.5?pantsColor*.77:
    fabric<6.5?accent:fabric<7.5?vec3(.07,.08,.087):mix(pantsColor,vec3(.18,.22,.19),.73);
  if(fabric==2.&&abs(position.y-1.235)<.034)dim*=1.075;
  dim*=mix(.64,1.,smoothstep(.01,.27,p.y));
  gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
}`
const fragmentShader =
  atmosphere +
  /* glsl */ `
varying vec4 restPoint;
varying float outfit;
float bandAt(float value,float width,float aa){
   return 1.-smoothstep(max(.0,width-aa),width+aa,abs(value));
}
void main(){
  vec3 n=normalize(N);
  vec3 material=dim;
  vec3 p=restPoint.xyz;
  float f=restPoint.w;
  float aa=clamp(length(fwidth(p))*.36,.00065,.04);
  float detail=1.-smoothstep(.002,.021,aa);
  if(detail>0.){
    float front=1.-smoothstep(-.112,-.067,p.z);
    vec2 panel=vec2(abs(p.x),p.y);
    if(f<.5&&p.y>1.42){
      float beard=smoothstep(.038,.081,abs(p.x))*.016;
      float shadow=(1.-smoothstep(1.488,1.549+beard,p.y))*front;
      if(outfit>.63)material=mix(material,material*vec3(.515,.535,.552),shadow*detail);
      float brow=bandAt(panel.x-.036,.021,aa)*bandAt(panel.y-1.616+.29*abs(panel.x-.033),.0038,aa);
      float mouth=bandAt(p.y-1.526-4.6*p.x*p.x,.0034,aa)*bandAt(p.x,.025,aa);
      float chin=bandAt(p.y-1.512,.005,aa)*bandAt(p.x,.015,aa);
      float nose=bandAt(panel.x-.009,.004,aa)*bandAt(p.y-1.553,.002,aa);
      material*=1.-front*detail*(.61*brow+.31*nose+.16*chin);
      material=mix(material,material*vec3(.61,.38,.34),mouth*front*detail);
      material*=.75+.25*smoothstep(1.47,1.56,p.y);
    }else if(f>.5&&f<1.5){
      vec2 uv=vec2(p.x+p.z*.73,p.y);
      material*=.76+.22*sin(uv.x*470.+sin(uv.y*51.))+.15*texture2D(noiseTex,uv*7.).g;
    }else if(abs(f-2.)<.2){
      float y=p.y+.006*sin(p.x*34.+outfit*5.);
      float rumple=sin(y*99.+sin(p.x*30.)+sin(p.z*45.));
      material*=.96+.07*rumple*(1.-smoothstep(1.,1.315,p.y))+.036*sin(p.x*121.+y*8.);
      if(outfit<.24){
        float stripe=bandAt(fract(y*12.5)-.5,.146,aa*12.);
        material=mix(material,vec3(.896,.87,.775),stripe*.79*detail);
      }else if(outfit<.45){
        material=mix(material,dim*.42,bandAt(p.y-1.284,.037,aa));
        material=mix(material,vec3(.858,.823,.69),bandAt(p.y-1.228,.008,aa)*detail);
      }else if(outfit<.72){
        float placket=bandAt(p.x,.012,aa)*front;
        float button=bandAt(p.x,.004,aa)*bandAt(fract(p.y*10.3)-.5,.044,aa*10.3);
        float pocket=bandAt(p.x+.083,.039,aa)*bandAt(y-1.256,.048,aa)*front;
        material*=1.-detail*(placket*.23+pocket*.14);
        material=mix(material,vec3(.952,.947,.913),button*front*detail);
      }else{
        float crest=bandAt(length(vec2(p.x-.071,p.y-1.311))-.019,.005,aa);
        material=mix(material,vec3(.92,.867,.685),crest*front*detail);
      }
    }else if(abs(f-3.)<.2){
      float seam=bandAt(p.z,.005,aa)*smoothstep(.12,.15,abs(p.x));
      material*=.92+.062*sin(p.y*68.+p.x*13.)*sin(p.y*27.)+detail*seam*.27;
    }else if(abs(f-7.)<.2){
      material+=vec3(.118,.176,.219)*smoothstep(.05,.62,n.y);
    }
  }
  vec3 c=lit(material,n,occult(P,n));
  c+=material*(.067+.046*day);
  gl_FragColor=vec4(aerial(c),1.);
}`

const capacity = 42
const shirts = [
  0x1ba59b, 0xed7131, 0xefe9cd, 0x263b52, 0x1c668d, 0x80273e, 0x4f8059, 0xf0b340, 0x8ea7ae, 0xefd6cc,
  0x382f39, 0x477575, 0xd44c43, 0xc9ceed, 0xecefe8,
]
const pants = [
  0x292e42, 0x284559, 0xc8b592, 0x2e3634, 0x23232e, 0x5a7587, 0xa5a194, 0x734552, 0x57584c, 0x426686,
]
const complexions = [
  0xf0bc92, 0xda976c, 0xc48456, 0xaf623b, 0x875134, 0x6e422c, 0x4c3021, 0xb88058, 0xe7b18f, 0x92512e,
]
const haircuts = [
  0x201913, 0x271e19, 0x2c1e14, 0x483124, 0x130e0b, 0x886149, 0x281e18, 0x151313, 0x5d4731, 0xb4aba0,
]
const point = new T.Vector3(),
  rot = new T.Quaternion(),
  size = new T.Vector3(),
  model = new T.Matrix4()
const up = new T.Vector3(0, 1, 0)
const near = (x: number, z: number, u: number, v: number, d: number) => (x - u) ** 2 + (z - v) ** 2 < d * d

// seg is the strip the place was resolved on; walkers keep it as a hint so
// the next site() call need not rescan the whole path (cleared on refresh,
// when path strip objects are replaced).
type Place = { x: number; y: number; z: number; heading: number; seg?: Strip }
type Walker = Place & {
  path: Strip[]
  side: number
  station: number
  style: number
  palette: [complexion: number, top: number, pants: number, hair: number]
  height: number
  build: number
  heading: number
  yaw: number
  sign: number
  speed: number
  velocity: number
  rest: number
  phase: number
}
type Pose = { hip: number; shin: number; toe: number }
function pose(phase: number, gain: number, shift: number, out: Pose) {
  const swing = Math.max(0, phase * 2 - 1)
  // During support the foot moves backward exactly as fast as the body
  // advances. The opposite foot swings forward on a smooth cubic return.
  const z = 1.14 * gain * (phase - 0.25 - swing * swing * (3 - 2 * swing))
  const lift = Math.sin(swing * Math.PI) ** 2 * 0.144 * gain
  const y = 0.875 + shift - 0.098 - lift
  const span = bound(Math.hypot(y, z), 0.03, 0.777)
  const pitch = Math.atan2(-z, y)
  const hip = pitch + Math.acos(bound((span * span + 0.397 ** 2 - 0.38 ** 2) / (2 * span * 0.397), -1, 1))
  const shin = pitch - Math.acos(bound((span * span + 0.38 ** 2 - 0.397 ** 2) / (2 * span * 0.38), -1, 1))
  out.hip = hip
  out.shin = shin
  out.toe = -lift * 2.28
  return out
}
function writeColor(attribute: T.InstancedBufferAttribute, index: number, hex: number) {
  attribute.setXYZ(index, (hex >> 16) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255)
}
const poseA: Pose = { hip: 0, shin: 0, toe: 0 },
  poseB: Pose = { hip: 0, shin: 0, toe: 0 }
// attrs follows the `dynamic` order: legs, motion, then the four colours.
function stamp(mesh: T.InstancedMesh, attrs: T.InstancedBufferAttribute[], w: Walker) {
  const i = mesh.count++
  rot.setFromAxisAngle(up, -w.yaw)
  model.compose(point.set(w.x, w.y + 0.007, w.z), rot, size.set(w.height * w.build, w.height, w.height))
  mesh.setMatrixAt(i, model)
  const gain = bound(w.velocity / w.speed, 0, 1)
  const cycle = 2 * Math.PI * w.phase
  const shift = -0.022 - gain * (0.018 + 0.027 * Math.cos(2 * cycle))
  const a = pose(w.phase, gain, shift, poseA),
    b = pose((w.phase + 0.5) % 1, gain, shift, poseB)
  attrs[0].setXYZW(i, a.hip, a.shin, b.hip, b.shin)
  attrs[1].setXYZW(i, shift, 0.346 * gain * Math.cos(cycle), a.toe, b.toe)
  writeColor(attrs[2], i, w.palette[0])
  writeColor(attrs[3], i, w.palette[1])
  writeColor(attrs[4], i, w.palette[2])
  writeColor(attrs[5], i, w.palette[3])
}
const dynamic = ['legs', 'motion', 'complexion', 'topColor', 'pantsColor', 'hairColor']

export class Pedestrians {
  group = new T.Group()
  enabled = true
  private styles: T.InstancedMesh[] = []
  private styleAttrs: T.InstancedBufferAttribute[][] = []
  private contacts: T.InstancedMesh
  private agents: Walker[] = []
  private last?: Strip[]
  private lastX = Infinity
  private lastZ = Infinity
  private index = roadIndex<Strip>([])
  constructor(private avenue: Avenue) {
    const material = new T.ShaderMaterial({ uniforms: avenue.city.shared, vertexShader, fragmentShader })
    for (let k = 0; k < 8; k++) {
      const geometry = silhouette(k % 4, k >= 4)
      const attrs: T.InstancedBufferAttribute[] = []
      for (const key of dynamic) {
        const n = key === 'legs' || key === 'motion' ? 4 : 3
        const attribute = new T.InstancedBufferAttribute(
          new Float32Array(capacity * n),
          n,
        ).setUsage(T.DynamicDrawUsage)
        geometry.setAttribute(key, attribute)
        attrs.push(attribute)
      }
      this.styleAttrs.push(attrs)
      const mesh = new T.InstancedMesh(geometry, material, capacity)
      mesh.count = 0
      mesh.frustumCulled = false
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
      this.styles.push(mesh)
      this.group.add(mesh)
    }
    // A soft shadow moves with every walker instead of being baked into the
    // cached sun pass. Extend in the direction opposite the sun on clear days.
    const contactMaterial = new T.ShaderMaterial({
      uniforms: avenue.city.shared,
      vertexShader: `
        varying vec3 P,N,dim,local;
        uniform vec3 sunDir;
        void main(){
          float reach=min(1.95,length(sunDir.xz)*1.44/max(.35,sunDir.y));
          vec2 axis=-sunDir.xz/max(length(sunDir.xz),.001);
          local=vec3(position.x,position.z*(1.+reach)+.5*reach,reach);
          P=instanceMatrix[3].xyz;
          P.xz+=vec2(axis.y,-axis.x)*local.x+axis*local.y;
          gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
        }`,
      fragmentShader:
        atmosphere +
        `
        varying vec3 local;
        void main(){
          float depth=1.-smoothstep(.06,.486,length(local.xy));
          float t=local.y/max(.001,local.z);
          float halfWidth=.12+.106*smoothstep(.18,.61,t)-.113*smoothstep(.776,.924,t);
          float edge=.067+.072*max(0.,t);
          float body=length(vec2(local.x,local.y-clamp(local.y,0.,local.z)));
          float silhouette=1.-smoothstep(max(.01,halfWidth-edge),halfWidth+edge,body);
          float direct=day*(1.-weather.x)*occult(P,vec3(0.,1.,0.));
          gl_FragColor=vec4(.034,.04,.045,max(.46*depth,.385*silhouette*direct));
        }`,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
    this.contacts = new T.InstancedMesh(
      new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      contactMaterial,
      capacity,
    )
    this.contacts.count = 0
    this.contacts.instanceMatrix.setUsage(T.DynamicDrawUsage)
    this.contacts.frustumCulled = false
    this.group.add(this.contacts)
    this.group.visible = false
  }

  // Candidate positions follow the same miter as each pavement strip. Reject
  // crossing roads, bicycle lanes, street fixtures and occupied footprints.
  private probe: Closest = { dist: 0, t: 0, x: 0, z: 0, lateral: 0 }
  private site(path: Strip[], station: number, side: number, hint?: Strip): Place | undefined {
    // A walker moves centimetres per frame, so its current strip almost
    // always still contains the station; only rescan the path on a miss.
    // The hint is validated against the path's road so a stale strip from
    // before a refresh can never resolve a place.
    const s =
      hint &&
      hint.road.id === path[0]?.road.id &&
      station > hint.offset &&
      station <= hint.offset + hint.length
        ? hint
        : path.find((v) => station >= v.offset && station <= v.offset + v.length)
    if (!s) return
    const d = station - s.offset
    const [x, z] = lanePoint(s, d, side)
    const a = this.avenue
    if (a.blocked(x, z, 0.415) || a.traffic.blocked(x, z, 0.5)) return
    for (const street of this.index.near(x, z)) {
      if (closestInto(street, x, z, this.probe).dist < street.road.width * 0.5 + 0.41) return
    }
    const surface = a.locate(x, z, false)
    if (surface.nearest?.road.tier && surface.nearest.road.tier > 0 && surface.off < 0.31) return
    if (surface.nearest?.road.id !== s.road.id || surface.ground < 0.25) return
    if (s.road.tier >= 0 && (surface.off < 0.4 || surface.off > walkWidth(s) - 0.2)) return
    return { x, z, y: surface.ground, heading: along(s), seg: s }
  }
  private refresh(x: number, z: number) {
    const paths = new Map<number, Strip[]>()
    const streets = this.avenue.profiles
    this.last = streets
    this.lastX = x
    this.lastZ = z
    this.index = roadIndex(
      streets.filter((s) => s.road.tier >= -1 && !s.road.kind),
      1.5,
    )
    for (const s of streets) {
      if (s.road.kind || (!walkWidth(s) && s.road.tier !== -2) || closest(s, x, z).dist > 196) continue
      if (!paths.has(s.road.id)) paths.set(s.road.id, [])
      paths.get(s.road.id)!.push(s)
    }
    // Keep the existing walkers and their animation phases on tile refresh.
    this.agents = this.agents.filter((w) => {
      const path = paths.get(w.path[0].road.id)
      if (!path || !near(w.x, w.z, x, z, 92)) return false
      const p = this.site(path, w.station, w.side)
      if (!p) return false
      w.path = path
      w.seg = p.seg
      w.y = p.y
      return true
    })
    // Reserve room for walkers ahead while preserving the nearer crowd.
    const rolling = this.agents.length > 0
    if (this.agents.length > 32)
      this.agents = this.agents
        .sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))
        .filter((w, i) => i < 32 || near(w.x, w.z, x, z, 46))
    const pool: { score: number; walker: Walker }[] = []
    for (const [id, path] of paths) {
      const s = path[0],
        r = s.road,
        wide = promenade(s),
        foot = r.tier === -2
      const end = path[path.length - 1]
      const pitch = wide ? 13.7 : foot ? 25.1 : 26.6
      const lanes = wide
        ? [-1.37, 0.053, 1.4]
        : foot
          ? [0.21]
          : waterfront(s)
            ? [r.width / 2 + 1.44]
            : [-r.width / 2 - 1.16, r.width / 2 + 1.16]
      for (let slot = Math.floor(s.offset / pitch); slot * pitch < end.offset + end.length; slot++) {
        for (let k = 0; k < lanes.length; k++) {
          const random = rng(
            Math.imul(id, 85977) ^ Math.imul(slot + 410, 5678941) ^ Math.imul(k + 32, 32489021),
          )
          const side = lanes[k] + (random() - 0.5) * (wide ? 0.398 : 0.15)
          const station = pitch * (slot + 0.09 + 0.82 * random())
          const p = this.site(path, station, side)
          if (!p) continue
          const d = Math.hypot(p.x - x, p.z - z)
          if (d < (rolling ? 29 : 6.4) || d > 119) continue
          const sign = random() < 0.5 ? 1 : -1
          const step = this.site(path, station + sign * 0.93, side)
          if (!step) continue
          const speed = 0.94 + 0.57 * random()
          const pick = (arr: number[]) => arr[Math.floor(random() * arr.length)]
          pool.push({
            score: d * (wide ? 0.78 : 1),
            walker: {
              ...p,
              path,
              side,
              station,
              style: Math.floor(random() * 4),
              palette: [pick(complexions), pick(shirts), pick(pants), pick(haircuts)],
              height: 0.906 + 0.17 * random(),
              build: 0.924 + 0.205 * random(),
              sign,
              yaw: p.heading + (sign < 0 ? Math.PI : 0),
              phase: random(),
              velocity: speed,
              speed,
              rest: 0,
            },
          })
        }
      }
    }
    pool.sort((a, b) => a.score - b.score)
    for (const { walker: w } of pool) {
      if (this.agents.length >= capacity) break
      if (
        this.agents.some(
          (v) =>
            near(v.x, v.z, w.x, w.z, 1.18) ||
            (Math.abs(v.side - w.side) < 0.5 && v.path === w.path && Math.abs(v.station - w.station) < 5.8),
        )
      )
        continue
      this.agents.push(w)
    }
  }
  update(dt: number, x: number, z: number) {
    this.group.visible = this.enabled && this.avenue.ready && this.avenue.city.roads
    if (!this.group.visible) return false
    if (this.last !== this.avenue.profiles || !near(x, z, this.lastX, this.lastZ, 36)) this.refresh(x, z)
    for (const m of this.styles) m.count = 0
    this.contacts.count = 0
    const car = this.avenue.city.shared.autoBody.value.w > 0
    const dt0 = bound(dt, 0, 0.13)
    for (const w of this.agents) {
      const distance = Math.hypot(w.x - x, w.z - z)
      if (w.rest > 0) {
        w.rest -= dt0
        w.velocity = Math.max(0, w.velocity - dt0 * 4.7)
      } else {
        w.velocity = Math.min(w.speed, w.velocity + dt0 * 3.4)
        const ds = w.velocity * dt0
        const next = this.site(w.path, w.station + ds * w.sign, w.side, w.seg)
        if (
          !next ||
          Math.abs(next.y - w.y) > 0.21 ||
          Math.hypot(next.x - w.x, next.z - w.z) > 0.4 ||
          this.agents.some((v) => w !== v && near(v.x, v.z, next.x, next.z, 0.875)) ||
          (near(next.x, next.z, x, z, car ? 3.2 : 1.48) && Math.hypot(next.x - x, next.z - z) < distance)
        ) {
          w.rest = 0.45 + w.phase * 0.91
          w.sign *= -1
        } else {
          w.phase = (w.phase + ds / (w.height * 1.14)) % 1
          w.station += ds * w.sign
          Object.assign(w, next)
        }
      }
      const angle = w.heading + (w.sign < 0 ? Math.PI : 0) - w.yaw
      w.yaw += Math.atan2(Math.sin(angle), Math.cos(angle)) * (1 - Math.exp(-dt0 * 7.7))
      // A fast vehicle can reach a sidewalk faster than an agent can turn.
      if (distance < (car ? 2.92 : 0.87) || distance > 125) continue
      const styleIndex = w.style + (distance < 32 ? 0 : 4)
      stamp(this.styles[styleIndex], this.styleAttrs[styleIndex], w)
      model.compose(point.set(w.x, w.y + 0.024, w.z), rot, size.set(0.77, 1, 1.03))
      this.contacts.setMatrixAt(this.contacts.count++, model)
    }
    for (let k = 0; k < this.styles.length; k++) {
      const mesh = this.styles[k]
      mesh.visible = mesh.count > 0
      if (mesh.visible) {
        mesh.instanceMatrix.needsUpdate = true
        for (const attribute of this.styleAttrs[k]) attribute.needsUpdate = true
      }
    }
    this.contacts.visible = this.contacts.count > 0
    this.contacts.instanceMatrix.needsUpdate = true
    return this.contacts.visible
  }
}
