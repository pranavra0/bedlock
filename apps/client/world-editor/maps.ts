import type { ArenaMap } from '../../../packages/content/maps/arena'
import { arenaMaps } from '../../../packages/content/maps'
import { paradisoDocument } from '../../../packages/content/maps/edited-paradiso'
import { paradisoFallDeath } from '../../../packages/content/maps/paradiso/island'
import type { WorldDocument } from '../../../packages/content/maps/world-document'
import { drawLandscapeWater, drawWorldObject } from '../environment/paradiso'

/** Add maps here; camera, hierarchy, history, physics playtesting and tools stay shared. */
export interface EditorMapDefinition {
  document: WorldDocument
  baseMap: () => ArenaMap
  scenery: readonly string[]
  shadowSpan: number
  fallDeath: number
  drawObject: typeof drawWorldObject
  drawBackground: typeof drawLandscapeWater
}
export const editorMaps: Record<string,EditorMapDefinition> = {
  paradiso: {
    document:paradisoDocument,baseMap:()=>arenaMaps.paradiso,
    scenery:['paradiso-town','paradiso-toys','paradiso-landmarks'],shadowSpan:520,fallDeath:paradisoFallDeath,
    drawObject:drawWorldObject,drawBackground:drawLandscapeWater,
  },
}
