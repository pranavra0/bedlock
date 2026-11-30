import { yardBoxes, yardEdge } from '../../../packages/content/maps/yard'
import { addStageBox } from './architecture'
import type { EnvironmentKit } from './kit'
import { palette } from './palette'

export function buildFlightYard(kit: EnvironmentKit) {
  for (const box of yardBoxes) addStageBox(kit, box)
  const ground = kit.frame(0, 0, 0)
  for (let offset = -46; offset <= 46; offset += 4) {
    for (const side of [-1, 1]) {
      ground.part('hazard', [offset, 0.009, side * (yardEdge - 0.5)], [1.1, 0.014, 0.22])
      ground.part('hazard', [side * (yardEdge - 0.5), 0.009, offset], [0.22, 0.014, 1.1])
    }
  }
  ground.sign('LAUNCH RAMP', [31, 0.018, 29], 6, palette.trim, [-Math.PI / 2, 0, 0])
  ground.sign('BRIDGE RAMP', [-15, 0.018, 27], 6, palette.trim, [-Math.PI / 2, 0, 0])
  ground.sign('WALL CLIMB', [-32, 0.018, 24], 5, palette.trim, [-Math.PI / 2, 0, 0])
  ground.part('distance', [0, -22, -32], [430, 2, 390])
  ground.part('distance', [0, -9, -108], [212, 22, 42])
  ground.part('distance', [-29, -4, -133], [180, 22, 27])
  ground.part('distance', [109, -4, -18], [42, 24, 164])
  ground.part('distance', [-106, -5, -31], [37, 26, 160])
  for (const x of [-57, 4, 63]) {
    const tower = kit.frame(x, 0, -151)
    tower.part('distance', [0, 24, 0], [19, 56, 19], 'duct')
    tower.part('distance', [0, 53, 0], [20, 2.5, 20], 'duct')
  }
}
