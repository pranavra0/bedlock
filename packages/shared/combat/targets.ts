import { createVitals, isDead, resetVitals } from "./rules"
import { terrainQueries } from '../physics/stage'
import RAPIER from '@dimforge/rapier3d-compat'
import { length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import type { KnockdownMark } from './abilities'
import type { Vitals } from './rules'

export interface TargetDefinition {
  id: string
  position: Vec3
  behavior?: 'static' | 'sparring' | 'drone'
  patrol?: { offset: Vec3; period: number; phase?: number; airborne?: boolean }
}

export const targetZones = [
  { headshot: false, center: vec(0, 0.72), size: vec(0.72, 1.2, 0.48) },
  { headshot: true, center: vec(0, 1.54), size: vec(0.42, 0.42, 0.42) },
]

export const upright = { x: 0, y: 0, z: 0, w: 1 }
export const targetHitboxes = targetZones.map(({ size }) => new RAPIER.Cuboid(size.x / 2, size.y / 2, size.z / 2))
const bumper = new RAPIER.Ball(0.36)

export interface Dummy {
  readonly id: string
  readonly definition: TargetDefinition
  readonly health: Vitals
  position: Vec3
  previous: Vec3
  velocity: Vec3
  strikeAt: number
  readyAt: number
  aimPoint?: Vec3
  knockedDownUntil: number
  mark?: KnockdownMark
  knocked: boolean
  practiceBehavior?: TargetDefinition['behavior']
}

export function createDummy(definition: TargetDefinition): Dummy {
  return {
    id: definition.id, definition, health: createVitals(), position: definition.position,
    previous: definition.position, velocity: vec(), strikeAt: 0, readyAt: 0, knockedDownUntil: 0, knocked: false,
  }
}

export function dummyBehavior(dummy: Dummy) { return dummy.practiceBehavior ?? dummy.definition.behavior ?? 'static' }

export function dummyStrikeOrigin(dummy: Dummy) { return plus(dummy.position, vec(0, 1.05)) }

export function resetDummy(dummy: Dummy, now: number) {
  resetVitals(dummy.health)
  dummy.position = dummy.previous = dummy.definition.position
  dummy.velocity = vec()
  dummy.strikeAt = 0
  dummy.readyAt = now + 45
  dummy.aimPoint = undefined
  dummy.knockedDownUntil = 0
  dummy.mark = undefined
  dummy.knocked = false
}

export function pushDummy(dummy: Dummy, velocity: Vec3) {
  dummy.velocity = plus(dummy.velocity, velocity)
  dummy.knocked = true
}

export function stepDummy(dummy: Dummy, now: number, world: RAPIER.World) {
  dummy.previous = dummy.position
  if (isDead(dummy.health)) return
  const patrol = dummy.definition.patrol
  const wave = patrol ? Math.sin(2 * Math.PI * (now * TICK / patrol.period + (patrol.phase ?? 0))) : 0
  const goal = patrol ? plus(dummy.definition.position, scale(patrol.offset, wave)) : dummy.definition.position
  if (patrol?.airborne && !dummy.knocked && dummy.knockedDownUntil <= now) {
    dummy.position = goal
    dummy.velocity = scale(minus(goal, dummy.previous), 1 / TICK)
    return
  }
  const toward = minus(goal, dummy.position)
  const knockedDown = now < dummy.knockedDownUntil
  const walking = !knockedDown && !dummy.knocked && (patrol || length(toward) > 0.04)
  if (!walking && !dummy.knocked && !knockedDown) return
  if (walking) {
    const stride = unit(vec(toward.x, 0, toward.z))
    const limit = (patrol ? Math.max(2.5, 2 * Math.PI * length(patrol.offset) / patrol.period) : 2)
    const pace = Math.min(limit, Math.hypot(toward.x, toward.z) / TICK)
    dummy.velocity = scale(stride, pace)
  }
  const horizontal = vec(dummy.velocity.x * TICK, 0, dummy.velocity.z * TICK)
  const travel = length(horizontal)
  if (travel > 0) {
    const direction = unit(horizontal)
    const hit = world.castShape(plus(dummy.position, vec(0, 0.56)), upright, direction, bumper,
      0.015, travel, false, undefined, terrainQueries)
    dummy.position = plus(dummy.position, scale(direction, hit ? hit.time_of_impact : travel))
    if (hit) dummy.velocity = vec(0, dummy.velocity.y, 0)
  }
  const fall = vec(0, -1)
  const cutoff = Math.max(0, -dummy.velocity.y * TICK) + 0.17
  const floor = world.castRay(new RAPIER.Ray(plus(dummy.position, vec(0, 0.16)), fall), cutoff,
    true, undefined, terrainQueries)
  if (dummy.velocity.y <= 0 && floor) {
    dummy.position = plus(dummy.position, vec(0, 0.16 - floor.timeOfImpact))
    dummy.velocity.y = 0
    if (dummy.knocked || knockedDown) {
      dummy.velocity = scale(dummy.velocity, 0.88)
      if (length(dummy.velocity) < 0.35) dummy.knocked = false
    }
  } else {
    dummy.knocked = true
    dummy.velocity.y -= 24 * TICK
    const vertical = vec(0, Math.sign(dummy.velocity.y))
    const rise = Math.abs(dummy.velocity.y * TICK)
    if (rise > 0) {
      const hit = world.castShape(plus(dummy.position, vec(0, 0.38)), upright, vertical, bumper,
        0.012, rise, false, undefined, terrainQueries)
      dummy.position = plus(dummy.position, scale(vertical, hit ? hit.time_of_impact : rise))
      if (hit) dummy.velocity.y = 0
    }
  }
  if (dummy.position.y < -10) resetDummy(dummy, now)
}
