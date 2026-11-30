import { Quaternion, Vector3 } from 'three'
import {
  districtPoint, neutralShops, relicSites, vesperBoxes, vesperGenerators, vesperSeats, vesperTraversal,
} from '../../../packages/content/maps/vesper'
import type { Vec3 } from '../../../packages/shared/movement/math'
import { addBuilding, addStageBox } from './architecture'
import type { EnvironmentKit, KitFrame } from './kit'
import { palette } from './palette'

const up = new Vector3(0, 1, 0)
const xyz = ({ x, y, z }: Vec3) => [x, y, z] as const

export const factions = vesperSeats.map(seat => ({
  ...seat, color: palette.factions[seat.name.toLowerCase() as Lowercase<typeof seat.name>],
}))

function station(frame: KitFrame, name: string) {
  frame.part('slate', [0, 0.027, 0], [2.6, 0.054, 2.05])
  frame.part('recess', [0, 0.9, 0.73], [1.82, 0.4, 0.035])
  frame.sign(name, [0, 0.91, 0.706], 1.58, palette.signInk, [0, Math.PI, 0])
}

function marker(frame: KitFrame, width: number) {
  frame.part('slate', [0, 0.025, 0], [width, 0.05, width])
  frame.part('trim', [0, 0.053, 0], [width * 0.77, 0.01, width * 0.77])
}

function skyline(kit: EnvironmentKit) {
  for (const seat of vesperSeats.keys()) {
    for (let i = 0; i < 5; i++) {
      const point = districtPoint(seat, (i - 2) * 18, 0, 100 + (i * 13 + seat * 5) % 23)
      addBuilding(kit, { x: point.x, z: point.z, width: 10 + (i * 7 + seat) % 9,
        height: 16 + (i * 11 + seat * 5) % 20, depth: 9 + (i * 5) % 8, kind: 'mill', far: true })
    }
  }
  kit.frame(0, -13, 0).part('distance', [0, 0, 0], [300, 1.6, 300])
}

export function buildVesper(kit: EnvironmentKit) {
  for (const box of vesperBoxes) addStageBox(kit, box)
  for (const [seat, faction] of factions.entries()) {
    const rotation = new Quaternion().setFromAxisAngle(up, faction.yaw)
    const frame = kit.frame(0, 0, 0, rotation)
    frame.part('slate', [0, 4.02, 54.63], [3.55, 0.46, 0.04])
    frame.sign(faction.marker + ' ' + faction.name + ' Base', [0, 4.02, 54.603], 3.26, faction.color, [0, Math.PI, 0])
    station(kit.frame(...xyz(faction.shop), rotation), 'Shop')
    station(kit.frame(...xyz(faction.heal), rotation), 'Heal')
    station(kit.frame(...xyz(neutralShops[seat]), rotation), 'Shop')
    frame.part('recess', [0, 0.41, 68], [2.07, 0.28, 2.07], 'duct')
    frame.sign('Center', [0, 6.05, 3.21], 2.5, palette.signInk)
  }
  for (const { position, currency } of vesperGenerators) {
    marker(kit.frame(...xyz(position)), currency === 'souls' ? 1.4 : 1.8)
  }
  for (const point of relicSites) marker(kit.frame(...xyz(point)), 1.54)
  for (const { position } of vesperTraversal.pads) {
    const pad = kit.frame(...xyz(position))
    marker(pad, 1.7)
    pad.part('hazard', [0, 0.064, 0], [0.84, 0.024, 0.84], 'duct')
  }
  const rail = kit.frame(0, 0, 0)
  for (const { from, to } of vesperTraversal.rails) {
    rail.pipe('recess', [from.x, from.y - 0.13, from.z], [to.x, to.y - 0.13, to.z], 0.19)
    rail.pipe('trim', xyz(from), xyz(to), 0.095)
  }
  skyline(kit)
}
