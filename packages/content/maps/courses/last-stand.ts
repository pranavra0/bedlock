import type { LastStandVenue } from '../../match/finals'
import { plus, vec } from '../../../shared/movement/math'
import type { StageBox } from '../../../shared/physics/stage'

const center = vec(1300, 140, -1300)
const at = (x: number, y: number, z: number) => plus(center, vec(x, y, z))
const deck = (x: number, z: number, width: number, depth: number): StageBox =>
  ({ center: at(x, -1, z), size: vec(width, 2, depth), tone: 'deck' })

// Each strip meets its neighbors without overlapping. Only the central deck is permanent.
const widths = [28, 21, 14, 7]
const rings = widths.slice(1).map((inner, index) => {
  const outer = widths[index]
  const offset = (inner + outer) / 2
  const depth = outer - inner
  return [-offset, offset].flatMap(side => [
    deck(0, side, outer * 2, depth), deck(side, 0, depth, inner * 2),
  ])
})

function seats(radius: number) {
  return Array.from({ length: 8 }, (_, i) => {
    const yaw = (i * 3 % 8) * Math.PI / 4
    return { spawn: at(radius * Math.sin(yaw), 0.02, radius * Math.cos(yaw)), yaw }
  })
}

export const lastStandStage: LastStandVenue = {
  name: 'The Crucible', center, rings, widths,
  half: { x: widths[0], z: widths[0] },
  seats: seats(18), rejoin: seats(5),
  solids: [deck(0, 0, 14, 14)], gadgets: [],
  box: { min: at(-48, -20, -48), max: at(48, 36, 48) },
  floor: center.y - 20,
}
