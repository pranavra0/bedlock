import { dot, length, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import type { FlightDefinition } from '../../content/weapons/projectiles'

export function ballisticStep(velocity: Vec3, gravity: number) {
  const next = plus(velocity, vec(0, -gravity * TICK))
  const travel = scale(plus(velocity, next), TICK / 2)
  return { velocity: next, direction: unit(travel), distance: length(travel) }
}

export function reflect(direction: Vec3, normal: Vec3) {
  return plus(direction, scale(normal, -2 * dot(direction, normal)))
}

export function bounce(velocity: Vec3, normal: Vec3, response: NonNullable<FlightDefinition['bounce']>) {
  if (response.tangentialLoss) return scale(reflect(velocity, normal), response.restitution)
  const incoming = dot(velocity, normal)
  if (incoming >= 0) return velocity
  const outgoing = Math.max(-incoming * response.restitution, normal.y > 0.55 ? response.minimumLift ?? 0 : 0)
  return plus(velocity, scale(normal, outgoing - incoming))
}
