import { pierWalk, onPier } from './landmarkSites'
import * as T from 'three'
import type { Avenue } from './avenue'
import { lanePoint, along, closest, closestInto, bound, rng, nodeKey, type Closest } from './roads'
import { type Strip, walkWidth, waterfront, promenade, roadIndex } from './surface'
import { atmosphere } from './shaders'
import type { BarkArchetype } from './barks'
import { gapAcceptable, pedSignal } from './walkGraph'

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
  bag = 8,
  hat = 9,
  sandal = 10,
  boot = 11
// Shared meshes, not a unique mesh per person. Each outfit has a matching
// low-detail silhouette so hats/bags/clothing do not disappear at the LOD seam.
const outfitStyles = [
  { shorts: true, trim: false, sleeve: 'short', hair: 'short', head: 'cap', glasses: true, bag: 'none', shoes: 'trainer' },
  { shorts: false, trim: true, sleeve: 'short', hair: 'cropped', head: 'none', glasses: false, bag: 'none', shoes: 'trainer' },
  { shorts: true, trim: true, sleeve: 'none', hair: 'pony', head: 'none', glasses: true, bag: 'none', shoes: 'trainer' },
  { shorts: false, trim: false, sleeve: 'short', hair: 'short', head: 'none', glasses: false, bag: 'backpack', shoes: 'trainer' },
  { shorts: true, trim: false, sleeve: 'short', hair: 'short', head: 'sunhat', glasses: true, bag: 'none', shoes: 'sandal' },
  { shorts: false, trim: false, sleeve: 'long', hair: 'cropped', head: 'beanie', glasses: false, bag: 'none', shoes: 'boot' },
  { shorts: true, trim: true, sleeve: 'none', hair: 'curly', head: 'none', glasses: false, bag: 'none', shoes: 'trainer' },
  { shorts: false, trim: true, sleeve: 'long', hair: 'long', head: 'none', glasses: true, bag: 'satchel', shoes: 'trainer' },
] as const
const styleCount = outfitStyles.length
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
  const look = outfitStyles[style]
  const { shorts, trim } = look
  const girth = (trim ? 0.151 : 0.169) + (look.sleeve === 'long' ? 0.009 : 0)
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
  const hairVolume = look.hair === 'curly' ? 1.15 : look.hair === 'cropped' ? 0.94 : 1
  loft(
    0,
    hair,
    0,
    [
      [1.535, 0.079, 0.066, 0.011],
      [1.606, 0.094, 0.088, -0.006],
      [1.661, 0.095 * hairVolume, 0.118 * hairVolume, -0.036],
      [1.705, 0.082 * hairVolume, 0.094 * hairVolume, -0.037],
      [1.738 + (hairVolume - 1) * 0.13, 0.049 * hairVolume, 0.063 * hairVolume, -0.037],
      [1.743 + (hairVolume - 1) * 0.13, 0.011, 0.012, -0.04],
    ],
    10,
  )
  if (look.hair === 'pony') {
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
  if (look.hair === 'long') {
    // Hair rests behind the shoulders, separated from the front of the face.
    loft(0, hair, 0, [
      [1.27, 0.079, 0.039, 0.101],
      [1.4, 0.107, 0.051, 0.076],
      [1.56, 0.105, 0.053, 0.026],
      [1.654, 0.092, 0.05, 0.018],
    ])
  }
  if (look.head === 'cap') {
    loft(0, hat, 0, [
      [1.631, 0.101, 0.115, -0.035],
      [1.67, 0.102, 0.122, -0.034],
      [1.72, 0.089, 0.092, -0.041],
      [1.75, 0.035, 0.043, -0.045],
    ])
    loft(0, hat, 0, [
      [1.619, 0.096, 0.076, -0.141],
      [1.635, 0.086, 0.079, -0.137],
    ])
  }
  if (look.head === 'sunhat') {
    loft(0, hat, 0, [
      [1.619, 0.163, 0.164, -0.03],
      [1.638, 0.167, 0.168, -0.03],
      [1.655, 0.101, 0.118, -0.035],
      [1.73, 0.082, 0.094, -0.035],
      [1.757, 0.061, 0.07, -0.035],
    ], 10)
    if (!far) loft(0, accent, 0, [
      [1.655, 0.103, 0.12, -0.035],
      [1.678, 0.103, 0.118, -0.035],
    ])
  } else if (look.head === 'beanie') {
    loft(0, hat, 0, [
      [1.616, 0.101, 0.112, -0.03],
      [1.665, 0.105, 0.121, -0.033],
      [1.736, 0.078, 0.09, -0.035],
      [1.768, 0.019, 0.026, -0.035],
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
      if (look.glasses)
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
  }
  if (look.bag === 'backpack') {
    loft(0, bag, 0, [
      [0.998, 0.106, 0.041, 0.133],
      [1.04, 0.157, 0.077, 0.151],
      [1.286, 0.156, 0.077, 0.146],
      [1.377, 0.092, 0.059, 0.122],
    ])
    if (!far) loft(0, accent, 0, [
      [1.044, 0.122, 0.035, 0.205],
      [1.145, 0.12, 0.041, 0.197],
      [1.15, 0.102, 0.038, 0.198],
    ])
    if (!far) for (const side of [-1, 1])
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
  } else if (look.bag === 'satchel') {
    // Torso-bound crossbody bag: no additional per-instance mesh or animation.
    loft(0, bag, .181, [
      [.829, .065, .049, .014],
      [.87, .09, .063, .02],
      [1.042, .086, .059, .02],
      [1.074, .062, .036, .02],
    ], 6)
    if (!far) {
      // Strap as a slanted strip, using the same bindPart as the torso.
      const start = coordinates.length / 3
      const strap = [
        [-.13, 1.405, -.133], [-.106, 1.405, -.133],
        [.014, 1.234, -.138], [.038, 1.234, -.138],
        [.153, 1.045, -.121], [.177, 1.045, -.121],
      ]
      for (const v of strap) {
        coordinates.push(...v)
        binding.push(0, bag)
      }
      for (let i = start; i < start + 4; i += 2)
        indices.push(i, i + 1, i + 2, i + 1, i + 3, i + 2)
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
        [style === 0 ? 0.548 : style === 4 ? 0.49 : 0.665, 0.076, 0.094],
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
      look.shoes === 'sandal' ? skin : look.shoes === 'boot' ? boot : trainer,
      x,
      [
        [0.027, 0.054, 0.135, -0.056],
        [0.063, 0.057, 0.131, -0.059],
        [0.084, 0.052, 0.106, -0.032],
        [look.shoes === 'boot' ? 0.173 : 0.122, 0.044, 0.054, 0.005],
      ],
      8,
    )
    loft(
      shoe,
      look.shoes === 'sandal' ? sandal : sole,
      x,
      [
        [0.004, 0.052, 0.132, -0.057],
        [0.03, 0.058, 0.139, -0.057],
      ],
      8,
    )
    if (look.shoes === 'sandal') loft(shoe, sandal, x, [
      [.064, .054, .036, -.105],
      [.085, .053, .039, -.102],
    ], 6)
    loft(
      upper,
      look.sleeve === 'long' ? shirt : skin,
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
    if (look.sleeve !== 'none' && look.sleeve !== 'long')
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
    if (look.sleeve === 'long') loft(lower, shirt, a, [
      [.856, .03, .039],
      [.945, .043, .049],
      [1.103, .05, .054],
      [1.134, .043, .05],
    ], 7)
    if (!far && leg === 1 && !look.glasses)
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
// traits: seed, adult age (0..1, elderly >.5), body morph, clothing context.
// pose: sit blend, activity mode, head yaw, forward lean.
attribute vec4 traits, pose;
uniform float clock;
varying vec3 N,P,dim;
varying vec4 restPoint;
varying float outfit;
varying vec2 traitSeed;
mat2 turn(float a){
 float c=cos(a),s=sin(a);
 return mat2(c,s,-s,c);
}
void main(){
  vec3 p=position,n=normal;
  float part=bindPart.x, fabric=bindPart.y;
  restPoint=vec4(position,fabric);
  traitSeed=vec2(traits.x,traits.w);
  outfit=fract(traits.x*7.31+dot(topColor,vec3(4.3,9.1,17.8)));
  // Body morphs: belly/hips/shoulders from traits.z and elderly stoop from
  // traits.y. All walkers use adult head and limb proportions.
  float morph=traits.z;
  if(part<.5){
    float belly=smoothstep(.85,1.15,p.y)*(1.-smoothstep(1.3,1.45,p.y));
    p.x*=1.+morph*.16*belly+morph*.1*smoothstep(1.3,1.42,p.y);
    p.z*=1.+morph*.22*belly;
  }
  float stoop=max(traits.y,0.)*.16+pose.w;
  if(part<.5&&p.y>.92)p.yz=vec2(.92,0.)+turn(stoop)*(p.yz-vec2(.92,0.));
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
      // Activity modes: 1 phone (right forearm up), 2 carry (left arm still),
      // 3 vendor/chat gestures, 5 chat. Sit rests hands toward knees.
      float mode=pose.y;
      if(mode>0.5&&mode<1.5&&!left)angle=mix(angle,-.55,.85);
      if(mode>1.5&&mode<2.5&&left)angle=mix(angle,.12,.9);
      if(mode>2.5)angle+=sin(clock*2.1+traits.x*40.+(left?2.4:0.))*.34*(left?.55:1.);
      if(part<8.5)p.yz=shoulder+turn(angle)*(p.yz-shoulder);
      else{
        vec2 elbow=shoulder+turn(angle)*vec2(-.25,0.);
        angle+=.23+max(swing,0.)*.46;
        if(mode>0.5&&mode<1.5&&!left)angle=mix(angle,-1.85,.9);
        if(mode>1.5&&mode<2.5&&left)angle=mix(angle,.08,.9);
        if(pose.x>0.)angle=mix(angle,-.72,pose.x);
        p.yz=elbow+turn(angle)*(p.yz-vec2(1.1,0.));
      }
    }
    p.y+=shift;
  }
  // Secondary gait: pelvis roll, torso counter-yaw, lateral sway, breathing
  // and weight shift at rest, head look. Gain is recovered from arm swing
  // amplitude proxy motion.y sign cycle via legs spread; use shift depth.
  float gait=clamp(abs(motion.y)*3.2,0.,1.);
  // Leg-angle difference is a clean gait-cycle proxy: pelvis roll + sway,
  // torso counter-yaw above the hips.
  float cyc=clamp((legs.x-legs.z)*1.4,-1.,1.);
  float roll=cyc*.055*gait;
  p.xy=mat2(cos(roll),-sin(roll),sin(roll),cos(roll))*vec2(p.x,p.y-.88)+vec2(0.,.88);
  p.x+=cyc*.016*gait;
  if(part<.5&&p.y>.95){
    float ty=-cyc*.07*gait;
    p.xz=mat2(cos(ty),-sin(ty),sin(ty),cos(ty))*p.xz;
  }
  if(part<.5){
    p.x+=sin(traits.x*40.+clock*.9)*.004*(1.-gait); // idle weight shift
    if(p.y>1.42){
      // Head yaw (pose.z) + phone pitch, around the neck.
      float hy=pose.z;
      vec2 rel=p.xz-vec2(0.,-.03);
      p.xz=vec2(0.,-.03)+mat2(cos(hy),-sin(hy),sin(hy),cos(hy))*rel;
      if(pose.y>0.5&&pose.y<1.5)p.yz=vec2(1.45,-.03)+turn(.42)*(p.yz-vec2(1.45,-.03));
    }
    // Breathing chest expansion at rest.
    float breath=sin(clock*1.5+traits.x*40.)*.012*(1.-gait)*smoothstep(1.05,1.35,p.y);
    p.z-=breath; p.x*=1.+breath*.7;
  }
  n.yz=turn(angle)*n.yz;
  N=normalize(mat3(instanceMatrix)*n);
  P=(instanceMatrix*vec4(p,1.)).xyz;
  vec3 accent=mix(topColor,vec3(.98,.944,.836),.67);
  vec3 accessory=mix(pantsColor,topColor,step(.5,fract(traits.x*11.73)));
  vec3 footwear=mix(pantsColor*.77,vec3(.89,.86,.8),step(.59,outfit));
  dim=fabric<.5?complexion:fabric<1.5?hairColor:fabric<2.5?topColor:
    fabric<3.5?pantsColor:fabric<4.5?vec3(.94,.923,.88):fabric<5.5?footwear:
    fabric<6.5?accent:fabric<7.5?vec3(.07,.08,.087):
    fabric<8.5?mix(accessory,vec3(.18,.22,.19),.55):
    fabric<9.5?mix(accessory,accent,.32):
    fabric<10.5?accessory:mix(pantsColor,vec3(.18,.12,.09),.65);
  if(fabric==2.&&abs(position.y-1.235)<.034)dim*=1.075;
  dim*=mix(.64,1.,smoothstep(.01,.27,p.y));
  gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
}`
const fragmentShader =
  atmosphere +
  /* glsl */ `
varying vec4 restPoint;
varying float outfit;
varying vec2 traitSeed;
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
      if(traitSeed.y>3.5){ // football colourway: bold vertical stripes
        float stripe=step(.5,fract(p.x*9.+traitSeed.x*3.));
        material=mix(material,vec3(.93,.92,.9),stripe*.85);
      }else if(traitSeed.y>2.5){ // rain shell: glossy saturated band
        material=mix(material,material*1.25+.08,bandAt(p.y-1.3,.05,aa));
      }else if(traitSeed.y>1.5){ // delivery jacket: hi-vis chest band
        material=mix(material,vec3(.85,.9,.25),bandAt(p.y-1.24,.045,aa)*.9);
      }else if(traitSeed.y>.5){ // beach/athleisure: bright side panel
        material=mix(material,vec3(.95,.55,.2),bandAt(abs(p.x)-.15,.03,aa)*.8);
      }else if(outfit<.17){
        // Fine contrast hem and cuff on a solid tee.
        material=mix(material,dim*.72,bandAt(y-.968,.012,aa)*detail);
      }else if(outfit<.36){
        float stripe=bandAt(fract(y*12.5)-.5,.146,aa*12.);
        material=mix(material,vec3(.896,.87,.775),stripe*.79*detail);
      }else if(outfit<.52){
        material=mix(material,dim*.42,bandAt(p.y-1.284,.037,aa));
        material=mix(material,vec3(.858,.823,.69),bandAt(p.y-1.228,.008,aa)*detail);
      }else if(outfit<.75){
        float placket=bandAt(p.x,.012,aa)*front;
        float button=bandAt(p.x,.004,aa)*bandAt(fract(p.y*10.3)-.5,.044,aa*10.3);
        float pocket=bandAt(p.x+.083,.039,aa)*bandAt(y-1.256,.048,aa)*front;
        material*=1.-detail*(placket*.23+pocket*.14);
        material=mix(material,vec3(.952,.947,.913),button*front*detail);
      }else if(outfit<.87){
        float check=bandAt(fract(p.x*22.)-.5,.12,aa*22.)+bandAt(fract(y*21.)-.5,.12,aa*21.);
        material=mix(material,dim*.68,clamp(check,0.,1.)*detail*.65);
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
/** Strip crossings are stored strip-local (paving.ts); walker stations are
 * path-global. Convert, dropping out-of-range entries pushed onto
 * neighbouring strips instead of clamping them into phantom crossings. */
export function crossingStation(local: number, offset: number, length: number): number | undefined {
  return local < -0.5 || local > length + 0.5 ? undefined : local + offset
}
/** Density 0 means no pedestrians. The instanced capacity is the hard cap,
 * so density > 1 mainly offsets rain/night reductions. */
export function pedestrianCap(density: number, rain: number, hour: number): number {
  if (!Number.isFinite(density) || density <= 0.01) return 0
  const safeRain = Number.isFinite(rain) ? bound(rain, 0, 1) : 0
  const safeHour = Number.isFinite(hour) ? bound(hour, 0, 24) : 12
  let cap = capacity * bound(density, 0, 2)
  cap *= 1 - safeRain * 0.45
  if (safeHour < 5.5 || safeHour > 20) cap *= 0.55
  return bound(Math.round(cap), 0, capacity)
}
const shirts = [
  0x1ba59b, 0xed7131, 0xefe9cd, 0x263b52, 0x1c668d, 0x80273e, 0x4f8059, 0xf0b340, 0x8ea7ae, 0xefd6cc,
  0x382f39, 0x477575, 0xd44c43, 0xc9ceed, 0xecefe8,
  0x22282b, 0xb9b54a, 0x683f84, 0xd8b093, 0x53739e, 0x9a4038, 0xc8decc, 0x98734b,
  0xd982a2, 0x6a7970, 0x6eabd5, 0xe0cd62, 0x865e53,
]
const pants = [
  0x292e42, 0x284559, 0xc8b592, 0x2e3634, 0x23232e, 0x5a7587, 0xa5a194, 0x734552, 0x57584c, 0x426686,
  0xb5b4ad, 0x815e42, 0x6c745e, 0xd8d1bf, 0x25394d, 0x969eb4, 0x50445c, 0x9b674c,
]
const complexions = [
  0xf0bc92, 0xda976c, 0xc48456, 0xaf623b, 0x875134, 0x6e422c, 0x4c3021, 0xb88058, 0xe7b18f, 0x92512e,
  0xf3cfb2, 0xd4a17d, 0xa96e52, 0x774734, 0x583625, 0x38271f,
]
const haircuts = [
  0x201913, 0x271e19, 0x2c1e14, 0x483124, 0x130e0b, 0x886149, 0x281e18, 0x151313, 0x5d4731, 0xb4aba0,
  0x926339, 0xc0a06a, 0x703e32, 0x394040,
]
const greyHair = [0x5c5856, 0x817d79, 0xa8a39b, 0xcac4b8, 0xe1d9ce]
const beachStyles = [0, 2, 4, 6, 1, 7]
const rainStyles = [5, 7, 3, 1]
const activeStyles = [0, 2, 6]
const cityStyles = [0, 1, 2, 3, 4, 5, 6, 7]
// Appearance is seeded per agent and generated once at admission, not per tick.
// The triangular height distribution peaks near 1.71 m, with adult proportions
// at both ends (roughly 1.48–1.98 m before gait/stoop).
export function adultAppearance(random: () => number, age: number, context: number, jogger: boolean) {
  const pick = (values: readonly number[]) => values[Math.floor(random() * values.length)]
  const styles = jogger ? activeStyles : context === 3 ? rainStyles : context === 1 ? beachStyles : cityStyles
  const style = pick(styles)
  const complexion = pick(complexions)
  const top = pick(shirts)
  const bottom = pick(pants)
  const hair = age > .5 && random() < .72 ? pick(greyHair) : pick(haircuts)
  const height = .85 + .285 * (random() + random()) / 2
  const build = .85 + .34 * random()
  const morph = random() * 1.9 - .75
  return { style, palette: [complexion, top, bottom, hair] as Walker['palette'], height, build, morph }
}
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
export type PedState =
  | 'walk'
  | 'idle'
  | 'chat'
  | 'sit'
  | 'vendor'
  | 'wait'
  | 'cross'
  | 'startle'
  | 'dodge'
  | 'flee'
  | 'watch'
export type PedContext = {
  /** 0..24 local hour; density/activity curves. Default 12. */
  hour?: number
  /** 0 clear .. 1 heavy rain. Default from shared weather uniform. */
  rain?: number
  /** Player velocity m/s and yaw; enables TTC dodge/flee. */
  playerSpeed?: number
  playerYaw?: number
  /** Player height; gates crossing gap checks on bridges/decks. */
  playerY?: number
  /** True when player is in a car (default: autoBody uniform). */
  driving?: boolean
  /** Density multiplier 0..2 (settings slider). Default 1. */
  density?: number
  /** Stimulus events since last update. */
  horn?: { x: number; z: number }
  crash?: { x: number; z: number; energy: number }
  /** Small-radius startle (e.g. traffic near-miss): flinch, never flee. */
  startle?: { x: number; z: number; radius: number }
  weekend?: boolean
}
/**
 * Live pedestrian position published for traffic yielding and interaction
 * targeting. `obstacles()` reuses one array and its entries: consumers must
 * read values during the current tick, not retain entries across updates.
 * `seed` is the stable integer identity also used for bark selection.
 */
export type PedAgeClass = 'child' | 'adult' | 'elderly'
export interface PedestrianObstacleView {
  x: number
  z: number
  y: number
  vx: number
  vz: number
  radius: number
  crossing: boolean
  id: number
  seed: number
  archetype: BarkArchetype
  ageClass: PedAgeClass
  state: PedState
  temperament: number
}
export type NearestPedestrian = PedestrianObstacleView & { distance: number }
type Walker = Place & {
  id: number
  path: Strip[]
  side: number
  sideTarget: number
  sideVel: number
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
  state: PedState
  timer: number
  seed: number
  bold: number
  hurry: number
  social: number
  group: number
  groupOff: number
  age: number
  morph: number
  context: number
  poseMode: number
  sit: number
  headYaw: number
  lean: number
  vx: number
  vz: number
  crossTo: number
  crossFrom: number
  crossStation: number
  crossBlockedFor: number
  prevX: number
  prevZ: number
  push: number
  rerolls: number
  corner?: { path: Strip[]; station: number; sign: number; side: number; x: number; z: number }
  decided: number
  lodFar: boolean
  threatX: number
  threatZ: number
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
// Colours/traits (attrs 2..6) never change for a walker, so they are only
// rewritten when a different walker lands in the slot; returns true then.
function stamp(
  mesh: T.InstancedMesh,
  attrs: T.InstancedBufferAttribute[],
  w: Walker,
  staticCache: (Walker | undefined)[],
) {
  const i = mesh.count++
  rot.setFromAxisAngle(up, -w.yaw)
  model.compose(point.set(w.x, w.y + 0.007, w.z), rot, size.set(w.height * w.build, w.height, w.height))
  mesh.setMatrixAt(i, model)
  const gain = bound(w.velocity / w.speed, 0, 1.6)
  const cycle = 2 * Math.PI * w.phase
  const sit = w.sit
  const shift = -0.022 - Math.min(gain, 1) * (0.018 + 0.027 * Math.cos(2 * cycle)) - sit * 0.4
  const a = pose(w.phase, Math.min(gain, 1) * (1 - sit), shift, poseA),
    b = pose((w.phase + 0.5) % 1, Math.min(gain, 1) * (1 - sit), shift, poseB)
  // Sitting: thighs forward, shins down, blended by sit amount.
  const mix = (u: number, v: number) => u + (v - u) * sit
  attrs[0].setXYZW(i, mix(a.hip, -1.25), mix(a.shin, -0.12), mix(b.hip, -1.25), mix(b.shin, -0.12))
  attrs[1].setXYZW(
    i,
    shift,
    0.346 * Math.min(gain, 1.35) * Math.cos(cycle) * (1 - sit),
    a.toe - sit * 0.2,
    b.toe - sit * 0.2,
  )
  attrs[7].setXYZW(i, sit, w.poseMode, w.headYaw, w.lean)
  if (staticCache[i] === w) return false
  staticCache[i] = w
  writeColor(attrs[2], i, w.palette[0])
  writeColor(attrs[3], i, w.palette[1])
  writeColor(attrs[4], i, w.palette[2])
  writeColor(attrs[5], i, w.palette[3])
  attrs[6].setXYZW(i, (w.id % 104729) / 104729, w.age, w.morph, w.context)
  return true
}
function invalidate(attr: T.InstancedBufferAttribute, first: number, count: number) {
  if (count <= 0) return
  const prev = attr.updateRanges[0]
  let a = first * attr.itemSize
  let b = (first + count) * attr.itemSize
  if (prev) {
    a = Math.min(a, prev.start)
    b = Math.max(b, prev.start + prev.count)
    attr.clearUpdateRanges()
  }
  attr.addUpdateRange(a, b - a)
  attr.needsUpdate = true
}
const AMBIENT_STATES: PedState[] = ['idle', 'chat', 'sit', 'vendor', 'watch', 'startle']
const REROLL_ADULT: PedState[] = ['idle', 'chat', 'sit', 'vendor']
const dynamic = [
  'legs',
  'motion',
  'complexion',
  'topColor',
  'pantsColor',
  'hairColor',
  'traits',
  'pose',
]

export class Pedestrians {
  group = new T.Group()
  enabled = true
  private styles: T.InstancedMesh[] = []
  private readonly sunMaterial: T.ShaderMaterial

  withSunCasters(list: T.Object3D[], draw: () => void) {
    if (!this.group.visible || !this.styles.length) return draw()
    const original = this.styles[0].material
    try {
      for (const mesh of this.styles) {
        if (!mesh.count) continue
        mesh.material = this.sunMaterial
        list.push(mesh)
      }
      draw()
    } finally {
      for (const mesh of this.styles) mesh.material = original
    }
  }
  private styleAttrs: T.InstancedBufferAttribute[][] = []
  private styleStatic: (Walker | undefined)[][] = []
  private hash = new Map<number, Walker[]>()
  private cellPool: Walker[][] = []
  private neighbourBuf: Walker[] = []
  private groups = new Map<number, Walker[]>()
  private leaders = new Map<number, Walker>()
  private stampTick = -1
  private stampX = NaN
  private stampZ = NaN
  private stampAgents: Walker[] | undefined
  private stampCount = -1
  private stampDirty = true
  private contacts: T.InstancedMesh
  private agents: Walker[] = []
  private obstaclePool: PedestrianObstacleView[] = []
  private last?: Strip[]
  private lastX = Infinity
  private lastZ = Infinity
  private index = roadIndex<Strip>([])
  private readonly quay = pierWalk()
  private paths = new Map<number, Strip[]>()
  private accumulator = 0
  private tickCount = 0
  private refreshQueue: (() => void)[] = []
  private lastCap = -1
  private capRefreshCooldown = 0
  private playerX = 0
  private playerZ = 0
  private ctx: Required<Omit<PedContext, 'horn' | 'crash' | 'startle'>> = {
    hour: 12,
    rain: 0,
    playerSpeed: 0,
    playerYaw: 0,
    playerY: NaN,
    driving: false,
    density: 1,
    weekend: false,
  }
  /** Live telemetry for window.rio / perf overlay wiring. */
  readonly telemetry = {
    count: 0,
    visible: 0,
    states: {} as Partial<Record<PedState, number>>,
    ticks: 0,
  }
  private ageClass(w: Walker): PedAgeClass {
    // Preserve the defensive interaction gate for an invalid legacy age.
    return w.age < -0.5 ? 'child' : w.age > 0.5 ? 'elderly' : 'adult'
  }
  private archetype(w: Walker): BarkArchetype {
    const s = w.seg ?? w.path[0]
    if (w.state === 'vendor') return 'vendor'
    if (w.age > 0.5) return 'elderly'
    if (w.speed > 2) return 'jogger'
    if (s && (promenade(s) || waterfront(s))) return w.context === 1 ? 'beach' : 'promenade'
    if (w.poseMode === 2) return 'shopper'
    if (s && s.road.tier >= 3 && w.hurry > 0.55) return 'commuter'
    if (s && s.road.tier >= 3) return 'shopper'
    return 'generic'
  }
  private fillObstacle(out: PedestrianObstacleView, w: Walker) {
    out.x = w.x
    out.z = w.z
    out.y = w.y
    out.vx = w.vx
    out.vz = w.vz
    out.radius = 0.32 * bound(w.build, 0.85, 1.15) * bound(w.height / 0.95, 0.7, 1.05)
    out.crossing = w.state === 'cross'
    out.id = w.id
    out.seed = w.id
    out.archetype = this.archetype(w)
    out.ageClass = this.ageClass(w)
    out.state = w.state
    out.temperament = bound((w.social - 0.5) * 1.2 + (w.bold - 0.5) * 0.5, -1, 1)
    return out
  }
  /**
   * Current agents as traffic obstacles. The same array and entry objects
   * are reused and mutated by later calls, so this is allocation-free in
   * the frame loop; copy a value out if it must outlive the tick.
   */
  obstacles(): PedestrianObstacleView[] {
    const count = this.enabled ? this.agents.length : 0
    while (this.obstaclePool.length < count)
      this.obstaclePool.push({
        x: 0,
        z: 0,
        y: 0,
        vx: 0,
        vz: 0,
        radius: 0.32,
        crossing: false,
        id: 0,
        seed: 0,
        archetype: 'generic',
        ageClass: 'adult',
        state: 'walk',
        temperament: 0,
      })
    this.obstaclePool.length = count
    for (let i = 0; i < count; i++) this.fillObstacle(this.obstaclePool[i], this.agents[i])
    return this.obstaclePool
  }
  /**
   * Nearest live agent within `maxDistance`, as a snapshot safe to retain.
   * `excludeChildren` skips child agents entirely (insult targeting must
   * never land on a child; adults and elderly remain eligible).
   */
  nearest(
    x: number,
    z: number,
    maxDistance = Infinity,
    options?: { excludeChildren?: boolean },
  ): NearestPedestrian | undefined {
    if (!this.enabled) return undefined
    let best: Walker | undefined
    let bestDistance = maxDistance
    for (const w of this.agents) {
      if (options?.excludeChildren && this.ageClass(w) === 'child') continue
      const distance = Math.hypot(w.x - x, w.z - z)
      if (distance <= bestDistance) {
        best = w
        bestDistance = distance
      }
    }
    if (!best) return undefined
    return {
      ...this.fillObstacle(
        {
          x: 0,
          z: 0,
          y: 0,
          vx: 0,
          vz: 0,
          radius: 0.32,
          crossing: false,
          id: 0,
          seed: 0,
          archetype: 'generic',
          ageClass: 'adult',
          state: 'walk',
          temperament: 0,
        },
        best,
      ),
      distance: bestDistance,
    }
  }
  private avenue: Avenue
  constructor(avenue: Avenue) {
    this.avenue = avenue
    const material = new T.ShaderMaterial({ uniforms: avenue.city.shared, vertexShader, fragmentShader })
    this.sunMaterial = new T.ShaderMaterial({
      uniforms: { clock: avenue.city.shared.clock }, vertexShader,
      fragmentShader: 'void main(){gl_FragColor=vec4(1.);}',
      side: T.DoubleSide, colorWrite: false,
    })
    this.sunMaterial.allowOverride = false
    for (let k = 0; k < 2 * styleCount; k++) {
      const geometry = silhouette(k % styleCount, k >= styleCount)
      const attrs: T.InstancedBufferAttribute[] = []
      for (const key of dynamic) {
        const n = key === 'complexion' || key.endsWith('Color') ? 3 : 4
        const attribute = new T.InstancedBufferAttribute(
          new Float32Array(capacity * n),
          n,
        ).setUsage(T.DynamicDrawUsage)
        geometry.setAttribute(key, attribute)
        attrs.push(attribute)
      }
      this.styleAttrs.push(attrs)
      this.styleStatic.push(new Array(capacity))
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
          if(bias>0.&&textureSize(shadowMapRio,0).x==4096)
            direct*=smoothstep(28.,35.,distance(P,cameraPosition));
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
    if (surface.ground < 0.25) return
    if (path === this.quay ? !onPier(x, z) : surface.nearest?.road.id !== s.road.id) return
    if (s.road.tier >= 0 && (surface.off < 0.4 || surface.off > walkWidth(s, side) - 0.2 ||
        (side < 0 && waterfront(s)))) return
    return { x, z, y: surface.ground, heading: along(s), seg: s }
  }
  // Walkable lateral interval [lo,hi] for a walker on this path/side.
  private bounds(w: Walker): [number, number] {
    const s = w.seg ?? w.path[0]
    if (!s) return [w.side - 0.4, w.side + 0.4]
    if (promenade(s)) return [-1.75, 1.75]
    if (s.road.tier === -2) {
      const half = Math.max(.12, s.road.width * .5 - .34)
      return [-half, half]
    }
    const half = s.road.width / 2
    const width = Math.max(0.9, walkWidth(s, Math.sign(w.side) || 1))
    const inner = half + 0.42
    const outer = half + Math.max(0.75, width - 0.32)
    return w.side >= 0 ? [inner, outer] : [-outer, -inner]
  }
  // Crossing resolution: carriageway allowed, buildings/fixtures still not.
  private crossSite(w: Walker, station: number, side: number): Place | undefined {
    const s =
      w.path.find((v) => station >= v.offset && station <= v.offset + v.length) ?? w.seg ?? w.path[0]
    if (!s) return
    const [x, z] = lanePoint(s, station - s.offset, side)
    if (this.avenue.blocked(x, z, 0.35)) return
    const surface = this.avenue.locate(x, z, false)
    if (surface.ground < 0.2) return
    return { x, z, y: surface.ground, heading: along(s), seg: s }
  }
  // Activity weight: promenade/waterfront/commercial tiers, hour and rain.
  private activity(s: Strip): number {
    const { hour, rain, weekend } = this.ctx
    const museum = s.road === this.quay?.[0].road
    let w = museum ? 2.35 : promenade(s) ? 2.6 : waterfront(s) ? 1.9 : s.road.tier === -2 ? 1.15 : 1
    if (s.road.tier >= 3) w *= 1.35 // arterials/commercial frontage proxy
    const rush = Math.exp(-((hour - 8) ** 2) / 4) + Math.exp(-((hour - 18) ** 2) / 4)
    const lunch = Math.exp(-((hour - 12.5) ** 2) / 3)
    const beach = museum || promenade(s) || waterfront(s) ? Math.exp(-((hour - 16) ** 2) / 9) : 0
    w *= 0.35 + 0.75 * rush + 0.55 * lunch + (weekend ? 1.1 : 0.55) * beach
    if (hour < 5.5 || hour > 20) w *= 0.3
    w *= 1 - rain * (promenade(s) || waterfront(s) ? 0.85 : 0.55)
    return w
  }
  private effectiveCap(): number {
    const { rain, hour, density } = this.ctx
    return pedestrianCap(density, rain, hour)
  }
  private refresh(x: number, z: number) {
    this.stampDirty = true
    // Finish any pending pool first: replacing the queue would discard the
    // admit slice and starve spawning while driving between refreshes.
    this.drainRefresh(Infinity)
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
    for (const path of paths.values()) path.sort((a, b) => a.offset - b.offset)
    if (
      Math.abs(x - 26749) < 355 &&
      Math.abs(z + 3060) < 415 &&
      this.quay.some((s) => closest(s, x, z).dist < 166)
    ) {
      paths.set(this.quay[0].road.id, this.quay)
    }
    this.paths = paths
    // Keep existing agents (identity, phase, state) across tile refresh.
    this.agents = this.agents.filter((w) => {
      const path = paths.get(w.path[0].road.id)
      if (!path || !near(w.x, w.z, x, z, 110)) return false
      const p =
        w.state === 'cross' ? this.crossSite(w, w.station, w.side) : this.site(path, w.station, w.side)
      if (!p) return false
      w.path = path
      w.seg = p.seg
      w.y = p.y
      return true
    })
    const rolling = this.agents.length > 0
    const cap = this.effectiveCap()
    if (this.agents.length > cap)
      this.agents = this.agents
        .sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))
        .slice(0, cap)
    // Pool generation is sliced by count, not wall clock: how many paths
    // complete before admit must not depend on device speed, or the same
    // location admits different agents on different machines. A cold spawn
    // drains fully; rolling refreshes advance a fixed number of slices per
    // update and are completed before any newer refresh replaces them.
    this.refreshQueue = []
    const pool: { score: number; walker: Walker }[] = []
    const entries = [...paths.entries()].sort(
      (a, b) =>
        Math.hypot(a[1][0].a - x, a[1][0].b - z) - Math.hypot(b[1][0].a - x, b[1][0].b - z),
    )
    for (const [id, path] of entries)
      this.refreshQueue.push(() => this.poolPath(id, path, x, z, rolling, pool))
    this.refreshQueue.push(() => this.admit(pool, cap, x, z, rolling))
    this.drainRefresh(rolling ? 4 : Infinity)
  }
  private drainRefresh(slices: number) {
    this.stampDirty = true
    for (let i = 0; i < slices && this.refreshQueue.length; i++) this.refreshQueue.shift()!()
  }
  private admit(
    pool: { score: number; walker: Walker }[],
    cap: number,
    x: number,
    z: number,
    rolling: boolean,
  ) {
    pool.sort((a, b) => a.score - b.score)
    for (const { walker: w } of pool) {
      if (this.agents.length >= cap) break
      // Recheck distance at admit: the player may have moved since pooling.
      const d = Math.hypot(w.x - x, w.z - z)
      if (d > 125 || d < (rolling ? 18 : 6.4)) continue
      if (
        this.agents.some(
          (v) =>
            v.group !== w.group &&
            (near(v.x, v.z, w.x, w.z, 1.05) ||
              (Math.abs(v.side - w.side) < 0.45 &&
                v.path === w.path &&
                Math.abs(v.station - w.station) < 4.2)),
        )
      )
        continue
      this.agents.push(w)
    }
  }
  private poolPath(
    id: number,
    path: Strip[],
    x: number,
    z: number,
    rolling: boolean,
    pool: { score: number; walker: Walker }[],
  ) {
    const s = path[0],
      r = s.road,
      wide = promenade(s) || (r.footway && r.width >= 5.4),
      foot = r.tier === -2
    const end = path[path.length - 1]
    const weight = this.activity(s)
    const pitch = (wide ? 13.7 : foot ? 25.1 : 26.6) / bound(weight, 0.35, 2.4)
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
        const seed = random()
        const jitter = random() - .5
        let side = lanes[k] + jitter * (wide ? .7 : .3)
        const station = pitch * (slot + 0.09 + 0.82 * random())
        // Cheap annulus check before the expensive site() resolution, so a
        // long path slice is not unbounded work on out-of-range slots.
        const seg = path.find((v) => station >= v.offset && station <= v.offset + v.length)
        if (!seg) continue
        if (foot && !wide) side = jitter * Math.min(.72, Math.max(.12, r.width - .72))
        if (!foot && seg.walkSpan) {
          // Keep the kerb-side planting and utility strip free on wide
          // frontages. Choose once at spawn so walkers never snap sideways.
          const width = walkWidth(seg, side)
          if (width >= 2.5) side = Math.sign(side) * (r.width * .5 + 1.54 + (jitter + .5) * (width - 2.1))
        }
        const [ax, az] = lanePoint(seg, station - seg.offset, side)
        const approx = Math.hypot(ax - x, az - z)
        if (approx < (rolling ? 40 : 5) || approx > 128) continue
        const p = this.site(path, station, side)
        if (!p) continue
        const d = Math.hypot(p.x - x, p.z - z)
        // Anti-pop: rolling spawns stay beyond 42 m (outside immediate view
        // on most streets); cold spawn may fill closer.
        if (d < (rolling ? 42 : 6.4) || d > 125) continue
        const sign = random() < 0.5 ? 1 : -1
        if (!this.site(path, station + sign * 0.93, side)) continue
        const social = random()
        const groupSize = social > 0.78 ? 3 : social > 0.52 ? 2 : 1
        const group = Math.imul(id, 131) ^ Math.imul(slot + 7, 8191) ^ k
        // Group members share scenario and pace: a group must not split
        // into a vendor, a sitter and a walker at spawn. Stationary groups
        // chat or idle together; vendor/sit are solo scenarios.
        const scenarioRoll = random()
        // Adult-only population; companions share the broad age class.
        const ageBase = random() < .12 ? .75 : .1
        const groupPlan: {
          state: PedState
          poseMode: number
          speed: number
          ageBase: number
        } = {
          ageBase,
          state:
            groupSize > 1
              ? scenarioRoll < 0.14
                ? 'chat'
                : scenarioRoll < 0.2
                  ? 'idle'
                  : 'walk'
              : scenarioRoll < 0.07
                ? 'vendor'
                : scenarioRoll < 0.13
                  ? 'sit'
                  : scenarioRoll < 0.2
                    ? 'chat'
                    : scenarioRoll < 0.27
                      ? 'idle'
                      : 'walk',
          poseMode: 0,
          speed:
            wide && ageBase < 0.5 && random() < 0.16
              ? 2.2 + random()
              : 0.94 + 0.57 * random(),
        }
        groupPlan.poseMode =
          groupPlan.state === 'vendor' || groupPlan.state === 'chat'
            ? 3
            : groupPlan.state === 'idle' && random() < 0.6
              ? 1
              : random() < 0.14
                ? 1
                : random() < 0.12
                  ? 2
                  : 0
        if (groupPlan.speed > 2) groupPlan.poseMode = 0
        for (let member = 0; member < groupSize; member++) {
          const mSide = side + (member - (groupSize - 1) / 2) * 0.58
          const mStation = station + (member % 2 ? -0.35 : 0.15)
          const mp = member === 0 ? p : this.site(path, mStation, mSide)
          if (!mp) continue
          pool.push({
            score: (d * (wide ? 0.78 : 1)) / weight + member * 2,
            walker: this.makeWalker(
              mp, path, mSide, mStation, sign, random, seed, group, member, s, groupPlan,
            ),
          })
        }
      }
    }
  }
  private makeWalker(
    p: Place,
    path: Strip[],
    side: number,
    station: number,
    sign: number,
    random: () => number,
    seed: number,
    group: number,
    member: number,
    s: Strip,
    groupPlan: { state: PedState; poseMode: number; speed: number; ageBase: number },
  ): Walker {
    const age = groupPlan.ageBase > .5 ? .55 + random() * .45 : random() * .36
    const wide = promenade(s) || waterfront(s)
    const jogger = groupPlan.speed > 2 && age < 0.4
    // Shared group pace with small per-member jitter; elderly groups move more slowly.
    let speed = groupPlan.speed * (0.97 + random() * 0.06)
    if (age > 0.5) speed = Math.min(speed * 0.72, 1.15)
    const state = groupPlan.state
    const poseMode = jogger ? 0 : groupPlan.poseMode
    const context =
      this.ctx.rain > 0.35 && random() < 0.5
        ? 3
        : wide && random() < 0.55
          ? 1
          : s.road.tier >= 3 && age < 0.5 && random() < 0.07
            ? 2
            : random() < 0.05
              ? 4
              : 0
    const identity = (group ^ Math.imul(member + 1, 0x9e3779b1)) >>> 0
    // Separate appearance RNG from the group/waypoint stream: changes to the
    // wardrobe don't perturb other walkers' behavior, and group members vary.
    const appearance = adultAppearance(rng(identity ^ 0x6b43b8e1), age, context, jogger)
    return {
      ...p,
      id: identity,
      path,
      side,
      sideTarget: side,
      sideVel: 0,
      station,
      ...appearance,
      sign,
      yaw: p.heading + (sign < 0 ? Math.PI : 0),
      phase: random(),
      velocity: state === 'walk' ? speed * 0.6 : 0,
      speed,
      rest: 0,
      state,
      timer: state === 'walk' ? 15 + random() * 45 : 6 + random() * 26,
      seed,
      bold: random(),
      hurry: random(),
      social: random(),
      group,
      groupOff: member,
      age,
      context,
      poseMode,
      sit: state === 'sit' ? 1 : 0,
      headYaw: 0,
      lean: jogger ? 0.14 : 0,
      vx: 0,
      vz: 0,
      crossTo: side,
      crossFrom: side,
      crossStation: station,
      crossBlockedFor: 0,
      prevX: p.x,
      prevZ: p.z,
      push: 0,
      rerolls: 0,
      decided: -1,
      lodFar: false,
      threatX: 0,
      threatZ: 0,
    }
  }
  // Corner continuation: at a path end, join a connecting road sharing the
  // endpoint node instead of reversing. The walker traverses to the new
  // sidewalk through wait/cross (gap-checked), never teleports: only a
  // sub-metre join is adopted directly. Returns false at a true dead end.
  // Triggering this was the bug: site() rejects points inside a crossing
  // road's corridor, so a walker is blocked metres before the path end and
  // the old atEnd test (0.6 m) never fired; and the target site 1.2 m into
  // the connecting road is likewise inside the old road's corridor, so
  // site() rejected every candidate. Hence: move() calls this when blocked
  // within 14 m of the end, candidates are tried at several insets, and a
  // geometric traverse target is the fallback when site() refuses them all
  // (the traverse itself is gap-checked in wait/cross).
  private continueCorner(w: Walker): boolean {
    const endStrip = w.sign > 0 ? w.path[w.path.length - 1] : w.path[0]
    if (!endStrip) return false
    const ex = w.sign > 0 ? endStrip.a + endStrip.dx * endStrip.length : endStrip.a
    const ez = w.sign > 0 ? endStrip.b + endStrip.dz * endStrip.length : endStrip.b
    if (Math.hypot(ex - w.x, ez - w.z) > 24) return false
    const key = nodeKey(ex, ez)
    const dirX = Math.sin(w.yaw),
      dirZ = -Math.cos(w.yaw)
    type Candidate = {
      path: Strip[]
      strip: Strip
      atStart: boolean
      sign: number
      side: number
      score: number
    }
    const candidates: Candidate[] = []
    for (const path of this.paths.values()) {
      if (path === w.path || path[0].road.id === w.path[0].road.id) continue
      for (const atStart of [true, false]) {
        const strip = atStart ? path[0] : path[path.length - 1]
        const nx = atStart ? strip.a : strip.a + strip.dx * strip.length
        const nz = atStart ? strip.b : strip.b + strip.dz * strip.length
        // Shared OSM node is the join; a near-miss endpoint (softened
        // geometry, decimetre rounding) within 1.5 m at the same height
        // also joins — height keeps bridges/tunnels grade-separated.
        if (nodeKey(nx, nz) !== key) {
          if (Math.hypot(nx - ex, nz - ez) > 1.5) continue
          const gy = this.avenue.locate(nx, nz, false).ground
          if (!Number.isFinite(gy) || Math.abs(gy - w.y) > 1.5) continue
        }
        const sign = atStart ? 1 : -1
        const lanes = promenade(strip)
          ? [0]
          : strip.road.tier === -2
            ? [0.21]
            : [-strip.road.width / 2 - 1.16, strip.road.width / 2 + 1.16]
        for (const side of lanes) {
          const station = atStart ? strip.offset + 2.5 : strip.offset + strip.length - 2.5
          const [lx, lz] = lanePoint(strip, station - strip.offset, side)
          const dist = Math.hypot(lx - w.x, lz - w.z)
          if (dist > 26) continue
          // Heading continuity: prefer arms that continue the walk, not a
          // U-turn back along the junction; prefer the side the walker is
          // already on (no needless carriageway traverse).
          const cont = (strip.dx * sign * dirX + strip.dz * sign * dirZ) * 3
          const sameSide = Math.sign(side) === Math.sign(w.side) ? 1.5 : 0
          candidates.push({ path, strip, atStart, sign, side, score: dist - cont - sameSide })
        }
      }
    }
    candidates.sort((a, b) => a.score - b.score)
    for (const c of candidates.slice(0, 4)) {
      // Several insets: the first metres of the connecting sidewalk sit
      // inside the old road's corridor and site() rejects them.
      for (const inset of [1.2, 2.5, 4, 6, 8]) {
        const station = c.atStart
          ? c.strip.offset + inset
          : c.strip.offset + c.strip.length - inset
        if (station < c.path[0].offset || station > c.path[c.path.length - 1].offset + c.path[c.path.length - 1].length)
          continue
        const place = this.site(c.path, station, c.side)
        if (place) return this.adoptCorner(w, c.path, station, c.sign, c.side, place)
      }
    }
    // Fallback traverse: no site() approved any candidate (junction
    // geometry), so traverse geometrically to the best candidate's
    // sidewalk point and adopt it on arrival (see cross state).
    const best = candidates[0]
    if (!best) return false
    const station = best.atStart
      ? best.strip.offset + 3
      : best.strip.offset + best.strip.length - 3
    const [lx, lz] = lanePoint(best.strip, station - best.strip.offset, best.side)
    const ground = this.avenue.locate(lx, lz, false).ground
    if (!Number.isFinite(ground) || ground < 0.2) return false
    return this.adoptCorner(w, best.path, station, best.sign, best.side, {
      x: lx,
      y: ground,
      z: lz,
      heading: along(best.strip),
      seg: best.strip,
    })
  }
  private adoptCorner(
    w: Walker,
    path: Strip[],
    station: number,
    sign: number,
    side: number,
    place: Place,
  ): boolean {
    w.decided = -1
    if (Math.hypot(place.x - w.x, place.z - w.z) <= 1) {
      w.path = path
      w.station = station
      w.sign = sign
      w.side = side
      w.sideTarget = side
      Object.assign(w, place)
      return true
    }
    // Traverse: wait for a safe gap, then cross to the target sidewalk.
    w.corner = { path, station, sign, side, x: place.x, z: place.z }
    w.crossFrom = w.side
    w.crossTo = side
    w.crossStation = w.station
    w.state = 'wait'
    w.timer = 0
    return true
  }
  // Vehicles approaching a crossing point, in walkGraph gap terms: signed
  // distance along each driver's travel to the point, filtered to drivers
  // whose corridor actually passes it. A stopped vehicle on the point is
  // reported close so gapAcceptable blocks; passed vehicles are ignored.
  private approaching(w: Walker, cx: number, cz: number, halfWidth: number) {
    const vehicles: { distance: number; speed: number }[] = []
    const consider = (vx: number, vz: number, vy: number, yaw: number, speed: number) => {
      if (![vx, vz, yaw, speed].every(Number.isFinite)) return
      // Height gate: a car on a bridge/deck above (or tunnel below) the
      // crossing is not a gap constraint. Unknown player height (NaN)
      // is treated as same level, the conservative choice.
      if (Number.isFinite(vy) && Math.abs(vy - w.y) >= 2.8) return
      const fx = Math.sin(yaw),
        fz = -Math.cos(yaw)
      const dx = cx - vx,
        dz = cz - vz
      const ahead = dx * fx + dz * fz
      const lateral = dx * fz - dz * fx
      if (Math.abs(lateral) > halfWidth + 1.6) return
      if (ahead < -2.5) return
      vehicles.push({ distance: ahead <= 0 ? 0.5 : ahead, speed: Math.abs(speed) })
    }
    for (const d of this.avenue.traffic.agents) consider(d.x, d.z, d.y, d.yaw, d.speed)
    // The player's car counts in the gap too: pedestrians used to step
    // out in front of it because only traffic agents were considered.
    if (this.ctx.driving)
      consider(
        this.playerX,
        this.playerZ,
        this.ctx.playerY,
        this.ctx.playerYaw + (this.ctx.playerSpeed < 0 ? Math.PI : 0),
        this.ctx.playerSpeed,
      )
    return vehicles
  }
  // May the walker start crossing now? Signalised: pedSignal walk phase
  // (vehicle red on the road being crossed) plus a real vehicle gap.
  // Unsignalised: gap acceptance only, boldness-scaled; a long wait raises
  // boldness but never forces a cross into traffic.
  private crossAllowed(w: Walker): boolean {
    const length = w.corner
      ? Math.hypot(w.corner.x - w.x, w.corner.z - w.z)
      : Math.abs(w.crossTo - w.side)
    const walkSpeed = w.speed * (1.25 + w.hurry * 0.35)
    const boldness = bound(w.bold + Math.max(0, w.timer - 10) * 0.02, 0, 1)
    const s = w.seg
    const halfWidth = s ? s.road.width / 2 : 5
    let cx = w.x,
      cz = w.z
    if (w.corner) {
      cx = (w.x + w.corner.x) / 2
      cz = (w.z + w.corner.z) / 2
    } else if (s) {
      const [mx, mz] = lanePoint(s, w.crossStation - s.offset, 0)
      cx = mx
      cz = mz
    }
    const gap = gapAcceptable({
      crossingLength: length,
      walkSpeed,
      boldness,
      vehicles: this.approaching(w, cx, cz, halfWidth),
    })
    if (!gap.accept) return false
    if (!s?.signals?.length) return true
    // Nearest signal to the crossing on this road (global stations).
    let axis: number | undefined
    let bestDist = 26
    for (const light of s.signals) {
      const d = Math.abs(light.d - w.crossStation)
      if (d < bestDist) {
        bestDist = d
        axis = light.axis
      }
    }
    if (axis === undefined) return true
    const clock = this.avenue.material?.uniforms?.signalClock?.value ?? 0
    const phase = pedSignal(clock, axis, length / Math.max(0.3, walkSpeed))
    if (phase.state === 'walk') return true
    // Bold jaywalk on flashing only with the gap already verified above.
    return phase.state === 'flashing' && boldness > 0.8
  }
  update(dt: number, x: number, z: number, context?: PedContext) {
    this.group.visible = this.enabled && this.avenue.ready && this.avenue.city.roads
    if (!this.group.visible) return false
    // NaN guards: one bad frame (dt/hour/rain/player) must not poison the
    // accumulator, cap or agent state for the rest of the session.
    if (!Number.isFinite(x) || !Number.isFinite(z)) return false
    const safeDt = Number.isFinite(dt) ? bound(dt, 0, 0.25) : 0
    this.playerX = x
    this.playerZ = z
    if (context) {
      const c = this.ctx
      if (context.hour !== undefined && Number.isFinite(context.hour))
        c.hour = bound(context.hour, 0, 24)
      if (context.rain !== undefined && Number.isFinite(context.rain))
        c.rain = bound(context.rain, 0, 1)
      if (context.playerSpeed !== undefined)
        c.playerSpeed = Number.isFinite(context.playerSpeed) ? bound(context.playerSpeed, -60, 60) : 0
      if (context.playerYaw !== undefined && Number.isFinite(context.playerYaw))
        c.playerYaw = context.playerYaw
      if (context.playerY !== undefined)
        c.playerY = Number.isFinite(context.playerY) ? context.playerY : NaN
      if (context.driving !== undefined) c.driving = context.driving
      if (context.density !== undefined && Number.isFinite(context.density))
        c.density = bound(context.density, 0, 2)
      if (context.weekend !== undefined) c.weekend = context.weekend
      const finitePoint = (v?: { x: number; z: number }) =>
        !!v && Number.isFinite(v.x) && Number.isFinite(v.z)
      if (finitePoint(context.horn)) this.stimulus(context.horn!.x, context.horn!.z, 14, 'startle')
      if (finitePoint(context.crash))
        this.stimulus(
          context.crash!.x,
          context.crash!.z,
          10 + bound(Number.isFinite(context.crash!.energy) ? context.crash!.energy : 0, 0, 10) * 2,
          'flee',
        )
      if (finitePoint(context.startle))
        this.stimulus(
          context.startle!.x,
          context.startle!.z,
          bound(Number.isFinite(context.startle!.radius) ? context.startle!.radius : 6, 0, 20),
          'startle',
        )
    } else {
      const shared = this.avenue.city.shared
      const weather = shared.weather?.value?.x
      this.ctx.rain = Number.isFinite(weather) ? bound(weather, 0, 1) : 0
      this.ctx.driving = (shared.autoBody?.value?.w ?? 0) > 0
    }
    const cap = this.effectiveCap()
    if (cap === 0 && this.agents.length) this.agents = []
    // Density restore while stationary: refresh used to trigger only on
    // profile change or moving 36 m, so raising the slider (or rain
    // clearing) never respawned anyone until the player moved. A cap
    // increase beyond hysteresis refreshes now; a decrease trims the
    // farthest agents immediately instead of waiting for a refresh.
    this.capRefreshCooldown = Math.max(0, this.capRefreshCooldown - safeDt)
    const capRose =
      this.lastCap >= 0 && cap > this.lastCap + 2 && this.agents.length < cap &&
      this.capRefreshCooldown <= 0
    if (this.lastCap >= 0 && cap < this.lastCap - 2 && this.agents.length > cap)
      this.agents = this.agents
        .sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))
        .slice(0, cap)
    if (capRose) {
      this.capRefreshCooldown = 4
      this.lastCap = cap
    }
    else if (!(this.lastCap >= 0 && cap > this.lastCap + 2 && this.agents.length < cap))
      this.lastCap = cap
    if (capRose || this.last !== this.avenue.profiles || !near(x, z, this.lastX, this.lastZ, 36))
      this.refresh(x, z)
    else if (this.refreshQueue.length) this.drainRefresh(4)
    // Fixed 30 Hz behaviour tick; render stamping every call.
    this.accumulator = Math.min(this.accumulator + safeDt, 0.1)
    while (this.accumulator >= 1 / 30) {
      this.accumulator -= 1 / 30
      this.tick(1 / 30, x, z)
    }
    return this.stampAll(x, z)
  }
  private stimulus(sx: number, sz: number, radius: number, kind: 'startle' | 'flee') {
    this.stampDirty = true
    if (!Number.isFinite(sx) || !Number.isFinite(sz) || !Number.isFinite(radius)) return
    for (const w of this.agents) {
      if (!near(w.x, w.z, sx, sz, radius)) continue
      // Crossing/waiting agents finish their traverse; fleeing mid-road
      // wedges them in the carriageway.
      if (w.state === 'cross' || w.state === 'wait') continue
      if (kind === 'flee' && w.bold < 0.75) {
        w.state = 'flee'
        w.timer = 2 + w.bold * 2
      } else if (w.state === 'walk' || w.state === 'idle' || w.state === 'chat') {
        w.state = kind === 'flee' ? 'watch' : 'startle'
        w.timer = kind === 'flee' ? 3 + w.social * 4 : 0.35
      }
      w.threatX = sx
      w.threatZ = sz
    }
  }
  private tick(dt: number, x: number, z: number) {
    this.tickCount++
    // Spatial hash, 2 m cells, rebuilt per tick. Map/cell/neighbour
    // buffers are pooled across ticks: at 30 Hz the fresh Map + per-agent
    // arrays were pure GC churn for at most `capacity` agents.
    const hash = this.hash
    for (const cell of hash.values()) {
      cell.length = 0
      this.cellPool.push(cell)
    }
    hash.clear()
    for (const w of this.agents) {
      const k = Math.floor(w.x / 2) + 100000 * Math.floor(w.z / 2)
      let cell = hash.get(k)
      if (!cell) {
        cell = this.cellPool.pop() ?? []
        hash.set(k, cell)
      }
      cell.push(w)
    }
    const neighbours = (w: Walker): Walker[] => {
      const out = this.neighbourBuf
      out.length = 0
      const cx = Math.floor(w.x / 2),
        cz = Math.floor(w.z / 2)
      for (let i = cx - 1; i <= cx + 1; i++)
        for (let j = cz - 1; j <= cz + 1; j++) {
          const cell = hash.get(i + 100000 * j)
          if (cell) for (const v of cell) if (v !== w) out.push(v)
        }
      return out
    }
    // Group cohesion: members follow the leader's ambient state and pace
    // instead of rerolling independently and dissolving within a minute.
    const groups = this.groups
    for (const mates of groups.values()) {
      mates.length = 0
      this.cellPool.push(mates)
    }
    groups.clear()
    this.leaders.clear()
    for (const w of this.agents) {
      let mates = groups.get(w.group)
      if (!mates) {
        mates = this.cellPool.pop() ?? []
        groups.set(w.group, mates)
      }
      mates.push(w)
      const leader = this.leaders.get(w.group)
      if (!leader || w.groupOff < leader.groupOff) this.leaders.set(w.group, w)
    }
    const leaderOf = (w: Walker) => {
      const mates = groups.get(w.group)
      if (!mates || mates.length < 2) return undefined
      return this.leaders.get(w.group)
    }
    for (const w of this.agents) {
      const leader = leaderOf(w)
      if (!leader || leader === w) continue
      if (Math.hypot(leader.x - w.x, leader.z - w.z) > 30) continue
      if (AMBIENT_STATES.includes(leader.state) && w.state === 'walk') {
        // Vendor/sit are solo scenarios; companions chat/idle alongside.
        w.state =
          leader.state === 'vendor' || leader.state === 'sit'
            ? 'chat'
            : leader.state === 'startle'
              ? 'startle'
              : leader.state
        w.timer = Math.max(w.timer, leader.timer)
        w.poseMode = w.state === 'chat' ? 3 : w.poseMode
      } else if (leader.state === 'walk' && (w.state === 'idle' || w.state === 'chat')) {
        w.state = 'walk'
        w.timer = Math.max(w.timer, 10)
      } else if (
        (leader.state === 'flee' || leader.state === 'dodge') &&
        (w.state === 'walk' || w.state === 'idle' || w.state === 'chat')
      ) {
        w.state = leader.state
        w.timer = Math.max(w.timer, leader.timer)
        w.threatX = leader.threatX
        w.threatZ = leader.threatZ
      }
    }
    const car = this.ctx.driving
    const pSpeed = Math.abs(this.ctx.playerSpeed)
    const pVx = Math.sin(this.ctx.playerYaw) * this.ctx.playerSpeed
    const pVz = -Math.cos(this.ctx.playerYaw) * this.ctx.playerSpeed
    for (const w of this.agents) {
      w.prevX = w.x
      w.prevZ = w.z
      const dxP = w.x - x,
        dzP = w.z - z
      const distP = Math.hypot(dxP, dzP)
      // Head look: toward player when close, toward threat when reacting,
      // toward road when waiting to cross; otherwise gentle scanning.
      let lookTarget = Math.sin(this.tickCount * 0.011 + w.seed * 40) * 0.24
      if (distP < 7) {
        const toPlayer = Math.atan2(x - w.x, -(z - w.z))
        lookTarget = bound(Math.atan2(Math.sin(toPlayer - w.yaw), Math.cos(toPlayer - w.yaw)), -1.1, 1.1)
      }
      w.headYaw += (lookTarget - w.headYaw) * Math.min(1, dt * 6)
      w.sit += ((w.state === 'sit' ? 1 : 0) - w.sit) * Math.min(1, dt * 3.5)
      // Vehicle threat: TTC dodge/flee replaces the old vanish bubble.
      if (car && pSpeed > 1 && distP < 26) {
        const relVx = w.vx - pVx,
          relVz = w.vz - pVz
        const closing = -(dxP * relVx + dzP * relVz) / Math.max(distP, 0.01)
        const lateralMiss = Math.abs(dxP * pVz - dzP * pVx) / Math.max(pSpeed, 0.01)
        const ttc = closing > 0.5 ? distP / closing : Infinity
        if (lateralMiss < 2.1 && ttc < 1.7 && w.state !== 'flee' && w.state !== 'dodge') {
          if (w.state === 'cross') {
            // Hurry across; never flee back into the carriageway.
            w.velocity = Math.min(3.2, w.velocity + 1.2)
            w.threatX = x
            w.threatZ = z
          } else if (w.state !== 'wait') {
            w.state = ttc < 0.85 || pSpeed > 12 ? 'flee' : 'dodge'
            w.timer = w.state === 'flee' ? 2.4 : 0.55
            w.threatX = x
            w.threatZ = z
          }
        }
      }
      switch (w.state) {
        case 'idle':
        case 'chat':
        case 'sit':
        case 'vendor':
        case 'watch': {
          w.velocity = Math.max(0, w.velocity - dt * 4.7)
          w.timer -= dt
          if (w.state === 'watch') {
            const toThreat = Math.atan2(w.threatX - w.x, -(w.threatZ - w.z))
            w.yaw += Math.atan2(Math.sin(toThreat - w.yaw), Math.cos(toThreat - w.yaw)) * dt * 4
          }
          if (w.timer <= 0) {
            const leader = leaderOf(w)
            if (leader && leader !== w && Math.hypot(leader.x - w.x, leader.z - w.z) <= 30) {
              // Followers wait for the leader's reroll (state sync above).
              w.timer = 0.5
              break
            }
            // Re-roll ambient life sometimes instead of draining to 100%
            // walkers within half a minute of spawn.
            const roll = rng(w.id ^ Math.imul(++w.rerolls, 2654435761))()
            if (roll < 0.35 && w.state !== 'watch') {
              w.state = REROLL_ADULT[Math.floor(roll * 11.4) % 4]
              w.poseMode = w.state === 'vendor' || w.state === 'chat' ? 3 : roll < 0.18 ? 1 : 0
              w.timer = 6 + roll * 60
            } else {
              w.state = 'walk'
              w.timer = 15 + roll * 45
              w.poseMode = w.poseMode === 3 ? 0 : w.poseMode
            }
          }
          break
        }
        case 'startle': {
          w.velocity = Math.max(0, w.velocity - dt * 6)
          w.timer -= dt
          const toThreat = Math.atan2(w.threatX - w.x, -(w.threatZ - w.z))
          w.yaw += Math.atan2(Math.sin(toThreat - w.yaw), Math.cos(toThreat - w.yaw)) * dt * 8
          if (w.timer <= 0) w.state = 'walk'
          break
        }
        case 'wait': {
          w.velocity = Math.max(0, w.velocity - dt * 4.7)
          w.timer += dt
          const targetYaw = w.corner
            ? Math.atan2(w.corner.x - w.x, -(w.corner.z - w.z))
            : w.heading + (w.crossTo > w.side ? Math.PI / 2 : -Math.PI / 2)
          w.yaw += Math.atan2(Math.sin(targetYaw - w.yaw), Math.cos(targetYaw - w.yaw)) * dt * 5
          if (this.crossAllowed(w)) {
            w.state = 'cross'
            w.timer = 0
            w.crossBlockedFor = 0
          } else if (w.timer > 45) {
            // Give up and walk on rather than wait forever; never force a
            // cross into traffic.
            if (w.corner) w.sign *= -1
            w.corner = undefined
            w.state = 'walk'
            w.timer = 20
          }
          break
        }
        case 'cross':
          this.advanceCrossing(w, dt)
          break
        case 'dodge':
        case 'flee': {
          w.timer -= dt
          const away = Math.atan2(w.x - w.threatX, -(w.z - w.threatZ))
          const runSpeed = w.state === 'flee' ? 3 + w.bold * 1.4 : 2.3
          w.velocity = Math.min(runSpeed, w.velocity + dt * 7)
          w.lean = 0.22
          // Flee along the corridor away from threat; lateral burst to bounds.
          const headingSign = Math.cos(away - w.heading) >= 0 ? 1 : -1
          if (w.state === 'flee') w.sign = headingSign
          const [lo, hi] = this.bounds(w)
          // Dodge away from the threat's lateral position, not toward the
          // nearest bound (which may be the kerb the car is coming from).
          const seg = w.seg ?? w.path[0]
          const axisX = seg ? -seg.dz : 1,
            axisZ = seg ? seg.dx : 0
          const threatLat = w.side + (w.threatX - w.x) * axisX + (w.threatZ - w.z) * axisZ
          w.sideTarget = threatLat > (lo + hi) / 2 ? lo : hi
          this.move(w, dt, neighbours(w), x, z, true, groups.get(w.group))
          if (w.timer <= 0) {
            w.state = 'walk'
            w.lean = w.speed > 2 ? 0.14 : 0
          }
          break
        }
        default: {
          // walk; occasionally stop for ambient life, then re-roll above.
          w.timer -= dt
          const walkLeader = leaderOf(w)
          if (w.timer <= 0 && w.speed <= 2 && (!walkLeader || walkLeader === w)) {
            const roll = rng(w.id ^ Math.imul(++w.rerolls, 2246822519))()
            if (roll < 0.22) {
              w.state = roll < 0.1 ? 'chat' : 'idle'
              w.poseMode = w.state === 'chat' ? 3 : roll < 0.16 ? 1 : w.poseMode
              w.timer = 5 + roll * 90
              break
            }
            w.timer = 15 + roll * 45
          }
          this.walkDecision(w)
          if (w.state === 'walk') this.move(w, dt, neighbours(w), x, z, false, groups.get(w.group))
        }
      }
      // Actual velocity from displacement (crossing/lateral motion
      // included), for TTC and traffic yield prediction.
      w.vx = (w.x - w.prevX) / dt
      w.vz = (w.z - w.prevZ) / dt
    }
    this.separate(dt, x, z)
  }
  private advanceCrossing(w: Walker, dt: number) {
    w.timer += dt
    const speed = w.speed * (1.25 + w.hurry * 0.35)
    w.velocity = Math.min(speed, w.velocity + dt * 3.4)
    if (w.corner) {
      // Corner traverse toward the connecting sidewalk point.
      const dx = w.corner.x - w.x,
        dz = w.corner.z - w.z
      const dist = Math.hypot(dx, dz)
      const step = w.velocity * dt
      if (dist <= Math.max(step, 0.25)) {
        const c = w.corner
        w.corner = undefined
        const p = this.site(c.path, c.station, c.side)
        // Adopt even when site() still refuses the junction point:
        // the walker is physically there, and staying on the old
        // path would loop it back into the same blocked corner.
        w.path = c.path
        w.station = c.station
        w.sign = c.sign
        w.side = c.side
        w.sideTarget = c.side
        if (p) Object.assign(w, p)
        else {
          w.x = c.x
          w.z = c.z
          w.seg = c.path.find(
            (v) => c.station >= v.offset && c.station <= v.offset + v.length,
          )
          const ground = this.avenue.locate(w.x, w.z, false).ground
          if (Number.isFinite(ground) && ground >= 0.2) w.y = ground
          if (w.seg) w.heading = along(w.seg)
        }
        w.state = 'walk'
        w.timer = 15 + w.social * 30
      } else {
        w.x += (dx / dist) * step
        w.z += (dz / dist) * step
        const ground = this.avenue.locate(w.x, w.z, false).ground
        if (ground >= 0.2) w.y = ground
        w.phase = (w.phase + step / (w.height * 1.14)) % 1
        const yaw = Math.atan2(dx, -dz)
        w.yaw += Math.atan2(Math.sin(yaw - w.yaw), Math.cos(yaw - w.yaw)) * dt * 7
      }
      return
    }
    const dir = Math.sign(w.crossTo - w.side) || 1
    const step = dir * w.velocity * dt
    const nextSide =
      Math.abs(w.crossTo - w.side) <= Math.abs(step) ? w.crossTo : w.side + step
    let p = this.crossSite(w, w.crossStation, nextSide)
    if (!p) {
      // Try a small detour along the road before giving up this line.
      for (const shift of [0.7, -0.7, 1.4, -1.4]) {
        p = this.crossSite(w, w.crossStation + shift, nextSide)
        if (p) {
          w.crossStation += shift
          break
        }
      }
    }
    if (p) {
      w.crossBlockedFor = 0
      w.side = nextSide
      w.sideTarget = nextSide
      w.station = w.crossStation
      w.phase = (w.phase + Math.abs(step) / (w.height * 1.14)) % 1
      Object.assign(w, p)
      const yaw = w.heading + (dir > 0 ? Math.PI / 2 : -Math.PI / 2)
      w.yaw += Math.atan2(Math.sin(yaw - w.yaw), Math.cos(yaw - w.yaw)) * dt * 7
    } else {
      w.crossBlockedFor += dt
      if (
        w.crossBlockedFor > 2.5 &&
        w.crossTo !== w.crossFrom &&
        Math.abs(w.side - w.crossFrom) < Math.abs(w.crossTo - w.side)
      ) {
        w.crossTo = w.crossFrom
      }
      if (w.crossBlockedFor > 8) {
        // A retreat can also become obstructed. Recover only to a
        // verified sidewalk, never to an unchecked carriageway point.
        for (const shift of [0, 0.7, -0.7, 1.4, -1.4, 2.8, -2.8]) {
          const station = w.crossStation + shift
          const place = this.site(w.path, station, w.crossTo)
          if (!place || Math.abs(place.y - w.y) > 1.2) continue
          Object.assign(w, place)
          w.station = w.crossStation = station
          w.side = w.sideTarget = w.crossTo
          w.sideVel = w.velocity = 0
          // A recovery jump is not a velocity for traffic prediction.
          w.prevX = w.x
          w.prevZ = w.z
          break
        }
      }
    }
    if (w.side === w.crossTo) {
      w.state = 'walk'
      w.timer = 15 + w.social * 30
      w.decided = Math.round(w.station)
    }
  }
  // Hard separation: soft steering alone lets bodies overlap on narrow
  // pavements. Push overlapping pairs (and the player) apart to a minimum
  // centre distance, resolving through station/side so the next site()
  // does not snap the walker back into the overlap.
  private separate(dt: number, x: number, z: number) {
    const radius = (w: Walker) =>
      0.32 * bound(w.build, 0.85, 1.15) * bound(w.height / 0.95, 0.7, 1.05)
    const shove = (w: Walker, pushX: number, pushZ: number) => {
      // A corner traverse is in world coordinates. Projecting it through
      // the old strip here would snap the pedestrian back to its origin.
      if (w.state === 'cross' && w.corner) return
      const seg = w.seg ?? w.path[0]
      if (!seg) return
      const alongPush = pushX * seg.dx + pushZ * seg.dz
      const sidePush = pushX * -seg.dz + pushZ * seg.dx
      const station = w.station + alongPush
      let side = w.side + sidePush
      if (w.state !== 'cross') {
        const [lo, hi] = this.bounds(w)
        side = bound(side, lo, hi)
      }
      const place =
        w.state === 'cross'
          ? this.crossSite(w, station, side)
          : this.site(w.path, station, side, w.seg)
      if (!place) return
      w.station = station
      if (w.state === 'cross' && !w.corner) w.crossStation = station
      w.side = side
      w.sideTarget = side
      Object.assign(w, place)
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < this.agents.length; i++) {
        const a = this.agents[i]
        for (let j = i + 1; j < this.agents.length; j++) {
          const b = this.agents[j]
          if (Math.abs(a.y - b.y) > 1.2) continue
          const minDist = (radius(a) + radius(b)) * (a.group === b.group ? 0.82 : 1)
          const dx = b.x - a.x,
            dz = b.z - a.z
          const dist = Math.hypot(dx, dz)
          if (dist >= minDist) continue
          // Keep the real overlap even when the direction is degenerate.
          const ux = dist < 0.001 ? Math.sin(a.yaw) : dx / dist
          const uz = dist < 0.001 ? -Math.cos(a.yaw) : dz / dist
          const weight = (w: Walker) => {
            if (w.state === 'cross' && w.corner) return 0
            return w.state === 'walk' || w.state === 'dodge' || w.state === 'flee' || w.state === 'cross'
              ? 1
              : 0.3
          }
          const wa = weight(a),
            wb = weight(b)
          const total = wa + wb
          if (total === 0) continue
          const overlap = (minDist - dist) / total
          if (wa) shove(a, -ux * overlap * wa, -uz * overlap * wa)
          if (wb) shove(b, ux * overlap * wb, uz * overlap * wb)
        }
        // Player: on foot a body radius, in a slow car the hull flank.
        const minPlayer = this.ctx.driving ? 1.35 : 0.62
        if (!this.ctx.driving || Math.abs(this.ctx.playerSpeed) < 2.5) {
          const dx = a.x - x,
            dz = a.z - z
          const dist = Math.hypot(dx, dz)
          if (dist > 0.001 && dist < minPlayer)
            shove(a, (dx / dist) * (minPlayer - dist), (dz / dist) * (minPlayer - dist))
        }
      }
    }
    for (const w of this.agents) {
      w.vx = (w.x - w.prevX) / dt
      w.vz = (w.z - w.prevZ) / dt
    }
  }
  private walkDecision(w: Walker) {
    const s = w.seg
    if (!s?.crossings?.length || s.road.tier < 0) return
    for (const local of s.crossings) {
      // Crossings are strip-local; walker stations are path-global.
      const station = crossingStation(local, s.offset, s.length)
      if (station === undefined) continue
      if (Math.abs(station - w.station) > 0.7 || w.decided === Math.round(station)) continue
      const random = rng(Math.imul(Math.round(w.seed * 1e6), 31) ^ Math.round(station * 10))
      const wantCross = random() < 0.32 + w.social * 0.2
      if (!wantCross) {
        w.decided = Math.round(station)
        return
      }
      const [lo, hi] = this.bounds(w)
      // Opposite sidewalk centre: mirror magnitude across the carriageway.
      const target = -Math.sign(w.side || 1) * ((Math.abs(lo) + Math.abs(hi)) / 2)
      // Only mark decided once the crossing is actually usable, so a
      // transient site() rejection does not skip it forever.
      if (!this.site(w.path, station, target)) return
      w.decided = Math.round(station)
      w.crossFrom = w.side
      w.crossTo = target
      w.crossStation = station
      w.corner = undefined
      w.state = 'wait'
      w.timer = 0
      return
    }
  }
  private move(
    w: Walker,
    dt: number,
    nearAgents: Walker[],
    x: number,
    z: number,
    urgent: boolean,
    mates?: Walker[],
  ) {
    const [lo, hi] = this.bounds(w)
    // Preferred lane: keep right of travel, group formation offset, seeded
    // personal offset spread across the pavement.
    const centre = (lo + hi) / 2
    const spread = Math.max(0, (hi - lo) / 2 - 0.22)
    let desiredSide = urgent
      ? w.sideTarget
      : centre + w.sign * spread * 0.45 + (w.seed - 0.5) * spread * 0.7 + w.groupOff * 0.18
    desiredSide = bound(desiredSide, lo, hi)
    // Predictive avoidance: neighbours ahead push desired side away and
    // scale speed by headway (density-speed relation).
    let speedScale = 1
    let lateralPush = 0
    const fx = Math.sin(w.yaw),
      fz = -Math.cos(w.yaw)
    for (const v of nearAgents) {
      const dx = v.x - w.x,
        dz = v.z - w.z
      const d2 = dx * dx + dz * dz
      if (d2 > 16 || d2 < 0.0001) continue
      const d = Math.sqrt(d2)
      const ahead = dx * fx + dz * fz
      const sideDot = dx * -fz + dz * fx
      const sameGroup = v.group === w.group
      if (ahead > -0.4 && d < 3.4) {
        const strength = (1 - d / 3.4) * (sameGroup ? 0.25 : 1)
        lateralPush += (sideDot >= 0 ? -1 : 1) * strength * 0.85
        if (ahead > 0 && Math.abs(sideDot) < 0.62)
          speedScale = Math.min(speedScale, bound(0.3 + ahead / 2.6, 0.3, 1))
      }
      if (d < 0.72 && !sameGroup) lateralPush += (sideDot >= 0 ? -1 : 1) * (0.72 - d) * 2.4
    }
    // Player separation, on foot or in a slow/parked car: sidestep and
    // slow, never vanish and never walk through the car at crawl speed.
    {
      const dx = x - w.x,
        dz = z - w.z
      const d = Math.hypot(dx, dz)
      const reach = this.ctx.driving ? 3.4 : 2.6
      if (d < reach && d > 0.01) {
        const sideDot = dx * -fz + dz * fx
        lateralPush += (sideDot >= 0 ? -1 : 1) * (1 - d / reach) * (this.ctx.driving ? 1.8 : 1.1)
        if (d < (this.ctx.driving ? 2.2 : 1.1)) speedScale = Math.min(speedScale, 0.3)
      }
    }
    // Group cohesion/regroup: pace-match the centroid — lagging members
    // hurry, leaders dawdle — and drift laterally back toward the group
    // when separated, so a group reforms after avoidance splits it.
    if (mates && mates.length > 1 && !urgent) {
      let cx = 0,
        cz = 0,
        n = 0
      for (const m of mates) {
        if (m === w || Math.hypot(m.x - w.x, m.z - w.z) > 30) continue
        cx += m.x
        cz += m.z
        n++
      }
      if (n) {
        cx /= n
        cz /= n
        const gap = Math.hypot(cx - w.x, cz - w.z)
        const behind = (cx - w.x) * fx + (cz - w.z) * fz
        if (gap > 1.6)
          speedScale *= bound(1 + behind * 0.22, 0.55, 1.4)
        else if (gap > 0.9) speedScale *= bound(1 + behind * 0.1, 0.8, 1.15)
        const seg = w.seg ?? w.path[0]
        if (seg && gap > 1.2) {
          const sidePull = (cx - w.x) * -seg.dz + (cz - w.z) * seg.dx
          desiredSide = bound(desiredSide + bound(sidePull * 0.35, -0.5, 0.5), lo, hi)
        }
      }
    }
    // Low-pass the avoidance push so sign flips as a neighbour passes do
    // not weave the walker across the pavement.
    w.push += (lateralPush - w.push) * Math.min(1, dt * (urgent ? 14 : 5))
    if (w.groupOff > 0) desiredSide = bound(desiredSide + w.push * 0.7, lo, hi)
    else desiredSide = bound(desiredSide + w.push, lo, hi)
    w.sideTarget = desiredSide
    const targetSpeed = (urgent ? w.velocity : w.speed) * speedScale
    w.velocity += bound(targetSpeed - w.velocity, -dt * 4.7, dt * 3.4)
    // Damped spring toward desired side (sideVel is real state now),
    // rate-limited and never overshooting the target in one tick.
    const lateralRate = urgent ? 2.6 : 0.85
    const stiffness = urgent ? 22 : 8
    w.sideVel +=
      ((desiredSide - w.side) * stiffness - w.sideVel * 2 * Math.sqrt(stiffness) * 0.92) * dt
    w.sideVel = bound(w.sideVel, -lateralRate, lateralRate)
    let dSide = w.sideVel * dt
    if (Math.abs(dSide) > Math.abs(desiredSide - w.side)) dSide = desiredSide - w.side
    const ds = w.velocity * dt
    let nextStation = w.station + ds * w.sign
    let nextSide = bound(w.side + dSide, lo, hi)
    const reachable = (p: Place | undefined) =>
      p && Math.abs(p.y - w.y) <= 0.24 ? p : undefined
    let next = reachable(this.site(w.path, nextStation, nextSide, w.seg))
    if (!next) {
      // The same step-height limit applies to both fallback directions.
      next = reachable(this.site(w.path, w.station, nextSide, w.seg))
      if (next) nextStation = w.station
      else {
        nextSide = w.side
        next = reachable(this.site(w.path, nextStation, nextSide, w.seg))
      }
    }
    if (!next) {
      // Path end or hard blockage: corner continuation, else idle pause and
      // only then turn (true dead end / destination reached).
      // site() blocks inside a crossing road's corridor metres before the
      // station end, so "blocked near the end" must trigger the corner
      // traverse, not just reaching the final 0.6 m.
      const remaining =
        w.sign > 0
          ? w.path[w.path.length - 1].offset + w.path[w.path.length - 1].length - nextStation
          : nextStation - w.path[0].offset
      if (remaining < 14 && this.continueCorner(w)) return
      w.velocity = Math.max(0, w.velocity - dt * 4.7)
      w.rest += dt
      if (w.rest > 1.6 + w.social * 2) {
        w.rest = 0
        w.sign *= -1
        w.decided = -1
        w.state = w.social > 0.6 ? 'chat' : 'idle'
        w.timer = 1.5 + w.social * 4
        w.poseMode = w.state === 'chat' ? 3 : w.poseMode
      }
      return
    }
    const travelled = Math.hypot(next.x - w.x, next.z - w.z)
    // Lateral-only fallback success with no real progress still counts as
    // blocked, so the idle/turn escape eventually fires.
    if (travelled < Math.max(0.004, w.velocity * dt * 0.25)) {
      w.rest += dt
      if (w.rest > 1.6 + w.social * 2) {
        w.rest = 0
        w.sign *= -1
        w.decided = -1
        w.state = w.social > 0.6 ? 'chat' : 'idle'
        w.timer = 1.5 + w.social * 4
        w.poseMode = w.state === 'chat' ? 3 : w.poseMode
      }
    } else w.rest = 0
    w.phase = (w.phase + travelled / (w.height * 1.14)) % 1
    w.station = nextStation
    w.side = nextSide
    Object.assign(w, next)
    const angle = w.heading + (w.sign < 0 ? Math.PI : 0) - w.yaw
    w.yaw += Math.atan2(Math.sin(angle), Math.cos(angle)) * (1 - Math.exp(-dt * 7.7))
  }
  private stampAll(x: number, z: number): boolean {
    // Gate on tick: between 30 Hz ticks with an unmoved player and no
    // spawn/stimulus change, the stamped buffers are already correct —
    // re-stamping only re-uploaded ~57 buffers for an identical frame.
    if (
      !this.stampDirty &&
      this.stampTick === this.tickCount &&
      this.stampX === x &&
      this.stampZ === z &&
      this.stampAgents === this.agents &&
      this.stampCount === this.agents.length
    )
      return this.contacts.visible
    this.stampDirty = false
    this.stampTick = this.tickCount
    this.stampX = x
    this.stampZ = z
    this.stampAgents = this.agents
    this.stampCount = this.agents.length
    for (const m of this.styles) m.count = 0
    this.contacts.count = 0
    const states: Partial<Record<PedState, number>> = {}
    const staticFirst = new Array<number>(this.styles.length).fill(Infinity)
    const staticLast = new Array<number>(this.styles.length).fill(-1)
    let visible = 0
    for (const w of this.agents) {
      states[w.state] = (states[w.state] ?? 0) + 1
      const dx = w.x - x
      const dz = w.z - z
      const d2 = dx * dx + dz * dz
      if (d2 > 132 * 132) continue
      // LOD hysteresis: near <28 m, far >36 m, sticky between.
      if (d2 < 28 * 28) w.lodFar = false
      else if (d2 > 36 * 36) w.lodFar = true
      const styleIndex = w.style + (w.lodFar ? styleCount : 0)
      const slot = this.styles[styleIndex].count
      if (stamp(this.styles[styleIndex], this.styleAttrs[styleIndex], w, this.styleStatic[styleIndex])) {
        if (slot < staticFirst[styleIndex]) staticFirst[styleIndex] = slot
        if (slot > staticLast[styleIndex]) staticLast[styleIndex] = slot
      }
      model.compose(point.set(w.x, w.y + 0.024, w.z), rot, size.set(0.77, 1, 1.03))
      this.contacts.setMatrixAt(this.contacts.count++, model)
      visible++
    }
    for (let k = 0; k < this.styles.length; k++) {
      const mesh = this.styles[k]
      mesh.visible = mesh.count > 0
      if (!mesh.visible) continue
      // Upload only the populated prefix, and static colour/trait
      // attributes only where a different walker took the slot.
      invalidate(mesh.instanceMatrix, 0, mesh.count)
      const attrs = this.styleAttrs[k]
      invalidate(attrs[0], 0, mesh.count)
      invalidate(attrs[1], 0, mesh.count)
      invalidate(attrs[7], 0, mesh.count)
      if (staticLast[k] >= 0)
        for (let a = 2; a <= 6; a++)
          invalidate(attrs[a], staticFirst[k], staticLast[k] - staticFirst[k] + 1)
    }
    this.contacts.visible = this.contacts.count > 0
    if (this.contacts.visible) invalidate(this.contacts.instanceMatrix, 0, this.contacts.count)
    this.telemetry.count = this.agents.length
    this.telemetry.visible = visible
    this.telemetry.states = states
    this.telemetry.ticks = this.tickCount
    return this.contacts.visible
  }

}
