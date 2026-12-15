import { routeGraph } from '../maps/navigation'
import { vec } from '../../shared/movement/math'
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
  hack: 8,
  prime: 3,
  purge: 5,
  steal: 3,
  coolantSmoke: 32,
  gripSpeed: 14,
  dropSpeed: 4,
  recoilRecovery: .06,
  viewThreshold: .35,
  spyViewThreshold: -.2,
  fixtureRadius: 5,
  respawn: 5,
  intermission: 6,
  required: 2,
  reach: 2,
  lives: 6,
  magazine: 15,
  reload: 1.8,
  kick: .028,
  gadgetDelay: 3,
  charges: 2,
  smoke: 10,
  chaff: 7,
  flash: 2,
  trap: 40,
  radius: 4,
  toss: 8,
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
  rifleDelay: .14,
  rifleRange: 54,
  rifleDamage: 34,
  grab: .72,
  turnScale: .78,
  scout: 1.3,
  rearRange: 1.85,
  rearDot: .55,
  hearing: 24,
  lightRadius: 7,
  beam: 24,
  beamAngle: .38,
  darkSight: 5,
  spySight: 32,
  inputTimeout: .35,
}
export const sites = [
  { name: 'A · Reef', point: vec(-21, 1, -4), color: 0x44e3ff },
  { name: 'B · Archive', point: vec(0, 5, -13), color: 0xffb34c },
  { name: 'C · Cooling', point: vec(21, 1, 4), color: 0xd699ff },
]
export const entries = [vec(-10, .03, 20), vec(10, .03, 20), vec(-6, .03, -21), vec(6, .03, -21)]

// Pelagic Museum. Dimensions are full extents, with elevations measured from the quay.
export const museum: WorldObject[] = []
function box(
  region: string,
  x: number,
  bottom: number,
  z: number,
  w: number,
  h: number,
  d: number,
  tone: StageBox['tone'] = 'wall',
  angle = 0,
) {
  const id = region + '-' + museum.length
  const solid: StageBox = {
    center: vec(x, bottom + h / 2, z),
    size: vec(w, h, d),
    tone,
    ...(angle && { rotation: { x: Math.sin(angle / 2), y: 0, z: 0, w: Math.cos(angle / 2) } }),
  }
  museum.push({
    id,
    name: region,
    region,
    pivot: solid.center,
    transform: identity(solid.center),
    visual: { solid, style: 'plain' },
    collisions: [{ id: id + '-body', solid, transform: identity(solid.center), followsVisual: true }],
  })
}
export const drop = vec(0, 1, 17)
export const pools = [
  vec(-10, 3, 15),
  vec(10, 3, 15),
  vec(-6, 3, -18),
  vec(6, 3, -18),
  vec(-18, 3, 4),
  vec(-3, 3, 2),
  vec(20, 3, -7),
  vec(2, 3, 10),
]
export const pipe = { x: -12, z: -6, y: 4, half: 6 }
box('Terrazzo', 0, -1, 0, 62, 1, 50, 'floor')
box('Roof', 0, 7, 0, 62, 1, 50, 'steel')
for (const side of [-1, 1]) {
  box('Shell', 0, 0, side * 24.5, 60, 7, 1)
  box('Shell', 30.5 * side, 0, 0, 1, 7, 50)
  box('Tickets', 5 * side, 0, 16, 7, 4, .6)
  box('Tickets', 10 * side, 2.65, 16, 3, 1.35, .6)
  box('Soffit', side * 17, 3.85, 20, 26, .3, 8, 'deck')
  box('Conservation', side * 21, 0, -16, 10, 7, .6)
  box('Conservation', side * 14, 2.65, -16, 4, 4.35, .6)
  box('Service', side * 20, 3.25, -20.2, 20, .3, 7.6, 'deck')
  box('Duct', side * 28, 1.25, 1, 4, .35, 38, 'oxide')
  for (const z of [-13, -3, 7, 16]) box('Duct', 26.25 * side, 0, z, .5, 1.25, 6, 'steel')
  box('Duct', 26.25 * side, 1.6, 1, .5, 5.4, 38)
}
box('Tickets', 0, 2.5, 16, 3, 1.5, .6)
box('Tank', 0, 0, 9, 6, 4.9, 3, 'steel')
box('Bench', -5, 0, 11, 2.8, .55, .7, 'ledge')
box('Coats', 18, 0, 17, 6, 2.35, 2, 'steel')
box('Coats', 24, 0, 14, 2, 2.35, 3, 'steel')
box('Coats', 19, 0, 12, 14, 7, .6)
box('Lab', 12, 0, 7, 1, 7, 10)
box('Lab', 12, 0, -8, 1, 7, 13)
box('Lab', 12, 2.55, .25, 1, 4.45, 3.5)
box('Tank', 17, 0, -1, 2, 4, 6, 'steel')
box('Pump', 21, 0, -5, 7, 3, 1, 'steel')
box('Pump', 22, 0, 8, 1, 4, 5, 'steel')
box('Pump', 17, 0, 6, 2, 2, 2, 'steel')
box('Manifold', 19, 0, 9, 4, 2.7, 1.1, 'steel')
box('Cooling', 20, 3.65, 6, 12, .35, 9, 'deck')
box('Cooling', 24, 0, 0, 1, 3.65, 4, 'steel')
box('Kelp', -18, 0, 17, 7, 1.1, 1.4, 'ledge')
box('Tank', -20, 0, 10, 10, 5.8, 3, 'steel')
box('Reef', -12, 0, 6, 1, 3.6, 8)
box('Reef', -12, 0, -10.9, 1, 3.6, 7.2)
box('Reef', -12, 0, -3.1, 1, 3.6, 3.2)
box('Reef', -12, 0, -6, 1, 1.25, 2.6, 'ledge')
box('Tank', -21, 0, 2, 5, 6, 4, 'steel')
box('Tank', -17, 0, -1, 2, 3.4, 6, 'steel')
box('Vault', -22, 0, -10, 6, 3.5, 2, 'steel')
box('Vault', -19, 0, -13, 1, 2.4, 4)
box('Blind', -16, 0, 6, 4, 1.45, .65, 'ledge')
box('Overlook', -20, 3.7, -6, 5, .3, 4, 'deck')
box('Blind', -20, 4, -7.85, 5, 1, .3, 'ledge')
box('Pipe', pipe.x, 3.7, pipe.z, 12, .3, .7, 'steel')
box('Tank', -6, 0, 3, 3, 4, 6, 'steel')
box('Shelf', -6, 3.7, -4, 3, .3, 10, 'deck')
box('Plenum', -6, 5.27, -2, 3, .25, 5, 'deck')
box('Archive', 0, 3.5, -13, 20, .5, 9, 'deck')
box('Reading', -6.9, 4, -13.9, 3, 1.08, 1.3, 'steel')
box('Reading', 3.6, 4, -14.8, 1, 2.35, 2, 'steel')
box('Cases', -22, 0, -8.5, 6, 1.28, .75, 'ledge')
box('Cases', -24, 0, -1, 1, 1.35, 3, 'ledge')
box('Archive', 0, 4, -16, 9, 3, 1)
box('Archive', 0, 0, -11, 6, 3.5, 4, 'steel')
box('Tank', 0, 0, -4, 4, 3.5, 2, 'steel')
box('Gallery', 0, 3.5, -6, 4, .5, 5, 'deck')
box('Rail', -1, 4, -8.64, 5, .95, .15, 'ledge')
box('Rail', 9.85, 4, -12, .15, .95, 6, 'ledge')
box('Stair', 6, 1.5, -2.5, 4, .5, Math.hypot(12, 4), 'ramp', Math.atan2(4, 12))
export const gates: StageBox[] = [
  { center: vec(0, 1.25, 16), size: vec(3, 2.5, .32), tone: 'steel' },
  { center: vec(-14, 1.45, 10), size: vec(2, 2.9, .16), tone: 'steel' },
]
export const solids = [...museum.map((o) => collisionSolid(o, o.collisions[0]) as StageBox), ...gates]

// Door centres, clear lanes around the pumps and both ends of the gallery incline.
const graph = routeGraph({
  returnDesk: vec(0, 0, 17.4),
  west: vec(-10, 0, 20),
  east: vec(10, 0, 20),
  split: vec(-10, 0, 13),
  foot: vec(6, 0, 5),
  eastSplit: vec(10, 0, 13),
  landing: vec(6, 4, -10),
  archive: vec(0, 4, -12),
  westGate: vec(-10, 0, 0),
  eastGate: vec(10, 0, 0),
  westDoor: vec(-14, 0, -19),
  eastDoor: vec(14, 0, -19),
  westHall: vec(-14, 0, -6),
  eastHall: vec(14, 0, -8),
  westPort: vec(-14, 0, 0),
  eastPort: vec(14, 0, 0),
  reef: vec(-21, 0, -5),
  cooling: vec(20, 0, 3.5),
  bend: vec(14, 0, 3.5),
  bypass: vec(25.35, 0, -8),
  outlet: vec(25.35, 0, 3),
  northWest: vec(-9, 0, -20),
  northEast: vec(9, 0, -20),
})
const { link } = graph
link('west', 'returnDesk')
link('east', 'returnDesk')
link('west', 'split')
link('east', 'eastSplit')
link('split', 'eastSplit')
link('split', 'westGate')
link('eastSplit', 'eastGate')
link('eastSplit', 'foot')
link('eastGate', 'foot')
link('foot', 'landing', 'ramp')
link('landing', 'archive')
link('northWest', 'northEast')
link('northWest', 'westGate')
link('northEast', 'eastGate')
link('northWest', 'westDoor')
link('northEast', 'eastDoor')
link('westDoor', 'westHall')
link('eastDoor', 'eastHall')
link('westHall', 'reef')
link('westHall', 'westPort')
link('westPort', 'westGate')
link('eastHall', 'eastPort')
link('eastPort', 'eastGate')
link('eastPort', 'bend')
link('bend', 'cooling')
link('eastHall', 'bypass')
link('bypass', 'outlet')
link('outlet', 'cooling')
export const patrolRoutes = graph.nodes
export const upperRoute = [
  vec(-10, 0, 13),
  vec(-10, 0, 7),
  vec(-6, 0, 7),
  vec(-6, 4, 4),
  vec(-6, 4, 1),
  vec(-6, 4, -10),
  vec(0, 4, -12),
]
export const stations = [vec(-21, 0, -5), vec(0, 4, -12), vec(20, 0, 3.5)]
export const ductRoute = [vec(28, 0, 21), vec(28, 0, 2), vec(24, 0, 2), stations[2]]
