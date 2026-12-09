import { clearBufferedInput, interruptSword, type Pilot } from './combatant'
import { directionOf, facingOf, titanView } from './aim'
import { emitCombat } from './events'
import type { CombatInput } from './combat-input'
import { activeModifiers, aimedPounce, damageEnergy, grip, held, sweepingStrike, thrown } from './operator-actions'
import { attacksBlocked } from './weapons'
import { dashMotion, dashOf, landingImpact } from './effects'
import { recovering } from './reaction'
import { dashState } from './recovery'
import { resetDrone } from './drone'
import { cancelPlunge } from '../movement/plunge'
import { clamp, isDead, ticks } from './rules'
import { flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { holdMotor } from '../movement/titan-motor'
import { distanceToTerrain, hasClearPath } from '../physics/stage'
import { contactCandidates, sphereShape, sweepHitboxes } from './hitboxes'
import { compareEntities, type Entity } from '../ecs/world'
import { queueImpulse } from './spatial'
import { launchBody, releaseGrip } from './grip'
import { applyDamage } from './damage'
import { detonate } from './impacts'
import { body, motion, operatorMotor, transform } from './components'
import type { CombatWorld } from './world'
import { titanGrip, titanPounce } from '../../content/mechs/titan'

/** Starts, holds and releases the Titan's actions for this tick. Runs before movement. */
export function prepareActions(entity: Pilot, input: CombatInput, active: boolean) {
  const { id, world, movement: m } = entity
  const { entities, tick } = world
  const strike = entities.get(id, sweepingStrike)
  const pounce = entities.get(id, aimedPounce)
  const energy = entities.get(id, damageEnergy)
  const hold = entities.get(id, grip)
  if (pounce && pounce.charges < pounce.profile.charges && tick >= pounce.rechargeAt) {
    pounce.charges++
    pounce.rechargeAt = tick + ticks(pounce.profile.recharge)
  }
  if (strike?.swing && tick >= strike.swing.start + ticks(strike.profile.active)) strike.swing = undefined
  if (hold && entities.get(hold.target, held)?.holder !== id) entities.remove(id, grip)
  else if (hold && tick >= hold.until) throwHeld(entity, facingOf(entity.look.aim.yaw), hold.profile.autoThrowSpeed, input.actionSequence || tick)

  if (!active || dashOf(entity) || attacksBlocked(entity) || recovering(entity)) {
    if (!active && pounce) pounce.holdSince = undefined
    return
  }
  const { yaw, pitch } = entity.look.aim
  const actionId = input.actionSequence || tick
  if (energy && input.roarPressed && energy.value >= 100 && tick >= energy.until) {
    energy.value = 0
    energy.roarAt = tick + ticks(energy.profile.windup)
    energy.until = energy.roarAt + ticks(energy.profile.duration)
    emitCombat(entity, { type: 'action', action: 'roar', phase: 'windup', point: m.position, actionId })
  }
  const gripping = entities.get(id, grip)
  if (gripping && input.fire && tick >= gripping.start + ticks(0.15)) {
    throwHeld(entity, directionOf(yaw, pitch), gripping.profile.throwSpeed, actionId)
    if (strike) strike.readyAt = Math.max(strike.readyAt, tick + ticks(strike.profile.interval))
    return
  }
  if (pounce) {
    if (input.pounceHeld && pounce.holdSince === undefined && pounce.charges > 0) {
      pounce.holdSince = tick
      emitCombat(entity, { type: 'action', action: 'pounce', phase: 'windup', point: m.position, actionId })
    } else if (!input.pounceHeld && pounce.holdSince !== undefined && !strike?.swing) {
      launchPounce(entity, tick - pounce.holdSince, actionId)
      return
    }
  }
  if (strike && !strike.swing && !gripping && tick >= strike.readyAt && (input.fire || input.fireHeld || input.melee || input.meleePressed)) {
    const { profile } = strike
    strike.swing = { actionId, start: tick + ticks(profile.windup), direction: directionOf(yaw, pitch), struck: [] }
    strike.readyAt = tick + ticks(profile.interval)
    emitCombat(entity, { type: 'action', action: 'strike', phase: 'windup', point: m.position, actionId })
  }
}

/**
 * Where a pounce held for `holdTicks` lands: the terrain under the crosshair, pulled in to the range the hold
 * has reached. Clients draw the same point as the arc preview.
 */
export function pounceTarget(entity: Pilot, holdTicks: number, profile = entity.world.entities.get(entity.id, aimedPounce)?.profile ?? titanPounce) {
  const m = entity.movement
  const reach = profile.tapRange + (1 - profile.tapRange) * clamp(holdTicks / ticks(profile.fullHold), 0, 1)
  const { origin, direction } = titanView(m, m.position, entity.look.aim)
  const along = distanceToTerrain(entity.world.terrain, origin, direction, profile.aimReach)
  let offset = minus(plus(origin, scale(direction, along)), m.position)
  const across = length(flat(offset))
  const limit = profile.maxFlat * reach
  if (across > limit) offset = scale(offset, limit / across)
  offset = { ...offset, y: clamp(offset.y, -profile.maxDrop, profile.maxRise * reach) }
  return plus(m.position, offset)
}

/** The launch velocity of a ballistic arc from `from` to `target` that rises a little above the higher end. */
export function pounceVelocity(from: Vec3, target: Vec3, gravity: number, profile: typeof titanPounce) {
  const offset = minus(target, from)
  const across = length(flat(offset))
  const apex = Math.max(offset.y, 0) + profile.apex + profile.apexPerMeter * across
  const rise = Math.sqrt(2 * gravity * apex)
  const time = rise / gravity + Math.sqrt(2 * Math.max(0, apex - offset.y) / gravity)
  return { ...(across > 0.01 ? scale(unit(flat(offset)), across / time) : vec()), y: rise }
}

function launchPounce(entity: Pilot, holdTicks: number, actionId: number) {
  const { world, id, movement: m } = entity
  const pounce = world.entities.get(id, aimedPounce)!
  const { profile } = pounce
  pounce.holdSince = undefined
  if (pounce.charges <= 0) return
  const target = pounceTarget(entity, holdTicks, profile)
  let velocity = pounceVelocity(m.position, target, m.tuning.gravity, profile)
  // The rebound: pouncing right after a landing keeps the horizontal speed carried into it, and adds a little.
  if (world.tick - pounce.landedAt <= ticks(profile.reboundWindow)) {
    const heading = length(flat(velocity)) > 0.01 ? unit(flat(velocity)) : facingOf(entity.look.aim.yaw)
    const speed = Math.min(profile.maxSpeed, Math.max(length(flat(velocity)), pounce.landingSpeed + profile.reboundBonus))
    velocity = { ...scale(heading, speed), y: velocity.y }
  }
  if (pounce.charges >= profile.charges) pounce.rechargeAt = world.tick + ticks(profile.recharge)
  pounce.charges--
  pounce.flight = { actionId, start: world.tick, target, struck: [] }
  m.velocity = velocity
  m.grounded = false
  m.coyoteTime = m.jumpBuffer = 0
  emitCombat(entity, { type: 'action', action: 'pounce', phase: 'active', point: m.position, direction: unit(velocity), to: target, actionId })
}

/** A pounce in flight touched down. Holding a pilot turns the landing into a spike. */
export function landPounce(entity: Pilot, fallSpeed: number, carried: number) {
  const { world, id, movement: m } = entity
  const pounce = world.entities.get(id, aimedPounce)
  if (!pounce?.flight) return
  const { flight, profile } = pounce
  pounce.flight = undefined
  pounce.landedAt = world.tick
  pounce.landingSpeed = carried
  // Plant the landing: most of the carried speed is spent, so the Titan stops near where it aimed.
  m.velocity = { ...scale(flat(m.velocity), profile.landingGrip), y: m.velocity.y }
  const { landing } = profile
  const q = clamp((fallSpeed - landing.minSpeed) / (landing.maxSpeed - landing.minSpeed), 0, 1)
  const hold = world.entities.get(id, grip)
  const direction = facingOf(entity.look.aim.yaw)
  if (hold) {
    const { spike } = profile
    world.entities.set(id, landingImpact, { point: m.position, direction, action: flight.actionId, intensity: 1, spike: hold.target,
      blast: { cue: 'cataclysm', delivery: 'ability', radius: spike.radius, damage: landing.damage + landing.bonusDamage * q,
        terrainStress: 0, impulse: spike.impulse, lift: spike.lift, strongThreshold: 0.35, impulseFalloff: true, normalizeImpulse: true } })
    return
  }
  world.entities.set(id, landingImpact, { point: m.position, direction, action: flight.actionId, intensity: q,
    blast: { cue: 'cataclysm', delivery: 'ability', radius: landing.radius + landing.bonusRadius * q,
      damage: landing.damage + landing.bonusDamage * q, terrainStress: 0,
      impulse: landing.impulse + landing.bonusImpulse * q, lift: landing.lift, strongThreshold: 0.35,
      impulseFalloff: true, normalizeImpulse: true } })
}

/** Collects the first body a pounce in flight touches this tick, from the completed movement pass. */
export function collectPounce(entity: Pilot, before: Vec3, starts?: ReadonlyMap<string, Vec3>) {
  const { world, id, movement: m } = entity
  const pounce = world.entities.get(id, aimedPounce)
  if (world.prediction || !pounce?.flight || world.tick === pounce.flight.start || world.entities.get(id, grip)) return
  const flight = pounce.flight
  const delta = minus(m.position, before)
  const from = plus(before, vec(0, m.height / 2))
  const shape = m.height === m.tuning.standingHeight ? m.physics.standing : m.physics.crouching
  const hits = contactCandidates(world, id).flatMap(candidate => {
    if (flight.struck.includes(candidate.id) || !candidate.target || !candidate.pushable) return []
    if (world.entities.get(candidate.id, held) || world.entities.get(candidate.id, grip)) return []
    const start = starts?.get(candidate.id) ?? candidate.position
    const relative = minus(delta, minus(candidate.position, start))
    const distance = length(relative)
    const hit = sweepHitboxes(shape, from, distance > 1e-6 ? unit(relative) : vec(0, -1), start, candidate.parts, distance)
    if (!hit) return []
    const time = distance > 1e-6 ? hit.time_of_impact / distance : 0
    const point = plus(from, scale(delta, time))
    if (!hasClearPath(world.terrain, point, plus(candidate.position, candidate.parts[0].center))) return []
    return [{ id: candidate.id, time, point }]
  }).sort((a, b) => a.time - b.time || compareEntities(a.id, b.id))
  return hits[0] && { entity, flight, hit: hits[0] }
}

/** Grabs the body a pounce caught. */
export function resolvePounce({ entity, flight, hit }: NonNullable<ReturnType<typeof collectPounce>>) {
  const { world, id } = entity
  if (world.entities.get(id, grip) || world.entities.get(hit.id, held)) return
  flight.struck.push(hit.id)
  grab(entity, hit.id, hit.point, flight.actionId)
}

export function grab(entity: Pilot, target: Entity, point: Vec3, actionId: number) {
  const { world, id } = entity
  const profile = titanGrip
  world.entities.set(id, grip, { profile, target, start: world.tick, until: world.tick + ticks(profile.duration), rescue: 0 })
  world.entities.set(target, held, { holder: id })
  world.entities.remove(target, thrown)
  const victim = world.entities.get(target, operatorMotor)
  if (victim) silence(victim)
  emitCombat(entity, { type: 'grab', phase: 'hold', point, source: id, target, actionId })
}

/** A held or thrown pilot can't act: its swing, dash, dive and gunbot are cut. */
function silence(victim: Pilot) {
  clearBufferedInput(victim)
  interruptSword(victim)
  victim.world.entities.remove(victim.id, dashMotion)
  const dash = dashState(victim)
  if (dash) delete dash.commitment
  cancelPlunge(victim.movement)
  if (victim.role === 'pilot') resetDrone(victim)
}

/** Throws the held body along `direction`. It becomes a bouncing body credited to the thrower. */
export function throwHeld(entity: Pilot, direction: Vec3, speed: number, actionId: number) {
  const { world, id } = entity
  const hold = world.entities.get(id, grip)
  if (!hold) return
  const target = hold.target
  releaseGrip(world, id)
  const launch = scale(unit(plus(direction, vec(0, hold.profile.throwLift))), speed)
  const point = world.entities.get(target, transform)?.position ?? entity.movement.position
  emitCombat(entity, { type: 'grab', phase: 'throw', point, source: id, target, actionId, direction: unit(launch) })
  if (world.prediction && !world.entities.get(target, body)) return
  world.entities.set(target, thrown, { profile: hold.profile, thrower: id, until: world.tick + ticks(hold.profile.thrownDuration),
    struck: [id], actionId, last: { ...point } })
  launchBody(world, target, launch)
}

/**
 * Keeps each held body at its holder's hands after movement. A relationship whose other side is gone
 * (the holder died, was launched or let go) is dropped here.
 */
export function carryHeld(world: CombatWorld) {
  for (const [id, hold] of world.entities.query(held)) {
    const holder = world.entities.get(hold.holder, operatorMotor)
    const relation = world.entities.get(hold.holder, grip)
    if (relation?.target !== id || (holder && isDead(holder.vitals))) {
      world.entities.remove(id, held)
      if (relation?.target === id) world.entities.remove(hold.holder, grip)
      continue
    }
    if (!holder) continue
    const m = holder.movement
    const reach = m.tuning.radius + relation.profile.reach
    const hands = plus(plus(m.position, scale(facingOf(holder.look.aim.yaw), reach)), vec(0, m.height * relation.profile.carryHeight - 1))
    const victim = world.entities.get(id, operatorMotor)
    if (victim) holdMotor(victim.movement, hands, m.velocity)
    else {
      const pose = world.entities.get(id, transform)
      const speed = world.entities.get(id, motion)
      if (pose) pose.position = hands
      if (speed) speed.velocity = { ...m.velocity }
    }
  }
}

/** Contacts between thrown bodies and whatever they fly into, collected after movement. */
export function collectThrown(world: CombatWorld) {
  if (world.prediction) return []
  const contacts: { id: Entity; target: Entity; point: Vec3; direction: Vec3 }[] = []
  for (const [id, flung, pose] of world.entities.query(thrown, transform)) {
    if (world.tick >= flung.until || isDead(world.entities.get(id, operatorMotor)?.vitals ?? { value: 1, max: 1, respawnAt: 0 })) {
      world.entities.remove(id, thrown)
      continue
    }
    const center = plus(pose.position, vec(0, 0.9))
    const last = plus(flung.last, vec(0, 0.9))
    const travel = minus(center, last)
    flung.last = { ...pose.position }
    const distance = length(travel)
    const direction = distance > 1e-6 ? unit(travel) : vec(0, -1)
    const shape = sphereShape(flung.profile.contactRadius)
    for (const candidate of contactCandidates(world, flung.thrower)) {
      if (candidate.id === id || flung.struck.includes(candidate.id) || !candidate.target) continue
      const hit = sweepHitboxes(shape, last, direction, candidate.position, candidate.parts, distance)
      if (!hit) continue
      flung.struck.push(candidate.id)
      contacts.push({ id, target: candidate.id, point: plus(last, scale(direction, hit.time_of_impact)), direction })
    }
  }
  return contacts.sort((a, b) => compareEntities(a.id, b.id) || compareEntities(a.target, b.target))
}

/** A thrown body bowls over what it hits: both take damage credited to the thrower, and both are launched. */
export function resolveThrown(world: CombatWorld, contacts: ReturnType<typeof collectThrown>) {
  for (const { id, target, point, direction } of contacts) {
    const flung = world.entities.get(id, thrown)
    if (!flung) continue
    const { profile, thrower } = flung
    const cause = { kind: 'actor', source: thrower } as const
    applyDamage(world, { source: thrower, target, point, direction, amount: profile.bowlDamage, delivery: 'ability' })
    applyDamage(world, { source: thrower, target: id, point, direction, amount: profile.impactDamage, delivery: 'ability' })
    queueImpulse(world, target, { vector: scale(unit(plus(direction, vec(0, 0.45))), profile.bowlImpulse), strong: true, cause })
  }
}

/** Landing blasts, spikes and the Roar pulse, after melee contacts resolve. */
export function resolveActionImpacts(entity: Pilot) {
  if (isDead(entity.vitals)) return
  const { world, id, movement } = entity
  const impact = world.entities.get(id, landingImpact)
  const energy = world.entities.get(id, damageEnergy)
  if (!impact && !energy) return
  const bonus = activeModifiers(entity)?.outgoingImpulse ?? 1
  if (impact && 'blast' in impact) {
    world.entities.remove(id, landingImpact)
    const exclude: Entity[] = []
    if (impact.spike !== undefined) {
      const pounce = world.entities.get(id, aimedPounce)
      const spike = pounce?.profile.spike
      const victim = impact.spike
      releaseGrip(world, id)
      if (spike && !world.prediction) {
        exclude.push(victim)
        applyDamage(world, { source: id, target: victim, point: impact.point, direction: vec(0, -1), amount: spike.damage,
          delivery: 'ability', unarmored: true })
        launchBody(world, victim, plus(scale(impact.direction, 3), vec(0, spike.bounce)))
      }
    }
    detonate(world, id, { kind: 'actor', source: id }, plus(impact.point, vec(0, 0.18)), { ...impact.blast, impulse: impact.blast.impulse * bonus },
      undefined, movement.surfaceNormal, { closest: true, exclude })
  }
  if (energy && energy.roarAt === world.tick) roar(entity, energy.profile)
}

/** Every pilot in range loses its jets, can't refuel for a while and is pushed down. The Titan's pounces refill. */
function roar(entity: Pilot, profile: NonNullable<ReturnType<typeof activeModifiers>>) {
  const { world, id, movement } = entity
  const center = plus(movement.position, vec(0, movement.height * 0.6))
  emitCombat(entity, { type: 'action', action: 'roar', phase: 'active', point: movement.position, actionId: world.tick })
  const pounce = world.entities.get(id, aimedPounce)
  if (pounce) pounce.charges = pounce.profile.charges
  if (world.prediction) return
  emitCombat(entity, { type: 'area', point: movement.position, radius: profile.radius, authoritative: true, blast: 'overdrive' })
  for (const pilot of world.entities.values(operatorMotor).sort((a, b) => compareEntities(a.id, b.id))) {
    if (pilot.id === id || isDead(pilot.vitals) || pilot.life.spawnProtectedUntil > world.tick
      || world.policy.allowsInfluence?.(id, pilot.id) === false) continue
    if (length(minus(plus(pilot.movement.position, vec(0, pilot.movement.height / 2)), center)) > profile.radius) continue
    pilot.movement.rocket.fuel = 0
    pilot.movement.rocket.boosting = false
    pilot.movement.rocket.refuelIn = Math.max(pilot.movement.rocket.refuelIn, profile.jetLock)
    queueImpulse(world, pilot.id, { vector: vec(0, -profile.downward), strong: true, cause: { kind: 'actor', source: id } })
  }
}
