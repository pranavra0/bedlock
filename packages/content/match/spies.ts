import { serviceAnnex } from './service-annex'
import { routeGraph } from '../maps/navigation'
import { vec, type Vec3 } from '../../shared/movement/math'
import { collisionSolid, identity, type WorldObject } from '../maps/world-document'
import type { StageBox } from '../../shared/physics/stage'

export const rules = {
  patrol: 11,
  investigate: 3,
  evade: 5,
  guardRadius: 8,
  waypoint: .48,
  consoleStop: .66,
  health: 100,
  round: 300,
  recover: .8,
  silentRecover: 2.4,
  outage: 24,
  relayCooldown: 32,
  breachNotice: 5,
  diskReturn: 18,
  securityPulse: 3,
  securityCooldown: 7,
  vaultReach: 1.55,
  fallDamage: 14,
  dropHeight: 5,
  walk: .57,
  gripSpeed: 14,
  dropSpeed: 4,
  recoilRecovery: .06,
  viewThreshold: .35,
  spyViewThreshold: -.2,
  fixtureRadius: 5.5,
  respawn: 5,
  intermission: 6,
  required: 3,
  reach: 2,
  lives: 6,
  gadgetDelay: .65,
  bashDelay: 1.05,
  bashRange: 1.55,
  bashStun: .85,
  bashDamage: 32,
  buddyRange: 1.32,
  buddyTime: 2.5,
  buddyHeal: 36,
  stepLength: 1.37,
  landingNoise: 2.3,
  dropStrikeSpeed: 4.6,
  dropStrikeRadius: .52,
  ledgeShimmy: 1.1,
  darkAdaptation: 2.5,
  darkAdaptedSight: 2.65,
  alarm: 45,
  gasExposure: 1.45,
  gasDamage: 16,
  hearingOccluded: .46,
  motion: 2.9,
  thermal: 18,
  acceleration: 24,
  mercAcceleration: 15,
  spySpeed: 3.65,
  mercSpeed: 3.2,
  sprint: 1.55,
  crawl: 1.85,
  climb: 4,
  jump: 7,
  gravity: 21,
  stun: 2.6,
  zapDelay: 3.2,
  zapRange: 16,
  rifleRange: 54,
  grab: .72,
  turnScale: .78,
  scout: 1.3,
  rearRange: 1.85,
  rearDot: .55,
  hearing: 24,
  beam: 24,
  beamAngle: .38,
  darkSight: 1.55,
  spySight: 32,
  inputTimeout: .35,
}
export const mapName = 'Pelagic After Hours'
export const drop = vec(-1, 1, 15)
export const stations = [
  vec(-16, 0, -7),
  vec(-3, 3.2, -2),
  vec(15, 0, 1),
  vec(-11, 0, 5),
  vec(10, 0, -12),
  vec(2, 0, -5),
]
export const sites = stations.map((p, i) => ({
  id: ['vault', 'bridge', 'filtration', 'gallery', 'office', 'underpass'][i],
  name: ['Specimen Vault', 'Observation Bridge', 'Filtration', 'Viewing Gallery', 'Loading Office', 'Underpass'][i],
  point: vec(p.x, p.y + .85, p.z),
  color: [0x74d9b8, 0xffbf71, 0x92bce5, 0xffbd91, 0xc5afff, 0x73c6b9][i],
}))
export const roomName = (p: { x: number; y: number; z: number }) => {
  if (p.z >= 9.3) return 'Admissions'
  if (p.y > 2.6 && p.z > -8) return 'Observation bridge'
  if (p.x > 18.3 && Math.abs(p.z) < 11) return 'Service duct'
  if (p.z < -11) return p.x > 8 ? 'Loading office' : 'North concourse'
  if (p.x < -9.2) return p.z < -.5 ? 'Specimen vault' : 'Viewing gallery'
  if (p.x > 8.6) return 'Filtration'
  return 'Underpass'
}
export const entries = [vec(-7.7, .03, 13.7), vec(8, .03, 13.7), vec(-11.2, .03, -15), vec(10.5, .03, -15)]
export const spawnYaw = [-.36, .23, 2.52, -2.68]
export const pools = [
  vec(-11, 3.3, 13), vec(12, 3.3, 13), vec(-13, 3.5, -14), vec(11, 3.5, -14),
  vec(-15, 3.4, -6), vec(-10, 3.4, 4), vec(13, 3.4, -1), vec(0, 6, -4),
]
export const pipe = { x: -.1, z: 5.8, y: 3.9, half: 4.3 }
export const breaker = vec(-11, 1.2, 9.3)
export const cameras = [
  { id: '01-vault', point: vec(-16.8, 3.3, -10), yaw: 2.58, pitch: -.37 },
  { id: '02-bridge', point: vec(7, 5.7, -7.8), yaw: 1.54, pitch: -.34 },
  { id: '03-filtration', point: vec(17.6, 3.2, -5), yaw: 2.9, pitch: -.34 },
  { id: '04-admissions', point: vec(-1, 2.55, 7.5), yaw: Math.PI, pitch: -.25 },
]
export const security = [
  { id: '01-vault', point: vec(-9.5, 1.18, -.5), end: vec(-18.6, 1.18, -.5), yaw: Math.PI / 2 },
  { id: '03-filtration', point: vec(8.6, 1.18, -5.2), end: vec(17.7, 1.18, -5.2), yaw: -Math.PI / 2 },
]
export const landmarks = [
  { label: 'Viewing gallery', point: vec(-11, 2.5, 9.18), yaw: 0 },
  { label: 'Filtration', point: vec(13, 2.5, 8.3), yaw: 0 },
  { label: 'Observation bridge', point: vec(-1, 4.2, -7.82), yaw: Math.PI },
  { label: 'Specimen vault', point: vec(-15, 2.5, -10.3), yaw: Math.PI },
]
export const museum: WorldObject[] = []
function box(
  region: string, x: number, bottom: number, z: number, w: number, h: number, d: number,
  tone: StageBox['tone'] = 'wall', angle = 0,
) {
  const id = region + '-' + museum.length
  const solid: StageBox = {
    center: vec(x, bottom + h / 2, z), size: vec(w, h, d), tone,
    ...(angle && { rotation: { x: Math.sin(angle / 2), y: 0, z: 0, w: Math.cos(angle / 2) } }),
  }
  museum.push({
    id, name: region, region, pivot: solid.center, transform: identity(solid.center),
    visual: { solid, style: 'plain' },
    collisions: [{ id: id + '-body', solid, transform: identity(solid.center), followsVisual: true }],
  })
}
box('Terrazzo', 0, -1, 0, 44, 1, 36, 'floor')
box('Roof', 0, 6.9, 0, 44, 1, 36, 'steel')
for (const side of [-1, 1]) {
  box('Exterior', 0, 0, side * 17.7, 44, 6.9, .6)
  box('Exterior', side * 21.7, 0, 0, .6, 6.9, 36)
}
// South insertion has three approaches and no direct sightline into the galleries.
box('Admissions', -10.8, 0, 9, 9.5, 6.9, .45)
box('Admissions', 13.2, 0, 8, 9.2, 6.9, .45)
box('Admissions', 0, 2.65, 8, 4.4, 4.25, .48)
box('Return desk', -1, 0, 16, 3.3, .9, .75, 'steel')
box('Tank', -13.8, 0, 2.1, 5.2, 4.35, 2.4, 'steel')
box('Tank', -5, 0, 4.5, 3.3, 3.2, 3, 'steel')
box('Tank', 4.65, 0, -.9, 2.5, 4.05, 4.2, 'steel')
box('Tank', -18.8, 0, -4.5, 1.9, 3.95, 3.5, 'steel')
box('Vault', -17, 0, -10.55, 8.4, 6.9, .5)
box('Vault', -9.2, 0, -5, .45, 6.9, 8.4)
box('Vault', -9.2, 0, 4.8, .45, 5.6, 4.6)
box('Cases', -16.2, 0, -4.4, 2.1, 1.14, .6, 'ledge')
box('Cases', -12, 0, 5.9, 3.1, .79, .55, 'ledge')
box('Manifold', 10.3, 0, 1, 2.8, 3.25, 2, 'steel')
box('Pump', 14.9, 0, 3.4, 4.6, 3, 1.1, 'steel')
box('Pump', 16.1, 0, -4, 1.9, 2.5, 1.45, 'steel')
box('Office', 7.7, 0, -11.3, .5, 6.9, 6.2)
box('Office', 15.8, 0, -10.6, 4.7, 6.9, .5)
box('Cases', 10.5, 0, -10.3, 2.3, 1.15, .62, 'ledge')
box('Bridge', 0, 2.84, -2.4, 13.5, .36, 11, 'deck')
box('Bridge', 0, 5.05, -.5, 4.5, .3, 4.5, 'deck')
box('Rail', 2.7, 3.2, 2.96, 3, .7, .14, 'ledge')
box('Rail', -6.67, 3.2, -2, .14, .7, 7, 'ledge')
box('Rail', 6.67, 3.2, -4.6, .14, .7, 5.3, 'ledge')
box('Rail', -2.44, 3.2, -7.83, 8.3, .7, .14, 'ledge')
box('Stair', 4.2, 1.38, -12.28, 3.1, .38, Math.hypot(8.9, 3.2), 'ramp', -Math.atan2(3.2, 8.9))
box('Pipe', pipe.x, pipe.y - .24, pipe.z, pipe.half * 2, .24, .34, 'steel')
// Only a crouching spy fits under these baffles. Three exits let a pinned spy double back.
box('Duct', 19.9, 1.23, .2, 3.35, .31, 22, 'oxide')
box('Duct', 18.25, 1.54, .2, .44, 5.36, 22)
for (const [z, depth] of [[-8.5, 4], [-2.6, 4.5], [3.1, 3.2], [8.5, 3.4]]) {
  box('Duct', 18.25, 0, z, .44, 1.24, depth)
}
export const gates: StageBox[] = [
  { center: vec(0, 1.32, 8), size: vec(4.4, 2.64, .32), tone: 'steel' },
  { center: vec(19.9, .61, 6.1), size: vec(3.35, 1.22, .17), tone: 'steel' },
]
export const solids = [...museum.map((o) => collisionSolid(o, o.collisions[0]) as StageBox), ...gates]

const graph = routeGraph({
  bank: vec(-1, 0, 14.7),
  south: vec(-3, 0, 11),
  westStart: entries[0], eastStart: entries[1], northWest: entries[2], northEast: entries[3],
  westDoor: vec(-17, 0, 8),
  westApproach: vec(-17, 0, 10.4),
  westTurn: vec(-4.65, 0, 10.2),
  westCorner: vec(-4.65, 0, 7.9),
  galleryCorner: vec(-9.94, 0, 7.9),
  galleryInside: vec(-9.92, 0, 4.9),
  vaultApproach: vec(-14.1, 0, -.9),
  vaultTurn: vec(-14.1, 0, -6.9),
  westTank: vec(-17.5, 0, 3.9),
  westCross: vec(-16.5, 0, -.9),
  vault: stations[0],
  vaultBend: vec(-12, 0, -8),
  vaultNorth: vec(-11, 0, -11.7),
  vaultSouth: vec(-10.45, 0, -.85),
  gallery: stations[3],
  galleryDoor: vec(-7.7, 0, 7.9),
  center: vec(-2.3, 0, 5.6),
  westUnder: vec(-2.3, 0, -4),
  northUnder: vec(-2.3, 0, -9.1),
  underpass: stations[5],
  eastDoor: vec(6.1, 0, 7),
  eastHall: vec(7.4, 0, 4.4),
  eastUnder: vec(7.4, 0, -5.7),
  eastPump: vec(12.17, 0, 4.7),
  pumpBend: vec(12.17, 0, 1),
  filtration: stations[2],
  filtrationNorth: vec(12.3, 0, -3.3),
  officeDoor: vec(12.35, 0, -8.8),
  officeTurn: vec(12.35, 0, -11.2),
  office: stations[4],
  stair: vec(4.2, .21, -16.75),
  stairWest: vec(2.1, 0, -16.75),
  stairEast: vec(6.2, 0, -16.75),
  landing: vec(4.2, 3.2, -7.6),
  bridge: stations[1],
})
const { link } = graph
link('bank', 'south')
link('south', 'westStart')
link('south', 'eastStart')
link('south', 'westTurn')
link('westTurn', 'westCorner')
link('westCorner', 'galleryDoor')
link('south', 'eastDoor')
link('westStart', 'westApproach')
link('westApproach', 'westDoor')
link('westDoor', 'westTank')
link('westTank', 'westCross')
link('westTank', 'gallery')
link('westCross', 'vaultApproach')
link('vaultApproach', 'vaultSouth')
link('vaultApproach', 'vaultTurn')
link('vaultTurn', 'vault')
link('vault', 'vaultBend')
link('vaultBend', 'vaultNorth')
link('vaultNorth', 'northWest')
link('vaultNorth', 'northUnder')
link('gallery', 'galleryInside')
link('galleryInside', 'galleryCorner')
link('galleryInside', 'vaultSouth')
link('galleryCorner', 'galleryDoor')
link('westCorner', 'center')
link('center', 'westUnder')
link('center', 'eastDoor')
link('westUnder', 'northUnder')
link('westUnder', 'underpass')
link('underpass', 'eastUnder')
link('eastDoor', 'eastHall')
link('eastHall', 'eastUnder')
link('eastHall', 'eastPump')
link('eastPump', 'pumpBend')
link('pumpBend', 'filtration')
link('filtration', 'filtrationNorth')
link('filtrationNorth', 'eastUnder')
link('filtrationNorth', 'officeDoor')
link('officeDoor', 'officeTurn')
link('officeTurn', 'office')
link('office', 'northEast')
link('northUnder', 'stairWest')
link('northWest', 'stairWest')
link('stairWest', 'stair')
link('northEast', 'stairEast')
link('stairEast', 'stair')
link('stair', 'landing', 'ramp')
link('landing', 'bridge')
export const patrolRoutes = graph.nodes
export const upperRoute = [vec(-4.65, 0, 10.2), vec(-4.65, 0, 7.9), vec(-5, 0, 6.35), vec(-5, 3.2, 2), stations[1]]
export const ductRoute = [vec(19.95, 0, 12), vec(19.95, 0, 8), vec(19.95, 0, 5.3), vec(19.95, 0, .6), vec(16.8, 0, .6), stations[2]]

export type InfiltrationMap = {
  id: string
  name: string
  drop: Vec3
  bankLabel: string
  breaker: Vec3
  breakerLabel: string
  sites: typeof sites
  stations: Vec3[]
  entries: Vec3[]
  spawnYaw: number[]
  fixtures: { point: Vec3; emergency: boolean }[]
  grips: { x: number; z: number; y: number; half: number; depth: number; minY: number; maxY: number }[]
  doors: { id: string; solid: StageBox }[]
  cameras: typeof cameras
  security: typeof security
  landmarks: typeof landmarks
  museum: WorldObject[]
  solids: StageBox[]
  roomName: (point: Vec3) => string
  routes: typeof patrolRoutes
  bots: {
    objectiveOrder: number[]
    patrolOrder?: number[]
    bank: Vec3
    bankGuard: Vec3
    shortcuts: {
      route: Vec3[]
      enters: (point: Vec3, site: string, carrying: boolean, life: number) => boolean
      climb?: (point: Vec3) => boolean
      crouch?: (point: Vec3) => boolean
      door?: number
      commit?: boolean
    }[]
  }
}

export const pelagic: InfiltrationMap = {
  id: 'pelagic-after-hours', name: mapName, drop, bankLabel: 'Admissions', breaker, breakerLabel: 'Cut gallery power', sites, stations, entries, spawnYaw,
  fixtures: pools.map((point, i) => ({ point, emergency: i < 4 })),
  grips: [{ ...pipe, depth: .52, minY: .87, maxY: 2.3 }],
  doors: [{ id: 'admissions-shutter', solid: gates[0] }, { id: 'service-grille', solid: gates[1] }],
  cameras, security, landmarks, museum, solids, roomName, routes: patrolRoutes,
  bots: {
    objectiveOrder: [3, 2, 1, 5, 0, 4],
    bank: vec(drop.x, 0, drop.z - .2),
    bankGuard: vec(-3, 0, 10.4),
    shortcuts: [
      {
        route: [vec(-1.65, 3.2, 2), vec(-1.65, 0, 4.5)], commit: true,
        enters: (p, _, carrying) => carrying && p.y >= 2.7 && p.z > -8,
      },
      {
        route: upperRoute,
        enters: (p, site, carrying) => !carrying && site === 'bridge' && p.x < 0 && p.z > 8,
        climb: (p) => p.y < 3.18 && Math.abs(p.x + 5) < .8 && p.z < 6.9 && p.z > 5.4,
      },
      {
        route: ductRoute, door: 1, commit: true,
        enters: (p, site, carrying, life) => !carrying && site === 'filtration' && p.x > 9 && p.z >= 11 && life % 2 === 1,
        crouch: (p) => p.x > 17.5,
      },
    ],
  },
}

export const defaultInfiltrationMap = serviceAnnex
export function infiltrationMap(id: unknown) {
  return [serviceAnnex, pelagic].find(map => map.id === id)
}
