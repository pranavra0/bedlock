import type { Scene } from 'three'
import type { MapId } from '../../../packages/content/maps'
import { dunesStage } from './dunes'
import { labStage } from './lab'
import { paradisoStage } from './paradiso'
import { addSluiceModules, sluiceStage } from './sluice'
import type { StageBuild } from './stage'

/** How the client dresses each arena. Graybox draws only the collision solids. */
export interface ArenaScene {
  stage(dressed: boolean): StageBuild
  /** Instanced props added after the static bake. */
  modules?(scene: Scene): void
  /** Width of the baked sun shadow, centered on the origin. Defaults to Sluice's. */
  shadowSpan?: number
  /** How far the camera draws. Defaults to the camera's own, enough for the small arenas. */
  farPlane?: number
  /** Scenery model files the dressed stage draws from, loaded before it builds. */
  scenery?: readonly string[]
}

export const arenaScenes: Record<MapId, ArenaScene> = {
  sluice: { stage: sluiceStage, modules: addSluiceModules },
  dunes: { stage: dunesStage, shadowSpan: 300 },
  lab: { stage: labStage, shadowSpan: 660 },
  paradiso: { stage: paradisoStage, shadowSpan: 520, farPlane: 760, scenery: ['paradiso-town', 'paradiso-toys', 'paradiso-landmarks'] },
}
