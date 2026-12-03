import { emitCombat } from './events'
import { dot, length, minus, plus, scale, unit } from '../movement/math'
import { TICK } from '../movement/tuning'
import { cut, hasClearPath, stageSurface } from '../physics/stage'
import type { CastSolution } from './abilities'
import { chestPoint, aimPose, type AimInput } from './aim'
import { type Pilot } from './combatant'
import { clamp } from './rules'
import { downUntil, tether, tetherOf, type Tether } from './effects'

type TetherTuning = Pick<Tether, 'minimum' | 'reelSpeed' | 'stiffness' | 'damping' | 'maxPull'> & {
  range: number
  preload: number
}

export function aimGrapple(entity: Pilot, aim: AimInput, solution: CastSolution, tuning: TetherTuning) {
  const { terrain } = entity.world
  const { from } = solution
  const { origin, direction } = aimPose(entity.look.aimRig, entity.movement, entity.movement.position, aim, entity.look.recoil)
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

export function attachGrapple(entity: Pilot, { ability, from, to, normal }: CastSolution, config: TetherTuning) {
  const distance = length(minus(to, from))
  const { minimum, preload, reelSpeed, stiffness, damping, maxPull } = config
  entity.world.entities.set(entity.id, tether, {
    minimum, reelSpeed, stiffness, damping, maxPull, cue: ability,
    point: to, normal: normal!, startedAt: entity.world.tick,
    restLength: Math.max(minimum, distance - Math.min(distance * 0.24, preload)),
  })
  emitCombat(entity, { type: 'ability', ability, source: entity.id, cue: 'cast', point: from, to })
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
  if (entity.role !== 'pilot' || downUntil(entity) > tick
    || !entity.abilities.slots.includes(grapple.cue) || !anchor || dot(anchor.normal, normal) < 0.5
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
