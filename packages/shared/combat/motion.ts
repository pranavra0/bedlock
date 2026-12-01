import { type Pilot, respawn, emitCombat, chestPoint } from './combatant'
import type { ArenaInput, CombatInput } from './combat-input'
import { validateAim, facingOf } from './aim'
import { ticks, combatTuning as t } from './rules'
import { TICK } from '../movement/tuning'
import { prepareParry, prepareSword, resolvePilotCombat } from './weapons'
import { swordTuning } from '../../content/weapons/pilot'
import { scale, unit, flat, length, plus, vec, type Vec3, minus } from '../movement/math'
import { pilotAbilities } from '../../content/abilities/pilot'
import { cut } from './terrain'
import { receiveImpulse, propulsionScale, recovering, fieldForce, tryBouncePad } from './status'
import { launchTuning } from './recovery'
import { applyDamage } from './damage'
import { meteorDamage } from './abilities'
import { advanceMark, resolveAbilities } from './casting'
import { enemyCombat } from './practice'
import type { MovementController } from '../movement/controller'

export function movePilot(entity: Pilot, input: ArenaInput) {
  entity.meteorImpact = undefined
  entity.aim.input = validateAim(input.aim)
  if (entity.role === 'mech') entity.aim.input.ads = false
  if (entity.world.tick > entity.weapon.fireAt + ticks(0.035)) entity.aim.recoil = Math.max(0, entity.aim.recoil - t.recoilRecovery * TICK)
  for (const target of entity.world.dummies) {
    if (target.health.dead && entity.world.tick >= target.health.respawnAt) target.reset(entity.world.tick)
    target.move(entity.world.tick, entity.world.terrain, entity.movement.collider)
  }
  if (entity.vitals.dead) {
    if (entity.vitals.respawnAt > 0 && entity.world.tick >= entity.vitals.respawnAt) respawn(entity)
    return false
  }

  const { combat } = input
  const m = entity.movement
  const grounded = m.grounded
  const mode = m.mode
  const movement = { ...input.movement, facing: facingOf(entity.aim.input.yaw), pitch: entity.aim.input.pitch }
  if (entity.role === 'pilot') {
    if (combat.parryPressed) prepareParry(entity)
    prepareSword(entity, combat)
  }
  const swing = entity.melee.swing
  let lunge = swing && entity.world.tick - swing.start < (swing.heavy ? swordTuning.heavyLungeTicks : swordTuning.lungeTicks)
    ? scale(unit(flat(swing.direction)), (swing.heavy ? swordTuning.heavyLunge : swordTuning.lunge)
      * (grounded || swing.heavy ? 1 : 0.72)) : undefined
  const dash = entity.abilities.dash
  if (dash) {
    const steer = length(movement.wish) ? movement.wish : dash.direction
    dash.direction = unit(plus(dash.direction, scale(steer, 0.035)))
    const distance = Math.min(dash.distance, pilotAbilities.rift.range * TICK / pilotAbilities.rift.duration)
    const available = m.displacementDistance(dash.direction, distance)
    lunge = scale(dash.direction, available)
    dash.distance -= available
    movement.boost = false
    if (available < distance - cut || dash.distance < cut || entity.world.tick >= dash.until) {
      entity.abilities.dash = undefined
      if (available >= distance - cut) receiveImpulse(entity, scale(dash.direction, pilotAbilities.rift.exitSpeed))
    }
  }
  const before = m.position
  const rebound = entity.options.experimentalCombat && entity.defense.recovery.canRebound && entity.world.tick < entity.defense.recovery.resistUntil
  m.step(movement, lunge, propulsionScale(entity), recovering(entity) ? launchTuning.steering : 1, fieldForce(entity), rebound)
  if (m.wallRebound) {
    entity.defense.recovery.canRebound = false
    emitCombat(entity, { type: 'rebound', point: chestPoint(entity), direction: m.wallRebound })
  }
  if (m.position.y < -10) {
    applyDamage(entity, { source: 'fall', target: entity.id, amount: entity.vitals.max,
      damageType: 'true', delivery: 'environment' })
    return false
  }
  movementEvents(entity, before, grounded, mode)
  tryBouncePad(entity, before)
  if (m.plunged && entity.role === 'pilot') {
    entity.meteorImpact = { point: m.position, damage: meteorDamage(m.plungeDrop) }
    if (movement.jumpHeld || movement.jump) {
      m.rocket.recovery = 0
      receiveImpulse(entity, vec(0, 11), false, true)
    }
  }
  entity.abilities.landing = m.rocket.plunge > 0 ? m.plungeLanding() : undefined
  entity.aim.rig.step(m, entity.aim.input, entity.aim.recoil)
  return true
}

export function resolvePilot(entity: Pilot, combat: CombatInput) {
  if (entity.vitals.dead) return
  advanceMark(entity)
  if (entity.role === 'mech') return
  resolveAbilities(entity, combat)
  resolvePilotCombat(entity, combat, entity.weapon.arsenal)
  for (const target of entity.world.dummies) {
    if (entity.vitals.dead) break
    if (!target.health.dead && target.behavior !== 'static') enemyCombat(entity, target)
  }
}

function movementEvents(entity: Pilot, before: Vec3, grounded: boolean, mode: MovementController['mode']) {
  const { position, grounded: onGround, mode: current } = entity.movement
  if (current === 'Boost' && current !== mode) emitCombat(entity, { type: 'boost', point: position })
  if (onGround && !grounded) emitCombat(entity, { type: 'land', point: position })
  if (onGround && (current === 'Run' || current === 'Crouch')) {
    entity.stride += length(flat(minus(position, before)))
    if (entity.stride >= 2.15) {
      entity.stride -= 2.15
      emitCombat(entity, { type: 'footstep', point: position, heavy: entity.role === 'mech' })
    }
  }
}
