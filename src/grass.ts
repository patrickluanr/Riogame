import * as T from 'three'
import { atmosphere } from './shaders'
import { rng, zone } from './roads'
import type { City } from './city'
import type { GroundCover } from './groundcover'

// Sample the actual Delatin triangles, including after a terrain LOD swap.
// The original 5 m height field can be several blade lengths away. Rasterize
// only the local cover window. Vertical skirts have zero projected area.
export function drape(geo: T.BufferGeometry, x: number, z: number, cover: GroundCover, planes: Float32Array) {
  const p = geo.attributes.position.array, ix = geo.index!.array
  const left = cover.x - x, top = cover.z - z
  for (let k = 0; k < ix.length; k += 3) {
    const a = 3 * ix[k], b = 3 * ix[k + 1], c = 3 * ix[k + 2]
    const ax = p[a], bx = p[b], cx = p[c]
    const u0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - left) * .5))
    const u1 = Math.min(127, Math.floor((Math.max(ax, bx, cx) - left) * .5))
    if (u1 < u0) continue
    const az = p[a + 2], bz = p[b + 2], cz = p[c + 2]
    const v0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) - top) * .5))
    const v1 = Math.min(127, Math.floor((Math.max(az, bz, cz) - top) * .5))
    if (v1 < v0) continue
    const dx = bx - ax, dz = bz - az, ex = cx - ax, ez = cz - az
    const det = dx * ez - dz * ex
    if (!det) continue
    const dy = p[b + 1] - p[a + 1], ey = p[c + 1] - p[a + 1]
    const sx = (dy * ez - dz * ey) / det, sz = (dx * ey - dy * ex) / det
    if (sx * sx + sz * sz > .81) continue
    for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
      const i = v * 128 + u
      if (!cover.pixels[i]) continue
      const rx = left + 2 * u - ax, rz = top + 2 * v - az
      const m = (rx * ez - rz * ex) / det, n = (dx * rz - dz * rx) / det
      if (m < -1e-6 || n < -1e-6 || m + n > 1.000001) continue
      planes[3 * i] = p[a + 1] + sx * rx + sz * rz
      planes[3 * i + 1] = sx
      planes[3 * i + 2] = sz
    }
  }
}

// Four grass sprays. Encode tip brightness, straw and leaf curvature
// independently so a patch can dry out without tinting the soil below.
function sprays() {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 256
  const c = canvas.getContext('2d')!, random = rng(73075)
  for (let cell = 0; cell < 4; cell++) {
    c.save()
    c.translate(256 * cell, 0)
    c.beginPath()
    c.rect(3, 3, 250, 253)
    c.clip()
    for (let j = 0; j < 27; j++) {
      const x = 22 + random() * 212, h = 64 + random() * 162
      const dx = (random() - .5) * (cell === 1 ? 81 : 123) + (cell - 1.5) * 12
      const w = 1.2 + random() * (cell === 2 ? 4 : 2.2)
      const straw = random() < (cell === 3 ? .3 : .07) ? 220 : 8
      const value = Math.floor(106 + 145 * random())
      for (const sign of [1, -1]) {
        c.fillStyle = 'rgb(' + value + ',' + straw + ',' + (125 + 64 * sign) + ')'
        c.beginPath()
        c.moveTo(x, 257)
        c.quadraticCurveTo(x + .13 * dx, 247 - .79 * h, x + dx, 252 - h)
        c.quadraticCurveTo(x + .13 * dx + sign * w, 247 - .79 * h, x + sign * w, 257)
        c.fill()
      }
      if (cell === 1 && j % 17 === 0) {
        c.strokeStyle = '#fed278'
        c.lineWidth = 1.6
        for (let t = 0; t < 7; t++) {
          c.beginPath()
          c.moveTo(x + dx, 253 - h - t * 2)
          c.lineTo(x + dx + (t % 2 ? 3 : -3), 248 - h - t * 2)
          c.stroke()
        }
      }
    }
    c.restore()
  }
  const atlas = new T.CanvasTexture(canvas)
  atlas.anisotropy = 4
  return atlas
}

// Place individual, tapered blades in small fans at walking distance.
// The second batch covers a wider field with thin, cut-out sprays.
function tuft(close: boolean) {
  const geo = new T.InstancedBufferGeometry()
  const p: number[] = [], uv: number[] = [], indices: number[] = []
  const random = rng(close ? 714359 : 85433)
  const count = close ? 224 : 48
  for (let i = 0; i < count; i++) {
    const x = ((i % 8) + random()) * .25 - 1
    const z = (Math.floor(i / 8) + random()) * (16 / count) - 1
    const size = .56 + .54 * random()
    for (let j = 0; j < (close ? 6 : 1); j++) {
      const angle = random() * 6.283, w = close ? .005 + random() * .009 : .119 + random() * .073
      const dx = w * Math.cos(angle), dz = w * Math.sin(angle)
      const ox = x + (random() - .5) * .132, oz = z + (random() - .5) * .132
      const height = size * (.67 + .58 * random())
      const reach = (random() - .5) * (close ? .205 : .093)
      const lx = -Math.sin(angle) * reach, lz = Math.cos(angle) * reach
      const base = p.length / 3
      p.push(ox - dx, 0, oz - dz, ox + dx, 0, oz + dz)
      if (close) {
        const shade = -1 - random()
        uv.push(shade, 0, shade, 0)
        if (j < 2) {
          const mx = ox + lx * .26, mz = oz + lz * .26
          p.push(mx - dx * .63, height * .76, mz - dz * .63,
            mx + dx * .63, height * .76, mz + dz * .63)
          uv.push(shade, .63, shade, .63)
          indices.push(base, base+1, base+2, base+1, base+3, base+2, base+2, base+3, base+4)
        } else indices.push(base, base + 1, base + 2)
        p.push(ox + lx, height, oz + lz)
        uv.push(shade, 1)
      } else {
        const u = (i % 4) * .25
        p.push(ox + dx + lx, height, oz + dz + lz, ox - dx + lx, height, oz - dz + lz)
        uv.push(u, 0, u + .25, 0, u + .25, 1, u, 1)
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
      }
    }
  }
  geo.setAttribute('position', new T.Float32BufferAttribute(p, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.setIndex(indices)
  return geo
}

const grassVertex = /* glsl */ `
attribute vec4 root;
attribute vec3 slope;
varying vec3 P,N,dim;
varying vec2 st;
uniform float clock;
uniform mediump vec3 weather;
void main(){
  vec2 off=position.xz;
  if(slope.z>.5)off=off.yx;
  if(fract(slope.z*9.)>.5)off.x=-off.x;
  vec2 xz=root.xz+off;
  float range=length(vec3(xz.x,root.y,xz.y)-cameraPosition);
  float fade=1.-smoothstep(uv.x<0.?5.:18.,uv.x<0.?10.:35.,range);
  if(uv.x>=0.)fade*=.24+.76*smoothstep(2.,9.,range);
  float wind=sin(dot(root.xz+off,vec2(.72,.41))+clock*1.86);
  float h=position.y*root.w*fade;
  float bend=(wind*.18+sin(clock*3.3+xz.x*3.+xz.y)*.055)*(.72+weather.x);
  P=vec3(xz.x,root.y+dot(slope.xy,off)-.022,xz.y);
  P+=vec3(bend,1.,bend*.61)*h;
  N=normalize(vec3(-slope.x+bend,1.,-slope.y));
  dim=vec3(root.w,slope.z,range);
  st=uv;
  gl_Position=projectionMatrix*(viewMatrix*vec4(P,1.));
}`
const grassFragment = atmosphere + /* glsl */ `
uniform sampler2D blades;
varying vec2 st;
void main(){
  vec4 spray=st.x<0.?vec4(.44+.62*fract(-st.x),.014,fract(-st.x),1.):texture2D(blades,st,-1.1);
  if(spray.a<.43)discard;
  // Avoid dark pinpricks as a distant spray approaches a pixel.
  spray.rgb/=max(spray.a,.62);
  vec3 root=mix(vec3(.245,.318,.122),vec3(.179,.27,.116),dim.y);
  vec3 tip=mix(vec3(.634,.686,.263),vec3(.407,.583,.207),dim.y);
  vec3 base=mix(root,tip,pow(st.y,.79))*(.56+.67*spray.r);
  base=mix(base,vec3(.77,.624,.309)*(.55+.46*st.y),spray.g*.84);
  base*=.73+.27*smoothstep(.06,.59,st.y);
  base=mix(base,vec3(.364,.413,.192),smoothstep(7.,28.,dim.z)*.87);
  vec3 norm=normalize(N+vec3(spray.b-.5,0.,.17));
  float shadow=occult(P,norm);
  vec3 color=lit(base,norm,shadow);
  float back=max(0.,dot(normalize(P-cameraPosition),sunDir));
  color+=vec3(.31,.32,.086)*base*back*back*shadow*day*st.y;
  gl_FragColor=vec4(aerial(color*(1.-.16*weather.y)),1.);
}`

export class Grass {
  private field?: GroundCover
  private planes = new Float32Array(128 * 128 * 3)
  private loaded = new Map<number, number>()
  private closeRoots = new T.InstancedBufferAttribute(new Float32Array(144 * 4), 4).setUsage(T.DynamicDrawUsage)
  private closeSlopes = new T.InstancedBufferAttribute(new Float32Array(144 * 3), 3).setUsage(T.DynamicDrawUsage)
  readonly blades: T.Mesh<T.InstancedBufferGeometry, T.ShaderMaterial>
  private roots = new T.InstancedBufferAttribute(new Float32Array(1296 * 4), 4).setUsage(T.DynamicDrawUsage)
  private slopes = new T.InstancedBufferAttribute(new Float32Array(1296 * 3), 3).setUsage(T.DynamicDrawUsage)
  private ball = new T.Sphere(new T.Vector3(), 2.35)
  readonly mesh: T.Mesh<T.InstancedBufferGeometry, T.ShaderMaterial>
  private city: City
  constructor(city: City) {
    this.city = city
    const geo = tuft(false)
    geo.setAttribute('root', this.roots)
    geo.setAttribute('slope', this.slopes)
    this.mesh = new T.Mesh(geo, new T.ShaderMaterial({
      uniforms: { ...city.shared, blades: { value: sprays() } },
      vertexShader: grassVertex, fragmentShader: grassFragment, side: T.DoubleSide,
    }))
    this.mesh.visible = this.mesh.frustumCulled = false
    this.mesh.name = 'Grass'
    this.mesh.renderOrder = 2
    this.blades = new T.Mesh(tuft(true), this.mesh.material)
    this.blades.name = 'Grass blades'
    this.blades.geometry.setAttribute('root', this.closeRoots)
    this.blades.geometry.setAttribute('slope', this.closeSlopes)
    this.blades.visible = this.blades.frustumCulled = false
    this.blades.renderOrder = 2
  }
  bind(field: GroundCover) {
    this.field = field
    this.loaded.clear()
    this.planes.fill(0)
    const u = this.city.shared
    u.meadow.value?.dispose()
    const map = new T.DataTexture(field.pixels, 128, 128, T.RedFormat)
    map.minFilter = map.magFilter = T.LinearFilter
    map.needsUpdate = true
    u.meadow.value = map
    u.meadowOrigin.value.set(field.x, field.z)
  }

  // Only the main camera needs these small blades. The terrain supplies
  // continuous turf at all angles, including reflections and flight.
  prepare(eye: T.Vector3, frustum: T.Frustum): void {
    const field = this.field
    if (!field) return
    const left = Math.max(0, Math.ceil((eye.x - 36.5 - field.x) * .5))
    const top = Math.max(0, Math.ceil((eye.z - 36.5 - field.z) * .5))
    const right = Math.min(127, Math.floor((eye.x + 36.5 - field.x) * .5))
    const bottom = Math.min(127, Math.floor((eye.z + 36.5 - field.z) * .5))
    let n = 0, near = 0
    for (let j = top; j <= bottom; j++) for (let i = left; i <= right; i++) {
      const k = i + j * 128, kind = field.pixels[k]
      if (!kind) continue
      const x = field.x + i * 2, z = field.z + j * 2
      const id = zone(x, z), cell = this.city.cells.get(id)
      if (!cell?.visible || !cell.data) continue
      const geo = cell.surface.geometry
      if (geo === cell.base) continue
      if (this.loaded.get(id) !== geo.id) {
        if (this.loaded.has(id)) {
          this.planes.fill(0)
          this.loaded.clear()
          return this.prepare(eye, frustum)
        }
        drape(geo, cell.x, cell.z, field, this.planes)
        this.loaded.set(id, geo.id)
      }
      const y = this.planes[k * 3]
      if (y < .24 || (x-eye.x)**2 + (z-eye.z)**2 + (y-eye.y)**2 > 1332.25) continue
      this.ball.center.set(x, y, z)
      if (!frustum.intersectsSphere(this.ball)) continue
      const seed = (Math.imul(x, 73856093) ^ Math.imul(z, 19349663)) >>> 0
      const t = ((seed ^ seed >>> 13) & 1023) / 1024
      const h = kind === 85 ? .164 : kind === 170 ? .361 : .265
      this.roots.setXYZW(n, x, y, z, h * (.87 + .45 * t))
      this.slopes.setXYZ(n, this.planes[k * 3 + 1], this.planes[k * 3 + 2], t)
      if (this.ball.center.distanceToSquared(eye) < 132.25) {
        this.closeRoots.copyAt(near, this.roots, n)
        this.closeSlopes.copyAt(near++, this.slopes, n)
      }
      n++
    }
    this.blades.visible = near > 0
    this.blades.geometry.instanceCount = near
    if (near) {
      this.closeRoots.needsUpdate = true
      this.closeSlopes.needsUpdate = true
    }
    this.mesh.visible = n > 0
    this.mesh.geometry.instanceCount = n
    if (n) for (const a of [this.roots, this.slopes]) {
      a.clearUpdateRanges()
      a.addUpdateRange(0, n * a.itemSize)
      a.needsUpdate = true
    }
  }
}
