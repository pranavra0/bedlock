import type { ArenaMap, MapId } from './arena'
import { dunesMap } from './dunes'
import { labMap } from './lab'
import { sluiceMap } from './sluice'

export { isMapId, mapIds, type ArenaMap, type MapId } from './arena'

/** Every playable map. Dunes builds on first access, so a Sluice session never pays for it. */
export const arenaMaps: Readonly<Record<MapId, ArenaMap>> = {
  sluice: sluiceMap,
  get dunes() { return dunesMap() },
  lab: labMap,
}

/** The map players get unless they ask for another. */
export const defaultMapId: MapId = 'dunes'
