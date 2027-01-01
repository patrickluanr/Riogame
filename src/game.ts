import proj4 from 'proj4'
import type { Weather } from './environment'
import type { World } from './world'
import { zone, laneFrame } from './roads'

// The browser API is also usable by a game system imported into the Vite build.
const utm = proj4('+proj=utm +zone=23 +south +ellps=GRS80 +units=m +no_defs', 'WGS84')
export function toWorld(latitude: number, longitude: number) {
  const [e, n] = utm.inverse([longitude, latitude])
  return { x: e - 660000, z: 7464000 - n }
}
export function toGeographic(x: number, z: number) {
  const [longitude, latitude] = utm.forward([x + 660000, 7464000 - z])
  return { latitude, longitude }
}
export function game(world: World) {
  const ground = world.pilot.ground,
    streets = ground.avenue
  const local = (x: number, z: number) =>
    streets.ready && Math.hypot(streets.center.x - x, streets.center.y - z) < 230
  return {
    scene: world.scene,
    camera: world.camera,
    renderer: world.renderer,
    toWorld,
    toGeographic,
    get ready() {
      return world.city.ready
    },
    get player() {
      const { x, y, z } = ground.pos
      return {
        mode: ground.mode,
        metro: ground.metro ? {
          station: ground.metro.station, next: ground.metro.next,
          aboard: !!ground.metro.onboard, metres: ground.metro.trip?.distance ?? 0,
        } : undefined,
        x,
        y,
        z,
        yaw: ground.yaw,
        speed: ground.speed,
        gear: ground.gear,
        camera: ground.boating ? (ground.boat.helm ? 'helm' : 'chase') : ground.flying
          ? ground.flight.view
          : ground.driving
            ? ground.hood
              ? 'hood'
              : 'chase'
            : ground.mode || 'loading',
        street: ground.street,
        boat: ground.boating ? { roll: ground.boat.hull.roll, pitch: ground.boat.hull.pitch, drift: ground.boat.hull.drift } : undefined,
        flight: ground.flying
          ? {
              state: ground.flight.state,
              agl: ground.flight.agl,
              vspeed: ground.flight.vspeed,
              throttle: ground.flight.throttle,
              bank: ground.flight.bank,
              pitch: ground.flight.pitch,
              stall: ground.flight.stall,
              health: ground.flight.health,
              warning: ground.flight.warning,
            }
          : undefined,
        loaded: ground.flying || ground.boating ? world.city.ready : local(x, z),
      }
    },
    async enter(mode: 'walk' | 'drive' | 'flight' | 'helicopter' | 'boat', latitude?: number, longitude?: number) {
      if (
        (latitude !== undefined || longitude !== undefined) &&
        !(Number.isFinite(latitude) && Number.isFinite(longitude))
      )
        throw new RangeError('Coordinates must be finite latitude and longitude')
      if (!world.city.ready) throw new Error('Map is loading')
      const target =
        latitude !== undefined && longitude !== undefined
          ? { ...world.pilot.view, ...toWorld(latitude, longitude) }
          : undefined
      if (target && (Math.abs(target.x) >= 40000 || Math.abs(target.z) >= 24000))
        throw new RangeError('Outside the map')
      await ground.enter(mode, target)
    },
    setWeather(weather: Weather) {
      world.setWeather(weather)
    },
    setTime(hours: number) {
      if (!Number.isFinite(hours) || hours < 5 || hours > 20)
        throw new RangeError('Solar time must be between 5 and 20')
      world.setTime(hours)
    },
    terrain(x: number, z: number) {
      return { height: world.city.ground(x, z), fine: !!world.city.cells.get(zone(x, z))?.data }
    },
    surface(x: number, z: number, driving = false, reference?: number) {
      if (!local(x, z)) return null
      const s = streets.locate(x, z, driving, reference)
      return {
        height: s.ground,
        offset: s.off,
        name: s.name,
        id: s.nearest?.road.id,
        lanes: s.nearest?.road.lanes,
        speedLimitKmh: s.nearest?.road.speedLimit,
        surface: ['unspecified', 'concrete', 'paving_stones', 'sett', 'unpaved'][
          s.nearest?.road.surface ?? 0
        ],
        mappedSidewalks: ['unspecified', 'right', 'left', 'both', 'none_or_separate'][
          s.nearest?.road.walks ?? 0
        ],
        bridge: s.nearest?.road.kind === 1,
        tunnel: s.nearest?.road.kind === -1,
      }
    },
    lanes(x: number, z: number, reference?: number) {
      if (!local(x, z)) return null
      const road = streets.locate(x, z, true, reference)
      const s = road.nearest
      if (!s || road.off > 0.05) return null
      const frame = laneFrame(s, x, z)
      return {
        ...frame,
        lanes: frame.lanes.map((lane) => ({
          ...lane,
          y: streets.locate(lane.x, lane.z, true, road.ground).ground,
        })),
      }
    },
    blocked(x: number, z: number, radius = 0.3, reference?: number) {
      if (!local(x, z)) return null
      if (reference !== undefined) {
        const deck = streets.locate(x, z, true, reference)
        if (deck.nearest?.road.kind)
          return deck.off > -radius || streets.traffic.blocked(x, z, radius, reference)
      }
      return streets.blocked(x, z, radius) || streets.traffic.blocked(x, z, radius, reference)
    },
    get pedestrians() {
      return { ...world.pedestrians.telemetry, reputation: world.reputation }
    },
    get breakables() {
      return world.breakables.telemetry
    },
    // Frozen copy: external mutation must not desync audio/storage/UI.
    get settings() {
      const settings = world.settings.settings
      return Object.freeze({ ...settings, graphics: Object.freeze({ ...settings.graphics }) })
    },
    tick(fn: (dt: number) => void) {
      world.ticks.add(fn)
      return () => world.ticks.delete(fn)
    },
    invalidate() {
      world.dirty = true
    },
  }
}
declare global {
  interface Window {
    world: World
    rio: ReturnType<typeof game>
  }
}
