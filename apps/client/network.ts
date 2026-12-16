import { minus, plus, scale, type Vec3 } from '../../packages/shared/movement/math'

export function serverEndpoint() {
  return import.meta.env.VITE_BEDLOCK_ENDPOINT
    || (import.meta.env.DEV ? `${location.protocol}//${location.hostname}:2567` : location.origin)
}

type Pose = { position: Vec3; velocity: Vec3 }
type Look = { yaw: number; pitch: number }
export function interpolateMotion(a: Pose, b: Pose, from: Look, to: Look, fraction: number) {
  const turn = to.yaw - from.yaw
  return {
    yaw: from.yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * fraction,
    pitch: from.pitch + (to.pitch - from.pitch) * fraction,
    position: plus(a.position, scale(minus(b.position, a.position), fraction)),
    velocity: plus(a.velocity, scale(minus(b.velocity, a.velocity), fraction)),
  }
}
