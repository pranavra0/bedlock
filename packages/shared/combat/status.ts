import { cancelPlunge } from '../movement/locomotion'
import { impulseMovement } from '../movement/motor'
import { dummyStrikeOrigin, pushDummy } from "./targets"
import { isDead } from "./rules"
import { type Pilot, emitCombat, chestPoint, otherPilots } from './combatant'
import { launchTuning, acceptLaunch } from './recovery'
import { type Vec3, length, scale, unit, vec, minus, plus, dot } from '../movement/math'
import { cut, visible } from './terrain'
import { pilotAbilities } from '../../content/abilities/pilot'
import { clamp, ticks } from './rules'
import { abilityCue } from './casting'
import type { GravityField } from './abilities'
import { TICK } from '../movement/tuning'

export function guarding(entity: Pilot) { return !isDead(entity.vitals) && entity.world.tick < entity.defense.guard.until }

export function recovering(entity: Pilot) { return entity.world.tick < entity.defense.recovery.until }

export function knockedDown(entity: Pilot) { return entity.world.tick < entity.abilities.knockedDownUntil }

export function knockdownAvailableAt(entity: Pilot) { return Math.max(entity.life.protectedUntil, entity.defense.recovery.resistUntil, (entity.abilities.mark?.at ?? -1) + 1) }

export function propulsionScale(entity: Pilot) { return knockedDown(entity) ? entity.movement.tuning.propulsionResistance
  : recovering(entity) ? launchTuning.steering : 1 }

export function receiveImpulse(entity: Pilot, push: Vec3, strong = false, self = false) {
  const state = entity.defense.recovery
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
    entity.abilities.dash = undefined
    cancelPlunge(entity.movement)
    entity.abilities.landing = undefined
    entity.melee.heldSince = 0
    entity.melee.swing = undefined
    emitCombat(entity, { type: 'launch', point: chestPoint(entity), target: entity.id, direction: unit(push) })
  }
}

export function tryBouncePad(entity: Pilot, before: Vec3) {
  const { bouncePad: tuning } = pilotAbilities
  const ownPad = entity.abilities.pad
  if (ownPad && entity.world.tick >= ownPad.until) entity.abilities.pad = undefined
  const pads = [...entity.world.remotePads]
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
    if (entry <= 0 || exit > depth || entry - exit < cut) continue
    const progress = entry <= depth ? 1 : clamp((entry - depth) / (entry - exit), 0, 1)
    const point = plus(from, scale(minus(to, from), progress))
    const across = minus(point, scale(pad.normal, dot(point, pad.normal)))
    if (length(across) > tuning.radius) continue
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
  if (entity.world.tick >= entity.life.protectedUntil) {
    for (const peer of otherPilots(entity)) {
      if (peer.abilities.field) fields.push(peer.abilities.field)
    }
    fields.push(...entity.world.remoteFields)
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
    if (!isDead(target.health)) {
      const push = gravityPull(entity, dummyStrikeOrigin(target), field)
      if (length(push) > cut) pushDummy(target, push)
    }
  }
}

function gravityPull(entity: Pilot, center: Vec3, field: GravityField) {
  const { radius, strength } = pilotAbilities.gravity
  const offset = minus(field.point, center)
  const distance = length(offset)
  if (entity.world.tick >= field.until || distance >= radius || !visible(entity, field.point, center)) return vec()
  const edge = 1 - distance / radius
  return scale(offset, strength * edge * edge / Math.max(1.6, distance) * TICK)
}
