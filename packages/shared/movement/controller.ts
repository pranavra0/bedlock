import RAPIER from '@dimforge/rapier3d-compat'
import { dot, flat, length, minus, plus, reject, scale, unit, vec, type Vec3 } from './math'
import { TICK } from './tuning'
import { pilotMovement } from './pilot'
import { characterGroups, terrainQueries } from '../physics/stage'

const down = vec(0, -1, 0)
const up = vec(0, 1, 0)
const identity = { x: 0, y: 0, z: 0, w: 1 }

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

export type MovementMode = 'Idle' | 'Run' | 'Crouch' | 'Slide' | 'Jump' | 'Wall jump'
  | 'Mantle' | 'Airborne' | 'Launch' | 'Boost' | 'Plunge'

interface RocketState {
  fuel: number
  refuelIn: number
  boosting: boolean
  direction: Vec3
  depleted: boolean
  braked: boolean
  plunge: number
  plungeStartY?: number
  plungeDescent?: number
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
  sliding: boolean
  mode: MovementMode
  airMode: MovementMode
  lastWall: number | null
  lastWallNormal: Vec3 | null
  rocket: RocketState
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
  lastWallNormal: Vec3 | null = null
  rocket: RocketState
  plunged = false
  plungeDrop = 0
  wallRebound?: Vec3

  collider: RAPIER.Collider
  private readonly solver: RAPIER.KinematicCharacterController
  private standing: RAPIER.Capsule
  private crouching: RAPIER.Capsule
  private readonly cameraProbe = new RAPIER.Ball(0.20)
  private walkableNormal: number
  private readonly contact = new RAPIER.CharacterCollision()
  private jumpBuffer = 0
  private coyote = 0
  private airMode: MovementMode = 'Airborne'
  private lastWall: number | null = null
  private mantle: MovementState['mantle'] = null

  constructor(
    private readonly world: RAPIER.World,
    spawn: Vec3,
    public tuning = pilotMovement,
  ) {
    const t = tuning
    this.position = spawn
    this.height = t.standingHeight
    this.rocket = this.fullRocket()
    this.walkableNormal = Math.cos(t.maxSlope)
    this.standing = new RAPIER.Capsule(t.standingHeight / 2 - t.radius, t.radius)
    this.crouching = new RAPIER.Capsule(t.crouchingHeight / 2 - t.radius, t.radius)
    this.collider = world.createCollider(new RAPIER.ColliderDesc(this.standing).setCollisionGroups(characterGroups))
    this.solver = world.createCharacterController(t.collisionMargin)
    this.solver.setMaxSlopeClimbAngle(t.maxSlope)
    this.solver.setMinSlopeSlideAngle(t.maxSlope)
    this.reset(spawn)
  }

  dispose() {
    this.world.removeCharacterController(this.solver)
    this.world.removeCollider(this.collider, true)
  }

  setProfile(tuning: typeof pilotMovement) {
    if (this.tuning === tuning) return
    this.tuning = tuning
    this.walkableNormal = Math.cos(tuning.maxSlope)
    this.standing = new RAPIER.Capsule(tuning.standingHeight / 2 - tuning.radius, tuning.radius)
    this.crouching = new RAPIER.Capsule(tuning.crouchingHeight / 2 - tuning.radius, tuning.radius)
    this.world.removeCollider(this.collider, true)
    this.collider = this.world.createCollider(new RAPIER.ColliderDesc(this.standing).setCollisionGroups(characterGroups))
    this.reset(this.position)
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
    this.jumpBuffer = 0
    this.coyote = 0
    this.mantle = null
    this.mode = 'Idle'
    this.airMode = 'Airborne'
    this.rocket = this.fullRocket()
    this.plunged = false
    this.plungeDrop = 0
    this.wallRebound = undefined
    this.clearWallContact()
  }

  impulse(velocity: Vec3) {
    this.velocity = plus(this.velocity, velocity)
    if (velocity.y > 0) {
      this.grounded = false
      this.coyote = 0
    }
  }

  displacementDistance(direction: Vec3, range: number) {
    const shape = this.height === this.tuning.standingHeight ? this.standing : this.crouching
    return this.cast(this.center(), direction, shape, range)?.time_of_impact ?? range
  }

  displace(direction: Vec3, range: number, minimum: number) {
    const shape = this.height === this.tuning.standingHeight ? this.standing : this.crouching
    const hit = this.cast(this.center(), direction, shape, range)
    const distance = hit?.time_of_impact ?? range
    if (distance < minimum) return false
    this.position = plus(this.position, scale(direction, distance))
    this.syncCollider()
    const floor = this.cast(plus(this.center(), vec(0, this.tuning.collisionMargin)), down, shape, this.tuning.groundProbe)
    this.grounded = this.velocity.y <= 0.08 && Boolean(floor && floor.normal1.y >= this.walkableNormal
      && floor.time_of_impact <= this.tuning.collisionMargin * 3)
    this.surface = this.grounded && floor ? floor.normal1 : up
    this.sliding = this.grounded && this.sliding
    this.mantle = null
    this.coyote = 0
    this.clearWallContact()
    return true
  }

  swordBrake() {
    if (this.grounded || this.rocket.braked || this.rocket.plunge > 0) return
    this.rocket.braked = true
    this.velocity = scale(this.velocity, this.tuning.rocket.swordBrake)
  }

  startPlunge(direction: Vec3) {
    const rocket = this.rocket
    if (this.grounded || rocket.plunge > 0 || rocket.recovery > 0) return false
    this.velocity = this.plungeLaunchVelocity(direction)
    rocket.plunge = this.tuning.rocket.plungeSeconds
    rocket.plungeStartY = this.position.y
    rocket.plungeDescent = -this.velocity.y
    rocket.braked = true
    return true
  }

  cancelPlunge() {
    this.rocket.plunge = 0
    this.rocket.plungeStartY = this.rocket.plungeDescent = undefined
  }

  private plungeLaunchVelocity(direction: Vec3) {
    const tuning = this.tuning.rocket
    const steepness = Math.max(0, Math.min(1, -direction.y / 0.9))
    const forward = scale(unit(flat(direction)), tuning.plungeForwardSpeed)
    const carried = scale(flat(this.velocity), 0.22)
    const horizontal = scale(plus(forward, carried), 1 - steepness)
    const y = -(tuning.plungeGlideDescent + steepness * (tuning.plungeDescent - tuning.plungeGlideDescent))
    return { ...horizontal, y }
  }

  plungeLanding(direction?: Vec3) {
    const tuning = this.tuning.rocket
    let velocity = direction ? this.plungeLaunchVelocity(direction)
      : { ...this.velocity, y: -(this.rocket.plungeDescent ?? tuning.plungeDescent) }
    if (length(velocity) > tuning.maxSpeed) velocity = scale(unit(velocity), tuning.maxSpeed)
    const shape = this.height === this.tuning.standingHeight ? this.standing : this.crouching
    let center = this.center()
    let time = direction ? tuning.plungeSeconds : this.rocket.plunge
    for (let contact = 0; contact < 4 && time > 0; contact++) {
      const speed = length(velocity)
      if (speed < 0.01) return
      const heading = scale(velocity, 1 / speed)
      const hit = this.cast(center, heading, shape, speed * time)
      if (!hit) return
      center = plus(center, scale(heading, hit.time_of_impact))
      if (hit.normal1.y >= this.walkableNormal) return plus(center, vec(0, 0.06 - this.height / 2))
      const inward = dot(velocity, hit.normal1)
      if (inward >= 0) return
      velocity = reject(velocity, hit.normal1)
      center = plus(center, scale(hit.normal1, this.tuning.collisionMargin))
      time -= hit.time_of_impact / speed
    }
  }

  step(input: MovementInput, lunge?: Vec3, thrustScale = 1, steering = 1, externalImpulse?: Vec3, allowWallRebound = false) {
    input = this.validatedInput(input)
    const tuning = this.tuning.rocket
    const rocket = this.rocket
    const before = this.velocity
    this.plunged = false
    this.plungeDrop = 0
    this.wallRebound = undefined
    rocket.recovery = Math.max(0, rocket.recovery - TICK)
    const diving = rocket.plunge > 0
    this.jumpBuffer = input.jump ? this.tuning.jumpBuffer : Math.max(0, this.jumpBuffer - TICK)
    this.coyote = this.grounded ? this.tuning.coyoteTime : Math.max(0, this.coyote - TICK)
    if (this.mantle || tuning.mantle && !diving && !this.grounded && (this.jumpBuffer > 0 || input.jumpHeld) && this.tryMantle(input)) {
      rocket.boosting = false
      rocket.direction = vec()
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
    rocket.boosting = Boolean(input.boost && thrustScale > 0 && !rocket.depleted && !diving && rocket.recovery === 0
      && rocket.fuel + 1e-8 >= fuelPerTick)
    rocket.direction = vec()
    const hasWish = length(input.wish) > 0
    const steer = hasWish ? input.wish : input.facing
    const tangent = unit(reject(steer, this.surface))
    const pitch = input.pitch ?? 0
    const ridingRamp = this.grounded && hasWish && tangent.y > 0.08 && pitch < 0.45
    if (rocket.boosting) {
      rocket.fuel = Math.max(0, rocket.fuel - fuelPerTick)
      rocket.depleted = rocket.fuel + 1e-8 < fuelPerTick
      rocket.refuelIn = tuning.refuelDelay
      if (!this.grounded) this.steerBoostInAir(flat(steer), tuning.airTurnRate * thrustScale)
      const lift = hasWish ? 0.46 : 0.78
      const direction = ridingRamp ? tangent : unit(plus(steer, vec(0, Math.max(0.36, lift + pitch * 0.62))))
      const horizontal = flat(direction)
      const along = dot(flat(this.velocity), unit(horizontal))
      const drive = Math.max(0, Math.min(1, (tuning.softSpeed - along) / 5))
      const thrust = scale(plus(scale(horizontal, drive), vec(0, direction.y * (ridingRamp ? drive : 1))),
        tuning.acceleration * TICK * thrustScale)
      const applied = ridingRamp ? reject(thrust, this.surface) : thrust
      rocket.direction = unit(applied)
      this.velocity = plus(this.velocity, applied)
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
      if (diving) {
        if (hasWish) {
          const horizontal = flat(this.velocity)
          const speed = Math.max(length(horizontal), tuning.plungeSteerSpeed)
          const change = minus(scale(input.wish, speed), horizontal)
          const correction = scale(unit(change), Math.min(length(change), tuning.plungeSteerAcceleration * steering * TICK))
          this.velocity = plus(this.velocity, correction)
        }
      } else if (this.grounded) this.accelerateOnGround(input.wish, steering)
      else this.accelerateInAir(scale(input.wish, steering))
    }

    if (externalImpulse) this.impulse(externalImpulse)
    if (!this.grounded) this.velocity = plus(this.velocity, vec(0, -this.tuning.gravity * TICK))
    if (diving) this.velocity = { ...this.velocity, y: -(rocket.plungeDescent ?? tuning.plungeDescent) }
    this.capSpeed(tuning.maxSpeed)
    const travel = scale(this.velocity, TICK)
    this.move(lunge ? plus(travel, lunge) : travel, this.grounded, this.grounded || this.velocity.y <= 0, allowWallRebound)
    this.capSpeed(tuning.maxSpeed)
    if (!this.grounded && this.coyote > 0 && this.velocity.y > 0 && rocket.boosting) this.airMode = 'Launch'
    if (diving) {
      rocket.plunge = Math.max(0, rocket.plunge - TICK)
      if (this.grounded || rocket.plunge === 0) {
        this.plunged = this.grounded
        if (this.plunged) this.plungeDrop = Math.max(0, (rocket.plungeStartY ?? this.position.y) - this.position.y)
        this.cancelPlunge()
        rocket.recovery = this.grounded ? tuning.recoverySeconds : 0
      }
    }
    if (this.grounded) rocket.braked = false
    this.acceleration = scale(minus(this.velocity, before), 1 / TICK)
    this.mode = rocket.plunge > 0 ? 'Plunge' : rocket.boosting ? 'Boost' : this.grounded ? this.groundMode() : this.airMode
  }

  private fullRocket(): RocketState {
    return { fuel: this.tuning.rocket.capacity, refuelIn: 0, boosting: false, direction: vec(), depleted: false,
      braked: false, plunge: 0, recovery: 0 }
  }

  private capSpeed(cap: number) {
    const speed = length(this.velocity)
    if (speed > cap) this.velocity = scale(this.velocity, cap / speed)
  }

  private steerBoostInAir(direction: Vec3, turnRate: number) {
    const horizontal = flat(this.velocity)
    const speed = length(horizontal)
    const target = unit(flat(direction))
    if (speed < 1e-6 || length(target) < 1e-6) return

    const current = scale(horizontal, 1 / speed)
    const angle = Math.atan2(current.z * target.x - current.x * target.z, dot(current, target))
    const turn = Math.max(-turnRate * TICK, Math.min(turnRate * TICK, angle))
    const cosine = Math.cos(turn)
    const sine = Math.sin(turn)
    this.velocity = {
      ...this.velocity,
      x: (horizontal.x * cosine) + (horizontal.z * sine),
      z: (-horizontal.x * sine) + (horizontal.z * cosine),
    }
  }

  getSnapshot(): MovementState {
    return {
      position: { ...this.position }, velocity: { ...this.velocity }, acceleration: { ...this.acceleration },
      grounded: this.grounded, surfaceNormal: { ...this.surface }, height: this.height,
      jumpBuffer: this.jumpBuffer, coyoteTime: this.coyote, sliding: this.sliding, mode: this.mode, airMode: this.airMode,
      lastWall: this.lastWall, lastWallNormal: this.lastWallNormal && { ...this.lastWallNormal },
      rocket: { ...this.rocket, direction: { ...this.rocket.direction } },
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
    this.jumpBuffer = Math.max(0, state.jumpBuffer)
    this.coyote = Math.max(0, state.coyoteTime)
    this.sliding = state.sliding
    this.mode = state.mode
    this.airMode = state.airMode
    this.lastWall = state.lastWall
    this.lastWallNormal = state.lastWallNormal && { ...state.lastWallNormal }
    this.rocket = { ...state.rocket, direction: { ...state.rocket.direction } }
    this.plunged = false
    this.plungeDrop = 0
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

  private validatedInput(input: MovementInput): MovementInput {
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

  private accelerateOnGround(wish: Vec3, steering = 1) {
    const t = this.tuning
    const tangent = unit(reject(wish, this.surface))
    const carried = reject(this.velocity, this.surface)
    if (this.sliding) {
      const downhill = scale(reject(down, this.surface), t.gravity * TICK)
      const speed = Math.max(0, length(carried) - t.slideFriction * TICK)
      // Steering rotates the carried velocity and cannot add speed on flat ground.
      const steered = unit(plus(scale(unit(carried), speed), scale(tangent, t.slideSteer * TICK)))
      this.velocity = plus(scale(steered, speed), downhill)
      return
    }
    const speed = this.height === t.standingHeight ? t.runSpeed : t.crouchSpeed
    const difference = minus(scale(tangent, speed), carried)
    const rate = length(wish) ? t.groundAcceleration : t.groundFriction
    this.velocity = plus(carried, scale(unit(difference), Math.min(length(difference), rate * TICK * steering)))
  }

  private accelerateInAir(wish: Vec3) {
    const t = this.tuning
    const horizontal = flat(this.velocity)
    const added = Math.min(t.airAcceleration * TICK, Math.max(0, t.airSpeed - dot(horizontal, wish)))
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
      this.clearWallContact()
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

  private move(delta: Vec3, snap: boolean, detectGround = true, allowWallRebound = false) {
    const t = this.tuning
    // A small downward component allows Rapier to snap to a descending slope.
    if (snap) {
      this.solver.enableSnapToGround(t.groundSnap)
      delta = plus(delta, vec(0, -t.groundProbe * TICK * 8))
    } else {
      this.solver.disableSnapToGround()
    }
    this.solver.computeColliderMovement(this.collider, delta, undefined, terrainQueries)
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
      const inward = dot(this.velocity, normal)
      if (inward >= 0) continue
      const tangent = reject(this.velocity, normal)
      if (allowWallRebound && !this.wallRebound && Math.abs(normal.y) < 0.25 && inward < -14) {
        this.wallRebound = normal
        this.velocity = plus(scale(tangent, 0.72), scale(normal, Math.min(12, -inward * 0.58)))
      } else {
        this.velocity = tangent
      }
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
    this.clearWallContact()
  }

  private clearWallContact() {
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
      undefined, terrainQueries, this.collider)
  }

  private ray(origin: Vec3, direction: Vec3, distance: number) {
    return this.world.castRayAndGetNormal(new RAPIER.Ray(origin, direction), distance, true,
      undefined, terrainQueries, this.collider)
  }
}
