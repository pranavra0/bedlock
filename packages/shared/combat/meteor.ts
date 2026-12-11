import { pilotAbilities } from '../../content/abilities/pilot'
import { down, rayTerrain } from '../movement/motor'
import { dot, flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { plungeLanding } from '../movement/plunge'
import { fallDeathOf } from '../physics/stage'
import { aimPose, facingOf, type AimInput } from './aim'
import type { LandingPreview } from './abilities'
import type { Pilot } from './combatant'

const tuning = pilotAbilities.meteor

export function meteorPlan(entity: Pilot, aim: AimInput) {
  const m = entity.movement
  const { position, tuning: { radius, collisionMargin } } = m
  if (m.grounded) {
    const direction = facingOf(aim.yaw)
    return { target: position, direction, landing: { point: position, direction } }
  }
  const { origin, direction, facing } = aimPose(entity.look.aimRig, m, position, aim, entity.look.recoil)
  const reach = tuning.range + length(minus(origin, position))
  const hit = rayTerrain(m, origin, direction, reach)
  const distance = hit && hit.normal.y < m.physics.walkableNormal
    ? Math.max(0, hit.timeOfImpact - radius - 2 * collisionMargin)
    : hit?.timeOfImpact ?? reach
  const aimed = plus(origin, scale(direction, distance))
  const offset = flat(minus(aimed, position))
  const horizontal = scale(unit(offset), Math.min(length(offset), tuning.range))
  const fallDeathY = fallDeathOf(m.physics.world)
  const depth = Math.max(0, position.y + collisionMargin - fallDeathY)
  const under = (across: Vec3) => {
    const probe = plus(plus(position, across), vec(0, collisionMargin))
    const ground = rayTerrain(m, probe, down, depth)
    if (ground && ground.normal.y >= m.physics.walkableNormal) return plus(probe, scale(down, ground.timeOfImpact))
    return undefined
  }
  const onReticle = hit && hit.normal.y >= m.physics.walkableNormal && aimed.y < position.y && length(offset) <= tuning.range
  const target = onReticle ? aimed : under(horizontal) ?? under(vec())
    ?? vec(position.x + horizontal.x, fallDeathY, position.z + horizontal.z)
  const point = plungeLanding(m, target)
  return { target, direction: facing, landing: point && { point, direction: facing } }
}

export const meteorOrigin = (point: Vec3) => plus(point, vec(0, 0.18))

export function meteorContains(landing: LandingPreview, point: Vec3) {
  const offset = minus(point, landing.point)
  if (Math.abs(offset.y) > tuning.hitHeight) return false
  const across = flat(offset)
  const distance = length(across)
  return distance <= tuning.radius
    || distance <= tuning.waveRange && dot(across, landing.direction) >= distance * Math.cos(tuning.waveHalfAngle)
}
