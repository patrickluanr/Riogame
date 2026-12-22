import * as T from 'three'
import { lightSpan } from './streetLight'
import { rng } from './roads'
import type { Avenue } from './avenue'

// The paving worker prepares the entire light field. Avenue swaps the texture
// with the street meshes. Only lamp sprite buffers change here, once per tile.
export class StreetLight {
  lamps: T.Points
  center = new T.Vector3()
  private current?: Avenue['light']
  constructor(uniforms: Record<string, T.IUniform>) {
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
    const light = a.light
    const active = a.root.visible && a.ready && !!light
    this.lamps.visible = active && dark
    this.center.z = active ? lightSpan : 0
    if (!active || this.current === light) return
    this.current = light
    this.center.set(light.cx, light.cz, lightSpan)
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.BufferAttribute(light.positions, 3))
    geo.setAttribute('temperature', new T.BufferAttribute(light.temperature, 1))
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
