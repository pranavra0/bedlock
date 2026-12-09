import { dot, length, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import type { FlightDefinition } from '../../content/weapons/projectiles'
import { sweepStage } from '../physics/stage'
import { sphereShape } from './hitboxes'
import type { CombatWorld } from './world'
import type { Collider } from './flight-components'

export function ballisticStep(velocity: Vec3, gravity: number) {
  const next = plus(velocity, vec(0, -gravity * TICK))
  const travel = scale(plus(velocity, next), TICK / 2)
  return { velocity: next, direction: unit(travel), distance: length(travel) }
}

export function flightTerrain(world: CombatWorld, position: Vec3, direction: Vec3, collider: Collider, travel: number) {
  const hit = sweepStage(world.terrain, position, direction, sphereShape(collider.radius), travel)
  let contact = hit && { time: hit.time_of_impact, normal: hit.normal1 }
  if (collider.arenaBounded && world.arenaBounds) {
    for (const axis of ['x', 'z'] as const) {
      const speed = direction[axis]
      if (Math.abs(speed) < 1e-6) continue
      const side = Math.sign(speed)
      const edge = side * (world.arenaBounds[axis] - collider.radius)
      const time = Math.max(0, (edge - position[axis]) / speed)
      if (time >= (contact?.time ?? travel)) continue
      const normal = vec()
      normal[axis] = -side
      contact = { time, normal }
    }
  }
  return contact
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
