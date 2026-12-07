import { emitCombat } from './events'
import { dot, length, minus, plus, scale, unit } from '../movement/math'
import { TICK } from '../movement/tuning'
import { cut, hasClearPath, stageSurface } from '../physics/stage'
import type { CastSolution } from './abilities'
import { chestPoint, aimPose, directionOf, validateAim, type AimInput } from './aim'
import { type Pilot } from './combatant'
import { clamp, isDead, seconds, ticks } from './rules'
import { grappleControl } from './components'
import { pilotAbilities } from '../../content/abilities/pilot'
import { dashOf, downUntil, tether, tetherOf } from './effects'
import { movementCancelAvailable, movementCommitment } from './recovery'
import { canSpendFuel } from '../movement/locomotion'
import { pilotMovementCancel } from '../../content/combat/pilot'

const tuning = pilotAbilities.grapple

export function grappleRemaining(entity: Pilot) {
  const { entities, tick, abilityCooldowns } = entity.world
  return abilityCooldowns ? seconds((entities.get(entity.id, grappleControl)?.readyAt ?? 0) - tick) : 0
}

export function solveGrapple(entity: Pilot, aim: AimInput = entity.look.aim): CastSolution {
  aim = validateAim(aim)
  const { terrain, entities, tick } = entity.world
  const from = chestPoint(entity.movement)
  const solution: CastSolution = { ability: 'grapple', from, to: from, direction: directionOf(aim.yaw, aim.pitch) }
  const { rocket } = entity.movement
  if (!entities.get(entity.id, grappleControl) || isDead(entity.vitals) || tetherOf(entity)
    || rocket.plunge > 0 || rocket.recovery > 0 || entity.movement.mantle || dashOf(entity)) solution.reason = 'Action in progress'
  else if (grappleRemaining(entity)) solution.reason = 'Cooldown'
  else if (tick < entity.defense.attackLockUntil || tick < downUntil(entity)) solution.reason = 'Attack recovery'
  else if (movementCommitment(entity)) {
    if (!movementCancelAvailable(entity)) solution.reason = 'Attack recovery'
    else if (!canSpendFuel(entity.movement, entity.movement.tuning.rocket.capacity * pilotMovementCancel.grappleFuelFraction)) {
      solution.reason = 'Insufficient fuel'
    }
  }
  if (solution.reason) return solution

  const { origin, direction } = aimPose(entity.look.aimRig, entity.movement, entity.movement.position, aim, entity.look.recoil)
  const hit = stageSurface(terrain, origin, direction, tuning.range + length(minus(origin, from)))
  if (!hit) {
    solution.reason = 'No anchor in range'
    return solution
  }
  solution.normal = hit.normal
  solution.to = plus(plus(origin, scale(direction, hit.timeOfImpact)), scale(hit.normal, 0.07))
  const offset = minus(solution.to, from)
  const distance = length(offset)
  solution.direction = unit(offset)
  if (distance > tuning.range) solution.reason = 'No anchor in range'
  else if (distance < tuning.minimum || dot(offset, direction) <= cut) solution.reason = 'Anchor too close'
  else if (!hasClearPath(terrain, from, solution.to)) solution.reason = 'Blocked by cover'
  return solution
}

export function attachGrapple(entity: Pilot, solution: CastSolution) {
  const { entities, tick, abilityCooldowns } = entity.world
  const control = entities.get(entity.id, grappleControl)
  if (!control) return
  const { from, to, normal, reason } = solution
  if (reason || !normal) return
  const distance = length(minus(to, from))
  const { minimum, preload, reelSpeed, stiffness, damping, maxPull, cooldown } = tuning
  entities.set(entity.id, tether, {
    minimum, reelSpeed, stiffness, damping, maxPull, cue: 'grapple',
    point: to, normal, startedAt: tick,
    restLength: Math.max(minimum, distance - Math.min(distance * 0.24, preload)),
  })
  if (abilityCooldowns) control.readyAt = tick + ticks(cooldown)
  const { casts } = entity.abilities.stats
  casts.grapple = (casts.grapple ?? 0) + 1
  emitCombat(entity, { type: 'ability', ability: 'grapple', source: entity.id, cue: 'cast', point: from, to })
}

export function releaseGrapple(entity: Pilot) {
  const grapple = tetherOf(entity)
  if (!grapple) return
  entity.world.entities.remove(entity.id, tether)
  emitCombat(entity, { type: 'ability', ability: grapple.cue, source: entity.id, cue: 'release', point: chestPoint(entity.movement), to: grapple.point })
}

export function grappleImpulse(entity: Pilot) {
  const grapple = tetherOf(entity)
  if (!grapple) return
  const { terrain, tick } = entity.world
  const from = chestPoint(entity.movement)
  const { point, normal } = grapple
  // Check the captured surface too, since fractured terrain can disappear without crossing the cable.
  const anchor = stageSurface(terrain, plus(point, scale(normal, 0.05)), scale(normal, -1), 0.19, false)
  if (!entity.world.entities.get(entity.id, grappleControl) || downUntil(entity) > tick
    || !anchor || dot(anchor.normal, normal) < 0.5
    || !hasClearPath(terrain, from, point)) {
    releaseGrapple(entity)
    return
  }
  grapple.restLength = Math.max(grapple.minimum, grapple.restLength - grapple.reelSpeed * TICK)
  const offset = minus(point, from)
  const distance = length(offset)
  const stretch = distance - grapple.restLength
  if (stretch <= 0) return

  // Hooke's law with damping along the cable. A slack cable carries no load.
  const axis = scale(offset, 1 / distance)
  const closingSpeed = dot(entity.movement.velocity, axis)
  const pull = clamp(grapple.stiffness * stretch - grapple.damping * closingSpeed, 0, grapple.maxPull)
  return scale(axis, pull * TICK / entity.movement.tuning.mass)
}
