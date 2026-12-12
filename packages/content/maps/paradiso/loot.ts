import { vec, type Vec3 } from '../../../shared/movement/math'
import type { Patch } from '../../patches/pilot'
import type { LootLayout, LootTrail } from '../arena'
import { railPath } from '../../traversal/network'
import { colosseum, exchange, garden, gorgePath, peak, plaza, ravine, silo, skyIslands, tunnels, type Road } from './island'

/**
 * Paradiso's map loot, derived from the routes so it follows the island as it changes:
 * short patch chains along roads, tunnels and the ravine, crates at shoulders and bridges, and
 * hand-placed equipment and healing sites.
 *
 * Kind biases: Stride and Weight on the low lines, Lift and Turn on climbs and in the sky, Thrust on the long roads,
 * Edge and Drone at crossings. Every trail still mixes in any kind (`fieldLoot.trailFavor`).
 */
export function paradisoLoot({ roads, at, roomWalks }: {
  roads: readonly Road[]
  at: (x: number, z: number, lift?: number) => Vec3
  roomWalks: readonly (readonly Vec3[])[]
}): LootLayout {
  const lift = (point: Vec3, by = 0.6) => vec(point.x, point.y + by, point.z)
  const trails: LootTrail[] = []
  const crates: Vec3[] = []

  /**
   * Two pickups `spacing` apart, repeated every `every` units on a path sampled every 2 units.
   * `side` alternates which shoulder each pair sits on.
   */
  const chains = (name: string, path: readonly Vec3[], favor: readonly Patch[],
    { every, from, spacing = 5, side = 0 }: { every: number; from: number; spacing?: number; side?: number }) => {
    const step = Math.max(1, Math.round(spacing / 2))
    let chain = 0
    for (let start = Math.round(from / 2); start + step < path.length; start += Math.round(every / 2)) {
      const sway = side * (chain++ % 2 ? 1 : -1)
      const points = [start, start + step].map(index => {
        const a = path[Math.max(0, index - 1)], b = path[Math.min(path.length - 1, index + 1)]
        const dx = b.x - a.x, dz = b.z - a.z, size = Math.hypot(dx, dz) || 1
        const point = path[index]
        return lift(vec(point.x - dz / size * sway, point.y, point.z + dx / size * sway))
      })
      trails.push({ name: `${name} ${chain}`, points, favor })
    }
  }
  /** Crates on a path's shoulder, alternating sides, one every `every` units. */
  const shoulders = (path: readonly Vec3[], every: number, offset: number, from = every / 2) => {
    let index = 0
    for (let i = Math.round(from / 2); i < path.length - 1; i += Math.round(every / 2)) {
      const a = path[Math.max(0, i - 1)], b = path[i + 1]
      const dx = b.x - a.x, dz = b.z - a.z, size = Math.hypot(dx, dz) || 1
      const side = index++ % 2 ? offset : -offset
      crates.push(lift(vec(path[i].x - dz / size * side, path[i].y, path[i].z + dx / size * side), 0.8))
    }
  }

  // Roads: the long ones carry Thrust, the climbs Lift and Turn, the low cuts Stride and Weight.
  const roadFavor: Record<string, readonly Patch[]> = {
    'highlands-ridge': ['lift', 'turn'], 'bloom-roof': ['lift', 'turn'], 'east-bank': ['turn', 'thrust'],
    'bloom-concourse': ['stride', 'weight'], 'bowl-west-exit': ['stride', 'weight'],
    runway: ['thrust', 'stride'], 'south-rim': ['thrust', 'stride'], 'west-rim': ['thrust', 'stride'],
  }
  for (const road of roads) {
    const path = road.samples.map(({ x, y, z }) => vec(x, y, z))
    chains(road.id, path, roadFavor[road.id] ?? ['thrust'], { every: 68, from: 16, side: Math.min(2, road.half - 2) })
    shoulders(path, 64, road.half - 1.2)
  }

  // The underground: Stride and Weight through the tunnels, Edge and Drone on the cavern bridges.
  for (const tunnel of tunnels) {
    const path = railPath(tunnel.path, { spacing: 2 })
    const flume = tunnel.id === 'flume'
    chains(tunnel.id, path, flume ? ['stride', 'lift'] : tunnel.region === 'peak' ? ['lift', 'thrust'] : ['stride', 'weight'],
      { every: flume ? 60 : 86, from: 14, spacing: flume ? 6 : 5 })
    if (!flume) shoulders(path, 60, tunnel.half - 2.5, 30)
  }
  for (const [index, walk] of roomWalks.entries()) {
    const path = railPath(walk, { spacing: 2 })
    if (path.length < 6) continue
    const middle = Math.floor(path.length / 2)
    trails.push({ name: 'Bridge ' + index, favor: ['edge', 'drone'],
      points: [path[middle - 2], path[middle + 2]].map(point => lift(point)) })
    crates.push(lift(path[Math.min(path.length - 1, middle + 5)], 0.8))
  }

  // Under the city: the ravine floor from the Peak shoulder to the bowl, then out down the gorge.
  // The floor runs under the Concourse and the Avenue, so it keeps its own heights rather than the roofed surface.
  const ravinePath = railPath(ravine.slice(2).map(({ x, z, floor }) => vec(x, floor, z)), { spacing: 2 })
  chains('Ravine', ravinePath, ['stride', 'weight'], { every: 60, from: 12, side: 3 })
  shoulders(ravinePath, 50, 7)
  const gorge = railPath(gorgePath.map(({ x, z }) => vec(x, 0, z)), { spacing: 2 }).map(({ x, z }) => at(x, z))
  chains('Gorge', gorge, ['stride', 'thrust'], { every: 56, from: 12, side: 2 })
  shoulders(gorge, 48, 5)

  // The bowl: a ring up the banked wall for riding the quarterpipe, and its floor for the brawl.
  const bank = (colosseum.inner + colosseum.wall) / 2
  for (let i = 0; i < 3; i++) {
    const turn = i / 3 * Math.PI * 2 + 0.4
    trails.push({ name: 'Bowl bank ' + i, favor: ['turn', 'edge'], points: [-0.12, 0, 0.12].map(spread => {
      const angle = turn + spread
      return at(colosseum.x + Math.cos(angle) * bank, colosseum.z + Math.sin(angle) * bank, 0.6)
    }) })
  }
  crates.push(at(colosseum.x - 6, colosseum.z + 3, 0.8), at(colosseum.x + 7, colosseum.z - 4, 0.8))

  // Crossings and high places.
  trails.push(
    { name: 'Plaza', favor: ['edge', 'drone'], points: [vec(-4, plaza.y + 0.6, 20), vec(1, plaza.y + 0.6, 19), vec(6, plaza.y + 0.6, 20)] },
    { name: 'Exchange crossing', favor: ['edge', 'drone'],
      points: [-8, -2, 4].map(dx => vec(exchange.x + exchange.width / 2 + dx, exchange.crossing + 0.6, exchange.z)) },
    { name: 'Garden lawn', favor: ['lift', 'turn'],
      points: [-6, 0, 6].map(dz => vec(garden.x + 8, garden.top + 0.6, garden.z + dz)) },
    { name: 'West loft', favor: ['turn', 'lift'], points: [vec(-30, 20.6, -75), vec(-38, 24.6, -84.5)] },
    { name: 'East gallery', favor: ['edge', 'stride'], points: [vec(24, 29.6, -11), vec(24, 29.6, -18)] },
    { name: 'Skyline climb', favor: ['lift', 'turn'], points: [vec(19, 35.6, -54.14), vec(19, 37.6, -60.29)] },
    { name: 'Skyline crossing', favor: ['thrust', 'edge'], points: [vec(-12, 52.34, -77.52), vec(-5, 52.11, -78), vec(2, 51.88, -78.44)] },
    { name: 'Peak summit', favor: ['lift', 'thrust'],
      points: [-5, 0, 5].map(dx => at(peak.x - 12 + dx, peak.z + 12, 0.6)) },
    { name: 'Silo floor', favor: ['lift', 'weight'], points: [-4, 4].map(dx => at(silo.x + dx, silo.z + 4, 0.6)) },
    ...skyIslands.map(({ name, x, z, top }) => ({ name, favor: ['lift', 'turn'] as Patch[],
      points: [-4, 0, 4].map(dx => vec(x + dx, top + 0.6, z + dx * 0.5)) })),
  )
  crates.push(
    vec(-30, 74.8, -77), vec(44, 85.8, -99), vec(24, 59.8, -15), vec(-14, 36.8, 65),
    vec(-12, plaza.y + 0.8, 22), vec(-10, plaza.y + 0.8, 34),
    vec(exchange.x, exchange.lower + 0.8, exchange.z + 6), vec(exchange.x + 6, exchange.roof + 0.8, exchange.z),
    vec(garden.x - 8, garden.top + 0.8, garden.z - 6), at(peak.x - 18, peak.z + 15, 0.8), at(silo.x, silo.z - 5, 0.8),
    ...skyIslands.map(({ x, z, top }) => vec(x - 6, top + 0.8, z - 4)),
  )

  return {
    trails, crates,
    // Each stand suits its rigs: Keel at the head of a banked ground run, Kite on a
    // launch lip with a landing below, Tether by things to hook, Comet on a long approach, Anchor where a pilot can
    // brake into a tight vertical fight.
    rigStands: [
      { position: vec(39, 20.6, -52), rigs: ['keel', 'comet'] },
      { position: vec(-6, 7.6, 79), rigs: ['keel', 'anchor'] },
      { position: vec(21, 51.6, -79), rigs: ['kite'] },
      { position: vec(-97, 36.6, -89), rigs: ['kite', 'tether'] },
      { position: vec(-39, garden.top + 0.6, 14), rigs: ['kite', 'anchor'] },
      { position: vec(-25, 49.6, -42), rigs: ['tether'] },
      { position: vec(114, 1.6, 63), rigs: ['tether', 'anchor'] },
      { position: vec(100, 6.6, -4), rigs: ['comet', 'keel'] },
      { position: vec(-27, 0.6, 159), rigs: ['comet'] },
      { position: vec(colosseum.x, colosseum.floor + 0.6, colosseum.z), rigs: ['anchor', 'keel'] },
      { position: at(silo.x - 6, silo.z, 0.6), rigs: ['anchor', 'kite'] },
    ],
    // Stock the exposed junctions first. Restocks can also draw pilots into the caves.
    abilitySites: [
      { position: vec(1, plaza.y + 0.6, 24), opening: 'dodgeball' },
      { position: at(-104, 70, 0.6), opening: 'twister' },
      { position: at(128, -4, 0.6), opening: 'wheel' },
      { position: at(52, 112, 0.6), opening: 'boombox' },
      { position: at(37, -36, 0.6), opening: 'meteor' },
      { position: at(74, 84, 0.6), opening: 'magnet' },
      { position: vec(-3, exchange.middle + 0.6, 11), opening: 'frostbite' },
      { position: vec(-84, -23.4, -43), opening: 'firebird' },
      { position: vec(-38, -26.4, 78) },
      { position: vec(72, -21.4, -48) },
    ],
    abilityCharges: { wheel: 2 },
    // Step off the main lines to heal. Each pack comes back to the same place.
    healing: {
      amount: 40, restock: 24,
      sites: [vec(-15, 10.6, 33), at(-82, -78, 0.6), at(133, 5, 0.6), at(-10, 86, 0.6)],
    },
  }
}
