import { cameraDistance, type MovementMotor } from '../movement/motor'
import { minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import { clamp } from './rules'

export interface AimInput { yaw: number; pitch: number; ads: boolean; shoulder: number }

export function validateAim(input: AimInput): AimInput {
  return {
    yaw: Number.isFinite(input.yaw) ? input.yaw % (2 * Math.PI) : 0,
    pitch: Number.isFinite(input.pitch) ? clamp(input.pitch, -1.25, 1.15) : 0,
    ads: Boolean(input.ads), shoulder: input.shoulder < 0 ? -1 : 1,
  }
}

export function facingOf(yaw: number) { return vec(-Math.sin(yaw), 0, -Math.cos(yaw)) }
export function directionOf(yaw: number, pitch: number) {
  return plus(scale(facingOf(yaw), Math.cos(pitch)), vec(0, Math.sin(pitch)))
}

const damp = (from: number, to: number, rate: number) => to + (from - to) * Math.exp(-rate * TICK)

export interface AimState { ads: number; shoulder: number; height: number; distance: number }

export function createAimRig(shoulder = 1): AimState {
  return { ads: 0, shoulder: 0.72 * shoulder, height: 1.43, distance: 4.8 }
}

export function resetAim(rig: AimState, shoulder = 1) {
  Object.assign(rig, createAimRig(shoulder))
}

export function stepAim(rig: AimState, movement: MovementMotor, input: AimInput, recoil: number) {
  rig.ads = damp(rig.ads, Number(input.ads), 12)
  rig.shoulder = damp(rig.shoulder, input.shoulder * (0.72 - rig.ads * 0.15), 14)
  rig.height = damp(rig.height, movement.height * (0.83 - rig.ads * 0.15), 16)
  const pose = cameraBoom(rig, movement.position, input, recoil, movement.height)
  const available = cameraDistance(movement, pose.anchor, pose.axis, pose.desired)
  rig.distance = Math.min(available, damp(rig.distance, pose.desired, 11))
}

export function aimPose(rig: AimState, movement: MovementMotor, position: Vec3, input: AimInput, recoil: number) {
  const { anchor, axis, desired, direction } = cameraBoom(rig, position, input, recoil, movement.height)
  const distance = Math.min(rig.distance, cameraDistance(movement, anchor, axis, desired))
  const thirdPerson = plus(anchor, scale(axis, distance))
  const facing = facingOf(input.yaw)
  const firstPersonDistance = Math.max(0, cameraDistance(movement, anchor, facing, 0.9) - 0.04)
  const firstPerson = plus(anchor, scale(facing, firstPersonDistance))
  const origin = plus(thirdPerson, scale(minus(firstPerson, thirdPerson), rig.ads))
  return { origin, direction, facing }
}

function cameraBoom(rig: AimState, position: Vec3, { yaw, pitch }: AimInput, recoil: number, height: number) {
  const corrected = clamp(pitch + recoil, -1.25, 1.18)
  const direction = directionOf(yaw, corrected)
  const anchor = plus(position, vec(0, Math.min(rig.height, height - 0.12)))
  const boom = plus(vec(Math.cos(yaw) * rig.shoulder, 0.24, -Math.sin(yaw) * rig.shoulder),
    scale(direction, -5.2))
  // Keep the shoulder camera at its normal boom length; pose() blends to the gunbot view.
  const desired = 5.2
  return { anchor, axis: unit(boom), desired, direction }
}

/** The Titan's third-person camera: high over the shoulder and far back. Its ray aims the pounce. */
export function titanView(movement: MovementMotor, position: Vec3, { yaw, pitch }: Pick<AimInput, 'yaw' | 'pitch'>) {
  const facing = facingOf(yaw)
  const anchor = plus(position, vec(0, movement.height * 0.78))
  const boom = unit(vec(-facing.x + Math.cos(yaw) * 0.12, 0.18, -facing.z - Math.sin(yaw) * 0.12))
  const origin = plus(anchor, scale(boom, cameraDistance(movement, anchor, boom, titanCameraDistance)))
  return { origin, direction: directionOf(yaw, pitch), anchor, boom }
}

export const titanCameraDistance = 11.5

export function chestPoint(movement: Pick<MovementMotor, 'position' | 'height'>) {
  return plus(movement.position, vec(0, movement.height * 0.74))
}
