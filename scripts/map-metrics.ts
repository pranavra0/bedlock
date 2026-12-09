// Numbers to compare maps before a playtest: `npm run map:metrics -- dunes`.
// The same measures can later score generated recipes.
import RAPIER from '@dimforge/rapier3d-compat'
import { arenaMaps, isMapId, mapIds } from '../packages/content/maps'
import type { NavigationNode } from '../packages/content/maps/navigation'
import { createCombatWorld, disposeCombatWorld } from '../packages/shared/combat/world'
import { flat, length, minus, vec, type Vec3 } from '../packages/shared/movement/math'
import { hasClearPath, stageSurface } from '../packages/shared/physics/stage'

await RAPIER.init()
const id = process.argv[2]
if (!isMapId(id)) {
  console.error(`usage: map-metrics <${mapIds.join('|')}>`)
  process.exit(1)
}
const map = arenaMaps[id]
const world = createCombatWorld(map, { breakable: 'owned' })
const terrain = world.terrain

/** The highest surface under a point, with its normal. Undefined over a void. */
function surface(x: number, z: number) {
  const hit = stageSurface(terrain, vec(x, 80, z), vec(0, -1), 120, true)
  return hit && { y: 80 - hit.timeOfImpact, normal: hit.normal }
}

const percent = (part: number, whole: number) => (whole ? part / whole * 100 : 0).toFixed(1).padStart(5) + '%'
const bar = (part: number, whole: number) => '#'.repeat(Math.round(whole ? part / whole * 40 : 0))
function histogram(title: string, labels: string[], counts: number[]) {
  const total = counts.reduce((sum, count) => sum + count, 0)
  console.log(`\n${title} (${total} samples)`)
  for (const [index, label] of labels.entries()) console.log(`  ${label.padEnd(10)} ${percent(counts[index], total)} ${bar(counts[index], total)}`)
}

// Surface samples on a 1.5 u grid, the top surface only, as a pilot dropped from the sky would find.
const samples: { x: number; y: number; z: number; slope: number }[] = []
for (let x = -map.bounds.x + 0.75; x < map.bounds.x; x += 1.5) {
  for (let z = -map.bounds.z + 0.75; z < map.bounds.z; z += 1.5) {
    const hit = surface(x, z)
    if (hit) samples.push({ x, y: hit.y, z, slope: Math.acos(Math.min(1, Math.abs(hit.normal.y))) * 180 / Math.PI })
  }
}
const slopeEdges = [0, 8, 20, 35, 41, 48.6, 75, 90.1]
histogram('Slope', slopeEdges.slice(1).map((edge, index) => `${slopeEdges[index]}-${Math.floor(edge)}°`),
  slopeEdges.slice(1).map((edge, index) => samples.filter(({ slope }) => slope >= slopeEdges[index] && slope < edge).length))

// Height bands over walkable samples, in 3 u bands.
const walkable = samples.filter(({ slope }) => slope < 48.6)
const low = Math.floor(Math.min(...walkable.map(({ y }) => y)) / 3) * 3
const high = Math.max(...walkable.map(({ y }) => y))
const bands: number[] = []
for (let band = low; band <= high; band += 3) bands.push(band)
histogram('Height bands (walkable)', bands.map(band => `${band}..${band + 3}`),
  bands.map(band => walkable.filter(({ y }) => y >= band && y < band + 3).length))

// Sightlines between 200 seeded grounded points at chest height.
let seed = 0x9e3779b9
const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000)
const standing = walkable.filter(({ x, y, z }) => map.contains(vec(x, y, z)))
const eyes = Array.from({ length: 200 }, () => {
  const { x, y, z } = standing[Math.floor(random() * standing.length)]
  return vec(x, y + 1.4, z)
})
const sightEdges = [0, 15, 30, 50, 80, 120, Infinity]
const pairs = sightEdges.slice(1).map(() => ({ open: 0, total: 0 }))
for (let a = 0; a < eyes.length; a++) {
  for (let b = a + 1; b < eyes.length; b++) {
    const span = length(minus(eyes[a], eyes[b]))
    const bin = sightEdges.findIndex((edge, index) => index > 0 && span < edge) - 1
    pairs[bin].total++
    if (hasClearPath(terrain, eyes[a], eyes[b])) pairs[bin].open++
  }
}
console.log('\nSightlines: share of chest-height pairs that see each other')
for (const [index, { open, total }] of pairs.entries()) {
  console.log(`  ${`${sightEdges[index]}-${sightEdges[index + 1]} u`.padEnd(10)} ${percent(open, total)} of ${total}`)
}
const opened = pairs.reduce((sum, { open }) => sum + open, 0), total = pairs.reduce((sum, bin) => sum + bin.total, 0)
console.log(`  overall    ${percent(opened, total)}`)

// Routes over the bot graph, from each seat to its nearest rival seat and to the center.
const graph = map.routes(world)
// Anchor only on nodes a bot can walk into: a tower top reached by jet has no edge leading to it.
const enterable = new Uint8Array(graph.length)
for (const node of graph) for (const { to } of node.edges) enterable[to] = 1
const anchor = (point: Vec3, climb = 5) => {
  const cost = (candidate: NavigationNode) => length(flat(minus(candidate.position, point))) + Math.abs(candidate.position.y - point.y) * climb
  return graph.reduce((best, node, index) => enterable[index] && (best < 0 || cost(node) < cost(graph[best])) ? index : best, -1)
}

function shortest(from: number, to: number, banned?: Set<string>) {
  const costs = new Float64Array(graph.length).fill(Infinity)
  const parents = new Int32Array(graph.length).fill(-1)
  const done = new Uint8Array(graph.length)
  costs[from] = 0
  for (;;) {
    let current = -1
    for (let index = 0; index < graph.length; index++) if (!done[index] && costs[index] < Infinity && (current < 0 || costs[index] < costs[current])) current = index
    if (current < 0 || current === to) break
    done[current] = 1
    for (const { to: next, cost } of graph[current].edges) {
      if (banned?.has(current + '>' + next) || costs[current] + cost >= costs[next]) continue
      costs[next] = costs[current] + cost
      parents[next] = current
    }
  }
  if (costs[to] === Infinity) return undefined
  const path = [to]
  while (path[0] !== from) path.unshift(parents[path[0]])
  return { cost: costs[to], path }
}

/** How many routes share no edge: each found route bans its edges for the next search, up to three. */
function redundancy(from: number, to: number) {
  const banned = new Set<string>()
  let count = 0
  for (; count < 3; count++) {
    const route = shortest(from, to, banned)
    if (!route) break
    for (let index = 1; index < route.path.length; index++) {
      banned.add(route.path[index - 1] + '>' + route.path[index])
      banned.add(route.path[index] + '>' + route.path[index - 1])
    }
  }
  return count
}

const center = anchor(vec(), 0)
const seats = map.seats.map(({ spawn }) => anchor(spawn))
console.log(`\nRoutes (${graph.length} nodes)`)
console.log('  seat  rival   center  disjoint')
const rivals: number[] = [], centers: number[] = []
for (const [index, seat] of seats.entries()) {
  const rival = Math.min(...seats.filter((_, other) => other !== index).map(other => shortest(seat, other)?.cost ?? Infinity))
  const middle = shortest(seat, center)?.cost ?? Infinity
  rivals.push(rival)
  centers.push(middle)
  console.log(`  ${String(index).padStart(4)}  ${rival.toFixed(0).padStart(5)}  ${middle.toFixed(0).padStart(6)}  ${redundancy(seat, center)}`)
}
const spread = (values: number[]) => `${Math.min(...values).toFixed(0)}–${Math.max(...values).toFixed(0)} (×${(Math.max(...values) / Math.min(...values)).toFixed(2)})`
console.log(`  rival spread ${spread(rivals)}, center spread ${spread(centers)}`)
const seatHeights = map.seats.map(({ spawn }) => spawn.y)
console.log(`  seat heights ${Math.min(...seatHeights).toFixed(1)} to ${Math.max(...seatHeights).toFixed(1)}`)

disposeCombatWorld(world)
