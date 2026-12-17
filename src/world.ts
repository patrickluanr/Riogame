import { RenderResolution } from './resolution'
import { FsrPipeline } from './fsr'
import type { GpuTimer, PerfContext, PerfFlags } from './perf'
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
  private contextLost = false
  private contextOverlay?: HTMLDivElement
  // Avenue refresh retry: the draw loop re-asks every frame while close,
  // but a request dropped because a build is busy (or the cell's data has
  // not streamed in yet) is lost if frames then stop (pause/hidden tab).
  // One bounded timer re-asks with the latest target once busy clears /
  // data arrives; it never loops forever and drops stale targets.
  private avenueRetryTimer?: ReturnType<typeof setTimeout>
  private avenueRetryTarget?: { x: number; z: number }
  private avenueRetryAttempts = 0
  private scheduleAvenueRetry(x: number, z: number) {
    this.avenueRetryTarget = { x, z }
    if (this.avenueRetryTimer) return
    this.avenueRetryAttempts = 0
    this.avenueRetryTimer = setTimeout(this.avenueRetryTick, 400)
  }
  private avenueRetryTick = () => {
    this.avenueRetryTimer = undefined
    const target = this.avenueRetryTarget
    if (!target) return
    const ground = this.pilot.ground,
      avenue = ground.avenue
    // Drop if the player left the area (teleport/mode change) or the
    // live tile already covers the target (refresh's own 68 m gate).
    if (
      !ground.mode ||
      Math.hypot(target.x - ground.pos.x, target.z - ground.pos.z) > 700 ||
      Math.hypot(target.x - avenue.center.x, target.z - avenue.center.y) < 68
    ) {
      this.avenueRetryTarget = undefined
      return
    }
    const cell = this.city.cells.get(
      Math.floor((target.x + 40000) / 2000) + 40 * Math.floor((target.z + 24000) / 2000),
    )
    if (avenue.busy || !cell?.data) {
      if (++this.avenueRetryAttempts >= 25) {
        this.avenueRetryTarget = undefined
        return
      }
      this.avenueRetryTimer = setTimeout(this.avenueRetryTick, 400)
      return
    }
    this.avenueRetryTarget = undefined
    void avenue.refresh(target.x, target.z)
  }
  private readonly resolution: RenderResolution
  // ?perf instrumentation: subsystem ms accumulated per draw, averaged
  // into an overlay twice a second. Off by default; when off, mark()
  // is a single boolean check and no timers run.
  // Pass-disable A/B switches (?noShadow ?noMirror ?noWet) ride along
  // with ?perf. perf.ts stays a lazy chunk (ui.ts loads the monitor the
  // same way): flags start as all-passes-on and parsePerfParams()
  // replaces them when the chunk lands, a frame or two after boot —
  // irrelevant for A/B measurement, and normal play pays no bundle bytes.
  private perfFlags: PerfFlags = {
    // ?perf=0/false is off, matching parsePerfParams in perf.ts.
    enabled: (() => {
      const value = new URLSearchParams(location.search).get('perf')
      return value !== null && value !== '0' && value.toLowerCase() !== 'false'
    })(),
    noShadow: false,
    noMirror: false,
    noWet: false,
  }
  readonly perfEnabled = this.perfFlags.enabled
  private gpuTimer?: GpuTimer
  // Constructor kept so context-restore can build a fresh timer
  // synchronously (the disposed one must not be reused). ?perf only.
  private gpuTimerClass?: typeof GpuTimer
  private createGpuTimer() {
    if (!this.gpuTimerClass) return
    this.gpuTimer?.dispose()
    this.gpuTimer = new this.gpuTimerClass(
      this.renderer.getContext() as WebGL2RenderingContext,
    )
    this.attachGpuTimer()
  }
  private dropGpuTimer() {
    const timer = this.gpuTimer
    timer?.dispose()
    this.gpuTimer = undefined
    // Detach from the monitor too: it must not keep polling/exporting a
    // disposed timer while the context is lost.
    const monitor = (window as unknown as { rioPerf?: { gpu?: GpuTimer } }).rioPerf
    if (monitor && monitor.gpu === timer) monitor.gpu = undefined
  }
  private gpuBegin(name: string) {
    this.gpuTimer?.begin(name)
  }
  private gpuEnd() {
    this.gpuTimer?.end()
  }
  // The PerfMonitor (ui.ts, also lazy) may start before or after the
  // timer exists; attach whenever both are present. ?perf only.
  private attachGpuTimer() {
    if (!this.gpuTimer) return
    const monitor = (window as unknown as { rioPerf?: { gpu?: GpuTimer } }).rioPerf
    if (monitor && monitor.gpu !== this.gpuTimer) monitor.gpu = this.gpuTimer
  }
  perf: Record<string, number> = {}
  private perfCounts: Record<string, number> = {}
  // Means from the most recently completed showPerf window, retained so
  // the PerfMonitor export (ui.ts context callback) carries the world
  // CPU buckets instead of racing the 500 ms accumulator reset.
  private perfWindow: Record<string, number> = {}
  /** Snapshot for the ?perf monitor: CPU buckets, scene size, ratios. */
  perfSnapshot(): PerfContext {
    return {
      renderBuffer: [this.fsr.sceneTarget.width, this.fsr.sceneTarget.height],
      renderRatio: this.resolution.ratio,
      outputRatio: this.resolution.output,
      fsrEnabled: this.fsr.enabled,
      // renderer.info describes the last (present) pass, not the scene.
      lastPassDrawCalls: this.renderer.info.render.calls,
      lastPassTriangles: this.renderer.info.render.triangles,
      cpu: Object.keys(this.perfWindow).length ? { ...this.perfWindow } : undefined,
    }
  }
  private perfOverlay?: HTMLDivElement
  private perfStamp = 0
  private mark(name: string, start: number) {
    if (!this.perfEnabled) return
    this.perf[name] = (this.perf[name] ?? 0) + (performance.now() - start)
    this.perfCounts[name] = (this.perfCounts[name] ?? 0) + 1
  }
  private showPerf(now: number) {
    if (!this.perfEnabled || now - this.perfStamp < 500) return
    this.perfStamp = now
    if (!this.perfOverlay) {
      this.perfOverlay = document.createElement('div')
      this.perfOverlay.style.cssText =
        'position:fixed;left:8px;bottom:8px;z-index:99;background:#000c;color:#0f0;' +
        'font:11px monospace;padding:6px 8px;white-space:pre;pointer-events:none'
      document.body.append(this.perfOverlay)
    }
    this.perfWindow = Object.fromEntries(
      Object.keys(this.perf).map((k) => [
        k,
        this.perf[k] / Math.max(1, this.perfCounts[k]),
      ]),
    )
    const lines = Object.keys(this.perfWindow)
      .sort()
      .map((k) => `${k} ${this.perfWindow[k].toFixed(2)}ms`)
    const mem = this.renderer.info.memory
    lines.push(`geometries ${mem.geometries} textures ${mem.textures}`)
    lines.push(`lastPassDraws ${this.renderer.info.render.calls} tris ${this.renderer.info.render.triangles}`)
    lines.push(
      `render ${this.fsr.sceneTarget.width}x${this.fsr.sceneTarget.height} ` +
        `canvas ${this.renderer.domElement.width}x${this.renderer.domElement.height} ` +
        `fsr ${this.fsr.enabled ? 'on' : 'off'}`,
    )
    this.perfOverlay.textContent = lines.join('\n')
    this.perf = {}
    this.perfCounts = {}
  }
  private deviceRatio = 0
  private fullFrame = false
  // Scene renders into this pipeline's MSAA target at the dynamic render
  // resolution and is presented to the canvas with FSR 1 EASU+RCAS
  // (?fsr=0 disables the upscale, leaving a bilinear blit). The retained
  // target replaces preserveDrawingBuffer for water-only frames.
  private fsr: FsrPipeline
  constructor(el: HTMLCanvasElement) {
    // Display-referred custom shaders throughout: no tone mapping, output
    // colour space or post composer (see docs/shaders.md). The scene
    // renders into the FSR pipeline's MSAA target (src/fsr.ts), so the
    // default framebuffer needs neither MSAA nor preserveDrawingBuffer:
    // the retained target serves the stationary water-only redraw, and
    // dropping preservation removes a full-buffer copy per frame on
    // tile-based mobile GPUs.
    const r = (this.renderer = new T.WebGLRenderer({
      canvas: el,
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
      preserveDrawingBuffer: false,
    }))
    this.fsr = new FsrPipeline(
      new URLSearchParams(location.search).get('fsr') !== '0' && r.capabilities.isWebGL2,
    )
    if (this.perfEnabled)
      void import('./perf').then(({ GpuTimer, parsePerfParams }) => {
        this.perfFlags = parsePerfParams()
        this.gpuTimerClass = GpuTimer
        // If the context is currently lost, the restore handler builds
        // the timer; creating one now would bind it to a dead context.
        if (!this.contextLost) this.createGpuTimer()
      })
    const gl = r.getContext()
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    this.slow = !!info && /swiftshader|llvmpipe/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
    const size = innerWidth < 650 ? 1536 : 2048
    this.shadow = new T.WebGLRenderTarget(size, size)
    this.shadow.depthTexture = new T.DepthTexture(size, size, T.UnsignedIntType)
    this.uniforms.shadowMapRio.value = this.shadow.depthTexture
    this.uniforms.mirror.value = this.mirror.texture
    void this.loadShore()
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
    // ?ratio= is the perf A/B spelling of ?resolution= (same fixed
    // render-ratio override); ?resolution= wins if both are present.
    const fixed = params.get('resolution') ?? params.get('ratio')
    const ratio = fixed === 'full' ? 2 : Number(fixed)
    this.resolution = new RenderResolution(ratio >= 0.5 && ratio <= 2 ? ratio : undefined)
    const climate = params.get('weather'),
      time = params.get('time')
    if (climate && Object.hasOwn(climates, climate)) this.setWeather(climate as Weather)
    this.setTime(time && Number.isFinite(+time) ? clamp(+time, 5, 20) : this.time)
    this.applyResize()
    window.addEventListener('resize', this.resize)
    window.visualViewport?.addEventListener('resize', this.resize)
    // GPU reset / memory-pressure eviction must not leave a silent dead
    // canvas: preventDefault allows restore, pause the draw loop, show
    // our own overlay (never #loading, which is removed after the first
    // frame and whose title card must not be wiped during init), and
    // force a full redraw (shadow included) on return. Three re-uploads
    // geometries/textures itself after restore.
    el.addEventListener('webglcontextlost', (e) => {
      e.preventDefault()
      this.contextLost = true
      this.dropGpuTimer()
      if (!this.contextOverlay) {
        this.contextOverlay = document.createElement('div')
        this.contextOverlay.textContent = 'Graphics context lost — restoring…'
        this.contextOverlay.style.cssText =
          'position:fixed;inset:0;z-index:100;display:grid;place-items:center;' +
          'background:#0b0e12;color:#e8e4da;font:15px system-ui,sans-serif'
        document.body.append(this.contextOverlay)
      }
      this.contextOverlay.style.display = 'grid'
      console.warn('WebGL context lost')
    })
    el.addEventListener('webglcontextrestored', () => {
      this.contextLost = false
      // Fresh timer against the restored context (new extension handle,
      // empty query queue); the pre-loss timer was disposed on loss.
      if (this.perfEnabled) this.createGpuTimer()
      if (this.contextOverlay) this.contextOverlay.style.display = 'none'
      this.dirty = this.redraw = true
      this.invalidShadow = true
      this.pending = true
      this.lastView.identity()
      this.fsr.invalidate()
      this.applyResize(true)
      console.warn('WebGL context restored')
    })
  }
  // shore.png is single-channel and the ocean shader samples only .r
  // (shaders.ts), so upload it as RedFormat like the street masks in
  // city.ts instead of RGBA8: ~51 MB -> ~13 MB VRAM. Rows are written
  // bottom-first to reproduce TextureLoader's flipY=true sampling with
  // a DataTexture (flipY=false); the uniform entry itself is mutated,
  // never replaced, per the shared-uniforms invariant.
  private async loadShore(attempt = 0) {
    try {
      const signal =
        typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
          ? AbortSignal.timeout(20000)
          : undefined
      const res = await fetch(asset('data/shore.png'), { signal })
      if (!res.ok) throw new Error(`shore.png ${res.status}`)
      const bitmap = await createImageBitmap(await res.blob())
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(bitmap, 0, 0)
      bitmap.close()
      const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      const red = new Uint8Array(canvas.width * canvas.height)
      for (let y = 0; y < canvas.height; y++) {
        const src = (canvas.height - 1 - y) * canvas.width
        for (let x = 0; x < canvas.width; x++) red[y * canvas.width + x] = rgba[(src + x) * 4]
      }
      const tex = new T.DataTexture(red, canvas.width, canvas.height, T.RedFormat)
      tex.magFilter = T.LinearFilter
      tex.minFilter = T.LinearMipmapLinearFilter
      tex.generateMipmaps = true
      tex.needsUpdate = true
      this.uniforms.shore.value = tex
      this.dirty = true
    } catch (err) {
      console.warn('shore texture failed', err)
      if (attempt === 0) {
        // One delayed retry: a transient fetch/decode failure must not
        // leave the ocean without its shoreline for the whole session.
        setTimeout(() => void this.loadShore(1), 3000)
      } else {
        // Last resort: plain TextureLoader (RGBA, flipY default matches
        // the shader) — more VRAM, but a shoreline beats none.
        new T.TextureLoader().load(
          asset('data/shore.png'),
          (tex) => {
            this.uniforms.shore.value = tex
            this.dirty = true
          },
          undefined,
          (fallbackErr) => console.warn('shore fallback failed', fallbackErr),
        )
      }
    }
  }
  private viewWidth = 0
  private viewHeight = 0
  private resizeQueued = false
  // visualViewport fires repeatedly during mobile URL-bar collapse and
  // pinch-zoom; coalesce to one rAF and skip no-op sizes so the drawing
  // buffer is not reallocated (and the resolution climb not reset) per
  // event. applyResize(true) forces, for context restore.
  resize = () => {
    if (this.resizeQueued) return
    this.resizeQueued = true
    requestAnimationFrame(() => {
      this.resizeQueued = false
      this.applyResize()
    })
  }
  private applyResize(force = false) {
    // Canvas CSS size is the truth (100dvh vs innerHeight disagree while
    // mobile URL bars collapse); fall back to the window before layout.
    const el = this.renderer.domElement
    const w = el.clientWidth || innerWidth,
      h = el.clientHeight || innerHeight
    if (!w || !h) return
    if (!force && w === this.viewWidth && h === this.viewHeight && window.devicePixelRatio === this.deviceRatio)
      return
    this.viewWidth = w
    this.viewHeight = h
    const fov = w / h < 0.86 ? 62 : 49,
      aspect = w / h
    if (fov !== this.camera.fov || aspect !== this.camera.aspect) {
      this.camera.fov = fov
      this.camera.aspect = aspect
      this.camera.updateProjectionMatrix()
    }
    if (this.deviceRatio !== window.devicePixelRatio) {
      this.deviceRatio = window.devicePixelRatio
      this.resolution.configure(
        this.deviceRatio,
        matchMedia('(pointer: coarse)').matches,
        this.slow,
        w,
        h,
      )
    } else {
      // Window size feeds the megapixel cap; re-budget without losing
      // the ratio the dynamic sampler converged to.
      this.resolution.rebudget(w, h)
    }
    this.resolution.reset()
    this.resizeMainBuffer()
    const wetScale = Math.min(1, 640 / Math.max(w, h))
    const wetW = Math.round(w * wetScale),
      wetH = Math.round(h * wetScale)
    if (this.wetTarget.width !== wetW || this.wetTarget.height !== wetH)
      this.wetTarget.setSize(wetW, wetH)
    const mirrorW = Math.min(900, w),
      mirrorH = Math.min(650, h)
    if (this.mirror.width !== mirrorW || this.mirror.height !== mirrorH)
      this.mirror.setSize(mirrorW, mirrorH)
    this.dirty = this.redraw = true
  }
  private resizeMainBuffer() {
    // Canvas backing store is presentation resolution; the scene target
    // is the dynamic render resolution the FSR passes upscale from.
    // With FSR disabled the canvas tracks the render ratio directly
    // (the pre-FSR behaviour, plus a bilinear blit from the target).
    const w = this.viewWidth || innerWidth,
      h = this.viewHeight || innerHeight
    const outputRatio = this.fsr.enabled ? this.resolution.output : this.resolution.ratio
    this.renderer.setDrawingBufferSize(w, h, outputRatio)
    const renderWidth = Math.max(2, Math.round(w * this.resolution.ratio)),
      renderHeight = Math.max(2, Math.round(h * this.resolution.ratio))
    this.fsr.resize(
      renderWidth,
      renderHeight,
      this.renderer.domElement.width,
      this.renderer.domElement.height,
    )
    // Rain point size is computed in scene-target pixels.
    this.uniforms.screenHeight.value = renderHeight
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
    this.loadLater('details', () => details(this.city))
    this.loadLater('marinas', () => marinas(this.city))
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
  // Fire-and-forget content loads: catch, roll back any scene children
  // the failed attempt added (so a retry cannot duplicate them), and
  // retry once after a delay instead of losing the content silently.
  private loadLater(name: string, load: () => Promise<void>, attempt = 0) {
    const before = new Set(this.city.root.children)
    load().catch((err) => {
      console.warn(name + ' failed', err)
      for (const child of [...this.city.root.children])
        if (!before.has(child)) this.city.root.remove(child)
      if (attempt === 0) setTimeout(() => this.loadLater(name, load, 1), 10000)
    })
  }
  private renderShadow() {
    const { scene, renderer: r, sunCamera: s } = this
    const radius = clamp(this.pilot.view.distance * 1.08, 240, 6600)
    const target = new T.Vector3(this.pilot.view.x, this.pilot.view.y, this.pilot.view.z)
    const radiusChanged = s.right !== radius
    s.left = s.bottom = -radius
    s.right = s.top = radius
    s.position.copy(target).addScaledVector(this.uniforms.sunDir.value, 8500)
    s.up.set(0, 0, -1)
    s.lookAt(target)
    if (radiusChanged) s.updateProjectionMatrix()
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
    this.gpuBegin('shadow')
    try {
      r.render(scene, s)
    } finally {
      this.gpuEnd()
    }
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
    this.gpuBegin('mirror')
    try {
      r.render(scene, b)
    } finally {
      this.gpuEnd()
    }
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
    this.gpuBegin('wet')
    try {
      r.render(scene, b)
    } finally {
      this.gpuEnd()
    }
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
    this.gpuBegin('main')
    try {
      this.renderer.render(this.scene, cam)
    } finally {
      this.gpuEnd()
      this.instances.restore()
      for (const o of hidden) o.visible = true
    }
  }
  private draw = (now: number) => {
    if (this.contextLost) {
      this.last = now
      return
    }
    if (this.perfEnabled) {
      this.gpuTimer?.poll()
      this.attachGpuTimer()
    }
    const frameStart = this.perfEnabled ? performance.now() : 0
    const dt = clamp((now - this.last) * 0.001, 0.001, 0.1)
    this.last = now
    this.pilot.update(dt, now)
    this.mark('pilot', frameStart)
    if (this.pilot.paused && this.frames) {
      this.fullFrame = false
      this.resolution.reset()
      // Drop partial perf accumulators so the first post-pause average
      // is not skewed by pilot marks gathered while paused.
      this.perf = {}
      this.perfCounts = {}
      this.perfStamp = now
      return
    }
    for (const tick of this.ticks) {
      tick(dt)
      this.redraw = true
    }
    const moved = !this.lastView.equals(this.camera.matrixWorld)
    const cityStart = this.perfEnabled ? performance.now() : 0
    if (moved || this.dirty) {
      this.city.refresh(this.camera)
      this.lastView.copy(this.camera.matrixWorld)
    }
    this.city.stream()
    this.mark('cityStream', cityStart)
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
      const lead = ground.flying
        ? clamp(ground.speed * 4, 0, 320)
        : ground.driving && ground.avenue.ready
          ? clamp(ground.speed * 0.94, -9, 39)
          : 0
      const tx = x + Math.sin(ground.yaw) * lead,
        tz = z - Math.cos(ground.yaw) * lead
      if (c?.data && !ground.avenue.busy) {
        this.avenueRetryTarget = undefined
        void ground.avenue.refresh(tx, tz)
      } else if (Math.hypot(tx - ground.avenue.center.x, tz - ground.avenue.center.y) >= 68)
        // Dropped (busy build or cell data not streamed yet): arm the
        // bounded retry so the request survives a pause/hidden tab.
        this.scheduleAvenueRetry(tx, tz)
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
        if (!this.perfFlags.noShadow) this.renderShadow()
        this.lastShadow = now
      }
      if (
        !ground.mode ||
        !this.frames ||
        (now - this.lastReflection > (ground.avenue.coastal ? 650 : 5500) && (!moved || ground.speed !== 0))
      ) {
        if (!this.perfFlags.noMirror) this.reflection()
        this.lastReflection = now
      }
      this.lastScene = now
      this.pending = false
      this.redraw = true
    }
    if (
      !this.perfFlags.noWet &&
      ground.mode &&
      ground.avenue.ready &&
      this.uniforms.weather.value.y > 0.4
    ) {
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
      // Resizing clears the retained scene target. Redraw the city and
      // depth together before the water-only path can reuse them.
      this.redraw = true
    }
    this.fullFrame = full && !document.hidden
    if (change || this.redraw || now - this.lastFrame > (this.slow ? 400 : 32)) {
      this.lastFrame = now
      this.uniforms.clock.value = now * 0.001
      this.sky.position.copy(this.camera.position)
      this.renderer.setRenderTarget(this.fsr.sceneTarget)
      if (change || this.redraw) {
        this.uniforms.skySeconds.value = now * 0.001
        const drawStart = this.perfEnabled ? performance.now() : 0
        this.drawCity()
        this.mark('drawCity', drawStart)
      } else {
        // The scene target retains colour and depth for a stationary
        // camera (this is what preserveDrawingBuffer used to provide).
        // Only animated, visible water needs to be shaded between
        // camera movements; it depth-tests against the retained scene.
        this.renderer.autoClear = false
        this.gpuBegin('main')
        try {
          this.renderer.render(this.waterOnly, this.camera)
        } finally {
          this.gpuEnd()
        }
        this.renderer.autoClear = true
      }
      const presentStart = this.perfEnabled ? performance.now() : 0
      this.gpuBegin('present')
      try {
        this.fsr.present(this.renderer)
      } finally {
        this.gpuEnd()
      }
      this.mark('present', presentStart)
      if (!this.frames++) this.onReady()
      if (change || this.redraw) this.overlay()
      this.city.changed = false
      this.redraw = this.dirty = false
    }
    this.mark('frame', frameStart)
    this.showPerf(now)
  }
}
