import { downFloor, headline, movementPatches, noPatches, patchCap, patchCosts, patchEffects, patchHeadlines, patchIds, type Patch, type PatchCounts } from '../../content/patches/pilot'
import { groundTuningKeys, pilotRigs, rigDash, rigMovement, type GroundTuning, type Rig, type RigTuning } from '../../content/rigs/pilot'
import { formOf, pilotWeapons, weaponAtForm, type PilotWeapon, type WeaponDefinition } from '../../content/weapons/pilot'
import type { WeaponSlot } from './pilot'
import type { pilotDash } from '../../content/combat/pilot'
import { pilotMovement } from '../movement/pilot'
import { applyRoleProfile, type Pilot } from './combatant'
import { operatorMotor, type SubmittedImpulse } from './components'

/**
 * A pilot's patches (docs/city-trial-spec.md, C3). The counts live on the pilot, so snapshots and replay carry them,
 * and every effect is read from them: the rig's mechanic, dash and jets (Lift, Thrust and Turn, `patchedRig`), the
 * body (Weight), running and sliding (Stride), blade reach (Edge), outgoing melee push (Weight) and the gun (Drone).
 * A count above the rig's cap counts as the cap.
 */

/** The counts that take effect: each kind clamped to the rig's cap. */
export function effectivePatches(entity: Pilot): PatchCounts {
  const counts = noPatches()
  for (const id of patchIds) counts[id] = Math.min(entity.patches[id], patchCap(entity.rig.id, id))
  return counts
}

const effective = (entity: Pilot, patch: Patch) =>
  Math.min(entity.patches[patch], patchCap(entity.rig.id, patch))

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
 * Lift, Thrust and Turn applied over a base motor profile: first the headline stats every rig gets (tank, speed,
 * turning, from a weak floor up to about twice the rig; `patchHeadlines`), then the rig's mechanic reads them its own
 * way (`movementPatches`). Stride's headline is run speed on any rig, plus its slide and grounded dash effects. The
 * same object for the same rig and counts.
 */
export function patchedRig(rig: Rig | undefined, counts: MovementPatches, base = pilotMovement): PatchedRig {
  const { lift, thrust, turn } = counts
  const stride = counts.stride ?? 0
  let byKey = patchedRigs.get(base)
  if (!byKey) patchedRigs.set(base, byKey = new Map())
  const key = [rig ?? '', lift, thrust, turn, stride].join('/')
  let result = byKey.get(key)
  if (result) return result
  const tuning = rig ? pilotRigs[rig] : undefined
  const profile = rigMovement(rig, base)
  const rocket = profile.rocket
  const dash = rigDash(rig)
  const patchedRocket = { ...rocket }
  const patchedDash = { ...dash }
  const ground = groundOf(profile)
  const patched = tuning && { ...tuning }
  const { glide, hoverHold, burst, tether, skate } = tuning ?? {}
  const m = movementPatches
  // Headline stats on every rig: a fresh pilot is weak and a capped kind is about twice the rig (patchHeadlines).
  const speed = headline('thrust', thrust)
  const acceleration = Math.max(patchHeadlines.minimum, 1 + thrust * patchHeadlines.thrust.acceleration)
  const turning = headline('turn', turn)
  // Thrust's cost: a speed build carves wide at speed.
  const carve = Math.max(patchCosts.thrust.minimum, 1 - Math.max(0, thrust) * patchCosts.thrust.fastTurn)
  Object.assign(patchedRocket, {
    capacity: rocket.capacity * headline('lift', lift),
    acceleration: rocket.acceleration * acceleration, rampAcceleration: rocket.rampAcceleration * acceleration,
    rampSpeed: rocket.rampSpeed * speed, softSpeed: rocket.softSpeed * speed, maxSpeed: rocket.maxSpeed * speed,
    airTurnRate: rocket.airTurnRate * turning,
    fastTurnRate: rocket.fastTurnRate * turning * carve,
    fastLateral: rocket.fastLateral * carve,
  })
  if (!glide && !hoverHold && !burst && !tether && !skate) {
    const { standard } = m
    patchedRocket.fastLateral = Math.min(Math.max(patchedRocket.fastLateral, standard.turn.maximumFastLateral),
      patchedRocket.fastLateral + turn * standard.turn.fastLateral)
  }
  if (patched && glide) {
    const g = m.glide
    patched.glide = { ...glide,
      gravity: glide.gravity * Math.max(g.lift.minimumGravity, 1 - lift * g.lift.gravity),
      minimumSpeed: Math.max(g.lift.speedFloor, glide.minimumSpeed - lift * g.lift.minimumSpeed),
      diveGain: glide.diveGain + thrust * g.thrust.diveGain,
      turnRate: glide.turnRate + turn * g.turn.turnRate,
      drag: glide.drag * Math.max(g.turn.minimumDrag, 1 - turn * g.turn.drag) }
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
      terrainReach: (tether.terrainReach ?? 0) + turn * t.turn.terrainReach,
      terrainCone: Math.max(0, (tether.terrainCone ?? 0) + turn * t.turn.terrainCone) }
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
  // Stride's headline is run speed, on every rig, so ground builds start slow and end fast.
  ground.runSpeed += profile.runSpeed * (headline('stride', stride) - 1)
  if (stride) {
    const s = patchEffects.stride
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

/** The movement counts in effect. */
const movementCounts = (entity: Pilot): MovementPatches => ({ lift: effective(entity, 'lift'), thrust: effective(entity, 'thrust'),
  turn: effective(entity, 'turn'), stride: effective(entity, 'stride') })

/** A rig with the entity's movement patches, over its baseline. */
export const rigPatches = (entity: Pilot, rig: Rig | undefined) => patchedRig(rig, movementCounts(entity), entity.baseline.movement)

const weighted = new WeakMap<typeof pilotMovement, Map<string, typeof pilotMovement>>()

/**
 * The motor profile: the rig's jets with its movement patches (`patchedRig`), and Weight on the body. The same
 * object for the same rig and counts, so the motor sees no change.
 */
export function patchedMovement(base: typeof pilotMovement, rig: Rig | undefined, counts: PatchCounts, carried = 0): typeof pilotMovement {
  const { lift, weight, stride } = counts
  let byKey = weighted.get(base)
  if (!byKey) weighted.set(base, byKey = new Map())
  const key = [rig ?? '', lift, counts.thrust, counts.turn, weight, stride, carried].join('/')
  let result = byKey.get(key)
  if (!result) {
    const { rocket, ground } = patchedRig(rig, counts, base)
    const w = patchEffects.weight
    const turning = Math.max(0.5, 1 - weight * w.stiffness)
    const heavy = Math.max(0.5, 1 - weight * w.drag)
    // Weight's cost is fuel; Lift's cost is mass, so a floaty build is launched farther.
    const fuel = Math.max(patchCosts.weight.minimum, 1 + weight * patchCosts.weight.fuel)
    const floaty = Math.max(patchCosts.lift.minimum, 1 - Math.max(0, lift) * patchCosts.lift.mass)
    const profile = rigMovement(rig, base)
    byKey.set(key, result = {
      ...profile,
      ...ground,
      // Carried guns add their mass on top (docs/match-flow-plan.md §4d).
      mass: profile.mass * (Math.max(w.minimumMass, (1 + weight * w.mass) * floaty) + carried),
      rocket: { ...rocket, consumption: rocket.consumption * fuel,
        acceleration: rocket.acceleration * heavy, rampAcceleration: rocket.rampAcceleration * heavy,
        airTurnRate: rocket.airTurnRate * turning, fastTurnRate: rocket.fastTurnRate * turning },
    })
  }
  return result
}

/** Blade reach multiplier. */
export const reachScale = (entity: Pilot) => headline('edge', effective(entity, 'edge'))

/** The form the pilot's Drone count gives a weapon in a slot, or the form it was found at if that is higher. */
export const weaponFormOf = (entity: Pilot, slot: WeaponSlot | undefined) =>
  Math.max(slot?.form ?? 1, formOf(effective(entity, 'drone')))

/** A carried weapon as it fires at the pilot's form. */
export const formedWeapon = (entity: Pilot, slot: WeaponSlot) => weaponAtForm(slot.weapon, weaponFormOf(entity, slot))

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
