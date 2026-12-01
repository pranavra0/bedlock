import { length, minus, type Vec3 } from '../../shared/movement/math'

export type Move = 'run' | 'ramp' | 'launch' | 'drop'
export interface NavigationNode { position: Vec3; edges: { to: number; cost: number; move: Move }[] }

export function routeGraph<Name extends string>(points: Record<Name, Vec3>) {
  const names = Object.keys(points) as Name[]
  const nodes: NavigationNode[] = names.map(name => ({ position: points[name], edges: [] }))
  const index = new Map(names.map((name, i) => [name, i]))
  function link(from: Name, to: Name, move: Move = 'run') {
    const a = index.get(from)!
    const b = index.get(to)!
    const cost = length(minus(points[from], points[to])) + (move === 'run' ? 0 : 2)
    nodes[a].edges.push({ to: b, cost, move })
    if (move === 'run' || move === 'ramp') nodes[b].edges.push({ to: a, cost, move })
  }
  return { nodes, link }
}
