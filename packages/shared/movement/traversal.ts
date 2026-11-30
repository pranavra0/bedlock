import { dot, length, minus, plus, scale, unit, type Vec3 } from './math'

export interface Traversal {
  pads: readonly { position: Vec3; velocity: Vec3 }[]
  rails: readonly { from: Vec3; to: Vec3 }[]
}

export function findRail(traversal: Traversal, position: Vec3, intent: Vec3) {
  for (const { from, to } of traversal.rails) {
    const line = minus(to, from)
    const fraction = dot(minus(position, from), line) / dot(line, line)
    if (fraction < 0 || fraction > 1) continue
    const nearest = plus(from, scale(line, fraction))
    if (length(minus(position, nearest)) > 0.88) continue
    const direction = unit(line)
    const along = dot(intent, direction)
    if (Math.abs(along) < 0.32) continue
    return { nearest, direction: scale(direction, Math.sign(along)) }
  }
}
