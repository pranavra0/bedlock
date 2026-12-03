import { pilotAbilities } from '../../content/abilities/pilot'
import { dot, length, minus, plus, scale, unit } from '../movement/math'
import { TICK } from '../movement/tuning'
import { cut, hasClearPath, stageSurface } from '../physics/stage'
import type { CastSolution } from './abilities'
import { aimPose, type AimInput } from './aim'
import { chestPoint, emitCombat, type Pilot } from './combatant'
import { clamp } from './rules'

const tuning = pilotAbilities.grapple

export function aimGrapple(entity: Pilot, aim: AimInput, solution: CastSolution) {
  const { terrain } = entity.world
  const { from } = solution
  const { origin, direction } = aimPose(entity.state.aimRig, entity.movement, entity.movement.position, aim, entity.state.recoil)
  const hit = stageSurface(terrain, origin, direction, tuning.range + length(minus(origin, from)))
  if (!hit) {
    solution.reason = 'No anchor in range'
    return
  }
  solution.normal = hit.normal
  solution.to = plus(plus(origin, scale(direction, hit.timeOfImpact)), scale(hit.normal, 0.07))
  const offset = minus(solution.to, from)
  const distance = length(offset)
  solution.direction = unit(offset)
  if (distance > tuning.range) solution.reason = 'No anchor in range'
  else if (distance < tuning.minimum || dot(offset, direction) <= cut) solution.reason = 'Anchor too close'
  else if (!hasClearPath(terrain, from, solution.to)) solution.reason = 'Blocked by cover'
}

export function attachGrapple(entity: Pilot, { from, to, normal }: CastSolution) {
  const distance = length(minus(to, from))
  entity.abilities.grapple = {
    point: to, normal: normal!, startedAt: entity.world.tick,
    restLength: Math.max(tuning.minimum, distance - Math.min(distance * 0.24, tuning.preload)),
  }
  emitCombat(entity, { type: 'ability', ability: 'grapple', source: entity.id, cue: 'cast', point: from, to })
}

export function releaseGrapple(entity: Pilot) {
  const grapple = entity.abilities.grapple
  if (!grapple) return
  entity.abilities.grapple = undefined
  emitCombat(entity, { type: 'ability', ability: 'grapple', source: entity.id, cue: 'release', point: chestPoint(entity), to: grapple.point })
}

export function grappleImpulse(entity: Pilot) {
  const grapple = entity.abilities.grapple
  if (!grapple) return
  const { terrain, tick } = entity.world
  const from = chestPoint(entity)
  const { point, normal } = grapple
  // Check the captured surface too, since fractured terrain can disappear without crossing the cable.
  const anchor = stageSurface(terrain, plus(point, scale(normal, 0.05)), scale(normal, -1), 0.19, false)
  if (entity.role !== 'pilot' || entity.abilities.knockedDownUntil > tick
    || !entity.abilities.slots.includes('grapple') || !anchor || dot(anchor.normal, normal) < 0.5
    || !hasClearPath(terrain, from, point)) {
    releaseGrapple(entity)
    return
  }
  grapple.restLength = Math.max(tuning.minimum, grapple.restLength - tuning.reelSpeed * TICK)
  const offset = minus(point, from)
  const distance = length(offset)
  const stretch = distance - grapple.restLength
  if (stretch <= 0) return

  // Hooke's law with damping along the cable. A slack cable carries no load.
  const axis = scale(offset, 1 / distance)
  const closingSpeed = dot(entity.movement.velocity, axis)
  const pull = clamp(tuning.stiffness * stretch - tuning.damping * closingSpeed, 0, tuning.maxPull)
  return scale(axis, pull * TICK / entity.movement.tuning.mass)
}
