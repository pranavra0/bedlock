import { describe, expect, it } from 'vitest'
import {
  islandOutline, landmarks, layerOf, links, oneWayKinds, paradisoFootprint, planEdges, regions, sites, undersideLevel,
  type PlanPoint, type RegionId,
} from './plan'

const siteById = new Map(sites.map(site => [site.id, site]))
const regionById = new Map(regions.map(region => [region.id, region]))
const edges = planEdges()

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
const forward = (id: string) => edges.filter(edge => edge.from === id).map(edge => edge.to)
const backward = (id: string) => edges.filter(edge => edge.to === id).map(edge => edge.from)

describe('Paradiso plan', () => {
  it('names only known sites, each once', () => {
    expect(siteById.size).toBe(sites.length)
    for (const link of links) for (const id of link.path) expect(siteById.has(id), `${link.name}: ${id}`).toBe(true)
  })

  it('keeps every site and landmark inside its region, on the island and above the underside', () => {
    for (const site of sites) {
      expect(inside(regionById.get(site.region)!.outline, site.position), site.id).toBe(true)
      // Underside windows open past the rim; everything else is over the island.
      if (!site.id.endsWith('underside')) expect(inside(islandOutline, site.position), site.id).toBe(true)
      expect(site.position.y, site.id).toBeGreaterThan(undersideLevel)
      expect(Math.abs(site.position.x)).toBeLessThanOrEqual(paradisoFootprint.x)
      expect(Math.abs(site.position.z)).toBeLessThanOrEqual(paradisoFootprint.z)
    }
    for (const landmark of landmarks) expect(inside(regionById.get(landmark.region)!.outline, landmark.position), landmark.id).toBe(true)
  })

  it('lets a pilot get from any site to any other without jet fuel', () => {
    const all = sites.map(site => site.id)
    expect([...reachable(all[0], forward)].sort()).toEqual([...all].sort())
    expect([...reachable(all[0], backward)].sort()).toEqual([...all].sort())
  })

  it('has no dead ends except secrets', () => {
    for (const site of sites) {
      const exits = new Set(forward(site.id))
      if (!site.secret) expect(exits.size, site.id).toBeGreaterThanOrEqual(2)
    }
  })

  it('joins every region to at least two others', () => {
    for (const region of regions) {
      const neighbours = new Set<RegionId>()
      for (const edge of edges) {
        const from = siteById.get(edge.from)!.region, to = siteById.get(edge.to)!.region
        if (from === region.id && to !== region.id) neighbours.add(to)
      }
      expect(neighbours.size, region.id).toBeGreaterThanOrEqual(2)
    }
  })

  it('reaches the gardens by launch tower, cannon, rail, updraft and boost rings', () => {
    const kinds = new Set(edges
      .filter(edge => siteById.get(edge.to)!.region === 'gardens' && siteById.get(edge.from)!.region !== 'gardens')
      .map(edge => edge.link.kind))
    expect([...kinds].sort()).toEqual(['cannon', 'ring-chain', 'sky-rail', 'updraft'])
    // The launch tower lifts to the spire top, which bridges onto the terrace.
    expect(edges.some(edge => edge.link.kind === 'launch' && edge.to === 'city-spire-top')).toBe(true)
  })

  it('opens the underground from at least four surface regions', () => {
    const from = new Set(edges
      .filter(edge => layerOf(siteById.get(edge.to)!.position.y) === 'deep' && layerOf(siteById.get(edge.from)!.position.y) !== 'deep')
      .map(edge => siteById.get(edge.from)!.region))
    expect(from.size).toBeGreaterThanOrEqual(4)
  })

  it('changes layer from every surface region without fuel, both up and down', () => {
    for (const region of regions.filter(({ id }) => id !== 'underworld' && id !== 'gardens')) {
      const own = sites.filter(site => site.region === region.id).map(site => site.id)
      const layers = (step: typeof forward) => new Set(own.flatMap(step).map(id => layerOf(siteById.get(id)!.position.y)))
      expect(layers(forward).size, region.id).toBeGreaterThanOrEqual(2)
      expect(edges.some(edge => own.includes(edge.from) && oneWayKinds.has(edge.link.kind)), region.id).toBe(true)
    }
  })
})
