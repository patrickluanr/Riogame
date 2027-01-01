import * as T from 'three'
import { Kit, Materials, release } from './metroArt'
import { Metro, doorOpen, sectionAt, trainOffset, lineAt } from './metro'
import { trainModel, displays } from './metroTrain'
import { rightOfWay, stationModel } from './metroStation'
import { read, retryable } from './data'
import { sharedAudio } from './audio'

type Envelopes = number[][][]
const scenery = retryable(
  async (): Promise<Envelopes> => JSON.parse(new TextDecoder().decode(await read('data/metroScenery.bin'))),
)
function skyline(m: Materials, rows: number[][], origin: number) {
  const b = new Kit(m)
  let lo = 0,
    hi = rows.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (rows[mid][0] < origin - 224) lo = mid + 1
    else hi = mid
  }
  for (let i = lo; i < rows.length && rows[i][0] < origin + 224; i++) {
    const [at, x, h, w, d] = rows[i],
      z = origin - at
    b.box(x, h * 0.5 - 5, z, w, h + 2, d, [0xbaa998, 0xc3b9aa, 0xa98a78, 0xe5d5bc][i % 4])
    if (Math.abs(x) < 115)
      for (let y = -1.9; y < h - 5; y += 3.1)
        b.box(x - Math.sign(x) * w * 0.5, y, z, 0.07, 0.94, d * 0.78, 0x465057)
  }
  return b.build()
}

export class MetroView {
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(70, 1, 0.036, 310)
  private m = new Materials()
  private station = -1
  private platform?: T.Group
  private corridor?: T.Group
  private exterior?: T.Group
  private trackOrigin = NaN
  private service = -1
  private survey?: Envelopes
  private trains = [1, -1].map((side) => ({ side, ...trainModel(this.m, side), labels: new T.Group(), key: '' }))
  private lamp = new T.PointLight(0xfff1dc, 5, 8, 1.5)
  private hemi = new T.HemisphereLight(0xeef5ff, 0xaea093, 1.64)
  private event = 0
  private elapsed = 0
  private step = 0
  private lastZ = 68
  constructor() {
    void scenery()
      .then((data) => {
        this.survey = data
      })
      .catch(() => {})
    const sun = new T.DirectionalLight(0xfff5e7, 1.26)
    sun.position.set(-4, 9, 5)
    const rim = new T.DirectionalLight(0xcce8ff, 0.8)
    rim.position.set(1, 3, -3)
    this.scene.add(this.hemi, sun, rim, this.lamp, ...this.trains.map((t) => t.root))
  }
  render(r: T.WebGLRenderer, state: Metro, yaw: number, pitch: number, dt: number, hour: number) {
    const { trip, onboard, x, z, y } = state
    const d = trip?.distance ?? 0,
      side = onboard?.side ?? 1
    const remaining = trip ? trip.track.length - d : 0
    const approaching = !!trip && remaining < d
    const station = approaching ? trip.to : state.station
    const offset = side * (approaching ? -remaining : d)
    this.elapsed += dt
    if (station !== this.station) {
      this.station = station
      if (this.platform) release(this.platform)
      this.platform = stationModel(this.m, station)
      this.scene.add(this.platform)
      this.m.pruneSigns(this.scene)
    }
    if (this.platform) {
      this.platform.position.z = offset
      this.platform.visible = Math.abs(offset) < 205
    }
    const { service, chainage } = state
    const open = sectionAt(service, chainage) > 0
    const origin = Math.round(chainage / 65.28) * 65.28
    if (!this.corridor || origin !== this.trackOrigin || service !== this.service) {
      this.trackOrigin = origin
      this.service = service
      if (this.corridor) release(this.corridor)
      if (this.exterior) release(this.exterior)
      this.exterior = undefined
      this.corridor = rightOfWay(this.m, service, origin)
      this.scene.add(this.corridor)
    }
    if (this.survey && !this.exterior) {
      this.exterior = skyline(this.m, this.survey[service], origin)
      this.scene.add(this.exterior)
    }
    this.corridor.position.z = chainage - origin
    if (this.exterior) this.exterior.position.z = chainage - origin
    const day = Math.max(0, Math.min(1, Math.min(hour - 5.5, 19.2 - hour)))
    const darkness = Math.min(1, Math.max(0, (Math.abs(offset) - 65) / 35))
    const haze = new T.Color(open ? 0x152436 : 0x111923)
    if (open) haze.lerp(new T.Color(0xb1d4de), day)
    else haze.multiplyScalar(1 - 0.8 * darkness)
    this.scene.background = haze
    this.scene.fog = new T.FogExp2(haze, open ? 0.006 : 0.012 + 0.026 * darkness)
    this.hemi.intensity = open ? 1.27 + day : 0.88 + 0.84 * (1 - darkness)
    let approachingSpeed = 0
    for (const model of this.trains) {
      const t = state.trains.find((v) => v.side === model.side)
      model.root.visible = !!t && t.service >= 0 && (!trip || onboard === t)
      if (!model.root.visible || !t) continue
      const key = t.service + '-' + lineAt(t.service, state.station, t.side)
      if (key !== model.key) {
        release(model.labels)
        model.labels = displays(this.m, state.station, t.service, t.side)
        model.root.add(model.labels)
        model.key = key
      }
      const relative = onboard === t ? 0 : trainOffset(t.clock, t.side)
      model.root.position.z = relative
      const gap = trip ? 0 : doorOpen(t.clock)
      for (const [j, leaf] of model.doors.entries()) leaf.position.z = (j ? 1 : -1) * gap * 0.79
      if (Math.abs(relative) < 86)
        approachingSpeed = Math.max(approachingSpeed, Math.sqrt(Math.abs(relative)) * 0.8)
    }
    const speed = state.speed / 20,
      sway = speed * 0.017 * Math.sin(this.elapsed * 5.11)
    const cam = this.camera
    const aspect = r.domElement.width / r.domElement.height
    if (cam.aspect !== aspect) {
      cam.aspect = aspect
      cam.fov = aspect < 1 ? 83 : 69
      cam.updateProjectionMatrix()
    }
    cam.position.set(x + sway, y + 1.665 + 0.011 * speed * Math.sin(d * 0.41), z)
    cam.rotation.set(-pitch, -yaw, sway * 0.16, 'YXZ')
    this.lamp.position.set(x, y + (onboard ? 2.11 : 2.96), z - 0.44)
    this.lamp.intensity = onboard ? 2.2 : 6
    sharedAudio.rail(Math.max(approachingSpeed, state.speed), state.event !== this.event)
    this.event = state.event
    this.step += Math.abs(z - this.lastZ)
    this.lastZ = z
    if (this.step > 0.83) {
      sharedAudio.footstep('concrete', 2.6, 0, 0.46)
      this.step = 0
    }
    r.setRenderTarget(null)
    r.render(this.scene, cam)
  }
  dispose() {
    this.station = -1
    sharedAudio.rail(-1, false)
    for (const node of [...this.scene.children]) if (node instanceof T.Group) release(node)
    this.m.dispose()
  }
}
