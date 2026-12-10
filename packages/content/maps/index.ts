import type { ArenaMap, MapId } from './arena'
import { dunesMap } from './dunes'
import { labMap } from './lab'
import { paradiso } from './paradiso/island'
import { sluiceMap } from './sluice'

export { isMapId, mapIds, type ArenaMap, type MapId } from './arena'

/** Every playable map. Dunes and Paradiso build on first access, so a Sluice session never pays for them. */
export const arenaMaps: Readonly<Record<MapId, ArenaMap>> = {
  sluice: sluiceMap,
  get dunes() { return dunesMap() },
  lab: labMap,
  get paradiso() { return paradiso().map },
}

/** The map players get unless they ask for another. */
export const defaultMapId: MapId = 'dunes'
