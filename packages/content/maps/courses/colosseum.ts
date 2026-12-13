import { vec } from '../../../shared/movement/math'
import type { StageBox } from '../../../shared/physics/stage'
import type { SalvageVenue } from '../../match/finals'

const at = (x: number, y: number, z: number) => vec(x, 140 + y, -1800 + z)
const sides = [-1, 1]
const platform = (x: number, y: number, z: number, width: number, depth: number): StageBox =>
  ({ center: at(x, y - 1, z), size: vec(width, 2, depth), tone: y ? 'ledge' : 'deck' })

// Both halves offer the same short lap, stepped climb and flight across open space.
export const colosseum = {
  name: 'Salvage Colosseum',
  solids: [
    platform(0, 0, 0, 44, 28),
    ...sides.flatMap(s => [
      platform(6 * s, 1.5, 12 * s, 6, 4),
      platform(0, 3, 13 * s, 6, 6),
      platform(-8 * s, 4, 20 * s, 7, 6),
    ]),
  ],
  gadgets: [],
  box: { min: at(-25, -6, -25), max: at(25, 18, 25) },
  floor: at(0, -6, 0).y,
  seats: Array.from({ length: 8 }, (_, i) => ({
    spawn: at((i % 4 - 1.5) * 6, 0.02, i < 4 ? -2 : 2), yaw: i < 4 ? Math.PI : 0,
  })),
  depots: sides.map(s => at(s * 18, 0, 0)),
  waves: sides.map(s => [
    ...[-1, 1].flatMap(d => [5, 10, 15].map(x => ({ position: at(d * x, 0.9, s * 6), high: false }))),
    { position: at(0, 3.9, s * 13), high: true },
    { position: at(-4 * s, 6, s * 17), high: true },
    { position: at(-8 * s, 4.9, s * 20), high: true },
  ]),
} satisfies SalvageVenue
