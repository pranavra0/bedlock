import type { TargetDefinition } from '../../shared/combat/practice-targets'
import { vec, type Vec3 } from '../../shared/movement/math'
import { stageTemplate, type StageSolid } from '../../shared/physics/stage'
import { block, deck, ramp, road, terrainGrid, viaduct } from './architecture'
import { routeGraph } from './navigation'
import type { ArenaMap, RigStand } from './arena'
import { fractureMask } from '../../shared/combat/fracture'

import { sluiceFailures } from './failures'
import { salvageDock, salvageGantry, sluiceSalvage } from './salvage'

const edgeX = 62
const edgeZ = 60
export const sluiceBounds = { x: edgeX, z: edgeZ }
const crest = [0, 0, 0, 0, 0, 0]
const channel = [0, 0, -5, -5, 0, 0]
const west = { south: vec(-47, 0, 27), mouth: vec(-47, 8.5, -3),
  rear: vec(-47, 8.5, -23), north: vec(-47, 0, -52) }
const east = { south: vec(48, 0, 25), mouth: vec(48, 8.5, 0),
  rear: vec(48, 8.5, -21), upper: vec(48, 15, -37) }
const gallery = { north: vec(-13, 0, -52), entry: vec(-13, 4.1, -35),
  lip: vec(-13, 4.1, -27), span: vec(-13, 8.5, -17) }
const kicker = { entry: vec(19, 0, 43), knee: vec(19, 2.8, 30), lip: vec(19, 7, 21) }
const catchDeck = { lip: vec(19, 4.1, 5), span: vec(19, 8.5, -7) }

const upperGate = [
  road(east.rear, east.upper, 10),
  deck(48, 15, -41, 14, 8),
  block(48, 6.9, -44, 3.4, 13.8, 3.4, 'facade'),
]

// The tall oxide flank still carries part of the crosshead.
const intakeGantry = [
  block(56.5, 11, -42, 3, 22, 6, 'oxide'),
  block(36, 9.5, -42, 3.5, 21, 5, 'facade'),
  block(46.25, 20.7, -42, 24, 2.2, 5.5, 'steel'),
  block(56.5, 24, -42, 2.2, 4, 5, 'oxide'),
  ramp(vec(38, 21, -42), vec(28, 25, -42), 4.2, 1.6),
]

export const sluiceIntakeSolids: ReadonlySet<StageSolid> = new Set([...upperGate, ...intakeGantry])

export const sluiceSolids: readonly StageSolid[] = [
  ...terrainGrid([-edgeX, -38, -23, 24, 39, edgeX], [-edgeZ, -47, -32, 6, 20, edgeZ],
    [crest, crest, channel, channel, crest, crest], -9),

  // Main transfer span. Piers frame the side banks and leave the channel open.
  ...viaduct(-0.5, 8.5, -12, 81, 10, [-30.5, 34.5], -5).slice(1),
  road(vec(-41, 8.5, -12), vec(-29, 8.5, -12), 10, 1.25),
  road(vec(-4, 8.5, -12), vec(2, 8.5, -12), 10, 1.25),
  road(vec(31, 8.5, -12), vec(40, 8.5, -12), 10, 1.25),
  ...sluiceFailures.map(part => part.intact),
  ...salvageGantry,
  deck(-48, 8.5, -13, 14, 20),
  deck(48, 8.5, -10.5, 16, 21),
  road(west.south, west.mouth, 12),
  road(west.north, west.rear, 12),
  road(east.south, east.mouth, 12),

  ...upperGate,
  // The low switchback feeds the viaduct.
  road(gallery.north, gallery.entry, 10),
  deck(-13, 4.1, -31, 20, 8, 0.8),
  road(gallery.lip, gallery.span, 10),
  block(-21.6, -0.7, -30, 2.1, 8, 3, 'facade'),

  // The failed return chute points over the bowl and frees its outer edges for takeoffs.
  road(kicker.entry, kicker.knee, 11),
  { ...road(kicker.knee, kicker.lip, 11), openEnd: 'end' },
  block(19, 2.5, 22.8, 3.2, 5, 1.8, 'facade'),
  { ...road(catchDeck.lip, catchDeck.span, 17), openEnd: 'start' },
  deck(19, 8.5, -20, 20, 6),

  ...intakeGantry,

  // Intermittent baffles interrupt fire across the waterline and shield perimeter seats.
  block(12, -3.8, -23, 2.4, 2.4, 7, 'ledge'),
  block(-34, 1.7, 33, 11, 3.4, 2.6, 'facade'),
  block(33, 1.3, 41, 2.1, 2.6, 10, 'ledge'),
  block(-26, 2, -52, 2.8, 4, 8, 'facade'),
  block(17, 1.4, -54, 11, 2.8, 2, 'wall'),
  block(57, 1.35, 9, 2.5, 2.7, 6.5, 'wall'),
  block(-57, 1.6, -2, 2.5, 3.2, 8, 'facade'),
]

export const createSluiceStage = stageTemplate(sluiceSolids)

const seat = (x: number, y: number, z: number) => vec(x, y + 0.018, z)
export const sluiceSeats = [
  seat(-9, 0, 39), seat(33, 0, 32), seat(53, 0, 16), seat(53, 0, -53),
  seat(4, 0, -54), seat(-33, 0, -51), seat(-57, 0, -13), seat(-41, 0, 44),
].map(spawn => ({ spawn, yaw: Math.atan2(spawn.x, spawn.z) }))

const rumbleSeats = [
  seat(-11, 0, 39), seat(-6, 0, 32), seat(0, 0, 31), seat(8, 0, 32),
  seat(14, 0, 39), seat(9, 0, 45), seat(2, 0, 47), seat(-6, 0, 46),
].map(spawn => ({ spawn, yaw: Math.atan2(spawn.x - 2, spawn.z - 39) }))

export const sluiceSupplies = [
  vec(3, 0, 44), vec(-32, 0, 24), vec(35, 0, 32), vec(39, 0, -4), vec(-10, 4.1, -30),
  vec(18, 8.5, -12), vec(-8, 8.5, -12), vec(9, -5, 2), vec(-4, -5, -23), vec(47, 15, -37.7),
]

export const sluiceRangeSpawn = seat(4, 0, 38)
export const sluicePracticeStarts = {
  stationary: { spawn: sluiceRangeSpawn, yaw: 0 },
  crossing: { spawn: seat(16, -5, 16), yaw: 0 },
  cover: { spawn: seat(-10, -5, 4), yaw: 0 },
  aerial: { spawn: seat(11, 13, 0), yaw: 0 },
} as const
export const sluiceRangeTargets: TargetDefinition[] = [
  { id: 'range', position: vec(4.3, 0, 30) },
  { id: 'bridge', position: vec(11, 8.5, -8.5) },
  { id: 'cover-edge', position: vec(-14.75, -5, -5) },
  { id: 'crossing', position: vec(16, -2.6, -7),
    patrol: { offset: vec(5.2, 0, 0), period: 1.8, airborne: true } },
  { id: 'patrol', position: vec(16, -5, 2), behavior: 'drone',
    patrol: { offset: vec(4.2, 0, 0), period: 5.4 } },
]

/**
 * Kite at the top of the kicker, to glide out over the bowl. Anchor beside the start, over the bowl's edge.
 * Tether against the kicker's side, with the chute and the viaduct to swing from. Comet on the open south bank.
 * Keel at the south rim, to skate down into the bowl.
 */
export const sluiceRigStands: RigStand[] = [
  { rig: 'kite', position: vec(19, 7, 23.5) },
  { rig: 'anchor', position: vec(-3, 1, 33) },
  { rig: 'tether', position: vec(10, 1, 30) },
  { rig: 'comet', position: vec(-20, 1, 42) },
  { rig: 'keel', position: vec(-8, 1, 24) },
]

const points = {
  south: vec(0, 0, 30), southRim: vec(1, 0, 20.5), southBowl: vec(1, -5, 5.5),
  channel: vec(1, -5, -9), drain: vec(0, -5, 0), northBowl: vec(1, -5, -32), northRim: vec(1, 0, -47.25),
  westSouth: vec(-39.5, 0, 27), westRim: vec(-38.5, 0, 0), westBowl: vec(-22, -5, 0),
  westFlank: vec(-40, 0, -29), westNorth: vec(-39.5, 0, -49),
  westBack: vec(-39.5, 0, -55), westTurn: vec(-47, 0, -55), northTurn: vec(-34, 0, -57.2),
  eastSouth: vec(40, 0, 26), eastRim: vec(39.5, 0, 1.5), eastBowl: vec(23, -5, 1.5),
  toeCrossing: vec(10, 0, 26),
  eastFlank: vec(41, 0, -32), eastNorth: vec(38, 0, -51), northEast: vec(24, 0, -49),
  westFoot: west.south, westDeck: west.mouth, westRear: west.rear, westNorthFoot: west.north,
  westSpan: vec(-45, 8.5, -12), span: vec(0, 8.5, -12), eastSpan: vec(47, 8.5, -12),
  westWreckFoot: vec(-5.5, -5, -9), westWreckCrest: vec(-11.5, -0.3, -9),
  eastWreckApproach: vec(7.5, -5, -5), eastWreckFoot: vec(7.5, -5, -11), eastWreckCrest: vec(21.5, -0.3, -11),
  salvageDock, salvageNose: vec(0, 0, 5.2), salvageFlank: vec(4.8, -5, 5.2),
  spillEdge: vec(0, 8.5, -7.3),
  eastFoot: east.south, eastDeck: east.mouth, eastRear: east.rear,
  upper: east.upper, gate: vec(46, 15, -40),
  filterTurn: vec(-13, 0, -57), filterFoot: gallery.north,
  filterEntry: gallery.entry, filterLip: gallery.lip, filterSpan: gallery.span,
  launchTurn: vec(9, 0, 47), launchQueue: vec(19, 0, 47),
  launchFoot: kicker.entry, launchKnee: kicker.knee, launchLip: kicker.lip,
  catchLip: catchDeck.lip, catchSpan: catchDeck.span,
}
export const sluicePatrol = [points.south, points.channel, points.northBowl, points.westRim,
  points.eastRim, points.northRim, points.span, points.eastSpan, points.filterLip, points.gate]

function navigationFor(mask: number) {
  const { nodes, link } = routeGraph(points)
  link('south', 'southRim'); link('southRim', 'southBowl', 'ramp')
  link('southBowl', 'drain'); link('drain', 'channel'); link('channel', 'northBowl'); link('northBowl', 'northRim', 'ramp')
  link('southRim', 'westSouth'); link('southRim', 'toeCrossing'); link('toeCrossing', 'eastSouth')
  link('westSouth', 'westRim'); link('westRim', 'westFlank'); link('westFlank', 'westNorth')
  link('eastSouth', 'eastRim'); link('eastRim', 'eastFlank'); link('eastFlank', 'eastNorth')
  link('westRim', 'westBowl', 'ramp'); link('westBowl', 'channel')
  link('eastRim', 'eastBowl', 'ramp'); link('eastBowl', 'southBowl')
  link('westNorth', 'northTurn'); link('northTurn', 'filterTurn'); link('filterTurn', 'filterFoot')
  link('filterTurn', 'northRim')
  link('northRim', 'northEast'); link('northEast', 'eastNorth')
  link('westSouth', 'westFoot'); link('westNorth', 'westBack'); link('westBack', 'westTurn'); link('westTurn', 'westNorthFoot')
  link('westFoot', 'westDeck', 'ramp'); link('westNorthFoot', 'westRear', 'ramp')
  link('westDeck', 'westSpan'); link('westRear', 'westSpan')
  link('eastSpan', 'eastDeck'); link('eastSpan', 'eastRear')
  link('eastSouth', 'eastFoot'); link('eastFoot', 'eastDeck', 'ramp')
  link('eastRear', 'upper', 'ramp'); link('upper', 'gate'); link('gate', 'eastNorth', 'drop')
  link('filterFoot', 'filterEntry', 'ramp'); link('filterEntry', 'filterLip')
  link('filterLip', 'filterSpan', 'ramp'); link('filterSpan', 'span')
  link('filterLip', 'northBowl', 'drop'); link('span', 'spillEdge'); link('spillEdge', 'drain', 'drop')
  link('south', 'launchTurn'); link('launchTurn', 'launchQueue'); link('launchQueue', 'launchFoot')
  link('launchFoot', 'launchKnee', 'ramp'); link('launchKnee', 'launchLip', 'ramp')
  link('launchLip', 'catchLip', 'launch'); link('catchLip', 'catchSpan', 'ramp')

  if (mask & 1) {
    link('channel', 'westWreckFoot'); link('westWreckFoot', 'westWreckCrest', 'ramp')
    link('westWreckFoot', 'northBowl')
  } else link('westSpan', 'span')
  if (mask & 2) {
    link('channel', 'eastWreckFoot'); link('eastWreckFoot', 'eastWreckCrest', 'ramp')
    link('eastBowl', 'eastWreckApproach'); link('eastWreckApproach', 'eastWreckFoot')
  } else {
    link('span', 'eastSpan'); link('catchSpan', 'span'); link('catchSpan', 'eastSpan')
  }
  if (mask & 4) {
    link('southRim', 'salvageDock'); link('salvageDock', 'salvageNose')
    link('salvageNose', 'salvageFlank', 'drop'); link('salvageFlank', 'southBowl')
  }
  return nodes
}

export const sluiceRouteVariants = Array.from({ length: 8 }, (_, mask) => navigationFor(mask))
export const sluiceNavigation = sluiceRouteVariants[0]

export const sluiceContains = ({ x, z }: Vec3) => Math.abs(x) < edgeX && Math.abs(z) < edgeZ

export const sluiceMap: ArenaMap = {
  id: 'sluice', name: 'Sluice',
  createStage: createSluiceStage, solids: sluiceSolids, bounds: sluiceBounds, contains: sluiceContains,
  seats: sluiceSeats, rumble: { center: vec(2, 0, 39), radius: 20, bottom: -8, top: 26, seats: rumbleSeats },
  supplies: sluiceSupplies, patrol: sluicePatrol,
  failures: sluiceFailures, salvage: sluiceSalvage,
  routes: world => sluiceRouteVariants[(fractureMask(world) & 3) | (world.salvage?.pose.phase === 'docked' ? 4 : 0)],
  practice: { spawn: sluiceRangeSpawn, starts: sluicePracticeStarts, targets: sluiceRangeTargets, rigs: sluiceRigStands },
}
