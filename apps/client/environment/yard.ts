import { playground, stations } from '../../../packages/content/maps/playground'
import { addBuilding, addStageBox, type Building } from './architecture'
import type { EnvironmentKit } from './kit'
import { palette } from './palette'

function paintRoutes(kit: EnvironmentKit) {
  const yard = kit.frame(0, 0, 0)
  for (let z = 12.5; z > -18; z -= 2.55) {
    for (const side of [-1, 1]) {
      yard.part('lane', [side * 2.23, 0.008, z], [0.057, 0.01, 1.56])
    }
  }
  for (const side of [-1, 1]) {
    for (let x = 2.3; x < 26; x += 3) {
      yard.part('trim', [x * side, 0.008, 12.15], [1.55, 0.01, 0.067])
    }
    for (const z of [7.4, 2.1, -7.15, -11.8, -16.8]) {
      yard.part('slate', [side * 3.07, 0.007, z], [0.08, 0.009, 1.81])
      yard.part('slate', [side * 3.24, 0.007, z + 0.9], [0.41, 0.01, 0.08])
    }
    for (const z of [15.4, -2, -18, -33]) {
      yard.part('hazard', [26.0 * side, 0.008, z], [0.26, 0.01, 2.25])
      yard.part('trim', [26.55 * side, 0.008, z], [0.13, 0.01, 2.25])
    }
  }
  for (const z of [3.5, -6.3, -16.3]) {
    for (const x of [-2.03, 2.03]) {
      yard.part('lane', [x, 0.009, z], [0.45, 0.01, 0.057])
    }
  }
  for (const station of stations) {
    const { x, z } = station.center
    yard.sign(station.name, [x, 0.016, z], 3.5, palette[station.mark], [-Math.PI / 2, 0, 0])
  }
  kit.frame(14.5, 0, -8.48).fixture(0, 1.31, 0, 1.36)
  kit.frame(-21.8, 0, -17.98).fixture(0, 1.82, 0, 1.13)
}

const street: Building[] = [
  { x: -30, z: -45, width: 12, height: 25.5, depth: 9, kind: 'tower' },
  { x: -15, z: -53, width: 14, height: 20, depth: 11, kind: 'stack' },
  { x: 19, z: -49, width: 13, height: 23, depth: 9, kind: 'mill' },
  { x: 34, z: -49, width: 13, height: 28, depth: 12, kind: 'tower' },
  { x: -34.5, z: -20, width: 9.5, height: 19, depth: 12, kind: 'mill' },
  { x: -39, z: -5, width: 13, height: 22, depth: 14, kind: 'stack' },
  { x: -36, z: 12, width: 11, height: 23, depth: 10, kind: 'tower' },
  { x: 35, z: -23, width: 9.6, height: 18, depth: 13, kind: 'stack' },
  { x: 38, z: -6, width: 13, height: 20, depth: 14, kind: 'mill' },
  { x: 34.5, z: 13, width: 9, height: 22, depth: 10, kind: 'tower' },
  { x: -22, z: 29, width: 14, height: 21, depth: 9, kind: 'stack' },
  { x: -7, z: 39, width: 16, height: 19, depth: 13, kind: 'mill' },
  { x: 13, z: 29, width: 11, height: 23, depth: 10, kind: 'tower' },
  { x: 28, z: 33, width: 12, height: 19, depth: 12, kind: 'mill' },
]

function buildCity(kit: EnvironmentKit) {
  for (const piece of street) addBuilding(kit, piece)
  const kinds = ['tower', 'mill', 'stack'] as const
  for (let side = 0; side < 4; side++) {
    const turn = side * Math.PI / 2
    for (let i = 0; i < 12; i++) {
      const x = (i - 5.5) * 13.1
      const z = -77 - ((i * 13 + side * 7) % 5) * 5
      addBuilding(kit, {
        x: x * Math.cos(turn) - z * Math.sin(turn),
        z: x * Math.sin(turn) + z * Math.cos(turn),
        width: 7 + ((i + side) * 3) % 7,
        height: 21 + ((i * 11 + side * 13) % 29),
        depth: 6 + (i * 7) % 8, kind: kinds[(i + side) % kinds.length], far: true,
      })
    }
  }

  const service = kit.frame(0, 0, 0)
  for (const side of [-1, 1]) {
    service.part('slate', [side * 28.84, -1.51, -10], [1.35, 1.8, 57])
    service.pipe('recess', [side * 29.40, -0.82, 17.1], [side * 29.40, -0.82, -37.7], 0.38)
    service.pipe('roof', [side * 29.68, -1.45, 17.1], [side * 29.68, -1.45, -37.7], 0.20)
    for (const z of [-35, -25, -15, -5, 5, 15]) {
      service.part('steel', [side * 29.52, -0.5, z], [1.0, 1.15, 0.38])
      service.part('trim', [side * 28.21, 0.69, z], [0.19, 0.63, 0.34])
      service.part('window', [side * 27.625, 0.72, z], [0.044, 0.095, 0.23])
    }
  }
  service.part('distance', [0, -13, -12], [255, 1.6, 240])
}

function intake(kit: EnvironmentKit) {
  const frame = kit.frame(-3, 0, 24.5)
  for (const side of [-1, 1]) {
    frame.part('facade', [side * 6.6, 0.4, 0], [4.8, 12.9, 5.4], 'box', undefined, true)
    frame.part('steel', [side * 6.6, 6.82, 0], [5.3, 0.63, 5.8])
    frame.part('hazard', [side * 6.6, 6.74, -2.92], [3.62, 0.18, 0.06])
    frame.part('recess', [side * 7.12, 7.86, 0.16], [1.12, 2.01, 1.35], 'duct')
    frame.part('slate', [side * 7.12, 8.74, 0.16], [1.32, 0.31, 1.55], 'duct')
    frame.fixture(side * 6.6, 5.74, -2.76, 0.96, Math.PI)
  }
  frame.part('steel', [0, 5.75, 0], [10.6, 1.27, 3.15], 'box', undefined, true)
  frame.part('trim', [0, 6.33, 0], [10.65, 0.25, 3.36])
  frame.pipe('recess', [-5.72, 4.97, -1.1], [5.72, 4.97, -1.1], 0.31)
  frame.pipe('slate', [-5.72, 4.93, -0.41], [5.72, 4.93, -0.41], 0.24)
  frame.sign('SERVICE INTAKE', [0, 5.74, -1.59], 3.6, palette.trim, [0, Math.PI, 0])
}

export function buildYard(kit: EnvironmentKit) {
  for (const collider of playground) addStageBox(kit, collider)
  paintRoutes(kit)
  buildCity(kit)
  intake(kit)
}
