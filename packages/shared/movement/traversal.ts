import { cannonVelocity, railTuning, traversalRules as rules, type Gadget, type GadgetKind, type RailLine, type TraversalNetwork } from '../../content/traversal/network'
import { dot, flat, length, minus, plus, scale, unit, vec, type Vec3 } from './math'
import { type MovementMotor, impulseMovement, motorCenter, syncCollider } from './motor'
import { spendFuel, type MovementInput } from './locomotion'
import { TICK } from './tuning'

/** A pilot attached to a rail: `s` units along it, moving `dir` at `speed`. */
export interface RailRide { rail: number; s: number; speed: number; dir: 1 | -1 }

/** The motor's environmental movement state. Snapshots carry it with the rest of the movement state. */
export interface TraversalState {
  ride?: RailRide
  /** Airborne wall-run budget: seconds spent, the wall run on this tick, the last wall run on and wall-to-wall refunds taken. */
  wallRun?: { spent: number; normal?: Vec3; wall?: Vec3; chains?: number }
  /** Pads and cannons the feet were on last tick, so each fires once per visit. */
  inside: string[]
  /** Speed the motor may hold above its own top speed; see `traversalRules.overspeed`. */
  overspeed: number
  /** Seconds left of a launch's flight, during which a glide waits. */
  carry: number
  /** The rail just left, which can't catch again for `left` seconds. */
  recatch?: { rail: number; left: number }
}

export type TraversalCue = { kind: GadgetKind | 'rail' | 'hop' | 'leave'; point: Vec3 }

/** The point and unit tangent `s` units along a rail, wrapped on a loop and clamped on an open rail. */
export function railSample(line: RailLine, s: number) {
  const { path, lengths, total, loop } = line
  const count = path.length
  if (loop) s = ((s % total) + total) % total
  else s = Math.max(0, Math.min(total, s))
  let low = 0, high = count - 1
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (lengths[middle] <= s) low = middle
    else high = middle
  }
  if (loop && s >= lengths[count - 1]) { low = count - 1 }
  const a = path[low]
  const b = loop && low === count - 1 ? path[0] : path[Math.min(low + 1, count - 1)]
  const start = lengths[low]
  const end = loop && low === count - 1 ? total : lengths[Math.min(low + 1, count - 1)]
  const t = end > start ? (s - start) / (end - start) : 0
  const tangent = unit(minus(b, a))
  return { point: plus(a, scale(minus(b, a), t)), tangent: length(tangent) ? tangent : vec(0, 0, -1) }
}

/** Closest point on a rail to `point`: its distance along the rail and the gap. */
function nearestOnRail(line: RailLine, point: Vec3, reach: number) {
  const { min, max } = line
  if (point.x < min.x - reach || point.y < min.y - reach || point.z < min.z - reach
    || point.x > max.x + reach || point.y > max.y + reach || point.z > max.z + reach) return
  const { path, lengths, loop } = line
  let best: { s: number; gap: number } | undefined
  const segments = loop ? path.length : path.length - 1
  for (let i = 0; i < segments; i++) {
    const a = path[i], b = path[(i + 1) % path.length]
    const ab = minus(b, a)
    const span = dot(ab, ab)
    if (span <= 0) continue
    const t = Math.max(0, Math.min(1, dot(minus(point, a), ab) / span))
    const gap = length(minus(point, plus(a, scale(ab, t))))
    if (gap <= reach && (!best || gap < best.gap)) best = { s: lengths[i] + t * Math.sqrt(span), gap }
  }
  return best
}

/** Leaves the rail without changing the velocity. */
export function leaveRail(motor: MovementMotor) {
  const ride = motor.traversal.ride
  if (!ride) return
  motor.traversal.ride = undefined
  motor.grounded = false
  motor.coyoteTime = 0
  motor.traversal.recatch = { rail: ride.rail, left: rules.rail.recatch }
  motor.traversal.overspeed = Math.max(motor.traversal.overspeed, length(motor.velocity))
}

/** The rider's velocity on the rail as the last tick left it. Anything else since means it was hit. */
function knockedOff(motor: MovementMotor, network: TraversalNetwork) {
  const ride = motor.traversal.ride!
  const line = network.rails[ride.rail]
  if (!line) return true
  const { tangent } = railSample(line, ride.s)
  return length(minus(motor.velocity, scale(tangent, ride.dir * ride.speed))) > rules.rail.knock
}

export type RailStep = 'off' | 'riding' | 'hopped'

/**
 * One tick on a rail, in place of the ordinary motor step. `release` leaves the rail first (a dash, a hit, a plunge),
 * and the ordinary step runs. A jump hops off: the velocity carries the rail's speed plus a hop, and the ordinary
 * step moves the pilot this tick.
 */
export function stepRail(motor: MovementMotor, network: TraversalNetwork, input: MovementInput,
  { release = false, jetsBlocked = false } = {}, cues?: TraversalCue[]): RailStep {
  const state = motor.traversal
  const ride = state.ride
  if (!ride) return 'off'
  if (release || knockedOff(motor, network)) {
    leaveRail(motor)
    cues?.push({ kind: 'leave', point: motor.position })
    return 'off'
  }
  const line = network.rails[ride.rail]
  const tuning = railTuning[line.kind]
  const before = motor.velocity
  let { tangent } = railSample(line, ride.s)
  let ahead = scale(tangent, ride.dir)
  if (input.jump) {
    const across = vec(-ahead.z, 0, ahead.x)
    const side = length(flat(ahead)) > 1e-3 ? scale(unit(across), dot(input.wish, unit(across)) * rules.rail.hopSide) : vec()
    motor.velocity = plus(plus(scale(ahead, ride.speed), side), vec(0, Math.sqrt(2 * motor.tuning.gravity * rules.rail.hopHeight)))
    leaveRail(motor)
    motor.jumpBuffer = 0
    motor.coyoteTime = 0
    motor.airMode = 'Jump'
    cues?.push({ kind: 'hop', point: motor.position })
    return 'hopped'
  }

  motor.plunged = false
  motor.plungeDrop = motor.plungeImpactSpeed = 0
  const rocket = motor.rocket
  rocket.recovery = Math.max(0, rocket.recovery - TICK)
  motor.jumpBuffer = 0
  motor.wallKick = Math.max(0, motor.wallKick - TICK)
  let speed = ride.speed - ahead.y * motor.tuning.gravity * tuning.slope * TICK
  const braking = length(input.wish) > 0 && dot(input.wish, unit(flat(ahead))) < -0.5
  const fuel = motor.tuning.rocket.consumption * TICK
  rocket.boosting = Boolean(input.boost && !jetsBlocked && !braking && speed < tuning.top && spendFuel(motor, fuel))
  if (!input.boost) rocket.depleted = false
  if (braking) {
    speed -= tuning.brake * TICK
    // Braking to a standstill turns the rider around.
    if (speed <= 0) {
      ride.dir = ride.dir === 1 ? -1 : 1
      speed = -speed
      ahead = scale(ahead, -1)
    }
  } else if (rocket.boosting) speed += tuning.boost * TICK
  else if (speed < tuning.cruise) speed = Math.min(tuning.cruise, speed + tuning.drive * TICK)
  else speed = Math.max(tuning.cruise, speed - tuning.drag * TICK)
  speed = Math.max(0, Math.min(tuning.top, speed))
  if (!rocket.boosting) {
    rocket.refuelIn = Math.max(0, rocket.refuelIn - TICK)
    if (rocket.refuelIn <= 1e-8) rocket.fuel = Math.min(motor.tuning.rocket.capacity, rocket.fuel + motor.tuning.rocket.groundRefuel * TICK)
  }

  let s = ride.s + ride.dir * speed * TICK
  const ended = !line.loop && (s < 0 || s > line.total)
  if (line.loop) s = ((s % line.total) + line.total) % line.total
  else s = Math.max(0, Math.min(line.total, s))
  const sample = railSample(line, s)
  tangent = sample.tangent
  ride.s = s
  ride.speed = speed
  motor.position = plus(sample.point, vec(0, rules.rail.footLift))
  syncCollider(motor)
  motor.velocity = scale(tangent, ride.dir * speed)
  rocket.direction = rocket.boosting ? scale(tangent, ride.dir) : vec()
  // A rider stands on the rail: grounded heavies, dashes and refuelling, and no air reactions.
  motor.grounded = true
  motor.sliding = false
  motor.coyoteTime = 0
  motor.surfaceNormal = vec(0, 1, 0)
  motor.acceleration = scale(minus(motor.velocity, before), 1 / TICK)
  delete motor.traversal.wallRun
  motor.mode = 'Grind'
  state.overspeed = Math.max(state.overspeed, speed)
  if (ended) {
    // Off the end of an open rail: fly on with the rail's speed.
    leaveRail(motor)
    cues?.push({ kind: 'leave', point: motor.position })
    motor.mode = 'Airborne'
    return 'off'
  }
  return 'riding'
}

/** Catches the nearest rail under the feet, when the motor may ride one. */
export function catchRail(motor: MovementMotor, network: TraversalNetwork, cues?: TraversalCue[]) {
  const state = motor.traversal
  if (state.ride || motor.mantle || motor.rocket.plunge > 0) return false
  const feet = motor.position
  let best: { rail: number; s: number; gap: number } | undefined
  for (let index = 0; index < network.rails.length; index++) {
    if (state.recatch?.rail === index) continue
    const near = nearestOnRail(network.rails[index], feet, rules.rail.catchRadius)
    if (near && (!best || near.gap < best.gap)) best = { rail: index, ...near }
  }
  if (!best) return false
  const line = network.rails[best.rail]
  const { point, tangent } = railSample(line, best.s)
  // Land on rails from above or alongside; don't snag one overhead or one being climbed away from.
  if (feet.y < point.y - 0.4) return false
  const along = dot(motor.velocity, tangent)
  if (motor.velocity.y - tangent.y * along > rules.rail.climb) return false
  const facing = flat(motor.velocity)
  const dir: 1 | -1 = Math.abs(along) > 1 ? (along > 0 ? 1 : -1) : dot(facing, tangent) >= 0 ? 1 : -1
  const tuning = railTuning[line.kind]
  state.ride = { rail: best.rail, s: best.s, speed: Math.min(tuning.top, Math.max(Math.abs(along), tuning.entry)), dir }
  state.recatch = undefined
  motor.position = plus(point, vec(0, rules.rail.footLift))
  syncCollider(motor)
  motor.velocity = scale(tangent, dir * state.ride.speed)
  motor.grounded = true
  motor.sliding = false
  motor.surfaceNormal = vec(0, 1, 0)
  delete motor.traversal.wallRun
  motor.mode = 'Grind'
  cues?.push({ kind: 'rail', point: motor.position })
  return true
}

function inPad(feet: Vec3, position: Vec3, radius: number) {
  const offset = minus(feet, position)
  return offset.y >= -rules.padBand.below && offset.y <= rules.padBand.above && length(flat(offset)) <= radius
}

function inStream(center: Vec3, gadget: Extract<Gadget, { kind: 'stream' }>) {
  const axis = minus(gadget.to, gadget.from)
  const span = length(axis)
  const along = dot(minus(center, gadget.from), axis) / span
  if (along < 0 || along > span) return false
  const offset = minus(minus(center, gadget.from), scale(axis, along / span))
  return length(offset) <= gadget.radius
}

/** Seconds until a pilot thrown at `vy` reaches the top of its arc. */
const apexTime = (motor: MovementMotor, vy: number) => Math.max(0, vy / motor.tuning.gravity)

/**
 * Pads, cannons, rings and streams after the tick's movement from `before`. Returns the cues of what fired. A launch
 * or cannon takes the pilot off a rail; a boost pad or ring met on a rail speeds the ride instead.
 */
export function touchGadgets(motor: MovementMotor, network: TraversalNetwork, before: Vec3, cues?: TraversalCue[]) {
  const state = motor.traversal
  const feet = motor.position
  const center = motorCenter(motor)
  const fromCenter = motorCenter(motor, before)
  const inside: string[] = []
  const ride = state.ride
  for (const gadget of network.gadgets) {
    if (gadget.kind === 'stream') {
      if (ride || !inStream(center, gadget)) continue
      const axis = unit(minus(gadget.to, gadget.from))
      const along = dot(motor.velocity, axis)
      if (along >= gadget.speed) continue
      impulseMovement(motor, scale(axis, (gadget.speed - along) * Math.min(1, gadget.grip * TICK)))
      state.carry = 0
      continue
    }
    if (gadget.kind === 'ring') {
      const start = dot(minus(fromCenter, gadget.position), gadget.axis)
      const end = dot(minus(center, gadget.position), gadget.axis)
      if (!(start < 0 && end >= 0)) continue
      const t = start / (start - end)
      const crossing = plus(fromCenter, scale(minus(center, fromCenter), t))
      if (length(minus(crossing, gadget.position)) > gadget.radius) continue
      if (ride) {
        ride.speed = Math.max(ride.speed + gadget.kick, Math.min(gadget.speed, railTuning[network.rails[ride.rail].kind].top))
        alignRide(motor, network)
      } else {
        const along = dot(motor.velocity, gadget.axis)
        const rest = minus(motor.velocity, scale(gadget.axis, along))
        motor.velocity = plus(scale(gadget.axis, Math.max(along + gadget.kick, gadget.speed)), scale(rest, 0.35))
        motor.grounded = false
        state.carry = 0
      }
      state.overspeed = Math.max(state.overspeed, length(motor.velocity), ride?.speed ?? 0)
      cues?.push({ kind: 'ring', point: gadget.position })
      continue
    }
    if (!inPad(feet, gadget.position, gadget.radius)) continue
    inside.push(gadget.id)
    if (state.inside.includes(gadget.id)) continue
    if (gadget.kind === 'boost') {
      if (ride) {
        const { tangent } = railSample(network.rails[ride.rail], ride.s)
        if (dot(scale(tangent, ride.dir), gadget.direction) > 0.3) ride.speed = Math.max(ride.speed + gadget.kick, gadget.speed)
        alignRide(motor, network)
      } else {
        const along = dot(motor.velocity, gadget.direction)
        motor.velocity = plus(motor.velocity, scale(gadget.direction, Math.max(along + gadget.kick, gadget.speed) - along))
      }
    } else {
      if (ride) leaveRail(motor)
      const velocity = gadget.kind === 'launch' ? gadget.velocity : cannonVelocity(gadget, motor.tuning.gravity)
      motor.velocity = { ...velocity }
      motor.grounded = false
      motor.sliding = false
      motor.coyoteTime = 0
      state.carry = gadget.kind === 'cannon' ? gadget.flight : apexTime(motor, velocity.y)
    }
    state.overspeed = Math.max(state.overspeed, length(motor.velocity), ride?.speed ?? 0)
    cues?.push({ kind: gadget.kind, point: gadget.position })
  }
  state.inside = inside
}

/** Keeps the velocity on the rail's tangent after the ride's speed changes, so it doesn't read as a knock. */
function alignRide(motor: MovementMotor, network: TraversalNetwork) {
  const ride = motor.traversal.ride!
  const line = network.rails[ride.rail]
  ride.speed = Math.min(ride.speed, railTuning[line.kind].top)
  motor.velocity = scale(railSample(line, ride.s).tangent, ride.dir * ride.speed)
}

/** Per-tick decay of the overspeed allowance, the carry and the recatch lockout. */
export function settleTraversal(motor: MovementMotor) {
  const state = motor.traversal
  state.overspeed = Math.max(0, Math.min(state.overspeed - rules.overspeed.decay * TICK, length(motor.velocity)))
  state.carry = Math.max(0, state.carry - TICK)
  if (motor.grounded) state.carry = 0
  if (state.recatch) {
    state.recatch.left -= TICK
    if (state.recatch.left <= 0) state.recatch = undefined
  }
}
