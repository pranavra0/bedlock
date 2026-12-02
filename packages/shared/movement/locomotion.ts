import { type Vec3, scale, unit, flat, plus, length, vec, dot, reject, minus } from './math'
import {
  type MovementMotor,
  motorCenter,
  sweepTerrain,
  impulseMovement,
  slideAgainstTerrain,
  setHeight,
  up,
  down,
  type MovementMode,
  rayTerrain,
  syncCollider,
  clearWallContact,
} from './motor'
import { TICK } from './tuning'
import RAPIER from '@dimforge/rapier3d-compat'

export interface MovementInput {
  wish: Vec3
  facing: Vec3
  jump: boolean
  /** True while jump remains held; lets ledges catch a buffered, held jump. */
  jumpHeld?: boolean
  crouch: boolean
  boost?: boolean
  pitch?: number
}

export function swordBrake(motor: MovementMotor) {
  if (motor.grounded || motor.rocket.braked || motor.rocket.plunge > 0) return
  motor.rocket.braked = true
  motor.velocity = scale(motor.velocity, motor.tuning.rocket.swordBrake)
}

export function startPlunge(motor: MovementMotor, direction: Vec3) {
  const rocket = motor.rocket
  if (motor.grounded || rocket.plunge > 0 || rocket.recovery > 0) return false
  motor.velocity = plungeLaunchVelocity(motor, direction)
  rocket.plunge = motor.tuning.rocket.plungeSeconds
  rocket.plungeStartY = motor.position.y
  rocket.plungeDescent = -motor.velocity.y
  rocket.braked = true
  return true
}

export function cancelPlunge(motor: MovementMotor) {
  motor.rocket.plunge = 0
  motor.rocket.plungeStartY = motor.rocket.plungeDescent = undefined
}

function plungeLaunchVelocity(motor: MovementMotor, direction: Vec3) {
  const tuning = motor.tuning.rocket
  const steepness = Math.max(0, Math.min(1, -direction.y / 0.9))
  const forward = scale(unit(flat(direction)), tuning.plungeForwardSpeed)
  const carried = scale(flat(motor.velocity), 0.22)
  const horizontal = scale(plus(forward, carried), 1 - steepness)
  const y = -(tuning.plungeGlideDescent + steepness * (tuning.plungeDescent - tuning.plungeGlideDescent))
  return { ...horizontal, y }
}

export function plungeLanding(motor: MovementMotor, direction?: Vec3) {
  const tuning = motor.tuning.rocket
  let velocity = direction ? plungeLaunchVelocity(motor, direction)
    : { ...motor.velocity, y: -(motor.rocket.plungeDescent ?? tuning.plungeDescent) }
  if (length(velocity) > tuning.maxSpeed) velocity = scale(unit(velocity), tuning.maxSpeed)
  const shape = motor.height === motor.tuning.standingHeight ? motor.physics.standing : motor.physics.crouching
  let center = motorCenter(motor)
  let time = direction ? tuning.plungeSeconds : motor.rocket.plunge
  for (let contact = 0; contact < 4 && time > 0; contact++) {
    const speed = length(velocity)
    if (speed < 0.01) return
    const heading = scale(velocity, 1 / speed)
    const hit = sweepTerrain(motor, center, heading, shape, speed * time)
    if (!hit) return
    center = plus(center, scale(heading, hit.time_of_impact))
    if (hit.normal1.y >= motor.physics.walkableNormal) return plus(center, vec(0, 0.06 - motor.height / 2))
    const inward = dot(velocity, hit.normal1)
    if (inward >= 0) return
    velocity = reject(velocity, hit.normal1)
    center = plus(center, scale(hit.normal1, motor.tuning.collisionMargin))
    time -= hit.time_of_impact / speed
  }
}

export function stepMovement(motor: MovementMotor, input: MovementInput, lunge?: Vec3, thrustScale = 1, steering = 1, externalImpulse?: Vec3, allowWallRebound = false) {
  input = validatedInput(input)
  const tuning = motor.tuning.rocket
  const rocket = motor.rocket
  const before = motor.velocity
  motor.plunged = false
  motor.plungeDrop = 0
  motor.wallRebound = undefined
  rocket.recovery = Math.max(0, rocket.recovery - TICK)
  const diving = rocket.plunge > 0
  motor.jumpBuffer = input.jump ? motor.tuning.jumpBuffer : Math.max(0, motor.jumpBuffer - TICK)
  motor.coyoteTime = motor.grounded ? motor.tuning.coyoteTime : Math.max(0, motor.coyoteTime - TICK)
  if (motor.mantle || tuning.mantle && !diving && !motor.grounded && (motor.jumpBuffer > 0 || input.jumpHeld) && tryMantle(motor, input)) {
    rocket.boosting = false
    rocket.direction = vec()
    advanceMantle(motor, before, input)
    return
  }
  const crouching = tuning.slide && input.crouch
  const canSlide = crouching && !diving && rocket.recovery === 0
  updateCrouch(motor, crouching)
  motor.sliding = canSlide && shouldSlide(motor, input.wish)
  if (!diving && rocket.recovery === 0 && motor.jumpBuffer > 0) {
    if (motor.coyoteTime > 0) jumpWithSpeed(motor, motor.tuning.jumpHeight, 'Jump')
    else if (tuning.wallJump) tryWallJump(motor, input)
  }

  if (!input.boost) rocket.depleted = false
  const fuelPerTick = tuning.consumption * TICK
  rocket.boosting = Boolean(input.boost && thrustScale > 0 && !motor.sliding && !rocket.depleted && !diving && rocket.recovery === 0
    && rocket.fuel + 1e-8 >= fuelPerTick)
  rocket.direction = vec()
  const hasWish = length(input.wish) > 0
  const steer = hasWish ? input.wish : input.facing
  const tangent = unit(reject(steer, motor.surfaceNormal))
  const pitch = input.pitch ?? 0
  const ridingRamp = motor.grounded && hasWish && tangent.y > 0.08 && pitch < 0.45
  if (rocket.boosting) {
    rocket.fuel = Math.max(0, rocket.fuel - fuelPerTick)
    rocket.depleted = rocket.fuel + 1e-8 < fuelPerTick
    rocket.refuelIn = tuning.refuelDelay
    if (!motor.grounded) steerBoostInAir(motor, flat(steer), tuning.airTurnRate * thrustScale)
    const lift = hasWish ? 0.46 : 0.78
    const direction = ridingRamp ? tangent : unit(plus(steer, vec(0, Math.max(0.36, lift + pitch * 0.62))))
    const horizontal = flat(direction)
    const along = dot(flat(motor.velocity), unit(horizontal))
    const drive = Math.max(0, Math.min(1, (tuning.softSpeed - along) / 5))
    const thrust = scale(plus(scale(horizontal, drive), vec(0, direction.y * (ridingRamp ? drive : 1))),
      tuning.acceleration * TICK * thrustScale)
    const applied = ridingRamp ? reject(thrust, motor.surfaceNormal) : thrust
    rocket.direction = unit(applied)
    motor.velocity = plus(motor.velocity, applied)
    if (motor.grounded && !ridingRamp && motor.velocity.y > 0.08) {
      motor.grounded = false
      motor.coyoteTime = 0
    }
  } else {
    rocket.refuelIn = Math.max(0, rocket.refuelIn - TICK)
    if (rocket.refuelIn <= 1e-8) {
      const rate = motor.grounded ? tuning.groundRefuel : tuning.airRefuel
      rocket.fuel = Math.min(tuning.capacity, rocket.fuel + rate * TICK)
    }
    if (diving) {
      if (hasWish) {
        const horizontal = flat(motor.velocity)
        const speed = Math.max(length(horizontal), tuning.plungeSteerSpeed)
        const change = minus(scale(input.wish, speed), horizontal)
        const correction = scale(unit(change), Math.min(length(change), tuning.plungeSteerAcceleration * steering * TICK))
        motor.velocity = plus(motor.velocity, correction)
      }
    } else if (motor.grounded) accelerateOnGround(motor, input.wish, steering)
    else accelerateInAir(motor, scale(input.wish, steering))
  }

  if (externalImpulse) impulseMovement(motor, externalImpulse)
  if (!motor.grounded) motor.velocity = plus(motor.velocity, vec(0, -motor.tuning.gravity * TICK))
  if (diving) motor.velocity = { ...motor.velocity, y: -(rocket.plungeDescent ?? tuning.plungeDescent) }
  capSpeed(motor, tuning.maxSpeed)
  const travel = scale(motor.velocity, TICK)
  slideAgainstTerrain(motor, lunge ? plus(travel, lunge) : travel, motor.grounded, motor.grounded || motor.velocity.y <= 0, allowWallRebound)
  capSpeed(motor, tuning.maxSpeed)
  motor.sliding = canSlide && !rocket.boosting && shouldSlide(motor, input.wish)
  if (!motor.grounded && motor.coyoteTime > 0 && motor.velocity.y > 0 && rocket.boosting) motor.airMode = 'Launch'
  if (diving) {
    rocket.plunge = Math.max(0, rocket.plunge - TICK)
    if (motor.grounded || rocket.plunge === 0) {
      motor.plunged = motor.grounded
      if (motor.plunged) motor.plungeDrop = Math.max(0, (rocket.plungeStartY ?? motor.position.y) - motor.position.y)
      cancelPlunge(motor)
      rocket.recovery = motor.grounded ? tuning.recoverySeconds : 0
    }
  }
  if (motor.grounded) rocket.braked = false
  motor.acceleration = scale(minus(motor.velocity, before), 1 / TICK)
  motor.mode = rocket.plunge > 0 ? 'Plunge' : rocket.boosting ? 'Boost' : motor.grounded ? groundMode(motor) : motor.airMode
}

function capSpeed(motor: MovementMotor, cap: number) {
  const speed = length(motor.velocity)
  if (speed > cap) motor.velocity = scale(motor.velocity, cap / speed)
}

function steerBoostInAir(motor: MovementMotor, direction: Vec3, turnRate: number) {
  const horizontal = flat(motor.velocity)
  const speed = length(horizontal)
  const target = unit(flat(direction))
  if (speed < 1e-6 || length(target) < 1e-6) return

  const current = scale(horizontal, 1 / speed)
  const angle = Math.atan2(current.z * target.x - current.x * target.z, dot(current, target))
  const turn = Math.max(-turnRate * TICK, Math.min(turnRate * TICK, angle))
  const cosine = Math.cos(turn)
  const sine = Math.sin(turn)
  motor.velocity = {
    ...motor.velocity,
    x: (horizontal.x * cosine) + (horizontal.z * sine),
    z: (-horizontal.x * sine) + (horizontal.z * cosine),
  }
}

function validatedInput(input: MovementInput): MovementInput {
  const finite = (value: Vec3 | undefined) => Boolean(value)
    && Number.isFinite(value!.x) && Number.isFinite(value!.y) && Number.isFinite(value!.z)
  const wish = finite(input.wish) ? unit(flat(input.wish)) : vec()
  const facing = finite(input.facing) ? unit(flat(input.facing)) : vec(0, 0, -1)
  return {
    wish: length(wish) > 1 ? unit(wish) : wish,
    facing: length(facing) ? facing : vec(0, 0, -1),
    jump: Boolean(input.jump), jumpHeld: Boolean(input.jumpHeld),
    crouch: Boolean(input.crouch), boost: Boolean(input.boost),
    pitch: Number.isFinite(input.pitch) ? Math.max(-1.25, Math.min(1.15, input.pitch!)) : 0,
  }
}

function updateCrouch(motor: MovementMotor, held: boolean) {
  const t = motor.tuning
  if (held) {
    setHeight(motor, t.crouchingHeight)
  } else if (motor.height !== t.standingHeight) {
    const rise = (t.standingHeight - t.crouchingHeight) / 2
    const hit = sweepTerrain(motor, motorCenter(motor), up, motor.physics.crouching, 2 * rise, t.collisionMargin)
    if (!hit) setHeight(motor, t.standingHeight)
  }
}

function shouldSlide(motor: MovementMotor, wish: Vec3) {
  if (!motor.grounded) return false
  const t = motor.tuning
  const carried = reject(motor.velocity, motor.surfaceNormal)
  const speed = length(carried)
  if (speed >= (motor.sliding ? t.slideEndSpeed : t.slideStartSpeed)) return true

  const downhill = reject(down, motor.surfaceNormal)
  const heading = speed > 0.2 ? carried : length(wish) > 0 ? reject(wish, motor.surfaceNormal) : downhill
  return dot(unit(heading), downhill) * t.gravity > t.slideFriction
}

function accelerateOnGround(motor: MovementMotor, wish: Vec3, steering = 1) {
  const t = motor.tuning
  const tangent = unit(reject(wish, motor.surfaceNormal))
  const carried = reject(motor.velocity, motor.surfaceNormal)
  if (motor.sliding) {
    const downhill = scale(reject(down, motor.surfaceNormal), t.gravity * TICK)
    const speed = Math.max(0, length(carried) - t.slideFriction * TICK)
    // Steering rotates the carried velocity and cannot add speed on flat ground.
    const steered = unit(plus(scale(unit(carried), speed), scale(tangent, t.slideSteer * steering * TICK)))
    motor.velocity = plus(scale(steered, speed), downhill)
    return
  }
  const speed = motor.height === t.standingHeight ? t.runSpeed : t.crouchSpeed
  const difference = minus(scale(tangent, speed), carried)
  const rate = length(wish) ? t.groundAcceleration : t.groundFriction
  motor.velocity = plus(carried, scale(unit(difference), Math.min(length(difference), rate * TICK * steering)))
}

function accelerateInAir(motor: MovementMotor, wish: Vec3) {
  const t = motor.tuning
  const horizontal = flat(motor.velocity)
  const added = Math.min(t.airAcceleration * TICK, Math.max(0, t.airSpeed - dot(horizontal, wish)))
  const next = plus(horizontal, scale(wish, added))
  const limit = Math.max(t.airSpeed, Math.min(t.airMomentumLimit, length(horizontal)))
  const speed = length(next)
  motor.velocity = { ...scale(next, speed > limit ? limit / speed : 1), y: motor.velocity.y }
}

function jumpWithSpeed(motor: MovementMotor, height: number, mode: MovementMode) {
  motor.velocity = { ...flat(motor.velocity), y: Math.sqrt(2 * motor.tuning.gravity * height) }
  motor.grounded = false
  motor.sliding = false
  motor.coyoteTime = 0
  motor.jumpBuffer = 0
  motor.airMode = mode
}

function tryWallJump(motor: MovementMotor, input: MovementInput) {
  const direction = length(input.wish) ? input.wish : input.facing
  // Check each side as well as the approach so a player can push off while
  // running parallel to a wall. Prefer the closest eligible surface.
  const side = vec(-direction.z, 0, direction.x)
  let closest: RAPIER.ColliderShapeCastHit | null = null
  for (const approach of [direction, side, scale(side, -1)]) {
    const hit = sweepTerrain(motor, plus(motorCenter(motor), vec(0, motor.tuning.collisionMargin * 2)), approach, motor.height === motor.tuning.standingHeight ? motor.physics.standing : motor.physics.crouching, motor.tuning.wallReach)
    if (!hit || Math.abs(hit.normal1.y) > motor.tuning.wallNormalY) continue
    if (motor.lastWall === hit.collider.handle && motor.lastWallNormal
      && dot(motor.lastWallNormal, hit.normal1) > motor.tuning.wallRepeatDot) continue
    if (!closest || hit.time_of_impact < closest.time_of_impact) closest = hit
  }
  if (!closest) return false

  const normal = unit(flat(closest.normal1))
  motor.lastWall = closest.collider.handle
  motor.lastWallNormal = normal
  motor.velocity = plus(reject(flat(motor.velocity), normal), scale(normal, motor.tuning.wallPush))
  jumpWithSpeed(motor, motor.tuning.wallJumpHeight, 'Wall jump')
  return true
}

function tryMantle(motor: MovementMotor, input: MovementInput) {
  const t = motor.tuning
  if (!length(input.wish)) return false
  const direction = input.wish
  const reach = t.radius + t.mantleReach
  const front = plus(motor.position, vec(0, t.mantleMinHeight))
  const face = rayTerrain(motor, front, direction, reach)
  if (!face || Math.abs(face.normal.y) > t.wallNormalY) return false

  const forward = scale(direction, face.timeOfImpact + t.mantleInset)
  const topProbe = plus(plus(motor.position, forward), vec(0, t.mantleMaxHeight + t.collisionMargin))
  const top = rayTerrain(motor, topProbe, down, t.mantleMaxHeight - t.mantleMinHeight + t.collisionMargin)
  if (!top || top.collider.handle !== face.collider.handle || top.normal.y < motor.physics.walkableNormal) return false
  const rise = topProbe.y - top.timeOfImpact - motor.position.y
  if (rise < t.mantleMinHeight || rise > t.mantleMaxHeight) return false

  const raised = plus(motor.position, vec(0, rise + 2 * t.collisionMargin))
  if (sweepTerrain(motor, motorCenter(motor), up, motor.physics.standing, raised.y - motor.position.y)
    || sweepTerrain(motor, motorCenter(motor, raised), direction, motor.physics.standing, length(forward))) return false

  const end = plus(raised, forward)
  const start = { ...motor.position }
  // Lift fully clear of the lip before crossing it. This keeps the sweep
  // from scraping the wall while still easing through both phases.
  const midpoint = raised
  const carriedSpeed = Math.max(0, dot(flat(motor.velocity), direction))
  const exitSpeed = Math.max(carriedSpeed, input.crouch ? t.slideStartSpeed + t.mantleSlideBoost : t.runSpeed * 0.82)
  const exitVelocity = scale(direction, exitSpeed)
  motor.mantle = {
    start, midpoint, end, elapsed: 0,
    duration: Math.max(t.mantleMinDuration, Math.min(t.mantleMaxDuration, t.mantleBaseDuration + rise * t.mantleHeightTime)),
    exitVelocity, slideOnExit: input.crouch,
  }
  setHeight(motor, t.standingHeight)
  motor.jumpBuffer = 0
  motor.grounded = false
  motor.sliding = false
  return true
}

function advanceMantle(motor: MovementMotor, previousVelocity: Vec3, input: MovementInput) {
  const mantle = motor.mantle
  if (!mantle) return
  mantle.slideOnExit = input.crouch
  const exitDirection = unit(flat(mantle.exitVelocity))
  const exitSpeed = Math.max(dot(flat(mantle.exitVelocity), exitDirection),
    mantle.slideOnExit ? motor.tuning.slideStartSpeed + motor.tuning.mantleSlideBoost : motor.tuning.runSpeed * 0.82)
  mantle.exitVelocity = scale(exitDirection, exitSpeed)
  mantle.elapsed = Math.min(mantle.duration, mantle.elapsed + TICK)
  const progress = mantle.elapsed / mantle.duration
  const phase = progress < 0.58 ? progress / 0.58 : (progress - 0.58) / 0.42
  const eased = phase * phase * (3 - 2 * phase)
  const from = progress < 0.58 ? mantle.start : mantle.midpoint
  const to = progress < 0.58 ? mantle.midpoint : mantle.end
  const target = plus(scale(from, 1 - eased), scale(to, eased))
  const delta = minus(target, motor.position)
  const before = motor.position
  slideAgainstTerrain(motor, delta, false, false)
  motor.velocity = scale(minus(motor.position, before), 1 / TICK)
  motor.mode = 'Mantle'
  motor.airMode = 'Airborne'
  if (progress >= 1 - 1e-6) {
    motor.position = { ...mantle.end }
    syncCollider(motor)
    motor.mantle = null
    motor.velocity = { ...mantle.exitVelocity }
    motor.grounded = true
    motor.surfaceNormal = up
    setHeight(motor, mantle.slideOnExit ? motor.tuning.crouchingHeight : motor.tuning.standingHeight)
    motor.sliding = mantle.slideOnExit
    motor.mode = mantle.slideOnExit ? 'Slide' : 'Run'
    clearWallContact(motor)
  } else if (length(minus(delta, minus(motor.position, before))) > motor.tuning.collisionMargin * 2) {
    motor.mantle = null
    motor.velocity = vec()
  }
  motor.acceleration = scale(minus(motor.velocity, previousVelocity), 1 / TICK)
}

function groundMode(motor: MovementMotor): MovementMode {
  if (motor.sliding) return 'Slide'
  if (motor.height === motor.tuning.crouchingHeight) return 'Crouch'
  return length(flat(motor.velocity)) > 0.2 ? 'Run' : 'Idle'
}
