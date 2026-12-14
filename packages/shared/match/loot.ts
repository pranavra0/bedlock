import { component } from '../ecs/world'
import { heavensBell as bell } from '../../content/match/bell'
import { activeShift, gravityShift } from '../combat/gravity'
import { getOperator, operators } from './world'
import { createVitals, healVitals, isDead, type Damage, clamp, ticks, seconds } from '../combat/rules'
import RAPIER from '@dimforge/rapier3d-compat'
import { vec, type Vec3, dot, length, minus, plus, scale, unit } from '../movement/math'
import { TICK } from '../movement/tuning'
import { delivery, deliveries, pickup as pickupComponent, pickups, supply as supplyComponent, type FieldLoot, type Match, type Operator } from './world'
import { publish } from './rivalries'
import { contactSphere, health, hurtbox, lifetime, ownership, transform } from '../combat/components'
import { bladeBat, orbitPull, orbitRelease, steer, radialForce, swordResponse } from '../combat/spatial'
import { abilityCue } from '../combat/events'
import { addAmmo, addWeapon, freshArsenal, unlimitedReserve, freshSlot, type WeaponSlot } from '../combat/pilot'
import { droneOf } from '../combat/drone'
import { barrage } from '../combat/orbital'
import { fieldWeapons, pilotWeapons, weaponSlots } from '../../content/weapons/pilot'
import { abilityIds, type Ability } from '../../content/abilities/pilot'
import { pickupCharges } from '../../content/maps/arena'
import { equipAbility } from '../combat/abilities'
import { legendaryHunt, relics, rigIds } from '../../content/rigs/pilot'
import { equipRig } from '../combat/rig'
import { patchCap, patchIds, patchSpill, spillable, type Patch } from '../../content/patches/pilot'
import { outstanding } from './hospital'
import { hospital } from '../../content/match/hospital'
import { treatment } from './services'
import { addPatches, magazineSize } from '../combat/patches'
import { applyRoleProfile } from '../combat/combatant'
import { type LootContents, supplyFlight } from './ffa'
import { groundPosition, canPlace, cut, distanceToTerrain, hasClearPath, sweepStage } from '../physics/stage'
import { burstCrate } from './field-loot'

const capsuleShape = new RAPIER.Ball(0.66)

const capsuleCenter = vec(0, 0.66)

export const distance = (a: Vec3, b: Vec3) => length(minus(a, b))

const groundDistance = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z)

/** Kill streaks and outstanding hospital bills increase the patch spill on death. */
export const hasBounty = (match: Match, arena: Operator) => arena.progress.streak >= match.rules.bountyThreshold || Boolean(outstanding(match, arena.id))

/** One carried patch picked at random, weighted by how many of each the pilot carries. Down-patches never spill. */
function drawCarried(match: Match, arena: Operator): Patch | undefined {
  const total = spillable(arena.patches)
  if (!total) return undefined
  let roll = Math.floor(match.random() * total)
  return patchIds.find(id => (roll -= Math.max(0, arena.patches[id])) < 0)
}

/** Where a pilot's patches fly out from. */
const spillPoint = (arena: Operator) => plus(arena.movement.position, vec(0, 0.9))

/** A popped patch: up and out in a random direction. */
export function pop(match: Match, strength = 1) {
  const angle = match.random() * Math.PI * 2
  const speed = patchSpill.pop.speed * (0.6 + 0.4 * match.random()) * strength
  return vec(Math.cos(angle) * speed, patchSpill.pop.lift * (0.8 + 0.4 * match.random()), Math.sin(angle) * speed)
}

export type SpillVerb = 'damage' | 'launch' | 'spike' | 'parry' | 'death' | 'bounty death' | 'rig overflow'

/**
 * Takes up to `count` random patches off the pilot and throws each from its chest at `velocity()`. They stay out
 * of its own reach for the lockout.
 */
function spillPatches(match: Match, arena: Operator, verb: SpillVerb, count: number, velocity: () => Vec3) {
  const at = spillPoint(arena)
  for (let index = 0; index < count; index++) {
    const patch = drawCarried(match, arena)
    if (!patch) return
    addPatches(arena, patch, -1)
    spawnPickup(match, at, { kind: 'patch', patch }, arena.id, velocity())
    match.notices.push({ owner: arena.id, event: { type: 'spill', patch, position: at } })
    arena.progress.spilled++
    match.onPatchSpill?.(verb)
  }
}

/** Loaded pilots leak: past `leak.carried` patches, the damage per spill shrinks in proportion. */
const leakDamage = (arena: Operator) =>
  patchSpill.damage * patchSpill.leak.carried / Math.max(patchSpill.leak.carried, spillable(arena.patches))

/**
 * Hostile damage in the live FFA pops patches out: one for every `patchSpill.damage` points taken. The remainder
 * carries over to the next hit and resets on death. A heavy is left to its launch (`knockPatches`). A pilot carrying
 * more than `leak.carried` needs less damage per patch (`leakDamage`).
 */
export function spillOnHit(match: Match, damage: Damage, amount: number) {
  const victim = getOperator(match, damage.target)
  if (match.status !== 'live' || !victim || damage.source === damage.target
    || !getOperator(match, damage.source) || (damage.delivery === 'melee' && damage.heavy)) return
  victim.progress.spill += amount
  const threshold = leakDamage(victim)
  const count = Math.floor(victim.progress.spill / threshold)
  if (!count) return
  victim.progress.spill -= count * threshold
  spillPatches(match, victim, 'damage', count, () => pop(match))
}

/**
 * A blade launch knocks patches out along the launch line, so the attacker chasing it collects them. A spike
 * drives them down at the ground under the victim. A loaded victim loses one more for every `leak.knockPer` carried.
 */
export function knockPatches(match: Match, id: string, kind: 'launch' | 'spike', direction: Vec3) {
  const victim = getOperator(match, id)
  if (match.status !== 'live' || !victim || isDead(victim.vitals)) return
  const { count, speed, spread } = patchSpill[kind]
  const extra = Math.floor(spillable(victim.patches) / patchSpill.leak.knockPer)
  spillPatches(match, victim, kind, count + extra, () => plus(scale(direction, speed * (0.85 + 0.3 * match.random())),
    vec((match.random() - 0.5) * 2 * spread, (match.random() - 0.5) * spread, (match.random() - 0.5) * 2 * spread)))
}

/** A parry takes patches straight from the attacker. At the cap the parrier gets them thrown its way instead. */
export function stealPatch(match: Match, defenderId: string, attackerId: string) {
  const defender = getOperator(match, defenderId)
  const attacker = getOperator(match, attackerId)
  if (match.status !== 'live' || !defender || !attacker
    || isDead(defender.vitals) || isDead(attacker.vitals)) return
  for (let index = 0; index < patchSpill.parry; index++) {
    const patch = drawCarried(match, attacker)
    if (!patch) return
    addPatches(attacker, patch, -1)
    const from = spillPoint(attacker)
    match.notices.push({ owner: attacker.id, event: { type: 'spill', patch, position: from } })
    attacker.progress.spilled++
    defender.progress.stolen++
    match.onPatchSpill?.('parry')
    if (addPatches(defender, patch, 1)) {
      publish(match, { kind: 'theft', actor: defender.id, target: attacker.id, item: patch })
      match.notices.push({ owner: defender.id, event: { type: 'steal', patch, position: spillPoint(defender) } })
    } else {
      const toward = unit(minus(spillPoint(defender), from))
      spawnPickup(match, from, { kind: 'patch', patch }, attacker.id, plus(scale(toward, 8), vec(0, 4)))
    }
  }
}

/** A parry sends eligible loose patches toward the defender along a clear path. */
export function pullPatches(match: Match, id: string) {
  const arena = getOperator(match, id)
  if (match.status !== 'live' || !arena || isDead(arena.vitals)) return
  const at = spillPoint(arena)
  const { radius, speed, catchDelay } = patchSpill.parryPull
  for (const loot of pickups(match)) {
    if (loot.kind !== 'patch' || loot.down || loot.heldFrom === id
      || loot.batUntil !== undefined && match.tick < loot.batUntil && loot.battedBy !== id
      || arena.patches[loot.patch] >= patchCap(arena.rig.id, loot.patch)) continue
    const point = loot.velocity ? loot.position : plus(loot.position, vec(0, patchSpill.bat.height))
    const toward = minus(at, point)
    const gap = length(toward)
    if (gap <= cut || gap > radius || !hasClearPath(match.terrain, point, at)) continue
    loot.position = point
    const travel = gap / speed
    loot.velocity = plus(scale(toward, 1 / travel), vec(0, patchSpill.gravity * travel / 2))
    loot.looseUntil = Math.max(loot.looseUntil ?? 0, match.tick + ticks(catchDelay))
  }
}

/** After a rig swap, patches over the new rig's caps pop out. */
function shedOverflow(match: Match, arena: Operator) {
  for (const patch of patchIds) {
    const over = arena.patches[patch] - patchCap(arena.rig.id, patch)
    if (over <= 0) continue
    addPatches(arena, patch, -over)
    for (let index = 0; index < over; index++) {
      spawnPickup(match, spillPoint(arena), { kind: 'patch', patch }, arena.id, pop(match))
      match.notices.push({ owner: arena.id, event: { type: 'spill', patch, position: spillPoint(arena) } })
      arena.progress.spilled++
      match.onPatchSpill?.('rig overflow')
    }
  }
}

/**
 * Loose loot flies under gravity and drag until it lands on walkable ground. A wall or ceiling stops the motion
 * into it and it keeps falling; it can't leave the map's bounds sideways.
 */
export function flyLoot(match: Match) {
  const paths = new Map<number, { from: Vec3; to: Vec3; attractedBy?: { pilot: Operator; cue?: Ability } }>()
  const sky = match.entities.query(gravityShift, transform).find(([, field]) =>
    field.start !== undefined && match.tick < field.end!)
  const sources = match.entities.query(radialForce, transform, lifetime, ownership)
  const orbits = sources.filter(([, field, , life]) => field.orbit && life.until > match.tick)
  const fields = sources
    .flatMap(([, field, pose, life, owner]) => {
      if (!field.lootPull || life.until <= match.tick || owner.origin === undefined) return []
      const pilot = getOperator(match, owner.origin)
      return pilot && !isDead(pilot.vitals) ? [{ field, pose, pilot, pull: field.lootPull }] : []
    })
  for (const loot of pickups(match)) {
    const floating = sky && (loot.kind === 'patch' || loot.kind === 'allPatch')
    if (floating && !loot.velocity) {
      loot.position = plus(loot.position, vec(0, patchSpill.bat.height))
      loot.velocity = vec()
    }
    let attractedBy: { pilot: Operator; cue?: Ability } | undefined
    if (fields.length) {
      const point = loot.velocity ? loot.position : plus(loot.position, vec(0, patchSpill.bat.height))
      let closest = Infinity
      let attraction: { offset: Vec3; speed: number; grip: number } | undefined
      for (const { field, pose, pilot, pull } of fields) {
        const offset = minus(pose.position, point)
        const gap = length(offset)
        if (gap >= field.radius || gap >= closest || !canAttractLoot(match, pilot, loot)
          || !hasClearPath(match.terrain, pose.position, point)) continue
        closest = gap
        attraction = { offset, ...pull }
        attractedBy = { pilot, cue: field.cue }
      }
      if (attraction && (loot.velocity || hasClearPath(match.terrain, loot.position, point))) {
        const { offset, speed, grip } = attraction
        const target = plus(scale(offset, Math.min(speed / Math.max(closest, cut), grip)), vec(0, patchSpill.gravity / grip))
        const current = loot.velocity ?? vec()
        loot.position = point
        loot.velocity = plus(current, steer(target, current, grip))
      } else attractedBy = undefined
    }
    for (const [, field, pose, life] of orbits) {
      const point = loot.velocity ? loot.position : plus(loot.position, vec(0, patchSpill.bat.height))
      const offset = minus(point, pose.position)
      if (length(offset) >= field.radius || !field.orbit) continue
      const velocity = loot.velocity ?? vec()
      loot.position = point
      loot.velocity = plus(velocity, life.until === match.tick + 1
        ? orbitRelease(field.orbit, offset) : orbitPull(field.orbit, offset, velocity))
      attractedBy = undefined
    }
    const velocity = loot.velocity
    if (!velocity) continue
    const from = loot.position
    const keep = Math.max(0, 1 - patchSpill.drag * TICK)
    const next = vec(velocity.x * keep, velocity.y * keep - patchSpill.gravity * TICK, velocity.z * keep)
    if (floating && !attractedBy) {
      const target = sky[2].position.y + bell.cloudHeight + bell.cloudDepth * Math.sin(loot.id)
      const lift = Math.max(-bell.liftSpeed, Math.min(bell.liftSpeed, target - from.y))
      next.y = velocity.y + (lift - velocity.y) * 3 * TICK
    }
    let step = scale(next, TICK)
    if (!match.map.contains(plus(loot.position, step))) {
      next.x = next.z = 0
      step = scale(next, TICK)
    }
    const travel = length(step)
    const clear = travel > cut ? distanceToTerrain(match.terrain, loot.position, unit(step), travel) : travel
    if (clear >= travel) {
      loot.position = plus(loot.position, step)
      loot.velocity = next
      paths.set(loot.id, { from, to: loot.position, attractedBy })
      continue
    }
    const at = plus(loot.position, scale(unit(step), Math.max(0, clear - 0.15)))
    const ground = next.y <= 0 ? groundPosition(match.terrain, at, 0.6) : undefined
    loot.position = ground ?? at
    paths.set(loot.id, { from, to: at, attractedBy })
    if (ground || clear < 0.05) delete loot.velocity
    else loot.velocity = vec(0, Math.min(0, next.y), 0)
  }
  return paths
}

function lootLocked(match: Match, pilot: Operator, loot: FieldLoot) {
  return loot.heldFrom === pilot.id
    || loot.batUntil !== undefined && match.tick < loot.batUntil && loot.battedBy !== pilot.id
}

function canAttractLoot(match: Match, pilot: Operator, loot: FieldLoot) {
  if (lootLocked(match, pilot, loot) || loot.looseUntil !== undefined && match.tick < loot.looseUntil) return false
  const slots = pilot.weaponControl.arsenal.slots
  switch (loot.kind) {
    case 'patch': return !loot.down && pilot.patches[loot.patch] < patchCap(pilot.rig.id, loot.patch)
    case 'allPatch': return patchIds.some(patch => pilot.patches[patch] < patchCap(pilot.rig.id, patch))
    case 'health': return pilot.vitals.value < pilot.vitals.max
    case 'armor': return pilot.armor.value < pilot.armor.max
    case 'ammo': return slots.some(slot => !unlimitedReserve(slot.weapon))
    case 'weapon': return slots.length < weaponSlots || slots.some(slot => slot.weapon === loot.weapon)
    case 'relic': return pilot.rig.id !== legendaryHunt.rig && !pilot.rig.relics?.includes(loot.relic)
    case 'rig': return pilot.rig.id !== legendaryHunt.rig && pilot.rig.id !== loot.rig
    case 'ability': return pilot.abilities.equipped === loot.ability
      && pilot.abilities.charges < pickupCharges(match.map, loot.ability)
  }
}

/** Drops the selected weapon at the pilot's feet with the rounds it still has. */
export function dropWeapon(match: Match, owner: string, slot: WeaponSlot) {
  const pilot = getOperator(match, owner)
  if (!pilot || !canPlay(match)) return
  scatter(match, pilot, pilot.movement.position, { kind: 'weapon', weapon: slot.weapon, ammo: slot.ammo, reserve: slot.reserve, ...(slot.form && { form: slot.form }) },
    { reach: 1.2, heldFrom: owner })
}

const canPlay = (match: Match) => match.status === 'live'

/**
 * A death drops the pilot's field weapons, ability and rig, spills half its patches (rounded up; more with a bounty),
 * and moves the streaks and bounty.
 */
export function died(match: Match, id: string, attacker?: Operator) {
  const victim = getOperator(match, id)!
  // A held barrage dies with its pilot: the holder is the one everybody hunts.
  match.entities.remove(id, barrage)
  if (!canPlay(match)) return
  const at = victim.movement.position
  const { arsenal } = victim.weaponControl
  for (const slot of arsenal.slots) {
    if (slot.weapon !== 'pistol' && slot.ammo + slot.reserve > 0) {
      scatter(match, victim, at, { kind: 'weapon', weapon: slot.weapon, ammo: slot.ammo, reserve: slot.reserve, ...(slot.form && { form: slot.form }) })
    }
  }
  victim.weaponControl.arsenal = freshArsenal()
  const ability = victim.abilities.equipped
  if (ability && victim.abilities.charges > 0) scatter(match, victim, at, { kind: 'ability', ability, charges: victim.abilities.charges })
  equipAbility(victim.abilities, undefined)
  const rig = victim.rig.id
  releaseRelics(match, victim)
  if (rig && rig !== legendaryHunt.rig) scatter(match, victim, at, { kind: 'rig', rig }, { former: id })
  equipRig(victim, undefined)
  victim.armor.value = 0
  const state = victim.progress
  if (attacker && !isDead(attacker.vitals)) {
    const killer = attacker.progress
    killer.streak++
    if (killer.streak === match.rules.bountyThreshold) {
      match.notices.push({ event: { type: 'bounty', position: attacker.movement.position } })
    }
  }
  const bounty = hasBounty(match, victim)
  const bill = outstanding(match, id)
  if (bill) {
    bill.target = undefined
    if (attacker) {
      for (const patch of patchIds) addPatches(attacker, patch, hospital.reward)
      match.notices.push({ event: { type: 'objective', owner: attacker.id,
        message: 'collected the Hospital Bill · ' + hospital.reward + '× All Patch' } })
    }
  }
  const share = bounty ? patchSpill.bountyShare : patchSpill.deathShare
  state.streak = 0
  state.spill = 0
  spillPatches(match, victim, bounty ? 'bounty death' : 'death', Math.ceil(spillable(victim.patches) * share), () => pop(match, 1.4))
  // A fresh life sheds ordinary down-patches, keeping any remaining treatment.
  const visit = match.entities.get(id, treatment)
  for (const patch of patchIds) {
    const floor = visit?.patch === patch ? visit.floor : 0
    if (victim.patches[patch] < floor) addPatches(victim, patch, floor - victim.patches[patch])
  }
}

export function releaseRelics(match: Match, pilot: Operator) {
  for (const relic of pilot.rig.relics ?? []) scatter(match, pilot, pilot.movement.position, { kind: 'relic', relic }, { former: pilot.id })
  delete pilot.rig.relics
}

/** Loose loot lies around for `lootLifetime` (`rigLifetime` for a rig) unless `until` says otherwise. */
export function spawnPickup(match: Match, position: Vec3, contents: LootContents, heldFrom?: string, velocity?: Vec3, until?: number) {
  const id = ++match.nextId
  const entity = match.entities.create('pickup-' + id)
  const pickup = match.entities.set(entity, pickupComponent, { id, position, ...contents,
    ...(heldFrom && { heldFrom, heldUntil: match.tick + ticks(match.rules.dropLockout) }), ...(velocity && { velocity }) })
  match.entities.set(entity, transform, pickup)
  const seconds = contents.kind === 'rig' ? match.rules.rigLifetime : match.rules.lootLifetime
  match.entities.set(entity, lifetime, { until: until ?? (contents.kind === 'relic' ? match.endAt : match.tick + ticks(seconds)) })
  if (contents.kind === 'patch') batPatch(match, entity, pickup)
  return id
}

/**
 * A loose patch is a blade object: a swing sends it off along the batter's aim (`bladeBat`), and for `bat.hold`
 * only the batter can collect it. Batting clears the drop hold, so a victim can bat its own spill back to itself.
 */
function batPatch(match: Match, entity: string, pickup: FieldLoot) {
  const { bat } = patchSpill
  match.entities.set(entity, swordResponse, {})
  match.entities.set(entity, contactSphere, { radius: bat.radius, center: vec(0, bat.height) })
  match.entities.set(entity, bladeBat, { light: bat.light, heavy: bat.heavy, lift: bat.lift,
    batted(striker, velocity) {
      // A patch lying on the ground leaves from the height the blade struck it.
      if (!pickup.velocity) pickup.position = plus(pickup.position, vec(0, bat.height))
      pickup.velocity = velocity
      pickup.heldFrom = pickup.heldUntil = undefined
      pickup.battedBy = striker
      pickup.batUntil = match.tick + ticks(bat.hold)
    } })
}

export const freshAbility = (match: Match, ability: Ability): LootContents =>
  ({ kind: 'ability', ability, charges: pickupCharges(match.map, ability) })

/**
 * On a map without a loot layout, `startingAbilities` different abilities wait at the supply sites between the rigs
 * when the round starts. A layout places its own (`field-loot.ts`).
 */
export function placeStartingAbilities(match: Match) {
  const arena = operators(match)[0]
  const sites = match.map.supplies
  const count = Math.min(match.rules.startingAbilities, abilityIds.length)
  if (match.map.loot || !arena || !sites.length || count <= 0) return
  const pool = [...abilityIds]
  for (let index = 0; index < count; index++) {
    const ability = pool.splice(Math.floor(match.random() * pool.length), 1)[0]
    const site = sites[Math.floor((index + 0.5) * sites.length / count) % sites.length]
    const position = groundPosition(arena.world.terrain, site, 1)
    if (position) spawnPickup(match, plus(position, vec(1.6, 0, 1.6)), freshAbility(match, ability))
  }
}

export function placeFieldPatches(match: Match, sites: readonly Vec3[], until: number) {
  for (const site of sites) {
    const position = groundPosition(match.terrain, site, 3)
    if (!position) continue
    spawnPickup(match, position, { kind: 'patch', patch: pick(match, patchIds) }, undefined, undefined, until)
  }
}

/** One of each rig at the map's supply sites, spread around the list, when the round starts. */
export function placeStartingRigs(match: Match) {
  const arena = operators(match)[0]
  const { supplies } = match.map
  if (match.map.loot || !match.rules.startingRigs || !arena || !supplies.length) return
  rigIds.forEach((rig, index) => {
    const site = supplies[Math.floor(index * supplies.length / rigIds.length)]
    const position = groundPosition(arena.world.terrain, site, 1)
    if (position) spawnPickup(match, position, { kind: 'rig', rig })
  })
}

export function scatter(match: Match, arena: Operator, at: Vec3, contents: LootContents, options: { reach?: number; heldFrom?: string; former?: string } = {}) {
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
    const id = spawnPickup(match, position, contents, options.heldFrom)
    if (options.former) match.entities.set('pickup-' + id, formerOwner, { id: options.former })
    return
  }
}

const pick = <T>(match: Match, items: readonly T[]) => items[Math.floor(match.random() * items.length)]

/** A field weapon with a full load, or an ability. */
function drawEquipment(match: Match): LootContents {
  if (match.random() < match.rules.supplyAbilityShare) return freshAbility(match, pick(match, abilityIds))
  const weapon = pick(match, fieldWeapons)
  const stats = pilotWeapons[weapon]
  return { kind: 'weapon', weapon, ammo: stats.magazine, reserve: stats.reserve * stats.magazine }
}

const formerOwner = component<{ id: string }>('former owner')

function takePickup(match: Match, pickup: FieldLoot, collector: string) {
  const former = match.entities.get('pickup-' + pickup.id, formerOwner)
  if (former && former.id !== collector && (pickup.kind === 'relic' || pickup.kind === 'rig')) {
    publish(match, { kind: 'theft', actor: collector, target: former.id, item: pickup.kind,
      ...(pickup.kind === 'rig' ? { rig: pickup.rig } : { relic: pickup.relic }) })
  }
  match.entities.destroy('pickup-' + pickup.id)
  const { id: _id, heldFrom: _from, heldUntil: _until, velocity: _velocity, battedBy: _batter, batUntil: _batUntil,
    looseUntil: _loose, ...contents } = pickup
  const pilot = getOperator(match, collector)
  match.notices.push({ owner: collector, event: { type: 'pickup', ...contents },
    pickup: pilot && { collector, revision: pilot.life.revision } })
}

/**
 * Pilots drive through loot to collect it. Loot a pilot can't use stays on the floor: at weapon capacity a new
 * weapon is swapped in by dropping the selected one while standing on it.
 * A pilot's own drop stays out of its reach for `dropLockout`, and after that until it steps away,
 * so standing on a swap doesn't trade back and forth.
 */
export function lootCatchStarts(match: Match) {
  return new Map(operators(match).map(arena => [arena.id, { position: arena.movement.position, revision: arena.life.revision }]))
}

export function collectLoot(match: Match, starts?: ReturnType<typeof lootCatchStarts>, flights?: ReturnType<typeof flyLoot>) {
  const players = operators(match)
  for (const pickup of pickups(match)) {
    if (pickup.heldFrom !== undefined && match.tick >= pickup.heldUntil!) {
      const holder = getOperator(match, pickup.heldFrom)
      if (!holder || isDead(holder.vitals) || distance(holder.movement.position, pickup.position) > match.rules.pickupRadius) {
        pickup.heldFrom = pickup.heldUntil = undefined
      }
    }
    if (pickup.looseUntil !== undefined && match.tick < pickup.looseUntil) continue
    const path = flights?.get(pickup.id)
    const radius = match.rules.pickupRadius
    for (let index = 0; index < players.length; index++) {
      const arena = players[(match.tick + index) % players.length]
      // A swept pickup can cross a pilot even when the endpoints are far apart.
      const foot = arena.movement.position
      if (!path && (Math.abs(foot.x - pickup.position.x) > radius || Math.abs(foot.z - pickup.position.z) > radius)) continue
      if (isDead(arena.vitals) || lootLocked(match, arena, pickup)) continue
      // Loot in flight is caught around the chest.
      const at = pickup.velocity ? plus(arena.movement.position, vec(0, 0.85)) : arena.movement.position
      const near = distance(at, pickup.position) <= match.rules.pickupRadius
        && hasClearPath(match.terrain, plus(at, vec(0, 0.5)), pickup.position)
      if (!near) {
        const start = starts?.get(arena.id)
        if (!path || start?.revision !== arena.life.revision || !crossedLoot(match, start.position, arena.movement.position, path)) continue
      }
      if (grant(match, arena, pickup)) {
        const pull = path?.attractedBy
        if (pull?.pilot === arena && pull.cue) abilityCue(arena, pull.cue, 'collect', pickup.position, { to: spillPoint(arena) })
        takePickup(match, pickup, arena.id)
        break
      }
    }
  }
}

/** Closest approach over the completed movement step, in the same time frame for both paths. */
function crossedLoot(match: Match, from: Vec3, to: Vec3, path: { from: Vec3; to: Vec3 }) {
  const chest = plus(from, vec(0, 0.85))
  const travel = minus(to, from)
  const lootTravel = minus(path.to, path.from)
  const offset = minus(chest, path.from)
  const relative = minus(travel, lootTravel)
  const speedSquared = dot(relative, relative)
  if (speedSquared <= cut * cut) return false
  const t = clamp(-dot(offset, relative) / speedSquared, 0, 1)
  const pilot = plus(chest, scale(travel, t))
  const loot = plus(path.from, scale(lootTravel, t))
  return distance(pilot, loot) <= match.rules.pickupRadius
    && hasClearPath(match.terrain, chest, pilot)
    && hasClearPath(match.terrain, plus(pilot, vec(0, 0.5)), loot)
}

function grant(match: Match, arena: Operator, pickup: FieldLoot) {
  const { arsenal } = arena.weaponControl
  switch (pickup.kind) {
    case 'weapon': {
      // A carried weapon refills and grows by a Drone patch. A new one needs a free slot.
      const carried = arsenal.slots.find(slot => slot.weapon === pickup.weapon)
      if (arsenal.slots.length >= weaponSlots && !carried) return false
      addWeapon(arsenal, { ...freshSlot(pickup.weapon, pickup.ammo, pickup.reserve), ...(pickup.form && { form: pickup.form }) })
      if (carried) {
        carried.ammo = Math.max(carried.ammo, magazineSize(arena, carried.weapon))
        addPatches(arena, 'drone', match.rules.sameWeaponDrone)
      }
      applyRoleProfile(arena)
      return true
    }
    case 'ability': {
      // The same ability tops its charges up; another one swaps in while the gunbot is home, dropping the old one.
      const { abilities } = arena
      if (abilities.equipped === pickup.ability) {
        const full = pickupCharges(match.map, pickup.ability)
        if (abilities.charges >= full) return false
        abilities.charges = Math.min(full, abilities.charges + pickup.charges)
        return true
      }
      if (droneOf(arena)?.phase !== 'docked') return false
      const previous = abilities.equipped
      const left = abilities.charges
      equipAbility(abilities, pickup.ability, pickup.charges)
      if (previous && left > 0) spawnPickup(match, pickup.position, { kind: 'ability', ability: previous, charges: left }, arena.id)
      return true
    }
    case 'relic': {
      const rig = arena.rig
      if (rig.id === legendaryHunt.rig || rig.relics?.includes(pickup.relic)) return false
      rig.relics = [...(rig.relics ?? []), pickup.relic]
      if (rig.relics.length === relics.length) {
        delete rig.relics
        if (rig.id) spawnPickup(match, pickup.position, { kind: 'rig', rig: rig.id }, arena.id)
        equipRig(arena, legendaryHunt.rig)
        arena.armor.value = arena.armor.max
        match.notices.push({ event: { type: 'legendary', owner: arena.id, position: pickup.position } })
      }
      return true
    }
    case 'rig': {
      if (arena.rig.id === legendaryHunt.rig || arena.rig.id === pickup.rig) return false
      const previous = arena.rig.id
      equipRig(arena, pickup.rig)
      if (previous) spawnPickup(match, pickup.position, { kind: 'rig', rig: previous }, arena.id)
      shedOverflow(match, arena)
      return true
    }
    case 'patch':
      return pickup.down ? addPatches(arena, pickup.patch, -1, true) < 0 : addPatches(arena, pickup.patch, 1) > 0
    case 'allPatch': {
      let added = 0
      for (const patch of patchIds) added += addPatches(arena, patch, 1)
      return added > 0
    }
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
  }
}

export function supplyStates(match: Match) {
  return match.entities.values(supplyComponent).map(({ id, position, vitals, ground, crate }) => ({
    id, ...(crate && { crate }), position, height: position.y - ground.y,
    health: vitals.value, maxHealth: vitals.max,
  }))
}

/** Capsules descend and land. */
export function advanceSupplies(match: Match, tick: number) {
  const floating = activeShift(match, tick)
  for (const supply of match.entities.values(supplyComponent)) {
    if (floating) {
      const height = supply.position.y - supply.ground.y
      supply.dropHeight = height + Math.max(0, Math.min(bell.liftSpeed * TICK, bell.cloudHeight - height))
      supply.position = plus(supply.ground, vec(0, supply.dropHeight))
      supply.dropDuration = Math.max(1, ticks(supply.dropHeight / bell.descent))
      supply.landAt = tick + supply.dropDuration
      continue
    }
    if (tick > supply.landAt) continue
    const height = (supply.dropHeight ?? match.rules.supplyHeight) * (supply.landAt - tick)
      / (supply.dropDuration ?? ticks(match.rules.supplyDescent))
    supply.position = plus(supply.ground, vec(0, height))
    if (tick === supply.landAt) match.notices.push({ event: { type: 'supplyArrival', position: supply.ground } })
  }
}

/** Dropships due this tick release their capsules. The supply drop events dispatch them (`field-events.ts`). */
export function releaseDeliveries(match: Match, tick: number) {
  for (const delivery of deliveries(match)) {
    if (delivery.releaseAt !== tick || supplyOverlapsPilot(match, delivery.release, 1.35, 2.2, 1.35)) continue
    const finale = match.meteor?.strikes.find(strike => strike.giant && !strike.impact)
    if (finale && tick >= finale.launch && distance(delivery.ground, finale.position) < 24) {
      match.entities.destroy('delivery-' + delivery.id)
      continue
    }
    const { id, release } = delivery
    const ground = delivery.ground
    match.entities.create(id)
    const capsule = match.entities.set(id, supplyComponent, {
      world: match, kind: 'structure', id, shape: capsuleShape, center: capsuleCenter, position: release, vitals: createVitals(match.rules.supplyHealth),
      ground, ...(Math.abs(release.y - ground.y - match.rules.supplyHeight) > 0.01 && { dropHeight: release.y - ground.y }),
      landAt: tick + ticks(match.rules.supplyDescent),
    })
    match.entities.set(id, transform, capsule)
    match.entities.set(id, lifetime, { until: tick + ticks(match.rules.supplyLifetime) })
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

/**
 * Sends a dropship to release a capsule at `releaseAt` over the first clear site of `sites` (by default the map's supply
 * sites), starting from a random one.
 */
export function dispatchSupply(match: Match, releaseAt: number, tick: number, sites: readonly Vec3[] = match.map.supplies) {
  const arena = operators(match)[0]
  if (!arena || !sites.length) return
  const supplies = sites
  const offset = Math.floor(match.random() * supplies.length)
  for (let index = 0; index < supplies.length; index++) {
    const site = supplies[(offset + index) % supplies.length]
    const ground = groundPosition(arena.world.terrain, site, 1)
    const finale = match.meteor?.strikes.find(strike => strike.giant && !strike.impact)
    if (finale && ground && releaseAt >= finale.launch && releaseAt <= finale.impactAt + ticks(2)
      && distance(ground, finale.position) < 24) continue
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
  if (player) player.progress.stats.destruction++
  if (supply.crate) return burstCrate(match, supply)
  if (!player) return
  const { ground, position } = supply
  match.notices.push({ event: { type: 'supplyBreak', position } })
  for (const contents of supplyContents(match)) {
    if (position.y > ground.y + 1) spawnPickup(match, position, contents, undefined, pop(match))
    else scatter(match, player, ground, contents, { reach: 2.6 })
  }
}

/** Rolls what a broken supply drop spills: patches always, the rest by chance. */
export function supplyContents(match: Match): LootContents[] {
  const rules = match.rules
  const between = (min: number, max: number) => min + Math.floor(match.random() * (max - min + 1))
  const contents: LootContents[] = []
  const patches = between(rules.supplyPatchesMin, rules.supplyPatchesMax)
  for (let index = 0; index < patches; index++) {
    const patch = pick(match, patchIds)
    contents.push(rules.supplyDownChance > 0 && match.random() < rules.supplyDownChance
      ? { kind: 'patch', patch, down: true } : { kind: 'patch', patch })
  }
  if (match.random() < rules.supplyAllPatchChance) contents.push({ kind: 'allPatch' })
  if (match.random() < rules.supplyEquipmentChance) contents.push(drawEquipment(match))
  if (rules.supplyRigChance > 0 && match.random() < rules.supplyRigChance) contents.push({ kind: 'rig', rig: pick(match, rigIds) })
  if (match.random() < rules.supplyHealChance && !match.map.loot?.healing) contents.push({ kind: 'health', amount: rules.supplyHeal })
  if (match.random() < rules.supplyArmorChance) contents.push({ kind: 'armor', amount: rules.armor.pickup })
  if (match.random() < rules.supplyAmmoChance) contents.push({ kind: 'ammo', amount: 1 })
  return contents
}
