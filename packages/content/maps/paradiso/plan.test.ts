import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { editedParadisoMap } from '../edited-paradiso'
import { paradiso, skyIslands, sunsetSpires, tunnels } from './island'
import { canPlace, groundPosition, hasClearPath, stageSurface } from '../../../shared/physics/stage'
import { length, minus, plus, vec } from '../../../shared/movement/math'
import { railPath, type Cannon } from '../../traversal/network'
import { createCombatWorld, disposeCombatWorld, spawnPilot, stepCombat } from '../../../shared/combat/world'
import { resetMovement } from '../../../shared/movement/motor'
import { reachable as reachableNodes } from '../terrain-navigation'
import {
  islandOutline, landmarks, links, paradisoFootprint, planEdges, regions, sites, undersideLevel,
  type PlanPoint,
} from './plan'

const siteById = new Map(sites.map(site => [site.id, site]))
const regionById = new Map(regions.map(region => [region.id, region]))
beforeAll(async () => { await RAPIER.init() })

function inside(outline: readonly PlanPoint[], { x, z }: PlanPoint) {
  let hit = false
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i], b = outline[j]
    if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) hit = !hit
  }
  return hit
}

function reachable(from: string, step: (id: string) => readonly string[]) {
  const seen = new Set([from]), queue = [from]
  while (queue.length) for (const next of step(queue.shift()!)) if (!seen.has(next)) { seen.add(next); queue.push(next) }
  return seen
}
describe('Paradiso plan', () => {
  it('names only known sites, each once', () => {
    expect(siteById.size).toBe(sites.length)
    for (const link of links) for (const id of link.path) expect(siteById.has(id), `${link.name}: ${id}`).toBe(true)
  })

  it('keeps every site and landmark inside its region, on the island and above the underside', () => {
    for (const site of sites) {
      const region = regionById.get(site.region)!
      expect([region.outline, ...region.islets ?? []].some(outline => inside(outline, site.position)), site.id).toBe(true)
      if (!site.offshore) expect(inside(islandOutline, site.position), site.id).toBe(true)
      expect(site.position.y, site.id).toBeGreaterThan(undersideLevel)
      expect(Math.abs(site.position.x)).toBeLessThanOrEqual(paradisoFootprint.x)
      expect(Math.abs(site.position.z)).toBeLessThanOrEqual(paradisoFootprint.z)
    }
    for (const landmark of landmarks) expect(inside(regionById.get(landmark.region)!.outline, landmark.position), landmark.id).toBe(true)
  })

  it('connects the major land routes without powered traversal', () => {
    const connections = planEdges(links.filter(link => ['road', 'ground', 'tunnel'].includes(link.kind)))
    const reachableFrom = (id: string) => reachable(id, from => connections.filter(edge => edge.from === from).map(edge => edge.to))
    const fromBloom = reachableFrom('bloom-low')
    for (const id of ['exchange-upper', 'hangar-roof', 'station', 'bowl', 'peak-shoulder', 'highlands']) {
      expect(fromBloom.has(id), id).toBe(true)
    }
  })

  it('keeps the sparse express budget in the playable map', () => {
    const { traversal } = paradiso().map
    expect(traversal!.rails.map(rail => rail.id).sort()).toEqual(['deep-line', 'peak-coaster', 'sunset-bridge-rail'])
    expect(traversal!.gadgets.filter(gadget => gadget.kind === 'ring').map(gadget => gadget.id)).toEqual(['arch-turbine'])
    expect(traversal!.gadgets.filter(gadget => gadget.kind === 'cannon').map(gadget => gadget.id)).toEqual([
      'garden-cannon', ...skyIslands.flatMap(({ id }) => [id + '-out', id + '-back']), 'cloudport-catapult',
    ])
  })

  it('keeps collision on the plaza and room to pass through the levels below', () => {
    const { map } = paradiso()
    const stage = map.createStage()
    try {
      const { x, y, z } = map.practice.spawn
      const floor = stageSurface(stage, vec(x, y, z), vec(0, -1, 0), 1)
      expect(floor?.timeOfImpact).toBeCloseTo(0.018)
      expect(hasClearPath(stage, vec(-33, 18, 8), vec(34, 18, 8)), 'upper Exchange').toBe(true)
      expect(hasClearPath(stage, vec(-33, 11, 8), vec(0, 11, 8)), 'lower Exchange').toBe(true)
      expect(hasClearPath(stage, vec(5, 0, 31), vec(24, 0, 31)), 'Concourse mouth').toBe(true)
      expect(hasClearPath(stage, vec(22, 0, 29), vec(31, 0, 58)), 'under Sunset Avenue').toBe(true)
    } finally {
      stage.free()
    }
  })

  it.each([
    { source: 'generated', map: () => paradiso().map },
    { source: 'saved', map: editedParadisoMap },
  ])('supports two underground loops and their surfaced exits in the $source map', ({ map }) => {
    const world = createCombatWorld(map(), { authoritative: true })
    try {
      for (const tunnel of tunnels.filter(tunnel => tunnel.region === 'underground')) {
        const points = railPath(tunnel.path, { spacing: 2 })
        for (const [index, point] of points.entries()) {
          const floor = groundPosition(world.terrain, plus(point, vec(0, 0.8)), 3)
          expect(floor, tunnel.id + ' floor ' + index).toBeDefined()
          if (index > 0) expect(hasClearPath(world.terrain, plus(points[index - 1], vec(0, 1.5)), plus(point, vec(0, 1.5))),
            tunnel.id + ' clearance ' + index).toBe(true)
        }
      }
      const graph = world.map!.routes(world)
      const closest = (id: string) => {
        const { position } = siteById.get(id)!
        return graph.reduce((best, node, i) => length(minus(position, node.position)) < length(minus(position, graph[best].position)) ? i : best, 0)
      }
      const fromSwitchyard = reachableNodes(graph, closest('switchyard'))
      for (const id of ['pumpworks', 'machine-hall', 'station', 'grotto', 'cistern', 'vault', 'concourse']) {
        expect(fromSwitchyard[closest(id)], id).toBe(1)
      }
      expect(graph.some((node, index) => fromSwitchyard[index] && node.position.y > 5)).toBe(true)
    } finally {
      disposeCombatWorld(world)
    }
  })

  it('lands a standard pilot on all offshore decks and back on the mainland', () => {
    const { map } = paradiso()
    const world = createCombatWorld(map, { authoritative: true })
    try {
      const pilot = spawnPilot(world, map.practice.spawn, { id: 'pilot' })
      const cannons = map.traversal!.gadgets.filter((gadget): gadget is Cannon =>
        gadget.kind === 'cannon' && skyIslands.some(({ id }) => gadget.id === id + '-out' || gadget.id === id + '-back'))
      for (const cannon of cannons) {
        const outbound = cannon.id.endsWith('-out')
        expect(inside(islandOutline, cannon.target), cannon.id).toBe(!outbound)
        resetMovement(pilot.movement, cannon.position)
        const input = {
          movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
          combat: { fire: false, melee: false, meleePressed: false },
          aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
        }
        for (let i = 0; i < Math.ceil((cannon.flight + 0.5) * 60); i++) {
          stepCombat(world, [{ pilot, input }], true, false)
          if (i > 5 && pilot.movement.grounded) break
        }
        expect(pilot.movement.grounded, cannon.id).toBe(true)
        expect(length(minus(pilot.movement.position, cannon.target)), cannon.id).toBeLessThan(2)
      }
    } finally {
      disposeCombatWorld(world)
    }
  })

  it('keeps the gorge floor open between the solid spires', () => {
    const stage = paradiso().map.createStage()
    try {
      expect(hasClearPath(stage, vec(106, -19, 111), vec(132, -19, 125))).toBe(true)
      for (const { x, z } of sunsetSpires) {
        const top = stageSurface(stage, vec(x + 1.8, 70, z + 0.72), vec(0, -1), 85)
        expect(top?.normal.y).toBeGreaterThan(0.9)
        expect(canPlace(stage, vec(x + 0.7, 70 - top!.timeOfImpact - 3, z + 0.3), 0.5)).toBe(false)
      }
    } finally {
      stage.free()
    }
  })
})
