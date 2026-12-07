import { getOperator, operators } from './world'
import { createVitals, healVitals, resizeVitals, isDead, type Damage, ticks, seconds } from '../combat/rules'
import RAPIER from '@dimforge/rapier3d-compat'
import { vec, type Vec3, length, minus, plus } from '../movement/math'
import { delivery, deliveries, pickup as pickupComponent, pickups, supply as supplyComponent, type Match, type Operator } from './world'
import { health, hurtbox, lifetime, transform } from '../combat/components'
import { cardPickupRefillSeconds, fieldEquipment, starterEquipment } from '../../content/combat/equipment'
import { enqueueCard, weaponCard } from '../combat/pilot'
import { type LootContents, supplyFlight } from './ffa'
import { sluiceSeats, sluiceContains, sluiceSupplies, sluiceCardSites } from '../../content/maps/sluice'
import { groundPosition, canPlace, hasClearPath, sweepStage } from '../physics/stage'

const capsuleShape = new RAPIER.Ball(0.66)

const capsuleCenter = vec(0, 0.66)

export const distance = (a: Vec3, b: Vec3) => length(minus(a, b))

const groundDistance = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z)

export function streakPayout(match: Match, streak: number) {
  return Math.min(match.rules.bountyCap, streak * match.rules.bountyCredits)
}

export function refillPilotEquipment(match: Match, arena: Operator) {
  if (arena.role !== 'pilot') return
  const arsenal = arena.weaponControl.arsenal
  const wasEmpty = !arsenal.cards.length
  for (const choice of arena.nextLife.splice(0)) enqueueCard(arsenal, weaponCard(choice), ++match.nextCardId)
  if (!arsenal.cards.length) enqueueCard(arsenal, weaponCard(starterEquipment), ++match.nextCardId, true)
  if (wasEmpty) arsenal.selected = arsenal.cards[0].id
}

export function died(match: Match, id: string, damage: Damage) {
  const victim = getOperator(match, id)!
  if (match.status === 'boss' && id !== match.candidate && damage.source === match.candidate) match.mechKills++
  if (victim.role !== 'pilot' || match.status !== 'live' && match.status !== 'boss') return
  const at = victim.movement.position
  const arsenal = victim.weaponControl.arsenal
  for (const { id: cardId, equipment, ammo, reserve, starter } of arsenal.cards) {
    if (!starter && ammo + reserve > 0) scatter(match, victim, at, { kind: 'card', cardId, equipment, ammo, reserve })
  }
  arsenal.cards.length = 0
  arsenal.selected = 0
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
  const drop = Math.ceil(victim.progress.chips / 3)
  state.chips -= drop
  resizeVitals(victim.vitals, match.rules.baseHealth + state.chips * match.rules.chipHealth)
  for (let index = 0; index < drop; index++) scatter(match, victim, at, { kind: 'chip', amount: 1 })
}

function spawnPickup(match: Match, position: Vec3, contents: LootContents, site?: number) {
  const id = ++match.nextId
  const entity = match.entities.create('pickup-' + id)
  const pickup = match.entities.set(entity, pickupComponent, { id, position, ...contents, site })
  match.entities.set(entity, transform, pickup)
  if (site === undefined) match.entities.set(entity, lifetime, { until: match.tick + ticks(match.rules.lootLifetime) })
}

export function scatter(match: Match, arena: Operator, at: Vec3, contents: LootContents) {
  const angle = match.random() * Math.PI * 2
  const radius = 0.65 + match.random() * 1.35
  const offset = vec(Math.cos(angle) * radius, 0, Math.sin(angle) * radius)
  const lastGround = arena.progress.lastGround
  const attempts = [plus(at, offset), at]
  if (lastGround) attempts.push(plus(lastGround, offset), lastGround)
  attempts.push(sluiceSeats[arena.seat].spawn, ...sluiceSeats.map(site => site.spawn))
  for (const probe of attempts) {
    if (!sluiceContains(probe)) continue
    const position = groundPosition(match.terrain, probe, 44)
    if (!position || !canPlace(match.terrain, position, 0.1)) continue
    spawnPickup(match, position, contents)
    return
  }
}

export function resetCardSites(match: Match, tick: number) {
  match.cardSites.splice(0, match.cardSites.length, ...sluiceCardSites.map(() => tick))
}

export function advanceCardSites(match: Match, tick: number) {
  for (const [site, availableAt] of match.cardSites.entries()) {
    if (tick < availableAt) continue
    const position = groundPosition(match.terrain, sluiceCardSites[site], 14)
    if (!position || !canPlace(match.terrain, position, 0.1)) continue
    spawnPickup(match, position, drawCard(match), site)
    match.cardSites[site] = Infinity
  }
}

function drawCard(match: Match): LootContents {
  if (!match.cardPool.length) match.cardPool.push(...fieldEquipment)
  const choice = match.cardPool.splice(Math.floor(match.random() * match.cardPool.length), 1)[0]
  return { kind: 'card', cardId: ++match.nextCardId, ...weaponCard(choice) }
}

export function collectLoot(match: Match) {
  const players = operators(match)
  for (const pickup of pickups(match)) {
    for (let index = 0; index < players.length; index++) {
      const arena = players[(match.tick + index) % players.length]
      const at = arena.movement.position
      if (arena.role !== 'pilot' || isDead(arena.vitals)
        || distance(at, pickup.position) > match.rules.pickupRadius
        || !hasClearPath(arena.world.terrain, plus(at, vec(0, 0.5)), pickup.position)) continue
      if (pickup.kind === 'card') {
        enqueueCard(arena.weaponControl.arsenal, pickup, pickup.cardId)
      } else if (pickup.kind === 'chip') {
        if (arena.progress.chips >= match.rules.chipCap) continue
        arena.progress.chips = Math.min(match.rules.chipCap, arena.progress.chips + pickup.amount)
        resizeVitals(arena.vitals, match.rules.baseHealth + arena.progress.chips * match.rules.chipHealth)
      } else if (pickup.kind === 'credits') arena.progress.credits += pickup.amount
      else {
        if (arena.vitals.value >= arena.vitals.max) continue
        healVitals(arena.vitals, pickup.amount)
      }
      match.entities.destroy('pickup-' + pickup.id)
      if (pickup.site !== undefined) match.cardSites[pickup.site] = match.tick + ticks(cardPickupRefillSeconds)
      const { id: _id, site: _site, ...contents } = pickup
      match.notices.push({ owner: arena.id, event: { type: 'pickup', ...contents } })
      break
    }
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
  const offset = Math.floor(match.random() * sluiceSupplies.length)
  for (let index = 0; index < sluiceSupplies.length; index++) {
    const site = sluiceSupplies[(offset + index) % sluiceSupplies.length]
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
  const { supplyChipsMin, supplyChipsMax, supplyHealChance, supplyHeal } = match.rules
  const roll = (min: number, max: number) => min + Math.floor(match.random() * (max - min + 1))
  match.notices.push({ event: { type: 'supplyBreak', position } })
  for (let index = roll(supplyChipsMin, supplyChipsMax); index > 0; index--) scatter(match, player, ground, { kind: 'chip', amount: 1 })
  if (match.random() < match.rules.supplyWeaponChance) scatter(match, player, ground, drawCard(match))
  scatter(match, player, ground, { kind: 'credits', amount: roll(match.rules.supplyCreditsMin, match.rules.supplyCreditsMax) })
  if (match.random() < supplyHealChance) scatter(match, player, ground, { kind: 'health', amount: supplyHeal })
}
