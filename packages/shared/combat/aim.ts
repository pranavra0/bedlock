import type { MovementController } from '../movement/controller'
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

export class AimRig {
  ads = 0
  private shoulder = 0.72
  private height = 1.43
  private distance = 4.8

  snapshot(): AimState {
    return { ads: this.ads, shoulder: this.shoulder, height: this.height, distance: this.distance }
  }

  restore(state: AimState) {
    this.ads = state.ads
    this.shoulder = state.shoulder
    this.height = state.height
    this.distance = state.distance
  }

  reset(shoulder = 1) {
    this.ads = 0
    this.shoulder = 0.72 * shoulder
    this.height = 1.43
    this.distance = 4.8
  }

  step(movement: MovementController, input: AimInput, recoil: number) {
    this.ads = damp(this.ads, Number(input.ads), 12)
    this.shoulder = damp(this.shoulder, input.shoulder * (0.72 - this.ads * 0.15), 14)
    this.height = damp(this.height, movement.height * (0.83 - this.ads * 0.15), 16)
    const pose = this.boom(movement.position, input, recoil, movement.height)
    const available = movement.cameraDistance(pose.anchor, pose.axis, pose.desired)
    this.distance = Math.min(available, damp(this.distance, pose.desired, 11))
  }

  pose(movement: MovementController, position: Vec3, input: AimInput, recoil: number) {
    const { anchor, axis, desired, direction } = this.boom(position, input, recoil, movement.height)
    const distance = Math.min(this.distance, movement.cameraDistance(anchor, axis, desired))
    const thirdPerson = plus(anchor, scale(axis, distance))
    const facing = facingOf(input.yaw)
    const firstPersonDistance = Math.max(0, movement.cameraDistance(anchor, facing, 0.9) - 0.04)
    const firstPerson = plus(anchor, scale(facing, firstPersonDistance))
    const origin = plus(thirdPerson, scale(minus(firstPerson, thirdPerson), this.ads))
    return { origin, direction, facing }
  }

  private boom(position: Vec3, { yaw, pitch }: AimInput, recoil: number, height: number) {
    const corrected = clamp(pitch + recoil, -1.25, 1.18)
    const direction = directionOf(yaw, corrected)
    const anchor = plus(position, vec(0, Math.min(this.height, height - 0.12)))
    const boom = plus(vec(Math.cos(yaw) * this.shoulder, 0.24, -Math.sin(yaw) * this.shoulder),
      scale(direction, -5.2))
    // Keep the shoulder camera at its normal boom length; pose() blends to the gunbot view.
    const desired = 5.2
    return { anchor, axis: unit(boom), desired, direction }
  }
}
