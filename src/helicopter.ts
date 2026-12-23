import * as T from 'three'
import { Batch, type XYZ } from './mesh'

// Light utility helicopter, in metres. Only the two rotor meshes move
// independently. All paint, windows, engine and skid hardware share a batch.
export function helicopter(material: T.Material) {
  const b = new Batch()
  const red = 0xd52e19, sun = 0xffbd21, ivory = 0xfffcf0, ink = 0x172129, alloy = 0x778791
  // z, half breadth, centre height, half depth. The rear cabin narrows
  // into a rising boom, leaving the tail rotor above the landing skids.
  const ribs = [
    [-2.85, .03, -.28, .04], [-2.65, .57, -.23, .4], [-2.25, .91, -.09, .7],
    [-1.55, 1, 0, .88], [-.45, 1.02, .015, .91], [.85, .98, .04, .87],
    [1.5, .74, .12, .68], [2.1, .41, .26, .4], [3.3, .28, .37, .28],
    [4.55, .22, .49, .22], [4.78, .21, .51, .21], [5, .2, .53, .2],
    [5.22, .19, .55, .19], [6.45, .125, .67, .14], [6.56, 0, .68, 0],
  ]
  const pt = (i: number, j: number): XYZ => {
    const [z, w, y, r] = ribs[i], a = j * Math.PI / 10
    return [w * Math.sin(a), y + r * Math.cos(a), z]
  }
  for (let i = 0; i + 1 < ribs.length; i++) {
    for (let j = -10; j < 10; j++) {
      const k = Math.abs(j + .5)
      const glass = i >= 1 && i <= 4 && k < 6 && (i < 3 || k > 2)
      const paint = i >= 7 ? (i === 9 || i === 11 ? ivory : red)
        : k > 8 ? ivory : k > 7 ? red : k > 6 ? sun : red
      b.quad(pt(i,j), pt(i+1,j), pt(i+1,j+1), pt(i,j+1), glass ? 0x24495c : paint, glass ? 2 : 3)
    }
  }
  for (let i = 1; i < 3; i++) b.bar(pt(i,0), pt(i+1,0), .036, ink)
  for (const s of [-1,1]) {
    for (const i of [3,4,5]) {
      for (let j = 2; j < 8; j++) b.bar(pt(i,s*j), pt(i,s*(j+1)), .035, j < 6 ? ink : red)
    }
    for (const z of [-.65, .58]) b.box(s*.933,-.35,z,.065,.043,.21,ink)
    // Twin cowls with dark intakes and exhaust throats.
    b.sphere(s*.37,.87,.48,.36,.36,1.18,red,3)
    b.sphere(s*.37,.95,-.46,.25,.21,.26,ink)
    b.bar([s*.37,.97,1.06],[s*.46,1.05,1.89],.18,alloy)
    b.bar([s*.46,1.05,1.87],[s*.463,1.053,1.91],.145,ink)
    for (let j = 0; j < 5; j++) b.box(s*.714,.94,.25+j*.095,.021,.17,.042,ink)
    // Steps, splayed struts and upturned skid tips.
    for (const z of [-1.25, .87]) b.bar([s*.51,-.51,z],[s*1.08,-1.2,z],.059,ink)
    b.bar([s*1.08,-1.21,-1.91],[s*1.08,-1.21,1.51],.07,ink)
    b.bar([s*1.08,-1.21,-1.91],[s*1.08,-1.02,-2.27],.07,ink)
    b.bar([s*.85,-.915,-1.25],[s*.85,-.915,.87],.04,alloy)
    b.box(s*1.3,.59,4.06,.06,.16,.54,red)
    b.sphere(s*1.3,.65,3.92,.052,.055,.086,s < 0 ? 0xff2525 : 0x31ff88,4)
  }
  b.box(0,.59,4.06,2.6,.075,.47,ivory,0,3)
  b.box(0,.95,6.17,.12,2.18,.54,red,0,3,.32)
  b.box(0,1.77,6.45,.13,.21,.56,sun,0,3,.32)
  b.sphere(0,2,6.51,.067,.084,.074,0xff251f,4)
  b.sphere(0,-.72,-2.11,.18,.19,.19,ink)
  b.sphere(0,-.74,-2.24,.125,.12,.09,ivory,4)
  b.bar([0,.78,0],[0,1.68,0],.087,alloy)
  b.sphere(0,1.58,0,.32,.12,.32,ink)
  b.bar([0,.87,6.18],[.31,.87,6.18],.07,alloy)
  const plane = new T.Mesh(b.geo(),material)
  plane.name = 'Rio • Helicopter'
  const main = new Batch(), tail = new Batch()
  for (const s of [-1,1]) {
    for (const side of [true,false]) {
      const x = side ? s : 0, z = side ? 0 : s
      main.bar([0,0,0],[x*.77,0,z*.77],.055,alloy)
      main.box(x*2.93,0,z*2.93,side ? 4.8 : .2,.038,side ? .2 : 4.8,ink)
      main.box(x*5.45,0,z*5.45,side ? .24 : .2,.04,side ? .2 : .24,sun)
    }
    tail.box(0,s*.45,0,.048,.9,.124,ink)
    tail.box(0,s*.93,0,.05,.12,.124,ivory)
  }
  const rotor = new T.Mesh(main.geo(),material), antiTorque = new T.Mesh(tail.geo(),material)
  rotor.position.y = 1.63
  antiTorque.position.set(.3,.87,6.18)
  plane.add(rotor,antiTorque)
  return { plane, rotor, antiTorque }
}
