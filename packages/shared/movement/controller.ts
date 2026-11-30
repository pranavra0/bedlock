import RAPIER from '@dimforge/rapier3d-compat'
import { dot, flat, length, minus, plus, reject, scale, unit, vec, type Vec3 } from './math'
import { movementTuning, TICK } from './tuning'

const down = vec(0, -1, 0)
const up = vec(0, 1, 0)
const identity = { x: 0, y: 0, z: 0, w: 1 }

export interface MovementInput {
  wish: Vec3
  facing: Vec3
  jump: boolean
  dash: boolean
  crouch: boolean
}

type MovementMode = 'Idle' | 'Run' | 'Crouch' | 'Slide' | 'Jump' | 'Dash' | 'Air dash'
  | 'Dash jump' | 'Double jump' | 'Wall jump' | 'Mantle' | 'Airborne'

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
  recharge = 0
  dashTimer = 0
  jumpCount = 0
  lastWallNormal: Vec3 | null = null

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
  private mantlePath: Vec3[] = []
  private mantleExitVelocity = vec()

  constructor(
    private readonly world: RAPIER.World,
    spawn: Vec3,
    readonly tuning = movementTuning,
  ) {
    const t = tuning
    this.position = spawn
    this.height = t.standingHeight
    this.stamina = t.staminaCharges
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
    this.stamina = this.tuning.staminaCharges
    this.recharge = 0
    this.dashTimer = 0
    this.dashGrace = 0
    this.jumpBuffer = 0
    this.coyote = 0
    this.mantlePath = []
    this.mode = 'Idle'
    this.airMode = 'Airborne'
    this.resetAirMoves()
  }

  step(input: MovementInput) {
    const t = this.tuning
    const previousVelocity = this.velocity
    this.regenerate()
    if (this.mantlePath.length) {
      this.advanceMantle(previousVelocity)
      return
    }

    this.jumpBuffer = Math.max(0, this.jumpBuffer - TICK)
    if (input.jump) this.jumpBuffer = t.jumpBuffer
    this.coyote = this.grounded ? t.coyoteTime : Math.max(0, this.coyote - TICK)
    this.dashGrace = Math.max(0, this.dashGrace - TICK)
    this.updateCrouch(input.crouch)

    if (input.dash && this.dashTimer <= 0 && (this.grounded || !this.airDashUsed) && this.spend()) {
      const direction = length(input.wish) ? input.wish : input.facing
      const speed = Math.max(t.dashSpeed, length(flat(this.velocity)))
      this.velocity = scale(direction, speed)
      this.dashTimer = t.dashDuration
      this.dashGrace = 0
      this.dashMode = this.grounded ? 'Dash' : 'Air dash'
      if (!this.grounded) this.airDashUsed = true
    }

    if (this.jumpBuffer > 0 && this.dashTimer <= t.dashJumpWindow) {
      if (this.coyote > 0 || this.dashTimer > 0 || this.dashGrace > 0) {
        const dashJump = this.dashTimer > 0 || this.dashGrace > 0
        this.launch(t.jumpHeight, dashJump ? 'Dash jump' : 'Jump')
      } else if (this.tryMantle(input)) {
        this.advanceMantle(previousVelocity)
        return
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
      this.accelerateOnGround(input.wish)
    } else {
      this.accelerateInAir(input.wish)
    }

    if (!this.grounded && !dashing) {
      this.velocity.y = Math.max(-t.maxFallSpeed, this.velocity.y - t.gravity * TICK)
    }

    this.move(scale(this.velocity, TICK), this.grounded)
    this.acceleration = scale(minus(this.velocity, previousVelocity), 1 / TICK)
    this.mode = dashing ? this.dashMode : this.grounded ? this.groundMode() : this.airMode
  }

  cameraDistance(origin: Vec3, direction: Vec3, distance: number) {
    const hit = this.cast(origin, direction, this.cameraProbe, distance, 0)
    return hit ? hit.time_of_impact : distance
  }

  private regenerate() {
    if (this.stamina >= this.tuning.staminaCharges) return
    this.recharge += TICK
    if (this.recharge + 1e-8 >= this.tuning.staminaRecharge) {
      this.stamina += 1
      this.recharge = Math.max(0, this.recharge - this.tuning.staminaRecharge)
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

  private accelerateOnGround(wish: Vec3) {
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
    if (this.dashGrace > 0) return
    const speed = this.height === t.standingHeight ? t.runSpeed : t.crouchSpeed
    const difference = minus(scale(tangent, speed), carried)
    const rate = length(wish) ? t.groundAcceleration : t.groundFriction
    this.velocity = plus(carried, scale(unit(difference), Math.min(length(difference), rate * TICK)))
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
    if (!length(input.wish) || input.crouch || this.height !== t.standingHeight) return false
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

    this.mantlePath = [raised, plus(raised, forward)]
    this.mantleExitVelocity = flat(this.velocity)
    this.jumpBuffer = 0
    this.grounded = false
    this.sliding = false
    return true
  }

  private advanceMantle(previousVelocity: Vec3) {
    const target = this.mantlePath[0]
    const delta = minus(target, this.position)
    const travel = Math.min(length(delta), this.tuning.mantleSpeed * TICK)
    const before = this.position
    const offset = scale(unit(delta), travel)
    this.move(offset, false, false)
    this.velocity = scale(minus(this.position, before), 1 / TICK)
    this.mode = 'Mantle'
    this.airMode = 'Airborne'
    if (length(minus(target, this.position)) < 1e-4) {
      this.mantlePath.shift()
      if (!this.mantlePath.length) this.velocity = this.mantleExitVelocity
    } else if (length(minus(offset, minus(this.position, before))) > this.tuning.collisionMargin) {
      this.mantlePath = []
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
      if (normal.y >= this.walkableNormal) continue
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
