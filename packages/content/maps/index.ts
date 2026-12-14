import type { ArenaMap, MapId } from './arena'
import { dunesMap } from './dunes'
import { editedParadisoMap } from './edited-paradiso'
import { sluiceMap } from './sluice'
import { withCourses } from './courses'

export { isMapId, mapIds, type ArenaMap, type MapId } from './arena'

const built: Partial<Record<MapId, ArenaMap>> = {}

/**
 * Every playable map, each carrying the course finals' maps (`courses`). Dunes and Paradiso build on first access, so
 * a Sluice session never pays for them.
 */
export const arenaMaps: Readonly<Record<MapId, ArenaMap>> = {
  get sluice() { return built.sluice ??= withCourses(sluiceMap) },
  get dunes() { return built.dunes ??= withCourses(dunesMap()) },
  get paradiso() { return built.paradiso ??= withCourses(editedParadisoMap()) },
}

/** The map players get unless they ask for another. */
export const defaultMapId: MapId = 'paradiso'

/** Preserve the original starts and respawn pool for standard rooms. */
export function withCapacity(map: ArenaMap, count: number): ArenaMap {
  if (!map.extraSeats || !Number.isInteger(count) || count <= map.seats.length) return map
  return { ...map, seats: [...map.seats, ...map.extraSeats].slice(0, count), extraSeats: undefined }
}
