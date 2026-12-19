// Pure breakable-prop math: impact thresholds, topple animation curves and
// spark/debris parameters for street furniture the player can knock over
// (electrical poles, lamp/signal/sign posts, hydrants, benches, bins,
// bollards, shelters, planters, cones, mailboxes, bike racks, fences,
// kiosks, gym bars, phone booths and newspaper boxes). Zero imports and
// no unseeded randomness, so the renderer in
// breakables.ts, Node tests and any worker all agree on the same numbers:
// the same impact always breaks (or spares) the same prop the same way.
//
// Units are SI throughout (metres, seconds, m/s). Yaw follows the project
// convention: clockwise from north, dx = sin(yaw), dz = -cos(yaw).

export type BreakableKind =
  | 'electricPole'
  | 'lampPost'
  | 'signalPost'
  | 'signPost'
  | 'hydrant'
  | 'bench'
  | 'trashBin'
  | 'bollard'
  | 'busShelter'
  | 'planter'
  | 'trafficCone'
  | 'mailbox'
  | 'bikeRack'
  | 'fence'
  | 'kiosk'
  | 'gymBar'
  | 'phoneBooth'
  | 'newspaperBox'

export const BREAKABLE_KINDS: readonly BreakableKind[] = [
  'electricPole',
  'lampPost',
  'signalPost',
  'signPost',
  'hydrant',
  'bench',
  'trashBin',
  'bollard',
  'busShelter',
  'planter',
  'trafficCone',
  'mailbox',
  'bikeRack',
  'fence',
  'kiosk',
  'gymBar',
  'phoneBooth',
  'newspaperBox',
]

/** How a broken prop ends up: tall things topple, small things crumple in
 * place or get launched a short way by the impact. */
export type FallMode = 'topple' | 'crumple' | 'launch'

export interface BreakableSpec {
  /** Overall height in metres (drives topple duration and rest pose). */
  height: number
  /** Collision radius in metres around the prop's base axis. */
  radius: number
  /** Normal-impact speed (m/s) at which the prop breaks outright. Below
   * this it may bend (see bendSpeed) or just scrape. */
  breakSpeed: number
  /** Normal-impact speed (m/s) at which the prop visibly bends/leans and
   * takes lasting damage without breaking yet. */
  bendSpeed: number
  /** Rough mass in kg; only used to scale debris energy, not simulated. */
  mass: number
  /** Whether breaking it can throw electrical sparks. */
  electrified: boolean
  fall: FallMode
  /** Final lean from vertical in radians once settled (topple ~ lying). */
  restAngle: number
  /** Seconds before a broken prop is repaired/replaced (respawn). */
  repairSeconds: number
}

// Thresholds are gameplay-tuned, not structural engineering: a kerb-speed
// nudge (~1-2 m/s) should scrape, a careless street speed (~5-8 m/s)
// should take out light furniture, and a concrete electrical pole should
// need a committed hit. Heights mirror furniture.ts (lamp 8.4 m, signal
// 5.35 m) so the fall reads correctly against the drawn geometry.
export const BREAKABLE_SPECS: Record<BreakableKind, BreakableSpec> = {
  electricPole: {
    height: 10.5, radius: 0.22, breakSpeed: 9.5, bendSpeed: 5.5,
    mass: 420, electrified: true, fall: 'topple', restAngle: 1.48,
    repairSeconds: 180,
  },
  lampPost: {
    height: 8.4, radius: 0.16, breakSpeed: 7.0, bendSpeed: 4.0,
    mass: 140, electrified: true, fall: 'topple', restAngle: 1.50,
    repairSeconds: 150,
  },
  signalPost: {
    height: 5.35, radius: 0.16, breakSpeed: 6.5, bendSpeed: 3.8,
    mass: 120, electrified: true, fall: 'topple', restAngle: 1.50,
    repairSeconds: 150,
  },
  signPost: {
    height: 3.1, radius: 0.09, breakSpeed: 4.5, bendSpeed: 2.6,
    mass: 28, electrified: false, fall: 'topple', restAngle: 1.52,
    repairSeconds: 120,
  },
  hydrant: {
    height: 0.75, radius: 0.24, breakSpeed: 5.5, bendSpeed: 3.2,
    mass: 55, electrified: false, fall: 'launch', restAngle: 1.45,
    repairSeconds: 120,
  },
  bench: {
    height: 0.85, radius: 0.55, breakSpeed: 4.0, bendSpeed: 2.2,
    mass: 45, electrified: false, fall: 'crumple', restAngle: 0.9,
    repairSeconds: 90,
  },
  trashBin: {
    height: 0.95, radius: 0.32, breakSpeed: 2.8, bendSpeed: 1.5,
    mass: 18, electrified: false, fall: 'launch', restAngle: 1.52,
    repairSeconds: 60,
  },
  bollard: {
    height: 0.9, radius: 0.11, breakSpeed: 6.0, bendSpeed: 3.5,
    mass: 35, electrified: false, fall: 'crumple', restAngle: 1.35,
    repairSeconds: 120,
  },
  // Larger street structures: wide footprints (radius is the collision
  // circle around the base centre, so the integrator should register
  // these from their body/box data, not a single pole circle). Shelters
  // and kiosks are lit/wired, so a break pops sparks but never arcs like
  // a downed electrical pole. They crumple rather than topple as one
  // rigid body: glass/panel structures fold at the impact corner.
  busShelter: {
    height: 2.5, radius: 1.2, breakSpeed: 7.0, bendSpeed: 4.0,
    mass: 320, electrified: true, fall: 'crumple', restAngle: 1.05,
    repairSeconds: 180,
  },
  planter: {
    height: 0.6, radius: 0.45, breakSpeed: 3.5, bendSpeed: 2.0,
    mass: 90, electrified: false, fall: 'crumple', restAngle: 0.7,
    repairSeconds: 90,
  },
  // A cone is meant to be clipped: it launches at a nudge and is back
  // (replaced) quickly. Lightest and weakest prop in the set.
  trafficCone: {
    height: 0.75, radius: 0.18, breakSpeed: 1.2, bendSpeed: 0.7,
    mass: 3, electrified: false, fall: 'launch', restAngle: 1.52,
    repairSeconds: 45,
  },
  mailbox: {
    height: 1.1, radius: 0.3, breakSpeed: 4.5, bendSpeed: 2.6,
    mass: 40, electrified: false, fall: 'crumple', restAngle: 1.2,
    repairSeconds: 120,
  },
  bikeRack: {
    height: 0.8, radius: 0.6, breakSpeed: 5.0, bendSpeed: 3.0,
    mass: 35, electrified: false, fall: 'crumple', restAngle: 0.95,
    repairSeconds: 120,
  },
  // One fence panel/segment, not a whole fence run: the integrator
  // should register per segment so a hit opens a gap, not a street.
  fence: {
    height: 1.2, radius: 0.8, breakSpeed: 4.0, bendSpeed: 2.4,
    mass: 60, electrified: false, fall: 'crumple', restAngle: 1.1,
    repairSeconds: 120,
  },
  kiosk: {
    height: 2.6, radius: 1.1, breakSpeed: 8.0, bendSpeed: 5.0,
    mass: 600, electrified: true, fall: 'crumple', restAngle: 0.95,
    repairSeconds: 240,
  },
  // Outdoor gym bar frame (espacos fitness equipment): a rigid frame
  // that topples as one piece once its feet tear out.
  gymBar: {
    height: 2.4, radius: 0.7, breakSpeed: 6.5, bendSpeed: 3.8,
    mass: 80, electrified: false, fall: 'topple', restAngle: 1.48,
    repairSeconds: 150,
  },
  // Orelhão phone booth: fibreglass hood on a post, topples whole.
  // Phone line is low-voltage, so no sparks.
  phoneBooth: {
    height: 2.2, radius: 0.35, breakSpeed: 5.5, bendSpeed: 3.2,
    mass: 70, electrified: false, fall: 'topple', restAngle: 1.5,
    repairSeconds: 150,
  },
  newspaperBox: {
    height: 1.0, radius: 0.35, breakSpeed: 3.8, bendSpeed: 2.2,
    mass: 45, electrified: false, fall: 'launch', restAngle: 1.45,
    repairSeconds: 90,
  },
}

const GRAVITY = 9.81

const finite = (value: number, fallback = 0) =>
  Number.isFinite(value) ? value : fallback

const clamp = (value: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, value))

export const breakableSpec = (kind: BreakableKind): BreakableSpec =>
  BREAKABLE_SPECS[kind] ?? BREAKABLE_SPECS.signPost

export type ImpactOutcome = 'none' | 'scrape' | 'bend' | 'break'

export interface ImpactResult {
  outcome: ImpactOutcome
  /** Impact speed resolved along the prop's surface normal, m/s. */
  normalSpeed: number
  /** normalSpeed / breakSpeed; >= 1 breaks. */
  ratio: number
  /** Lasting damage added by this hit, 0..1 (1 = broken). */
  damage: number
}

/**
 * Classify a vehicle/prop impact. `speed` is the impactor's speed and
 * `normalFactor` the fraction of it directed into the prop (1 = head-on,
 * 0 = pure graze); pass the cosine between velocity and the contact
 * normal. `priorDamage` (0..1) lowers the effective threshold: a pole
 * already bent by an earlier hit breaks easier. Grazes never break,
 * however fast, because the normal component stays small.
 */
export function impactSeverity(
  kind: BreakableKind,
  speed: number,
  normalFactor = 1,
  priorDamage = 0,
): ImpactResult {
  const spec = breakableSpec(kind)
  const normalSpeed = Math.abs(finite(speed)) * clamp(Math.abs(finite(normalFactor)), 0, 1)
  const prior = clamp(finite(priorDamage), 0, 1)
  // A pre-damaged prop keeps at least 45% of its strength so repeated
  // feather taps cannot whittle a pole down to nothing.
  const effectiveBreak = spec.breakSpeed * (1 - 0.55 * prior)
  const ratio = effectiveBreak > 0 ? normalSpeed / effectiveBreak : 0
  if (normalSpeed < 0.35) return { outcome: 'none', normalSpeed, ratio, damage: 0 }
  if (ratio >= 1) return { outcome: 'break', normalSpeed, ratio, damage: 1 }
  if (normalSpeed >= spec.bendSpeed * (1 - 0.55 * prior)) {
    // Bend damage grows quadratically toward the break point.
    return { outcome: 'bend', normalSpeed, ratio, damage: clamp(0.25 + 0.6 * ratio * ratio, 0, 0.95) }
  }
  return { outcome: 'scrape', normalSpeed, ratio, damage: clamp(0.08 * ratio, 0, 0.2) }
}

/** Accumulate damage from successive hits; broken once it reaches 1. */
export function applyDamage(
  priorDamage: number,
  hit: ImpactResult,
): { damage: number; broken: boolean } {
  const damage = clamp(finite(priorDamage) + clamp(finite(hit?.damage), 0, 1), 0, 1)
  return { damage, broken: damage >= 1 || hit?.outcome === 'break' }
}

/**
 * Yaw the prop falls toward: the impactor's travel direction, so a pole
 * hit by a northbound car falls north. Falls back to `fallbackYaw` for a
 * stationary/degenerate impact vector.
 */
export function fallDirection(vx: number, vz: number, fallbackYaw = 0): number {
  const x = finite(vx)
  const z = finite(vz)
  if (Math.hypot(x, z) < 1e-6) return finite(fallbackYaw)
  return Math.atan2(x, -z)
}

/**
 * Seconds for a prop of this height to topple from vertical to its rest
 * angle. Modelled as a rigid rod pivoting at the base: taller props fall
 * slower (duration ~ sqrt(height)), which is why a sign post snaps down
 * quickly while an electrical pole takes a long, ominous second-plus.
 */
export function fallDuration(kind: BreakableKind): number {
  const spec = breakableSpec(kind)
  if (spec.fall === 'crumple') return 0.45
  if (spec.fall === 'launch') return 0.6
  // Rod-pivot fall time scale sqrt(2L / (3g)), stretched by the constant
  // for the slow start from near-vertical equilibrium.
  return clamp(2.6 * Math.sqrt((2 * spec.height) / (3 * GRAVITY)), 0.5, 2.4)
}

export interface FallState {
  /** Lean from vertical in radians at this instant. */
  angle: number
  /** Angular velocity in rad/s (sign: still falling positive). */
  angularVelocity: number
  /** True once the prop has hit the ground and settled. */
  settled: boolean
}

/**
 * Topple curve at `elapsed` seconds after breaking. Starts slow (the prop
 * hesitates at vertical), accelerates under gravity, strikes the ground
 * at fallDuration, then bounces once with a decaying shudder. Pure and
 * monotonic before impact, so scrubbing/replaying is stable.
 */
export function fallStateAt(kind: BreakableKind, elapsed: number): FallState {
  const spec = breakableSpec(kind)
  const t = Math.max(0, finite(elapsed))
  const duration = fallDuration(kind)
  if (t < duration) {
    // Ease-in power curve approximating inverted-pendulum acceleration.
    const u = t / duration
    const eased = u * u * (0.65 + 0.35 * u)
    const derivative = (2 * u * 0.65 + 3 * u * u * 0.35) / duration
    return {
      angle: spec.restAngle * eased,
      angularVelocity: spec.restAngle * derivative,
      settled: false,
    }
  }
  const sinceHit = t - duration
  // One decaying bounce: angle lifts off rest and settles back.
  const bounce = 0.045 * Math.exp(-4.5 * sinceHit) * Math.sin(14 * sinceHit)
  const settled = sinceHit > 1.2
  return {
    angle: settled ? spec.restAngle : spec.restAngle - Math.abs(bounce),
    angularVelocity: settled ? 0 : -0.045 * Math.exp(-4.5 * sinceHit) * 14 * Math.cos(14 * sinceHit),
    settled,
  }
}

/** Deterministic 0..1 hash from an integer seed (stable across runs). */
export function seededUnit(seed: number, salt = 0): number {
  let h = (Math.floor(finite(seed)) | 0) ^ Math.imul(Math.floor(finite(salt)) | 0, 0x9e3779b1)
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b)
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

export interface SparkParams {
  /** Particle count; 0 means no sparks for this hit. */
  count: number
  /** Initial particle speed in m/s. */
  speed: number
  /** Particle lifetime in seconds. */
  life: number
  /** Cone half-angle in radians around the fall direction. */
  spread: number
  /** Seconds the downed line keeps arcing intermittently (0 = none). */
  arcSeconds: number
}

/**
 * Spark burst for a breaking prop. Only electrified kinds spark, and only
 * on a real break; count/speed scale with impact ratio and jitter by seed
 * so two poles hit identically do not spark in lockstep. A downed
 * electrical pole keeps arcing for a few seconds; lamps/signals just pop.
 */
export function sparkParams(
  kind: BreakableKind,
  ratio: number,
  seed = 0,
): SparkParams {
  const spec = breakableSpec(kind)
  const r = finite(ratio)
  if (!spec.electrified || r < 1) {
    return { count: 0, speed: 0, life: 0, spread: 0, arcSeconds: 0 }
  }
  const energy = clamp(r, 1, 2.5)
  const jitter = 0.75 + 0.5 * seededUnit(seed, 7)
  return {
    count: Math.round(clamp(26 * energy * jitter, 12, 90)),
    speed: clamp(3.2 * energy * jitter, 2, 9),
    life: clamp(0.35 + 0.25 * energy, 0.3, 1.1),
    spread: 0.9,
    arcSeconds: kind === 'electricPole' ? clamp(2.5 + 3 * seededUnit(seed, 11), 0, 6) : 0,
  }
}

export interface DebrisParams {
  /** Chunk count for the break burst. */
  count: number
  /** Launch speed in m/s for launched/crumpled props (0 for topples). */
  launchSpeed: number
  /** How far a launched prop travels before resting, metres. */
  travel: number
}

/** Debris/launch parameters scaled by impact ratio and prop mass. */
export function debrisParams(kind: BreakableKind, ratio: number, seed = 0): DebrisParams {
  const spec = breakableSpec(kind)
  const r = clamp(finite(ratio), 0, 2.5)
  if (r < 1) return { count: 0, launchSpeed: 0, travel: 0 }
  const jitter = 0.8 + 0.4 * seededUnit(seed, 13)
  const launchSpeed =
    spec.fall === 'launch' ? clamp((2.2 * r * jitter * 30) / (30 + spec.mass * 0.4), 0.5, 7) : 0
  return {
    count: Math.round(clamp(6 + 10 * r * jitter, 4, 36)),
    launchSpeed,
    travel: launchSpeed > 0 ? clamp((launchSpeed * launchSpeed) / (2 * 4.5), 0.2, 6) : 0,
  }
}

/** Lean angle (radians) a bent-but-standing prop keeps after a bend hit. */
export function bendAngle(kind: BreakableKind, damage: number): number {
  const spec = breakableSpec(kind)
  if (spec.fall !== 'topple') return 0.12 * clamp(finite(damage), 0, 1)
  return clamp(0.22 * clamp(finite(damage), 0, 1), 0, 0.22)
}
