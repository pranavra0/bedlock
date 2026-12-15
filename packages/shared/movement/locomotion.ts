import { type Vec3, scale, unit, flat, plus, length, vec, dot, reject, minus, cross } from './math'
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
import { advancePlunge, cancelPlunge } from './plunge'
import RAPIER from '@dimforge/rapier3d-compat'
import type { GlideTuning, SkateTuning } from '../../content/rigs/pilot'
import type { RollTuning } from '../../content/abilities/pilot'

/** A line pulling the pilot toward `anchor`: closing speed is held at `reel` or more, the rest of the velocity swings free. */
export interface MovementRope { anchor: Vec3; reel: number; acceleration: number }

export interface MovementInput {
  wish: Vec3
  facing: Vec3
  jump: boolean
  /** True while jump remains held; lets ledges catch a buffered, held jump. */
  jumpHeld?: boolean
  crouch: boolean
  boost?: boolean
  boostPressed?: boolean
  pitch?: number
}

function canSpendFuel(motor: MovementMotor, amount: number) {
  return motor.rocket.fuel + 1e-8 >= amount
}

export function spendFuel(motor: MovementMotor, amount: number) {
  if (!canSpendFuel(motor, amount)) return false
  motor.rocket.fuel = Math.max(0, motor.rocket.fuel - amount)
  motor.rocket.refuelIn = motor.tuning.rocket.refuelDelay
  return true
}

export interface MovementBurst {
  direction: Vec3
  speed: number
  opposingRetention: number
  minimumSpeed?: number
  redirect?: boolean
}

export function stepMovement(motor: MovementMotor, input: MovementInput, lunge?: Vec3, thrustScale = 1, steering = 1, externalImpulse?: Vec3,
  options?: { airJump?: { lift: number; push: number; onJump?: () => void }; acceleration?: number; plungeAffected?: boolean;
    boostBlocked?: boolean; groundDrag?: number; airDrag?: number; burst?: MovementBurst; lateral?: number; gravityScale?: number; turnScale?: number
    hoverBrake?: (entrySpeed: number, speedLost: number) => void; glide?: GlideTuning; rope?: MovementRope; skate?: SkateTuning; roll?: RollTuning }) {
  input = validatedInput(input)
  const tuning = motor.tuning.rocket
  const rocket = motor.rocket
  const before = motor.velocity
  motor.plunged = false
  motor.plungeDrop = motor.plungeImpactSpeed = 0
  rocket.recovery = Math.max(0, rocket.recovery - TICK)
  const diving = rocket.plunge > 0
  motor.jumpBuffer = input.jump ? motor.tuning.jumpBuffer : Math.max(0, motor.jumpBuffer - TICK)
  motor.coyoteTime = motor.grounded ? motor.tuning.coyoteTime : Math.max(0, motor.coyoteTime - TICK)
  motor.wallKick = Math.max(0, motor.wallKick - TICK)
  const burst = options?.burst
  const run = motor.traversal.wallRun
  const previousNormal = run?.normal
  if (motor.grounded) delete motor.traversal.wallRun
  else if (run) delete run.normal
  if (motor.mantle || tuning.mantle && !burst && !diving && !motor.grounded && (motor.jumpBuffer > 0 || input.jumpHeld) && tryMantle(motor, input)) {
    rocket.boosting = false
    rocket.direction = vec()
    advanceMantle(motor, before, input)
    return
  }
  const roll = options?.roll
  const groundDrag = options?.groundDrag ?? 1
  const crouching = tuning.slide && input.crouch && !roll
  const canSlide = crouching && !diving && rocket.recovery === 0
  const approachingSlide = canSlide && slideApproach(motor, input.wish)
  if (!diving) updateCrouch(motor, crouching && !approachingSlide || motor.tuning.crouchWithoutSlide && input.crouch)
  motor.sliding = canSlide && shouldSlide(motor)
  if (!diving && rocket.recovery === 0 && motor.jumpBuffer > 0) {
    if (motor.coyoteTime > 0) {
      const lift = motor.sliding ? Math.max(0, Math.min(motor.velocity.y, motor.tuning.slideJumpLift)) : 0
      jumpWithSpeed(motor, motor.tuning.jumpHeight, 'Jump')
      motor.velocity.y += lift
    }
    else if (input.jump && options?.airJump) {
      options.airJump.onJump?.()
      const horizontal = plus(flat(motor.velocity), scale(input.wish, options.airJump.push))
      const speed = length(horizontal)
      motor.velocity = { ...(speed > motor.tuning.airMomentumLimit
        ? scale(horizontal, motor.tuning.airMomentumLimit / speed) : horizontal), y: Math.max(motor.velocity.y, options.airJump.lift) }
      motor.airMode = 'Jump'
      motor.jumpBuffer = 0
    } else if (tuning.wallJump) tryWallJump(motor, input)
  }

  if (!input.boost) rocket.depleted = false
  const hasWish = length(input.wish) > 0
  const steer = hasWish ? input.wish : input.facing
  const tangent = unit(reject(steer, motor.surfaceNormal))
  const pitch = input.pitch ?? 0
  const ridingRamp = motor.grounded && hasWish && tangent.y > 0.08 && pitch < 0.45
  // Without hover (Kite), boost with no direction held pushes along the facing.
  const hovering = !hasWish && !ridingRamp && tuning.aimedFlight && tuning.hover
  const fuelPerTick = tuning.consumption * TICK * (hovering ? tuning.hoverFuel : 1)
  rocket.boosting = Boolean(input.boost && !options?.boostBlocked && !roll
    && thrustScale > 0 && !motor.sliding && !rocket.depleted && !diving && rocket.recovery === 0
    && spendFuel(motor, fuelPerTick))
  rocket.direction = vec()
  let gravityScale = options?.gravityScale ?? 1
  if (rocket.boosting) {
    rocket.depleted = !canSpendFuel(motor, fuelPerTick)
    const lateral = options?.lateral ?? 1
    const planar = flat(motor.velocity)
    const planarSpeed = length(planar)
    // 0 in slow, precise flight; 1 at cruising speed, where the trajectory carries and turns take time.
    const fast = smoothstep(8, tuning.softSpeed + 6, planarSpeed)
    if (!motor.grounded && (hasWish || !tuning.hover)) {
      steerBoostInAir(motor, flat(steer), (tuning.airTurnRate + (tuning.fastTurnRate - tuning.airTurnRate) * fast) * thrustScale * lateral * (options?.turnScale ?? 1))
    }
    let applied: Vec3
    if (tuning.aimedFlight && tuning.verticalResponse > 0 && !ridingRamp) {
      // Jets counter gravity with bounded force, never by setting velocity. Arresting a fall
      // spends the same thrust budget as accelerating horizontally; heavy builds recover slower.
      const tilt = Math.sign(pitch) * Math.max(0, Math.abs(pitch) - tuning.hoverDeadzone)
      let climb = tuning.hoverClimb * Math.max(-1, Math.min(1, tuning.hoverBias + tilt * 1.2))
      if (motor.grounded || motor.airMode === 'Launch') climb = Math.max(tuning.takeoffClimb, climb)
      const budget = tuning.acceleration * thrustScale
      const vertical = Math.max(0, Math.min(budget,
        motor.tuning.gravity * gravityScale + (climb - motor.velocity.y) * tuning.verticalResponse))
      const horizontalBudget = Math.sqrt(Math.max(0, budget * budget - vertical * vertical))
      const heading = unit(flat(steer))
      const along = dot(planar, heading)
      const drive = Math.max(0, Math.min(1, (tuning.softSpeed - along) / 5))
      const horizontal = hovering
        ? planarSpeed > 1e-6 ? scale(planar, -Math.min(planarSpeed / TICK, tuning.hoverDrag * thrustScale, horizontalBudget) / planarSpeed) : vec()
        : scale(heading, horizontalBudget * drive)
      const thrust = scale(plus(horizontal, vec(0, vertical)), TICK)
      applied = hovering ? thrust : shapeThrust(thrust, planar, planarSpeed, fast, lateral, tuning)
    } else if (hovering) {
      // Boost with no direction hovers: pitch sets the climb, and drag bleeds horizontal speed.
      const tilt = Math.sign(pitch) * Math.max(0, Math.abs(pitch) - tuning.hoverDeadzone)
      const climb = tuning.hoverClimb * Math.max(-1, Math.min(1, tuning.hoverBias + tilt * 1.2))
      const needed = (climb - motor.velocity.y) / TICK + (motor.grounded ? 0 : motor.tuning.gravity * gravityScale)
      const vertical = Math.max(0, Math.min(tuning.acceleration * thrustScale, needed)) * TICK
      const drag = planarSpeed > 1e-6 ? scale(planar, -Math.min(planarSpeed, tuning.hoverDrag * thrustScale * TICK) / planarSpeed) : vec()
      applied = plus(drag, vec(0, vertical))
    } else {
      const climb = tuning.aimedFlight
        ? Math.max(motor.grounded ? 0.39 : -0.95, 0.31 + pitch * 1.05)
        : Math.max(0.36, (hasWish ? 0.46 : 0.78) + pitch * 0.62)
      const direction = ridingRamp ? tangent : unit(plus(steer, vec(0, climb)))
      const horizontal = flat(direction)
      const along = dot(flat(motor.velocity), unit(horizontal))
      const driveSpeed = ridingRamp && tuning.aimedFlight ? tuning.rampSpeed : tuning.softSpeed
      const drive = Math.max(0, Math.min(1, (driveSpeed - along) / 5))
      const diveDrive = tuning.aimedFlight && direction.y < 0 ? Math.min(1.38, drive + -direction.y * 0.55) : drive
      const ceiling = tuning.aimedFlight && direction.y > 0 ? Math.max(0, 1 - Math.max(0, motor.position.y - 49) / 24) : 1
      const thrust = scale(plus(scale(horizontal, diveDrive), vec(0, direction.y * (ridingRamp ? diveDrive : ceiling))),
        (ridingRamp ? tuning.rampAcceleration : tuning.acceleration) * TICK * thrustScale)
      applied = ridingRamp ? reject(thrust, motor.surfaceNormal) : shapeThrust(thrust, planar, planarSpeed, fast, lateral, tuning)
    }
    if (hovering && !motor.grounded && !burst && options?.hoverBrake) {
      options.hoverBrake(planarSpeed, length(flat(applied)))
    }
    rocket.direction = unit(applied)
    motor.velocity = plus(motor.velocity, applied)
    if (motor.grounded && !ridingRamp && motor.velocity.y > 0.08) {
      if (tuning.verticalResponse > 0) motor.airMode = 'Launch'
      motor.grounded = false
      motor.coyoteTime = 0
    }
  } else {
    if (!burst) rocket.refuelIn = Math.max(0, rocket.refuelIn - TICK)
    if (rocket.refuelIn <= 1e-8) {
      const rate = motor.grounded ? tuning.groundRefuel : tuning.airRefuel
      rocket.fuel = Math.min(tuning.capacity, rocket.fuel + rate * TICK)
    }
    if (roll && !diving) {
      if (motor.grounded) rollOnGround(motor, input, roll, steering, groundDrag)
      else steerBoostInAir(motor, input.facing, roll.airTurnRate * steering)
    } else if (!diving) {
      const glide = options?.glide
      if (motor.grounded && groundDrag < 1) coastOnGround(motor, input.wish, steering, groundDrag)
      else if (motor.grounded) accelerateOnGround(motor, input.wish, steering, options?.acceleration, options?.skate)
      // Wall running is automatic: fast along a wall and steering with it. Steering off it or crouching drops off.
      else if (tuning.wallJump && !input.jump && !input.crouch && !burst && !options?.rope
        && !motor.wallKick && motor.traversal.carry <= 0 && steering >= 1 && runAlongWall(motor, input.wish, previousNormal)) {
        gravityScale *= motor.tuning.wallRun.gravity
      }
      else if (glide && length(flat(motor.velocity)) >= glide.minimumSpeed) gravityScale *= glideInAir(motor, input.wish, pitch, steering, glide, options?.airDrag)
      else accelerateInAir(motor, scale(input.wish, steering), options?.acceleration)
    }
  }

  let landingSpeed: number | undefined
  if (diving) {
    if (!motor.grounded) advancePlunge(motor, options?.plungeAffected ? externalImpulse : undefined)
  } else {
    // Authored launches keep their solved ballistic route; gliders author their own resistance.
    // Ordinary air resistance acts before new instantaneous impulses, preserving their full release.
    if (!motor.grounded && motor.traversal.carry <= 0 && !(options?.glide && length(flat(motor.velocity)) >= options.glide.minimumSpeed)) {
      const speed = length(flat(motor.velocity))
      const drag = 1 / (1 + motor.tuning.airDrag * (options?.airDrag ?? 1) * speed * TICK)
      motor.velocity = { x: motor.velocity.x * drag, y: motor.velocity.y, z: motor.velocity.z * drag }
    }
    // Apply after locomotion so ground friction and jet steering leave the new burst intact.
    if (burst) {
      if (burst.redirect) motor.velocity = vec()
      const opposing = Math.min(0, dot(motor.velocity, burst.direction))
      const carried = Math.max(0, dot(motor.velocity, burst.direction))
      const speed = Math.max(burst.speed, (burst.minimumSpeed ?? 0) - carried)
      motor.velocity = plus(motor.velocity, scale(burst.direction, speed - opposing * (1 - burst.opposingRetention)))
    }
    if (externalImpulse) impulseMovement(motor, externalImpulse)
    if (!motor.grounded) {
      motor.velocity = plus(motor.velocity, vec(0, -motor.tuning.gravity * gravityScale * TICK))
    }
    if (options?.rope) reelIn(motor, options.rope)
    // Rails, rings and cannons may leave the pilot faster than its jets go; that excess drains over time.
    const topSpeed = Math.max(tuning.maxSpeed, motor.traversal.overspeed, motor.traversal.carry > 0 ? length(motor.velocity) : 0)
    capSpeed(motor, topSpeed)
    const travel = scale(motor.velocity, TICK)
    const downSpeed = -motor.velocity.y
    const moving = motor.velocity
    slideAgainstTerrain(motor, lunge ? plus(travel, lunge) : travel, motor.grounded, motor.grounded || motor.velocity.y <= 0)
    if (roll) bounceOffWalls(motor, moving, roll)
    if (motor.grounded) landingSpeed = downSpeed
    capSpeed(motor, topSpeed)
  }
  motor.sliding = canSlide && !rocket.boosting && shouldSlide(motor)
  // Finish the existing powered launch only after lift has established, rather than
  // switching to level control a few millimeters off the floor. Releasing jets cancels it.
  if (tuning.verticalResponse > 0 && motor.airMode === 'Launch'
    && (!rocket.boosting || motor.grounded || motor.velocity.y >= tuning.takeoffClimb * 0.8)) motor.airMode = 'Airborne'
  if (diving && motor.grounded) {
    motor.plunged = true
    motor.plungeDrop = Math.max(0, (rocket.plungeStartY ?? motor.position.y) - motor.position.y)
    if (!input.jump && !input.jumpHeld) motor.velocity = vec()
    cancelPlunge(motor)
    rocket.recovery = tuning.recoverySeconds
  }
  motor.acceleration = scale(minus(motor.velocity, before), 1 / TICK)
  motor.acceleration.y += 0 // JSON replay normalizes signed zero.
  if (motor.grounded) delete motor.traversal.wallRun
  motor.mode = motor.traversal.wallRun?.normal ? 'Wall run' : rocket.plunge > 0 ? 'Plunge' : rocket.boosting ? 'Boost' : motor.grounded ? groundMode(motor) : motor.airMode
  return diving && motor.plunged ? motor.plungeImpactSpeed : landingSpeed
}

const smoothstep = (from: number, to: number, value: number) => {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

/**
 * Splits horizontal thrust against the current heading. Thrust against the velocity brakes harder;
 * sideways thrust loses authority at speed so a fast pilot commits to a trajectory.
 */
function shapeThrust(thrust: Vec3, planar: Vec3, speed: number, fast: number, lateral: number, tuning: MovementMotor['tuning']['rocket']) {
  if (speed < 1) return thrust
  const heading = scale(planar, 1 / speed)
  const horizontal = flat(thrust)
  const along = dot(horizontal, heading)
  const across = minus(horizontal, scale(heading, along))
  const forward = along < 0 ? Math.max(along * tuning.brake, -speed) : along
  const side = (1 + (tuning.fastLateral - 1) * fast) * lateral
  return plus(plus(scale(heading, forward), scale(across, side)), vec(0, thrust.y))
}

/**
 * Kite's glide, off the jets at speed. WASD turns the velocity without bleeding it. Level, gravity is light and
 * falling speed turns into forward speed (pulling out of a dive); pitched below `divePitch`, the pilot dives at
 * full gravity. Returns the gravity scale.
 */
function glideInAir(motor: MovementMotor, wish: Vec3, pitch: number, steering: number, glide: GlideTuning, drag = 1) {
  if (length(wish) > 0) steerBoostInAir(motor, wish, glide.turnRate * steering)
  if (pitch < glide.divePitch) return 1
  const falling = -motor.velocity.y
  if (falling > 0) {
    const heading = unit(flat(motor.velocity))
    const transfer = falling * Math.min(1, glide.diveGain * TICK)
    motor.velocity = plus(plus(motor.velocity, vec(0, transfer)), scale(heading, transfer))
  }
  const horizontal = flat(motor.velocity)
  const speed = length(horizontal)
  const bled = Math.max(glide.minimumSpeed, speed - glide.drag * drag * TICK)
  if (speed > bled) motor.velocity = { ...scale(horizontal, bled / speed), y: motor.velocity.y }
  return glide.gravity
}

function reelIn(motor: MovementMotor, rope: MovementRope) {
  const offset = minus(rope.anchor, motorCenter(motor))
  const distance = length(offset)
  if (distance < 1e-3) return
  const toward = scale(offset, 1 / distance)
  const closing = dot(motor.velocity, toward)
  if (closing >= rope.reel) return
  motor.velocity = plus(motor.velocity, scale(toward, Math.min(rope.reel - closing, rope.acceleration * TICK)))
  if (motor.grounded && motor.velocity.y > 0.08) {
    motor.grounded = false
    motor.coyoteTime = 0
  }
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
  // Input against the velocity brakes instead of swinging the heading around.
  if (dot(current, target) < -0.5) return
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

export function updateCrouch(motor: MovementMotor, held: boolean) {
  const t = motor.tuning
  if (held) {
    setHeight(motor, t.crouchingHeight)
  } else if (motor.height !== t.standingHeight) {
    const rise = (t.standingHeight - t.crouchingHeight) / 2
    const hit = sweepTerrain(motor, motorCenter(motor), up, motor.physics.crouching, 2 * rise, t.collisionMargin)
    if (!hit) setHeight(motor, t.standingHeight)
  }
}

function shouldSlide(motor: MovementMotor) {
  if (!motor.grounded) return false
  const t = motor.tuning
  const carried = reject(motor.velocity, motor.surfaceNormal)
  const speed = length(carried)
  if (speed <= 1e-6) return false
  // Qualify on the descent of the carried velocity along the ground.
  const movingDownhill = carried.y < -0.08 * speed
  const entry = movingDownhill ? t.slideDownhillStartSpeed : t.slideStartSpeed
  return speed >= (motor.sliding ? Math.min(entry, t.slideEndSpeed) : entry)
}

/** Let a nearly ready run carry into a held slide instead of braking into a crouch. */
function slideApproach(motor: MovementMotor, wish: Vec3) {
  const t = motor.tuning
  if (!motor.grounded || motor.sliding || motor.height !== t.standingHeight || shouldSlide(motor)) return false
  const along = dot(reject(motor.velocity, motor.surfaceNormal), unit(reject(wish, motor.surfaceNormal)))
  return along > t.crouchSpeed && t.runSpeed >= t.slideStartSpeed
    && t.slideStartSpeed - along <= t.groundAcceleration * t.slideApproachSeconds
}

function accelerateOnGround(motor: MovementMotor, wish: Vec3, steering = 1, acceleration = 1, skate?: SkateTuning) {
  const t = motor.tuning
  const tangent = unit(reject(wish, motor.surfaceNormal))
  const carried = reject(motor.velocity, motor.surfaceNormal)
  if (motor.sliding) {
    const downhill = scale(reject(down, motor.surfaceNormal), t.gravity * TICK)
    const heading = unit(carried)
    const braking = smoothstep(0.55, 0.95, -dot(heading, tangent)) * t.slideBrake
    const speed = Math.max(0, length(carried) - (t.slideFriction + braking) * TICK)
    // Steering rotates the carried velocity and cannot add speed on flat ground.
    const bank = (1 - motor.surfaceNormal.y) * t.slideBankTurn
    const steered = length(tangent) > 0 && speed > 0
      ? turnToward(heading, tangent, (t.slideSteer / Math.max(1, speed) + bank) * steering * TICK)
      : heading
    motor.velocity = plus(scale(steered, speed), downhill)
    return
  }
  const standing = motor.height === t.standingHeight
  if (skate && standing && length(tangent) > 0) {
    // Keel: faster than a run with WASD along the run, the speed carries and WASD steers it.
    const carriedSpeed = length(carried)
    const heading = carriedSpeed > 1e-6 ? scale(carried, 1 / carriedSpeed) : tangent
    if (carriedSpeed > t.runSpeed && dot(heading, tangent) > 0.3) {
      const kept = Math.max(t.runSpeed, carriedSpeed - skate.bleed * TICK)
      motor.velocity = scale(turnToward(heading, tangent, skate.turnRate * steering * TICK), kept)
      return
    }
  }
  const speed = standing ? t.runSpeed : t.crouchSpeed
  driveOnGround(motor, wish, speed, steering, acceleration, tangent, carried)
}

export function driveOnGround(motor: MovementMotor, wish: Vec3, speed: number, steering = 1, acceleration = 1,
  tangent = unit(reject(wish, motor.surfaceNormal)), carried = reject(motor.velocity, motor.surfaceNormal)) {
  const t = motor.tuning
  const difference = minus(scale(tangent, speed), carried)
  const rate = length(wish) ? t.groundAcceleration * acceleration : t.groundFriction
  motor.velocity = plus(carried, scale(unit(difference), Math.min(length(difference), rate * TICK * steering)))
}

function coastOnGround(motor: MovementMotor, wish: Vec3, steering: number, drag: number) {
  const { tuning, surfaceNormal } = motor
  const carried = reject(motor.velocity, surfaceNormal)
  const speed = length(carried)
  const heading = unit(carried)
  const desired = unit(reject(wish, surfaceNormal))
  const hasWish = length(desired) > 0
  const steerTarget = dot(heading, desired) < -0.999999
    ? unit(plus(desired, scale(cross(surfaceNormal, heading), 0.002)))
    : desired
  const steered = hasWish && speed > 0
    ? turnToward(heading, steerTarget, tuning.slideSteer * steering * TICK / Math.max(1, speed))
    : speed > 0 ? heading : desired
  const cruise = motor.height === tuning.standingHeight ? tuning.runSpeed : tuning.crouchSpeed
  const drive = hasWish ? Math.min(tuning.groundAcceleration * steering * TICK, Math.max(0, cruise - speed)) : 0
  const glide = Math.max(0, speed - tuning.groundFriction * drag * TICK) + drive
  motor.velocity = plus(scale(steered, glide), scale(reject(down, surfaceNormal), tuning.gravity * TICK))
}

/**
 * Big Wheel on the ground: forward only. The heading turns toward the camera's at `turnRate`, the wheel drives up
 * to `topSpeed`, rolls faster downhill and slower uphill, and S brakes it.
 */
function rollOnGround(motor: MovementMotor, input: MovementInput, roll: RollTuning, steering: number, drag = 1) {
  const carried = reject(motor.velocity, motor.surfaceNormal)
  const current = length(carried)
  const ahead = unit(reject(input.facing, motor.surfaceNormal))
  const heading = current > 1 ? scale(carried, 1 / current) : ahead
  const turned = turnToward(heading, ahead, roll.turnRate * steering * TICK)
  const slope = dot(reject(down, motor.surfaceNormal), turned) * motor.tuning.gravity * roll.downhill * TICK
  const braking = dot(input.wish, input.facing) < -0.5
  let speed = current + slope
  if (braking) speed -= roll.brake * drag * TICK
  else if (speed < roll.topSpeed) speed = Math.min(roll.topSpeed, speed + roll.acceleration * steering * TICK)
  else speed = Math.max(roll.topSpeed, speed - roll.overspeedDrag * drag * TICK)
  motor.velocity = scale(turned, Math.max(0, speed))
}

/** A wheel hitting a wall hard comes back off it instead of stopping. */
function bounceOffWalls(motor: MovementMotor, before: Vec3, roll: RollTuning) {
  const lost = minus(before, motor.velocity)
  const horizontal = flat(lost)
  // Floors and ramps take speed out vertically; only a wall's push is mostly sideways.
  if (length(horizontal) < roll.minimumBounce || Math.abs(lost.y) > length(horizontal)) return
  motor.velocity = minus(motor.velocity, scale(horizontal, roll.bounce))
}

/** `from` turned toward `to` by at most `angle` radians, in the plane they share. Both are unit vectors. */
export function turnToward(from: Vec3, to: Vec3, angle: number) {
  const cosine = Math.max(-1, Math.min(1, dot(from, to)))
  const between = Math.acos(cosine)
  if (between <= angle) return to
  const across = unit(minus(to, scale(from, cosine)))
  if (length(across) < 1e-6) return from
  return unit(plus(scale(from, Math.cos(angle)), scale(across, Math.sin(angle))))
}

function accelerateInAir(motor: MovementMotor, wish: Vec3, acceleration = 1) {
  const t = motor.tuning
  // Keep the initial kick intact. Only steering directly back into the face
  // gets extra braking, so releasing or strafing still carries the pilot away.
  const normal = motor.lastWallNormal
  let horizontal = flat(motor.velocity)
  if (normal && motor.airMode === 'Wall jump' && motor.wallKick > 0 && motor.wallKick < t.wallKickCue
    && -dot(wish, normal) >= t.wallClimb.alignment) {
    const brake = Math.min(Math.max(0, dot(horizontal, normal)), t.wallClimb.returnAcceleration * acceleration * TICK)
    horizontal = plus(horizontal, scale(normal, -brake))
  }
  const added = Math.min(t.airAcceleration * acceleration * TICK, Math.max(0, t.airSpeed - dot(horizontal, wish)))
  const next = plus(horizontal, scale(wish, added))
  const limit = Math.max(t.airSpeed, Math.min(Math.max(t.airMomentumLimit, motor.traversal.overspeed), length(horizontal)))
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

/** Directions to test for a wall: the approach heading and both flanks, so a pilot can push off while running parallel to it. */
function wallProbeDirections(heading: Vec3) {
  const side = vec(-heading.z, 0, heading.x)
  return [heading, side, scale(side, -1)]
}

/** Closest wall a wall jump could use from here, or null. Shared by the jump itself and by presentation. */
export function probeWall(motor: MovementMotor, heading: Vec3, reach = motor.tuning.wallReach) {
  if (!length(heading)) return null
  let closest: RAPIER.ColliderShapeCastHit | null = null
  let direction = heading
  for (const approach of wallProbeDirections(unit(heading))) {
    const hit = sweepTerrain(motor, plus(motorCenter(motor), vec(0, motor.tuning.collisionMargin * 2)), approach, motor.height === motor.tuning.standingHeight ? motor.physics.standing : motor.physics.crouching, reach)
    if (!hit || Math.abs(hit.normal1.y) > motor.tuning.wallNormalY) continue
    if (motor.lastWall === hit.collider.handle && motor.lastWallNormal
      && dot(motor.lastWallNormal, hit.normal1) > motor.tuning.wallRepeatDot) continue
    if (!closest || hit.time_of_impact < closest.time_of_impact) { closest = hit; direction = approach }
  }
  return closest && { hit: closest, direction }
}

// Spend one airborne budget even across corners or repeated releases of jump. Kicking across to a wall facing
// another way refunds part of it, a limited number of times per airtime, so chains run wall to wall but shafts don't climb forever.
function runAlongWall(motor: MovementMotor, wish: Vec3, previous?: Vec3) {
  const t = motor.tuning.wallRun
  const run = motor.traversal.wallRun
  const v = motor.velocity
  if (v.y > t.maxRise || v.y < -t.maxFall || !length(wish) || length(flat(v)) < t.entry) return false
  const wall = probeWall(motor, flat(v), t.reach)
  if (!wall) return false
  // Capsule sweeps inside the contact skin can jitter by a few degrees on a flat face.
  const measured = unit(flat(wall.hit.normal1))
  const normal = previous && dot(previous, measured) > 0.998 ? previous : measured
  const chains = run?.chains ?? 0
  const crossing = Boolean(run?.wall) && dot(run!.wall!, normal) < t.chainDot && chains < t.chains
  const spent = crossing ? Math.max(0, run!.spent - t.seconds * t.chainRefund) : run?.spent ?? 0
  if (spent + 1e-8 >= t.seconds) return false
  const along = reject(flat(v), normal)
  const speed = length(along)
  if (speed < t.entry || dot(wish, normal) > t.away || dot(unit(along), wish) < t.alignment || dot(v, normal) > t.releaseSpeed) return false
  const drive = Math.min(t.drive * TICK, Math.max(0, t.speed - speed))
  const grip = Math.min(t.grip, wall.hit.time_of_impact / TICK, t.gripAcceleration * TICK - dot(v, normal))
  motor.velocity = plus(scale(along, 1 + drive / speed), scale(normal, -grip))
  motor.velocity.y = v.y + Math.min(t.brake * TICK, Math.max(0, -v.y))
  motor.traversal.wallRun = { spent: spent + TICK, normal, wall: normal, chains: chains + (crossing ? 1 : 0) }
  return true
}

function tryWallJump(motor: MovementMotor, input: MovementInput) {
  const probe = probeWall(motor, length(input.wish) ? input.wish : input.facing, motor.tuning.wallReach + motor.tuning.wallKickReach)
  if (!probe) return false
  const closest = probe.hit

  const normal = unit(flat(closest.normal1))
  motor.lastWall = closest.collider.handle
  motor.lastWallNormal = normal
  const along = reject(flat(motor.velocity), normal)
  const glance = smoothstep(motor.tuning.wallGlanceSpeed, motor.tuning.wallGlanceSpeed + 7, length(along))
  const push = motor.tuning.wallPush + (motor.tuning.wallGlancePush - motor.tuning.wallPush) * glance
  const climb = motor.tuning.wallClimb
  const rise = -dot(input.wish, normal) >= climb.alignment ? climb.height : motor.tuning.wallJumpHeight
  const height = rise + (motor.tuning.wallGlanceHeight - rise) * glance
  motor.velocity = plus(along, scale(normal, push))
  jumpWithSpeed(motor, height, 'Wall jump')
  motor.wallKick = motor.tuning.wallKickCue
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
  const exitSpeed = Math.max(carriedSpeed, t.runSpeed * 0.82)
  const exitVelocity = scale(direction, exitSpeed)
  motor.mantle = {
    start, midpoint, end, elapsed: 0,
    duration: Math.max(t.mantleMinDuration, Math.min(t.mantleMaxDuration, t.mantleBaseDuration + rise * t.mantleHeightTime)),
    exitVelocity,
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
    updateCrouch(motor, input.crouch)
    motor.mode = groundMode(motor)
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
