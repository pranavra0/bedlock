import type { TargetDefinition } from '../../shared/combat/practice-targets'
import { vec, type Vec3 } from '../../shared/movement/math'
import { sampleHeightfield } from '../../shared/physics/heightfield'
import { stageTemplate, type StageSolid } from '../../shared/physics/stage'
import { heightfield, islandSides } from './architecture'
import type { ArenaMap, Seat } from './arena'
import { bunker, damFace, overpass, shed, slab, tower, type Fixture } from './fixtures'
import {
  berm, crater, dunes, groundGrade, landscape, mound, onPad, relaxSlopes, shelf, shelfFace, trench, yawBasis,
  type Ceiling, type Landscape, type Pad, type Point,
} from './landforms'
import { terrainNavigation } from './terrain-navigation'

/**
 * Everything that shapes Dunes, as plain data. Angles are steps of 1/64 turn, measured from +x
 * toward +z, so every engine places features at the same coordinates. A generator would write
 * these recipes; `buildDunes` turns one into a map.
 */
export interface DunesRecipe {
  seed: number
  /** Width and depth of the square arena. */
  size: number
  /** Heightfield cell. */
  cell: number
  /** The rolling ground: a broad swell and a finer ripple on top of it. */
  dunes: { wavelength: number; amplitude: number; ripple: number }
  /** The central hill and the lattice tower on its top. */
  mound: { radius: number; height: number; tower: number }
  /** The broken ring overpass around the mound. */
  ring: {
    radius: number
    /** Deck top. */
    height: number
    width: number
    /** Evenly spaced gaps in the ring, and how many steps each spans. */
    gaps: number
    gapSteps: number
    /** The ground under the ring is held at or below this, for headroom. */
    channel: number
  }
  /** Tilted on-ramps from the ground up to the ring's outer edge. `pitch` is rise over run. */
  slabs: { at: readonly number[]; pitch: number; width: number }
  /** One feature per quadrant, placed by angle and distance from the center. */
  dam: { at: number; distance: number; half: number; height: number }
  hollow: { at: number; distance: number; radius: number; depth: number; sheds: number }
  crater: { at: number; distance: number; radius: number; depth: number; lip: number }
  trench: { at: number; width: number; depth: number }
  berm: { height: number; width: number }
  /** Seats sit on a ring this far out, between the quadrant features. */
  seats: { distance: number; count: number }
  /** The island's sheer sides drop from the rim to this height. */
  underside: number
}

export const dunesRecipe: DunesRecipe = {
  seed: 7321,
  size: 225,
  cell: 1.5,
  dunes: { wavelength: 18, amplitude: 4.5, ripple: 1.2 },
  mound: { radius: 33, height: 7, tower: 24 },
  ring: { radius: 52.5, height: 10, width: 7, gaps: 2, gapSteps: 6, channel: 1 },
  slabs: { at: [16, 44, 52], pitch: 0.6, width: 6 },
  dam: { at: 8, distance: 75, half: 27, height: 7 },
  hollow: { at: 24, distance: 75, radius: 22.5, depth: 3, sheds: 3 },
  crater: { at: 40, distance: 78, radius: 16.5, depth: 5, lip: 2 },
  trench: { at: 56, width: 9, depth: 4 },
  berm: { height: 6, width: 18 },
  seats: { distance: 93, count: 8 },
  underside: -30,
}

const steps = 64
const floor = -6
const turn = (step: number) => step / steps * Math.PI * 2

/** A point `distance` from the center at a table angle. */
function polar(step: number, distance: number): Point {
  const { cos, sin } = yawBasis(turn(step))
  return { x: distance * cos, z: distance * sin }
}

/** The table yaw whose facing points from a polar angle back toward the center. */
const inward = (step: number) => turn(16 - step)

export function buildDunes(recipe: DunesRecipe = dunesRecipe): ArenaMap {
  const half = recipe.size / 2
  const bounds = { x: half, z: half }
  const { ring } = recipe

  // Ground before any pads: pads and fixtures sample it to find their level.
  const center = { x: 0, z: 0 }
  const circle = Array.from({ length: steps + 1 }, (_, step) => polar(step, ring.radius))
  const ceiling: Ceiling = { path: circle, halfWidth: ring.width / 2 + 2, level: ring.channel, grade: 0.5 }
  const damFoot = polar(recipe.dam.at, recipe.dam.distance)
  const damNormal = polar(recipe.dam.at, 1)
  const hollow = polar(recipe.hollow.at, recipe.hollow.distance)
  const craterCenter = polar(recipe.crater.at, recipe.crater.distance)
  const trenchPath = [polar(recipe.trench.at + 1, 60), polar(recipe.trench.at - 1, 80), polar(recipe.trench.at + 1, 99)]
  const shape: Landscape = {
    base: (() => {
      const swell = dunes(recipe.seed, recipe.dunes.wavelength, recipe.dunes.amplitude)
      const ripple = dunes(recipe.seed + 1, recipe.dunes.wavelength / 2.7, recipe.dunes.ripple)
      return (x: number, z: number) => swell(x, z) + ripple(x, z)
    })(),
    raise: [mound(center, recipe.mound.radius, recipe.mound.height), berm(bounds, 1, recipe.berm.height, recipe.berm.width)],
    carve: [
      crater(hollow, recipe.hollow.radius, recipe.hollow.depth, 1.2, 3),
      crater(craterCenter, recipe.crater.radius, recipe.crater.depth, recipe.crater.lip),
      trench(trenchPath, recipe.trench.width, recipe.trench.depth, 3),
    ],
    ceilings: [ceiling],
    floor,
  }
  const beforeDam = landscape(shape)
  const damLevel = beforeDam(damFoot.x, damFoot.z)
  const plateau = damLevel + recipe.dam.height - 0.05
  shape.terraces = [shelf(damFoot, damNormal, recipe.dam.half, plateau)]
  const natural = landscape(shape)

  // Fixtures, in a fixed order. Each one reads the natural ground for its footing.
  const at = (point: Point, lift = 0) => vec(point.x, natural(point.x, point.z) + lift, point.z)
  const towerFixture = tower(at(center), recipe.mound.tower)

  // Each arc of the ring runs between two gaps, with a control point on every step.
  const arcs: { first: number; points: Vec3[] }[] = []
  const gapEvery = steps / ring.gaps
  for (let gap = 0; gap < ring.gaps; gap++) {
    const first = gap * gapEvery + ring.gapSteps / 2, last = (gap + 1) * gapEvery - ring.gapSteps / 2
    const points: Vec3[] = []
    for (let step = first; step <= last; step++) {
      const { x, z } = polar(step, ring.radius)
      points.push(vec(x, ring.height, z))
    }
    arcs.push({ first, points })
  }

  const deckEdge = ring.radius + ring.width / 2
  const slabs = recipe.slabs.at.map(step => {
    const lip = deckEdge - 0.3
    const footing = polar(step, deckEdge + 8 / recipe.slabs.pitch + 2)
    const level = natural(footing.x, footing.z)
    const rise = ring.height + 0.25 - level
    const length = rise / recipe.slabs.pitch
    const base = polar(step, lip + length)
    const fixture = slab(vec(base.x, level, base.z), length, recipe.slabs.width, rise + 0.3 * recipe.slabs.pitch, inward(step))
    // An on-ramp: bots walk up it onto the deck. A boost up the slab launches over the ring instead.
    const arc = arcs.findIndex(({ first, points }) => step >= first && step < first + points.length)
    return { fixture: { ...fixture, links: { points: fixture.links.points.slice(0, 2), moves: [[0, 1, 'run']] as Fixture['links']['moves'], ground: [0] } },
      deck: [arc, step - arcs[arc].first] as [number, number] }
  })

  // A face looks to the left of its path. Running from +along to -along puts the center there.
  const along = { x: -damNormal.z, z: damNormal.x }
  const damEnd = (side: number) => vec(damFoot.x + along.x * side * recipe.dam.half, damLevel, damFoot.z + along.z * side * recipe.dam.half)
  const dam = damFace([damEnd(1), damEnd(-1)], recipe.dam.height)
  const bunkerAt = { x: damFoot.x + damNormal.x * 10, z: damFoot.z + damNormal.z * 10 }
  const bunkerFixture = bunker(vec(bunkerAt.x, plateau, bunkerAt.z), inward(recipe.dam.at))
  const apron: Pad = {
    footprint: { center: { x: damFoot.x - damNormal.x * 4, z: damFoot.z - damNormal.z * 4 }, half: { x: recipe.dam.half, z: 3.5 }, yaw: inward(recipe.dam.at) },
    height: damLevel, blend: 2,
  }

  const hollowLevel = natural(hollow.x, hollow.z)
  const sheds = Array.from({ length: recipe.hollow.sheds }, (_, index) => {
    const step = recipe.hollow.at + 8 + Math.round(index * steps / recipe.hollow.sheds)
    const offset = polar(step, 11.25)
    return shed(vec(hollow.x + offset.x, hollowLevel, hollow.z + offset.z), inward(step))
  })

  // Seats between the quadrant features, facing in, each on its own flat.
  const seatSteps = Array.from({ length: recipe.seats.count }, (_, index) => 4 + index * steps / recipe.seats.count)
  const seatPads: Pad[] = seatSteps.map(step => {
    const point = polar(step, recipe.seats.distance)
    return { footprint: { center: point, half: { x: 2.5 } }, height: natural(point.x, point.z), blend: 6 }
  })
  const rumbleCenter = polar(16, 30)
  const rumblePad: Pad = { footprint: { center: rumbleCenter, half: { x: 3 } }, height: natural(rumbleCenter.x, rumbleCenter.z), blend: 5 }

  const fixtures = [towerFixture, ...slabs.map(({ fixture }) => fixture), bunkerFixture, ...sheds]
  const pads = [...fixtures.flatMap(fixture => fixture.pads), apron, ...seatPads, rumblePad]
  const field = relaxSlopes(heightfield(vec(), { x: recipe.size, z: recipe.size }, recipe.cell, landscape({ ...shape, pads })), {
    maxGrade: groundGrade, fixed: onPad(pads), exempt: shelfFace(damFoot, damNormal, recipe.dam.half), floor,
  })
  const ground = (x: number, z: number) => sampleHeightfield(field, x, z) ?? floor
  const grounded = (point: Point, lift = 0.018) => vec(point.x, ground(point.x, point.z) + lift, point.z)

  // Legs go under each arc now that the ground is final.
  const rings = arcs.map(({ points }) => overpass(points, ring.width, ground, { openEnd: 'both', legSpacing: 10 }))
  const ringDrops = arcs.map(({ points }) => sideDrops(points, ring.width, ground))

  const solids: StageSolid[] = [
    field,
    ...islandSides(field, recipe.underside, 'cliff'),
    ...towerFixture.solids,
    ...rings.flatMap(arc => arc.solids),
    ...slabs.flatMap(({ fixture }) => fixture.solids),
    ...dam.solids,
    ...bunkerFixture.solids,
    ...sheds.flatMap(fixture => fixture.solids),
  ]

  const seats: Seat[] = seatSteps.map(step => {
    const spawn = grounded(polar(step, recipe.seats.distance))
    return { spawn, yaw: Math.atan2(spawn.x, spawn.z) }
  })
  const rumbleSeats = seatSteps.map(step => {
    const offset = polar(step, 11)
    return { spawn: grounded({ x: rumbleCenter.x + offset.x, z: rumbleCenter.z + offset.z }),
      yaw: Math.atan2(offset.x, offset.z) }
  })
  const supplies = [
    polar(0, 20), polar(32, 20), polar(0, ring.radius), polar(32, ring.radius),
    { x: damFoot.x + damNormal.x * 17, z: damFoot.z + damNormal.z * 17 },
    { x: damFoot.x - damNormal.x * 5, z: damFoot.z - damNormal.z * 5 },
    hollow, craterCenter, trenchPath[1], polar(28, 70),
  ].map(point => grounded(point, 0))

  const navigationFixtures = [...ringDrops, towerFixture.links,
    ...slabs.map(({ fixture }) => fixture.links), bunkerFixture.links, ...sheds.map(fixture => fixture.links)]
  const bridges = slabs.map(({ deck }, index) =>
    [[rings.length + 1 + index, 1], deck, 'run'] as [[number, number], [number, number], 'run'])
  const contains = ({ x, z }: Vec3) => Math.abs(x) < half && Math.abs(z) < half
  const routes = terrainNavigation({
    field, spacing: 6, maxGrade: groundGrade + 0.01, contains,
    blockers: [...fixtures, ...rings].flatMap(fixture => fixture.blockers),
    fixtures: navigationFixtures, bridges,
  })

  const rangeSpawn = grounded(polar(16, 76))
  const practiceTargets: TargetDefinition[] = [
    { id: 'range', position: grounded({ x: 6, z: 67 }, 0) },
    { id: 'bridge', position: vec(polar(13, ring.radius).x, ring.height + 0.2, polar(13, ring.radius).z) },
    { id: 'cover-edge', position: grounded(polar(20, 66), 0) },
    { id: 'crossing', position: grounded(polar(12, 44), 2.4), patrol: { offset: vec(5.2, 0, 0), period: 1.8, airborne: true } },
    { id: 'patrol', position: grounded(polar(20, 42), 0), behavior: 'drone', patrol: { offset: vec(4.2, 0, 0), period: 5.4 } },
  ]

  return {
    id: 'dunes', name: 'Dunes',
    createStage: stageTemplate(solids), solids, bounds, contains,
    seats, supplies,
    rumble: { center: grounded(rumbleCenter), radius: 30, bottom: floor - 4, top: grounded(rumbleCenter).y + 38, seats: rumbleSeats },
    patrol: [polar(0, 20), polar(8, 36), polar(0, ring.radius), { x: damFoot.x - damNormal.x * 5, z: damFoot.z - damNormal.z * 5 }, hollow, craterCenter, trenchPath[1],
      polar(32, ring.radius), polar(40, 36), polar(28, 70)].map(point => grounded(point, 0)),
    failures: [],
    routes: () => routes,
    slopedShortcuts: true,
    practice: {
      spawn: rangeSpawn,
      starts: {
        stationary: { spawn: rangeSpawn, yaw: 0 },
        crossing: { spawn: grounded(polar(12, 45)), yaw: 0 },
        cover: { spawn: grounded(polar(20, 68)), yaw: 0 },
        aerial: { spawn: grounded({ x: 11, z: 0 }, 13), yaw: 0 },
      },
      targets: practiceTargets,
      // Kite on the ring deck at the top of the ramp ahead of the start: a 10 m drop to dive off.
      // Anchor beside the start, in the open by the stationary target. Tether between the dam and the ring,
      // with the deck overhead, the dam face behind and the crossing target beyond. Comet out past the
      // cover target, where the open sand outside the ring runs a long way. Keel beside it, on the same open sand,
      // to run and slide.
      rigs: [
        { rig: 'kite', position: vec(polar(16, ring.radius).x, ring.height + 1, polar(16, ring.radius).z) },
        { rig: 'anchor', position: grounded(polar(14.5, 73), 1) },
        { rig: 'tether', position: grounded(polar(12, 63), 1) },
        { rig: 'comet', position: grounded(polar(19.5, 86), 1) },
        { rig: 'keel', position: grounded(polar(17.5, 80), 1) },
      ],
    },
  }
}

/**
 * Drop points beside a deck: every `every` control points, one on each side, on the ground
 * clear of the deck's edge. Bots step off toward them.
 */
function sideDrops(points: readonly Vec3[], width: number, ground: (x: number, z: number) => number, every = 4) {
  const links: Fixture['links'] = { points: [...points], moves: [], ground: [] }
  for (let i = 1; i < points.length; i++) links.moves.push([i - 1, i, 'run'])
  for (let i = 2; i < points.length - 1; i += every) {
    const ahead = points[i + 1], behind = points[i - 1]
    const dx = ahead.x - behind.x, dz = ahead.z - behind.z
    const span = Math.sqrt(dx * dx + dz * dz)
    for (const side of [-1, 1]) {
      const offset = side * (width / 2 + 2.5)
      const x = points[i].x + dz / span * offset, z = points[i].z - dx / span * offset
      links.moves.push([i, links.points.length, 'drop'])
      links.ground.push(links.points.length)
      links.points.push(vec(x, ground(x, z), z))
    }
  }
  return links
}

let built: ArenaMap | undefined
/** The shipped Dunes, built on first use: about a third of a second of terrain and graph work. */
export const dunesMap = () => built ??= buildDunes()
