import type RAPIER from '@dimforge/rapier3d-compat'
import { plus, vec, type Vec3 } from '../../../shared/movement/math'
import { groundPosition, hasClearPath } from '../../../shared/physics/stage'
import { railPath } from '../../traversal/network'
import type { FixtureLinks } from '../fixtures'

/** Sample authored corridor and chamber lines, keeping connections the pilot can actually walk. */
export function deepNavigation(stage: RAPIER.World, paths: readonly (readonly Vec3[])[]): FixtureLinks {
  const points: Vec3[] = []
  const ground: number[] = []
  for (const path of paths) {
    for (const point of railPath(path, { spacing: 4 })) {
      const floor = groundPosition(stage, plus(point, vec(0, 0.5)), 2.5)
      if (!floor || points.some(other => Math.hypot(other.x - floor.x, other.y - floor.y, other.z - floor.z) < 1.3)) continue
      ground.push(points.length)
      points.push(floor)
    }
  }
  const moves: FixtureLinks['moves'] = []
  for (const [index, from] of points.entries()) {
    for (let next = index + 1; next < points.length; next++) {
      const to = points[next]
      const span = Math.hypot(to.x - from.x, to.z - from.z)
      const rise = Math.abs(to.y - from.y)
      if (span > 8.5 || rise > Math.max(0.45, 0.58 * span)) continue
      if (!hasClearPath(stage, plus(from, vec(0, 0.65)), plus(to, vec(0, 0.65)))) continue
      const mid = vec((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2)
      if (!groundPosition(stage, plus(mid, vec(0, 0.4)), 1.45)) continue
      moves.push([index, next, rise > 0.65 ? 'ramp' : 'run'])
    }
  }
  return { points, moves, ground }
}
