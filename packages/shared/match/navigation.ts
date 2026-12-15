import { hasClearPath } from '../physics/stage'
import { inHole, type TerrainHole } from '../physics/holes'
import type { Pilot } from '../combat/combatant'
import { arenaMap } from '../combat/world'
import type { Move, NavigationNode } from '../../content/maps/navigation'
import { flat, length, minus, plus, vec, type Vec3 } from '../movement/math'

export interface RouteStep { position: Vec3; move: Move }

const distance = (a: Vec3, b: Vec3) => length(minus(a, b))
const footLine = vec(0, 0.6)

/** tan(35°): the steepest straight shortcut a bot takes on a map with rolling ground. */
const shortcutGrade = 0.7

export function hasFloor(arena: Pick<Pilot, 'world'>, position: Vec3, depth = 0.85) {
  return !hasClearPath(arena.world.terrain, plus(position, vec(0, 0.35)), plus(position, vec(0, -depth)))
}

/**
 * A straight walk with clear chest and shin rays and floor under every step. Most maps allow
 * 0.5 of rise. A map with `slopedShortcuts` allows a 35° grade, and its floor may sag a little
 * below the straight line, as it does across a gentle hollow.
 */
export function clearWalk(arena: Pick<Pilot, 'world'>, from: Vec3, to: Vec3) {
  const delta = minus(to, from)
  const sloped = arena.world.map?.slopedShortcuts === true
  if (Math.abs(delta.y) > (sloped ? Math.max(0.5, length(flat(delta)) * shortcutGrade) : 0.5)) return false
  const side = vec(delta.z, 0, -delta.x)
  const width = length(side)
  if (width < 0.05) return true
  // This shortcut also needs floor support, since a clear chest ray can span a pit.
  if (!hasClearPath(arena.world.terrain, plus(from, footLine), plus(to, footLine))) return false
  for (const sign of [-1, 1]) {
    const offset = vec(side.x * sign * 0.35 / width, 0.15, side.z * sign * 0.35 / width)
    if (!hasClearPath(arena.world.terrain, plus(from, offset), plus(to, offset))) return false
  }
  for (let i = 0.75; i < width; i += 1.5) {
    const p = vec(from.x + delta.x * i / width, from.y + delta.y * i / width, from.z + delta.z * i / width)
    if (!hasFloor(arena, p, sloped ? 1.3 : 0.85)) return false
  }
  return true
}

const holedGraphs = new WeakMap<readonly NavigationNode[], { key: string; nodes: readonly NavigationNode[] }>()

/**
 * The route graph with every edge that starts, ends or passes over a burned shaft cut out. Node indices stay
 * put; a node in a hole is left without edges. The result is stable while the holes are.
 */
export function holedRoutes(nodes: readonly NavigationNode[], holes: readonly TerrainHole[]) {
  if (!holes.length) return nodes
  const key = holes.map(hole => `${hole.x},${hole.z},${hole.radius}`).join('|')
  const cached = holedGraphs.get(nodes)
  if (cached?.key === key) return cached.nodes
  const swallowed = nodes.map(node => inHole(holes, node.position, 1.5))
  const crosses = (a: Vec3, b: Vec3) => holes.some(hole => {
    const dx = b.x - a.x, dz = b.z - a.z
    const span = dx * dx + dz * dz
    const t = span > 0 ? Math.max(0, Math.min(1, ((hole.x - a.x) * dx + (hole.z - a.z) * dz) / span)) : 0
    return Math.hypot(a.x + dx * t - hole.x, a.z + dz * t - hole.z) < hole.radius + 1
  })
  const carved = nodes.map((node, index) => ({ position: node.position, edges: swallowed[index] ? []
    : node.edges.filter(edge => !swallowed[edge.to] && !crosses(node.position, nodes[edge.to].position)) }))
  holedGraphs.set(nodes, { key, nodes: carved })
  return carved
}

// Route arrays are stable until topology changes, including when a shaft opens.
const byX = new WeakMap<readonly NavigationNode[], number[]>()

function nearestNodes(navigation: readonly NavigationNode[], position: Vec3, mode: 'anchors' | 'fallback') {
  let order = byX.get(navigation)
  if (!order) {
    order = Array.from(navigation.keys()).filter(i => navigation[i].edges.length)
    order.sort((a, b) => navigation[a].position.x - navigation[b].position.x)
    byX.set(navigation, order)
  }
  let left = -1, right = order.length
  while (right - left > 1) {
    const mid = (left + right) >>> 1
    if (navigation[order[mid]].position.x < position.x) left = mid
    else right = mid
  }

  // The old fallback search started at node zero even when it had no edges.
  const fallback = mode === 'fallback'
  const count = fallback ? 1 : 12
  const nearest = fallback ? [{ index: 0, cost: distance(navigation[0].position, position) }] : []
  // Walk outwards. Both distance metrics are bounded below by the X gap.
  while (left >= 0 || right < order.length) {
    const lo = left >= 0 ? position.x - navigation[order[left]].position.x : Infinity
    const hi = right < order.length ? navigation[order[right]].position.x - position.x : Infinity
    const limit = nearest[count - 1]?.cost ?? Infinity
    if (Math.min(lo, hi) > limit) break
    const index = order[lo <= hi ? left-- : right++]
    if (fallback && index === 0) continue
    const point = navigation[index].position
    const vertical = Math.abs(point.y - position.y) * 5
    const dz = point.z - position.z
    if (!fallback && vertical + Math.abs(dz) > limit) continue
    const cost = fallback ? distance(point, position) : Math.hypot(point.x - position.x, 0, dz) + vertical
    if (cost > limit) continue
    // Equal costs must retain graph order, including ties at the cutoff.
    let slot = nearest.length
    while (slot) {
      const prev = nearest[slot - 1]
      if (prev.cost < cost || (prev.cost === cost && prev.index < index)) break
      slot--
    }
    if (slot >= count) continue
    nearest.splice(slot, 0, { index, cost })
    if (nearest.length > count) nearest.pop()
  }
  return nearest
}

function anchors(arena: Pick<Pilot, 'world'>, position: Vec3, navigation: readonly NavigationNode[]) {
  const nearest = nearestNodes(navigation, position, 'anchors')
  const reachable = []
  for (const anchor of nearest) {
    if (clearWalk(arena, position, navigation[anchor.index].position)) reachable.push(anchor)
    if (reachable.length === 3) break
  }
  return reachable
}

export function findRoute(arena: Pick<Pilot, 'world'>, from: Vec3, to: Vec3): RouteStep[] {
  const navigation = holedRoutes(arenaMap(arena.world).routes(arena.world), arena.world.holes)
  return routeOnGraph(arena, navigation, from, to)
}

export function routeOnGraph(arena: Pick<Pilot, 'world'>, navigation: readonly NavigationNode[], from: Vec3, to: Vec3): RouteStep[] {
  if (distance(from, to) < 15 && clearWalk(arena, from, to)) return [{ position: to, move: 'run' }]
  if (!navigation.length) return []
  const sources = anchors(arena, from, navigation)
  const destinations = anchors(arena, to, navigation)
  const closest = (point: Vec3) => nearestNodes(navigation, point, 'fallback')[0].index
  if (!sources.length) sources.push({ index: closest(from), cost: 0 })
  const precise = destinations.length > 0
  if (!precise) destinations.push({ index: closest(to), cost: 0 })
  const targets = new Map(destinations.map(({ index, cost }) => [index, cost]))
  const costs = new Float64Array(navigation.length).fill(Infinity)
  const parents = new Int16Array(navigation.length).fill(-1)
  const actions: Move[] = []
  const frontier = new Set<number>()
  for (const { index, cost } of sources) {
    costs[index] = cost
    frontier.add(index)
  }
  let destination = -1
  let best = Infinity
  while (frontier.size) {
    let current = -1
    for (const candidate of frontier) if (current < 0 || costs[candidate] < costs[current]) current = candidate
    frontier.delete(current)
    if (costs[current] >= best) break
    const total = costs[current] + (targets.get(current) ?? Infinity)
    if (total < best) {
      destination = current
      best = total
    }
    for (const { to: next, cost, move } of navigation[current].edges) {
      const candidate = costs[current] + cost
      if (candidate >= costs[next]) continue
      costs[next] = candidate
      parents[next] = current
      actions[next] = move
      frontier.add(next)
    }
  }
  const route: RouteStep[] = []
  for (let i = destination; i >= 0; i = parents[i]) {
    route.push({ position: navigation[i].position, move: actions[i] ?? 'run' })
  }
  route.reverse()
  if (precise) route.push({ position: to, move: 'run' })
  return route
}
