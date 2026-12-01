import { pilotAbilities } from '../../content/abilities/pilot'
import { dot, length, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'

export function bankStep(velocity: Vec3) {
  const gravity = pilotAbilities.bankShot.gravity
  const next = plus(velocity, vec(0, -gravity * TICK))
  const travel = scale(plus(velocity, next), TICK / 2)
  return { velocity: next, direction: unit(travel), distance: length(travel) }
}

export function reflect(direction: Vec3, normal: Vec3) {
  return plus(direction, scale(normal, -2 * dot(direction, normal)))
}

export function bounce(velocity: Vec3, normal: Vec3) {
  return scale(reflect(velocity, normal), pilotAbilities.bankShot.bounceScale)
}
