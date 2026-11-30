import { navigation as vesperNavigation, type Move, type NavigationNode } from '../../packages/content/maps/vesper-navigation'
import type { CombatArena } from '../../packages/shared/combat/arena'
import { flat, length, minus, plus, vec, type Vec3 } from '../../packages/shared/movement/math'

export interface RouteStep { position: Vec3; move: Move; node: number }

const distance = (a: Vec3, b: Vec3) => length(minus(a, b))
const footLine = vec(0, 0.6)

export function hasFloor(arena: CombatArena, position: Vec3) {
  return !arena.hasClearPath(plus(position, vec(0, 0.35)), plus(position, vec(0, -0.85)))
}

export function clearWalk(arena: CombatArena, from: Vec3, to: Vec3) {
  const delta = minus(to, from)
  if (Math.abs(delta.y) > 0.5) return false
  const side = vec(delta.z, 0, -delta.x)
  const width = length(side)
  if (width < 0.05) return true
  // This shortcut also needs floor support, since a clear chest ray can span a pit.
  if (!arena.hasClearPath(plus(from, footLine), plus(to, footLine))) return false
  for (const sign of [-1, 1]) {
    const offset = vec(side.x * sign * 0.35 / width, 0.15, side.z * sign * 0.35 / width)
    if (!arena.hasClearPath(plus(from, offset), plus(to, offset))) return false
  }
  for (let i = 0.75; i < width; i += 1.5) {
    const p = vec(from.x + delta.x * i / width, from.y + delta.y * i / width, from.z + delta.z * i / width)
    if (!hasFloor(arena, p)) return false
  }
  return true
}

function anchors(arena: CombatArena, position: Vec3, navigation: readonly NavigationNode[]) {
  return navigation.map((node, index) => ({ index,
    cost: length(flat(minus(node.position, position))) + Math.abs(node.position.y - position.y) * 5 }))
    .sort((a, b) => a.cost - b.cost).slice(0, 12)
    .filter(({ index }) => clearWalk(arena, position, navigation[index].position)).slice(0, 3)
}

export function findRoute(arena: CombatArena, from: Vec3, to: Vec3, blocked: ReadonlyMap<number, number>,
  navigation: readonly NavigationNode[] = vesperNavigation): RouteStep[] {
  if (distance(from, to) < 15 && clearWalk(arena, from, to)) return [{ position: to, move: 'run', node: -1 }]
  const sources = anchors(arena, from, navigation)
  const destinations = anchors(arena, to, navigation)
  const closest = (point: Vec3) => navigation.reduce((best, node, i) =>
    distance(node.position, point) < distance(navigation[best].position, point) ? i : best, 0)
  if (!sources.length) sources.push({ index: closest(from), cost: 0 })
  const precise = destinations.length > 0
  if (!precise) destinations.push({ index: closest(to), cost: 0 })
  const targets = new Map(destinations.map(({ index, cost }) => [index, cost]))
  const costs = new Float64Array(navigation.length).fill(Infinity)
  const parents = new Int16Array(navigation.length).fill(-1)
  const actions: Move[] = []
  const frontier = new Set<number>()
  for (const { index, cost } of sources) {
    costs[index] = cost + (blocked.has(index) ? 24 : 0)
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
      const candidate = costs[current] + cost + (blocked.has(next) ? 28 : 0)
      if (candidate >= costs[next]) continue
      costs[next] = candidate
      parents[next] = current
      actions[next] = move
      frontier.add(next)
    }
  }
  const route: RouteStep[] = []
  for (let i = destination; i >= 0; i = parents[i]) {
    route.push({ position: navigation[i].position, move: actions[i] ?? 'run', node: i })
  }
  route.reverse()
  if (precise) route.push({ position: to, move: 'run', node: -1 })
  return route
}
