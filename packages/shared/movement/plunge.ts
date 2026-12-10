import { flat, length, minus, plus, scale, vec, type Vec3 } from './math'
import { slideAgainstTerrain, syncCollider, type MovementMotor } from './motor'
import { TICK } from './tuning'
import { fallDeathOf } from '../physics/stage'

export function startPlunge(motor: MovementMotor, target: Vec3, facing: Vec3) {
  const { rocket } = motor
  rocket.plunge = 1
  rocket.plungeStartY = motor.position.y
  rocket.plungeTarget = target
  rocket.plungeFacing = facing
  rocket.boosting = false
  rocket.direction = vec()
  motor.mode = 'Plunge'
  motor.velocity = motor.grounded ? vec() : plungeVelocity(motor, 0)
}

export function cancelPlunge(motor: MovementMotor) {
  motor.rocket.plunge = 0
  motor.rocket.plungeStartY = undefined
  motor.rocket.plungeTarget = motor.rocket.plungeFacing = undefined
}

function plungeVelocity(motor: MovementMotor, downSpeed: number) {
  const { plungeForwardSpeed, plungeBrake, plungeGlideDescent, plungeDescent } = motor.tuning.rocket
  const offset = minus(motor.rocket.plungeTarget ?? motor.position, motor.position)
  const horizontal = flat(offset)
  const distance = length(horizontal)
  const speed = Math.min(plungeForwardSpeed, Math.sqrt(2 * plungeBrake * distance), distance / TICK)
  const brakingDistance = plungeForwardSpeed ** 2 / (2 * plungeBrake)
  const time = distance > brakingDistance
    ? (distance - brakingDistance) / plungeForwardSpeed + plungeForwardSpeed / plungeBrake
    : Math.sqrt(2 * distance / plungeBrake)
  const descent = Math.min(plungeDescent, Math.max(plungeGlideDescent, -offset.y / (time + 0.065)))
  const acceleration = motor.tuning.plungeAcceleration
  const limited = acceleration ? Math.min(plungeDescent, Math.max(plungeGlideDescent, downSpeed + acceleration * TICK)) : descent
  return { ...(distance > 0 ? scale(horizontal, speed / distance) : vec()), y: -limited }
}

export function advancePlunge(motor: MovementMotor, externalImpulse?: Vec3) {
  const velocity = plungeVelocity(motor, -motor.velocity.y)
  motor.velocity = externalImpulse ? plus(velocity, externalImpulse) : velocity
  const downSpeed = -motor.velocity.y
  slideAgainstTerrain(motor, scale(motor.velocity, TICK), false)
  if (motor.grounded) motor.plungeImpactSpeed = downSpeed
}

export function plungeLanding(motor: MovementMotor, target = motor.rocket.plungeTarget) {
  if (motor.grounded) return motor.position
  // Use the same character sweep as the real dive, including wall slides and ramp contacts.
  // Only the borrowed collider's translation changes. Restore it before any other query uses it.
  const probe = { ...motor, velocity: plungeVelocity(motor, 0), rocket: { ...motor.rocket, plungeTarget: target } }
  try {
    for (let time = motor.tuning.rocket.plungePreviewSeconds; time > 1e-6; time -= TICK) {
      advancePlunge(probe)
      if (probe.position.y < fallDeathOf(motor.physics.world)) return
      if (probe.grounded) return probe.position
    }
  } finally {
    syncCollider(motor)
  }
  return undefined
}
