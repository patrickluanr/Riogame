import { maxBays } from './streetMask'
import { districtWalks, entries, underMuseum } from './landmarkSites'
import { prepareLandmarks, waterfront } from './landmarkRenderer'
import { CapturePlan, Mirror, Shadow, Wet } from './captures'
import { displayScale, RenderResolution } from './resolution'
import { FsrPipeline } from './fsr'
import type {
  CpuSectionTracker,
  DrawStatsTracker,
  GpuTimer,
  PerfContext,
  PerfFlags,
} from './perf'
import { ipanemaWalk, portariaWalk } from './showroom'
import { daylight, rioMoon, rioSun } from './solar'
import { pitch, stadium } from './maracana'
import { maxCourts } from './espacos'
import { InstanceVisibility, TrafficVisibility } from './instances'
import { StreetLight, rain, climates, type Weather } from './environment'
import { Pedestrians } from './pedestrians'
import { Breakables } from './breakables'
import { seaVertex, waterGrid } from './swell'
import { marinas } from './marina'
import { trimRanges, Visibility } from './visibility'
import { Forest } from './trees'
import { physical, surfaces } from './physical'
import { asset, read } from './data'
import { sharedAudio, stepInterval, type FootSurface } from './audio'
import {
  SettingsStore, reducedMotionActive, createSave, graphicsPreset, loadSave, writeSave,
  type GraphicsQuality, type GraphicsSettings, type MsaaSamples, type Settings,
} from './settings'
import { AttractorRegistry, buildAttractors, type ShopRow, type FacilityRow, type CourtRow } from './attractors'
import { reactToPlayer, clampReputation, type BarkArchetype } from './barks'
import type { StimulusEvent } from './ground'
import { details } from './details'
import * as T from 'three'
import { City } from './city'
import { Pilot } from './navigation'
import { vertex, sky, ocean, noiseMap, leafMap, scatteringTexture, scatterSunlight } from './shaders'

import { MetroView } from './metroView'
import { stations } from './metro'
const { clamp, smoothstep } = T.MathUtils
export class World {
  private metroView?: MetroView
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
    urbanProbe: { value: null as T.Texture | null },
    streetReflections: { value: 1 },
    lantern: { value: new T.Vector4() },
    nightDrive: { value: 0 },
    screenHeight: { value: 720 },
    wetVP: { value: new T.Matrix4() },
    wetMirror: { value: null as T.Texture | null },
    wetPlane: { value: -1000 },
    cut: { value: new T.Vector3() },
    bayFrames: { value: new Float32Array(8 * maxBays) },
    fieldFrames: { value: new Float32Array(8 * maxCourts) },
    cutMap: { value: null as T.Texture | null },
    meadow: { value: null as T.Texture | null },
    meadowOrigin: { value: new T.Vector2() },
    braking: { value: 0 },
    autoBody: { value: new T.Vector4(0, 0, 0, 0) },
    sunDir: { value: new T.Vector3() },
    moonDir: { value: new T.Vector3() },
    skyFill: { value: new T.Vector3() },
    groundFill: { value: new T.Vector3() },
    beamColor: { value: new T.Vector3() },
    skyTex: { value: scatteringTexture() },
    day: { value: 1 },
    warmth: { value: 0 },
    haze: { value: 1 },
    clock: { value: 0 },
    swellTime: { value: 0 },
    skiff: { value: new T.Vector4() },
    skySeconds: { value: 0 },
    noiseTex: { value: noiseMap() },
    leaves: { value: leafMap() },
    showRoads: { value: 1 },
    imagery: { value: 1 },
    actorVP: { value: new T.Matrix4() },
    sunVP: { value: new T.Matrix4() },
    shadowMapRio: { value: null as T.Texture | null },
    bias: { value: 1 },
    mirrorVP: { value: new T.Matrix4() },
    mirrorReady: { value: 0 },
    mirror: { value: null as T.Texture | null },
    shore: { value: null as T.Texture | null },
    reflecting: { value: 0 },
    // Tone grade switch: 1 on the main pass, 0 inside planar reflection
    // passes so reflected geometry is graded once by its receiving surface.
    grading: { value: 1 },
    wideRange: { value: 0 },
  }
  lighting = new StreetLight(this.uniforms)
  drops = rain(this.uniforms)
  pedestrians: Pedestrians
  breakables: Breakables
  readonly settings = new SettingsStore()
  onBark: (text: string) => void = () => {}
  reputation = 0
  private attractors = new AttractorRegistry()
  private localAttractors = new AttractorRegistry()
  private localProfiles: unknown
  private crowdDensity = 0
  // Density is sampled from the global and local registries separately
  // and cached: merging rebuilt a citywide registry (7k+ shops) on every
  // street-profile swap, a visible hitch while driving. The cache is
  // keyed by position bucket + activity context + registry version.
  private attractorVersion = 0
  private globalAttractorsLoaded = false
  private densityCache:
    | { x: number; z: number; hour: number; weather: Weather; weekend: boolean; version: number; density: number }
    | undefined
  // Timestamped, capped stimulus queue: events older than 1.5 s at
  // drain time (pause, streaming stall) are dropped, never replayed
  // at a stale position.
  private stimuli: { event: StimulusEvent; at: number }[] = []
  private pushStimulus(event: StimulusEvent) {
    this.stimuli.push({ event, at: performance.now() })
    if (this.stimuli.length > 8) this.stimuli.splice(0, this.stimuli.length - 8)
  }
  // Touch/UI horn hook (driving only, enforced in Ground): a touch
  // button calls setHorn(true/false) on press/release.
  setHorn(down: boolean) {
    this.pilot.ground.setHorn(down)
  }
  pressHorn() {
    this.pilot.ground.pressHorn()
  }
  get hornHeld() {
    return this.pilot.ground.hornHeld
  }
  private barkCounts = new Map<number, number>()
  private stepAcc = 0
  private stepSeed = 0
  private ambientAt = 0
  // Pass-by whoosh throttle: one global minimum gap plus a per-driver
  // cooldown (keyed by traffic serial) so a stream of cars on an avenue
  // does not stack whooshes into noise.
  private passByAt = 0
  private passBySerials = new Map<number, number>()
  weather: Weather = 'clear'
  wetTarget = new T.WebGLRenderTarget(480, 308)
  private captures = new CapturePlan()
  private lastDynamic = 0
  private wetCamera = new T.PerspectiveCamera()
  city = new City(this.uniforms)
  forest = new Forest(this.city)
  pilot: Pilot

  private actorCamera = new T.OrthographicCamera(-40, 40, 40, -40, 1, 601)
  private actorScene = new T.Scene()
  sunCamera = new T.OrthographicCamera(-3000, 3000, 3000, -3000, 30, 18000)
  bounce = new T.PerspectiveCamera()
  mirror = new T.WebGLRenderTarget(768, 448)
  shadow: T.WebGLRenderTarget
  shadowMat = new T.MeshBasicMaterial({ side: T.DoubleSide, colorWrite: false })
  sea: T.Mesh
  sky: T.Mesh
  time = 15.5
  readonly surveyDate = new URLSearchParams(location.search).get('date') ?? '2024-08-05'
  dirty = true
  redraw = true
  overlay = () => {}
  onReady = () => {}
  onClimateChange = () => {}
  private lastTraffic = 0
  private shadowTarget = new T.Vector3(Infinity, 0, 0)
  private shadowRadius = 0
  private lastView = new T.Matrix4()
  private last = 0
  private slow = false
  private frames = 0
  private lastFrame = 0
  private waterOnly = new T.Scene()
  // Scene matrix updates are gated (see updateMatrices): the city is
  // static between streaming swaps, so a full scene traversal per pass
  // is wasted CPU on the A54. matrixDirty forces one full update after
  // any streaming/content change; drawSeq caps it at once per frame
  // even when shadow+mirror+main all run.
  private matrixDirty = true
  private drawSeq = 0
  private matrixFullSeq = -1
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
  private readonly scaleOverride?: number
  private resolution = new RenderResolution()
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
  // Per-pass draw totals + CPU section distributions (perf.ts trackers,
  // created when the lazy chunk lands; undefined in normal play).
  // renderer.info auto-resets per render(), so each pass must be
  // snapshotted right after it runs — reading it after present would
  // report the 1-draw blit as the scene cost.
  private drawStats?: DrawStatsTracker
  private cpuSections?: CpuSectionTracker
  private recordPass(name: string) {
    if (this.perfEnabled) this.drawStats?.recordPass(name, this.renderer.info.render)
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
    const draw = this.drawStats?.snapshot()
    const hasDraw = !!draw && Object.keys(draw.passes).length > 0
    const snapshot: PerfContext & { graphics?: Record<string, unknown> } = {
      renderBuffer: [this.fsr.sceneTarget.width, this.fsr.sceneTarget.height],
      renderRatio: this.resolution.ratio,
      outputRatio: this.resolution.output,
      // Truthful present mode: at the fixed 1x (render == output) the
      // present pass is a plain blit, not FSR, whatever the pipeline's
      // enabled flag says. Mirror present()'s upscale threshold.
      fsrEnabled:
        this.fsr.enabled &&
        (this.renderer.domElement.width > this.fsr.sceneTarget.width * 1.02 ||
          this.renderer.domElement.height > this.fsr.sceneTarget.height * 1.02),
      // renderer.info describes the last (present) pass, not the scene.
      lastPassDrawCalls: this.renderer.info.render.calls,
      lastPassTriangles: this.renderer.info.render.triangles,
      drawCalls: hasDraw ? draw.drawCalls : undefined,
      triangles: hasDraw ? draw.triangles : undefined,
      passDraws: hasDraw ? draw.passes : undefined,
      cpu: Object.keys(this.perfWindow).length ? { ...this.perfWindow } : undefined,
      cpuStats: this.cpuSections?.stats(),
    }
    snapshot.graphics = {
      preset: this.graphics ? graphicsPreset(this.graphics) : undefined,
      msaa: this.fsr.sceneTarget.samples,
      msaaOverride: this.msaaOverride,
      ssao: this.graphics?.ssao,
      halfFloat: !!this.uniforms.wideRange.value,
      trimmedBuildingTriangles: this.trimmedTriangles,
      distantBuildingPackets: this.distantPackets,
      shadowQuality: this.shadowQuality,
      shadowSize: this.shadowQuality === 'off' ? 0 : this.shadow.height,
      reflectionQuality: this.reflectionQuality,
      mirrorSize: this.reflectionQuality === 'off' ? [0, 0] : [this.mirror.width, this.mirror.height],
      wetSize: this.reflectionQuality === 'off' ? [0, 0] : [this.wetTarget.width, this.wetTarget.height],
    }
    return snapshot
  }
  private perfOverlay?: HTMLDivElement
  private perfStamp = 0
  private mark(name: string, start: number) {
    if (!this.perfEnabled) return
    const ms = performance.now() - start
    this.perf[name] = (this.perf[name] ?? 0) + ms
    this.perfCounts[name] = (this.perfCounts[name] ?? 0) + 1
    this.cpuSections?.add(name, ms)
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
    const draw = this.drawStats?.snapshot()
    lines.push(
      draw && Object.keys(draw.passes).length
        ? `draws ${draw.drawCalls} tris ${draw.triangles} (` +
            Object.entries(draw.passes)
              .map(([k, v]) => `${k} ${v.calls}`)
              .join(' ') +
            ')'
        : `lastPassDraws ${this.renderer.info.render.calls} tris ${this.renderer.info.render.triangles}`,
    )
    lines.push(
      `render ${this.fsr.sceneTarget.width}x${this.fsr.sceneTarget.height} ` +
        `canvas ${this.renderer.domElement.width}x${this.renderer.domElement.height} ` +
        `fsr ${this.fsr.enabled && (this.renderer.domElement.width > this.fsr.sceneTarget.width * 1.02 || this.renderer.domElement.height > this.fsr.sceneTarget.height * 1.02) ? 'on' : 'off'}`,
    )
    lines.push(
      `gfx ${this.graphics ? graphicsPreset(this.graphics) : '?'} msaa ${this.fsr.sceneTarget.samples} ` +
        `shadow ${this.shadowQuality}/${this.shadowQuality === 'off' ? 0 : this.shadow.height} refl ${this.reflectionQuality}`,
    )
    this.perfOverlay.textContent = lines.join('\n')
    this.perf = {}
    this.perfCounts = {}
  }
  private readonly motionPreference = matchMedia('(prefers-reduced-motion: reduce)')
  private deviceRatio = 0
  // Scene renders into this pipeline's MSAA target and is presented to
  // the canvas with a 1:1 blit. The retained target replaces
  // preserveDrawingBuffer for water-only frames.
  private fsr: FsrPipeline
  // Diagnostic query switches override rendering, never stored choices.
  private readonly msaaOverride = ((): MsaaSamples | undefined => {
    const raw = new URLSearchParams(location.search).get('msaa')
    return raw === '0' ? 0 : raw === '2' ? 2 : raw === '4' ? 4 : undefined
  })()
  private graphics: Readonly<GraphicsSettings> | undefined
  private lastScale = -1
  private shadowQuality: GraphicsQuality = 'high'
  private reflectionQuality: GraphicsQuality = 'high'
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
      Math.min(r.capabilities.maxSamples, this.msaaOverride ?? this.settings.settings.graphics.msaa),
    )
    if (this.perfEnabled)
      void import('./perf').then(
        ({ CpuSectionTracker, DrawStatsTracker, GpuTimer, parsePerfParams }) => {
          this.perfFlags = parsePerfParams()
          this.gpuTimerClass = GpuTimer
          this.drawStats ??= new DrawStatsTracker()
          this.cpuSections ??= new CpuSectionTracker()
        // If the context is currently lost, the restore handler builds
        // the timer; creating one now would bind it to a dead context.
          if (!this.contextLost) this.createGpuTimer()
        },
      )
    const gl = r.getContext()
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    this.slow = !!info && /swiftshader|llvmpipe/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
    this.shadow = this.makeShadow(this.shadowWidth())
    this.actorScene.matrixWorldAutoUpdate = false
    this.actorScene.overrideMaterial = this.shadowMat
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
      vertexShader: seaVertex,
      fragmentShader: ocean,
      uniforms: this.uniforms,
    })
    this.sea = new T.Mesh(waterGrid(), seaMat)
    this.sea.frustumCulled = false
    this.sea.renderOrder = 3
    this.waterOnly.add(this.sea.clone())
    this.scene.add(this.city.root, this.sky, this.sea)
    this.scene.matrixWorldAutoUpdate = false
    this.pilot = new Pilot(this.camera, this.city, el)
    this.pedestrians = new Pedestrians(this.pilot.ground.avenue)
    this.breakables = new Breakables(this.pilot.ground.avenue)
    this.scene.add(this.lighting.lamps, this.drops, this.pedestrians.group, this.breakables.group)
    // Breakable props: Ground asks before its collision stop; a break
    // startles pedestrians (impact stimulus at the prop), plays the
    // crash/spark audio, and a downed electrical pole keeps arcing.
    this.pilot.ground.onPropImpact = (x, z, yaw, speed, plane, height, vx, vz) =>
      this.breakables.impact(x, z, yaw, speed, plane, height, vx, vz)
    this.pilot.ground.onCrash = (speed, x, z) =>
      sharedAudio.propCrash(speed, false, 0, Math.round(x + z))
    this.breakables.onBreak = (event) => {
      const g = this.pilot.ground
      const pan = clamp(
        ((event.x - g.pos.x) * Math.cos(g.yaw) + (event.z - g.pos.z) * Math.sin(g.yaw)) / 14,
        -1,
        1,
      )
      sharedAudio.propCrash(event.speed, event.electrified && event.broke, pan, Math.round(event.x + event.z))
      if (event.broke && event.kind === 'electricPole')
        sharedAudio.arcBuzz(pan, Math.round(event.x * 3 + event.z))
      this.pushStimulus({
        kind: 'impact',
        x: event.x,
        y: event.y,
        z: event.z,
        yaw: g.yaw,
        speed: event.speed,
        energy: Math.min(event.speed, event.broke ? 7 : 3),
        mode: g.mode,
      })
      this.redraw = true
    }
    this.applySettings(this.settings.settings)
    this.settings.subscribe((next) => this.applySettings(next))
    const ground0 = this.pilot.ground
    // Near misses arrive through Ground's own traffic chain into this
    // same bus; do not overwrite avenue.traffic.onNearMiss here.
    ground0.onStimulus = (event) => {
      this.pushStimulus(event)
      if (event.kind === 'horn') sharedAudio.honk('car', 2, 0, 0.35)
    }
    void this.loadAttractors()
    const params = new URLSearchParams(location.search)
    // ?ratio= is the perf A/B spelling of ?resolution= (same fixed
    // render-ratio override); a valid ?resolution= wins, an invalid
    // one (banana, empty, out of range) falls back to ?ratio= instead
    // of silently overriding the resolution settings.
    const parseRatio = (raw: string | null) => {
      if (raw === 'full') return 2
      const value = raw === null || raw.trim() === '' ? NaN : Number(raw)
      return value >= 0.5 && value <= 2 ? value : undefined
    }
    this.scaleOverride = parseRatio(params.get('resolution')) ?? parseRatio(params.get('ratio'))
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
      this.captures.invalidate()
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
      this.pilot.ground.boat.channel.shore = red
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
    if (!force && w === this.viewWidth && h === this.viewHeight && this.deviceRatio === window.devicePixelRatio)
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
    this.deviceRatio = window.devicePixelRatio
    this.configureResolution()
    this.resizeShadow()
    this.resizeReflections(w, h)
    this.dirty = this.redraw = true
  }

  private resizeReflections(w: number, h: number) {
    const refl = this.reflectionQuality
    const wetCap = refl === 'medium' ? 384 : 1280
    const wetScale = Math.min(1, wetCap / Math.max(w, h))
    const mirrorCapW = refl === 'medium' ? 512 : 1600
    const mirrorCapH = refl === 'medium' ? 360 : 1024
    const wetW = refl === 'off' ? 2 : Math.max(2, Math.round(w * wetScale))
    const wetH = refl === 'off' ? 2 : Math.max(2, Math.round(h * wetScale))
    const mirrorW = refl === 'off' ? 2 : Math.max(2, Math.min(mirrorCapW, w))
    const mirrorH = refl === 'off' ? 2 : Math.max(2, Math.min(mirrorCapH, h))
    if (this.wetTarget.width !== wetW || this.wetTarget.height !== wetH)
      this.wetTarget.setSize(wetW, wetH)
    if (this.mirror.width !== mirrorW || this.mirror.height !== mirrorH)
      this.mirror.setSize(mirrorW, mirrorH)
    this.uniforms.mirrorReady.value = 0
    this.uniforms.mirror.value = null
    this.uniforms.wetPlane.value = -1000
    this.uniforms.wetMirror.value = null
    this.captures.invalidate(Mirror | Wet)
  }

  private configureResolution() {
    const { graphics, renderScale } = this.settings.settings
    const quality = graphics.ssao === 'high' || graphics.reflectionQuality === 'high' || graphics.shadowQuality === 'high'
    const requested = this.scaleOverride ?? displayScale(this.deviceRatio, quality, renderScale)
    const maxSize = this.renderer.capabilities.maxTextureSize
    const ratio = Math.min(requested, maxSize / Math.max(this.viewWidth, this.viewHeight))
    this.resolution = new RenderResolution(ratio)
    this.resizeMainBuffer()
  }

  private mainBufferKey = ''
  private resizeMainBuffer() {
    // Render and output ratios are identical, so scene
    // target and canvas have the same pixel size and present is a blit.
    // Guard the whole operation: setDrawingBufferSize can clear/realloc
    // the default framebuffer even when called with unchanged values.
    const w = this.viewWidth || innerWidth,
      h = this.viewHeight || innerHeight
    const key = `${w}x${h}@${this.resolution.ratio}`
    if (key === this.mainBufferKey) return
    this.mainBufferKey = key
    this.renderer.setDrawingBufferSize(w, h, this.resolution.output)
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

  private applySettings(settings: Readonly<Settings>) {
    sharedAudio.setVolumes({ master: settings.masterVolume, ambience: settings.ambienceVolume, sfx: settings.sfxVolume, voice: settings.sfxVolume, flight: settings.sfxVolume })
    sharedAudio.setMuted(settings.muted)
    const ground = this.pilot?.ground
    if (ground) ground.avenue.traffic.setDensity(settings.trafficDensity, ground.pos.x, ground.pos.z)
  }

  // Pause retains the last frame. Apply graphics changes only at the next
  // rendered frame, coalescing settings edits into a single allocation.
  private applyGraphics(g: Readonly<GraphicsSettings>) {
    const prev = this.graphics
    const scale = this.settings.settings.renderScale
    const scaleChanged = scale !== this.lastScale
    if (g === prev && !scaleChanged) return
    this.lastScale = scale
    this.graphics = g
    if (!scaleChanged && prev && g.msaa === prev.msaa && g.ssao === prev.ssao && g.shadowQuality === prev.shadowQuality &&
      g.reflectionQuality === prev.reflectionQuality) return
    this.configureResolution()
    this.fsr.screenReflections = g.reflectionQuality === 'high'
    this.uniforms.streetReflections.value = g.reflectionQuality === 'high' ? 1 : 0
    const samples = Math.min(this.renderer.capabilities.maxSamples, this.msaaOverride ?? g.msaa)
    const gl = this.renderer.getContext() as WebGL2RenderingContext
    const wide = !!gl.getExtension('EXT_color_buffer_float') &&
      (!samples || Array.from(gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) as Int32Array)
        .some(count => count >= samples))
    this.uniforms.wideRange.value = Number(wide)
    this.fsr.setMsaa(samples, g.ssao, wide)
    if (g.shadowQuality !== this.shadowQuality) {
      this.shadowQuality = g.shadowQuality
      this.resizeShadow()
    }
    if (g.reflectionQuality !== this.reflectionQuality) {
      this.reflectionQuality = g.reflectionQuality
      this.resizeReflections(this.viewWidth || innerWidth, this.viewHeight || innerHeight)
    }
    this.dirty = this.redraw = true
  }

  private shadowWidth() {
    if (this.shadowQuality === 'off') return 2
    if (this.shadowQuality === 'medium') return 1024
    return this.renderer.capabilities.maxTextureSize >= 4096 ? 4096 : 2048
  }

  // Share one hardware comparison sampler between cached scenery and the
  // live street. The left square always contains the static projection.
  private makeShadow(width: number) {
    const size = width === 4096 ? 3072 : width
    const atlas = new T.WebGLRenderTarget(width, size, { format: T.RedFormat })
    atlas.depthTexture = new T.DepthTexture(width, size, T.UnsignedIntType)
    atlas.depthTexture.compareFunction = T.LessEqualCompare
    atlas.depthTexture.minFilter = atlas.depthTexture.magFilter = T.LinearFilter
    atlas.viewport.set(0, 0, size, size)
    return atlas
  }

  private resizeShadow() {
    const size = this.shadowWidth()
    if (this.shadow.width === size) return
    const old = this.shadow
    this.shadow = this.makeShadow(size)
    this.uniforms.shadowMapRio.value = null
    this.uniforms.bias.value = 0
    old.dispose()
    this.captures.invalidate(Shadow)
  }

  private async loadAttractors() {
    try {
      const [shops, spaces] = await Promise.all([read('data/lojas.bin'), read('data/espacos.bin')])
      const shopRows = JSON.parse(new TextDecoder().decode(shops)) as ShopRow[]
      const [facilities, courts] = JSON.parse(new TextDecoder().decode(spaces)) as [FacilityRow[], CourtRow[]]
      this.attractors = AttractorRegistry.build({ shops: shopRows, facilities, courts })
      this.globalAttractorsLoaded = true
      this.attractorVersion++
    } catch { /* density falls back to settings alone */ }
  }
  private refreshLocalAttractors() {
    const avenue = this.pilot.ground.avenue
    if (this.localProfiles === avenue.profiles) return
    this.localProfiles = avenue.profiles
    const controls = avenue.profiles.flatMap((strip) => strip.road.controls ?? [])
    this.localAttractors = new AttractorRegistry(buildAttractors({ controls, facilities: avenue.amenities, courts: avenue.courts }))
    this.attractorVersion++
  }
  private sampleCrowdDensity(x: number, z: number): number {
    const c = this.densityCache
    if (
      c && c.version === this.attractorVersion && c.weather === this.weather &&
      c.weekend === this.weekend && Math.abs(c.hour - this.time) < 0.25 &&
      Math.hypot(c.x - x, c.z - z) < 10
    ) return c.density
    const ctx = { hour: this.time, weather: this.weather, weekend: this.weekend }
    // Local facilities/courts duplicate the global espacos rows, so once
    // the global registry is in, only local bus stops (controls, not in
    // the global build) add anything; before that, sample local whole.
    const raw =
      this.attractors.densityAt(x, z, ctx).raw +
      this.localAttractors.densityAt(x, z, ctx, this.globalAttractorsLoaded ? ['busStop'] : undefined).raw
    const density = raw / (raw + 2.5)
    this.densityCache = { x, z, hour: this.time, weather: this.weather, weekend: this.weekend, version: this.attractorVersion, density }
    return density
  }
  get weekend() { const d = new Date(this.surveyDate + 'T12:00:00').getDay(); return d === 0 || d === 6 }
  get rainAmount() { return this.weather === 'rain' ? 1 : this.weather === 'clearing' ? 0.3 : this.weather === 'mist' ? 0.1 : 0 }
  /** Fresh installs bark in PT-BR (Rio) until a language is stored;
   *  settings.ts default is coordinated separately. */
  private barkLanguage(): 'pt' | 'en' {
    try {
      const raw = localStorage.getItem('rio.settings.v1')
      if (!raw) return 'pt'
      const parsed = JSON.parse(raw) as { settings?: { language?: unknown }; language?: unknown }
      const lang = parsed.settings?.language ?? parsed.language
      return lang === 'en' || lang === 'pt' ? lang : 'pt'
    } catch {
      return this.settings.settings.language
    }
  }
  bark(kind: 'greet' | 'insult') {
    const g = this.pilot.ground
    if (g.mode !== 'walk') return
    // Age gate: children are never insult targets — an insult lands on
    // the nearest adult/elderly instead, or on nobody. A greeting may
    // reach a child, but only as a friendly generic line (no beach/
    // promenade/vendor flavour, no coastal promotion).
    const target = this.pedestrians.nearest(g.pos.x, g.pos.z, 4, {
      excludeChildren: kind === 'insult',
    })
    if (!target) return
    const archetype: BarkArchetype =
      target.ageClass === 'child'
        ? 'generic'
        : target.archetype === 'generic' && g.avenue.coastal
          ? 'promenade'
          : target.archetype
    const count = this.barkCounts.get(target.id) ?? 0
    // Bounded: ids churn as agents respawn, so evict oldest past 128 and
    // wrap the per-ped count instead of growing either without limit.
    this.barkCounts.delete(target.id)
    this.barkCounts.set(target.id, (count + 1) % 4096)
    while (this.barkCounts.size > 128) {
      const oldest = this.barkCounts.keys().next().value
      if (oldest === undefined) break
      this.barkCounts.delete(oldest)
    }
    const reaction = reactToPlayer(
      archetype,
      kind,
      // A greeted child always answers from the friendly generic pool,
      // never the grumpy-ignore ambient pool.
      target.ageClass === 'child' ? Math.max(0, target.temperament) : target.temperament,
      target.seed,
      count,
      this.barkLanguage(),
    )
    this.reputation = clampReputation(this.reputation + reaction.reputationDelta)
    // NOTE: reaction.state ('greet'|'annoyed'|'ignore') is not consumed —
    // Pedestrians exposes no turn/stop/react API yet (nearest/obstacles/
    // update stimuli only). Wire it here when that API lands.
    const dx = target.x - g.pos.x, dz = target.z - g.pos.z
    const dist = Math.max(0.5, target.distance)
    // Right vector for yaw clockwise from north is (cos, sin) in x/z.
    const pan = clamp((dx * Math.cos(g.yaw) + dz * Math.sin(g.yaw)) / dist, -1, 1)
    sharedAudio.mumble(
      target.seed + count,
      reaction.mood === 'pleased' ? 'pleased' : reaction.mood,
      dist,
      pan,
    )
    if (this.settings.settings.subtitles) this.onBark(reaction.bark)
  }
  saveGame() {
    const g = this.pilot.ground
    if (!g.mode) return false
    const portal=g.metro&&stations[g.metro.station].access[g.metro.access]
    if(portal) return writeSave(createSave({position:{x:portal.x,y:0,z:portal.z},yaw:0,mode:'walk',timeHours:this.time,weather:this.weather}))
    try {
      return writeSave(createSave({ position: { x: g.pos.x, y: g.pos.y, z: g.pos.z }, yaw: g.yaw, mode: g.mode, timeHours: this.time, weather: this.weather }))
    } catch { return false }
  }
  get hasSave() { return !!loadSave() }
  async continueGame() {
    const save = loadSave()
    if (!save) return false
    this.setWeather(save.weather); this.setTime(save.timeHours)
    await this.pilot.ground.enter(save.mode, { ...this.pilot.view, x: save.position.x, z: save.position.z }, save.yaw)
    return true
  }
  private updateLight() {
    const u = this.uniforms
    const phase = .5 - .5 * u.moonDir.value.dot(u.sunDir.value)
    const moon = phase * smoothstep(u.moonDir.value.y, 0, .4)
    const light = daylight(u.day.value, u.warmth.value, u.weather.value.x, u.sunDir.value.y, moon)
    u.skyFill.value.fromArray(light.sky)
    u.groundFill.value.fromArray(light.bounce)
    u.beamColor.value.fromArray(light.direct)
    scatterSunlight(u.skyTex.value, u.sunDir.value.y, u.weather.value.x)
  }
  setWeather(name: Weather) {
    if (!Object.hasOwn(climates, name)) throw new Error('Unknown weather preset')
    this.weather = name
    this.uniforms.weather.value.fromArray(climates[name])
    this.updateLight()
    this.uniforms.haze.value =
      name === 'mist' ? 3.62 : name === 'rain' ? 2.51 : name === 'clearing' ? 1.14 : 1
    this.captures.invalidate(Mirror | Wet)
    this.dirty = this.redraw = true
    this.onClimateChange()
  }
  setTime(hours: number) {
    this.time = hours
    const [east, up, south] = rioSun(hours, this.surveyDate)
    this.uniforms.sunDir.value.set(east, up, south)
    this.uniforms.day.value = smoothstep(up, -0.135, 0.17)
    this.uniforms.warmth.value = 1 - smoothstep(up, 0.035, 0.535)
    this.uniforms.moonDir.value.fromArray(rioMoon(hours, this.surveyDate))
    this.updateLight()
    this.dirty = true
    this.captures.invalidate()
    this.onClimateChange()
  }
  async init() {
    const models = prepareLandmarks()
    await this.city.init()
    const start = new URLSearchParams(location.search).get('start')
    const site = [...entries, ...districtWalks].find(([slug]) => start === slug)
    const params = new URLSearchParams(location.search)
    const station=Number(params.get('station')??20)
    if (start==='metro' && stations[station]) {
      const {x,z}=stations[station].access[0]
      await this.pilot.ground.enter('walk',{...this.pilot.view,x,z},0)
    } else if (site)
      await this.pilot.ground.enter('walk', { ...this.pilot.view, x: site[2], z: site[3] }, site[4], site[5])
    else if (start === 'boat' || start === 'atlantic' || start === 'lagoon') {
      this.pilot.ground.boat.launch = start === 'atlantic' ? 1 : start === 'lagoon' ? 2 : 0
      await this.pilot.ground.enter('boat')
    }
    else if (start === 'flight' || start === 'helicopter') await this.pilot.ground.enter(start)
    else if (start === 'portaria')
      await this.pilot.ground.enter('walk', { ...this.pilot.view, ...portariaWalk }, portariaWalk.yaw, -.095)
    else if (start === 'jardim')
      await this.pilot.ground.enter('walk', { ...this.pilot.view, x: 21995.8, z: 5275.2 }, Math.PI * .5, .12)
    else if (start === 'ipanema')
      await this.pilot.ground.enter('walk', { ...this.pilot.view, ...ipanemaWalk }, ipanemaWalk.yaw)
    else if (start === 'maracana')
      await this.pilot.ground.enter('walk', { ...this.pilot.view, ...pitch }, pitch.angle + Math.PI * 0.5)
    else await this.pilot.ground.enter(location.hash === '#walk' ? 'walk' : 'drive')
    this.landmarks = waterfront(this.city.root, physical(this.uniforms, false, true), await models)
    this.city.blocks.add(stadium(this.pilot.ground.avenue.material))
    this.loadLater('details', () => details(this.city))
    this.loadLater('marinas', () => marinas(this.city, (data) => this.pilot.ground.boat.channel.index(data)))
    this.pilot.update(0.016, performance.now())
    this.city.refresh(this.camera)
    this.city.stream()
    const begin = performance.now()
    while ((this.city.cityBusy || this.city.landBusy) && performance.now() - begin < (this.slow ? 2300 : 450))
      await new Promise((res) => setTimeout(res, 24))
    if (this.pilot.ground.mode && !this.pilot.ground.flying)
      await this.pilot.ground.avenue.refresh(this.pilot.ground.pos.x, this.pilot.ground.pos.z)
    if(start==='metro' && stations[station] && params.get('street')!=='1')
      this.pilot.ground.enterMetro(station)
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
  private renderActors() {
    this.updateMatrices()
    const { actorScene: scene, actorCamera: s, shadow: atlas, pedestrians, renderer } = this
    const { car, avenue: { traffic }, flight, boat } = this.pilot.ground
    const center = this.camera.position
    s.position.copy(center).addScaledVector(this.uniforms.sunDir.value, 300)
    s.up.set(0, 0, -1)
    s.lookAt(center)
    s.updateMatrixWorld()
    const size = atlas.width - atlas.height
    const texel = (2 * s.right) / size
    const view = s.matrixWorldInverse.elements
    s.translateX(view[12] - Math.round(view[12] / texel) * texel)
    s.translateY(view[13] - Math.round(view[13] / texel) * texel)
    s.updateMatrixWorld()
    this.uniforms.actorVP.value.multiplyMatrices(s.projectionMatrix, s.matrixWorldInverse)

    // Borrow world transforms for a single draw without reparenting. Omit
    // transparent contact decals and keep the animated pedestrian vertex pose.
    const list = scene.children
    list.push(car.group)
    if (flight.model?.plane.visible) list.push(flight.model.plane)
    if (boat.mesh?.visible) list.push(boat.mesh)
    if (traffic.root.visible) {
      this.frustum.setFromProjectionMatrix(this.uniforms.actorVP.value)
      this.movingCars.prepare(traffic.sunCasters, this.frustum)
      for (const m of traffic.sunCasters) if (m.count) list.push(m)
    }
    atlas.viewport.set(atlas.height, 0, size, size)
    atlas.scissor.copy(atlas.viewport)
    atlas.scissorTest = true
    try {
      renderer.setRenderTarget(atlas)
      pedestrians.withSunCasters(list, () => renderer.render(scene, s))
      this.recordPass('shadow')
    } finally {
      this.movingCars.restore()
      list.length = 0
      atlas.scissorTest = false
      atlas.viewport.set(0, 0, atlas.height, atlas.height)
    }
  }

  private renderShadow() {
    this.instances.restore()
    this.updateMatrices()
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
    const texel = (radius * 2) / this.shadow.height
    const anchor = new T.Vector3().applyMatrix4(s.matrixWorldInverse)
    s.translateX(anchor.x - Math.round(anchor.x / texel) * texel)
    s.translateY(anchor.y - Math.round(anchor.y / texel) * texel)
    s.updateMatrixWorld()
    this.uniforms.sunVP.value.multiplyMatrices(s.projectionMatrix, s.matrixWorldInverse)
    this.uniforms.bias.value = Math.min((radius * 2) / this.shadow.height, 5.5)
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
    const boat = this.pilot.ground.boat
    if (boat.mesh?.visible) animated.push(boat.mesh)
    if (boat.wake?.mesh.visible) animated.push(boat.wake.mesh)
    animated.forEach((obj) => (obj.visible = false))
    for (const obj of trees.children)
      if (obj instanceof T.InstancedMesh && obj.material === nursery.mat) obj.material = nursery.shadow
    scene.overrideMaterial = this.shadowMat
    r.setRenderTarget(this.shadow)
    this.cullBounds(s)
    this.gpuBegin('shadow')
    try {
      r.render(scene, s)
    } finally {
      this.gpuEnd()
      this.recordPass('shadow')
      this.restoreBounds()
      scene.overrideMaterial = null
      for (const obj of trees.children)
        if (obj instanceof T.InstancedMesh && obj.material === nursery.shadow) obj.material = nursery.mat
      animated.forEach((obj) => (obj.visible = true))
      car.visible = showCar
      traffic.visible = visible
      this.forest.group.visible = showForest
      this.sky.visible = this.sea.visible = true
    }
    this.shadowTarget.copy(target)
    this.shadowRadius = radius
  }
  private reflection() {
    // The instanced street layers are hidden here. Leave the main view's
    // packed transforms intact instead of unpacking and uploading them twice.
    this.updateMatrices()
    const { scene, renderer: r, camera: cam, bounce: b } = this
    b.copy(cam)
    b.position.y *= -1
    const look = cam.getWorldDirection(new T.Vector3())
    look.y *= -1
    b.lookAt(look.add(b.position))
    b.updateMatrixWorld()
    this.uniforms.mirrorVP.value.multiplyMatrices(b.projectionMatrix, b.matrixWorldInverse)
    const skyPosition = this.sky.position.clone()
    this.sky.position.copy(b.position)
    this.sky.updateMatrixWorld()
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
    // The high setting captures the surveyed skyline. Keep low bands out
    // of the sea pass and use the simplified facade shading behind ripples.
    this.city.blocks.visible = prev && this.reflectionQuality === 'high'
    // The street surface, player and people are entirely above the water
    // plane and occluded from below by terrain. Keep boats and coastline.
    const av = this.pilot.ground.avenue
    const hide: T.Object3D[] = [
      av.root,
      av.cityDetail,
      av.trees,
      av.traffic.root,
      this.pedestrians.group,
      this.pilot.ground.car.group,
      this.lighting.lamps,
    ].filter((o) => o.visible)
    const trail = this.pilot.ground.boat.wake?.mesh
    if (trail?.visible) hide.push(trail)
    hide.forEach((o) => (o.visible = false))
    this.cullBounds(b)
    this.gpuBegin('mirror')
    try {
      r.render(scene, b)
    } finally {
      this.gpuEnd()
      this.recordPass('mirror')
      this.restoreBounds()
      hide.forEach((o) => (o.visible = true))
      this.sky.position.copy(skyPosition)
      this.sky.updateMatrixWorld()
      this.drops.visible = rain
      this.city.blocks.visible = prev
      this.forest.group.visible = prevForest
      this.city.active.forEach((c, i) => (c.surface.geometry = backup[i]))
      this.sea.visible = true
      this.uniforms.reflecting.value = 0
      this.uniforms.grading.value = 1
    }
    this.uniforms.mirror.value = this.mirror.texture
    this.uniforms.mirrorReady.value = 1
  }
  // A dedicated, low-cost reflection of nearby geometry across the local road.
  // Projective lookup preserves parallax when the chase camera moves.
  private wetReflection() {
    this.instances.restore()
    this.updateMatrices()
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
    this.sky.updateMatrixWorld()
    u.grading.value = 0
    this.cullBounds(b)
    this.gpuBegin('wet')
    try {
      r.render(scene, b)
    } finally {
      this.gpuEnd()
      this.recordPass('wet')
      this.restoreBounds()
      u.grading.value = 1
      this.sky.scale.setScalar(1)
      this.sky.position.copy(skyZ)
      this.sky.updateMatrixWorld()
      hidden.forEach((o) => (o.visible = true))
    }
    u.wetMirror.value = this.wetTarget.texture
    u.wetPlane.value = plane
  }
  private movingCars = new TrafficVisibility()
  private instances = new InstanceVisibility()
  private occlusion = new Visibility()
  private frustum = new T.Frustum()
  private vp = new T.Matrix4()
  // Cached list of city objects carrying userData.bounds, with flat
  // centre/extents + min/max, so drawCity does not traverseVisible the
  // whole city (closure + userData lookup per object) every frame.
  // Rebuilt on streaming changes and periodically; a stale entry can
  // only toggle a detached/invisible object or miss culling a new one
  // for a few frames — never change what is drawn.
  private boundsCache: {
    o: T.Object3D
    spans?: Int32Array
    band?: number
    cx: number; cy: number; cz: number
    ex: number; ey: number; ez: number
    minX: number; minY: number; minZ: number
    maxX: number; maxY: number; maxZ: number
  }[] = []
  private boundsAge = Infinity
  private hidden: T.Object3D[] = []
  private trimmed: T.BufferGeometry[] = []
  private trimmedTriangles = 0
  private distantPackets = 0
  private rebuildBounds() {
    this.boundsCache.length = 0
    this.city.root.traverse((o) => {
      const b = o.userData.bounds as T.Box3 | undefined
      if (!b) return
      this.boundsCache.push({
        o,
        spans: o.userData.spans,
        band: o.userData.band,
        cx: (b.min.x + b.max.x) / 2, cy: (b.min.y + b.max.y) / 2, cz: (b.min.z + b.max.z) / 2,
        ex: (b.max.x - b.min.x) / 2, ey: (b.max.y - b.min.y) / 2, ez: (b.max.z - b.min.z) / 2,
        minX: b.min.x, minY: b.min.y, minZ: b.min.z,
        maxX: b.max.x, maxY: b.max.y, maxZ: b.max.z,
      })
    })
    this.boundsAge = 0
  }
  // Full scene matrix update only after streaming/content changes
  // (city.changed/dirty, at most once per frame); otherwise update
  // just the subtrees that actually move: sky (follows camera), the
  // player car + wheels, breakable copies, and the Cessna + control
  // surfaces. Everything else is world-baked static geometry whose
  // matrixWorld was set by the last full update. Camera matrices are
  // maintained by ground/flight updateMatrixWorld() calls.
  private updateMatrices() {
    if ((this.matrixDirty || this.city.changed || this.dirty) && this.matrixFullSeq !== this.drawSeq) {
      this.matrixFullSeq = this.drawSeq
      this.matrixDirty = false
      this.scene.updateMatrixWorld()
      this.boundsAge = Infinity
      return
    }
    this.sky.updateMatrixWorld()
    this.pilot.ground.car.group.updateMatrixWorld()
    this.breakables.group.updateMatrixWorld()
    this.pilot.ground.flight.model?.plane.updateMatrixWorld()
  }
  private cullBounds(cam: T.Camera, main = false) {
    this.frustum.setFromProjectionMatrix(
      this.vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
    )
    if (this.boundsAge > 240) this.rebuildBounds()
    if (main) this.boundsAge++
    const planes = this.frustum.planes,
      occluding = main && this.occlusion.active,
      hidden = this.hidden
    hidden.length = 0
    // Bounding spheres are a poor fit for long streets and low, broad tiles.
    // Auxiliary passes use their own frustum. Only the main eye may use wall occlusion.
    const sea = cam === this.bounce
    if (main) this.trimmedTriangles = this.distantPackets = 0
    for (const e of this.boundsCache) {
      if (!e.o.visible || (e.band !== undefined && !this.city.blocks.visible)) continue
      if (sea && e.band !== undefined && e.band < 32) {
        e.o.visible = false
        hidden.push(e.o)
        continue
      }
      let outside = false
      for (let i = 0; i < 6; i++) {
        const p = planes[i],
          nx = p.normal.x, ny = p.normal.y, nz = p.normal.z
        if (
          nx * e.cx + ny * e.cy + nz * e.cz + p.constant <
          -(Math.abs(nx) * e.ex + Math.abs(ny) * e.ey + Math.abs(nz) * e.ez)
        ) {
          outside = true
          break
        }
      }
      if (
        outside ||
        (occluding && this.occlusion.hidesBox(e.minX, e.minY, e.minZ, e.maxX, e.maxY, e.maxZ))
      ) {
        e.o.visible = false
        hidden.push(e.o)
      } else if (e.spans) {
        const g = (e.o as T.Mesh).geometry
        if (trimRanges(e.spans, g.drawRange, this.frustum, occluding ? this.occlusion : undefined)) {
          this.trimmed.push(g)
          if (main) this.trimmedTriangles += (g.index!.count - g.drawRange.count) / 3
        } else {
          if (main) this.trimmedTriangles += g.index!.count / 3
          e.o.visible = false
          hidden.push(e.o)
        }
      }
      if (e.band !== undefined && e.o.visible && cam !== this.sunCamera) {
        // Every point in this box is past the shader's 800 m detail fade.
        // Re-evaluate for each camera, including the wet-road reflection.
        const dx = Math.max(0, Math.abs(cam.position.x - e.cx) - e.ex)
        const dy = Math.max(0, Math.abs(cam.position.y - e.cy) - e.ey)
        const dz = Math.max(0, Math.abs(cam.position.z - e.cz) - e.ez)
        const far = sea || dx * dx + dy * dy + dz * dz > 801 * 801
        const mesh = e.o as T.Mesh
        mesh.material = far ? this.city.distantMat : this.city.surveyMat
        if (main && far) this.distantPackets++
      }
    }
  }
  private restoreBounds() {
    for (const g of this.trimmed) g.setDrawRange(0, Infinity)
    this.trimmed.length = 0
    for (const o of this.hidden) o.visible = true
    this.hidden.length = 0
  }
  private drawCity() {
    const cam = this.camera
    this.updateMatrices()
    this.occlusion.prepare(
      cam.position,
      this.pilot.ground.avenue,
      !!this.pilot.ground.mode && !this.pilot.ground.flying && this.city.blocks.visible,
    )
    this.cullBounds(cam, true)
    const a = this.pilot.ground.avenue
    this.instances.prepare([a.trees, a.root], this.frustum, this.occlusion)
    if (a.ready && a.trees.visible && a.root.visible) a.grass.prepare(cam.position, this.frustum)
    if (a.traffic.root.visible) this.movingCars.prepare(a.traffic.sunCasters, this.frustum, this.occlusion)
    this.gpuBegin('main')
    try {
      this.renderer.render(this.scene, cam)
    } finally {
      a.grass.mesh.visible = a.grass.blades.visible = false
      this.movingCars.restore()
      this.gpuEnd()
      this.recordPass('main')
      // Instances stay packed for the next main pass; restore() runs
      // before shadow/mirror/wet, which must see the full set.
      this.restoreBounds()
    }
  }
  private landmarks?: ReturnType<typeof waterfront>
  private draw = (now: number) => {
    this.drawSeq++
    if (this.perfEnabled) this.drawStats?.beginFrame()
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
    // Only advance the displaced surface on full frames. A retained
    // water-only pass must test against the exact same wave depth.
    if (!this.pilot.paused && this.pilot.ground.boating) this.uniforms.swellTime.value += dt
    this.pilot.update(dt, now)
    this.mark('pilot', frameStart)
    if (this.pilot.paused && this.frames) {
      this.pilot.ground.setHorn(false)
      this.stimuli.length = 0
      this.resolution.reset()
      this.fsr.shutter.reset()
      // Drop partial perf accumulators so the first post-pause average
      // is not skewed by pilot marks gathered while paused.
      this.perf = {}
      this.perfCounts = {}
      this.perfStamp = now
      return
    }
    this.applyGraphics(this.settings.settings.graphics)
    for (const tick of this.ticks) {
      tick(dt)
      this.redraw = true
    }
    const rider=this.pilot.ground
    if (rider.metro) {
      this.metroView ??= new MetroView()
      this.metroView.render(this.renderer,rider.metro,rider.yaw,rider.pitch,dt,this.time)
      if (!this.frames++) this.onReady()
      this.fsr.shutter.reset()
      this.redraw=this.dirty=true
      return
    }
    if (this.metroView) {
      this.metroView.dispose()
      this.metroView=undefined
      this.lastView.elements.fill(NaN)
    }
    const moved = !this.lastView.equals(this.camera.matrixWorld)
    const prior = this.lastView.elements
    const jump = moved && Math.hypot(
      this.camera.position.x - prior[12],
      this.camera.position.y - prior[13],
      this.camera.position.z - prior[14],
    ) > 120
    const cityStart = this.perfEnabled ? performance.now() : 0
    if (moved || this.dirty) {
      this.city.refresh(this.camera)
      this.lastView.copy(this.camera.matrixWorld)
    }
    this.city.stream()
    this.mark('cityStream', cityStart)
    const pos = this.camera.position
    this.landmarks?.(pos.x, pos.z, dt)
    const ground = this.pilot.ground
    if (this.uniforms.braking.value !== +ground.brake) {
      this.uniforms.braking.value = +ground.brake
      this.redraw = true
    }
    const car = ground.car.group
    this.uniforms.skiff.value.set(ground.pos.x, ground.pos.z, ground.yaw, ground.boating ? 1 + Math.abs(ground.speed) : 0)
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
    // Resolve the camera level, so an open road above a tunnel stays wet.
    const under = ground.mode && !ground.flying &&
      ground.avenue.ready && ground.avenue.hasTunnels
        ? ground.avenue.locate(pos.x, pos.z, false, ground.pos.y)
        : undefined
    const sheltered = under?.nearest?.road.kind === -1 && under.off <= 0
    this.drops.visible = this.weather === 'rain' && relative < 1450 && !sheltered && !underMuseum(pos.x, pos.y, pos.z)
    if (!(ground.mode && ground.avenue.ready)) this.pedestrians.group.visible = false
    if (moved || this.city.changed || this.dirty || now - this.lastDynamic > (this.slow ? 380 : 32)) {
      const dtDyn = Math.min(0.12, (now - this.lastDynamic) * 0.001)
      if (ground.mode && ground.avenue.ready) {
        this.refreshLocalAttractors()
        this.crowdDensity = this.sampleCrowdDensity(x, z)
        const sample = { density: this.crowdDensity }
        const state = ground.playerState
        const fresh = this.stimuli.filter((e) => now - e.at < 1500).map((e) => e.event)
        this.stimuli = []
        const horn = fresh.findLast((e) => e.kind === 'horn')
        const crash = fresh.findLast((e) => e.kind === 'impact')
        const nearMiss = fresh.findLast((e) => e.kind === 'near-miss')
        const pedContext = {
          hour: this.time, rain: this.rainAmount, weekend: this.weekend,
          density: clamp(this.settings.settings.pedestrianDensity * (0.5 + sample.density), 0, 2),
          playerSpeed: state.speed, playerYaw: state.yaw, driving: state.driving,
          horn: horn ? { x: horn.x, z: horn.z } : undefined,
          // Energy capped again here: flee radius = 10 + 2*energy in
          // pedestrians, so 7 keeps reactions within ~24 m.
          crash: crash ? { x: crash.x, z: crash.z, energy: Math.min(crash.energy, 7) } : undefined,
          // Near miss = small-radius startle, NOT the crash/flee channel:
          // routine traffic brushing past must not scatter the crowd.
          startle: nearMiss ? { x: nearMiss.x, z: nearMiss.z, radius: 6 } : undefined,
        }
        if (this.pedestrians.update(dtDyn, x, z, pedContext)) this.redraw = true
        if (this.breakables.update(dtDyn, x, z)) this.redraw = true
        // Publish post-tick positions (reused array/entries) so traffic
        // yields to crossing pedestrians in this same frame.
        ground.avenue.traffic.setPedestrians(this.pedestrians.obstacles())
        if (now - this.ambientAt > 250) {
          this.ambientAt = now
          sharedAudio.updateAmbient({
            active: !!ground.mode && !ground.flying, hour: this.time, rain: this.rainAmount,
            traffic: clamp(ground.avenue.traffic.agents.length / 16, 0, 1),
            waterfront: ground.boating || ground.avenue.coastal ? 0.8 : 0.1, crowd: this.crowdDensity,
          })
        }
        // Traffic pass-by whoosh: nearest fast agent closing on the
        // player, throttled globally and per driver. Relative speed
        // drives pitch/gain; pan sweeps from the side it approaches on.
        if (!ground.flying && now - this.passByAt > 1100) {
          let best: { serial: number; dist: number; rel: number; lateral: number; oncoming: boolean } | undefined
          for (const a of ground.avenue.traffic.agents) {
            if (now - (this.passBySerials.get(a.serial) ?? -Infinity) < 6000) continue
            const dx = a.x - x, dz = a.z - z
            const dist = Math.hypot(dx, dz)
            if (dist < 3 || dist > 16) continue
            const avx = Math.sin(a.yaw) * a.speed, avz = -Math.cos(a.yaw) * a.speed
            const rvx = avx - state.vx, rvz = avz - state.vz
            const rel = Math.hypot(rvx, rvz)
            const closing = -(dx * rvx + dz * rvz) / dist
            if (rel < 6 || closing < 3) continue
            if (!best || dist < best.dist)
              best = {
                serial: a.serial, dist, rel,
                lateral: dx * Math.cos(state.yaw) + dz * Math.sin(state.yaw),
                oncoming: avx * Math.sin(state.yaw) - avz * Math.cos(state.yaw) < 0,
              }
          }
          if (best) {
            this.passByAt = now
            this.passBySerials.set(best.serial, now)
            if (this.passBySerials.size > 64)
              for (const [serial, at] of this.passBySerials)
                if (now - at > 6000) this.passBySerials.delete(serial)
            const side = clamp(best.lateral / 10, -1, 1)
            sharedAudio.passBy(
              best.rel,
              Math.max(2.5, Math.min(best.dist, Math.abs(best.lateral) + 2)),
              side * 0.7,
              best.oncoming ? -side * 0.5 : side * 0.7,
            )
          }
        }
        if (ground.mode === 'walk' && state.speed > 0.3) {
          this.stepAcc += dtDyn
          const interval = stepInterval(state.speed)
          if (this.stepAcc >= interval) {
            this.stepAcc = 0
            const code = ground.avenue.locate(x, z, false).nearest?.road.surface ?? 0
            const surface: FootSurface = (['unspecified','concrete','paving_stones','sett','unpaved'] as const)[code] ?? 'unspecified'
            sharedAudio.footstep(surface, state.speed, this.stepSeed++ % 2 ? 0.25 : -0.25, 1, this.stepSeed)
          }
        } else this.stepAcc = 0
      } else {
        ground.avenue.traffic.setPedestrians([])
        if (now - this.ambientAt > 250) {
          this.ambientAt = now
          sharedAudio.updateAmbient({ active: false, hour: this.time, rain: this.rainAmount, traffic: 0, waterfront: 0, crowd: 0 })
        }
      }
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
    const v = this.pilot.view
    const sun = this.shadowQuality !== 'off' && !this.perfFlags.noShadow &&
      env.sunDir.value.y > 0 && env.weather.value.x < .999
    const reflections = this.reflectionQuality !== 'off'
    const mirror = reflections && !this.perfFlags.noMirror
    const wet = reflections && !sheltered && !this.perfFlags.noWet &&
      !!ground.mode && !ground.flying && ground.avenue.ready && env.weather.value.y > .4
    const passes = this.captures.next({
      now,
      moved,
      jump,
      streamed: this.city.changed || this.dirty,
      animated: this.redraw,
      sun,
      // Shadow recapture cadence by tier: lower tiers tolerate more
      // drift before paying the caster pass again (High = historical).
      shadowMoved:
        Math.hypot(v.x - this.shadowTarget.x, v.z - this.shadowTarget.z) >
          this.shadowRadius *
            (this.shadowQuality === 'medium' ? .24 : .15) ||
        Math.abs(clamp(v.distance * 1.08, 240, 6600) - this.shadowRadius) > this.shadowRadius * .3,
      mirror,
      // Reflection cadence by tier, scaling the historical intervals.
      mirrorInterval:
        (ground.boating ? 85 : ground.flying || !ground.mode ? 160 : ground.avenue.coastal ? 650 : 5500) *
        (this.reflectionQuality === 'medium' ? 1.8 : 1),
      wet,
      // Wet capture uses the slow cadence below High.
      slow: this.slow || this.reflectionQuality === 'medium',
    })
    // Reflections, the dome and street shading must agree on the time
    // even on the first frame after a pause or a jump.
    if (now * .001 - env.skySeconds.value > (this.slow ? .6 : .125)) this.redraw = true
    if (passes || change || this.redraw) {
      if (!ground.boating) env.swellTime.value += Math.min(.15, now*.001-env.skySeconds.value)
      const seconds = now * .001
      env.skySeconds.value = env.clock.value = seconds
    }
    if (!sun) {
      env.bias.value = 0
      env.shadowMapRio.value = null
    }
    if (!mirror) {
      env.mirrorReady.value = 0
      env.mirror.value = null
    }
    if (!wet) {
      env.wetPlane.value = -1000
      env.wetMirror.value = null
    }
    if (passes) {
      this.redraw = true
      if (passes & Shadow) {
        this.renderShadow()
        env.shadowMapRio.value = this.shadow.depthTexture
      }
      if (passes & Mirror) this.reflection()
      if (passes & Wet) this.wetReflection()
    }
    if (change || this.redraw || now - this.lastFrame > (this.slow ? 400 : 32)) {
      this.lastFrame = now
      this.uniforms.clock.value = now * 0.001
      this.sky.position.copy(this.camera.position)
      if ((change || this.redraw) && sun && this.shadow.width === 4096) this.renderActors()
      this.renderer.setRenderTarget(this.fsr.sceneTarget)
      if (change || this.redraw) {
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
          this.recordPass('main')
        }
        this.renderer.autoClear = true
      }
      const presentStart = this.perfEnabled ? performance.now() : 0
      this.gpuBegin('present')
      try {
        const prefs = this.settings.settings
        if (this.fsr.sceneTarget.depthTexture && prefs.motionBlur > 0 && !reducedMotionActive(prefs, this.motionPreference.matches)) {
          const shutter = this.fsr.shutter
          shutter.begin(this.camera, now, prefs.motionBlur)
          shutter.trackGroup(ground.car.group)
          shutter.trackGroup(ground.flight.model?.plane)
          shutter.trackGroup(ground.boat.mesh)
          ground.avenue.traffic.trackMotion(shutter)
        } else this.fsr.releaseMotion()
        this.fsr.present(this.renderer, this.camera, sun && !sheltered ? env : undefined)
      } finally {
        this.gpuEnd()
        this.recordPass('present')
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
