import { displacementDistance, type MovementMotor, impulseMovement } from '../movement/motor'
import { stepMovement, swordBrake } from '../movement/locomotion'
import { plungeLanding, cancelPlunge } from '../movement/plunge'
import { meteorPlan } from './meteor'
import { dummyBehavior, enemyCombat, dummyStrikeOrigin, pushDummy } from './practice'
import { stepAim, validateAim, facingOf } from './aim'
import { isDead, ticks, combatTuning as t, clamp } from './rules'
import { type Pilot, respawn, emitCombat, chestPoint, otherPilots } from './combatant'
import type { ArenaInput, CombatInput } from './combat-input'
import { fallDeathY, TICK } from '../movement/tuning'
import { prepareParry, prepareSword, resolvePilotCombat } from './weapons'
import { swordTuning } from '../../content/weapons/pilot'
import { scale, unit, flat, length, plus, vec, type Vec3, minus, dot } from '../movement/math'
import { pilotAbilities } from '../../content/abilities/pilot'
import { cut, hasClearPath } from '../physics/stage'
import { launchTuning, acceptLaunch } from './recovery'
import { applyDamage } from './damage'
import { meteorDamage, type GravityField } from './abilities'
import { advanceMark, resolveAbilities, abilityCue } from './casting'
import { grappleImpulse, releaseGrapple } from './grapple'

export function movePilot(entity: Pilot, input: ArenaInput) {
  entity.meteorImpact = undefined
  const previousAim = entity.state.aim
  const aim = entity.state.aim = validateAim(input.aim)
  if (entity.role === 'mech') entity.state.aim.ads = false
  if (entity.world.tick > entity.state.fireAt + ticks(0.035)) entity.state.recoil = Math.max(0, entity.state.recoil - t.recoilRecovery * TICK)
  if (isDead(entity.vitals)) {
    if (entity.vitals.respawnAt > 0 && entity.world.tick >= entity.vitals.respawnAt) respawn(entity)
    return false
  }

  const { combat } = input
  if (!combat.grappleHeld || combat.grappleReleased) releaseGrapple(entity)
  const m = entity.movement
  const grounded = m.grounded
  const mode = m.mode
  const movement = { ...input.movement, facing: facingOf(entity.state.aim.yaw), pitch: entity.state.aim.pitch }
  if (entity.role === 'pilot') {
    if (combat.parryPressed) prepareParry(entity)
    prepareSword(entity, combat)
  }
  const swing = entity.state.swordSwing
  if (swing && !swing.heavy && entity.world.tick === swing.start) swordBrake(m)
  let lunge = swing && entity.world.tick >= swing.start
    && entity.world.tick - swing.start < (swing.heavy ? swordTuning.heavyLungeTicks : swordTuning.lungeTicks)
    ? scale(swing.heavy && !grounded ? swing.direction : unit(flat(swing.direction)), (swing.heavy ? swordTuning.heavyLunge : swordTuning.lunge)
      * (grounded || swing.heavy ? 1 : 0.72)) : undefined
  const dash = entity.abilities.dash
  if (dash) {
    const steer = length(movement.wish) ? movement.wish : dash.direction
    dash.direction = unit(plus(dash.direction, scale(steer, 0.035)))
    const distance = Math.min(dash.distance, pilotAbilities.rift.range * TICK / pilotAbilities.rift.duration)
    const available = displacementDistance(m, dash.direction, distance)
    lunge = scale(dash.direction, available)
    dash.distance -= available
    movement.boost = false
    if (available < distance - cut || dash.distance < cut || entity.world.tick >= dash.until) {
      entity.abilities.dash = undefined
      if (available >= distance - cut) receiveImpulse(entity, scale(dash.direction, pilotAbilities.rift.exitSpeed))
    }
  }
  const facing = movement.facing
  // Hold the world-space target between aim changes so the moving camera cannot push it ahead of the dive.
  const aimChanged = aim.yaw !== previousAim.yaw || aim.pitch !== previousAim.pitch
    || aim.shoulder !== previousAim.shoulder || aim.ads !== previousAim.ads
  const correction = m.rocket.plunge > 0 && !grounded && aimChanged ? meteorPlan(entity, aim) : undefined
  if (correction) {
    m.rocket.plungeTarget = correction.target
    m.rocket.plungeFacing = correction.direction
  }
  const plungeFacing = m.rocket.plungeFacing ?? facing
  const before = m.position
  const rebound = entity.experimentalCombat && entity.state.recovery.canRebound && entity.world.tick < entity.state.recovery.resistUntil
  const tether = grappleImpulse(entity)
  const field = fieldForce(entity)
  const impulse = tether && field ? plus(tether, field) : tether ?? field
  stepMovement(m, movement, lunge, propulsionScale(entity), recovering(entity) ? launchTuning.steering : 1, impulse, rebound)
  if (m.wallRebound) {
    entity.state.recovery.canRebound = false
    emitCombat(entity, { type: 'rebound', point: chestPoint(entity), direction: m.wallRebound })
  }
  if (m.position.y < fallDeathY) {
    applyDamage(entity, { source: 'fall', target: entity.id, amount: entity.vitals.max,
      delivery: 'environment' })
    return false
  }
  movementEvents(entity, before, grounded, mode)
  tryBouncePad(entity, before)
  if (m.plunged && entity.role === 'pilot') {
    entity.meteorImpact = { point: m.position, direction: plungeFacing, damage: meteorDamage(m.plungeDrop) }
    if (movement.jumpHeld || movement.jump) {
      m.rocket.recovery = 0
      receiveImpulse(entity, vec(0, 11), false, true)
    }
  }
  const landing = m.rocket.plunge > 0 ? (correction ? correction.landing?.point : plungeLanding(m)) : undefined
  entity.abilities.landing = landing && { point: landing, direction: plungeFacing }
  stepAim(entity.state.aimRig, m, entity.state.aim, entity.state.recoil)
  return true
}

export function resolvePilot(entity: Pilot, combat: CombatInput) {
  if (isDead(entity.vitals)) return
  advanceMark(entity)
  if (entity.role === 'mech') return
  resolveAbilities(entity, combat)
  resolvePilotCombat(entity, combat, entity.state.arsenal)
  for (const target of entity.world.dummies.values()) {
    if (isDead(entity.vitals)) break
    if (!isDead(target.vitals) && dummyBehavior(target) !== 'static') enemyCombat(entity, target)
  }
}

function movementEvents(entity: Pilot, before: Vec3, grounded: boolean, mode: MovementMotor['mode']) {
  const { position, grounded: onGround, mode: current } = entity.movement
  if (current === 'Boost' && current !== mode) emitCombat(entity, { type: 'boost', point: position })
  if (onGround && !grounded) emitCombat(entity, { type: 'land', point: position })
  if (onGround && (current === 'Run' || current === 'Crouch')) {
    entity.state.stride += length(flat(minus(position, before)))
    if (entity.state.stride >= 2.15) {
      entity.state.stride -= 2.15
      emitCombat(entity, { type: 'footstep', point: position, heavy: entity.role === 'mech' })
    }
  }
}

export function guarding(entity: Pilot) { return !isDead(entity.vitals) && entity.world.tick < entity.state.guard.until }

export function recovering(entity: Pilot) { return entity.world.tick < entity.state.recovery.until }

export function knockedDown(entity: Pilot) { return entity.world.tick < entity.abilities.knockedDownUntil }

export function knockdownAvailableAt(entity: Pilot) { return Math.max(entity.state.spawnProtectedUntil, entity.state.recovery.resistUntil, (entity.abilities.mark?.at ?? -1) + 1) }

export function propulsionScale(entity: Pilot) { return knockedDown(entity) ? entity.movement.tuning.propulsionResistance
  : recovering(entity) ? launchTuning.steering : 1 }

export function receiveImpulse(entity: Pilot, push: Vec3, strong = false, self = false) {
  const state = entity.state.recovery
  if (state.impulseTick !== entity.world.tick) {
    state.impulseTick = entity.world.tick
    state.impulseUsed = 0
  }
  const mass = entity.movement.tuning.mass
  const resisted = strong && entity.world.tick < state.resistUntil
  const magnitude = Math.min(launchTuning.maximumImpulse - state.impulseUsed,
    length(push) / mass * (resisted ? launchTuning.repeatedScale : 1))
  if (magnitude <= cut) return
  const accepted = strong && acceptLaunch(state, entity.world.tick, launchTuning.recovery / Math.sqrt(mass), launchTuning.resistance)
  if (accepted) state.canRebound = entity.role === 'pilot'
  state.impulseUsed += magnitude
  impulseMovement(entity.movement, scale(unit(push), magnitude))
  if (accepted && !self) {
    releaseGrapple(entity)
    entity.abilities.dash = undefined
    cancelPlunge(entity.movement)
    entity.abilities.landing = undefined
    entity.state.meleeSince = 0
    entity.state.swordSwing = undefined
    emitCombat(entity, { type: 'launch', point: chestPoint(entity), target: entity.id, direction: unit(push) })
  }
}

export function tryBouncePad(entity: Pilot, before: Vec3) {
  const { bouncePad: tuning } = pilotAbilities
  const ownPad = entity.abilities.pad
  if (ownPad && entity.world.tick >= ownPad.until) entity.abilities.pad = undefined
  const pads = entity.world.observed.flatMap(peer => peer.pad ? [peer.pad] : [])
  if (entity.abilities.pad) pads.push(entity.abilities.pad)
  for (const peer of otherPilots(entity)) {
    if (peer.abilities.pad) pads.push(peer.abilities.pad)
  }
  if (!pads.length) return
  for (const pad of pads.sort((a, b) => a.source.localeCompare(b.source))) {
    if (entity.world.tick >= pad.until || entity.world.tick < (entity.abilities.padReadyAt[pad.source] ?? 0)) continue
    const movement = entity.movement
    const radius = movement.tuning.radius
    const height = movement.height
    const anchor = vec(0, pad.normal.y > 0.6 ? radius : pad.normal.y < -0.6 ? height - radius : height * 0.62)
    const from = minus(plus(before, anchor), pad.point)
    const to = minus(plus(movement.position, anchor), pad.point)
    const entry = dot(from, pad.normal)
    const exit = dot(to, pad.normal)
    const depth = radius + 0.36
    const crossesPad = entry > 0 && exit <= depth && entry - exit >= cut
    let hitsCrossing = false
    if (crossesPad) {
      const progress = entry <= depth ? 1 : clamp((entry - depth) / (entry - exit), 0, 1)
      const point = plus(from, scale(minus(to, from), progress))
      const across = minus(point, scale(pad.normal, dot(point, pad.normal)))
      hitsCrossing = length(across) <= tuning.radius
    }
    let touchesGroundPad = false
    if (!hitsCrossing && movement.grounded && pad.normal.y > 0.6 && Math.abs(exit) <= radius + 0.08) {
      const fromAcross = minus(from, scale(pad.normal, dot(from, pad.normal)))
      const toAcross = minus(to, scale(pad.normal, dot(to, pad.normal)))
      const travel = minus(toAcross, fromAcross)
      const travelSq = dot(travel, travel)
      const progress = travelSq > cut * cut
        ? clamp(-dot(fromAcross, travel) / travelSq, 0, 1) : 1
      const closest = plus(fromAcross, scale(travel, progress))
      touchesGroundPad = length(closest) <= tuning.radius
    }
    if (!hitsCrossing && !touchesGroundPad) continue
    entity.abilities.padReadyAt[pad.source] = entity.world.tick + ticks(tuning.reuse)
    cancelPlunge(movement)
    movement.rocket.recovery = 0
    entity.abilities.dash = undefined
    movement.velocity = plus(scale(movement.velocity, 0.22), scale(pad.direction, tuning.speed / Math.sqrt(movement.tuning.mass)))
    if (length(movement.velocity) > tuning.speed) movement.velocity = scale(unit(movement.velocity), tuning.speed)
    if (movement.velocity.y > 0) {
      const lift = movement.velocity.y
      movement.velocity.y = 0
      impulseMovement(movement, vec(0, lift))
    }
    abilityCue(entity, 'bouncePad', 'bounce', pad.point, { to: plus(pad.point, scale(pad.direction, 1.8)) })
    break
  }
}

export function fieldForce(entity: Pilot) {
  const fields: GravityField[] = []
  if (entity.abilities.field) fields.push(entity.abilities.field)
  if (entity.world.tick >= entity.state.spawnProtectedUntil) {
    for (const peer of otherPilots(entity)) {
      if (peer.abilities.field) fields.push(peer.abilities.field)
    }
    for (const { field } of entity.world.observed) if (field) fields.push(field)
  }
  if (!fields.length) return
  const center = chestPoint(entity)
  let force = vec()
  for (const field of fields) force = plus(force, gravityPull(entity, center, field))
  const impulse = scale(force, 1 / entity.movement.tuning.mass)
  return length(impulse) > launchTuning.maximumImpulse ? scale(unit(impulse), launchTuning.maximumImpulse) : impulse
}

export function advanceField(entity: Pilot) {
  const field = entity.abilities.field
  if (!field) return
  if (entity.world.tick >= field.until) entity.abilities.field = undefined
  else for (const target of entity.world.dummies.values()) {
    if (!isDead(target.vitals)) {
      const push = gravityPull(entity, dummyStrikeOrigin(target), field)
      if (length(push) > cut) pushDummy(target, push)
    }
  }
}

function gravityPull(entity: Pilot, center: Vec3, field: GravityField) {
  const { radius, strength } = pilotAbilities.gravity
  const offset = minus(field.point, center)
  const distance = length(offset)
  if (entity.world.tick >= field.until || distance >= radius || !hasClearPath(entity.world.terrain, field.point, center)) return vec()
  const edge = 1 - distance / radius
  return scale(offset, strength * edge / Math.max(1.6, distance) * TICK)
}
