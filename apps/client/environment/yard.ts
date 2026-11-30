import { playground, stations } from '../../../packages/content/maps/playground'
import { addBuilding, addStageBox, type Building } from './architecture'
import { addCloudBank } from './atmosphere'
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
  kit.frame(-17.220, 0, -6).sign('WEST GALLERY', [0, 2.47, 0], 3.35, palette.trim, [0, Math.PI / 2, 0])
  kit.frame(11, 0, -16.23).sign('EAST STACKS', [0, 3.25, 0], 3.05, palette.lane)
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
    service.cable([side * 28, 13.1, -45.3], [side * 11, 9.8, -43], 1.65, 0.13)
    service.cable([side * 28, 12.2, -45.1], [side * 11, 9, -42.6], 2.22, 0.078)
    service.cable([side * 32, 6.6, -21], [side * 32, 8.1, 9], 2.9, 0.12)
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

function landmark(kit: EnvironmentKit) {
  const z = -46.7
  const frame = kit.frame(1.2, 0, z)
  frame.part('facade', [0, -2.8, 0], [19.2, 9.7, 10], 'box', undefined, true)
  frame.part('steel', [0, 2.12, 0], [20, 0.62, 10.8])
  frame.part('concrete', [0, 2.94, 0], [15.2, 1.1, 8.5])
  frame.part('recess', [0, 3.04, 4.31], [8.4, 0.72, 0.17])
  frame.sign('LAMBDA', [0, 3.12, 4.41], 3.88, palette.lane)
  frame.fixture(-4.9, 3.01, 4.30, 1.35)
  frame.fixture(4.9, 3.01, 4.30, 1.35)
  for (const side of [-1, 1]) {
    frame.part('steel', [side * 5.2, 7.45, 0], [3.65, 9.5, 5.7], 'box', undefined, true)
    frame.part('facade', [side * 5.2, 8.45, 2.89], [2.66, 6.18, 0.21])
    frame.part('concrete', [side * 5.2, 11.95, 0], [4.08, 1.15, 6.1])
    frame.part('recess', [side * 5.2, 12.87, -0.35], [2.57, 1.53, 4.47])
    frame.part('steel', [side * 6.15, 14.37, -1.28], [0.69, 2.43, 1.04])
    frame.part('hazard', [side * 5.2, 11.95, 3.09], [3.73, 0.26, 0.06])
    frame.part('window', [side * 5.2, 11.72, 3.134], [2.72, 0.115, 0.05])
    frame.part('recess', [side * 3.25, 8.68, 0], [0.48, 5.68, 2.5])
    frame.part('slate', [side * 3.42, 11.0, -0.67], [0.73, 5.1, 1.94], 'box', [0, 0, -side * 0.53])
    frame.part('trim', [side * 3.4, 11.1, 0.33], [0.13, 4.7, 0.17], 'box', [0, 0, -side * 0.53])
    frame.part('steel', [side * 4.38, 13.34, -0.82], [0.67, 3.8, 1.12], 'box', [0, 0, -side * 0.34])
    frame.part('steel', [side * 7.1, 4.78, 2.48], [0.73, 4.18, 1.31], 'box', [-0.22, 0, side * 0.34])
    frame.part('roof', [side * 7.1, 4.78, 3.15], [0.12, 3.69, 0.15], 'box', [-0.22, 0, side * 0.34])
    frame.vent(side * 5.2, 4.58, 2.91, 2.21, 1.3)
    frame.pipe('trim', [side * 7.14, 3.7, 1.39], [side * 7.14, 10.7, 1.39], 0.21)
    frame.pipe('recess', [side * 7.18, 3.7, 1.89], [side * 7.18, 11.5, 1.89], 0.32)
    frame.cable([side * 4.16, 11.6, -1.3], [side * 1.56, 13.1, -0.69], 0.8, 0.075)
    frame.part('steel', [side * 1.48, 13.12, -0.45], [0.34, 0.76, 0.74], 'box', [0, 0, -side * 0.71])
  }
  frame.part('steel', [0, 8.48, -0.46], [8.3, 0.56, 1.6])
  frame.part('recess', [0, 14.0, -0.15], [8.23, 8.23, 13.5], 'ring', [0.15, -0.21, 0.10])
  frame.part('trim', [0, 14.0, 0.02], [8.24, 8.24, 2.25], 'ring', [0.15, -0.21, 0.10])
  frame.part('window', [0, 14.0, 0.18], [7.26, 7.26, 1.8], 'ring', [0.15, -0.21, 0.10])
  frame.part('recess', [0, 14.0, -0.45], [5.9, 5.9, 4.7], 'ring', [-0.33, 0.51, -0.11])
  frame.part('relic', [0, 14.08, 0], [1.83, 4.43, 1.72], 'crystal', [0.17, 0.25, -0.12])
  frame.part('amber', [0.93, 13.25, 0.44], [0.28, 0.86, 0.34], 'crystal', [0, 0, 0.45])
  frame.part('amber', [-0.92, 14.89, 0.15], [0.22, 0.66, 0.27], 'crystal', [0, 0, -0.34])
}

function clouds(kit: EnvironmentKit) {
  const banks = [
    [-39, 48, -96, 25, 7, 7, -0.11, 0.89], [39, 40, -112, 22, 5.8, 8, -0.12, 1.08],
    [-75, 32, -114, 16, 3.6, 5, 0.13, 0.9], [-6, 32, -147, 23, 3.15, 7, -0.08, 0.72],
    [81, 32, -120, 19, 4.6, 7, 0.08, 1.20], [28, 64, -107, 23, 6, 10, 0.18, 0.83],
    [-67, 56, -134, 16, 3.7, 6, -0.09, 0.85], [66, 51, -140, 12.3, 3.6, 5, 0.10, 0.73],
    [107, 47, -41, 22, 7, 8, -0.19, 0.85], [116, 31, 33, 25, 5, 9, -0.14, 0.55],
    [63, 41, 92, 23, 5.3, 8, 0.13, 1.0], [-22, 32, 119, 22, 3.2, 7, 0.09, 0.89],
    [-79, 48, 77, 29, 7, 10, 0.09, 1.08], [-100, 36, -20, 18, 5.5, 9, -0.03, 1.09],
  ] as const
  for (const [x, y, z, w, h, d, roll, scale] of banks) addCloudBank(kit.frame(x, y, z), w, h, d, roll, scale)
}

export function buildYard(kit: EnvironmentKit) {
  for (const collider of playground) addStageBox(kit, collider)
  paintRoutes(kit)
  buildCity(kit)
  landmark(kit)
  intake(kit)
  clouds(kit)
}
