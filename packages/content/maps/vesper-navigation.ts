import { districtPoint, vesperSeats } from './vesper'
import { length, minus, type Vec3 } from '../../shared/movement/math'

export type Move = 'run' | 'ramp' | 'rail' | 'launch' | 'drop'
export interface NavigationNode { position: Vec3; edges: { to: number; cost: number; move: Move }[] }

// Foot positions at junctions and at the entry and exit of off-mesh links.
// Repeat the sector graph with the same rotation as the collision geometry.
const points = {
  court: [0, 0, 62], ring: [0, 0, 64], repair: [0, 0, 65],
  shop: [-4.9, 0, 63.1], heal: [4.9, 0, 63.1],
  street: [0, 0, 53], soul: [0, 0, 35], approach: [0, 0, 25],
  crossWest: [-4, 0, 33.4], crossEast: [4.4, 0, 32.8], crossMid: [12.37, 0, 29.25],
  centerEntry: [1.65, 0, 16], center: [0, 0, 10], inner: [0, 0, 6.3],
  launch: [0, 0, 15.15], upper: [0, 4.6, 9.4],
  centerRamp: [-2.5, 0, 21.75], centerRampTop: [-2.5, 4.6, 12.45],
  upperWest: [-2.35, 4.6, 8.5], upperDrop: [2.4, 4.6, 12.1], upperEast: [2.55, 4.6, 8.9],
  roofApproach: [3.8, 0, 17.1], roofEntry: [9.9, 0, 17.1], roofRamp: [10, 0, 22],
  roofTop: [10, 4.6, 33], essence: [10, 4.6, 36], railStart: [8.3, 4.6, 38.55],
  railEnd: [8.3, 4.6, 45.65], roofWalk: [6.6, 4.6, 48.4], baseRoof: [6.6, 4.6, 55.8],
  roofDrop: [1.5, 4.6, 56.6], dropLanding: [1.5, 0, 60.8],
  serviceCourt: [-10, 0, 61.7], serviceEntry: [-11.1, 0, 55.9],
  serviceRamp: [-11.6, -4, 51.35], lowerCross: [-11.5, -4, 42.3],
  lowerTurn: [-8.7, -4, 41.3], lowerSide: [-8.65, -4, 33.8], neutral: [-7, -4, 34.7],
  lowerLaunch: [-6.7, -4, 27.6], lowerHall: [-8.4, -4, 28.1],
} as const

type Waypoint = keyof typeof points
const names = Object.keys(points) as Waypoint[]
const index = (seat: number, name: Waypoint) => seat * names.length + names.indexOf(name)
export const navigation: NavigationNode[] = vesperSeats.flatMap((_, seat) =>
  names.map(name => ({ position: districtPoint(seat, points[name][0], points[name][1], points[name][2]), edges: [] })))

function connect(seat: number, a: Waypoint, b: Waypoint, move: Move = 'run', offset = 0, oneWay = false) {
  const from = index(seat, a)
  const to = index((seat + offset + 8) % 8, b)
  const distance = length(minus(navigation[from].position, navigation[to].position))
  const cost = move === 'launch' || move === 'drop' ? distance + 2 : distance + 0.15
  navigation[from].edges.push({ to, cost, move })
  if (!oneWay) navigation[to].edges.push({ to: from, cost, move })
}

for (const seat of vesperSeats.keys()) {
  const walk = (...route: Waypoint[]) => route.slice(1).forEach((to, i) => connect(seat, route[i], to))
  walk('shop', 'court', 'heal')
  walk('repair', 'ring', 'court', 'street', 'soul', 'approach', 'centerEntry', 'center', 'inner')
  walk('crossWest', 'soul', 'crossEast', 'crossMid')
  walk('approach', 'roofApproach', 'roofEntry', 'roofRamp')
  walk('roofTop', 'essence', 'railStart')
  walk('railEnd', 'roofWalk', 'baseRoof', 'roofDrop')
  walk('dropLanding', 'court')
  walk('shop', 'serviceCourt', 'serviceEntry')
  walk('serviceRamp', 'lowerCross', 'lowerTurn', 'lowerSide', 'neutral')
  walk('lowerSide', 'lowerHall')
  connect(seat, 'lowerHall', 'lowerLaunch', 'run', 0, true)
  walk('approach', 'centerRamp')
  walk('centerRampTop', 'upperWest', 'upper', 'upperEast', 'upperDrop')
  walk('centerEntry', 'launch')
  connect(seat, 'ring', 'ring', 'run', 1)
  connect(seat, 'crossMid', 'crossWest', 'run', 1)
  connect(seat, 'lowerCross', 'lowerTurn', 'run', -1)
  connect(seat, 'inner', 'inner', 'run', 1)
  connect(seat, 'upperEast', 'upperWest', 'run', 1)
  connect(seat, 'roofRamp', 'roofTop', 'ramp')
  connect(seat, 'centerRamp', 'centerRampTop', 'ramp')
  connect(seat, 'serviceEntry', 'serviceRamp', 'ramp', 0, true)
  connect(seat, 'railStart', 'railEnd', 'rail')
  connect(seat, 'launch', 'upper', 'launch', 0, true)
  connect(seat, 'upperDrop', 'centerEntry', 'drop', 0, true)
  connect(seat, 'roofDrop', 'dropLanding', 'drop', 0, true)
  connect(seat, 'lowerLaunch', 'approach', 'launch', 0, true)
}
