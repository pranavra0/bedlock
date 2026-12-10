import { dot, length, minus, scale, unit, type Vec3 } from '../../packages/shared/movement/math'

/** Presentation only: after the local pilot flies past an opponent, the camera glances back at it for a moment. */
export const lookBackTuning = {
  /** The local pilot must be at least this fast for a pass to count. */
  minimumSpeed: 12,
  /** How close the opponent must cross the pilot's path, and how far away it may be when it does. */
  lane: 6,
  reach: 10,
  duration: 0.6,
  rise: 0.1,
  /** Share of the angle to the opponent the view turns, and the most it turns (radians). */
  share: 0.5,
  maximum: 0.45,
}

interface Opponent { id: string; position: Vec3; health: number }

export class LookBack {
  private readonly along = new Map<string, number>()
  private target?: string
  private elapsed = Infinity

  /** Tracks passes and returns the point to glance at, with its weight from 0 to 1. */
  update(position: Vec3, velocity: Vec3, opponents: readonly Opponent[], elapsed: number) {
    const t = lookBackTuning
    this.elapsed += elapsed
    const speed = length(velocity)
    const heading = speed > 0 ? scale(velocity, 1 / speed) : undefined
    let passed: { id: string; distance: number } | undefined
    const seen = new Set<string>()
    for (const opponent of opponents) {
      if (opponent.health <= 0) continue
      seen.add(opponent.id)
      if (!heading) continue
      const offset = minus(opponent.position, position)
      const ahead = dot(offset, heading)
      const before = this.along.get(opponent.id)
      this.along.set(opponent.id, ahead)
      const across = length(minus(offset, scale(heading, ahead)))
      const distance = length(offset)
      if (speed >= t.minimumSpeed && before !== undefined && before > 0 && ahead <= 0 && across <= t.lane && distance <= t.reach
        && (!passed || distance < passed.distance)) passed = { id: opponent.id, distance }
    }
    for (const id of this.along.keys()) if (!seen.has(id)) this.along.delete(id)
    if (passed) {
      this.target = passed.id
      this.elapsed = 0
    }
    if (!this.target || this.elapsed >= t.duration) return
    const opponent = opponents.find(candidate => candidate.id === this.target && candidate.health > 0)
    if (!opponent) {
      this.target = undefined
      return
    }
    const weight = this.elapsed < t.rise ? this.elapsed / t.rise : (t.duration - this.elapsed) / (t.duration - t.rise)
    return { point: opponent.position, weight: Math.max(0, Math.min(1, weight)) }
  }

  clear() {
    this.target = undefined
    this.elapsed = Infinity
  }
}

/** The yaw the view turns toward `point`, from a camera at `from` facing `forward`. */
export function glanceYaw(from: Vec3, forward: Vec3, point: Vec3, weight: number) {
  const t = lookBackTuning
  const to = unit(minus(point, from))
  const angle = Math.atan2(forward.z * to.x - forward.x * to.z, forward.x * to.x + forward.z * to.z)
  const turn = Math.max(-t.maximum, Math.min(t.maximum, angle * t.share))
  return turn * weight
}
