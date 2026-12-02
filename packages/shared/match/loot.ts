import { createVitals, healVitals, isDead, resizeVitals, type Damage, ticks, seconds } from '../combat/rules'
import RAPIER from '@dimforge/rapier3d-compat'
import { vec, type Vec3, length, minus, plus } from '../movement/math'
import type { Match, Operator } from './world'
import type { ShopRequest } from './protocol'
import { coreAbilityIds, pilotAbilities, abilityIds } from '../../content/abilities/pilot'
import { pilotWeapons, secondaryWeapons } from '../../content/weapons/pilot'
import { setSecondary, equipSecondary } from '../combat/weapons'
import { equipAbility } from '../combat/casting'
import { finishBoss } from './boss'
import { type LootContents, type ProgressEvent, supplyFlight } from './ffa'
import { sluiceSeats, sluiceContains, sluiceSupplies } from '../../content/maps/sluice'
import { groundPosition, canPlace, hasClearPath, sweepStage } from '../physics/stage'

const capsuleShape = new RAPIER.Ball(0.66)

const capsuleCenter = vec(0, 0.66)

export const distance = (a: Vec3, b: Vec3) => length(minus(a, b))

const groundDistance = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z)

export function transact(match: Match, arena: Operator, request: ShopRequest) {
  if (match.status !== 'live' || !isDead(arena.vitals) || arena.state.revision !== request.revision) return false
  const state = arena.progress
  if (request.ability && !match.solo?.experimentalAbilities && !coreAbilityIds.includes(request.ability)) return false
  const cost = request.weapon ? pilotWeapons[request.weapon].price : pilotAbilities[request.ability].price
  if (state.credits < cost) return false
  if (request.weapon) {
    if (arena.state.arsenal.secondary?.weapon === request.weapon) return false
    setSecondary(arena, request.weapon)
  } else if (!equipAbility(arena, request.ability, request.slot)) return false
  state.credits -= cost
  return true
}

export function streakPayout(match: Match, streak: number) {
  return Math.min(match.rules.bountyCap, streak * match.rules.bountyCredits)
}

export function died(match: Match, id: string, damage: Damage) {
  if (match.status === 'boss') {
    if (id === match.candidate) finishBoss(match, 'pilots')
    else if (damage.source === match.candidate) match.mechKills++
    return
  }
  const victim = match.pilots.get(id)!
  const state = victim.progress
  const killer = damage.source !== id ? match.pilots.get(damage.source)?.progress : undefined
  if (killer) {
    killer.streak++
    killer.credits += match.rules.killCredits + Math.min(match.rules.streakCap, killer.streak * match.rules.streakCredits)
      + streakPayout(match, state.streak)
    if (killer.streak === match.rules.bountyThreshold) {
      match.notices.push({ event: { type: 'bounty', position: match.pilots.get(damage.source)!.movement.position } })
    }
  }
  state.streak = 0
  state.credits += match.rules.deathCredits
  const drop = Math.ceil(state.chips / 3)
  state.chips -= drop
  resizeVitals(victim.vitals, match.rules.baseHealth + state.chips * match.rules.chipHealth)
  const at = victim.movement.position
  for (let index = 0; index < drop; index++) scatter(match, victim, at, { kind: 'chip', amount: 1 })
}

export function scatter(match: Match, arena: Operator, at: Vec3, contents: LootContents, owner?: string) {
  const random = contents.kind === 'ability' ? match.abilityRandom : match.random
  const angle = random() * Math.PI * 2
  const radius = contents.kind === 'ability' ? 1.85 + random() * 0.55 : 0.65 + random() * 1.03
  const offset = vec(Math.cos(angle) * radius, 0, Math.sin(angle) * radius)
  const lastGround = arena.progress.lastGround
  const attempts = [plus(at, offset), at]
  if (!owner && contents.kind === 'chip') {
    if (lastGround) attempts.push(plus(lastGround, offset), lastGround)
    attempts.push(sluiceSeats[arena.seat].spawn)
  }
  for (const probe of attempts) {
    if (!sluiceContains(probe)) continue
    const position = groundPosition(arena.world.terrain, probe, 44)
    if (!position || !canPlace(arena.world.terrain, position, 0.1)) continue
    const id = ++match.nextId
    match.loot.set(id, { id, position, ...contents, owner, expires: match.tick + ticks(match.rules.lootLifetime),
      lockedUntil: match.tick + ticks(match.rules.pickupGrace) })
    return
  }
}

export function collectLoot(match: Match) {
  const players = [...match.pilots.values()]
  const swapped = new Set<string>()
  for (const [id, pickup] of match.loot) {
    if (match.tick >= pickup.expires) {
      match.loot.delete(id)
      continue
    }
    for (let index = 0; index < players.length; index++) {
      const arena = players[(match.tick + index) % players.length]
      const { currentInput } = arena
      const at = arena.movement.position
      if (isDead(arena.vitals) || pickup.owner === arena.id && match.tick < pickup.lockedUntil
        || distance(at, pickup.position) > match.rules.pickupRadius
        || !hasClearPath(arena.world.terrain, plus(at, vec(0, 0.5)), pickup.position)) continue
      const state = arena.progress
      if (pickup.kind === 'weapon') {
        if (!equipSecondary(arena, pickup.weapon)) continue
      } else if (pickup.kind === 'ability') {
        const replace = currentInput.combat.replaceAbility && !swapped.has(arena.id) ? currentInput.combat.abilitySlot : undefined
        if (!equipAbility(arena, pickup.ability, replace)) continue
        if (replace !== undefined) swapped.add(arena.id)
      } else if (pickup.kind === 'chip') {
        if (state.chips >= match.rules.chipCap) continue
        state.chips = Math.min(match.rules.chipCap, state.chips + pickup.amount)
        resizeVitals(arena.vitals, match.rules.baseHealth + state.chips * match.rules.chipHealth)
      } else if (pickup.kind === 'credits') state.credits += pickup.amount
      else {
        if (arena.vitals.value >= arena.vitals.max) continue
        healVitals(arena.vitals, pickup.amount)
      }
      match.loot.delete(id)
      const event: ProgressEvent = pickup.kind === 'ability'
        ? { type: 'pickup', kind: 'ability', ability: pickup.ability, position: pickup.position }
        : { type: 'pickup', kind: pickup.kind, position: pickup.position }
      match.notices.push({ owner: arena.id, event })
      break
    }
  }
}

export function supplyStates(match: Match) {
  return [...match.structures.values()].map(({ id, position, vitals, ground }) => ({
    id, position, height: position.y - ground.y,
    health: vitals.value, maxHealth: vitals.max,
  }))
}

export function advanceSupplies(match: Match, tick: number) {
  for (const supply of match.structures.values()) {
    if (tick > supply.landAt) continue
    const height = (supply.dropHeight ?? match.rules.supplyHeight) * (supply.landAt - tick)
      / (supply.dropDuration ?? ticks(match.rules.supplyDescent))
    supply.position = plus(supply.ground, vec(0, height))
    if (tick === supply.landAt) match.notices.push({ event: { type: 'supplyArrival', position: supply.ground } })
  }
  while (match.deliveries.length && tick >= match.deliveries[0].releaseAt + ticks(supplyFlight.departure)) {
    match.deliveries.shift()
  }
  const interval = Math.max(1, ticks(match.rules.supplyInterval))
  const lead = Math.min(ticks(supplyFlight.approach), Math.floor(interval / 2))
  const releaseAt = Math.max(match.supplyAt, tick + lead)
  if (tick >= match.supplyAt - lead && releaseAt < match.endAt && match.structures.size < match.rules.supplyLimit) {
    match.supplyAt = releaseAt + interval
    dispatchSupply(match, releaseAt, tick)
  }

  for (const delivery of match.deliveries) {
    if (delivery.releaseAt !== tick || supplyOverlapsPilot(match, delivery.release, 1.35, 2.2, 1.35)) continue
    const { id, release } = delivery
    const ground = delivery.ground
    match.structures.set(id, {
      kind: 'structure', id, shape: capsuleShape, center: capsuleCenter, position: release, vitals: createVitals(match.rules.supplyHealth),
      ground, ...(Math.abs(release.y - ground.y - match.rules.supplyHeight) > 0.01 && { dropHeight: release.y - ground.y }),
      landAt: tick + ticks(match.rules.supplyDescent),
    })
    delivery.released = true
  }
}

export function settleFieldLoot(match: Match, tick: number) {
  for (const supply of match.structures.values()) {
    const floor = groundPosition(match.terrain, supply.ground, 17)
    if (!floor || floor.y >= supply.ground.y - 0.5) continue
    supply.ground = floor
    supply.dropHeight = supply.position.y - floor.y
    supply.dropDuration = Math.max(30, supply.landAt - tick)
    supply.landAt = tick + supply.dropDuration
  }
  for (const delivery of match.deliveries) {
    if (delivery.released) continue
    const floor = groundPosition(match.terrain, delivery.ground, 17)
    if (floor && floor.y < delivery.ground.y - 0.5) delivery.ground = floor
  }
  for (const loot of match.loot.values()) {
    const floor = groundPosition(match.terrain, loot.position, 17)
    if (floor && floor.y < loot.position.y - 0.5) loot.position = floor
  }
}

function supplyOverlapsPilot(match: Match, point: Vec3, radius: number, below: number, above: number) {
  for (const arena of match.pilots.values()) {
    const position = arena.movement.position
    if (!isDead(arena.vitals) && groundDistance(position, point) < radius
      && position.y >= point.y - below && position.y <= point.y + above) return true
  }
  return false
}

function dispatchSupply(match: Match, releaseAt: number, tick: number) {
  const arena = match.pilots.values().next().value
  if (!arena) return
  const offset = Math.floor(match.random() * sluiceSupplies.length)
  for (let index = 0; index < sluiceSupplies.length; index++) {
    const site = sluiceSupplies[(offset + index) % sluiceSupplies.length]
    const ground = groundPosition(arena.world.terrain, site, 1)
    if (!ground || supplyOverlapsPilot(match, ground, 4, 1, match.rules.supplyHeight + 2)
      || [...match.structures.values()].some(supply => distance(supply.ground, ground) < 6)) continue
    const center = plus(ground, capsuleCenter)
    if (sweepStage(match.terrain, center, vec(0, 1), capsuleShape, match.rules.supplyHeight)) continue
    match.deliveries.push({ id: 'capsule-' + ++match.nextId, ground,
      release: plus(ground, vec(0, match.rules.supplyHeight)), releaseAt, approach: seconds(releaseAt - tick),
      released: false })
    return
  }
}

export function breakSupply(match: Match, id: string, attacker: string) {
  const supply = match.structures.get(id)
  const player = match.pilots.get(attacker)
  if (!supply || !player) return
  match.structures.delete(id)
  const { ground, position } = supply
  const { supplyChipsMin, supplyChipsMax, supplyWeaponChance, supplyHealChance, supplyHeal,
    supplyCreditsMin, supplyCreditsMax } = match.rules
  const roll = (min: number, max: number) => min + Math.floor(match.random() * (max - min + 1))
  match.notices.push({ event: { type: 'supplyBreak', position } })
  for (let index = roll(supplyChipsMin, supplyChipsMax); index > 0; index--) scatter(match, player, ground, { kind: 'chip', amount: 1 })
  if (match.random() < supplyWeaponChance) {
    if (!match.weaponPool.length) match.weaponPool.push(...secondaryWeapons)
    const weapon = match.weaponPool.splice(roll(0, match.weaponPool.length - 1), 1)[0]
    scatter(match, player, ground, { kind: 'weapon', weapon })
  }
  scatter(match, player, ground, match.random() < supplyHealChance ? { kind: 'health', amount: supplyHeal }
    : { kind: 'credits', amount: roll(supplyCreditsMin, supplyCreditsMax) })
  if (!match.abilityPool.length) match.abilityPool.push(...(match.solo?.experimentalAbilities ? abilityIds : coreAbilityIds))
  const ability = match.abilityPool.splice(Math.floor(match.abilityRandom() * match.abilityPool.length), 1)[0]
  scatter(match, player, ground, { kind: 'ability', ability })
}
