import RAPIER from '@dimforge/rapier3d-compat'
import { length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import { castStageShape, stageRays } from '../physics/stage-queries'
import { contactGeometry, health, hurtbox, motionController, practiceMotor } from './components'
import { addGuidanceTarget } from './guidance'
import { createVitals, isDead, resetVitals, type Vitals } from './rules'
import { addBody, sumImpulses, takeForce } from './spatial'
import { chilled, chillOf, chillTarget } from './traction'
import type { CombatWorld } from './world'

export function cancelStrike(target: Dummy) {
  target.strikeAt = 0
  target.aimPoint = target.lunge = undefined
}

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

export const targetHitboxes = targetZones.map(({ center, headshot, size }) => ({
  center, headshot, shape: new RAPIER.Cuboid(size.x / 2, size.y / 2, size.z / 2),
}))
const bumper = new RAPIER.Ball(0.36)

export interface Dummy {
  readonly kind: 'dummy'
  readonly world: CombatWorld
  readonly id: string
  readonly definition: TargetDefinition
  readonly vitals: Vitals
  position: Vec3
  previous: Vec3
  velocity: Vec3
  strikeAt: number
  readyAt: number
  aimPoint?: Vec3
  lunge?: Vec3
  knocked: boolean
  practiceBehavior?: TargetDefinition['behavior']
}

export function spawnDummy(world: CombatWorld, definition: TargetDefinition): Dummy {
  const id = world.entities.create(definition.id)
  const dummy: Dummy = {
    world, kind: 'dummy', id: definition.id, definition, vitals: createVitals(), position: definition.position,
    previous: definition.position, velocity: vec(), strikeAt: 0, readyAt: 0, knocked: false,
  }
  world.entities.set(id, practiceMotor, dummy)
  world.entities.set(id, motionController, 'practice')
  world.entities.set(id, health, dummy.vitals)
  world.entities.set(id, hurtbox, { target: dummy, parts: () => targetHitboxes })
  world.entities.set(id, chillTarget, true)
  addGuidanceTarget(world, id, () => dummyStrikeOrigin(dummy))
  world.entities.set(id, contactGeometry, () => targetHitboxes)
  addBody(world, id, dummy, dummy, {
    center: () => dummyStrikeOrigin(dummy),
    available: source => !isDead(dummy.vitals) && world.policy.allowsInfluence?.(source, id) !== false,
    impulse: contributions => pushDummy(dummy, sumImpulses(contributions)),
  })
  return dummy
}

export function dummyBehavior(dummy: Dummy) { return dummy.practiceBehavior ?? dummy.definition.behavior ?? 'static' }

export function dummyStrikeOrigin(dummy: Dummy) { return plus(dummy.position, vec(0, 1.05)) }

export function resetDummy(dummy: Dummy, now: number) {
  dummy.world.entities.remove(dummy.id, chilled)
  resetVitals(dummy.vitals)
  dummy.position = dummy.previous = dummy.definition.position
  dummy.velocity = vec()
  cancelStrike(dummy)
  dummy.readyAt = now + 45
  dummy.knocked = false
}

export function pushDummy(dummy: Dummy, velocity: Vec3) {
  dummy.velocity = plus(dummy.velocity, velocity)
  dummy.knocked = true
}

export function stepDummy(dummy: Dummy, now: number, world: RAPIER.World) {
  dummy.previous = dummy.position
  if (isDead(dummy.vitals)) return
  const chill = chillOf(dummy.world, dummy.id)
  const patrol = dummy.definition.patrol
  const wave = patrol ? Math.sin(2 * Math.PI * (now * TICK / patrol.period + (patrol.phase ?? 0))) : 0
  const goal = patrol ? plus(dummy.definition.position, scale(patrol.offset, wave)) : dummy.definition.position
  if (patrol?.airborne && !dummy.knocked) {
    const desired = scale(minus(goal, dummy.previous), 1 / TICK)
    if (chill) {
      const pace = 2 * Math.PI * length(patrol.offset) / patrol.period
      const drive = scale(minus(scale(unit(desired), Math.min(pace, length(desired))), dummy.velocity), chill.steering * TICK)
      dummy.velocity = plus(dummy.velocity, drive)
      const travel = length(dummy.velocity) * TICK
      const heading = unit(dummy.velocity)
      const hit = travel > 0 && castStageShape(world, dummyStrikeOrigin(dummy), heading, bumper, 0.012, travel, false)
      dummy.position = plus(dummy.position, scale(heading, hit ? hit.time_of_impact : travel))
      if (hit) dummy.velocity = vec()
    } else {
      dummy.position = goal
      dummy.velocity = desired
    }
    return
  }
  const toward = minus(goal, dummy.position)
  const walking = !dummy.knocked && !dummy.lunge && (patrol || length(toward) > 0.04)
  if (!walking && !dummy.knocked) return
  if (walking) {
    const stride = unit(vec(toward.x, 0, toward.z))
    const limit = (patrol ? Math.max(2.5, 2 * Math.PI * length(patrol.offset) / patrol.period) : 2)
    const pace = Math.min(limit, Math.hypot(toward.x, toward.z) / TICK)
    const desired = scale(stride, pace)
    dummy.velocity = chill ? plus(dummy.velocity, scale(minus(desired, dummy.velocity), chill.steering * TICK)) : desired
  }
  const horizontal = vec(dummy.velocity.x * TICK, 0, dummy.velocity.z * TICK)
  const travel = length(horizontal)
  if (travel > 0) {
    if (slideDummy(dummy, world, unit(horizontal), travel)) dummy.velocity = vec(0, dummy.velocity.y, 0)
  }
  const fall = vec(0, -1)
  const cutoff = Math.max(0, -dummy.velocity.y * TICK) + 0.17
  const floor = stageRays.cast(world, plus(dummy.position, vec(0, 0.16)), fall, cutoff)
  if (dummy.velocity.y <= 0 && floor) {
    dummy.position = plus(dummy.position, vec(0, 0.16 - floor.timeOfImpact))
    dummy.velocity.y = 0
    if (dummy.knocked) {
      dummy.velocity = scale(dummy.velocity, 1 - 0.12 * (chill?.drag ?? 1))
      if (length(dummy.velocity) < 0.35) dummy.knocked = false
    }
  } else {
    dummy.knocked = true
    dummy.velocity.y -= 24 * TICK
    const vertical = vec(0, Math.sign(dummy.velocity.y))
    const rise = Math.abs(dummy.velocity.y * TICK)
    if (rise > 0) {
      const hit = castStageShape(world, plus(dummy.position, vec(0, 0.38)), vertical, bumper, 0.012, rise, false)
      dummy.position = plus(dummy.position, scale(vertical, hit ? hit.time_of_impact : rise))
      if (hit) dummy.velocity.y = 0
    }
  }
  if (dummy.position.y < -10) resetDummy(dummy, now)
}

export function slideDummy(dummy: Dummy, world: RAPIER.World, direction: Vec3, travel: number) {
  const hit = castStageShape(world, plus(dummy.position, vec(0, 0.56)), direction, bumper, 0.015, travel, false)
  dummy.position = plus(dummy.position, scale(direction, hit ? hit.time_of_impact : travel))
  return hit
}

export function stepPracticeTargets(world: CombatWorld) {
  for (const target of world.entities.values(practiceMotor)) {
    if (isDead(target.vitals) && world.tick >= target.vitals.respawnAt) resetDummy(target, world.tick)
    const delta = takeForce(world, target.id)
    if (delta && !isDead(target.vitals)) pushDummy(target, delta)
    stepDummy(target, world.tick, world.terrain)
  }
}
