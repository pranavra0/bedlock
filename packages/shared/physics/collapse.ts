import type { World } from '@dimforge/rapier3d-compat'
import type { LastStandVenue } from '../../content/match/finals'
import { addStageCollider, removeStageCollider } from './stage'

// Each physics world starts with every ring installed. Snapshots can skip rings or reset the course.
const removed = new WeakMap<World, number>()

export function syncRings(world: World, venue: LastStandVenue | undefined, fallen = 0) {
  const previous = removed.get(world) ?? 0
  if (!venue || previous === fallen) return
  for (let i = Math.min(previous, fallen); i < Math.max(previous, fallen); i++) {
    for (const panel of venue.rings[i]) {
      if (fallen > previous) removeStageCollider(world, panel)
      else addStageCollider(world, panel)
    }
  }
  removed.set(world, fallen)
  world.step()
}
