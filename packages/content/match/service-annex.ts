import { routeGraph } from '../maps/navigation'
import { collisionSolid, identity, type WorldObject } from '../maps/world-document'
import { vec, type Vec3 } from '../../shared/movement/math'
import type { StageBox } from '../../shared/physics/stage'
import type { InfiltrationMap } from './spies'

const objects: WorldObject[] = []
function block(id: string, region: string, position: Vec3, size: Vec3, tone: StageBox['tone'] = 'wall', pitch = 0) {
  const center = vec(position.x, position.y + size.y / 2, position.z)
  const solid: StageBox = { center, size, tone }
  if (pitch) solid.rotation = { x: Math.sin(pitch / 2), y: 0, z: 0, w: Math.cos(pitch / 2) }
  objects.push({
    id, name: region, region, pivot: center, transform: identity(center),
    visual: { solid, style: 'plain' },
    collisions: [{ id: id + '-body', solid, transform: identity(center), followsVisual: true }],
  })
}

const wall = (id: string, x: number, z: number, width: number, depth: number, height = 6.9) =>
  block(id, 'Bulkhead', vec(x, 0, z), vec(width, height, depth))
const cover = (id: string, region: string, x: number, z: number, width: number, depth: number, height: number) =>
  block(id, region, vec(x, 0, z), vec(width, height, depth), height > 2 ? 'steel' : 'ledge')

block('foundation', 'Terrazzo', vec(0, -1, 0), vec(64, 1, 42), 'floor')
block('ceiling', 'Roof', vec(0, 6.9, 0), vec(64, .65, 42), 'steel')
wall('outer-north', 0, -20.75, 64, .5)
wall('outer-south', 0, 20.75, 64, .5)
// Three crossovers per flank. Only spies can slip beneath the south sorting belts.
for (const side of [-1, 1]) {
  const x = side * 21.75
  wall('perimeter' + side, side * 31.75, 0, .5, 42)
  wall('divider-north' + side, x, -18.5, .5, 4)
  wall('divider-mid' + side, x, -6, .5, 13)
  wall('divider-lip' + side, x, 2, .5, 3, 3.2)
  wall('divider-post' + side, x, 5, .5, 3)
  wall('divider-end' + side, x, 12, .5, 5)
  block('sorter' + side, 'Duct', vec(x, 1.22, 16), vec(3, 2.8, 3), 'oxide')
  wall('divider-tail' + side, x, 19, .5, 3)
  cover('intake' + side, side < 0 ? 'Tank' : 'Pump', side * 26, -8, 4, 5, 3.2)
  cover('belt' + side, 'Cases', side * 27, 4, 4, 2, 1.12)
  cover('sort' + side, 'Manifold', side * 25, 12, 3, 3, 2.7)
  block('catwalk' + side, 'Deck', vec(side * 26, 2.94, -1), vec(3, .26, 9), 'deck')
  block('bridge' + side, 'Deck', vec(side * 23, 2.94, 2), vec(3, .26, 3), 'deck')
  block('hatch' + side, 'Bulkhead', vec(x, 5.6, 2), vec(.5, 1.3, 3))
}
// Dispatch has two screened entrances and a shared drop point behind the mail island.
wall('dispatch-west-end', -20.5, 11, 2.5, .5)
wall('dispatch-left', -7.65, 11, 11.9, .5)
wall('dispatch-right', 8.1, 11, 12.8, .5)
wall('dispatch-east-end', 20.5, 11, 2.5, .5)
block('shutter-header', 'Bulkhead', vec(0, 2.6, 11), vec(3.4, 4.3, .5))
cover('mail-island', 'Cases', 0, 14.65, 6.5, 1.45, 2.6)
for (const side of [-1, 1]) cover('sorting-drum' + side, 'Cases', side * 6.8, 19.45, 2.3, 2.1, 2.55)
cover('dispatch-counter', 'Cases', 0, 19.2, 3.6, .8, .88)
cover('west-dispatch-screen', 'Cases', -10.8, 15.7, 4, 1.2, 2.25)
cover('east-dispatch-screen', 'Cases', 11.4, 16.2, 4.2, 1.25, 2.3)

// Offset entrances force a turn through the relay rather than lining up the flanks.
wall('relay-west-north', -6.1, -8, .45, 6, 3.35)
wall('relay-west-south', -6.1, 3.5, .45, 9, 3.35)
wall('relay-east-north', 6.1, -5.75, .45, 10.5, 3.35)
wall('relay-east-south', 6.1, 6.15, .45, 3.7, 3.35)
wall('relay-back', 0, -11, 12.65, .45)
wall('relay-front-left', -4.1, 8, 4.4, .45, 3.35)
wall('relay-front-right', 4.1, 8, 4.4, .45, 3.35)
wall('relay-baffle', 0, -1.8, 1, 7.5, 3.35)
cover('relay-cabinets', 'Manifold', -3.3, -6.5, 2.2, 2.7, 2.25)
cover('relay-switchboard', 'Cases', 2.8, -2.25, 3.3, 1.2, 1.27)

// The wet wing and workshops each have a loop around cover and a northern return.
wall('wet-partition-outer', -19.6, -6, 4.2, .5, 4.1)
wall('wet-partition-inner', -10.1, -6, 7.8, .5, 2.6)
cover('wet-tank', 'Tank', -14.55, 3.0, 5.4, 3.3, 3)
cover('wet-outfeed', 'Pump', -18.7, -2.3, 2.5, 1.55, 1.7)
cover('cold-tank', 'Tank', -18.5, -14.1, 3.2, 3.7, 2.8)
cover('cold-partition', 'Cases', -13.9, -9.45, 2, 2.4, 2.45)
cover('fabrication-island', 'Manifold', 13.15, 2.6, 4.0, 3.4, 2.45)
cover('pump-divider', 'Pump', 13.15, -4.5, 5.3, 2.5, 3.75)
cover('pump-cases', 'Cases', 13.7, -12.5, 3.4, 1.9, 2.45)
wall('north-screen-west', -6.1, -16.4, 5, .45, 3.1)
wall('north-screen-east', 5.3, -13.9, 4.8, .45, 3.4)

// An enclosed upper control gallery spans two ramps with opposite approaches.
const deck = 3.35
block('control-deck', 'Deck', vec(0, deck - .35, -3), vec(24, .35, 6), 'deck')
block('control-north-center', 'Bulkhead', vec(0, deck, -6.08), vec(16.6, 3.55, .35))
block('control-north-east', 'Bulkhead', vec(10, deck, -6.08), vec(4, 3.55, .35))
block('control-south-center', 'Bulkhead', vec(0, deck, .08), vec(14.5, 3.55, .35))
block('control-south-west', 'Rail', vec(-10.55, deck, .08), vec(2.9, .7, .15), 'ledge')
block('control-west-rail', 'Rail', vec(-11.94, deck, -3), vec(.15, .7, 5.9), 'ledge')
block('control-east-rail', 'Rail', vec(11.94, deck, -3), vec(.15, .7, 5.9), 'ledge')
block('control-console-cover', 'Cases', vec(.95, deck, -3.9), vec(2.4, 1.8, 3.2), 'steel')
block('control-upper-cabinet', 'Cases', vec(-4.8, deck, -1.0), vec(3.1, 1.6, 1.3), 'steel')
const rampDepth = 8.8
function ramp(id: string, x: number, z: number, pitchSign: number) {
  const pitch = pitchSign * Math.atan2(deck, rampDepth)
  block(id, 'Ramp', vec(x, deck / 2 - .18 - .18 * Math.cos(pitch), z), vec(3.2, .36, Math.hypot(rampDepth, deck)), 'ramp', pitch)
}
ramp('cold-ramp', -10.15, -10.4, -1)
ramp('workshop-ramp', 9.75, 4.4, 1)
block('upper-step-low', 'Cases', vec(-8.15, 0, 1.95), vec(1.65, .9, 1.6), 'ledge')
block('upper-step-high', 'Cases', vec(-8.15, 0, .9), vec(1.6, 1.96, 1.45), 'ledge')

// A low cable chase has three openings. The grille separates its two halves.
block('duct-roof', 'Duct', vec(20, 1.22, -.8), vec(3.45, .32, 17), 'oxide')
block('duct-screen-upper', 'Duct', vec(18.25, 1.43, -.8), vec(.4, 4, 17))
wall('duct-screen-south', 18.25, 5.0, .4, 5.4, 1.23)
wall('duct-screen-mid', 18.25, -.8, .4, 3.8, 1.23)
wall('duct-screen-north', 18.25, -6.2, .4, 5.2, 1.23)

const doors: InfiltrationMap['doors'] = [
  { id: 'dispatch-shutter', solid: { center: vec(0, 1.3, 11), size: vec(3.4, 2.6, .34), tone: 'steel' } },
  { id: 'cable-grille', solid: { center: vec(20, .61, -.35), size: vec(3.45, 1.22, .22), tone: 'steel' } },
]
const stations = [vec(-29.6, 0, -1), vec(29.6, 0, -1), vec(-17.8, 0, -10.55),
  vec(17.65, 0, -9.75), vec(-3.35, deck, -3.35), vec(3.7, 0, 4.9)]
const drop = vec(0, 1, 18.25)
const breaker = vec(2.9, 1.28, -1.52)
const entries = [vec(-15.8, .03, 18.15), vec(16, .03, 18.15), vec(-16.25, .03, -17.3), vec(15.9, .03, -17.3)]

const graph = routeGraph({
  reef: stations[0], turbine: stations[1],
  reefIn: vec(-23, 0, 8), reefTurn: vec(-30, 0, 8), reefBack: vec(-30, 0, -14.5), reefDoor: vec(-20.9, 0, -14.5),
  turbineIn: vec(23, 0, 8), turbineTurn: vec(30, 0, 8), turbineBack: vec(30, 0, -14.5), turbineDoor: vec(20, 0, -14.5),
  westBend: vec(-20.9, 0, -17.3), eastBend: vec(20, 0, -17.3),
  bank: vec(0, 0, 18.1), bankWest: vec(-4.6, 0, 17.4), bankEast: vec(4.6, 0, 17.4),
  westSpawn: entries[0], eastSpawn: entries[1], coldSpawn: entries[2], pumpSpawn: entries[3],
  westEntry: vec(-16.5, 0, 10.8), eastEntry: vec(16.4, 0, 10.8),
  westThreshold: vec(-16.5, 0, 12.25), eastThreshold: vec(16.4, 0, 12.25),
  dispatchWest: vec(-4.7, 0, 12.55), dispatchMiddle: vec(0, 0, 12.55), dispatchEast: vec(4.7, 0, 12.55),
  relaySouth: vec(0, 0, 7.1), relayDisk: stations[5], relayEast: vec(6.8, 0, 2.0), relayInnerEast: vec(2.4, 0, 2.65),
  relayWest: vec(-7.3, 0, -3.1), relayInnerWest: vec(-3.6, 0, -3.1), relayWestBend: vec(-2.0, 0, 3.2),
  wetSouth: vec(-18, 0, 6.1), wetLab: vec(-18, 0, 2.85), wetTankEnd: vec(-18, 0, .55), wetCorner: vec(-16.9, 0, -.45),
  wetMid: vec(-16, 0, -3.65), coldDoor: vec(-16, 0, -6.2), coldLab: stations[2],
  coldMouth: vec(-16.1, 0, -11.3), coldEast: vec(-15.8, 0, -14.2), coldLane: vec(-12.4, 0, -15.75),
  wetInnerSouth: vec(-10.65, 0, 5.8), wetInner: vec(-10.65, 0, -.9), wetInnerNorth: vec(-10.8, 0, -3.15),
  fab: vec(16.15, 0, 6.6), fabOuter: vec(16.95, 0, 3.3), pumpOuter: vec(17.1, 0, -3.4), pump: stations[3],
  fabInner: vec(8.1, 0, 2.35), pumpInner: vec(8.05, 0, -4.4), pumpBend: vec(8.2, 0, -8.8),
  pumpRear: vec(17.6, 0, -14.4), northEast: vec(9.8, 0, -16), northMiddle: vec(0, 0, -18.3), northWest: vec(-10.15, 0, -18.3),
  coldRamp: vec(-10.15, .03, -14.78), coldLanding: vec(-10.15, deck, -5.83),
  fabRamp: vec(9.75, .03, 8.78), fabLanding: vec(9.75, deck, -.2),
  upperWest: vec(-9.85, deck, -3.25), control: stations[4], upperTurnWest: vec(-.8, deck, -1.63),
  upperTurnEast: vec(3.45, deck, -1.63), upperEast: vec(8.9, deck, -2.15),
  coldRampNorth: vec(-10.15, 0, -16.1), eastRampSouth: vec(9.75, 0, 9.65),
})
type Node = Parameters<typeof graph.link>[0]
function chain(...nodes: Node[]) {
  for (let i = 1; i < nodes.length; i++) graph.link(nodes[i - 1], nodes[i])
}
chain('westEntry', 'reefIn', 'reefTurn', 'reef', 'reefBack', 'reefDoor', 'westBend', 'coldSpawn')
chain('eastEntry', 'turbineIn', 'turbineTurn', 'turbine', 'turbineBack', 'turbineDoor', 'eastBend', 'pumpSpawn')
chain('westSpawn', 'westEntry', 'wetSouth', 'wetLab', 'wetTankEnd', 'wetCorner', 'wetMid', 'coldDoor', 'coldLab', 'coldMouth', 'coldEast', 'coldSpawn')
chain('westSpawn', 'bankWest', 'bank', 'bankEast', 'eastSpawn', 'eastEntry', 'fab', 'fabOuter', 'pumpOuter', 'pump', 'pumpRear', 'pumpSpawn')
chain('westEntry', 'westThreshold', 'dispatchWest', 'bankWest')
chain('eastEntry', 'eastThreshold', 'dispatchEast', 'bankEast')
chain('dispatchWest', 'dispatchMiddle', 'dispatchEast')
chain('wetSouth', 'wetInnerSouth', 'wetInner', 'wetInnerNorth', 'wetMid')
chain('wetInnerNorth', 'relayWest', 'relayInnerWest', 'relayWestBend', 'relaySouth', 'relayDisk', 'relayInnerEast', 'relayEast', 'fabInner')
chain('fabInner', 'pumpInner', 'pumpBend', 'pump')
chain('pumpBend', 'northEast', 'pumpRear')
chain('coldEast', 'coldLane', 'coldRampNorth', 'northWest', 'northMiddle', 'northEast', 'pumpSpawn')
chain('coldRampNorth', 'coldRamp')
chain('fab', 'eastRampSouth', 'fabRamp')
chain('coldLanding', 'upperWest', 'control', 'upperTurnWest', 'upperTurnEast', 'upperEast', 'fabLanding')
graph.link('coldRamp', 'coldLanding', 'ramp')
graph.link('fabRamp', 'fabLanding', 'ramp')

const siteNames = ['Reef Vault', 'Turbine Hall', 'Cold Store', 'Pump Room', 'Upper Control', 'Relay']
function roomName(p: Vec3) {
  if (Math.abs(p.x) > 21.75) return p.x < 0 ? 'Reef Vault' : 'Turbine Hall'
  if (p.z > 11) return 'Dispatch'
  if (p.y > 2.85 && Math.abs(p.x) < 12 && p.z > -6.3 && p.z < .3) return 'Upper Control'
  if (p.x > 18.45 && p.z > -9.5 && p.z < 7.9 && p.y < 1.2) return 'Cable Chase'
  if (p.z < -15.5) return 'North Service'
  if (Math.abs(p.x) < 6.1 && p.z > -11 && p.z < 8) return 'Relay'
  if (p.x < 0) return p.z < -6 ? 'Cold Store' : 'Wet Lab'
  return p.z < -3.25 ? 'Pump Room' : 'Fabrication'
}

export const serviceAnnex: InfiltrationMap = {
  id: 'pelagic-service-annex', name: 'Pelagic Service Annex',
  drop, breaker, bankLabel: 'Dispatch', breakerLabel: 'Cut relay power', entries, spawnYaw: [-.03, .04, Math.PI, Math.PI],
  stations, sites: stations.map((p, i) => ({
    id: ['reef-vault', 'turbine-hall', 'cold-store', 'pump-room', 'upper-control', 'relay'][i],
    name: siteNames[i], point: vec(p.x, p.y + .85, p.z),
    color: [0x74d9b8, 0xffbd91, 0x92bce5, 0x73c6b9, 0xc5afff, 0xffbf71][i],
  })),
  fixtures: [
    vec(-16, 3.25, 14.7), vec(15.4, 3.25, 14.7), vec(-13.3, 3.85, -17.1), vec(13.4, 4.4, -16.3),
    vec(-17.8, 3.6, 1.0), vec(-15.7, 3.65, -10.75), vec(16.6, 3.6, -7.7), vec(15.9, 3.45, 5.6),
    vec(-3.8, 6.0, -3.1), vec(5.5, 6.0, -2.7), vec(3.8, 2.9, 3.4), vec(-3.0, 2.9, -3.6),
    vec(-29.6, 3.7, -2), vec(29.6, 3.7, -2), vec(-24, 4, 8), vec(24, 4, 8),
  ].map((point, i) => ({ point, emergency: i < 4 })),
  grips: [],
  doors,
  cameras: [
    { id: '01-dispatch', point: vec(-7.0, 3.2, 16.9), yaw: -1.36, pitch: -.32 },
    { id: '02-wet-lab', point: vec(-20.9, 3.25, -5.4), yaw: -2.4, pitch: -.33 },
    { id: '03-pumps', point: vec(17.8, 3.5, -12.0), yaw: 3, pitch: -.46 },
    { id: '04-control', point: vec(9.5, 6.15, -5.5), yaw: 1.95, pitch: -.34 },
  ],
  security: [
    { id: '01-wet-partition', point: vec(-17.45, 1.18, -6.05), end: vec(-14.1, 1.18, -6.05), yaw: -Math.PI / 2 },
    { id: '02-relay-east', point: vec(6.13, 1.18, -.3), end: vec(6.13, 1.18, 4.2), yaw: Math.PI },
  ],
  landmarks: [
    { label: 'Reef Vault', point: vec(-26, 2.4, -5.46), yaw: 0 },
    { label: 'Turbine Hall', point: vec(26, 2.4, -5.46), yaw: 0 },
    { label: 'Reef Vault', point: vec(-20.5, 2.1, 14.47), yaw: Math.PI },
    { label: 'Turbine Hall', point: vec(20.5, 2.1, 14.47), yaw: Math.PI },
    { label: 'Dispatch · Disk return', point: vec(0, 2.6, 20.47), yaw: Math.PI },
    { label: 'Wet Lab', point: vec(-13.1, 2.42, 10.73), yaw: Math.PI },
    { label: 'Fabrication', point: vec(13.8, 2.42, 10.73), yaw: Math.PI },
    { label: 'Cold Store', point: vec(-12.4, 2.06, -5.73), yaw: 0 },
    { label: 'Pump Room', point: vec(13.1, 2.55, -11.52), yaw: 0 },
    { label: 'Upper Control', point: vec(-4.4, 5.1, -.105), yaw: Math.PI },
    { label: 'Relay', point: vec(-4.0, 2.3, 8.24), yaw: 0 },
  ],
  museum: objects, solids: [...objects.map(object => collisionSolid(object, object.collisions[0]) as StageBox),
    ...doors.map(door => door.solid)],
  roomName, routes: graph.nodes,
  bots: {
    objectiveOrder: [0, 1, 5, 4, 2, 3],
    patrolOrder: [2, 3, 0, 1, 4, 5],
    bank: vec(0, 0, 18.1), bankGuard: vec(0, 0, 12.55),
    shortcuts: [
      {
        route: [vec(20.0, 0, 9.2), vec(20, 0, 6.4), vec(20, 0, .9), vec(20, 0, -2.0),
          vec(20, 0, -7.8), vec(20, 0, -10.1), stations[3]],
        enters: (p, site, carrying) => !carrying && site === 'pump-room' && p.x > 13 && p.z > 8.5,
        crouch: (p) => p.x > 18.7, door: 1, commit: true,
      },
    ],
  },
}
