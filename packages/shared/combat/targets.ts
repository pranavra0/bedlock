import { terrainQueries } from '../physics/stage'
import RAPIER from '@dimforge/rapier3d-compat'
import { length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import type { KnockdownMark } from './abilities'
import { Vitals } from './rules'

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

export class TargetDummy {
  readonly health = new Vitals()
  position: Vec3
  previous: Vec3
  velocity = vec()
  strikeAt = 0
  readyAt = 0
  aimPoint: Vec3 | undefined
  knockedDownUntil = 0
  mark?: KnockdownMark
  private knocked = false

  constructor(readonly definition: TargetDefinition) {
    this.position = this.previous = definition.position
  }

  get id() { return this.definition.id }
  practiceBehavior?: TargetDefinition['behavior']
  get behavior() { return this.practiceBehavior ?? this.definition.behavior ?? 'static' }
  get strikeOrigin() { return plus(this.position, vec(0, 1.05)) }

  reset(now: number) {
    this.health.reset()
    this.position = this.previous = this.definition.position
    this.velocity = vec()
    this.strikeAt = 0
    this.readyAt = now + 45
    this.aimPoint = undefined
    this.knockedDownUntil = 0
    this.mark = undefined
    this.knocked = false
  }

  knockback(velocity: Vec3) {
    this.velocity = plus(this.velocity, velocity)
    this.knocked = true
  }

  move(now: number, world: RAPIER.World, player: RAPIER.Collider) {
    this.previous = this.position
    if (this.health.dead) return
    const patrol = this.definition.patrol
    const wave = patrol ? Math.sin(2 * Math.PI * (now * TICK / patrol.period + (patrol.phase ?? 0))) : 0
    const goal = patrol ? plus(this.definition.position, scale(patrol.offset, wave)) : this.definition.position
    if (patrol?.airborne && !this.knocked && this.knockedDownUntil <= now) {
      this.position = goal
      this.velocity = scale(minus(goal, this.previous), 1 / TICK)
      return
    }
    const toward = minus(goal, this.position)
    const knockedDown = now < this.knockedDownUntil
    const walking = !knockedDown && !this.knocked && (patrol || length(toward) > 0.04)
    if (!walking && !this.knocked && !knockedDown) return
    if (walking) {
      const stride = unit(vec(toward.x, 0, toward.z))
      const limit = (patrol ? Math.max(2.5, 2 * Math.PI * length(patrol.offset) / patrol.period) : 2)
      const pace = Math.min(limit, Math.hypot(toward.x, toward.z) / TICK)
      this.velocity = scale(stride, pace)
    }
    const horizontal = vec(this.velocity.x * TICK, 0, this.velocity.z * TICK)
    const travel = length(horizontal)
    if (travel > 0) {
      const direction = unit(horizontal)
      const hit = world.castShape(plus(this.position, vec(0, 0.56)), upright, direction, bumper,
        0.015, travel, false, undefined, terrainQueries, player)
      this.position = plus(this.position, scale(direction, hit ? hit.time_of_impact : travel))
      if (hit) this.velocity = vec(0, this.velocity.y, 0)
    }
    const fall = vec(0, -1)
    const cutoff = Math.max(0, -this.velocity.y * TICK) + 0.17
    const floor = world.castRay(new RAPIER.Ray(plus(this.position, vec(0, 0.16)), fall), cutoff,
      true, undefined, terrainQueries, player)
    if (this.velocity.y <= 0 && floor) {
      this.position = plus(this.position, vec(0, 0.16 - floor.timeOfImpact))
      this.velocity.y = 0
      if (this.knocked || knockedDown) {
        this.velocity = scale(this.velocity, 0.88)
        if (length(this.velocity) < 0.35) this.knocked = false
      }
    } else {
      this.knocked = true
      this.velocity.y -= 24 * TICK
      const vertical = vec(0, Math.sign(this.velocity.y))
      const rise = Math.abs(this.velocity.y * TICK)
      if (rise > 0) {
        const hit = world.castShape(plus(this.position, vec(0, 0.38)), upright, vertical, bumper,
          0.012, rise, false, undefined, terrainQueries, player)
        this.position = plus(this.position, scale(vertical, hit ? hit.time_of_impact : rise))
        if (hit) this.velocity.y = 0
      }
    }
    if (this.position.y < -10) this.reset(now)
  }
}
