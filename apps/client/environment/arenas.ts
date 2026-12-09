import type { Scene } from 'three'
import type { MapId } from '../../../packages/content/maps'
import { dunesStage } from './dunes'
import { addSluiceModules, sluiceStage } from './sluice'
import type { StageBuild } from './stage'

/** How the client dresses each arena. Graybox draws only the collision solids. */
export interface ArenaScene {
  stage(dressed: boolean): StageBuild
  /** Instanced props added after the static bake. */
  modules?(scene: Scene): void
}

export const arenaScenes: Record<MapId, ArenaScene> = {
  sluice: { stage: sluiceStage, modules: addSluiceModules },
  dunes: { stage: dunesStage },
}
