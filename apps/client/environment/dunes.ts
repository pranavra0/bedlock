import { dunesMap } from '../../../packages/content/maps/dunes'
import { addStageSolid } from './architecture'
import type { StageBuild } from './stage'

/**
 * The Dunes blockout: the collision solids in plain finishes, with the terrain shaded grass to sand
 * by slope. The shared sky and fog are its only dressing until it gets an art pass.
 */
export function dunesStage(dressed: boolean): StageBuild {
  return kit => {
    for (const solid of dunesMap().solids) addStageSolid(kit, solid, dressed ? 'plain' : 'graybox')
    return undefined
  }
}
