import type { ArenaMap } from '../../../packages/content/maps'
import { courses } from '../../../packages/content/maps/courses'
import type { TraversalNetwork } from '../../../packages/content/traversal/network'
import { addStageSolid } from './architecture'
import type { StageBuild } from './stage'
import { addTraversal, addTraversalStreams } from './traversal-view'

/**
 * The course finals' maps, drawn plain on top of the arena's own stage (rough MVP): every map carries them far out
 * in the world (`packages/content/maps/courses`).
 */
export function withCourseStage(build: StageBuild, map: ArenaMap): StageBuild {
  if (!map.finals?.drop && !map.finals?.gates && !map.finals?.sumo && !map.finals?.salvage) return build
  return (kit, tier) => {
    const finish = build(kit, tier)
    for (const course of courses) for (const solid of course.solids) addStageSolid(kit, solid, 'plain')
    const network: TraversalNetwork = { rails: [], gadgets: courses.flatMap(course => course.gadgets) }
    addTraversal(kit, network)
    return (root, materials) => {
      finish?.(root, materials)
      addTraversalStreams(root, materials, network)
    }
  }
}
