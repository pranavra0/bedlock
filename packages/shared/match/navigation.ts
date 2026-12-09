import { hasClearPath } from '../physics/stage'
import type { Pilot } from '../combat/combatant'
import { arenaMap } from '../combat/world'
import type { Move, NavigationNode } from '../../content/maps/navigation'
import { flat, length, minus, plus, vec, type Vec3 } from '../movement/math'

export interface RouteStep { position: Vec3; move: Move }

const distance = (a: Vec3, b: Vec3) => length(minus(a, b))
const footLine = vec(0, 0.6)

/** tan(35°): the steepest straight shortcut a bot takes on a map with rolling ground. */
const shortcutGrade = 0.7

export function hasFloor(arena: Pilot, position: Vec3, depth = 0.85) {
  return !hasClearPath(arena.world.terrain, plus(position, vec(0, 0.35)), plus(position, vec(0, -depth)))
}

/**
 * A straight walk with clear chest and shin rays and floor under every step. Most maps allow
 * 0.5 of rise. A map with `slopedShortcuts` allows a 35° grade, and its floor may sag a little
 * below the straight line, as it does across a gentle hollow.
 */
export function clearWalk(arena: Pilot, from: Vec3, to: Vec3) {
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

function anchors(arena: Pilot, position: Vec3, navigation: readonly NavigationNode[]) {
  return navigation.map((node, index) => ({ index,
    cost: length(flat(minus(node.position, position))) + Math.abs(node.position.y - position.y) * 5 }))
    .filter(({ index }) => navigation[index].edges.length > 0)
    .sort((a, b) => a.cost - b.cost).slice(0, 12)
    .filter(({ index }) => clearWalk(arena, position, navigation[index].position)).slice(0, 3)
}

export function findRoute(arena: Pilot, from: Vec3, to: Vec3): RouteStep[] {
  const navigation = arenaMap(arena.world).routes(arena.world)
  if (distance(from, to) < 15 && clearWalk(arena, from, to)) return [{ position: to, move: 'run' }]
  const sources = anchors(arena, from, navigation)
  const destinations = anchors(arena, to, navigation)
  const closest = (point: Vec3) => navigation.reduce((best, node, i) =>
    node.edges.length && distance(node.position, point) < distance(navigation[best].position, point) ? i : best, 0)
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
