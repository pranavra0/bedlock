import RAPIER from '@dimforge/rapier3d-compat'
import { titanMovement } from '../../content/mechs/titan'
import { dot, flat, length, minus, plus, scale, unit, vec, type Vec3 } from './math'
import { groundPosition, terrainQueries, upright } from '../physics/stage'
import { displacementContact, slideAgainstTerrain, syncCollider, up, type MovementMotor } from './motor'
import { TICK } from './tuning'

/**
 * The Titan's local motor adapter for placement: the shared motor knows nothing about a pilot growing
 * into a body four times its height, so the clearance search lives here.
 */
const clearanceRings = [0, 2, 4, 6, 9, 12, 16]
const clearanceSkin = 0.06

function titanCapsule() {
  return new RAPIER.Capsule(titanMovement.standingHeight / 2 - titanMovement.radius, titanMovement.radius + clearanceSkin)
}

/** True when the Titan's standing capsule fits with its feet at `feet`. */
export function titanFits(terrain: RAPIER.World, feet: Vec3, capsule = titanCapsule()) {
  const center = plus(feet, vec(0, titanMovement.standingHeight / 2 + clearanceSkin))
  return !terrain.intersectionWithShape(center, upright, capsule, undefined, terrainQueries)
}

/**
 * Where a pilot growing into the Titan at `feet` ends up: the spot itself when the Titan fits there,
 * otherwise the nearest spot that fits, searched in rings around it in a fixed order. A grounded spot
 * keeps the search on the ground. Returns undefined when nothing fits, so the caller can fall back.
 */
export function titanClearance(terrain: RAPIER.World, feet: Vec3, grounded: boolean, contains?: (point: Vec3) => boolean) {
  const capsule = titanCapsule()
  for (const radius of clearanceRings) {
    const samples = radius ? Math.max(8, Math.round(radius * 3)) : 1
    for (let index = 0; index < samples; index++) {
      const angle = index / samples * Math.PI * 2
      const probe = plus(feet, vec(Math.sin(angle) * radius, 0, Math.cos(angle) * radius))
      if (contains && !contains(probe)) continue
      const site = grounded ? groundPosition(terrain, plus(probe, vec(0, 0.6)), 3.5) : probe
      if (site && titanFits(terrain, site, capsule)) return site
    }
  }
  return undefined
}

/** Places a carried motor at `feet`, moving with its carrier. The carried character takes no steps of its own. */
export function holdMotor(motor: MovementMotor, feet: Vec3, velocity: Vec3) {
  motor.position = { ...feet }
  motor.velocity = { ...velocity }
  motor.acceleration = vec()
  motor.grounded = motor.sliding = false
  motor.coyoteTime = 0
  motor.mantle = null
  motor.surfaceNormal = up
  motor.mode = 'Launch'
  syncCollider(motor)
}

/**
 * A thrown character flies as a free body: gravity, and a bounce off whatever terrain it meets.
 * Returns true once it settles on walkable ground.
 */
export function stepThrownMotor(motor: MovementMotor, restitution: number, stopSpeed: number) {
  const before = motor.velocity
  let velocity = plus(motor.velocity, vec(0, -motor.tuning.gravity * TICK))
  const distance = length(velocity) * TICK
  motor.mode = 'Launch'
  if (distance < 1e-6) {
    motor.velocity = velocity
    return false
  }
  const direction = unit(velocity)
  const hit = displacementContact(motor, direction, distance, false)
  if (!hit) {
    slideAgainstTerrain(motor, scale(direction, distance), false, false)
    motor.velocity = velocity
    release(motor)
    motor.acceleration = scale(minus(motor.velocity, before), 1 / TICK)
    return false
  }
  slideAgainstTerrain(motor, scale(direction, Math.max(0, hit.time_of_impact - motor.tuning.collisionMargin)), false, false)
  const normal = hit.normal1
  const into = dot(velocity, normal)
  if (into < 0) {
    const tangent = minus(velocity, scale(normal, into))
    velocity = plus(scale(tangent, 0.85), scale(normal, -into * restitution))
  }
  motor.velocity = velocity
  release(motor)
  motor.acceleration = scale(minus(motor.velocity, before), 1 / TICK)
  if (normal.y < motor.physics.walkableNormal || -into * restitution >= stopSpeed) return false
  motor.velocity = scale(flat(velocity), 0.6)
  slideAgainstTerrain(motor, vec(0, -0.05), true)
  return true
}

function release(motor: MovementMotor) {
  motor.grounded = motor.sliding = false
  motor.coyoteTime = motor.jumpBuffer = 0
  motor.surfaceNormal = up
}
