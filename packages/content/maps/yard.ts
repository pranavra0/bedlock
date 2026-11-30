import type { TargetDefinition } from '../../shared/combat/targets'
import { length, minus, vec, type Vec3 } from '../../shared/movement/math'
import type { StageBox } from '../../shared/physics/stage'
import type { NavigationNode, Move } from './vesper-navigation'
import type { SecondaryWeapon } from '../weapons/pilot'

export const yardEdge = 52
const box = (x: number, y: number, z: number, width: number, height: number, depth: number,
  tone: StageBox['tone']): StageBox => ({ center: vec(x, y, z), size: vec(width, height, depth), tone })

function bank(x: number, bottom: number, top: number, rise: number, width: number): StageBox {
  const rotation = Math.atan(rise / (bottom - top))
  return { ...box(x, rise / 2 - Math.cos(rotation) * 0.55, (bottom + top) / 2 - Math.sin(rotation) * 0.55,
    width, 1.1, Math.hypot(bottom - top, rise), 'ramp'),
  rotation: { x: Math.sin(rotation / 2), y: 0, z: 0, w: Math.cos(rotation / 2) } }
}

export const yardBoxes: StageBox[] = [
  box(0, -1, 0, yardEdge * 2, 2, yardEdge * 2, 'floor'),
  box(0, 5.5, 0, 42, 1, 9, 'steel'),
  box(-18, 2.55, 0, 3, 5.1, 3, 'wall'), box(18, 2.55, 0, 3, 5.1, 3, 'wall'),
  box(0, 1.4, 0, 7, 2.8, 2.5, 'ledge'),
  bank(-15, 23, 4.5, 6, 7), bank(15, -23, -4.5, 6, 7),
  bank(31, 24, 14, 4, 7), bank(-31, -24, -14, 4, 7),
  box(31, 1.95, 8, 7, 3.9, 2.5, 'wall'), box(-31, 1.95, -8, 7, 3.9, 2.5, 'wall'),
  box(-33, 2.6, 19, 8, 5.2, 6, 'wall'), box(33, 2.6, -19, 8, 5.2, 6, 'wall'),
  box(37, 1.25, 33, 12, 2.5, 2, 'ledge'), box(-37, 1.25, -33, 12, 2.5, 2, 'ledge'),
  box(-28, 1.25, 33, 2, 2.5, 10, 'ledge'), box(28, 1.25, -33, 2, 2.5, 10, 'ledge'),
  box(-8, 1.5, 35, 12, 3, 2.4, 'wall'), box(8, 1.5, -35, 12, 3, 2.4, 'wall'),
  box(4, 0.95, 17, 5, 1.9, 2.3, 'steel'), box(-4, 0.95, -17, 5, 1.9, 2.3, 'steel'),
  box(41, 1.5, -6, 2.5, 3, 9, 'ledge'), box(-41, 1.5, 6, 2.5, 3, 9, 'ledge'),
  box(8, 6.7, 1.8, 4, 1.4, 1.2, 'ledge'), box(-8, 6.7, -1.8, 4, 1.4, 1.2, 'ledge'),
]

export const yardSeats = [vec(-8, 0.018, 40), vec(20, 0.018, 37), vec(43, 0.018, 12), vec(36, 0.018, -27),
  vec(8, 0.018, -40), vec(-20, 0.018, -37), vec(-43, 0.018, -12), vec(-36, 0.018, 27)]
  .map(spawn => ({ spawn, yaw: Math.atan2(spawn.x, spawn.z) }))

export const weaponSites: readonly { position: Vec3; weapon: SecondaryWeapon }[] = [
  { position: vec(13, 0.12, 12), weapon: 'smg' }, { position: vec(-13, 0.12, -12), weapon: 'shotgun' },
  { position: vec(-4, 6.12, 0), weapon: 'precision' }, { position: vec(32, 0.12, 1), weapon: 'launcher' },
]

export const pilotRangeSpawn = vec(4, 0.018, 30)
export const pilotRangeTargets: TargetDefinition[] = [
  { id: 'range', position: vec(4.3, 0, 22) },
  { id: 'bridge', position: vec(11, 6, 3) },
  { id: 'patrol', position: vec(18, 0, 11), behavior: 'drone',
    patrol: { offset: vec(3.2, 0, 0), period: 5.4 } },
]

const points = {
  south: vec(0, 0, 29), north: vec(0, 0, -29), midSouth: vec(0, 0, 9), midNorth: vec(0, 0, -9),
  westSouth: vec(-22, 0, 27), eastNorth: vec(22, 0, -27), eastSouth: vec(22, 0, 27), westNorth: vec(-22, 0, -27),
  west: vec(-27, 0, 0), east: vec(27, 0, 0), westInner: vec(-12, 0, -2), eastInner: vec(12, 0, 2),
  westRamp: vec(-15, 0, 23.5), eastRamp: vec(15, 0, -23.5),
  westDeck: vec(-15, 6, 3.3), eastDeck: vec(15, 6, -3.3), deck: vec(0, 6, 0),
  eastBank: vec(31, 0, 24.5), westBank: vec(-31, 0, -24.5),
  eastLaunch: vec(31, 0, 11), westLaunch: vec(-31, 0, -11),
}
type Waypoint = keyof typeof points
const names = Object.keys(points) as Waypoint[]
export const yardNavigation: NavigationNode[] = names.map(name => ({ position: points[name], edges: [] }))
export const patrolPoints = [points.midSouth, points.midNorth, points.westInner, points.eastInner, points.deck,
  points.east, points.west, points.eastSouth, points.westNorth]

function link(a: Waypoint, b: Waypoint, move: Move = 'run', oneWay = false) {
  const from = names.indexOf(a)
  const to = names.indexOf(b)
  const cost = length(minus(points[a], points[b])) + (move === 'run' ? 0 : 2)
  yardNavigation[from].edges.push({ to, cost, move })
  if (!oneWay) yardNavigation[to].edges.push({ to: from, cost, move })
}

link('south', 'westRamp'); link('south', 'eastSouth'); link('south', 'midSouth')
link('north', 'eastRamp'); link('north', 'westNorth'); link('north', 'midNorth')
link('westSouth', 'westRamp'); link('eastNorth', 'eastRamp')
link('westSouth', 'west'); link('westNorth', 'west'); link('eastSouth', 'east'); link('eastNorth', 'east')
link('midSouth', 'eastInner'); link('midSouth', 'westInner'); link('midNorth', 'eastInner'); link('midNorth', 'westInner')
link('westInner', 'west'); link('eastInner', 'east')
link('westRamp', 'westDeck', 'ramp'); link('eastRamp', 'eastDeck', 'ramp')
link('westDeck', 'deck'); link('deck', 'eastDeck')
link('westDeck', 'midSouth', 'drop', true); link('eastDeck', 'midNorth', 'drop', true)
link('eastSouth', 'eastBank'); link('westNorth', 'westBank')
link('eastBank', 'eastLaunch', 'launch', true); link('westBank', 'westLaunch', 'launch', true)
link('eastLaunch', 'east'); link('westLaunch', 'west')

export const yardContains = (position: Vec3) => Math.abs(position.x) < yardEdge && Math.abs(position.z) < yardEdge
