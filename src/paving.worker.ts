import { drivewayCuts } from './frontages'
import { bakeLight } from './streetLight'
import { footways } from './utilities'
import { workerMask } from './streetMask'
import { decks, profile } from './decks'
import { roadbed } from './roadbed'
import { fetchJson, file, elevation } from './data'
import { type Segment, type Road, Roads, zone, bound } from './roads'
import { type Grade, type Strip, gradeAt } from './surface'
import { fitSidewalks, pave } from './paving'
import { Streetscape, type CellRef } from './streetscape'
import { cutWells } from './metroCuts'
import { packets, buffers } from './packets'

// Device-class cache cap: low-core / low-memory devices retain fewer
// decoded land tiles; desktop cap unchanged.
const constrained =
  typeof navigator !== 'undefined' &&
  ((navigator.hardwareConcurrency || 8) <= 4 ||
    ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4)
const cacheCap = constrained ? 10 : 16
const cache = new Map<number, Int16Array>()
const cachePending = new Map<number, Promise<Int16Array>>()
// Catalogue promises reset on reject so the next build retries instead of
// one transient failure disabling the worker for the session.
const retryable = <T>(load: () => Promise<T>) => {
  let pending: Promise<T> | undefined
  return () =>
    (pending ??= load().catch((error) => {
      pending = undefined
      throw error
    }))
}
const land = retryable(() => fetchJson<Record<string, number>>('data/region.json'))
// Keep the sampling lattice fixed in projected meters. A 4x4 patch at a
// remote bridge end uses exactly the same filter as the street-height grid.
async function prepare(x: number, z: number, n = 195) {
  const extent = (n - 1) * 5,
    margin = Math.floor((n - 1) / 2) * 5,
    left = Math.floor(x / 5) * 5 - margin,
    top = Math.floor(z / 5) * 5 - margin
  const region = await land()
  const cells = new Set([
    zone(left, top),
    zone(left + extent, top),
    zone(left, top + extent),
    zone(left + extent, top + extent),
  ])
  await Promise.all(
    [...cells].map(async (k) => {
      if (!region[k]) return
      const current = cache.get(k)
      if (current) {
        cache.delete(k)
        cache.set(k, current)
        return
      }
      let loading = cachePending.get(k)
      if (!loading) {
        loading = elevation(file('land', k), 401).finally(() => cachePending.delete(k))
        cachePending.set(k, loading)
      }
      cache.set(k, await loading)
    }),
  )
  const raw = new Float32Array(n * n)
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const u = left + i * 5,
        v = top + j * 5
      const h = cache.get(zone(u, v))
      if (h)
        raw[i + j * n] = 0.25 * Math.max(0, h[((u + 40000) % 2000) / 5 + (((v + 24000) % 2000) / 5) * 401])
    }
  const grade: Grade = { x: left, z: top, n, values: raw.slice() }
  for (let j = 1; j < n - 1; j++)
    for (let i = 1; i < n - 1; i++) {
      const k = j * n + i
      const average =
        (raw[k] * 4 +
          2 * (raw[k + 1] + raw[k - 1] + raw[k - n] + raw[k + n]) +
          raw[k - n - 1] +
          raw[k - n + 1] +
          raw[k + n - 1] +
          raw[k + n + 1]) /
        16
      grade.values[k] = Math.max(0.08, bound(average, raw[k] - 0.8, raw[k] + 0.8) + 0.058)
    }
  return grade
}
type Portals = Record<number, [number, number, boolean, boolean]>
const mouths = retryable(() => fetchJson<Portals>('data/portals.json'))
type Profile = { total: number; start: number; end: number } | ReturnType<typeof profile>
async function deckProfiles(local: Segment[], g: Grade) {
  const [catalog, tunnels] = await Promise.all([decks(), mouths()])
  const paths = new Set<Road>(),
    anchors = new Map<string, number>()
  for (const s of local) if (s.road.kind === 1 || (s.road.kind < 0 && s.road.tier > 0)) paths.add(s.road)
  async function height(x: number, z: number) {
    if (x >= g.x + 5 && z >= g.z + 5 && x < g.x + 5 * (g.n - 2) && z < g.z + 5 * (g.n - 2))
      return gradeAt(g, x, z)
    const id = x + ',' + z
    let value = anchors.get(id)
    if (value === undefined) {
      value = gradeAt(await prepare(x, z, 4), x, z)
      anchors.set(id, value)
    }
    return value
  }
  const profiles = new Map<number, Profile>()
  for (const r of paths) {
    if (r.kind === 1 && catalog[r.id]) {
      const line = profile(r, catalog[r.id])
      r.layer = line.layer
      r.joinStart = !line.first
      r.joinEnd = !line.last
      r.portals = [line.at(0), line.at(line.total)]
      profiles.set(r.id, line)
      continue
    }
    const v = r.points
    let total = 0
    for (let j = 2; j < v.length; j += 2) total += Math.hypot(v[j] - v[j - 2], v[j + 1] - v[j - 1])
    if (r.kind === -1 && tunnels[r.id]) {
      const [start, end, a, b] = tunnels[r.id]
      r.joinStart = !a
      r.joinEnd = !b
      r.portals = [start, end]
      profiles.set(r.id, { total, start, end })
      continue
    }
    const start = await height(v[0], v[1]),
      end = await height(v[v.length - 2], v[v.length - 1])
    r.portals = [start, end]
    profiles.set(r.id, { total, start, end })
  }
  return profiles
}
const deck = (s: Segment, profile?: Profile) => {
  const n = Math.max(1, Math.ceil(s.length / 5)),
    heights = []
  if (profile) {
    for (let i = 0; i <= n; i++) {
      const station = s.offset + (s.length * i) / n
      if ('at' in profile) heights.push(profile.at(station))
      else {
        const { start, end, total } = profile
        // Portals already encode the sampled grade. A sinusoidal dip per
        // split way added up to eleven percent slope at each internal join.
        const t = bound(station / Math.max(0.001, total), 0, 1)
        heights.push(start + (end - start) * t)
      }
    }
  }
  return { ...s, heights }
}

const streets = new Streetscape(),
  roads = new Roads()
streets.terrain = (x, z) => {
  const values = cache.get(zone(x, z))
  if (!values) return 0
  const u = ((x + 40000) % 2000) / 5,
    v = ((z + 24000) % 2000) / 5
  const i = Math.floor(u),
    j = Math.floor(v),
    k = i + 401 * j,
    dx = u - i,
    dz = v - j
  return Math.max(
    0,
    0.25 *
      ((values[k] * (1 - dx) + values[k + 1] * dx) * (1 - dz) +
        (values[k + 401] * (1 - dx) + values[k + 402] * dx) * dz),
  )
}
async function build(x: number, z: number, cells: CellRef[]) {
  const [g, local, map] = await Promise.all([
    prepare(x, z),
    roads.local(x, z, 384),
    streets.prepare(cells, x, z),
  ])
  footways(local.segments, map.survey, x, z)
  const bridges = await deckProfiles(local.segments, g)
  const raw = roadbed(g, local.segments)
  const segments: Strip[] = local.segments
    .filter((s) => s.road.kind >= 0 || s.road.tier > 0)
    .map((s) => deck(s, bridges.get(s.road.id)))
  fitSidewalks(segments, map.obstacles, g, raw)
  if (map.frontages) drivewayCuts(segments, map.frontages.drive.near(x, z))
  const pavement = pave(segments, local.items, g, raw, map.survey.crossings)
  const geo = packets(cutWells(pavement, x - 250, z - 250, 500), 104)
  const scene = streets.build(x, z, segments, local.items, g, pavement, map)
  // A full area of raised DTM posts cannot contain near sea-level water.
  const coastal = g.values.some((h) => h < 0.25)
  while (cache.size > cacheCap) cache.delete(cache.keys().next().value!)
  const bitmap = workerMask(x, z, segments, pavement.cuts, scene.courts, scene.lots, scene.bays)
  const light = bakeLight(x, z, g, scene)
  return { g, segments, geo, scene, light, coastal, bitmap, cuts: bitmap ? new Float32Array(0) : pavement.cuts }
}
export type RoadTile = Awaited<ReturnType<typeof build>>
self.onmessage = async ({ data }: { data: { x: number; z: number; cells: CellRef[] } }) => {
  try {
    const tile = await build(data.x, data.z, data.cells)
    self.postMessage(tile, {
      transfer: [
        ...buffers(tile.geo),
        ...buffers(tile.scene.props),
        tile.scene.cover.pixels.buffer,
        ...tile.scene.propParts.map((part) => part.faces.buffer),
        ...buffers(tile.scene.facades),
        tile.light.positions.buffer,
        tile.light.temperature.buffer,
        tile.light.pixels.buffer,
        tile.light.probe.buffer,
        tile.g.values.buffer,
        tile.cuts.buffer,
        ...(tile.bitmap ? [tile.bitmap] : []),
      ],
    })
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
