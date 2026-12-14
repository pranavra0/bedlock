import { hasCapMoment } from '../combat/cap-moments'
import RAPIER from '@dimforge/rapier3d-compat'
import { abilityIds, type Ability } from '../../content/abilities/pilot'
import { patchIds, type Patch } from '../../content/patches/pilot'
import { seededRandom } from './random'
import { legendaryHunt, relics, rigIds, type Rig } from '../../content/rigs/pilot'
import { fieldWeapons, pilotWeapons } from '../../content/weapons/pilot'
import { health, hurtbox, transform } from '../combat/components'
import { impactScale } from '../combat/patches'
import { createVitals, isDead, ticks } from '../combat/rules'
import { length, plus, scale, vec, type Vec3 } from '../movement/math'
import { canPlace, groundPosition } from '../physics/stage'
import type { CrateSize, LootContents } from './ffa'
import { distance, freshAbility, pop, spawnPickup } from './loot'
import { operators, pickup as pickupComponent, supply as supplyComponent, type Match, type Supply } from './world'

/**
 * Map loot on maps with a `loot` layout. Spots remember the
 * pickup standing on them and restock once it has gone, whoever took it, batted it away or let it expire.
 */
export interface FieldLootState {
  trails: Spot[][]
  stands: (Spot & { rigs: readonly Rig[]; used: boolean })[]
  abilities: Spot[]
  healing: Spot[]
  /** Loose scatter patches still out. */
  scatter: number[]
  scatterAt: number
  crateAt: number
}

/** `at` is where the spot's pickup was placed. */
interface Spot { pickup?: number; at?: Vec3; restockAt: number }

const crateShapes: Record<CrateSize, { shape: RAPIER.Ball; center: Vec3 }> = {
  small: { shape: new RAPIER.Ball(1), center: vec(0, 1) },
  big: { shape: new RAPIER.Ball(1.6), center: vec(0, 1.6) },
}

/** How often the spawner looks over its spots. */
const cadence = 6

const between = (match: Match, [min, max]: readonly number[]) => min + match.random() * (max - min)
const pick = <T>(match: Match, items: readonly T[]) => items[Math.floor(match.random() * items.length)]

/**
 * A layout point on the floor under it, or undefined when there is none within a few units or it is buried.
 * Authored points sit a little above their floor.
 */
export function groundLoot(terrain: RAPIER.World, contains: (point: Vec3) => boolean, point: Vec3) {
  const floor = groundPosition(terrain, plus(point, vec(0, 2)), 8)
  return floor && contains(floor) && canPlace(terrain, plus(floor, vec(0, 0.3)), 0.1) ? floor : undefined
}

const ground = (match: Match, point: Vec3) => groundLoot(match.terrain, match.map.contains, point)

const pickupAt = (match: Match, id: number | undefined) =>
  id === undefined ? undefined : match.entities.get('pickup-' + id, pickupComponent)

/** A spot's pickup counts as there until it is taken or moves off the spot. */
function present(match: Match, spot: Spot) {
  const loot = pickupAt(match, spot.pickup)
  return Boolean(loot && spot.at && !loot.velocity && distance(loot.position, spot.at) < 1.5)
}

function place(match: Match, spot: Spot, at: Vec3, contents: LootContents) {
  spot.at = at
  spot.pickup = spawnPickup(match, at, contents, undefined, undefined, match.endAt)
}

function weighted<T extends string>(match: Match, items: readonly T[], weights: Record<string, number>) {
  const total = items.reduce((sum, item) => sum + (weights[item] ?? 1), 0)
  let roll = match.random() * total
  return items.find(item => (roll -= weights[item] ?? 1) < 0) ?? items[items.length - 1]
}

function drawWeapon(match: Match) {
  const weapon = pick(match, fieldWeapons)
  const stats = pilotWeapons[weapon]
  return { kind: 'weapon' as const, weapon, ammo: stats.magazine, reserve: stats.reserve * stats.magazine }
}

function drawAbility(match: Match, ability: Ability = weighted(match, abilityIds, match.rules.fieldLoot.abilityWeights)): LootContents {
  return freshAbility(match, ability)
}

const pilots = (match: Match) => operators(match).filter(arena => !isDead(arena.vitals))

const clearOfPilots = (match: Match, point: Vec3, clearance: number) =>
  pilots(match).every(arena => distance(arena.movement.position, point) >= clearance)

/** Everything a scatter patch can appear around. */
function anchors(match: Match) {
  const loot = match.map.loot!
  return [...loot.trails.flatMap(trail => trail.points), ...loot.crates, ...loot.abilitySites.map(site => site.position)]
}

/** Stocks the map's loot as the round begins: every trail, one of each rig at a stand that suits it, abilities, crates and scatter. */
export function beginFieldLoot(match: Match, tick: number) {
  const layout = match.map.loot
  match.field = undefined
  if (!layout) return
  const field: FieldLootState = {
    trails: layout.trails.map(trail => trail.points.map(() => ({ restockAt: tick }))),
    stands: layout.rigStands.map(stand => ({ rigs: stand.rigs, used: false, restockAt: Infinity })),
    abilities: layout.abilitySites.map(() => ({ restockAt: Infinity })),
    healing: layout.healing?.sites.map(() => ({ restockAt: tick })) ?? [],
    scatter: [], scatterAt: tick, crateAt: tick,
  }
  match.field = field
  // Each rig takes one free stand that suits it, so the first good rig isn't always in the same place.
  if (match.rules.startingRigs) {
    for (const rig of rigIds) {
      const free = field.stands.filter(stand => !stand.used && stand.rigs.includes(rig))
      const stand = free.length ? pick(match, free) : undefined
      if (!stand) continue
      stand.used = true
      stockStand(match, field.stands.indexOf(stand), rig)
    }
  }
  const opening = layout.abilitySites.flatMap(({ opening }, index) => opening ? [{ index, ability: opening }] : [])
  if (opening.length) {
    for (const { index, ability } of opening) stockAbility(match, index, ability)
  } else {
    const sites = [...layout.abilitySites.keys()]
    for (let index = 0, count = Math.min(match.rules.startingAbilities, sites.length); index < count; index++) {
      const site = sites.splice(Math.floor(match.random() * sites.length), 1)[0]
      stockAbility(match, site)
    }
  }
  stockHealing(match, tick)
  // Give each pilot a nearby route to a gun, then scatter the extras.
  const starts = operators(match).map(pilot => pilot.movement.position)
  const gunSites = [...layout.crates]
  const count = Math.max(match.rules.fieldLoot.startingWeapons, starts.length)
  for (let placed = 0; placed < count && gunSites.length;) {
    const start = starts[placed]
    const index = start ? gunSites.reduce((best, point, i) =>
      distance(start, point) < distance(start, gunSites[best]) ? i : best, 0)
      : Math.floor(match.random() * gunSites.length)
    const at = ground(match, gunSites.splice(index, 1)[0])
    if (!at) continue
    spawnPickup(match, at, drawWeapon(match), undefined, undefined, match.endAt)
    placed++
  }
  stockTrails(match, tick)
  const { crates, scatter } = match.rules.fieldLoot
  for (let index = 0; index < target(match, crates); index++) spawnCrate(match, tick)
  for (let index = 0; index < target(match, scatter); index++) spawnScatter(match, tick)
  field.crateAt = tick + ticks(crates.every)
  field.scatterAt = tick + ticks(scatter.every)
  if (match.map.id === 'paradiso' && match.rules.startingRigs) placeRelics(match)
}

// A separate draw keeps the event and supply schedules independent of the hunt.
function placeRelics(match: Match) {
  const random = seededRandom(match.seed ^ Math.imul(match.round, 0x351ad693) ^ 0x2a67)
  if (random() >= legendaryHunt.chance) return
  const sites = match.map.loot!.rigStands.flatMap(({ position }, i) => {
    const point = !match.field!.stands[i].used && ground(match, position)
    return point ? [point] : []
  })
  const chosen: Vec3[] = []
  while (chosen.length < relics.length) {
    const free = sites.filter(site => chosen.every(at => distance(at, site) >= legendaryHunt.minimumSpacing))
    if (!free.length) return
    chosen.push(free[Math.floor(random() * free.length)])
  }
  relics.forEach((relic, i) => spawnPickup(match, chosen[i], { kind: 'relic', relic }))
}

const target = (match: Match, { base, perPilot }: { base: number; perPilot: number }) =>
  Math.round(base + perPilot * operators(match).length)

function stockStand(match: Match, index: number, rig: Rig) {
  const field = match.field!
  const at = ground(match, match.map.loot!.rigStands[index].position)
  const stand = field.stands[index]
  stand.restockAt = Infinity
  if (at) place(match, stand, at, { kind: 'rig', rig })
}

function stockAbility(match: Match, index: number, ability?: Ability) {
  const at = ground(match, match.map.loot!.abilitySites[index].position)
  const spot = match.field!.abilities[index]
  spot.restockAt = Infinity
  if (at) place(match, spot, at, drawAbility(match, ability))
}

function stockHealing(match: Match, tick: number) {
  const healing = match.map.loot!.healing
  if (!healing) return
  for (const [index, spot] of match.field!.healing.entries()) {
    if (spot.pickup !== undefined) {
      if (present(match, spot)) continue
      spot.pickup = undefined
      spot.restockAt = tick + ticks(healing.restock)
    }
    if (tick < spot.restockAt) continue
    const at = ground(match, healing.sites[index])
    spot.restockAt = Infinity
    if (at) place(match, spot, at, { kind: 'health', amount: healing.amount })
  }
}

function stockTrails(match: Match, tick: number) {
  const { trails } = match.map.loot!
  const { trailRestock, trailFavor } = match.rules.fieldLoot
  for (const [index, trail] of trails.entries()) {
    for (const [point, spot] of match.field!.trails[index].entries()) {
      const at = trail.points[point]
      if (spot.pickup !== undefined) {
        if (present(match, spot)) continue
        spot.pickup = undefined
        spot.restockAt = tick + ticks(between(match, trailRestock))
      }
      if (tick < spot.restockAt) continue
      const floor = ground(match, at)
      if (!floor) {
        spot.restockAt = Infinity
        continue
      }
      const patch: Patch = trail.favor?.length && match.random() < trailFavor ? pick(match, trail.favor) : pick(match, patchIds)
      place(match, spot, floor, { kind: 'patch', patch })
    }
  }
}

function restockStands(match: Match, tick: number) {
  for (const [index, stand] of match.field!.stands.entries()) {
    const at = stand.at
    if (!stand.used || !at) continue
    // A rig anywhere on the stand counts, so a swap's dropped rig keeps it stocked.
    const stocked = match.entities.values(pickupComponent).some(loot => loot.kind === 'rig' && !loot.velocity
      && Math.hypot(loot.position.x - at.x, loot.position.z - at.z) < 2.5 && Math.abs(loot.position.y - at.y) < 3)
    if (stocked) {
      stand.restockAt = Infinity
      continue
    }
    if (stand.restockAt === Infinity) stand.restockAt = tick + ticks(match.rules.fieldLoot.rigRestock)
    else if (tick >= stand.restockAt) stockStand(match, index, pick(match, stand.rigs))
  }
}

/** A taken ability comes back after `abilityRestock`, at another site. */
function restockAbilities(match: Match, tick: number) {
  const spots = match.field!.abilities
  const sites = match.map.loot!.abilitySites
  for (const spot of spots) {
    if (spot.pickup === undefined || present(match, spot)) continue
    spot.pickup = undefined
    spot.restockAt = tick + ticks(match.rules.fieldLoot.abilityRestock)
  }
  for (const [index, spot] of spots.entries()) {
    if (tick < spot.restockAt) continue
    spot.restockAt = Infinity
    const free = [...sites.keys()].filter(site => site !== index && spots[site].pickup === undefined
      && spots[site].restockAt === Infinity)
    stockAbility(match, free.length ? pick(match, free) : index)
  }
}

function spawnScatter(match: Match, tick: number) {
  const { reach, lifetime, clearance } = match.rules.fieldLoot.scatter
  const points = anchors(match)
  for (let attempt = 0; attempt < 4; attempt++) {
    const anchor = pick(match, points)
    const angle = match.random() * Math.PI * 2
    const radius = between(match, reach)
    const at = ground(match, plus(anchor, vec(Math.cos(angle) * radius, 0.5, Math.sin(angle) * radius)))
    if (!at || !clearOfPilots(match, at, clearance)) continue
    const id = spawnPickup(match, at, { kind: 'patch', patch: pick(match, patchIds) }, undefined, undefined,
      Math.min(match.endAt, tick + ticks(lifetime)))
    match.field!.scatter.push(id)
    return
  }
}

const crates = (match: Match) => match.entities.values(supplyComponent).filter(supply => supply.crate)

function spawnCrate(match: Match, tick: number) {
  const rules = match.rules.fieldLoot
  const sites = match.map.loot!.crates
  const out = crates(match)
  const size: CrateSize = !out.some(crate => crate.crate === 'big') && match.random() < rules.bigCrate.chance ? 'big' : 'small'
  for (let attempt = 0; attempt < 4; attempt++) {
    const at = ground(match, pick(match, sites))
    if (!at || !clearOfPilots(match, at, rules.crates.clearance)
      || match.entities.values(supplyComponent).some(other => distance(other.ground, at) < rules.crates.spacing)) continue
    const id = 'crate-' + ++match.nextId
    const { shape, center } = crateShapes[size]
    match.entities.create(id)
    const crate = match.entities.set(id, supplyComponent, {
      world: match, kind: 'structure', id, shape, center, position: at, ground: at, landAt: tick, crate: size,
      vitals: createVitals(size === 'big' ? rules.bigCrate.health : rules.crates.health),
    })
    match.entities.set(id, transform, crate)
    match.entities.set(id, health, crate.vitals)
    match.entities.set(id, hurtbox, { target: crate, parts: () => [crate], offset: center, blocksPiercing: true, scoresKill: false })
    return
  }
}

/**
 * A pilot flying or sliding through a crate faster than its `smashSpeed` bursts it, and the loot sprays on along
 * its line. Weight hits harder (`impactScale`), so a heavy pilot smashes at a lower speed.
 */
function smashCrates(match: Match) {
  const { crates: small, bigCrate } = match.rules.fieldLoot
  for (const crate of crates(match)) {
    const { center } = crateShapes[crate.crate!]
    const middle = plus(crate.position, center)
    const reach = center.y + 0.7
    for (const arena of pilots(match)) {
      const { position, velocity, height } = arena.movement
      const chest = plus(position, vec(0, Math.min(height, 1.8) / 2))
      if (distance(chest, middle) > reach + height / 2) continue
      const needed = crate.crate === 'big' ? bigCrate.smashSpeed : small.smashSpeed
      // Body check bursts crates on contact (the body check, `capMoments`).
      if (length(velocity) * impactScale(arena) < needed && !hasCapMoment(arena, 'weight')) continue
      match.entities.destroy(crate.id)
      arena.progress.stats.destruction++
      burstCrate(match, crate, velocity)
      break
    }
  }
}

/** Breaks a crate open: a small one is a handful of patches, a big one a pile with equipment and maybe a rig. */
export function burstCrate(match: Match, crate: Supply, carry?: Vec3) {
  const rules = match.rules.fieldLoot
  const big = crate.crate === 'big'
  const spec = big ? rules.bigCrate : rules.crates
  const elapsed = match.tick - (match.endAt - ticks(match.rules.duration))
  const downChance = !big && elapsed < ticks(rules.crates.downAfter) ? 0 : spec.downChance
  const contents: LootContents[] = []
  const count = Math.floor(between(match, [spec.patches[0], spec.patches[1] + 1]))
  for (let index = 0; index < count; index++) {
    const patch = pick(match, patchIds)
    contents.push(match.random() < downChance ? { kind: 'patch', patch, down: true } : { kind: 'patch', patch })
  }
  if (big || match.random() < rules.crates.equipmentChance) {
    const weaponShare = spec.weaponShare
    if (match.random() >= weaponShare) contents.push(drawAbility(match))
    else contents.push({ ...drawWeapon(match), ...(big && match.random() < rules.bigCrate.aheadChance && { form: rules.bigCrate.aheadForm }) })
  }
  if (match.random() < rules.crates.ammoChance) contents.push({ kind: 'ammo', amount: 1 })
  if (big && match.random() < rules.bigCrate.allPatchChance) contents.push({ kind: 'allPatch' })
  if (big && match.random() < rules.bigCrate.rigChance) contents.push({ kind: 'rig', rig: pick(match, rigIds) })
  if (match.random() < rules.crates.healChance && !match.map.loot?.healing) contents.push({ kind: 'health', amount: match.rules.supplyHeal })
  if (match.random() < rules.crates.armorChance) contents.push({ kind: 'armor', amount: match.rules.armor.pickup })
  const from = plus(crate.position, vec(0, crateShapes[crate.crate!].center.y))
  const push = carry ? scale(vec(carry.x, Math.max(0, carry.y), carry.z), rules.smashCarry) : vec()
  match.notices.push({ event: { type: 'supplyBreak', position: from } })
  for (const loot of contents) {
    const id = spawnPickup(match, from, loot, undefined, plus(pop(match, big ? 1.3 : 1), push))
    match.entities.get('pickup-' + id, pickupComponent)!.looseUntil = match.tick + ticks(rules.burstLoose)
  }
}

/** Restocks trails, stands and ability sites, keeps the crates and scatter topped up, and lets pilots smash crates. */
export function advanceFieldLoot(match: Match, tick: number) {
  const field = match.field
  if (!field || match.status !== 'live') return
  smashCrates(match)
  if (tick % cadence) return
  stockTrails(match, tick)
  restockStands(match, tick)
  restockAbilities(match, tick)
  stockHealing(match, tick)
  const { crates: crateRules, scatter } = match.rules.fieldLoot
  field.scatter = field.scatter.filter(id => pickupAt(match, id))
  if (tick >= field.scatterAt) {
    field.scatterAt = tick + ticks(scatter.every)
    if (field.scatter.length < target(match, scatter)) spawnScatter(match, tick)
  }
  if (tick >= field.crateAt) {
    field.crateAt = tick + ticks(crateRules.every)
    if (crates(match).length < target(match, crateRules)) spawnCrate(match, tick)
  }
}
