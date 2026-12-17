import { RenderResolution } from './resolution'
import { ipanemaWalk } from './showroom'
import { rioSun } from './solar'
import { pitch, stadium } from './maracana'
import { maxCourts } from './espacos'
import { InstanceVisibility } from './instances'
import { StreetLight, rain, climates, type Weather } from './environment'
import { Pedestrians } from './pedestrians'
import { marinas } from './marina'
import { Visibility } from './visibility'
import { Forest } from './trees'
import { surfaces } from './physical'
import { asset } from './data'
import { details } from './details'
import * as T from 'three'
import { City } from './city'
import { Pilot } from './navigation'
import { vertex, sky, ocean, noiseMap, leafMap } from './shaders'

const { clamp, smoothstep } = T.MathUtils
export class World {
  ticks = new Set<(dt: number) => void>()
  camera = new T.PerspectiveCamera(49, 1, 1, 145000)
  scene = new T.Scene()
  renderer: T.WebGLRenderer
  uniforms = {
    ...surfaces(() => {
      if (this.city) this.city.changed = true
    }),
    weather: { value: new T.Vector3() },
    streetUV: { value: new T.Vector3() },
    cityLight: { value: null as T.Texture | null },
    lantern: { value: new T.Vector4() },
    nightDrive: { value: 0 },
    screenHeight: { value: 720 },
    wetVP: { value: new T.Matrix4() },
    wetMirror: { value: null as T.Texture | null },
    wetPlane: { value: -1000 },
    cut: { value: new T.Vector3() },
    fieldFrames: { value: new Float32Array(8 * maxCourts) },
    cutMap: { value: null as T.Texture | null },
    braking: { value: 0 },
    autoBody: { value: new T.Vector4(0, 0, 0, 0) },
    sunDir: { value: new T.Vector3() },
    day: { value: 1 },
    warmth: { value: 0 },
    haze: { value: 1 },
    clock: { value: 0 },
    skySeconds: { value: 0 },
    noiseTex: { value: noiseMap() },
    leaves: { value: leafMap() },
    showRoads: { value: 1 },
    imagery: { value: 1 },
    sunVP: { value: new T.Matrix4() },
    shadowMapRio: { value: null as T.Texture | null },
    bias: { value: 1 },
    mirrorVP: { value: new T.Matrix4() },
    mirror: { value: null as T.Texture | null },
    shore: { value: null as T.Texture | null },
    reflecting: { value: 0 },
    // Tone grade switch: 1 on the main pass, 0 inside planar reflection
    // passes so reflected geometry is graded once by its receiving surface.
    grading: { value: 1 },
  }
  lighting = new StreetLight(this.uniforms)
  drops = rain(this.uniforms)
  pedestrians: Pedestrians
  weather: Weather = 'clear'
  wetTarget = new T.WebGLRenderTarget(480, 308)
  private lastWet = 0
  private lastDynamic = 0
  private wetCamera = new T.PerspectiveCamera()
  city = new City(this.uniforms)
  forest = new Forest(this.city)
  pilot: Pilot

  sunCamera = new T.OrthographicCamera(-3000, 3000, 3000, -3000, 30, 18000)
  bounce = new T.PerspectiveCamera()
  mirror = new T.WebGLRenderTarget(768, 448)
  shadow: T.WebGLRenderTarget
  shadowMat = new T.MeshBasicMaterial({ side: T.DoubleSide })
  sea: T.Mesh
  sky: T.Mesh
  time = 15.5
  readonly surveyDate = new URLSearchParams(location.search).get('date') ?? '2024-08-05'
  dirty = true
  redraw = true
  overlay = () => {}
  onReady = () => {}
  onClimateChange = () => {}
  private lastReflection = 0
  private lastTraffic = 0
  private lastShadow = 0
  private lastScene = 0
  private shadowTarget = new T.Vector3(Infinity, 0, 0)
  private shadowRadius = 0
  private lastView = new T.Matrix4()
  private last = 0
  private slow = false
  private frames = 0
  private lastFrame = 0
  private waterOnly = new T.Scene()
  private invalidShadow = true
  private pending = false
  private readonly resolution: RenderResolution
  private deviceRatio = 0
  private fullFrame = false
  constructor(el: HTMLCanvasElement) {
    // Display-referred custom shaders throughout: no tone mapping, output
    // colour space or post composer (see docs/shaders.md). MSAA on the
    // default framebuffer and preserveDrawingBuffer (retained-buffer water
    // redraw) are load-bearing; do not remove either casually.
    const r = (this.renderer = new T.WebGLRenderer({
      canvas: el,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
      preserveDrawingBuffer: true,
    }))
    const gl = r.getContext()
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    this.slow = !!info && /swiftshader|llvmpipe/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
    const size = innerWidth < 650 ? 1536 : 2048
    this.shadow = new T.WebGLRenderTarget(size, size)
    this.shadow.depthTexture = new T.DepthTexture(size, size, T.UnsignedIntType)
    this.uniforms.shadowMapRio.value = this.shadow.depthTexture
    this.uniforms.mirror.value = this.mirror.texture
    this.uniforms.shore.value = new T.TextureLoader().load(asset('data/shore.png'), () => (this.dirty = true))
    const skyMat = new T.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: vertex,
      fragmentShader: sky,
      side: T.BackSide,
      depthWrite: false,
    })
    this.sky = new T.Mesh(new T.SphereGeometry(125000, 36, 18), skyMat)
    this.sky.renderOrder = 5
    this.sky.frustumCulled = false
    const seaMat = new T.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: ocean,
      uniforms: this.uniforms,
    })
    this.sea = new T.Mesh(new T.PlaneGeometry(310000, 310000, 144, 144), seaMat)
    this.sea.rotation.x = -Math.PI / 2
    this.sea.renderOrder = 3
    this.waterOnly.add(this.sea.clone())
    this.scene.add(this.city.root, this.sky, this.sea)
    this.pilot = new Pilot(this.camera, this.city, el)
    this.pedestrians = new Pedestrians(this.pilot.ground.avenue)
    this.scene.add(this.lighting.lamps, this.drops, this.pedestrians.group)
    const params = new URLSearchParams(location.search)
    const fixed = params.get('resolution')
    const ratio = fixed === 'full' ? 2 : Number(fixed)
    this.resolution = new RenderResolution(ratio >= 1 && ratio <= 2 ? ratio : undefined)
    const climate = params.get('weather'),
      time = params.get('time')
    if (climate && Object.hasOwn(climates, climate)) this.setWeather(climate as Weather)
    this.setTime(time && Number.isFinite(+time) ? clamp(+time, 5, 20) : this.time)
    this.resize()
    window.addEventListener('resize', this.resize)
  }
  resize = () => {
    const w = innerWidth,
      h = innerHeight
    this.camera.fov = w / h < 0.86 ? 62 : 49
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    if (this.deviceRatio !== window.devicePixelRatio) {
      this.deviceRatio = window.devicePixelRatio
      this.resolution.configure(this.deviceRatio, matchMedia('(pointer: coarse)').matches, this.slow)
    }
    this.resolution.reset()
    this.resizeMainBuffer()
    const wetScale = Math.min(1, 640 / Math.max(w, h))
    this.wetTarget.setSize(Math.round(w * wetScale), Math.round(h * wetScale))
    this.mirror.setSize(Math.min(900, w), Math.min(650, h))
    this.dirty = this.redraw = true
  }
  private resizeMainBuffer() {
    // The canvas CSS and HUD stay at their original size. Three.js updates
    // its viewport as well as the default framebuffer in one operation.
    this.renderer.setDrawingBufferSize(innerWidth, innerHeight, this.resolution.ratio)
    this.uniforms.screenHeight.value = this.renderer.domElement.height
  }
  setWeather(name: Weather) {
    if (!Object.hasOwn(climates, name)) throw new Error('Unknown weather preset')
    this.weather = name
    this.uniforms.weather.value.fromArray(climates[name])
    this.uniforms.haze.value =
      name === 'mist' ? 3.62 : name === 'rain' ? 2.51 : name === 'clearing' ? 1.14 : 1
    this.lastWet = 0
    this.dirty = this.redraw = true
    this.onClimateChange()
  }
  setTime(hours: number) {
    this.time = hours
    const [east, up, south] = rioSun(hours, this.surveyDate)
    this.uniforms.sunDir.value.set(east, up, south)
    this.uniforms.day.value = smoothstep(up, -0.135, 0.17)
    this.uniforms.warmth.value = 1 - smoothstep(up, 0.035, 0.535)
    this.dirty = true
    this.lastShadow = 0
    this.onClimateChange()
  }
  async init() {
    await this.city.init()
    const start = new URLSearchParams(location.search).get('start')
    if (start === 'flight') await this.pilot.ground.enter('flight')
    else if (start === 'ipanema')
      await this.pilot.ground.enter('walk', { ...this.pilot.view, ...ipanemaWalk }, ipanemaWalk.yaw)
    else if (start === 'maracana')
      await this.pilot.ground.enter('walk', { ...this.pilot.view, ...pitch }, pitch.angle + Math.PI * 0.5)
    else await this.pilot.ground.enter(location.hash === '#walk' ? 'walk' : 'drive')
    this.city.blocks.add(stadium(this.pilot.ground.avenue.material))
    void details(this.city)
    void marinas(this.city)
    this.pilot.update(0.016, performance.now())
    this.city.refresh(this.camera)
    this.city.stream()
    const begin = performance.now()
    while ((this.city.cityBusy || this.city.landBusy) && performance.now() - begin < (this.slow ? 2300 : 450))
      await new Promise((res) => setTimeout(res, 24))
    if (this.pilot.ground.mode && !this.pilot.ground.flying)
      await this.pilot.ground.avenue.refresh(this.pilot.ground.pos.x, this.pilot.ground.pos.z)
    this.renderer.setAnimationLoop(this.draw)
  }
  private renderShadow() {
    const { scene, renderer: r, camera: cam, sunCamera: s } = this
    const radius = clamp(this.pilot.view.distance * 1.08, 240, 6600)
    const target = new T.Vector3(this.pilot.view.x, this.pilot.view.y, this.pilot.view.z)
    s.left = s.bottom = -radius
    s.right = s.top = radius
    s.position.copy(target).addScaledVector(this.uniforms.sunDir.value, 8500)
    s.up.set(0, 0, -1)
    s.lookAt(target)
    s.updateProjectionMatrix()
    s.updateMatrixWorld()
    // Snap the shadow projection to whole texels so stone and railing shadows
    // do not crawl as the 480 metre window moves down the street.
    const texel = (radius * 2) / this.shadow.width
    const anchor = new T.Vector3().applyMatrix4(s.matrixWorldInverse)
    s.translateX(anchor.x - Math.round(anchor.x / texel) * texel)
    s.translateY(anchor.y - Math.round(anchor.y / texel) * texel)
    s.updateMatrixWorld()
    this.uniforms.sunVP.value.multiplyMatrices(s.projectionMatrix, s.matrixWorldInverse)
    this.uniforms.bias.value = clamp((radius * 2) / this.shadow.width, 0.35, 5.5)
    this.sky.visible = this.sea.visible = false
    // The moving coupe uses a contact shadow evaluated every frame on the
    // road. Keep it out of the cached sun pass to prevent a stationary ghost.
    const car = this.pilot.ground.car.group
    const showCar = car.visible
    const showForest = this.forest.group.visible
    if (this.pilot.ground.mode) this.forest.group.visible = false
    const traffic = this.pilot.ground.avenue.traffic.root,
      visible = traffic.visible
    traffic.visible = false
    car.visible = false
    const { nursery, trees } = this.pilot.ground.avenue
    const animated: T.Object3D[] = [this.pedestrians.group, this.lighting.lamps, this.drops].filter(
      (obj) => obj.visible,
    )
    const aircraft = this.pilot.ground.flight.model?.plane
    if (aircraft?.visible) animated.push(aircraft)
    animated.forEach((obj) => (obj.visible = false))
    for (const obj of trees.children)
      if (obj instanceof T.InstancedMesh && obj.material === nursery.mat) obj.material = nursery.shadow
    scene.overrideMaterial = this.shadowMat
    r.setRenderTarget(this.shadow)
    r.render(scene, s)
    scene.overrideMaterial = null
    for (const obj of trees.children)
      if (obj instanceof T.InstancedMesh && obj.material === nursery.shadow) obj.material = nursery.mat
    animated.forEach((obj) => (obj.visible = true))
    car.visible = showCar
    traffic.visible = visible
    this.forest.group.visible = showForest
    this.sky.visible = this.sea.visible = true
    this.shadowTarget.copy(target)
    this.shadowRadius = radius
  }
  private reflection() {
    const { scene, renderer: r, camera: cam, bounce: b } = this
    b.copy(cam)
    b.position.y *= -1
    const look = cam.getWorldDirection(new T.Vector3())
    look.y *= -1
    b.lookAt(look.add(b.position))
    b.updateMatrixWorld()
    this.uniforms.mirrorVP.value.multiplyMatrices(b.projectionMatrix, b.matrixWorldInverse)
    this.sky.position.copy(b.position)
    this.uniforms.reflecting.value = 1
    this.uniforms.grading.value = 0
    this.sea.visible = false
    r.setRenderTarget(this.mirror)
    // A metre-scale base mesh suffices beyond the reflected ripples.
    const backup = this.city.active.map((c) => c.surface.geometry)
    this.city.active.forEach((c) => {
      if (c.distance > 1900) c.surface.geometry = c.base
    })
    const prevForest = this.forest.group.visible
    this.forest.group.visible = false
    const rain = this.drops.visible
    this.drops.visible = false
    const prev = this.city.blocks.visible
    this.city.blocks.visible = false
    // The street surface, player and people are entirely above the water
    // plane and occluded from below by terrain. Keep boats and coastline.
    const av = this.pilot.ground.avenue
    const hide = [
      av.root,
      av.cityDetail,
      av.trees,
      av.traffic.root,
      this.pedestrians.group,
      this.pilot.ground.car.group,
      this.lighting.lamps,
    ].filter((o) => o.visible)
    hide.forEach((o) => (o.visible = false))
    r.render(scene, b)
    hide.forEach((o) => (o.visible = true))
    this.drops.visible = rain
    this.city.blocks.visible = prev
    this.forest.group.visible = prevForest
    this.city.active.forEach((c, i) => (c.surface.geometry = backup[i]))
    this.sea.visible = true
    this.uniforms.reflecting.value = 0
    this.uniforms.grading.value = 1
  }
  // A dedicated, low-cost reflection of nearby geometry across the local road.
  // Projective lookup preserves parallax when the chase camera moves.
  private wetReflection() {
    const { renderer: r, scene, camera: cam, wetCamera: b, uniforms: u } = this
    const g = this.pilot.ground,
      plane = g.pos.y
    b.copy(cam)
    b.position.y = 2 * plane - cam.position.y
    const v = cam.getWorldDirection(new T.Vector3())
    v.y *= -1
    b.lookAt(v.add(b.position))
    b.far = 310
    b.updateProjectionMatrix()
    b.updateMatrixWorld()
    u.wetVP.value.multiplyMatrices(b.projectionMatrix, b.matrixWorldInverse)
    u.wetMirror.value = null
    u.wetPlane.value = -1000
    // Omit the receiving surface, terrain and horizon behind the opaque street.
    const hidden = [
      this.drops,
      this.sea,
      this.forest.group,
      ...this.city.active.map((c) => c.surface),
      ...g.avenue.root.children.filter((o) => o.userData.pavement),
    ].filter((o) => o.visible)
    hidden.forEach((o) => (o.visible = false))
    r.setRenderTarget(this.wetTarget)
    const skyZ = this.sky.position.clone()
    this.sky.position.copy(b.position)
    this.sky.scale.setScalar(0.002)
    u.grading.value = 0
    r.render(scene, b)
    u.grading.value = 1
    this.sky.scale.setScalar(1)
    this.sky.position.copy(skyZ)
    hidden.forEach((o) => (o.visible = true))
    u.wetMirror.value = this.wetTarget.texture
    u.wetPlane.value = plane
  }
  private instances = new InstanceVisibility()
  private occlusion = new Visibility()
  private frustum = new T.Frustum()
  private vp = new T.Matrix4()
  private drawCity() {
    const cam = this.camera
    const hidden: T.Object3D[] = []
    this.occlusion.prepare(
      cam.position,
      this.pilot.ground.avenue,
      !!this.pilot.ground.mode && !this.pilot.ground.flying && this.city.blocks.visible,
    )
    this.frustum.setFromProjectionMatrix(
      this.vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
    )
    // Bounding spheres are a poor fit for long streets and low, broad tiles.
    // Only the primary pass is culled this way, leaving off-camera casters intact.
    this.city.root.traverseVisible((o) => {
      const bounds = o.userData.bounds
      if (bounds && (!this.frustum.intersectsBox(bounds) || this.occlusion.hides(bounds))) {
        o.visible = false
        hidden.push(o)
      }
    })
    const a = this.pilot.ground.avenue
    this.instances.prepare([a.trees, a.root], this.frustum, this.occlusion)
    try {
      this.renderer.render(this.scene, cam)
    } finally {
      this.instances.restore()
      for (const o of hidden) o.visible = true
    }
  }
  private draw = (now: number) => {
    const dt = clamp((now - this.last) * 0.001, 0.001, 0.1)
    this.last = now
    this.pilot.update(dt, now)
    if (this.pilot.paused && this.frames) {
      this.fullFrame = false
      this.resolution.reset()
      return
    }
    for (const tick of this.ticks) {
      tick(dt)
      this.redraw = true
    }
    const moved = !this.lastView.equals(this.camera.matrixWorld)
    if (moved || this.dirty) {
      this.city.refresh(this.camera)
      this.lastView.copy(this.camera.matrixWorld)
    }
    this.city.stream()
    const pos = this.camera.position
    const ground = this.pilot.ground
    if (this.uniforms.braking.value !== +ground.brake) {
      this.uniforms.braking.value = +ground.brake
      this.redraw = true
    }
    const car = ground.car.group
    this.uniforms.autoBody.value.set(
      car.position.x,
      car.position.z,
      ground.driving ? ground.yaw : ground.parkedYaw,
      +car.visible,
    )
    const relative = pos.y - this.city.ground(pos.x, pos.z)
    const close =
      (!ground.flying && (!!ground.mode || relative < 185)) ||
      (ground.flying && ground.flight.agl < 220)
    const x = ground.mode ? ground.pos.x : pos.x,
      z = ground.mode ? ground.pos.z : pos.z
    if (relative < 3400) this.forest.update(x, z, relative)
    ground.avenue.visibility(close)
    const env = this.uniforms
    const dark = env.day.value - env.weather.value.x * 0.32 < 0.85
    env.nightDrive.value = +ground.driving
    env.lantern.value.set(x, z, ground.yaw, ground.mode ? ground.pos.y : pos.y - relative)
    this.lighting.update(ground.avenue, dark)
    this.drops.visible = this.weather === 'rain' && relative < 1450
    if (!(ground.mode && ground.avenue.ready)) this.pedestrians.group.visible = false
    if (moved || this.city.changed || this.dirty || now - this.lastDynamic > (this.slow ? 380 : 32)) {
      if (
        ground.mode &&
        ground.avenue.ready &&
        this.pedestrians.update(Math.min(0.12, (now - this.lastDynamic) * 0.001), x, z)
      )
        this.redraw = true
      if (this.drops.visible) this.redraw = true
      this.lastDynamic = now
    }
    if (close) {
      const signals = ground.avenue.material.uniforms.signalClock
      const before = signals.value % 18
      signals.value = (signals.value + dt) % 36
      const after = signals.value % 18
      if (after < before || (before < 14.5 && after >= 14.5) || (before < 17 && after >= 17))
        this.redraw = true
      const traffic = ground.avenue.traffic
      if (
        traffic.root.visible &&
        (moved || this.city.changed || now - this.lastTraffic > (this.slow ? 340 : 32))
      ) {
        if (
          traffic.update(
            Math.min(0.11, (now - this.lastTraffic) * 0.001),
            x,
            z,
            ground.pos.y,
            ground.driving ? ground.yaw : undefined,
          )
        )
          this.redraw = true
        this.lastTraffic = now
      }
      const c = this.city.cells.get(Math.floor((x + 40000) / 2000) + 40 * Math.floor((z + 24000) / 2000))
      if (c?.data) {
        const lead = ground.flying
          ? clamp(ground.speed * 4, 0, 320)
          : ground.driving && ground.avenue.ready
            ? clamp(ground.speed * 0.94, -9, 39)
            : 0
        void ground.avenue.refresh(x + Math.sin(ground.yaw) * lead, z - Math.cos(ground.yaw) * lead)
      }
    }
    const change = this.dirty || moved || this.city.changed
    if (change) this.pending = true
    if (this.city.changed || this.dirty) this.invalidShadow = true
    if (this.pending && (!this.frames || now - this.lastScene > 160 || (!moved && !this.city.changed))) {
      const v = this.pilot.view
      const shifted =
        Math.hypot(v.x - this.shadowTarget.x, v.z - this.shadowTarget.z) > this.shadowRadius * 0.15
      const resized =
        Math.abs(clamp(v.distance * 1.08, 240, 6600) - this.shadowRadius) > this.shadowRadius * 0.3
      if (
        !this.lastShadow ||
        shifted ||
        resized ||
        (this.invalidShadow && (!moved || now - this.lastShadow > 350))
      ) {
        this.invalidShadow = false
        this.renderShadow()
        this.lastShadow = now
      }
      if (
        !ground.mode ||
        !this.frames ||
        (now - this.lastReflection > (ground.avenue.coastal ? 650 : 5500) && (!moved || ground.speed !== 0))
      ) {
        this.reflection()
        this.lastReflection = now
      }
      this.lastScene = now
      this.pending = false
      this.redraw = true
    }
    if (ground.mode && ground.avenue.ready && this.uniforms.weather.value.y > 0.4) {
      if (
        !this.lastWet ||
        this.dirty ||
        (this.city.changed && now - this.lastWet > (this.slow ? 240 : 100)) ||
        (moved && now - this.lastWet > (this.slow ? 250 : 85)) ||
        (this.redraw && now - this.lastWet > 500)
      ) {
        this.wetReflection()
        this.lastWet = now
      }
    } else {
      this.lastWet = 0
      this.uniforms.wetPlane.value = -1000
    }
    if (now * 0.001 - this.uniforms.skySeconds.value > (this.slow ? 0.6 : 0.125)) this.redraw = true
    const full = change || this.redraw
    const continuous = full && this.fullFrame && !document.hidden
    if (this.resolution.sample(now, continuous)) {
      this.resizeMainBuffer()
      // Resizing clears the preserved buffer. Redraw the city and depth
      // together before the water-only path can reuse them.
      this.redraw = true
    }
    this.fullFrame = full && !document.hidden
    if (change || this.redraw || now - this.lastFrame > (this.slow ? 400 : 32)) {
      this.lastFrame = now
      this.uniforms.clock.value = now * 0.001
      this.sky.position.copy(this.camera.position)
      this.renderer.setRenderTarget(null)
      if (change || this.redraw) {
        this.uniforms.skySeconds.value = now * 0.001
        this.drawCity()
      } else {
        // Retain the full-resolution color and depth buffer for a stationary camera.
        // Only animated, visible water needs to be shaded between camera movements.
        this.renderer.autoClear = false
        this.renderer.render(this.waterOnly, this.camera)
        this.renderer.autoClear = true
      }
      if (!this.frames++) this.onReady()
      if (change || this.redraw) this.overlay()
      this.city.changed = false
      this.redraw = this.dirty = false
    }
  }
}
