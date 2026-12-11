import { downFloor, handlingStacks, movementPatches, noPatches, patchCap, patchEffects, patchIds, type Patch, type PatchCounts } from '../../content/patches/pilot'
import { groundTuningKeys, pilotRigs, rigDash, rigMovement, type GroundTuning, type Rig, type RigTuning } from '../../content/rigs/pilot'
import { pilotWeapons, type PilotWeapon, type WeaponDefinition } from '../../content/weapons/pilot'
import type { pilotDash } from '../../content/combat/pilot'
import { pilotMovement } from '../movement/pilot'
import { applyRoleProfile, type Pilot } from './combatant'
import { operatorMotor, type SubmittedImpulse } from './components'

/**
 * A pilot's patches (docs/city-trial-spec.md, C3). The counts live on the pilot, so snapshots and replay carry them,
 * and every effect is read from them: the rig's mechanic, dash and jets (Lift, Thrust and Turn, `patchedRig`), the
 * body (Weight), running and sliding (Stride), blade reach (Edge), outgoing melee push (Weight) and the gun (Drone).
 * Only a pilot gets the effects; the Titan ignores them. A count above the rig's cap counts as the cap.
 */

/** The counts that take effect: each kind clamped to the rig's cap. A Titan has none. */
export function effectivePatches(entity: Pilot): PatchCounts {
  const counts = noPatches()
  if (entity.role !== 'pilot') return counts
  for (const id of patchIds) counts[id] = Math.min(entity.patches[id], patchCap(entity.rig.id, id))
  return counts
}

const effective = (entity: Pilot, patch: Patch) =>
  entity.role === 'pilot' ? Math.min(entity.patches[patch], patchCap(entity.rig.id, patch)) : 0

/** The movement kinds: Lift, Thrust and Turn read through the rig, and Stride works the same on every rig. */
export type MovementPatches = Pick<PatchCounts, 'lift' | 'thrust' | 'turn'> & { stride?: number }

/** A rig with its movement patches applied: its mechanic, its dash, the jets it flies on and how it runs. */
export interface PatchedRig {
  /** The rig's tuning, or nothing with no rig. */
  tuning?: RigTuning
  dash: typeof pilotDash
  rocket: typeof pilotMovement.rocket
  ground: GroundTuning
}

function groundOf(profile: typeof pilotMovement): GroundTuning {
  return Object.fromEntries(groundTuningKeys.map(key => [key, profile[key]])) as GroundTuning
}

const patchedRigs = new WeakMap<typeof pilotMovement, Map<string, PatchedRig>>()

/**
 * Lift, Thrust and Turn applied to the rig's mechanic (`movementPatches`), over a base motor profile. Each mechanic
 * the rig has reads them; a rig with none, or no rig, reads them as the standard jets. Stride then applies to the
 * running, sliding and grounded dash of any rig. The same object for the same rig and counts.
 */
export function patchedRig(rig: Rig | undefined, counts: MovementPatches, base = pilotMovement): PatchedRig {
  const { thrust } = counts
  const lift = handlingStacks(counts.lift)
  const turn = handlingStacks(counts.turn)
  const stride = handlingStacks(counts.stride ?? 0)
  let byKey = patchedRigs.get(base)
  if (!byKey) patchedRigs.set(base, byKey = new Map())
  const key = [rig ?? '', lift, thrust, turn, stride].join('/')
  let result = byKey.get(key)
  if (result) return result
  const tuning = rig ? pilotRigs[rig] : undefined
  const profile = rigMovement(rig, base)
  const rocket = profile.rocket
  const dash = rigDash(rig)
  if (!lift && !thrust && !turn && !stride) {
    byKey.set(key, result = { tuning, dash, rocket, ground: groundOf(profile) })
    return result
  }
  const patchedRocket = { ...rocket }
  const patchedDash = { ...dash }
  const ground = groundOf(profile)
  const patched = tuning && { ...tuning }
  const { glide, hoverHold, burst, tether, skate } = tuning ?? {}
  const m = movementPatches
  if (!glide && !hoverHold && !burst && !tether && !skate) {
    const { standard } = m
    const acceleration = 1 + thrust * standard.thrust.acceleration
    const speed = 1 + thrust * standard.thrust.topSpeed
    const turning = 1 + turn * standard.turn.turnRate
    Object.assign(patchedRocket, {
      capacity: rocket.capacity * (1 + lift * standard.lift.capacity),
      acceleration: rocket.acceleration * acceleration, rampAcceleration: rocket.rampAcceleration * acceleration,
      rampSpeed: rocket.rampSpeed * speed, softSpeed: rocket.softSpeed * speed, maxSpeed: rocket.maxSpeed * speed,
      airTurnRate: rocket.airTurnRate * turning,
      fastTurnRate: rocket.fastTurnRate * (1 + turn * standard.turn.fastTurnRate),
      fastLateral: Math.min(Math.max(rocket.fastLateral, standard.turn.maximumFastLateral), rocket.fastLateral + turn * standard.turn.fastLateral),
    })
  }
  if (patched && glide) {
    const g = m.glide
    patched.glide = { ...glide,
      gravity: glide.gravity * Math.max(g.lift.minimumGravity, 1 - lift * g.lift.gravity),
      minimumSpeed: Math.max(g.lift.speedFloor, glide.minimumSpeed - lift * g.lift.minimumSpeed),
      diveGain: glide.diveGain + thrust * g.thrust.diveGain,
      turnRate: glide.turnRate + turn * g.turn.turnRate,
      drag: glide.drag * Math.max(g.turn.minimumDrag, 1 - turn * g.turn.drag) }
    const speed = 1 + thrust * g.thrust.topSpeed
    patchedRocket.softSpeed *= speed
    patchedRocket.maxSpeed *= speed
  }
  if (patched && hoverHold) {
    const h = m.hoverHold
    patched.hoverHold = { ...hoverHold,
      seconds: hoverHold.seconds + lift * h.lift.seconds,
      store: Math.min(h.thrust.maximumStore, hoverHold.store + thrust * h.thrust.store) }
    patchedDash.fuelFraction *= Math.max(h.lift.minimumDashFuel, 1 - lift * h.lift.dashFuel)
    patchedDash.burstSpeed += thrust * h.thrust.burstSpeed
    patchedDash.rearmTicks = Math.max(Math.min(h.turn.minimumRearmTicks, dash.rearmTicks),
      dash.rearmTicks - Math.round(turn * h.turn.rearmTicks))
    patchedRocket.airTurnRate *= 1 + turn * h.turn.turnRate
  }
  if (patched && burst) {
    const b = m.burst
    patched.burst = { ...burst,
      charge: burst.charge * Math.max(b.lift.minimumCharge, 1 - lift * b.lift.charge),
      maximumSpeed: burst.maximumSpeed + thrust * b.thrust.maximumSpeed }
    patchedRocket.fastTurnRate += turn * b.turn.fastTurnRate
  }
  if (patched && tether) {
    const t = m.tether
    patched.tether = { ...tether,
      range: tether.range + lift * t.lift.range, duration: tether.duration + lift * t.lift.duration,
      reel: tether.reel + thrust * t.thrust.reel, slingshot: tether.slingshot + thrust * t.thrust.slingshot,
      terrainReach: turn * t.turn.terrainReach, terrainCone: Math.max(0, turn * t.turn.terrainCone) }
  }
  if (patched && skate) {
    const k = m.skate
    patched.skate = { ...skate,
      bleed: skate.bleed * Math.max(k.lift.minimum, 1 - lift * k.lift.bleed),
      turnRate: skate.turnRate + turn * k.turn.turnRate }
    ground.slideFriction *= Math.max(k.lift.minimum, 1 - lift * k.lift.slideFriction)
    ground.runSpeed += thrust * k.thrust.runSpeed
    patchedDash.groundSpeed += thrust * k.thrust.dashSpeed
    ground.slideSteer += turn * k.turn.slideSteer
  }
  if (stride) {
    const s = patchEffects.stride
    ground.runSpeed += stride * s.runSpeed
    ground.groundAcceleration *= 1 + stride * s.groundAcceleration
    ground.slideFriction *= Math.max(s.minimumSlideFriction, 1 - stride * s.slideFriction)
    ground.slideSteer += stride * s.slideSteer
    ground.slideDownhillStartSpeed = Math.max(s.minimumDownhillEntry, ground.slideDownhillStartSpeed - stride * s.downhillEntry)
    patchedDash.groundSpeed += stride * s.dashSpeed
    patchedDash.groundFuel *= Math.max(s.minimumDashFuel, 1 - stride * s.dashFuel)
  }
  byKey.set(key, result = { tuning: patched, dash: patchedDash, rocket: patchedRocket, ground })
  return result
}

/** The movement counts in effect. A Titan has none. */
const movementCounts = (entity: Pilot): MovementPatches => ({ lift: effective(entity, 'lift'), thrust: effective(entity, 'thrust'),
  turn: effective(entity, 'turn'), stride: effective(entity, 'stride') })

/** A rig with the entity's movement patches, over its baseline. */
export const rigPatches = (entity: Pilot, rig: Rig | undefined) => patchedRig(rig, movementCounts(entity), entity.baseline.movement)

const weighted = new WeakMap<typeof pilotMovement, Map<string, typeof pilotMovement>>()

/**
 * The motor profile: the rig's jets with its movement patches (`patchedRig`), and Weight on the body. The same
 * object for the same rig and counts, so the motor sees no change.
 */
export function patchedMovement(base: typeof pilotMovement, rig: Rig | undefined, counts: PatchCounts): typeof pilotMovement {
  const { lift, thrust, turn, weight, stride } = counts
  if (!lift && !thrust && !turn && !weight && !stride) return rigMovement(rig, base)
  let byKey = weighted.get(base)
  if (!byKey) weighted.set(base, byKey = new Map())
  const key = [rig ?? '', lift, thrust, turn, weight, stride].join('/')
  let result = byKey.get(key)
  if (!result) {
    const { rocket, ground } = patchedRig(rig, counts, base)
    const w = patchEffects.weight
    const acceleration = Math.max(0.5, 1 - weight * w.drag)
    const turning = Math.max(0.5, 1 - weight * w.stiffness)
    const profile = rigMovement(rig, base)
    byKey.set(key, result = {
      ...profile,
      ...ground,
      mass: profile.mass * Math.max(w.minimumMass, 1 + weight * w.mass),
      rocket: { ...rocket,
        acceleration: rocket.acceleration * acceleration, rampAcceleration: rocket.rampAcceleration * acceleration,
        airTurnRate: rocket.airTurnRate * turning, fastTurnRate: rocket.fastTurnRate * turning },
    })
  }
  return result
}

/** Blade reach multiplier. */
export const reachScale = (entity: Pilot) => 1 + effective(entity, 'edge') * patchEffects.edge.reach

/** Fire rate multiplier. */
export const fireRateScale = (entity: Pilot) => 1 + effective(entity, 'drone') * patchEffects.drone.rate

/** Rounds in a full magazine, with the weapon's growth limit. */
export function magazineSize(entity: Pilot, weapon: PilotWeapon) {
  const stats: WeaponDefinition = pilotWeapons[weapon]
  const extra = effective(entity, 'drone') * patchEffects.drone.magazine
  return Math.max(1, stats.magazine + Math.min(stats.magazineGrowth ?? Infinity, extra))
}

/** Outgoing melee push multiplier: heavier pilots hit harder, lighter ones softer. */
export const impactScale = (entity: Pilot) => Math.max(0.5, 1 + effective(entity, 'weight') * patchEffects.weight.push)

/**
 * Weight bends the per-tick launch cap: a heavier hitter's launch, or a lighter pilot, can pass it, and a heavier
 * pilot stays under it. With no Weight on either side it is 1.
 */
export function launchCapScale(entity: Pilot, contributions: readonly SubmittedImpulse[]) {
  if (entity.role !== 'pilot') return 1
  let impact = 1
  for (const { hostile, strong, cause } of contributions) {
    if (!hostile || !strong || cause.kind !== 'actor') continue
    const source = entity.world.entities.get(cause.source, operatorMotor)
    if (source) impact = Math.max(impact, impactScale(source))
  }
  return impact * entity.baseline.movement.mass / entity.movement.tuning.mass
}

/**
 * Adds patches of one kind (or with a negative count, removes them) and reapplies the profile. Adding stops at
 * the rig's cap. Removing stops at zero, unless `down` lets it go down to `-downFloor`. Returns how many changed.
 */
export function addPatches(entity: Pilot, patch: Patch, count: number, down = false) {
  const before = entity.patches[patch]
  const floor = down ? -downFloor : Math.min(0, before)
  const ceiling = Math.max(before, patchCap(entity.rig.id, patch))
  const after = Math.max(floor, Math.min(ceiling, before + count))
  if (after === before) return 0
  entity.patches[patch] = after
  applyRoleProfile(entity)
  return after - before
}

/** Sets every count at once, as a snapshot restore or a new round does. The caller reapplies the profile. */
export function setPatchCounts(entity: Pilot, counts: Partial<PatchCounts> | undefined) {
  for (const id of patchIds) entity.patches[id] = counts?.[id] ?? 0
}
