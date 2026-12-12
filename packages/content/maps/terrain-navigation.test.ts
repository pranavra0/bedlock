import { tuneEvents } from '../match/events'
import { patchTotal } from '../patches/pilot'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { ffaRules } from '../match/ffa'
import { createMatch, disposeMatch, operators, startSolo, stepMatch, type Match } from '../../shared/match/world'
import { matchSnapshots } from '../../shared/match/snapshots'
import { vec } from '../../shared/movement/math'
import { heightfield } from './architecture'
import { dunesMap } from './dunes'
import { slab } from './fixtures'
import type { NavigationNode } from './navigation'
import { reachable, terrainNavigation } from './terrain-navigation'

beforeAll(async () => { await RAPIER.init() })
const matches: Match[] = []
afterEach(() => { for (const match of matches.splice(0)) disposeMatch(match) })

const map = dunesMap()
const nodes = map.routes(undefined as never)

/** Nodes nothing leads to, such as a tower top reached only by jet. Bots never route onto them. */
const entered = (graph: readonly NavigationNode[]) => {
  const into = new Uint8Array(graph.length)
  for (const node of graph) for (const { to } of node.edges) into[to] = 1
  return into
}

it('returns the same graph object on every call, since Dunes has no moving topology', () => {
  expect(map.routes(undefined as never)).toBe(nodes)
  expect(nodes.length).toBeGreaterThan(400)
})

it('reaches every enterable node from the first seat, and returns to the ground from every node', () => {
  const into = entered(nodes)
  const forward = reachable(nodes, 0)
  for (let index = 0; index < nodes.length; index++) if (into[index]) expect(forward[index], `node ${index}`).toBe(1)
  // Reverse the edges to check that every node leads back.
  const reversed: NavigationNode[] = nodes.map(({ position }) => ({ position, edges: [] }))
  for (const [from, node] of nodes.entries()) for (const { to, cost, move } of node.edges) reversed[to].edges.push({ to: from, cost, move })
  const back = reachable(reversed, 0)
  for (let index = 0; index < nodes.length; index++) expect(back[index], `node ${index}`).toBe(1)
})

it('anchors every seat, supply site and patrol point to a nearby node', () => {
  for (const point of [...map.seats.map(seat => seat.spawn), ...map.supplies, ...map.patrol, ...map.rumble.seats.map(seat => seat.spawn)]) {
    const near = nodes.some(({ position, edges }) => edges.length > 0
      && Math.hypot(position.x - point.x, position.z - point.z) < 6.5 && Math.abs(position.y - point.y) < 2.5)
    expect(near, `${point.x.toFixed(1)}, ${point.z.toFixed(1)}`).toBe(true)
  }
})

it('leaves no ground edge whose loss strands part of the ground', () => {
  // Ground nodes come first and share two-way run and ramp edges. Fixture chains are authored separately.
  const ground = nodes.findIndex(node => node.edges.some(({ move }) => move === 'drop'))
  const grid = nodes.slice(0, ground).map(({ position, edges }) => ({ position, edges: edges.filter(({ to }) => to < ground) }))
  const whole = reachable(grid, 0).reduce((sum, seen) => sum + seen, 0)
  for (const [from, node] of grid.entries()) {
    for (const [edge, { to }] of node.edges.entries()) {
      if (to < from) continue
      const back = grid[to].edges.findIndex(other => other.to === from)
      const cut = reachable(grid, 0, (at, index) => (at === from && index === edge) || (at === to && index === back))
      expect(cut.reduce((sum, seen) => sum + seen, 0), `edge ${from}-${to}`).toBe(whole)
    }
  }
}, 30_000)

it('keeps grid nodes off steep ground and out of fixture footprints', () => {
  const field = heightfield(vec(), { x: 30, z: 30 }, 1.5, (x) => x > 5 ? (x - 5) * 1.5 : 0)
  const blocking = slab(vec(-6, 0, 0), 8, 4, 4, 0)
  const graph = terrainNavigation({
    field, spacing: 3, maxGrade: 0.78, contains: () => true, blockers: blocking.blockers, fixtures: [blocking.links],
  })
  const ground = graph.slice(0, graph.length - blocking.links.points.length)
  expect(ground.every(({ position }) => position.x < 6.5)).toBe(true)
  expect(ground.some(({ position }) => Math.abs(position.x + 6) < 1 && position.z < -3 && position.z > -8)).toBe(false)
})

it('sends seeded bots on Dunes to supply capsules and into fights', () => {
  const match = createMatch({ ...ffaRules, duration: 60, fieldEvents: tuneEvents({ supplyDrop: { every: 4 } }) }, { seed: 31, bots: 7, difficulty: 'Hard', botMelee: 'mixed' },
    1, undefined, 'dunes')
  matches.push(match)
  startSolo(match, 'inactive')
  const hits = new Set<string>()
  for (let tick = 0; tick < 60 * 40; tick++) {
    stepMatch(match)
    for (const { owner, event } of matchSnapshots(match).get('inactive')?.events ?? []) {
      if (owner.startsWith('bot-') && event.type === 'hit') hits.add(owner)
    }
  }
  const bots = operators(match).filter(pilot => pilot.id.startsWith('bot-'))
  expect(bots.some(bot => patchTotal(bot.patches) > 0)).toBe(true)
  expect(hits.size).toBeGreaterThan(2)
}, 60_000)
