import { dunesMap } from '../../../packages/content/maps/dunes'
import type { StageHeightfield } from '../../../packages/shared/physics/stage'
import { addStageSolid } from './architecture'
import { addMeadow } from './meadow'
import type { StageBuild } from './stage'

/** How dark drifting cloud shadows get on Dunes. */
const cloudShade = .32

/**
 * Dunes: a painted meadow and sand ground scattered with grass clumps, flowers and stones, layered rock
 * on the island sides, and drifting cloud shadows. The fixtures keep their plain finishes until
 * their art pass.
 */
export function dunesStage(dressed: boolean): StageBuild {
  return (kit, tier) => {
    const { solids } = dunesMap()
    for (const solid of solids) addStageSolid(kit, solid, dressed ? 'plain' : 'graybox')
    if (!dressed) return undefined
    const field = solids.find((solid): solid is StageHeightfield => 'heights' in solid)
    return (root, materials) => {
      materials.setCloudShade(cloudShade)
      if (field) kit.updateMeadow = addMeadow(root, materials, field, solids, tier)
    }
  }
}
