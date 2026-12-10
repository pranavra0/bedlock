import { getOperator, operators } from './world'
import { createVitals, healVitals, isDead, resizeVitals, type Damage, ticks, seconds } from '../combat/rules'
import RAPIER from '@dimforge/rapier3d-compat'
import { vec, type Vec3, length, minus, plus } from '../movement/math'
import { delivery, deliveries, pickup as pickupComponent, pickups, supply as supplyComponent, type FieldLoot, type Match, type Operator } from './world'
import { health, hurtbox, lifetime, transform } from '../combat/components'
import { addAmmo, addWeapon, freshArsenal, freshSlot, unlimitedReserve, type WeaponSlot } from '../combat/pilot'
import { droneOf } from '../combat/drone'
import { barrage } from '../combat/orbital'
import { fieldWeapons, pilotWeapons, weaponSlots } from '../../content/weapons/pilot'
import { abilityIds } from '../../content/abilities/pilot'
import { rigIds } from '../../content/rigs/pilot'
import { equipRig } from '../combat/rig'
import { type LootContents, supplyFlight } from './ffa'
import type { ShopItem } from './protocol'
import { groundPosition, canPlace, hasClearPath, sweepStage } from '../physics/stage'

const capsuleShape = new RAPIER.Ball(0.66)

const capsuleCenter = vec(0, 0.66)

export const distance = (a: Vec3, b: Vec3) => length(minus(a, b))

const groundDistance = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z)

export function streakPayout(match: Match, streak: number) {
  return Math.min(match.rules.bountyCap, streak * match.rules.bountyCredits)
}

/** Maximum health follows chips: every chip adds the same amount on top of the base. */
export function syncChipHealth(match: Match, arena: Operator) {
  const max = match.rules.baseHealth + arena.progress.chips * match.rules.chipHealth
  arena.baseline.health = max
  if (arena.role === 'pilot') resizeVitals(arena.vitals, max)
}

/** Hands over what was bought in the store, on respawn and at the Titan showdown. */
export function refillPilotEquipment(arena: Operator) {
  if (arena.role !== 'pilot') return
  for (const item of arena.nextLife.splice(0)) {
    if (item.kind === 'weapon') addWeapon(arena.weaponControl.arsenal, freshSlot(item.weapon))
    else arena.abilities.equipped = item.ability
  }
}

/** Drops the selected weapon at the pilot's feet with the rounds it still has. */
export function dropWeapon(match: Match, owner: string, slot: WeaponSlot) {
  const pilot = getOperator(match, owner)
  if (!pilot || !canPlay(match)) return
  scatter(match, pilot, pilot.movement.position, { kind: 'weapon', weapon: slot.weapon, ammo: slot.ammo, reserve: slot.reserve },
    { reach: 1.2, heldFrom: owner })
}

const canPlay = (match: Match) => match.status === 'live' || match.status === 'boss'

/**
 * A death drops the pilot's field weapons and ability, a third of its chips (rounded up),
 * pays the killer and the victim, and moves the streaks and bounty.
 */
export function died(match: Match, id: string, damage: Damage) {
  const victim = getOperator(match, id)!
  // A held barrage dies with its pilot: the holder is the one everybody hunts.
  match.entities.remove(id, barrage)
  if (match.status === 'boss' && id !== match.candidate && damage.source === match.candidate) match.mechKills++
  if (victim.role !== 'pilot' || !canPlay(match)) return
  const at = victim.movement.position
  const { arsenal } = victim.weaponControl
  for (const slot of arsenal.slots) {
    if (slot.weapon !== 'pistol' && slot.ammo + slot.reserve > 0) {
      scatter(match, victim, at, { kind: 'weapon', weapon: slot.weapon, ammo: slot.ammo, reserve: slot.reserve })
    }
  }
  victim.weaponControl.arsenal = freshArsenal()
  const ability = victim.abilities.equipped
  if (ability) scatter(match, victim, at, { kind: 'ability', ability })
  victim.abilities.equipped = undefined
  const rig = victim.rig.id
  if (rig) scatter(match, victim, at, { kind: 'rig', rig })
  equipRig(victim, undefined)
  victim.armor.value = 0
  if (match.status !== 'live') return
  const state = victim.progress
  const attacker = damage.source !== id ? getOperator(match, damage.source) : undefined
  if (attacker) {
    const killer = attacker.progress
    killer.streak++
    killer.credits += match.rules.killCredits + Math.min(match.rules.streakCap, killer.streak * match.rules.streakCredits)
      + streakPayout(match, state.streak)
    if (killer.streak === match.rules.bountyThreshold) {
      match.notices.push({ event: { type: 'bounty', position: attacker.movement.position } })
    }
  }
  state.streak = 0
  state.credits += match.rules.deathCredits
  const drop = Math.ceil(state.chips * match.rules.chipDeathShare)
  state.chips -= drop
  syncChipHealth(match, victim)
  for (let index = 0; index < drop; index++) scatter(match, victim, at, { kind: 'chip', amount: 1 }, { reach: 3.2 })
}

function spawnPickup(match: Match, position: Vec3, contents: LootContents, heldFrom?: string) {
  const id = ++match.nextId
  const entity = match.entities.create('pickup-' + id)
  const pickup = match.entities.set(entity, pickupComponent, { id, position, ...contents,
    ...(heldFrom && { heldFrom, heldUntil: match.tick + ticks(match.rules.dropLockout) }) })
  match.entities.set(entity, transform, pickup)
  match.entities.set(entity, lifetime, { until: match.tick + ticks(contents.kind === 'rig' ? match.rules.rigLifetime : match.rules.lootLifetime) })
}

/** One of each rig at the map's supply sites, spread around the list, when the round starts. */
export function placeStartingRigs(match: Match) {
  const arena = operators(match)[0]
  const { supplies } = match.map
  if (!match.rules.startingRigs || !arena || !supplies.length) return
  rigIds.forEach((rig, index) => {
    const site = supplies[Math.floor(index * supplies.length / rigIds.length)]
    const position = groundPosition(arena.world.terrain, site, 1)
    if (position) spawnPickup(match, position, { kind: 'rig', rig })
  })
}

export function scatter(match: Match, arena: Operator, at: Vec3, contents: LootContents, options: { reach?: number; heldFrom?: string } = {}) {
  const angle = match.random() * Math.PI * 2
  const reach = options.reach ?? 2
  const radius = 0.65 + match.random() * (reach - 0.65)
  const offset = vec(Math.cos(angle) * radius, 0, Math.sin(angle) * radius)
  const lastGround = arena.progress.lastGround
  const attempts = [plus(at, offset), at]
  if (lastGround) attempts.push(plus(lastGround, offset), lastGround)
  const { seats, contains } = match.map
  attempts.push(seats[arena.seat].spawn, ...seats.map(site => site.spawn))
  for (const probe of attempts) {
    if (!contains(probe)) continue
    const position = groundPosition(match.terrain, probe, 44)
    if (!position || !canPlace(match.terrain, position, 0.1)) continue
    spawnPickup(match, position, contents, options.heldFrom)
    return
  }
}

const pick = <T>(match: Match, items: readonly T[]) => items[Math.floor(match.random() * items.length)]

/** A field weapon with a full load, or an ability. */
function drawEquipment(match: Match): LootContents {
  if (match.random() < match.rules.supplyAbilityShare) return { kind: 'ability', ability: pick(match, abilityIds) }
  const weapon = pick(match, fieldWeapons)
  const stats = pilotWeapons[weapon]
  return { kind: 'weapon', weapon, ammo: stats.magazine, reserve: stats.reserve * stats.magazine }
}

function takePickup(match: Match, pickup: FieldLoot, collector: string) {
  match.entities.destroy('pickup-' + pickup.id)
  const { id: _id, heldFrom: _from, heldUntil: _until, ...contents } = pickup
  match.notices.push({ owner: collector, event: { type: 'pickup', ...contents } })
}

/**
 * Pilots drive through loot to collect it. Loot a pilot can't use stays on the floor: at weapon capacity a new
 * weapon is swapped in by dropping the selected one while standing on it.
 * A pilot's own drop stays out of its reach for `dropLockout`, and after that until it steps away,
 * so standing on a swap doesn't trade back and forth.
 */
export function collectLoot(match: Match) {
  const players = operators(match)
  for (const pickup of pickups(match)) {
    if (pickup.heldFrom !== undefined && match.tick >= pickup.heldUntil!) {
      const holder = getOperator(match, pickup.heldFrom)
      if (!holder || isDead(holder.vitals) || distance(holder.movement.position, pickup.position) > match.rules.pickupRadius) {
        pickup.heldFrom = pickup.heldUntil = undefined
      }
    }
    for (let index = 0; index < players.length; index++) {
      const arena = players[(match.tick + index) % players.length]
      if (arena.role !== 'pilot' || isDead(arena.vitals) || pickup.heldFrom === arena.id) continue
      const at = arena.movement.position
      if (distance(at, pickup.position) > match.rules.pickupRadius
        || !hasClearPath(arena.world.terrain, plus(at, vec(0, 0.5)), pickup.position)) continue
      if (grant(match, arena, pickup)) {
        takePickup(match, pickup, arena.id)
        break
      }
    }
  }
}

function grant(match: Match, arena: Operator, pickup: FieldLoot) {
  const { arsenal } = arena.weaponControl
  switch (pickup.kind) {
    case 'weapon':
      // A carried weapon takes the rounds as reserve. A new one needs a free slot.
      if (arsenal.slots.length >= weaponSlots && !arsenal.slots.some(slot => slot.weapon === pickup.weapon)) return false
      addWeapon(arsenal, freshSlot(pickup.weapon, pickup.ammo, pickup.reserve))
      return true
    case 'ability': {
      if (droneOf(arena)?.phase !== 'docked' || arena.abilities.equipped === pickup.ability) return false
      const previous = arena.abilities.equipped
      arena.abilities.equipped = pickup.ability
      if (previous) spawnPickup(match, pickup.position, { kind: 'ability', ability: previous }, arena.id)
      return true
    }
    case 'rig': {
      if (arena.rig.id === pickup.rig) return false
      const previous = arena.rig.id
      equipRig(arena, pickup.rig)
      if (previous) spawnPickup(match, pickup.position, { kind: 'rig', rig: previous }, arena.id)
      return true
    }
    case 'chip':
      if (arena.progress.chips >= match.rules.chipCap) return false
      arena.progress.chips = Math.min(match.rules.chipCap, arena.progress.chips + pickup.amount)
      syncChipHealth(match, arena)
      return true
    case 'health':
      if (arena.vitals.value >= arena.vitals.max) return false
      healVitals(arena.vitals, pickup.amount)
      return true
    case 'armor':
      if (arena.armor.value >= arena.armor.max) return false
      arena.armor.value = Math.min(arena.armor.max, arena.armor.value + pickup.amount)
      return true
    case 'ammo':
      if (!arsenal.slots.some(slot => !unlimitedReserve(slot.weapon))) return false
      addAmmo(arsenal, pickup.amount)
      return true
    case 'credits':
      arena.progress.credits += pickup.amount
      return true
  }
}

export function supplyStates(match: Match) {
  return match.entities.values(supplyComponent).map(({ id, position, vitals, ground }) => ({
    id, position, height: position.y - ground.y,
    health: vitals.value, maxHealth: vitals.max,
  }))
}

export function advanceSupplies(match: Match, tick: number) {
  for (const supply of match.entities.values(supplyComponent)) {
    if (tick > supply.landAt) continue
    const height = (supply.dropHeight ?? match.rules.supplyHeight) * (supply.landAt - tick)
      / (supply.dropDuration ?? ticks(match.rules.supplyDescent))
    supply.position = plus(supply.ground, vec(0, height))
    if (tick === supply.landAt) match.notices.push({ event: { type: 'supplyArrival', position: supply.ground } })
  }
  const interval = Math.max(1, ticks(match.rules.supplyInterval))
  const lead = Math.min(ticks(supplyFlight.approach), Math.floor(interval / 2))
  const releaseAt = Math.max(match.supplyAt, tick + lead)
  if (tick >= match.supplyAt - lead && releaseAt < match.endAt && match.entities.values(supplyComponent).length < match.rules.supplyLimit) {
    match.supplyAt = releaseAt + interval
    dispatchSupply(match, releaseAt, tick)
  }

  for (const delivery of deliveries(match)) {
    if (delivery.releaseAt !== tick || supplyOverlapsPilot(match, delivery.release, 1.35, 2.2, 1.35)) continue
    const { id, release } = delivery
    const ground = delivery.ground
    match.entities.create(id)
    const capsule = match.entities.set(id, supplyComponent, {
      world: match, kind: 'structure', id, shape: capsuleShape, center: capsuleCenter, position: release, vitals: createVitals(match.rules.supplyHealth),
      ground, ...(Math.abs(release.y - ground.y - match.rules.supplyHeight) > 0.01 && { dropHeight: release.y - ground.y }),
      landAt: tick + ticks(match.rules.supplyDescent),
    })
    match.entities.set(id, transform, capsule)
    match.entities.set(id, health, capsule.vitals)
    match.entities.set(id, hurtbox, { target: capsule, parts: () => [capsule], offset: capsuleCenter, blocksPiercing: true, scoresKill: false })
    delivery.released = true
  }
}

export function settleFieldLoot(match: Match, tick: number) {
  for (const supply of match.entities.values(supplyComponent)) {
    const floor = groundPosition(match.terrain, supply.ground, 17)
    if (!floor || floor.y >= supply.ground.y - 0.5) continue
    supply.ground = floor
    supply.dropHeight = supply.position.y - floor.y
    supply.dropDuration = Math.max(30, supply.landAt - tick)
    supply.landAt = tick + supply.dropDuration
  }
  for (const delivery of deliveries(match)) {
    if (delivery.released) continue
    const floor = groundPosition(match.terrain, delivery.ground, 17)
    if (floor && floor.y < delivery.ground.y - 0.5) delivery.ground = floor
  }
  for (const loot of pickups(match)) {
    const floor = groundPosition(match.terrain, loot.position, 17)
    if (floor && floor.y < loot.position.y - 0.5) loot.position = floor
  }
}

function supplyOverlapsPilot(match: Match, point: Vec3, radius: number, below: number, above: number) {
  for (const arena of operators(match)) {
    const position = arena.movement.position
    if (!isDead(arena.vitals) && groundDistance(position, point) < radius
      && position.y >= point.y - below && position.y <= point.y + above) return true
  }
  return false
}

function dispatchSupply(match: Match, releaseAt: number, tick: number) {
  const arena = operators(match)[0]
  if (!arena) return
  const { supplies } = match.map
  const offset = Math.floor(match.random() * supplies.length)
  for (let index = 0; index < supplies.length; index++) {
    const site = supplies[(offset + index) % supplies.length]
    const ground = groundPosition(arena.world.terrain, site, 1)
    if (!ground || supplyOverlapsPilot(match, ground, 4, 1, match.rules.supplyHeight + 2)
      || match.entities.values(supplyComponent).some(supply => distance(supply.ground, ground) < 6)) continue
    const center = plus(ground, capsuleCenter)
    if (sweepStage(match.terrain, center, vec(0, 1), capsuleShape, match.rules.supplyHeight)) continue
    const id = 'capsule-' + ++match.nextId
    const flight = match.entities.create('delivery-' + id)
    match.entities.set(flight, delivery, { id, ground,
      release: plus(ground, vec(0, match.rules.supplyHeight)), releaseAt, approach: seconds(releaseAt - tick),
      released: false })
    match.entities.set(flight, lifetime, { until: releaseAt + ticks(supplyFlight.departure) })
    return
  }
}

export function breakSupply(match: Match, id: string, attacker: string) {
  const supply = match.entities.get(id, supplyComponent)
  const player = getOperator(match, attacker)
  if (!supply) return
  match.entities.destroy(id)
  if (!player) return
  const { ground, position } = supply
  match.notices.push({ event: { type: 'supplyBreak', position } })
  for (const contents of supplyContents(match)) scatter(match, player, ground, contents, { reach: 2.6 })
}

/** Rolls what a broken supply drop spills: chips and credits always, the rest by chance. */
export function supplyContents(match: Match): LootContents[] {
  const rules = match.rules
  const between = (min: number, max: number) => min + Math.floor(match.random() * (max - min + 1))
  const contents: LootContents[] = []
  const chips = between(rules.supplyChipsMin, rules.supplyChipsMax)
  for (let index = 0; index < chips; index++) contents.push({ kind: 'chip', amount: 1 })
  if (match.random() < rules.supplyEquipmentChance) contents.push(drawEquipment(match))
  if (rules.supplyRigChance > 0 && match.random() < rules.supplyRigChance) contents.push({ kind: 'rig', rig: pick(match, rigIds) })
  if (match.random() < rules.supplyHealChance) contents.push({ kind: 'health', amount: rules.supplyHeal })
  if (match.random() < rules.supplyArmorChance) contents.push({ kind: 'armor', amount: rules.armor.pickup })
  if (match.random() < rules.supplyAmmoChance) contents.push({ kind: 'ammo', amount: 1 })
  contents.push({ kind: 'credits', amount: between(rules.supplyCreditsMin, rules.supplyCreditsMax) })
  return contents
}

export type { ShopItem }
