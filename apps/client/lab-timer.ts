import type { Course, Gate } from '../../packages/content/traversal/network'
import type { Vec3 } from '../../packages/shared/movement/math'
import { TICK } from '../../packages/shared/movement/tuning'

/** Crossed `gate` along its axis between two feet positions. */
function crossed(gate: Gate, from: Vec3, to: Vec3) {
  const { position: p, axis } = gate
  const start = (from.x - p.x) * axis.x + (from.z - p.z) * axis.z
  const end = (to.x - p.x) * axis.x + (to.z - p.z) * axis.z
  if (!(start < 0 && end >= 0)) return false
  const t = start / (start - end)
  const x = from.x + (to.x - from.x) * t - p.x, z = from.z + (to.z - from.z) * t - p.z
  // Sideways distance along the gate's line.
  return Math.abs(x * -axis.z + z * axis.x) <= gate.half
}

const seconds = (ticks: number) => (ticks * TICK).toFixed(2) + ' s'
const span = (a: Gate, b: Gate) => Math.hypot(b.position.x - a.position.x, b.position.z - a.position.z)

/**
 * Times the lab's courses from the practice pilot's simulated ticks, and keeps its peak speed. Presentation only:
 * the simulation knows nothing of courses.
 */
export class LabTimer {
  private readonly started = new Map<string, number>()
  private peak = 0
  private last = ''

  constructor(private readonly courses: readonly Course[]) {}

  reset() {
    this.started.clear()
    this.peak = 0
    this.last = ''
  }

  /** Advances one tick. Returns a notice when a course or lap finishes. */
  step(from: Vec3, to: Vec3, speed: number, tick: number) {
    this.peak = Math.max(this.peak, speed)
    let notice: string | undefined
    for (const course of this.courses) {
      const begun = this.started.get(course.id)
      if (course.finish && begun !== undefined && crossed(course.finish, from, to)) {
        const time = tick - begun
        this.started.delete(course.id)
        notice = `${course.name} · ${seconds(time)} · ${(span(course.start, course.finish) / (time * TICK)).toFixed(1)} u/s average`
        this.last = `${course.name} ${seconds(time)}`
      }
      if (!crossed(course.start, from, to)) continue
      if (!course.finish && begun !== undefined) {
        notice = `${course.name} · ${seconds(tick - begun)}`
        this.last = notice
      }
      this.started.set(course.id, tick)
    }
    return notice
  }

  /** The running course clock, or the last result. */
  readout(tick: number) {
    const running = this.courses.find(course => this.started.has(course.id))
    const course = running ? `${running.name} ${seconds(tick - this.started.get(running.id)!)}` : this.last || 'Cross a start line'
    return { peak: this.peak.toFixed(1), course }
  }
}
