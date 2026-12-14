import { vec, type Vec3 } from '../../shared/movement/math'
import { sampleHeightfield } from '../../shared/physics/heightfield'
import type { StageHeightfield } from '../../shared/physics/stage'
import type { FixtureLinks } from './fixtures'
import { footprintDistance, type Footprint } from './landforms'
import type { Move, NavigationNode } from './navigation'

export interface TerrainNavigation {
  field: StageHeightfield
  /** Grid spacing between ground nodes. */
  spacing: number
  /** Rise over run a bot can walk, tan(40°) for ordinary ground. */
  maxGrade: number
  contains(point: Vec3): boolean
  /** Ground covered by walls and legs. Nodes and edges keep out. */
  blockers: readonly Footprint[]
  fixtures: readonly FixtureLinks[]
  /** Extra links between fixture points, given as [fixture, point] pairs. */
  bridges?: readonly [from: [number, number], to: [number, number], move: Move][]
  /** The most a fixture's ground point may differ in height from the grid node it joins. */
  reach?: number
}

const clearance = 0.9
const rampRise = 1.5

/**
 * A walkable grid sampled from the terrain, plus the authored moves of each fixture. Needs no
 * physics: it reads the same heights the collider uses. Run and ramp edges go both ways.
 */
export function terrainNavigation({ field, spacing, maxGrade, contains, blockers, fixtures, bridges = [], reach = 3 }: TerrainNavigation) {
  const ground = (x: number, z: number) => sampleHeightfield(field, x, z)
  const blocked = (x: number, z: number) => blockers.some(footprint => footprintDistance(footprint, x, z) < clearance)
  const step = Math.min(field.size.x / field.cols, field.size.z / field.rows)

  const nodes: NavigationNode[] = []
  const link = (a: number, b: number, move: Move) => {
    const from = nodes[a].position, to = nodes[b].position
    const cost = Math.sqrt((to.x - from.x) ** 2 + (to.y - from.y) ** 2 + (to.z - from.z) ** 2) + (move === 'run' ? 0 : 2)
    nodes[a].edges.push({ to: b, cost, move })
    if (move === 'run' || move === 'ramp') nodes[b].edges.push({ to: a, cost, move })
  }

  // Walk each edge in short steps: every step must stay walkable and clear of fixtures.
  function walkable(from: Vec3, to: Vec3) {
    const dx = to.x - from.x, dz = to.z - from.z
    const span = Math.sqrt(dx * dx + dz * dz)
    const steps = Math.max(1, Math.ceil(span / step))
    let previous = from.y
    for (let s = 1; s <= steps; s++) {
      const x = from.x + dx * s / steps, z = from.z + dz * s / steps
      const y = ground(x, z)
      if (y === undefined || blocked(x, z) || Math.abs(y - previous) > maxGrade * span / steps) return false
      previous = y
    }
    return true
  }

  function gentle(x: number, z: number) {
    const y = ground(x, z)!
    return [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => {
      const other = ground(x + dx * step, z + dz * step)
      return other !== undefined && Math.abs(other - y) <= maxGrade * step
    })
  }

  // Candidate ground points on a regular grid centered on the field, and the walkable pairs among them.
  const half = { x: Math.floor(field.size.x / 2 / spacing), z: Math.floor(field.size.z / 2 / spacing) }
  const points: Vec3[] = []
  const grid = new Map<string, number>()
  for (let i = -half.x; i <= half.x; i++) {
    for (let k = -half.z; k <= half.z; k++) {
      const x = field.center.x + i * spacing, z = field.center.z + k * spacing
      const y = ground(x, z)
      if (y === undefined || !contains(vec(x, y, z)) || blocked(x, z) || !gentle(x, z)) continue
      grid.set(i + ',' + k, points.length)
      points.push(vec(x, y, z))
    }
  }
  const neighbors: number[][] = points.map(() => [])
  for (const [key, index] of grid) {
    const [i, k] = key.split(',').map(Number)
    // Half the neighborhood, so each pair is considered once.
    for (const [di, dk] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
      const other = grid.get((i + di) + ',' + (k + dk))
      if (other === undefined || !walkable(points[index], points[other])) continue
      neighbors[index].push(other)
      neighbors[other].push(index)
    }
  }

  // Keep the largest connected part, and peel dead ends from it: a bot routed into one has to turn back.
  const alive = new Uint8Array(points.length).fill(1)
  const degree = neighbors.map(list => list.length)
  const peel = (index: number) => {
    if (!alive[index] || degree[index] >= 2) return
    alive[index] = 0
    for (const other of neighbors[index]) {
      degree[other]--
      peel(other)
    }
  }
  for (let index = 0; index < points.length; index++) peel(index)
  const component = new Int32Array(points.length).fill(-1)
  const sizes: number[] = []
  for (let start = 0; start < points.length; start++) {
    if (!alive[start] || component[start] >= 0) continue
    const queue = [start]
    component[start] = sizes.length
    for (let head = 0; head < queue.length; head++) {
      for (const other of neighbors[queue[head]]) {
        if (alive[other] && component[other] < 0) {
          component[other] = sizes.length
          queue.push(other)
        }
      }
    }
    sizes.push(queue.length)
  }
  const largest = sizes.indexOf(Math.max(...sizes))
  const kept = new Int32Array(points.length).fill(-1)
  for (let index = 0; index < points.length; index++) {
    if (component[index] !== largest) continue
    kept[index] = nodes.length
    nodes.push({ position: points[index], edges: [] })
  }
  for (let index = 0; index < points.length; index++) {
    if (kept[index] < 0) continue
    for (const other of neighbors[index]) {
      if (other < index || kept[other] < 0) continue
      link(kept[index], kept[other], Math.abs(points[other].y - points[index].y) > rampRise ? 'ramp' : 'run')
    }
  }

  // Fixture waypoints and their authored moves.
  const offsets = fixtures.map(links => {
    const offset = nodes.length
    for (const point of links.points) nodes.push({ position: point, edges: [] })
    for (const [from, to, move] of links.moves) link(offset + from, offset + to, move)
    return offset
  })
  for (const [[fa, pa], [fb, pb], move] of bridges) link(offsets[fa] + pa, offsets[fb] + pb, move)

  // Join each fixture's ground points to the nearest grid nodes they can walk to.
  for (const [f, links] of fixtures.entries()) {
    for (const point of links.ground) joinGround(offsets[f] + point)
  }
  function joinGround(index: number) {
    const position = nodes[index].position
    const nearby: { node: number; distance: number }[] = []
    // A 1.6-cell radius reaches at most two grid steps from the nearest cell.
    const x = Math.round((position.x - field.center.x) / spacing)
    const z = Math.round((position.z - field.center.z) / spacing)
    for (let i = x - 2; i <= x + 2; i++) for (let k = z - 2; k <= z + 2; k++) {
      const candidate = grid.get(i + ',' + k)
      if (candidate === undefined || kept[candidate] < 0) continue
      const node = kept[candidate]
      const other = nodes[node].position
      const distance = Math.sqrt((other.x - position.x) ** 2 + (other.z - position.z) ** 2)
      if (distance < spacing * 1.6) nearby.push({ node, distance })
    }
    nearby.sort((a, b) => a.distance - b.distance || a.node - b.node)
    let joined = 0
    for (const { node } of nearby) {
      const other = nodes[node].position
      if (Math.abs(other.y - position.y) < reach && walkable(position, other)) {
        link(index, node, Math.abs(other.y - position.y) > rampRise ? 'ramp' : 'run')
        if (++joined >= 3) break
      }
    }
  }

  return nodes
}

/** Breadth-first reach from one node, following edges in their direction. */
export function reachable(nodes: readonly NavigationNode[], start: number, skip?: (from: number, edge: number) => boolean) {
  const seen = new Uint8Array(nodes.length)
  const queue = [start]
  seen[start] = 1
  while (queue.length) {
    const current = queue.shift()!
    for (const [edge, { to }] of nodes[current].edges.entries()) {
      if (seen[to] || skip?.(current, edge)) continue
      seen[to] = 1
      queue.push(to)
    }
  }
  return seen
}
