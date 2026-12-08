import { getOperator, operators } from './world'
import { createVitals, isDead, type Damage, ticks, seconds } from '../combat/rules'
import { addChips, stripPlating } from '../combat/plating'
import RAPIER from '@dimforge/rapier3d-compat'
import { vec, type Vec3, flat, length, minus, plus, scale, unit } from '../movement/math'
import { delivery, deliveries, pickup as pickupComponent, pickups, supply as supplyComponent, type FieldLoot, type Match, type Operator } from './world'
import { health, hurtbox, lifetime, transform } from '../combat/components'
import { baseModule, droneTuning, droneModules, fieldModules, moduleSiteRespawn, type ModuleId } from '../../content/drone/modules'
import { droneActive, droneOf, mountModule, type HeldModule } from '../combat/drone'
import { radialForce } from '../combat/spatial'
import { type LootContents, supplyFlight } from './ffa'
import { sluiceSeats, sluiceContains, sluiceSupplies, sluiceModuleSites } from '../../content/maps/sluice'
import { groundPosition, canPlace, hasClearPath, sweepStage } from '../physics/stage'

const capsuleShape = new RAPIER.Ball(0.66)

const capsuleCenter = vec(0, 0.66)

export const distance = (a: Vec3, b: Vec3) => length(minus(a, b))

const groundDistance = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z)

export function died(match: Match, id: string, damage: Damage) {
  const victim = getOperator(match, id)!
  if (match.status === 'boss' && id !== match.candidate && damage.source === match.candidate) match.mechKills++
  if (victim.role !== 'pilot' || match.status !== 'live') return
  burstChips(match, victim)
}

/** A destroyed or retired drone drops its chips and modules where it was. */
export function spillDrone(match: Match, owner: string, at: Vec3, chips: number, modules: readonly HeldModule[]) {
  const pilot = getOperator(match, owner)
  if (!pilot || match.status !== 'live') return
  for (const { module, charge } of modules) scatter(match, pilot, at, { kind: 'module', module, charge }, { reach: 1.4 })
  for (let index = 0; index < chips; index++) scatter(match, pilot, at, { kind: 'chip', amount: 1 }, { reach: 2.4 })
  if (chips) match.notices.push({ event: { type: 'chips', transfer: 'burst', target: owner, count: chips, position: at } })
}

/** A docking drone hands its chips to its pilot. Anything over the cap spills at the pilot's feet. */
export function deliverDroneChips(match: Match, owner: string, chips: number) {
  const pilot = getOperator(match, owner)
  if (!pilot || match.status !== 'live') return
  const spilled = addChips(pilot.plating, chips)
  for (let index = 0; index < spilled; index++) scatter(match, pilot, pilot.movement.position, { kind: 'chip', amount: 1 })
  match.notices.push({ owner, event: { type: 'chips', transfer: 'drone', target: owner, count: chips - spilled, position: pilot.movement.position } })
}

/** Scatters everything a pilot carries in a ring around it. */
export function burstChips(match: Match, victim: Operator) {
  const count = stripPlating(victim.plating)
  if (!count) return
  const at = victim.movement.position
  for (let index = 0; index < count; index++) {
    scatter(match, victim, at, { kind: 'chip', amount: 1 }, { reach: 3.2, heldFrom: victim.id })
  }
  match.notices.push({ event: { type: 'chips', transfer: 'burst', target: victim.id, count, position: at } })
}

/**
 * Routes chips knocked off a pilot's plating. A blade hands them to the attacker, up to its cap.
 * Anything else, and any overflow, spills along the hit.
 */
export function knockChips(match: Match, damage: Damage, knocked: number, direction: Vec3 | undefined) {
  const victim = getOperator(match, damage.target)
  if (!victim || match.status !== 'live') return
  const at = victim.movement.position
  const attacker = damage.delivery === 'melee' && damage.source !== damage.target ? getOperator(match, damage.source) : undefined
  const stealing = attacker && attacker.role === 'pilot' && !isDead(attacker.vitals)
  const spilled = stealing ? addChips(attacker.plating, knocked) : knocked
  const stolen = knocked - spilled
  if (stolen) {
    match.notices.push({ event: { type: 'chips', transfer: 'steal', source: attacker!.id, target: victim.id, count: stolen, position: at, direction } })
  }
  if (!spilled) return
  const toward = direction && flat(direction)
  for (let index = 0; index < spilled; index++) {
    scatter(match, victim, at, { kind: 'chip', amount: 1 }, { toward, heldFrom: victim.id })
  }
  match.notices.push({ event: { type: 'chips', transfer: 'strip', target: victim.id, count: spilled, position: at,
    ...(damage.source !== damage.target && getOperator(match, damage.source) && { source: damage.source }), direction } })
}
function spawnPickup(match: Match, position: Vec3, contents: LootContents, site?: number, heldFrom?: string) {
  const id = ++match.nextId
  const entity = match.entities.create('pickup-' + id)
  const pickup = match.entities.set(entity, pickupComponent, { id, position, ...contents, site,
    ...(heldFrom && { heldFrom, heldUntil: match.tick + ticks(match.rules.ownChipLockout) }) })
  match.entities.set(entity, transform, pickup)
  if (site === undefined) match.entities.set(entity, lifetime, { until: match.tick + ticks(match.rules.lootLifetime) })
}

interface ScatterOptions {
  /** Flat direction that biases where the loot lands. */
  toward?: Vec3
  /** Outer ring radius around the origin. */
  reach?: number
  /** The pilot that can't collect it during the lockout. */
  heldFrom?: string
}

export function scatter(match: Match, arena: Operator, at: Vec3, contents: LootContents, options: ScatterOptions = {}) {
  const angle = match.random() * Math.PI * 2
  const reach = options.reach ?? 2
  const radius = 0.65 + match.random() * (reach - 0.65)
  const toward = options.toward && length(options.toward) > 1e-6 ? unit(options.toward) : undefined
  const throwDistance = toward ? 1.2 + match.random() * 2.8 : 0
  const offset = plus(vec(Math.cos(angle) * radius * (toward ? 0.55 : 1), 0, Math.sin(angle) * radius * (toward ? 0.55 : 1)),
    toward ? scale(toward, throwDistance) : vec())
  const lastGround = arena.progress.lastGround
  const attempts = [plus(at, offset), at]
  if (lastGround) attempts.push(plus(lastGround, offset), lastGround)
  attempts.push(sluiceSeats[arena.seat].spawn, ...sluiceSeats.map(site => site.spawn))
  for (const probe of attempts) {
    if (!sluiceContains(probe)) continue
    const position = groundPosition(match.terrain, probe, 44)
    if (!position || !canPlace(match.terrain, position, 0.1)) continue
    spawnPickup(match, position, contents, undefined, options.heldFrom)
    return
  }
}

export function resetModuleSites(match: Match, tick: number) {
  match.moduleSites.splice(0, match.moduleSites.length, ...sluiceModuleSites.map(() => tick))
}

export function advanceModuleSites(match: Match, tick: number) {
  for (const [site, availableAt] of match.moduleSites.entries()) {
    if (tick < availableAt) continue
    const position = groundPosition(match.terrain, sluiceModuleSites[site], 14)
    if (!position || !canPlace(match.terrain, position, 0.1)) continue
    spawnPickup(match, position, drawModule(match), site)
    match.moduleSites[site] = Infinity
  }
}

function drawModule(match: Match): LootContents {
  if (!match.modulePool.length) match.modulePool.push(...fieldModules)
  const module = match.modulePool.splice(Math.floor(match.random() * match.modulePool.length), 1)[0]
  return { kind: 'module', module, charge: droneTuning.charge }
}

function takePickup(match: Match, pickup: FieldLoot, collector: string) {
  match.entities.destroy('pickup-' + pickup.id)
  if (pickup.site !== undefined) match.moduleSites[pickup.site] = match.tick + ticks(moduleSiteRespawn)
  const { id: _id, site: _site, heldFrom: _from, heldUntil: _until, ...contents } = pickup
  match.notices.push({ owner: collector, event: { type: 'pickup', ...contents } })
}

/**
 * Pilots drive through loot to collect it. A module swaps onto a docked drone.
 * A drone that is out collects what it touches, up to its hold, and delivers it on docking.
 */
export function collectLoot(match: Match) {
  const players = operators(match)
  for (const pickup of pickups(match)) {
    for (let index = 0; index < players.length; index++) {
      const arena = players[(match.tick + index) % players.length]
      if (arena.role !== 'pilot' || isDead(arena.vitals) || pickup.heldFrom === arena.id && match.tick < pickup.heldUntil!) continue
      const drone = droneOf(arena)
      if (collectByPilot(arena, pickup) || drone && collectByDrone(drone, pickup)) {
        takePickup(match, pickup, arena.id)
        break
      }
    }
  }

  function collectByPilot(arena: Operator, pickup: FieldLoot) {
    const at = arena.movement.position
    if (distance(at, pickup.position) > match.rules.pickupRadius
      || !hasClearPath(arena.world.terrain, plus(at, vec(0, 0.5)), pickup.position)) return false
    if (pickup.kind === 'module') {
      if (droneOf(arena)?.phase !== 'docked') return false
      mountModule(arena, { module: pickup.module, charge: pickup.charge })
      return true
    }
    if (arena.plating.chips >= arena.plating.cap) return false
    addChips(arena.plating, pickup.amount)
    return true
  }

  function collectByDrone(drone: NonNullable<ReturnType<typeof droneOf>>, pickup: FieldLoot) {
    if (!droneActive(drone) || distance(drone.pose.position, pickup.position) > droneTuning.collectRadius) return false
    if (pickup.kind === 'module') {
      if (drone.carried) return false
      drone.carried = { module: pickup.module, charge: pickup.charge }
      return true
    }
    if (drone.chips >= droneTuning.holdChips) return false
    drone.chips += pickup.amount
    return true
  }
}

/** Loose chips inside a drone's field drift toward its center, so a Hook drone can gather a spill. */
export function pullLoot(match: Match) {
  const fields = match.entities.query(radialForce, transform)
  const pull = droneModules.hook.deployed.chipPull
  for (const loot of pickups(match)) {
    if (loot.kind !== 'chip') continue
    let moved = false
    for (const [, field, pose] of fields) {
      const offset = minus(pose.position, loot.position)
      const gap = length(offset)
      if (gap >= field.radius || gap < 0.05 || !hasClearPath(match.terrain, loot.position, pose.position)) continue
      loot.position = plus(loot.position, scale(unit(offset), Math.min(gap, pull / 60)))
      moved = true
      break
    }
    if (moved || loot.site !== undefined) continue
    // Chips released from a field fall back to the floor below.
    const floor = groundPosition(match.terrain, loot.position, 40)
    if (floor && floor.y < loot.position.y - 0.05) loot.position = plus(loot.position, vec(0, -Math.min(loot.position.y - floor.y, 0.4)))
  }
}

export { baseModule, type ModuleId }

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
  const { supplyChipsMin, supplyChipsMax } = match.rules
  const count = supplyChipsMin + Math.floor(match.random() * (supplyChipsMax - supplyChipsMin + 1))
  match.notices.push({ event: { type: 'supplyBreak', position } })
  for (let index = count; index > 0; index--) scatter(match, player, ground, { kind: 'chip', amount: 1 }, { reach: 2.6 })
}
