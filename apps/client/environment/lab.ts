import { labMap, labMarkers, labTraversal } from '../../../packages/content/maps/lab'
import { addStageSolid } from './architecture'
import type { StageBuild } from './stage'
import { addTraversal, addTraversalStreams } from './traversal-view'

/**
 * The movement lab: plain finishes on the test ground and its structures, the traversal network in its shared
 * look, and distance posts down the speed strip (tall every 100 units).
 */
export function labStage(dressed: boolean): StageBuild {
  return kit => {
    for (const solid of labMap.solids) addStageSolid(kit, solid, dressed ? 'plain' : 'graybox')
    addTraversal(kit, labTraversal)
    for (const { position: { x, y, z }, major } of labMarkers) {
      const height = major ? 7 : 3.5
      kit.frame(x, y + height / 2, z).part(major ? 'railRed' : 'railWhite', [0, 0, 0], [0.7, height, 0.7], true)
      kit.frame(x - 14, y + 0.012, z).part('railWhite', [0, 0, 0], [30, 0.02, major ? 0.6 : 0.3])
    }
    return (root, materials) => addTraversalStreams(root, materials, labTraversal)
  }
}
