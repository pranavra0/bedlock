import { Quaternion, Vector3 } from 'three'
import {
  districtPoint, neutralShops, relicSites, vesperBoxes, vesperGenerators, vesperSeats, vesperTraversal,
} from '../../../packages/content/maps/vesper'
import type { Vec3 } from '../../../packages/shared/movement/math'
import { addBuilding, addStageBox } from './architecture'
import { addCloudBank } from './atmosphere'
import type { EnvironmentKit, KitFrame } from './kit'
import { palette } from './palette'

const up = new Vector3(0, 1, 0)
const xyz = ({ x, y, z }: Vec3) => [x, y, z] as const

export const factions = vesperSeats.map(seat => ({
  ...seat, color: palette.factions[seat.name.toLowerCase() as Lowercase<typeof seat.name>],
}))

function station(frame: KitFrame, name: string, shade: number) {
  frame.part('steel', [0, 0.035, 0], [2.85, 0.07, 2.45])
  for (const side of [-1, 1]) {
    frame.part('trim', [side * 1.24, 0.078, 0], [0.07, 0.016, 2.4])
    frame.part('recess', [side * 0.91, 0.53, 0.9], [0.22, 1.06, 0.29])
    frame.part('steel', [side * 0.91, 1.05, 0.9], [0.34, 0.31, 0.43])
    frame.fixture(side * 0.91, 1.05, 0.665, 0.23, Math.PI)
  }
  frame.part('recess', [0, 1.11, 0.90], [1.66, 0.4, 0.2])
  frame.sign(name, [0, 1.13, 0.78], 1.75, shade, [0, Math.PI, 0])
}

function plinth(frame: KitFrame, radius: number) {
  frame.part('recess', [0, 0.075, 0], [radius, 0.15, radius], 'duct')
  frame.part('slate', [0, 0.168, 0], [radius * 0.88, 0.068, radius * 0.88], 'duct')
  frame.part('trim', [0, 0.206, 0], [radius * 0.77, radius * 0.77, 0.43], 'ring', [Math.PI / 2, 0, 0])
}

function patronCourt(kit: EnvironmentKit, seat: number) {
  const faction = factions[seat]
  const rotation = new Quaternion().setFromAxisAngle(up, faction.yaw)
  const court = kit.frame(0, 0, 0, rotation)
  const shrine = kit.frame(...xyz(faction.patron), rotation)
  plinth(shrine, 3.7)
  shrine.part('recess', [0, 0.63, 0], [1.46, 0.96, 1.46], 'duct')
  shrine.part('trim', [0, 1.13, 0], [1.08, 0.15, 1.08], 'duct')
  for (const side of [-1, 1]) {
    const x = side * 1.68
    shrine.part('recess', [x, 1.72, 0], [0.42, 1.13, 1.3], 'box', [0, 0, -side * 0.26])
    shrine.part('hazard', [x, 0.67, -0.83], [0.24, 0.51, 0.024])
    shrine.pipe('trim', [x, 0.26, 0.8], [x, 1.4, 0.8], 0.13)
    court.fixture(side * 3.95, 1.8, 58.85, 1.3, Math.PI / 2 * -side)
    court.fixture(side * 5.8, 4.39, 54.7, 2.65, Math.PI)
    court.pipe('recess', [side * 9.17, 3.23, 53.45], [side * 9.17, 3.23, 59.5], 0.18)
    court.part('recess', [side * 8.96, 5.54, 72.4], [1.95, 0.57, 2.3])
    court.part('slate', [side * 8.24, 6.3, 72.4], [0.6, 1.2, 0.73], 'duct')
    court.cable([side * 8.25, 6.9, 72.4], [side * 2.3, 2.22, 68], 1.3, 0.075)
    court.part('lane', [side * 2.55, 0.013, 63.6], [0.08, 0.02, 9.65])
  }
  court.sign(faction.marker + ' ' + faction.district.toUpperCase(), [0, 4.27, 54.66], 3.85, faction.color, [0, Math.PI, 0])
  court.sign(faction.marker + ' ' + faction.name.toUpperCase(), [0, 0.019, 61.6], 3.3, faction.color, [-Math.PI / 2, 0, 0])
  station(kit.frame(...xyz(faction.shop), rotation), 'ARMORY', palette.lane)
  station(kit.frame(...xyz(faction.heal), rotation), 'RESTORE', 0x9ff7dd)
  plinth(kit.frame(...xyz(faction.soul), rotation), 1.25)
}

function transit(kit: EnvironmentKit, seat: number) {
  const yaw = vesperSeats[seat].yaw
  const rotation = new Quaternion().setFromAxisAngle(up, yaw)
  const frame = kit.frame(0, 0, 0, rotation)
  for (const side of [-1, 1]) {
    for (const z of [18, 27, 31, 39, 45, 51]) {
      frame.part('lane', [side * 2.35, 0.012, z], [0.08, 0.012, 1.4])
    }
    frame.part('trim', [side * 4.68, 0.011, 28.2], [0.069, 0.014, 8.5])
    frame.part('slate', [side * 0.8, -0.98, 37], [1.12, 1.25, 12.2])
  }
  for (const x of [6.3, 13.2]) {
    frame.part('recess', [x, -0.42, 39.62], [0.41, 7.63, 0.06])
    frame.pipe('trim', [x, -3.65, 39.85], [x, 4.08, 39.85], 0.15)
  }
  frame.sign('FILTRATION', [10, 3.65, 32.382], 3.75, palette.lane, [0, Math.PI, 0])
  frame.fixture(13.25, 3.65, 32.375, 1.42, Math.PI)
  frame.vent(10.05, 1.13, 39.64, 3.8, 1.31)
  frame.pipe('steel', [14.82, -2.98, 37.75], [14.82, 3.9, 37.75], 0.36)
  frame.pipe('recess', [-10.15, -1.49, 31], [-10.15, -1.49, 41], 0.34)
  frame.pipe('trim', [-10.13, -1.2, 31], [-10.13, -1.2, 41], 0.11)
  frame.fixture(-8.3, -0.79, 32.07, 1.46, Math.PI)
  frame.fixture(-8.3, -0.79, 39.93, 1.46)
  frame.sign('SERVICE', [-7.9, -0.24, 39.96], 3.2, palette.lane)
  station(kit.frame(...xyz(neutralShops[seat]), rotation), 'EXCHANGE', palette.lane)
}

function exchange(kit: EnvironmentKit) {
  const frame = kit.frame(0, 0, 0)
  frame.part('facade', [0, 7.25, 0], [3.05, 2.25, 3.05], 'duct', undefined, true)
  frame.part('recess', [0, 9.35, 0], [1.05, 2.6, 1.05], 'duct', undefined, true)
  frame.part('steel', [0, 10.8, 0], [3.35, 0.58, 3.35], 'duct', undefined, true)
  frame.part('recess', [0, 13.45, 0], [8.25, 8.25, 12], 'ring', [0.23, -0.30, 0.16])
  frame.part('trim', [0, 13.45, 0.27], [8.27, 8.27, 3.1], 'ring', [0.23, -0.30, 0.16])
  frame.part('window', [0, 13.45, 0.35], [7.45, 7.45, 2.95], 'ring', [0.23, -0.30, 0.16])
  frame.part('recess', [0, 13.45, 0], [6.26, 6.26, 6], 'ring', [0.12, 1.07, -0.38])
  frame.part('relic', [0, 13.48, 0], [2.2, 4.6, 2.2], 'crystal', [0.22, 0.44, -0.12])
  for (const [seat, faction] of factions.entries()) {
    const rotation = new Quaternion().setFromAxisAngle(up, faction.yaw)
    const approach = kit.frame(0, 0, 0, rotation)
    approach.sign('VESPER RELAY', [0, 6.13, 3.218], 3.05, palette.lane)
    approach.fixture(2.2, 2.5, 7.043, 0.56)
    approach.part('trim', [0, 4.609, 11.8], [4.2, 0.01, 0.055])
    approach.part('hazard', [0, 4.609, 12.13], [2.7, 0.012, 0.082])
    const point = relicSites[seat]
    plinth(kit.frame(...xyz(point), rotation), 1.54)
  }
}

function skyline(kit: EnvironmentKit) {
  const forms = ['tower', 'mill', 'stack'] as const
  for (const seat of vesperSeats.keys()) {
    for (let i = 0; i < 9; i++) {
      const inner = i < 4
      const spread = inner ? (i - 1.5) * 14 : (i - 6) * 18
      const point = districtPoint(seat, spread, 0, (inner ? 92 : 124) + (i * 13 + seat * 5) % 12)
      addBuilding(kit, { x: point.x, z: point.z, width: 9 + (i * 7 + seat) % 8,
        height: 16 + (i * 11 + seat * 5) % (inner ? 13 : 27),
        depth: 7 + (i * 5) % 7, kind: forms[(i + seat) % forms.length], far: !inner })
    }
    const low = districtPoint(seat, -30, 32, 138)
    const high = districtPoint(seat, 41, 53 + seat % 3 * 6, 143)
    addCloudBank(kit.frame(...xyz(low)), 23, 5.4, 8, -0.11, 0.85)
    addCloudBank(kit.frame(...xyz(high)), 29, 7.3, 11, 0.12, 0.95)
  }
  kit.frame(0, -13, 0).part('distance', [0, 0, 0], [300, 1.6, 300])
}

export function buildVesper(kit: EnvironmentKit) {
  for (const box of vesperBoxes) addStageBox(kit, box)
  for (const seat of vesperSeats.keys()) {
    patronCourt(kit, seat)
    transit(kit, seat)
  }
  for (const { position, currency } of vesperGenerators) {
    plinth(kit.frame(...xyz(position)), currency === 'souls' ? 1.55 : 1.8)
  }
  for (const { position } of vesperTraversal.pads) {
    const pad = kit.frame(...xyz(position))
    plinth(pad, 1.7)
    pad.part('amber', [0, 0.21, 0], [0.7, 0.065, 0.7], 'duct')
    pad.part('lamp', [0, 0.265, 0], [0.39, 0.095, 0.39], 'duct')
  }
  const rail = kit.frame(0, 0, 0)
  for (const { from, to } of vesperTraversal.rails) {
    rail.pipe('recess', [from.x, from.y - 0.13, from.z], [to.x, to.y - 0.13, to.z], 0.19)
    rail.pipe('amber', xyz(from), xyz(to), 0.095)
  }
  exchange(kit)
  skyline(kit)
}
