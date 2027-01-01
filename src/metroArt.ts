import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { Batch, type XYZ } from './mesh'
import { resident, Studio } from './rioForms'
import { rng } from './roads'
import { stations, routes, lineColor } from './metro'

export const steel = 0xacb8bd,
  ink = 0x17212a,
  light = 0xfaf9ec,
  yellow = 0xffc324,
  blue = 0x08699c
export const halfPi = Math.PI / 2
type Draw = (c: CanvasRenderingContext2D, w: number, h: number) => void
type Part = { shape: T.BufferGeometry; finish: T.Material; items: [T.Matrix4, number][] }

// Rio composites its main target in gamma 2. Three's stock materials
// normally write linear values to offscreen targets, crushing the midtones here.
function cityOutput(shader: T.WebGLProgramParametersWithUniforms) {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <colorspace_fragment>',
    'gl_FragColor.rgb = sqrt(max(vec3(0.), gl_FragColor.rgb));',
  )
}

// One instanced draw for each geometry/finish pair. Station permutations
// reuse the same materials, textures and section profiles along the journey.
export class Materials {
  cube = new T.BoxGeometry()
  rounded = new RoundedBoxGeometry(1, 1, 1, 1, 0.14)
  cylinder = new T.CylinderGeometry(0.5, 0.5, 1, 12)
  sphere = new T.SphereGeometry(0.5, 14, 9)
  plane = new T.PlaneGeometry()
  paint = new T.MeshPhongMaterial({ specular: 0x414449, shininess: 35 })
  metal = new T.MeshPhongMaterial({ specular: 0xa2a8ae, shininess: 65 })
  bright = new T.MeshBasicMaterial()
  window = new T.MeshPhongMaterial({
    color: 0x709bb0,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    side: T.DoubleSide,
    specular: 0xf5fcff,
    shininess: 95,
  })
  extra = new Map<string, T.MeshBasicMaterial | T.MeshPhongMaterial>()
  map(key: string, w: number, h: number, draw: Draw, finish = 'lit', u = 1, v = 1) {
    const found = this.extra.get(key)
    if (found) return found
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const c = canvas.getContext('2d')!
    draw(c, w, h)
    const map = new T.CanvasTexture(canvas)
    map.colorSpace = T.SRGBColorSpace
    map.anisotropy = 4
    map.wrapS = map.wrapT = T.RepeatWrapping
    map.repeat.set(u, v)
    const material =
      finish === 'lit'
        ? new T.MeshBasicMaterial({ map })
        : new T.MeshPhongMaterial({ map, specular: 0x343738, shininess: 18, bumpMap: map, bumpScale: 0.014 })
    this.extra.set(key, material)
    return material
  }
  tile(kind: string, u: number, v: number) {
    return this.map(
      kind + ':' + u + ':' + v,
      256,
      256,
      (c) => {
        const r = rng(432)
        const yellow = kind === 'tactile',
          dark = kind === 'rock' || kind === 'rubber'
        c.fillStyle = yellow ? '#f2b526' : dark ? '#383d41' : kind === 'tile' ? '#e5e0cd' : '#aca99d'
        c.fillRect(0, 0, 256, 256)
        for (let j = 0; j < 12500; j++) {
          c.fillStyle = r() < 0.52 ? 'rgba(255,255,255,.13)' : 'rgba(0,0,0,.14)'
          c.fillRect(r() * 256, r() * 256, r() * 2, r() * 3)
        }
        if (kind === 'rock') return
        const n = yellow ? 2 : kind === 'rubber' ? 12 : kind === 'tile' ? 4 : 2
        for (let i = 0; i < n; i++)
          for (let j = 0; j < n; j++) {
            const s = 256 / n,
              x = i * s,
              y = j * s
            c.fillStyle = 'rgba(0,0,0,' + r() * 0.085 + ')'
            c.fillRect(x, y, s, s)
            c.strokeStyle = dark ? '#23272a' : 'rgba(12,10,6,.36)'
            c.lineWidth = 1.6
            c.strokeRect(x, y, s, s)
          }
        if (yellow)
          for (let x = 16; x < 256; x += 32)
            for (let y = 16; y < 256; y += 32) {
              c.fillStyle = '#a16b0a'
              c.beginPath()
              c.arc(x, y, 9, 0, Math.PI * 2)
              c.fill()
              c.fillStyle = '#ffdb4d'
              c.beginPath()
              c.arc(x - 1, y - 2, 8, 0, Math.PI * 2)
              c.fill()
            }
      },
      'stone',
      u,
      v,
    )
  }
  shade = new T.MeshBasicMaterial({
    map: this.map('shade', 128, 128, (c) => {
      const g = c.createRadialGradient(64, 64, 4, 64, 64, 64)
      g.addColorStop(0, 'rgba(6,10,18,.67)')
      g.addColorStop(0.54, 'rgba(6,10,18,.27)')
      g.addColorStop(1, 'rgba(6,10,18,0)')
      c.fillStyle = g
      c.fillRect(0, 0, 128, 128)
    }).map,
    transparent: true,
    depthWrite: false,
  })
  // Each stop has unique signage. Keep only the textures used by the
  // current platform and the train destination boards.
  pruneSigns(scene: T.Object3D) {
    const keep = new Set<T.Material>()
    scene.traverse((node) => {
      if (node instanceof T.InstancedMesh) keep.add(node.material)
    })
    for (const [key, m] of this.extra) {
      if (key.includes('|') && !keep.has(m)) {
        m.map?.dispose()
        m.dispose()
        this.extra.delete(key)
      }
    }
  }
  sign(title: string, sub: string, accent: string, bg = '#102230', color = '#fff') {
    return this.map([title, sub, accent, bg, color].join('|'), 1024, 160, (c, w, h) => {
      c.fillStyle = bg
      c.fillRect(0, 0, w, h)
      c.fillStyle = accent
      c.fillRect(0, 0, 23, h)
      c.fillStyle = color
      c.font = 'bold ' + (sub ? 77 : 92) + 'px Arial'
      c.fillText(title, 54, sub ? 84 : 111, 938)
      if (sub) {
        c.fillStyle = '#e2e7e8'
        c.font = '38px Arial'
        c.fillText(sub, 56, 137, 936)
      }
    })
  }
  diagram = this.map('diagram', 1024, 768, (c, w, h) => {
    c.fillStyle = '#edece6'
    c.fillRect(0, 0, w, h)
    c.fillStyle = '#11394f'
    c.font = 'bold 40px Arial'
    c.fillText('MetrôRio   /   Rede', 48, 63)
    const colors = [lineColor[1], lineColor[2], lineColor[4]]
    for (const [k, line] of [routes[0].order.slice(0, 20), routes[1].order, routes[0].order.slice(19)].entries()) {
      const x = 50 + 338 * k
      c.fillStyle = colors[k]
      c.fillRect(x, 101, 302, 36)
      c.fillRect(x + 9, 134, 6, line.length * 23)
      c.fillStyle = '#fff'
      c.font = 'bold 22px Arial'
      c.fillText('Linha ' + [1, 2, 4][k], x + 12, 127)
      for (const [i, id] of line.entries()) {
        const y = 155 + i * 23
        c.fillStyle = '#142a37'
        c.font = '18px Arial'
        c.fillText(stations[id].name, x + 32, y + 6, 258)
        c.fillStyle = '#fff'
        c.beginPath()
        c.arc(x + 12, y, 5, 0, Math.PI * 2)
        c.fill()
        c.strokeStyle = '#203747'
        c.stroke()
      }
    }
  })
  dispose() {
    for (const m of this.extra.values()) {
      if (m instanceof T.MeshBasicMaterial || m instanceof T.MeshPhongMaterial) m.map?.dispose()
      m.dispose()
    }
    for (const g of [
      this.cube,
      this.rounded,
      this.cylinder,
      this.sphere,
      this.plane,
      this.paint,
      this.window,
      this.metal,
      this.bright,
      this.shade,
    ])
      g.dispose()
  }
}

export class Kit {
  parts = new Map<string, Part>()
  group = new T.Group()
  m: Materials
  constructor(materials: Materials) {
    this.m = materials
  }
  private add(
    shape: T.BufferGeometry,
    finish: T.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    col: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    const key = shape.id + '-' + finish.id
    let part = this.parts.get(key)
    if (!part) this.parts.set(key, (part = { shape, finish, items: [] }))
    const matrix = new T.Matrix4().makeRotationFromEuler(new T.Euler(rx, ry, rz, 'YXZ'))
    matrix.scale(new T.Vector3(w, h, d)).setPosition(x, y, z)
    part.items.push([matrix, col])
  }
  box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    col: number,
    mat: T.Material = this.m.paint,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    this.add(this.m.cube, mat, x, y, z, w, h, d, col, rx, ry, rz)
  }
  soft(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    col: number,
    mat: T.Material = this.m.paint,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    this.add(this.m.rounded, mat, x, y, z, w, h, d, col, rx, ry, rz)
  }
  panel(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    angle: number,
    mat: T.Material,
    col = 0xffffff,
    tilt = 0,
  ) {
    this.add(this.m.plane, mat, x, y, z, w, h, 1, col, tilt, angle)
  }
  rod(a: XYZ, b: XYZ, r: number, col = steel, mat: T.Material = this.m.metal) {
    const d = new T.Vector3(...b).sub(new T.Vector3(...a))
    const e = new T.Euler().setFromQuaternion(
      new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.clone().normalize()),
      'YXZ',
    )
    this.add(
      this.m.cylinder,
      mat,
      (a[0] + b[0]) / 2,
      (a[1] + b[1]) / 2,
      (a[2] + b[2]) / 2,
      r * 2,
      d.length(),
      r * 2,
      col,
      e.x,
      e.y,
      e.z,
    )
  }
  oval(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    col: number,
    mat: T.Material = this.m.paint,
  ) {
    this.add(this.m.sphere, mat, x, y, z, w, h, d, col)
  }
  people = new Batch()
  shadow(x: number, y: number, z: number, w: number, d: number) {
    this.panel(x, y, z, w, d, 0, this.m.shade, 0xffffff, -halfPi)
  }
  person(x: number, y: number, z: number, yaw: number, key: number, seated = false) {
    const shirts = [0x478499, 0xb74837, 0xe8c182, 0xdeddd4, 0x454557, 0x334945, 0xdec2b8]
    resident(
      new Studio(this.people, [x, seated ? y - 0.29 : y, z], yaw),
      key * 7779,
      seated ? 'seated' : key % 3 ? 'talk' : 'watch',
      shirts[Math.abs(key) % shirts.length],
    )
    this.shadow(x, y + 0.018, z, 1.24, 0.893)
  }
  build() {
    for (const { shape, finish, items } of this.parts.values()) {
      const mesh = new T.InstancedMesh(shape, finish, items.length)
      const c = new T.Color()
      for (const [i, [mat, col]] of items.entries()) {
        mesh.setMatrixAt(i, mat)
        mesh.setColorAt(i, c.setHex(col))
      }
      this.group.add(mesh)
    }
    this.parts.clear()
    const b = this.people
    if (b.p.length) {
      const g = new T.BufferGeometry(),
        color = new T.Color()
      g.setIndex(b.ix)
      g.setAttribute('position', new T.Float32BufferAttribute(b.p, 3))
      const rgb = new Float32Array(b.rgb.length)
      for (let j = 0; j < rgb.length; j += 3)
        color.setRGB(b.rgb[j] / 255, b.rgb[j + 1] / 255, b.rgb[j + 2] / 255, T.SRGBColorSpace).toArray(rgb, j)
      g.setAttribute('color', new T.BufferAttribute(rgb, 3))
      g.computeVertexNormals()
      const people = new T.Mesh(g, new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }))
      people.userData.local = true
      this.group.add(people)
    }
    for (const o of this.group.children)
      if (o instanceof T.Mesh) o.material.onBeforeCompile = cityOutput
    return this.group
  }
}
export function release(root: T.Group) {
  root.removeFromParent()
  root.traverse((o) => {
    if (o instanceof T.InstancedMesh) o.dispose()
    if (o instanceof T.Mesh && o.userData.local) {
      o.geometry.dispose()
      o.material.dispose()
    }
  })
}
