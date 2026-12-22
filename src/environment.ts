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
  // Sliced repaint state: the 1024^2 lighting canvas (a radial gradient
  // per lamp/window/obstacle) is painted into a staging canvas a few ms
  // per frame and swapped in whole, so a profile change never hitches
  // one frame. The blue contact-shading channel is sampled in daylight
  // too, so the repaint cannot simply be skipped when not dark; instead
  // the per-frame budget is smaller by day (spread thinner) and larger
  // after dark (finish before the lamps are missed). The live texture,
  // streetUV centre and lamp geometry only change at completion, so the
  // player never sees a half-painted map or a mismatched centre.
  private staging = document.createElement('canvas')
  private stagingCtx: CanvasRenderingContext2D
  private pending?: {
    profiles: Avenue['profiles']
    avenue: Avenue
    x: number
    z: number
    stage: number
    index: number
    pos: Float32Array
    temp: Float32Array
  }
  // Cached radial gradients, painted via a translated/scaled transform
  // per item. Creating a CanvasGradient + 4 colour stops per lamp,
  // window and fixture (thousands per tile repaint) was the bulk of the
  // paint-slice cost; the rasterised result is the same gradient.
  private lampWarm: CanvasGradient
  private lampCool: CanvasGradient
  private windowCold: CanvasGradient
  private windowWarm: CanvasGradient
  private contactGradients = new Map<number, CanvasGradient>()
  constructor(uniforms: Record<string, T.IUniform>) {
    this.canvas.width = this.canvas.height = 1024
    this.ctx = this.canvas.getContext('2d')!
    this.staging.width = this.staging.height = 1024
    this.stagingCtx = this.staging.getContext('2d')!
    const gradient = (inner: number, outer: number, stops: [number, string][]) => {
      const grad = this.stagingCtx.createRadialGradient(0, 0, inner, 0, 0, outer)
      for (const [at, colour] of stops) grad.addColorStop(at, colour)
      return grad
    }
    this.lampWarm = gradient(0.75, 20, [
      [0, '#ff0000'],
      [0.33, '#990000'],
      [0.69, '#360000'],
      [1, '#000000'],
    ])
    this.lampCool = gradient(0.75, 20, [
      [0, '#00f900'],
      [0.33, '#008000'],
      [0.69, '#002900'],
      [1, '#000000'],
    ])
    this.windowCold = gradient(0.18, 4.76, [
      [0, '#006900'],
      [0.56, '#002500'],
      [1, '#000000'],
    ])
    this.windowWarm = gradient(0.18, 4.76, [
      [0, '#6e1000'],
      [0.56, '#270300'],
      [1, '#000000'],
    ])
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
    if (!active) return
    if (this.current !== a.profiles && this.pending?.profiles !== a.profiles) {
      // New street tile: (re)start painting it into the staging canvas.
      // A profiles change mid-paint discards the partial staging paint.
      const x = a.center.x,
        z = a.center.y,
        k = 1024 / 560,
        c = this.stagingCtx
      c.setTransform(1, 0, 0, 1, 0, 0)
      c.globalCompositeOperation = 'source-over'
      c.fillStyle = 'black'
      c.fillRect(0, 0, 1024, 1024)
      c.setTransform(k, 0, 0, k, 512 - x * k, 512 - z * k)
      c.globalCompositeOperation = 'lighter'
      this.pending = {
        profiles: a.profiles,
        avenue: a,
        x,
        z,
        stage: 0,
        index: 0,
        pos: new Float32Array(a.lights.length * 3),
        temp: new Float32Array(a.lights.length),
      }
    }
    if (this.pending) this.paintSlice(dark ? 6 : 2)
  }
  private paintSlice(budgetMs: number) {
    const p = this.pending!,
      a = p.avenue,
      c = this.stagingCtx,
      start = performance.now(),
      k = 1024 / 560
    // Stages: 0 lamps, 1 windows, 2 contact discs, 3 obstacle outlines.
    // Item order within and across stages matches the old single-pass
    // paint exactly, so the finished canvas is identical. Gradients are
    // cached unit/origin gradients; each item paints under a transform
    // translated (and for contact discs scaled) to its position.
    const baseTransform = () => c.setTransform(k, 0, 0, k, 512 - p.x * k, 512 - p.z * k)
    while (p.stage < 4) {
      if (p.stage === 0) {
        while (p.index < a.lights.length) {
          const i = p.index++
          const [u, h, v] = a.lights[i]
          const cool = Math.abs(Math.round(u * 3 + v)) % 5 === 1
          p.pos[i * 3] = u
          p.pos[i * 3 + 1] = h
          p.pos[i * 3 + 2] = v
          p.temp[i] = +cool
          c.setTransform(k, 0, 0, k, 512 + (u - p.x) * k, 512 + (v - p.z) * k)
          c.fillStyle = cool ? this.lampCool : this.lampWarm
          c.fillRect(-20, -20, 40, 40)
          if (p.index % 32 === 0 && performance.now() - start > budgetMs) return
        }
      } else if (p.stage === 1) {
        while (p.index < a.windows.length) {
          const [u, cold, v] = a.windows[p.index++]
          c.setTransform(k, 0, 0, k, 512 + (u - p.x) * k, 512 + (v - p.z) * k)
          c.fillStyle = cold ? this.windowCold : this.windowWarm
          c.fillRect(-4.8, -4.8, 9.6, 9.6)
          if (p.index % 32 === 0 && performance.now() - start > budgetMs) return
        }
      } else if (p.stage === 2) {
        // Darken contact with walls, parked vehicles, trunks and street furniture.
        c.lineJoin = 'round'
        while (p.index < a.fixed.length) {
          const [u, v, r] = a.fixed[p.index++]
          const radius = r + 1.48
          let grad = this.contactGradients.get(radius)
          if (!grad) {
            grad = c.createRadialGradient(0, 0, 0.05 / radius, 0, 0, 1)
            grad.addColorStop(0, '#0000c0')
            grad.addColorStop(1, '#000000')
            if (this.contactGradients.size < 256) this.contactGradients.set(radius, grad)
          }
          const extent = (r + 1.5) / radius
          c.setTransform(
            k * radius,
            0,
            0,
            k * radius,
            512 + (u - p.x) * k,
            512 + (v - p.z) * k,
          )
          c.fillStyle = grad
          c.fillRect(-extent, -extent, extent * 2, extent * 2)
          if (p.index % 32 === 0 && performance.now() - start > budgetMs) return
        }
      } else {
        // Obstacle outlines: build the whole path, then stroke it three
        // times. Path construction is sliced by obstacle count; the
        // strokes themselves are one bounded step.
        baseTransform()
        if (p.index === 0) c.beginPath()
        while (p.index < a.obstacles.length) {
          const b = a.obstacles[p.index++]
          const dx = b.x - p.x,
            dz = b.z - p.z,
            limit = 200 + b.radius
          if (dx * dx + dz * dz <= limit * limit) {
            c.moveTo(b.v[0], b.v[1])
            for (let j = 2; j < b.v.length; j += 2) c.lineTo(b.v[j], b.v[j + 1])
            c.closePath()
          }
          if (p.index % 32 === 0 && performance.now() - start > budgetMs) return
        }
        c.lineWidth = 8
        c.strokeStyle = 'rgb(0,0,36)'
        c.stroke()
        c.lineWidth = 4
        c.strokeStyle = 'rgb(0,0,53)'
        c.stroke()
        c.lineWidth = 1.8
        c.strokeStyle = 'rgb(0,0,99)'
        c.stroke()
      }
      p.stage++
      p.index = 0
      if (performance.now() - start > budgetMs) return
    }
    // Complete: swap texture, centre and lamp geometry together, and
    // ping-pong the canvases so the next paint reuses the old live one.
    this.pending = undefined
    this.current = p.profiles
    this.center.set(p.x, p.z, 560)
    const oldCanvas = this.canvas,
      oldCtx = this.ctx
    this.canvas = this.staging
    this.ctx = this.stagingCtx
    this.staging = oldCanvas
    this.stagingCtx = oldCtx
    this.map.image = this.canvas
    this.map.needsUpdate = true
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.BufferAttribute(p.pos, 3))
    geo.setAttribute('temperature', new T.BufferAttribute(p.temp, 1))
    this.lamps.geometry.dispose()
    this.lamps.geometry = geo
    a.city.changed = true
  }
}

// Rain is a camera-local volume moving in world space. It shares the main
// scene depth buffer so nearby cars, buildings, palms and roofs cut the streaks.
export function rain(uniforms: Record<string, T.IUniform>) {
  const geo = new T.BufferGeometry()
  const a = new Float32Array(11600 * 6),
    r = rng(763912)
  for (let i = 0; i < 11600; i++) {
    const x = r() * 34,
      y = r() * 24,
      z = r() * 34,
      o = i * 6
    a[o] = a[o + 3] = x
    a[o + 1] = a[o + 4] = y
    a[o + 2] = a[o + 5] = z
  }
  geo.setAttribute('position', new T.BufferAttribute(a, 3))
  const material = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    vertexShader: `
      uniform float clock,day;
      uniform vec3 streetUV;
      uniform vec4 lantern;
      uniform sampler2D cityLight;
      varying vec3 sparkle;
      varying float bright;
      void main(){
        float v=fract(position.x*87.3+position.z*51.3);
        vec3 dir=vec3(3.42,-12.-3.*v,-1.43);
        vec3 box=vec3(34.,24.,34.);
        vec3 rel=mod(position+clock*dir-cameraPosition,box)-box*.5;
        float tip=float(gl_VertexID%2);
        rel+=dir*tip*(.008+.008*v);
        // Bright drops briefly pick up warm and cool streetlight pools.
        // Evaluate once per endpoint, with the same lamp atlas as the road.
        sparkle=vec3(.82,.905,1.);
        if(day<.96&&streetUV.z>.1){
          vec3 world=cameraPosition+rel;
          vec2 uv=(world.xz-streetUV.xy)/streetUV.z+.5;
          vec2 lamps=textureLod(cityLight,clamp(uv,0.,1.),0.).rg;
          float fade=(1.-smoothstep(2.,9.,abs(world.y-lantern.w-3.)))*(1.-day);
          sparkle=mix(sparkle,vec3(.17,.26,.41),1.-day);
          sparkle+=fade*(vec3(1.55,.82,.24)*lamps.r+vec3(.61,1.01,1.5)*lamps.g);
        }
        bright=(.08+.24*v)*(.6+.4*day)*(.32+.68*tip)*smoothstep(.8,3.2,length(rel))*(1.-smoothstep(9.,18.,length(rel)));
        gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*rel,1.);
      }`,
    fragmentShader: `
      varying float bright;
      varying vec3 sparkle;
      void main(){gl_FragColor=vec4(sparkle,bright);}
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
