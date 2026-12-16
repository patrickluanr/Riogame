import * as T from 'three'
import { rng } from './roads'
import type { Avenue } from './avenue'

// The local lighting texture follows the streamed street area. Its three
// channels store warm pools of light, cool pools, and ambient contact shading.
export class StreetLight {
  canvas = document.createElement('canvas')
  ctx: CanvasRenderingContext2D
  map: T.CanvasTexture
  lamps: T.Points
  center = new T.Vector3()
  private current?: Avenue['profiles']
  constructor(uniforms: Record<string, T.IUniform>) {
    this.canvas.width = this.canvas.height = 1024
    this.ctx = this.canvas.getContext('2d')!
    this.map = new T.CanvasTexture(this.canvas)
    this.map.flipY = false
    this.map.generateMipmaps = false
    this.map.minFilter = T.LinearFilter
    uniforms.cityLight.value = this.map
    uniforms.streetUV.value = this.center
    this.lamps = new T.Points(
      new T.BufferGeometry(),
      new T.ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        blending: T.AdditiveBlending,
        vertexShader: `
        uniform float day;
        uniform vec3 weather;
        uniform float screenHeight;
        attribute float temperature;
        varying vec3 tint;
        void main(){
          vec4 p=viewMatrix*vec4(position,1.);
          float dist=length(p.xyz);
          float intensity=1.-smoothstep(.1,.84,day-weather.x*.35);
          tint=mix(vec3(1.,.58,.19),vec3(.65,.81,1.),temperature)*intensity*(1.-smoothstep(130.,255.,dist));
          gl_PointSize=clamp(screenHeight*3.8/max(1.,-p.z),3.,156.);
          p.xyz-=normalize(p.xyz)*.34;
          gl_Position=projectionMatrix*p;
        }`,
        fragmentShader: `
        varying vec3 tint;
        void main(){
          vec2 q=gl_PointCoord-.5;
          float r=length(q)*2.;
          float glow=exp(-r*r*108.)*.88+exp(-r*4.)*.48+exp(-abs(q.y)*120.-abs(q.x)*7.)*.27;
          gl_FragColor=vec4(tint,glow*(1.-smoothstep(.75,1.,r)));
        }`,
      }),
    )
    this.lamps.frustumCulled = false
    this.lamps.renderOrder = 8
  }
  update(a: Avenue, dark: boolean) {
    const active = a.root.visible && a.ready
    this.lamps.visible = active && dark
    this.center.z = active ? 560 : 0
    if (!active || this.current === a.profiles) return
    this.current = a.profiles
    const x = a.center.x,
      z = a.center.y,
      k = 1024 / 560,
      c = this.ctx
    this.center.set(x, z, 560)
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.globalCompositeOperation = 'source-over'
    c.fillStyle = 'black'
    c.fillRect(0, 0, 1024, 1024)
    c.setTransform(k, 0, 0, k, 512 - x * k, 512 - z * k)
    c.globalCompositeOperation = 'lighter'
    const pos: number[] = [],
      temp: number[] = []
    for (const [u, h, v] of a.lights) {
      const cool = Math.abs(Math.round(u * 3 + v)) % 5 === 1
      pos.push(u, h, v)
      temp.push(+cool)
      const grad = c.createRadialGradient(u, v, 0.75, u, v, 20)
      grad.addColorStop(0, cool ? '#00f900' : '#ff0000')
      grad.addColorStop(0.33, cool ? '#008000' : '#990000')
      grad.addColorStop(0.69, cool ? '#002900' : '#360000')
      grad.addColorStop(1, '#000000')
      c.fillStyle = grad
      c.fillRect(u - 20, v - 20, 40, 40)
    }
    for (const [u, cold, v] of a.windows) {
      const light = c.createRadialGradient(u, v, 0.18, u, v, 4.76)
      light.addColorStop(0, cold ? '#006900' : '#6e1000')
      light.addColorStop(0.56, cold ? '#002500' : '#270300')
      light.addColorStop(1, '#000000')
      c.fillStyle = light
      c.fillRect(u - 4.8, v - 4.8, 9.6, 9.6)
    }
    // Darken contact with walls, parked vehicles, trunks and street furniture.
    c.lineJoin = 'round'
    for (const [u, v, r] of a.fixed) {
      const grad = c.createRadialGradient(u, v, 0.05, u, v, r + 1.48)
      grad.addColorStop(0, '#0000c0')
      grad.addColorStop(1, '#000000')
      c.fillStyle = grad
      c.fillRect(u - r - 1.5, v - r - 1.5, 2 * r + 3, 2 * r + 3)
    }
    c.beginPath()
    for (const b of a.obstacles) {
      if (Math.hypot(b.x - x, b.z - z) > 200 + b.radius) continue
      c.moveTo(b.v[0], b.v[1])
      for (let j = 2; j < b.v.length; j += 2) c.lineTo(b.v[j], b.v[j + 1])
      c.closePath()
    }
    for (const [width, blue] of [
      [8, 36],
      [4, 53],
      [1.8, 99],
    ]) {
      c.lineWidth = width
      c.strokeStyle = 'rgb(0,0,' + blue + ')'
      c.stroke()
    }
    this.map.needsUpdate = true
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
    geo.setAttribute('temperature', new T.Float32BufferAttribute(temp, 1))
    this.lamps.geometry.dispose()
    this.lamps.geometry = geo
  }
}

// Rain is a camera-local volume moving in world space. It shares the main
// scene depth buffer so nearby cars, buildings, palms and roofs cut the streaks.
export function rain(uniforms: Record<string, T.IUniform>) {
  const geo = new T.BufferGeometry()
  const a: number[] = [],
    r = rng(763912)
  for (let i = 0; i < 11600; i++) {
    const x = r() * 34,
      y = r() * 24,
      z = r() * 34
    a.push(x, y, z, x, y, z)
  }
  geo.setAttribute('position', new T.Float32BufferAttribute(a, 3))
  const material = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    vertexShader: `
      uniform float clock,day;
      varying float bright;
      void main(){
        float v=fract(position.x*87.3+position.z*51.3);
        vec3 dir=vec3(1.75,-12.-3.*v,.49);
        vec3 box=vec3(34.,24.,34.);
        vec3 rel=mod(position+clock*dir-cameraPosition,box)-box*.5;
        float tip=float(gl_VertexID%2);
        rel+=dir*tip*(.008+.008*v);
        bright=(.08+.24*v)*(.6+.4*day)*(.32+.68*tip)*smoothstep(.8,3.2,length(rel))*(1.-smoothstep(9.,18.,length(rel)));
        gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*rel,1.);
      }`,
    fragmentShader: `
      varying float bright;
      void main(){gl_FragColor=vec4(.82,.905,1.,bright);}
    `,
  })
  const drops = new T.LineSegments(geo, material)
  drops.frustumCulled = false
  drops.renderOrder = 9
  drops.visible = false
  return drops
}
export const climates = {
  clear: [0, 0, 0],
  mist: [0.49, 0.12, 0],
  rain: [1, 0.94, 1],
  clearing: [0.13, 0.96, 0],
} as const
export type Weather = keyof typeof climates
