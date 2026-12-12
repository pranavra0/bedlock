import { vec, type Vec3, plus, dot, reject, flat } from './math'
import RAPIER from '@dimforge/rapier3d-compat'
import { pilotMovement } from './pilot'
import { characterGroups, terrainQueries } from '../physics/stage'
import { castStageShape, stageRays } from '../physics/stage-queries'
import { TICK } from './tuning'
import type { TraversalState } from './traversal'

export const down = vec(0, -1, 0)

export const up = vec(0, 1, 0)

const cameraProbe = new RAPIER.Ball(0.20)

export type MovementMode = 'Idle' | 'Run' | 'Crouch' | 'Slide' | 'Wall run' | 'Jump' | 'Wall jump'
  | 'Mantle' | 'Airborne' | 'Launch' | 'Boost' | 'Plunge' | 'Grind'

interface RocketState {
  fuel: number
  refuelIn: number
  boosting: boolean
  direction: Vec3
  depleted: boolean
  plunge: 0 | 1
  plungeStartY?: number
  plungeTarget?: Vec3
  plungeFacing?: Vec3
  recovery: number
}

export interface MovementState {
  position: Vec3
  velocity: Vec3
  acceleration: Vec3
  grounded: boolean
  surfaceNormal: Vec3
  height: number
  jumpBuffer: number
  coyoteTime: number
  /** Seconds left of the push-off cue after a wall jump. Presentation reads it. */
  wallKick: number
  sliding: boolean
  mode: MovementMode
  airMode: MovementMode
  lastWall: number | null
  lastWallNormal: Vec3 | null
  rocket: RocketState
  /** Rails, pads and other map infrastructure. See `traversal.ts`. */
  traversal: TraversalState
  mantle: null | {
    start: Vec3
    midpoint: Vec3
    end: Vec3
    elapsed: number
    duration: number
    exitVelocity: Vec3
  }
}

export interface MovementMotor extends MovementState {
  tuning: typeof pilotMovement
  readonly physics: {
    world: RAPIER.World
    solver: RAPIER.KinematicCharacterController
    collider: RAPIER.Collider
    standing: RAPIER.Capsule
    crouching: RAPIER.Capsule
    walkableNormal: number
    contact: RAPIER.CharacterCollision
  }
  plunged: boolean
  plungeDrop: number
  plungeImpactSpeed: number
}

export function createMotor(world: RAPIER.World, spawn: Vec3, tuning = pilotMovement): MovementMotor {
  const standing = new RAPIER.Capsule(tuning.standingHeight / 2 - tuning.radius, tuning.radius)
  const solver = world.createCharacterController(tuning.collisionMargin)
  solver.setMaxSlopeClimbAngle(tuning.maxSlope)
  solver.setMinSlopeSlideAngle(tuning.maxSlope)
  const motor: MovementMotor = {
    position: { ...spawn }, velocity: vec(), acceleration: vec(), grounded: false, surfaceNormal: up,
    height: tuning.standingHeight, jumpBuffer: 0, coyoteTime: 0, wallKick: 0, sliding: false, mode: 'Idle', airMode: 'Airborne',
    lastWall: null, lastWallNormal: null, rocket: fullRocket(tuning), traversal: freshTraversal(), mantle: null,
    tuning, plunged: false, plungeDrop: 0, plungeImpactSpeed: 0,
    physics: {
      world, solver, standing,
      crouching: new RAPIER.Capsule(tuning.crouchingHeight / 2 - tuning.radius, tuning.radius),
      collider: world.createCollider(new RAPIER.ColliderDesc(standing).setCollisionGroups(characterGroups)),
      walkableNormal: Math.cos(tuning.maxSlope), contact: new RAPIER.CharacterCollision(),
    },
  }
  syncCollider(motor)
  return motor
}

export function disposeMotor(motor: MovementMotor) {
  motor.physics.world.removeCharacterController(motor.physics.solver)
  motor.physics.world.removeCollider(motor.physics.collider, true)
}

/**
 * Switches the motor's tuning. A profile with the same body (a pilot changing rigs) keeps the motor's state;
 * a different body (the Titan) rebuilds the collider and resets movement.
 */
export function setMovementProfile(motor: MovementMotor, tuning: typeof pilotMovement) {
  if (motor.tuning === tuning) return
  const previous = motor.tuning
  motor.tuning = tuning
  if (previous.radius === tuning.radius && previous.standingHeight === tuning.standingHeight
    && previous.crouchingHeight === tuning.crouchingHeight && previous.maxSlope === tuning.maxSlope) {
    motor.rocket.fuel = Math.min(motor.rocket.fuel, tuning.rocket.capacity)
    return
  }
  motor.physics.walkableNormal = Math.cos(tuning.maxSlope)
  motor.physics.standing = new RAPIER.Capsule(tuning.standingHeight / 2 - tuning.radius, tuning.radius)
  motor.physics.crouching = new RAPIER.Capsule(tuning.crouchingHeight / 2 - tuning.radius, tuning.radius)
  motor.physics.world.removeCollider(motor.physics.collider, true)
  motor.physics.collider = motor.physics.world.createCollider(new RAPIER.ColliderDesc(motor.physics.standing).setCollisionGroups(characterGroups))
  resetMovement(motor, motor.position)
}

export function resetMovement(motor: MovementMotor, spawn: Vec3) {
  motor.position = { ...spawn }
  motor.velocity = vec()
  motor.acceleration = vec()
  setHeight(motor, motor.tuning.standingHeight)
  syncCollider(motor)
  motor.grounded = false
  motor.surfaceNormal = up
  motor.sliding = false
  motor.jumpBuffer = 0
  motor.coyoteTime = 0
  motor.wallKick = 0
  motor.mantle = null
  motor.mode = 'Idle'
  motor.rocket = fullRocket(motor.tuning)
  motor.traversal = freshTraversal()
  motor.plunged = false
  motor.plungeDrop = motor.plungeImpactSpeed = 0
  clearWallContact(motor)
}

export function impulseMovement(motor: MovementMotor, velocity: Vec3) {
  motor.velocity = plus(motor.velocity, velocity)
  if (velocity.y > 0) {
    motor.grounded = false
    motor.sliding = false
    motor.coyoteTime = 0
  }
}

export function displacementDistance(motor: MovementMotor, direction: Vec3, range: number) {
  return displacementContact(motor, direction, range, true)?.time_of_impact ?? range
}

export function displacementContact(motor: MovementMotor, direction: Vec3, range: number, nudgeFloor = direction.y >= -1e-6) {
  if (range <= 0) return
  const shape = motor.height === motor.tuning.standingHeight ? motor.physics.standing : motor.physics.crouching
  // Rapier can report a shallow floor collision for a tangent cast within the skin.
  const center = motor.grounded && nudgeFloor ? plus(motorCenter(motor), vec(0, motor.tuning.collisionMargin)) : motorCenter(motor)
  return sweepTerrain(motor, center, direction, shape, range)
}

const freshTraversal = (): TraversalState => ({ inside: [], overspeed: 0, carry: 0 })

function fullRocket(tuning: typeof pilotMovement): RocketState {
  return { fuel: tuning.rocket.capacity, refuelIn: 0, boosting: false, direction: vec(), depleted: false,
    plunge: 0, recovery: 0 }
}

export function movementView({ physics, tuning, plunged, plungeDrop, plungeImpactSpeed, ...state }: MovementMotor): MovementState {
  return state
}

export function snapshotMovement(motor: MovementMotor): MovementState {
  return structuredClone(movementView(motor))
}

export function restoreMovement(motor: MovementMotor, state: MovementState) {
  const { standingHeight, crouchingHeight } = motor.tuning
  const height = state.height === crouchingHeight ? crouchingHeight : standingHeight
  const copy = structuredClone(state)
  delete (copy.rocket as RocketState & { braked?: boolean }).braked
  motor.position = copy.position
  setHeight(motor, height)
  Object.assign(motor, copy, {
    height, jumpBuffer: Math.max(0, state.jumpBuffer), coyoteTime: Math.max(0, state.coyoteTime), wallKick: Math.max(0, state.wallKick ?? 0),
    plunged: false, plungeDrop: 0, plungeImpactSpeed: 0, traversal: copy.traversal ?? freshTraversal(),
  })
  syncCollider(motor)
}

export function cameraDistance(motor: MovementMotor, origin: Vec3, direction: Vec3, distance: number) {
  const hit = sweepTerrain(motor, origin, direction, cameraProbe, distance, 0)
  return hit ? hit.time_of_impact : distance
}

export function slideAgainstTerrain(motor: MovementMotor, delta: Vec3, snap: boolean, detectGround = true) {
  const t = motor.tuning
  // A small downward component allows Rapier to snap to a descending slope.
  if (snap) {
    motor.physics.solver.enableSnapToGround(t.groundSnap)
    delta = plus(delta, vec(0, -t.groundProbe * TICK * 8))
  } else {
    motor.physics.solver.disableSnapToGround()
  }
  motor.physics.solver.computeColliderMovement(motor.physics.collider, delta, undefined, terrainQueries)
  motor.position = plus(motor.position, motor.physics.solver.computedMovement())
  syncCollider(motor)

  for (let i = 0; i < motor.physics.solver.numComputedCollisions(); i++) {
    const hit = motor.physics.solver.computedCollision(i, motor.physics.contact)
    if (!hit) continue
    const normal = hit.normal1
    if (normal.y >= motor.physics.walkableNormal) {
      // The sweep already moves uphill along the bank. Carry that contact
      // tangent into velocity so the ramp lip releases the pilot upward.
      if (t.rocket && normal.y < 0.995 && dot(motor.velocity, normal) < 0) {
        motor.velocity = reject(motor.velocity, normal)
      }
      continue
    }
    const inward = dot(motor.velocity, normal)
    if (inward >= 0) continue
    motor.velocity = reject(motor.velocity, normal)
  }

  motor.grounded = detectGround && motor.physics.solver.computedGrounded()
  if (!motor.grounded) {
    motor.surfaceNormal = up
    return
  }

  const shape = motor.height === t.standingHeight ? motor.physics.standing : motor.physics.crouching
  const ground = sweepTerrain(motor, plus(motorCenter(motor), vec(0, t.collisionMargin)), down, shape, t.groundProbe)
  motor.surfaceNormal = ground && ground.normal1.y >= motor.physics.walkableNormal ? ground.normal1 : up
  const horizontal = flat(motor.velocity)
  // Preserve horizontal landing speed and follow the ground tangent.
  motor.velocity = {
    ...horizontal,
    y: -(horizontal.x * motor.surfaceNormal.x + horizontal.z * motor.surfaceNormal.z) / motor.surfaceNormal.y,
  }
  clearWallContact(motor)
}

export function clearWallContact(motor: MovementMotor) {
  motor.lastWall = null
  motor.lastWallNormal = null
  motor.airMode = 'Airborne'
}

export function setHeight(motor: MovementMotor, height: number) {
  if (height === motor.height) return
  motor.height = height
  motor.physics.collider.setShape(height === motor.tuning.standingHeight ? motor.physics.standing : motor.physics.crouching)
  syncCollider(motor)
}

export function motorCenter(motor: MovementMotor, position = motor.position) {
  return plus(position, vec(0, motor.height / 2))
}

export function syncCollider(motor: MovementMotor) {
  motor.physics.collider.setTranslation(motorCenter(motor))
}

export function sweepTerrain(motor: MovementMotor, origin: Vec3, direction: Vec3, shape: RAPIER.Shape, distance: number, margin = motor.tuning.collisionMargin) {
  return castStageShape(motor.physics.world, origin, direction, shape, margin, distance, false, motor.physics.collider)
}

export function rayTerrain(motor: MovementMotor, origin: Vec3, direction: Vec3, distance: number) {
  return stageRays.castAndGetNormal(motor.physics.world, origin, direction, distance, true, motor.physics.collider)
}
