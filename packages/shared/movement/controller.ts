import RAPIER from '@dimforge/rapier3d-compat'
import { dot, flat, length, minus, plus, reject, scale, unit, vec, type Vec3 } from './math'
import { findRail, type Traversal } from './traversal'
import { movementTuning, TICK } from './tuning'
import type { pilotMovement } from './pilot'

const down = vec(0, -1, 0)
const up = vec(0, 1, 0)
const identity = { x: 0, y: 0, z: 0, w: 1 }

export interface MovementInput {
  wish: Vec3
  facing: Vec3
  jump: boolean
  /** True while jump remains held; lets ledges catch a buffered, held jump. */
  jumpHeld?: boolean
  dash: boolean
  crouch: boolean
  boost?: boolean
  pitch?: number
}

export interface MovementForces {
  speedScale?: number
  pull?: { target: Vec3; acceleration: number; maxSpeed: number; gravityAssist: number }
  verticalSpeed?: number
}

export type MovementMode = 'Idle' | 'Run' | 'Crouch' | 'Slide' | 'Jump' | 'Dash' | 'Air dash'
  | 'Dash jump' | 'Double jump' | 'Wall jump' | 'Mantle' | 'Airborne' | 'Grind' | 'Launch' | 'Boost' | 'Plunge'

interface RocketState {
  fuel: number
  refuelIn: number
  boosting: boolean
  depleted: boolean
  braked: boolean
  plunge: number
  recovery: number
}

export interface MovementState {
  position: Vec3
  velocity: Vec3
  acceleration: Vec3
  grounded: boolean
  surfaceNormal: Vec3
  height: number
  stamina: number
  recharge: number
  dashTimer: number
  dashGrace: number
  jumpBuffer: number
  coyoteTime: number
  sliding: boolean
  airDashUsed: boolean
  doubleJumpUsed: boolean
  jumpCount: number
  mode: MovementMode
  dashMode: MovementMode
  airMode: MovementMode
  lastWall: number | null
  lastWallNormal: Vec3 | null
  rocket?: RocketState
  mantle: null | {
    start: Vec3
    midpoint: Vec3
    end: Vec3
    elapsed: number
    duration: number
    exitVelocity: Vec3
    slideOnExit: boolean
  }
}

export class MovementController {
  position: Vec3
  velocity = vec()
  acceleration = vec()
  surface = up
  grounded = false
  sliding = false
  height: number
  mode: MovementMode = 'Idle'
  stamina: number
  staminaCapacity: number
  recharge = 0
  dashTimer = 0
  jumpCount = 0
  lastWallNormal: Vec3 | null = null
  rocket?: RocketState
  plunged = false

  readonly collider: RAPIER.Collider
  private readonly solver: RAPIER.KinematicCharacterController
  private readonly standing: RAPIER.Capsule
  private readonly crouching: RAPIER.Capsule
  private readonly cameraProbe = new RAPIER.Ball(0.20)
  private readonly walkableNormal: number
  private readonly contact = new RAPIER.CharacterCollision()
  private jumpBuffer = 0
  private coyote = 0
  private dashGrace = 0
  private airDashUsed = false
  private doubleJumpUsed = false
  private dashMode: MovementMode = 'Dash'
  private airMode: MovementMode = 'Airborne'
  private lastWall: number | null = null
  private mantle: MovementState['mantle'] = null
  private slideFriction: number

  constructor(
    private readonly world: RAPIER.World,
    spawn: Vec3,
    readonly tuning: typeof movementTuning & { rocket?: typeof pilotMovement.rocket } = movementTuning,
    private readonly traversal?: Traversal,
  ) {
    const t = tuning
    this.position = spawn
    this.height = t.standingHeight
    this.stamina = t.staminaCharges
    this.staminaCapacity = t.staminaCharges
    this.slideFriction = t.slideFriction
    this.walkableNormal = Math.cos(t.maxSlope)
    this.standing = new RAPIER.Capsule(t.standingHeight / 2 - t.radius, t.radius)
    this.crouching = new RAPIER.Capsule(t.crouchingHeight / 2 - t.radius, t.radius)
    this.collider = world.createCollider(new RAPIER.ColliderDesc(this.standing))
    this.solver = world.createCharacterController(t.collisionMargin)
    this.solver.setMaxSlopeClimbAngle(t.maxSlope)
    this.solver.setMinSlopeSlideAngle(t.maxSlope)
    this.reset(spawn)
  }

  reset(spawn: Vec3) {
    this.position = { ...spawn }
    this.velocity = vec()
    this.acceleration = vec()
    this.setHeight(this.tuning.standingHeight)
    this.syncCollider()
    this.grounded = false
    this.surface = up
    this.sliding = false
    this.stamina = this.staminaCapacity
    this.recharge = 0
    this.dashTimer = 0
    this.dashGrace = 0
    this.jumpBuffer = 0
    this.coyote = 0
    this.mantle = null
    this.mode = 'Idle'
    this.airMode = 'Airborne'
    this.rocket = this.tuning.rocket && this.fullRocket()
    this.plunged = false
    this.resetAirMoves()
  }

  setEquipment(staminaCapacity: number, slideFriction: number) {
    this.stamina = this.stamina === this.staminaCapacity ? staminaCapacity : Math.min(staminaCapacity, this.stamina)
    this.staminaCapacity = staminaCapacity
    this.slideFriction = slideFriction
    if (this.stamina === staminaCapacity) this.recharge = 0
  }

  get mantling() { return this.mantle !== null }

  blinkDestination(direction: Vec3, range: number) {
    if (this.grounded && direction.y < 0 && length(flat(direction)) > this.tuning.blinkMinHorizontalDirection) {
      direction = unit(reject(direction, this.surface))
    }
    const shape = this.height === this.tuning.standingHeight ? this.standing : this.crouching
    const hit = this.cast(this.center(), direction, shape, range, 0)
    const distance = hit ? Math.max(0, hit.time_of_impact - 2 * this.tuning.collisionMargin) : range
    return plus(this.position, scale(direction, distance))
  }

  reposition(position: Vec3) {
    this.position = { ...position }
    this.syncCollider()
    this.grounded = false
    this.surface = up
    this.sliding = false
    this.mantle = null
    if (this.rocket) {
      this.rocket.boosting = false
      this.rocket.plunge = this.rocket.recovery = 0
      this.plunged = false
    }
  }

  impulse(velocity: Vec3) {
    this.velocity = plus(this.velocity, velocity)
    if (velocity.y > 0) {
      this.grounded = false
      this.coyote = 0
    }
  }

  swordBrake() {
    if (this.grounded || !this.rocket || this.rocket.braked || this.rocket.plunge > 0) return
    this.rocket.braked = true
    this.velocity = scale(this.velocity, this.tuning.rocket!.swordBrake)
  }

  startPlunge() {
    const rocket = this.rocket
    if (this.grounded || !rocket || rocket.plunge > 0 || rocket.recovery > 0) return false
    rocket.plunge = this.tuning.rocket!.plungeSeconds
    rocket.braked = true
    this.velocity = scale(flat(this.velocity), 0.32)
    return true
  }

  step(input: MovementInput, forces: MovementForces = {}) {
    const t = this.tuning
    input = this.validatedInput(input)
    if (t.rocket) {
      this.stepRocket(input, forces.speedScale ?? 1, t.rocket)
      return
    }
    const previousVelocity = this.velocity
    this.regenerate()
    if (this.mantle) {
      this.advanceMantle(previousVelocity, input)
      return
    }

    if (this.traversal && !forces.pull && forces.verticalSpeed === undefined
      && this.useTraversal(input, previousVelocity)) return

    this.jumpBuffer = Math.max(0, this.jumpBuffer - TICK)
    if (input.jump) this.jumpBuffer = t.jumpBuffer
    this.coyote = this.grounded ? t.coyoteTime : Math.max(0, this.coyote - TICK)
    this.dashGrace = Math.max(0, this.dashGrace - TICK)
    // Keep a standing capsule throughout the climb, even when crouch is held
    // to request the mantle glide at the exit.
    if (!input.crouch) this.updateCrouch(false)

    if (input.dash && this.dashTimer <= 0 && (this.grounded || !this.airDashUsed) && this.spend()) {
      const direction = length(input.wish) ? input.wish : input.facing
      const speed = Math.max(t.dashSpeed, length(flat(this.velocity)))
      this.velocity = scale(direction, speed)
      this.dashTimer = t.dashDuration
      this.dashGrace = 0
      this.dashMode = this.grounded ? 'Dash' : 'Air dash'
      if (!this.grounded) this.airDashUsed = true
    }

    if (forces.verticalSpeed === undefined && !this.grounded
      && (this.jumpBuffer > 0 || input.jumpHeld) && this.tryMantle(input)) {
      this.advanceMantle(previousVelocity, input)
      return
    }

    this.updateCrouch(input.crouch)
    if (forces.verticalSpeed === undefined && this.jumpBuffer > 0 && this.dashTimer <= t.dashJumpWindow) {
      if (this.coyote > 0 || this.dashTimer > 0 || this.dashGrace > 0) {
        const dashJump = this.dashTimer > 0 || this.dashGrace > 0
        // A dash jump is a second stamina action on top of the dash itself.
        if (!dashJump || this.spend()) this.launch(t.jumpHeight, dashJump ? 'Dash jump' : 'Jump')
      } else if (!this.tryWallJump(input) && !this.doubleJumpUsed && this.spend()) {
        this.doubleJumpUsed = true
        this.launch(t.doubleJumpHeight, 'Double jump')
      }
    }

    const dashing = this.dashTimer > 0
    if (dashing) {
      this.dashTimer = Math.max(0, this.dashTimer - TICK)
      if (this.dashTimer < 1e-6) {
        this.dashTimer = 0
        this.dashGrace = t.dashJumpGrace
      }
    } else if (this.grounded) {
      this.accelerateOnGround(input.wish, forces.speedScale ?? 1, Boolean(forces.pull))
    } else {
      this.accelerateInAir(input.wish, forces.speedScale ?? 1)
    }

    const pull = forces.pull
    const pullDirection = pull ? unit(minus(pull.target, this.center())) : undefined
    if (!this.grounded && !dashing) {
      const slope = (pullDirection?.y ?? 0) / t.pullFullGravityAssistSlope
      const assist = (pull?.gravityAssist ?? 0) * Math.max(0, Math.min(1, slope))
      this.velocity.y = Math.max(-t.maxFallSpeed, this.velocity.y - t.gravity * (1 - assist) * TICK)
    }

    let lifting = false
    if (pull && pullDirection) {
      const room = Math.max(0, pull.maxSpeed - dot(this.velocity, pullDirection))
      this.velocity = plus(this.velocity, scale(pullDirection, Math.min(room, pull.acceleration * TICK)))
      lifting = this.velocity.y > t.pullDetachSpeed && pullDirection.y > t.pullDetachSlope
    }
    if (forces.verticalSpeed !== undefined) this.velocity.y = forces.verticalSpeed
    this.move(scale(this.velocity, TICK), this.grounded && !lifting, !lifting || this.velocity.y <= 0)
    this.acceleration = scale(minus(this.velocity, previousVelocity), 1 / TICK)
    this.mode = dashing ? this.dashMode : this.grounded ? this.groundMode() : this.airMode
  }

  private fullRocket(): RocketState {
    return { fuel: this.tuning.rocket!.capacity, refuelIn: 0, boosting: false, depleted: false,
      braked: false, plunge: 0, recovery: 0 }
  }

  private stepRocket(input: MovementInput, speedScale: number, tuning: typeof pilotMovement.rocket) {
    const rocket = this.rocket!
    const before = this.velocity
    this.plunged = false
    rocket.recovery = Math.max(0, rocket.recovery - TICK)
    const diving = rocket.plunge > 0
    this.jumpBuffer = input.jump ? this.tuning.jumpBuffer : Math.max(0, this.jumpBuffer - TICK)
    this.coyote = this.grounded ? this.tuning.coyoteTime : Math.max(0, this.coyote - TICK)
    if (this.mantle || tuning.mantle && !diving && !this.grounded && this.jumpBuffer > 0 && this.tryMantle(input)) {
      rocket.boosting = false
      this.advanceMantle(before, input)
      return
    }
    this.updateCrouch(tuning.slide && input.crouch)
    if (!diving && rocket.recovery === 0 && this.jumpBuffer > 0) {
      if (this.coyote > 0) this.launch(this.tuning.jumpHeight, 'Jump')
      else if (tuning.wallJump) this.tryWallJump(input)
    }

    if (!input.boost) rocket.depleted = false
    const fuelPerTick = tuning.consumption * TICK
    rocket.boosting = Boolean(input.boost && !rocket.depleted && !diving && rocket.recovery === 0
      && rocket.fuel + 1e-8 >= fuelPerTick)
    const hasWish = length(input.wish) > 0
    const steer = hasWish ? input.wish : input.facing
    const tangent = unit(reject(steer, this.surface))
    const pitch = input.pitch ?? 0
    const ridingRamp = this.grounded && hasWish && tangent.y > 0.08 && pitch < 0.45
    if (rocket.boosting) {
      rocket.fuel = Math.max(0, rocket.fuel - fuelPerTick)
      rocket.depleted = rocket.fuel + 1e-8 < fuelPerTick
      rocket.refuelIn = tuning.refuelDelay
      const lift = hasWish ? 0.46 : 0.78
      const direction = ridingRamp ? tangent : unit(plus(steer, vec(0, Math.max(0.36, lift + pitch * 0.62))))
      const horizontal = flat(direction)
      const along = dot(flat(this.velocity), unit(horizontal))
      const drive = Math.max(0, Math.min(1, (tuning.softSpeed - along) / 5))
      const thrust = scale(plus(scale(horizontal, drive), vec(0, direction.y * (ridingRamp ? drive : 1))),
        tuning.acceleration * TICK)
      this.velocity = plus(this.velocity, ridingRamp ? reject(thrust, this.surface) : thrust)
      if (this.grounded && !ridingRamp && this.velocity.y > 0.08) {
        this.grounded = false
        this.coyote = 0
      }
    } else {
      rocket.refuelIn = Math.max(0, rocket.refuelIn - TICK)
      if (rocket.refuelIn <= 1e-8) {
        const rate = this.grounded ? tuning.groundRefuel : tuning.airRefuel
        rocket.fuel = Math.min(tuning.capacity, rocket.fuel + rate * TICK)
      }
      if (!diving) {
        if (this.grounded) this.accelerateOnGround(input.wish, speedScale, false)
        else this.accelerateInAir(input.wish, speedScale)
      }
    }

    if (!this.grounded) this.velocity = plus(this.velocity, vec(0, -this.tuning.gravity * TICK))
    if (diving) this.velocity = { ...this.velocity, y: -tuning.plungeSpeed }
    this.capSpeed(tuning.maxSpeed)
    this.move(scale(this.velocity, TICK), this.grounded, this.grounded || this.velocity.y <= 0)
    this.capSpeed(tuning.maxSpeed)
    if (!this.grounded && this.coyote > 0 && this.velocity.y > 0 && rocket.boosting) this.airMode = 'Launch'
    if (diving) {
      rocket.plunge = Math.max(0, rocket.plunge - TICK)
      if (this.grounded || rocket.plunge === 0) {
        this.plunged = this.grounded
        rocket.plunge = 0
        rocket.recovery = tuning.recoverySeconds
      }
    }
    if (this.grounded) rocket.braked = false
    this.acceleration = scale(minus(this.velocity, before), 1 / TICK)
    this.mode = rocket.plunge > 0 ? 'Plunge' : rocket.boosting ? 'Boost' : this.grounded ? this.groundMode() : this.airMode
  }

  private capSpeed(cap: number) {
    const speed = length(this.velocity)
    if (speed > cap) this.velocity = scale(this.velocity, cap / speed)
  }

  private useTraversal(input: MovementInput, previousVelocity: Vec3) {
    const t = this.tuning
    const traversal = this.traversal!
    if (this.mode === 'Grind' && input.jump) {
      this.launch(t.jumpHeight, 'Jump')
      this.move(scale(this.velocity, TICK), false)
      this.mode = 'Jump'
      return true
    }
    if (input.crouch && !input.dash && !input.jump) {
      const intent = length(input.wish) ? input.wish : unit(flat(this.velocity))
      const rail = findRail(traversal, this.position, intent)
      if (rail) {
        this.updateCrouch(true)
        const travel = scale(rail.direction, Math.max(13, length(flat(this.velocity))))
        const correction = scale(minus(rail.nearest, this.position), 13)
        this.velocity = plus(travel, correction)
        this.move(scale(this.velocity, TICK), false)
        this.velocity = travel
        this.grounded = this.sliding = false
        this.coyote = this.jumpBuffer = this.dashTimer = this.dashGrace = 0
        this.resetAirMoves()
        this.airMode = 'Airborne'
        this.acceleration = scale(minus(this.velocity, previousVelocity), 1 / TICK)
        this.mode = 'Grind'
        return true
      }
    }
    if (this.grounded) {
      const pad = traversal.pads.find(({ position }) =>
        Math.abs(position.y - this.position.y) < 0.36 && length(flat(minus(position, this.position))) < 0.9)
      if (pad) {
        this.resetAirMoves()
        this.grounded = this.sliding = false
        this.coyote = this.jumpBuffer = this.dashTimer = this.dashGrace = 0
        const carry = scale(flat(this.velocity), 0.25)
        this.velocity = plus(pad.velocity, carry)
        this.move(scale(this.velocity, TICK), false)
        this.airMode = this.mode = 'Launch'
        this.acceleration = scale(minus(this.velocity, previousVelocity), 1 / TICK)
        return true
      }
    }
    return false
  }

  getSnapshot(): MovementState {
    return {
      position: { ...this.position }, velocity: { ...this.velocity }, acceleration: { ...this.acceleration },
      grounded: this.grounded, surfaceNormal: { ...this.surface }, height: this.height,
      stamina: this.stamina, recharge: this.recharge, dashTimer: this.dashTimer,
      dashGrace: this.dashGrace, jumpBuffer: this.jumpBuffer, coyoteTime: this.coyote,
      sliding: this.sliding, airDashUsed: this.airDashUsed, doubleJumpUsed: this.doubleJumpUsed,
      jumpCount: this.jumpCount, mode: this.mode, dashMode: this.dashMode, airMode: this.airMode,
      lastWall: this.lastWall, lastWallNormal: this.lastWallNormal && { ...this.lastWallNormal },
      ...(this.rocket && { rocket: { ...this.rocket } }),
      mantle: this.mantle && {
        start: { ...this.mantle.start }, midpoint: { ...this.mantle.midpoint }, end: { ...this.mantle.end },
        elapsed: this.mantle.elapsed, duration: this.mantle.duration,
        exitVelocity: { ...this.mantle.exitVelocity }, slideOnExit: this.mantle.slideOnExit,
      },
    }
  }

  restoreSnapshot(state: MovementState) {
    const t = this.tuning
    this.position = { ...state.position }
    this.velocity = { ...state.velocity }
    this.acceleration = { ...state.acceleration }
    this.grounded = state.grounded
    this.surface = { ...state.surfaceNormal }
    this.setHeight(state.height === t.crouchingHeight ? t.crouchingHeight : t.standingHeight)
    this.stamina = Math.max(0, Math.min(this.staminaCapacity, Math.floor(state.stamina)))
    this.recharge = Math.max(0, Math.min(t.staminaRecharge, state.recharge))
    this.dashTimer = Math.max(0, state.dashTimer)
    this.dashGrace = Math.max(0, state.dashGrace)
    this.jumpBuffer = Math.max(0, state.jumpBuffer)
    this.coyote = Math.max(0, state.coyoteTime)
    this.sliding = state.sliding
    this.airDashUsed = state.airDashUsed
    this.doubleJumpUsed = state.doubleJumpUsed
    this.jumpCount = state.jumpCount
    this.mode = state.mode
    this.dashMode = state.dashMode
    this.airMode = state.airMode
    this.lastWall = state.lastWall
    this.lastWallNormal = state.lastWallNormal && { ...state.lastWallNormal }
    this.rocket = t.rocket && (state.rocket ? { ...state.rocket } : this.fullRocket())
    this.plunged = false
    this.mantle = state.mantle && {
      start: { ...state.mantle.start }, midpoint: { ...state.mantle.midpoint }, end: { ...state.mantle.end },
      elapsed: state.mantle.elapsed, duration: state.mantle.duration,
      exitVelocity: { ...state.mantle.exitVelocity }, slideOnExit: state.mantle.slideOnExit,
    }
    this.syncCollider()
  }

  cameraDistance(origin: Vec3, direction: Vec3, distance: number) {
    const hit = this.cast(origin, direction, this.cameraProbe, distance, 0)
    return hit ? hit.time_of_impact : distance
  }

  private regenerate() {
    if (this.stamina >= this.staminaCapacity) return
    this.recharge += TICK
    if (this.recharge + 1e-8 >= this.tuning.staminaRecharge) {
      this.stamina += 1
      this.recharge = Math.max(0, this.recharge - this.tuning.staminaRecharge)
    }
  }

  private validatedInput(input: MovementInput): MovementInput {
    const finite = (value: Vec3 | undefined) => Boolean(value)
      && Number.isFinite(value!.x) && Number.isFinite(value!.y) && Number.isFinite(value!.z)
    const wish = finite(input.wish) ? unit(flat(input.wish)) : vec()
    const facing = finite(input.facing) ? unit(flat(input.facing)) : vec(0, 0, -1)
    return {
      wish: length(wish) > 1 ? unit(wish) : wish,
      facing: length(facing) ? facing : vec(0, 0, -1),
      jump: Boolean(input.jump), jumpHeld: Boolean(input.jumpHeld),
      dash: Boolean(input.dash), crouch: Boolean(input.crouch), boost: Boolean(input.boost),
      pitch: Number.isFinite(input.pitch) ? Math.max(-1.25, Math.min(1.15, input.pitch!)) : 0,
    }
  }

  private spend() {
    if (!this.stamina) return false
    this.stamina -= 1
    return true
  }

  private updateCrouch(held: boolean) {
    const t = this.tuning
    const speed = length(flat(this.velocity))
    this.sliding = held && this.grounded && speed >= (this.sliding ? t.slideEndSpeed : t.slideStartSpeed)
    if (held) {
      this.setHeight(t.crouchingHeight)
    } else if (this.height !== t.standingHeight) {
      const rise = (t.standingHeight - t.crouchingHeight) / 2
      const hit = this.cast(this.center(), up, this.crouching, 2 * rise, t.collisionMargin)
      if (!hit) this.setHeight(t.standingHeight)
    }
  }

  private accelerateOnGround(wish: Vec3, speedScale: number, pulled: boolean) {
    const t = this.tuning
    const tangent = unit(reject(wish, this.surface))
    const carried = reject(this.velocity, this.surface)
    if (this.sliding) {
      const downhill = scale(reject(down, this.surface), t.gravity * TICK)
      const speed = Math.max(0, length(carried) - this.slideFriction * TICK)
      // Steering rotates the carried velocity and cannot add speed on flat ground.
      const steered = unit(plus(scale(unit(carried), speed), scale(tangent, t.slideSteer * TICK)))
      this.velocity = plus(scale(steered, speed), downhill)
      return
    }
    if (this.dashGrace > 0) return
    const speed = this.height === t.standingHeight ? t.runSpeed : t.crouchSpeed
    const difference = minus(scale(tangent, speed * speedScale), carried)
    const rate = (length(wish) ? t.groundAcceleration : t.groundFriction) * (pulled ? t.pullGroundControl : 1)
    this.velocity = plus(carried, scale(unit(difference), Math.min(length(difference), rate * TICK)))
  }

  private accelerateInAir(wish: Vec3, speedScale: number) {
    const t = this.tuning
    const horizontal = flat(this.velocity)
    const added = Math.min(t.airAcceleration * TICK, Math.max(0, t.airSpeed * speedScale - dot(horizontal, wish)))
    const next = plus(horizontal, scale(wish, added))
    const limit = Math.max(t.airSpeed, Math.min(t.airMomentumLimit, length(horizontal)))
    const speed = length(next)
    this.velocity = { ...scale(next, speed > limit ? limit / speed : 1), y: this.velocity.y }
  }

  private launch(height: number, mode: MovementMode) {
    this.velocity = { ...flat(this.velocity), y: Math.sqrt(2 * this.tuning.gravity * height) }
    this.grounded = false
    this.sliding = false
    this.coyote = 0
    this.jumpBuffer = 0
    this.dashTimer = 0
    this.dashGrace = 0
    this.jumpCount += 1
    this.airMode = mode
  }

  private tryWallJump(input: MovementInput) {
    const direction = length(input.wish) ? input.wish : input.facing
    // Check each side as well as the approach so a player can push off while
    // running parallel to a wall. Prefer the closest eligible surface.
    const side = vec(-direction.z, 0, direction.x)
    let closest: RAPIER.ColliderShapeCastHit | null = null
    for (const approach of [direction, side, scale(side, -1)]) {
      const hit = this.cast(plus(this.center(), vec(0, this.tuning.collisionMargin * 2)),
        approach, this.height === this.tuning.standingHeight ? this.standing : this.crouching,
        this.tuning.wallReach)
      if (!hit || Math.abs(hit.normal1.y) > this.tuning.wallNormalY) continue
      if (this.lastWall === hit.collider.handle && this.lastWallNormal
        && dot(this.lastWallNormal, hit.normal1) > this.tuning.wallRepeatDot) continue
      if (!closest || hit.time_of_impact < closest.time_of_impact) closest = hit
    }
    if (!closest) return false

    const normal = unit(flat(closest.normal1))
    this.lastWall = closest.collider.handle
    this.lastWallNormal = normal
    this.velocity = plus(reject(flat(this.velocity), normal), scale(normal, this.tuning.wallPush))
    this.launch(this.tuning.wallJumpHeight, 'Wall jump')
    return true
  }

  private tryMantle(input: MovementInput) {
    const t = this.tuning
    if (!length(input.wish)) return false
    const direction = input.wish
    const reach = t.radius + t.mantleReach
    const front = plus(this.position, vec(0, t.mantleMinHeight))
    const face = this.ray(front, direction, reach)
    if (!face || Math.abs(face.normal.y) > t.wallNormalY) return false

    const forward = scale(direction, face.timeOfImpact + t.mantleInset)
    const topProbe = plus(plus(this.position, forward), vec(0, t.mantleMaxHeight + t.collisionMargin))
    const top = this.ray(topProbe, down, t.mantleMaxHeight - t.mantleMinHeight + t.collisionMargin)
    if (!top || top.collider.handle !== face.collider.handle || top.normal.y < this.walkableNormal) return false
    const rise = topProbe.y - top.timeOfImpact - this.position.y
    if (rise < t.mantleMinHeight || rise > t.mantleMaxHeight) return false

    const raised = plus(this.position, vec(0, rise + 2 * t.collisionMargin))
    if (this.cast(this.center(), up, this.standing, raised.y - this.position.y)
      || this.cast(this.center(raised), direction, this.standing, length(forward))) return false

    const end = plus(raised, forward)
    const start = { ...this.position }
    // Lift fully clear of the lip before crossing it. This keeps the sweep
    // from scraping the wall while still easing through both phases.
    const midpoint = raised
    const carriedSpeed = Math.max(0, dot(flat(this.velocity), direction))
    const exitSpeed = Math.max(carriedSpeed, input.crouch ? t.slideStartSpeed + t.mantleSlideBoost : t.runSpeed * 0.82)
    const exitVelocity = scale(direction, exitSpeed)
    this.mantle = {
      start, midpoint, end, elapsed: 0,
      duration: Math.max(t.mantleMinDuration, Math.min(t.mantleMaxDuration, t.mantleBaseDuration + rise * t.mantleHeightTime)),
      exitVelocity, slideOnExit: input.crouch,
    }
    this.setHeight(t.standingHeight)
    this.jumpBuffer = 0
    this.grounded = false
    this.sliding = false
    return true
  }

  private advanceMantle(previousVelocity: Vec3, input: MovementInput) {
    const mantle = this.mantle
    if (!mantle) return
    mantle.slideOnExit = input.crouch
    const exitDirection = unit(flat(mantle.exitVelocity))
    const exitSpeed = Math.max(dot(flat(mantle.exitVelocity), exitDirection),
      mantle.slideOnExit ? this.tuning.slideStartSpeed + this.tuning.mantleSlideBoost : this.tuning.runSpeed * 0.82)
    mantle.exitVelocity = scale(exitDirection, exitSpeed)
    mantle.elapsed = Math.min(mantle.duration, mantle.elapsed + TICK)
    const progress = mantle.elapsed / mantle.duration
    const phase = progress < 0.58 ? progress / 0.58 : (progress - 0.58) / 0.42
    const eased = phase * phase * (3 - 2 * phase)
    const from = progress < 0.58 ? mantle.start : mantle.midpoint
    const to = progress < 0.58 ? mantle.midpoint : mantle.end
    const target = plus(scale(from, 1 - eased), scale(to, eased))
    const delta = minus(target, this.position)
    const before = this.position
    this.move(delta, false, false)
    this.velocity = scale(minus(this.position, before), 1 / TICK)
    this.mode = 'Mantle'
    this.airMode = 'Airborne'
    if (progress >= 1 - 1e-6) {
      this.position = { ...mantle.end }
      this.syncCollider()
      this.mantle = null
      this.velocity = { ...mantle.exitVelocity }
      this.grounded = true
      this.surface = up
      this.setHeight(mantle.slideOnExit ? this.tuning.crouchingHeight : this.tuning.standingHeight)
      this.sliding = mantle.slideOnExit
      this.mode = mantle.slideOnExit ? 'Slide' : 'Run'
      this.resetAirMoves()
    } else if (length(minus(delta, minus(this.position, before))) > this.tuning.collisionMargin * 2) {
      this.mantle = null
      this.velocity = vec()
    }
    this.acceleration = scale(minus(this.velocity, previousVelocity), 1 / TICK)
  }

  private groundMode(): MovementMode {
    if (this.sliding) return 'Slide'
    if (this.height === this.tuning.crouchingHeight) return 'Crouch'
    return length(flat(this.velocity)) > 0.2 ? 'Run' : 'Idle'
  }

  private move(delta: Vec3, snap: boolean, detectGround = true) {
    const t = this.tuning
    // A small downward component allows Rapier to snap to a descending slope.
    if (snap) {
      this.solver.enableSnapToGround(t.groundSnap)
      delta = plus(delta, vec(0, -t.groundProbe * TICK * 8))
    } else {
      this.solver.disableSnapToGround()
    }
    this.solver.computeColliderMovement(this.collider, delta)
    this.position = plus(this.position, this.solver.computedMovement())
    this.syncCollider()

    for (let i = 0; i < this.solver.numComputedCollisions(); i++) {
      const hit = this.solver.computedCollision(i, this.contact)
      if (!hit) continue
      const normal = hit.normal1
      if (normal.y >= this.walkableNormal) {
        // The sweep already moves uphill along the bank. Carry that contact
        // tangent into velocity so the ramp lip releases the pilot upward.
        if (t.rocket && normal.y < 0.995 && dot(this.velocity, normal) < 0) {
          this.velocity = reject(this.velocity, normal)
        }
        continue
      }
      if (dot(this.velocity, normal) < 0) this.velocity = reject(this.velocity, normal)
    }

    this.grounded = detectGround && this.solver.computedGrounded()
    if (!this.grounded) {
      this.surface = up
      return
    }

    const shape = this.height === t.standingHeight ? this.standing : this.crouching
    const ground = this.cast(plus(this.center(), vec(0, t.collisionMargin)), down, shape, t.groundProbe)
    this.surface = ground && ground.normal1.y >= this.walkableNormal ? ground.normal1 : up
    const horizontal = flat(this.velocity)
    // Preserve horizontal landing speed and follow the ground tangent.
    this.velocity = {
      ...horizontal,
      y: -(horizontal.x * this.surface.x + horizontal.z * this.surface.z) / this.surface.y,
    }
    this.resetAirMoves()
  }

  private resetAirMoves() {
    this.airDashUsed = false
    this.doubleJumpUsed = false
    this.jumpCount = 0
    this.lastWall = null
    this.lastWallNormal = null
    this.airMode = 'Airborne'
  }

  private setHeight(height: number) {
    if (height === this.height) return
    this.height = height
    this.collider.setShape(height === this.tuning.standingHeight ? this.standing : this.crouching)
    this.syncCollider()
  }

  private center(position = this.position) {
    return plus(position, vec(0, this.height / 2))
  }

  private syncCollider() {
    this.collider.setTranslation(this.center())
  }

  private cast(origin: Vec3, direction: Vec3, shape: RAPIER.Shape, distance: number,
    margin = this.tuning.collisionMargin) {
    return this.world.castShape(origin, identity, direction, shape, margin, distance, false,
      undefined, undefined, this.collider)
  }

  private ray(origin: Vec3, direction: Vec3, distance: number) {
    return this.world.castRayAndGetNormal(new RAPIER.Ray(origin, direction), distance, true,
      undefined, undefined, this.collider)
  }
}
