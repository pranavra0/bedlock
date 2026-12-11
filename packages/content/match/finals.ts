import type { Seat } from '../maps/arena'
import type { Patch } from '../patches/pilot'
import type { Vec3 } from '../../shared/movement/math'

export const rumble = {
  id: 'rumble' as const,
  name: 'Colosseum Rumble',
  patches: ['weight', 'edge', 'drone'] as readonly Patch[],
  duration: 75,
  points: { launch: 1, spike: 1, knockout: 1, ringOut: 2 },
}

export interface FinalVenue {
  center: Vec3
  radius: number
  bottom: number
  top: number
  seats: readonly Seat[]
}
