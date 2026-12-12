import { chestPoint } from './aim'
import { emitCombat } from './events'
import { freshFractures, syncFractures } from './fracture'
import { clamp, isDead, combatTuning as t, ticks } from './rules'
import { type Pilot, applyRoleProfile, clearAbilityEffects, respawn } from './combatant'
import { canParry, deflectMelee } from './weapons'
import { swordTuning, swordVolume } from '../../content/weapons/pilot'
import type { PilotWeapon } from '../../content/weapons/pilot'
import type { Ability } from '../../content/abilities/pilot'
import { rigStandRadius, type Rig } from '../../content/rigs/pilot'
import type { RigStand } from '../../content/maps/arena'
import { equipRig } from './rig'
import { resetDrone } from './drone'
import { freshCastStats } from './abilities'
import { addWeapon, freshArsenal, freshSlot } from './pilot'
import { dot, minus, length, plus, scale, unit, flat, vec, type Vec3 } from '../movement/math'
import { distanceToTerrain, groundPosition, hasClearPath, cut } from '../physics/stage'
import { impulseBody } from './spatial'
import { applyDamage } from './damage'
import RAPIER from '@dimforge/rapier3d-compat'
import { traceShot, castPlayer } from './hitboxes'
import { destroyOwned, operatorMotor, practiceMotor, transform } from './components'
import { barrage, cutHoles, grantPower, groundUnder, orbitalStrike, prize, resetPowers, spawnPrism } from './orbital'
import { type Patch, patchIds } from '../../content/patches/pilot'
import { addPatches } from './patches'
import { prismRules } from '../../content/match/prism'
import type { CombatWorld } from './world'
import { equipAbility } from './abilities'
import { cancelStrike, dummyBehavior, dummyStrikeOrigin, resetDummy, slideDummy, type Dummy } from './practice-targets'

/** Practice equipment: the pistol plus one chosen weapon, the chosen ability, all full, and the chosen rig. */
export interface PracticeLoadout {
  weapon?: PilotWeapon
  ability?: Ability
  rig?: Rig
  health?: number
  patch?: { kind: Patch; count: number } | null
}

export function setPracticeLoadout(entity: Pilot, loadout: PracticeLoadout) {
  resetDrone(entity)
  const arsenal = entity.weaponControl.arsenal = freshArsenal()
  if (loadout.weapon) addWeapon(arsenal, freshSlot(loadout.weapon))
  // Practice charges never run out: the last one refills the set.
  equipAbility(entity.abilities, loadout.ability)
  entity.abilities.endless = true
  if (loadout.rig !== entity.rig.id) equipRig(entity, loadout.rig)
  if (loadout.health !== undefined && loadout.health > 0 && Number.isFinite(loadout.health) && loadout.health !== entity.baseline.health) {
    entity.baseline.health = loadout.health
    applyRoleProfile(entity)
    refillPracticeVitals(entity)
  }
  if (loadout.patch !== undefined) for (const kind of patchIds) {
    const desired = kind === loadout.patch?.kind && Number.isFinite(loadout.patch.count) ? Math.round(loadout.patch.count) : 0
    addPatches(entity, kind, desired - entity.patches[kind])
  }
  entity.weaponControl.fireBufferedUntil = 0
}

export function practiceLoadout(entity: Pilot): PracticeLoadout {
  const kind = patchIds.find(id => entity.patches[id] > 0)
  return { weapon: entity.weaponControl.arsenal.slots[1]?.weapon, ability: entity.abilities.equipped, rig: entity.rig.id,
    health: entity.baseline.health, ...(kind && { patch: { kind, count: entity.patches[kind] } }) }
}

/** The map's practice rig stands, set on the ground under each point. */
export function placeRigStands(world: CombatWorld, stands: readonly RigStand[]): RigStand[] {
  return stands.map(stand => ({ ...stand, position: groundPosition(world.terrain, stand.position, 4) ?? stand.position }))
}

/** A living pilot that reaches a stand for a rig it isn't carrying takes that rig. Returns the rig it took. */
export function touchRigStands(entity: Pilot, stands: readonly RigStand[]): Rig | undefined {
  if (isDead(entity.vitals)) return
  const stand = stands.find(({ rig, position }) => rig !== entity.rig.id && length(minus(entity.movement.position, position)) <= rigStandRadius)
  if (!stand) return
  equipRig(entity, stand.rig)
  return stand.rig
}

export function refillPracticeVitals(entity: Pilot) {
  if (isDead(entity.vitals)) return
  entity.vitals.value = entity.vitals.max
  const { rocket, tuning } = entity.movement
  rocket.fuel = tuning.rocket.capacity
  rocket.depleted = false
  rocket.refuelIn = 0
}

export function resetRange(entity: Pilot, loadout = practiceLoadout(entity)) {
  syncFractures(entity.world, freshFractures(entity.world))
  entity.life.kills = entity.life.deaths = entity.weaponControl.shots = 0
  for (const target of entity.world.entities.values(practiceMotor)) resetDummy(target, entity.world.tick)
  destroyOwned(entity.world.entities, entity.id)
  clearAbilityEffects(entity)
  entity.abilities.stats = freshCastStats()
  respawn(entity)
  setPracticeLoadout(entity, loadout)
  for (const [id] of entity.world.entities.query(prize)) entity.world.entities.destroy(id)
  for (const [id] of entity.world.entities.query(orbitalStrike)) entity.world.entities.destroy(id)
  entity.world.entities.remove(entity.id, barrage)
  resetPowers(entity.world)
  cutHoles(entity.world, [])
}

/**
 * The range always has a Prism: one hovers just off the start the moment practice begins, and a fresh one
 * appears as soon as the last breaks. Returns where a new one appeared.
 */
export function keepPracticePrism(world: CombatWorld, start: Vec3) {
  if (world.entities.query(prize).length) return undefined
  const toward = unit(flat(vec(-start.x, 0, -start.z)))
  const site = plus(start, scale(length(toward) > cut ? toward : vec(1, 0, 0), 14))
  const ground = groundUnder(world, site.x, site.z, start.y + 40) ?? start.y
  const position = vec(site.x, ground + prismRules.altitude.min + 4, site.z)
  spawnPrism(world, `prism-${world.tick}`, Math.imul(world.tick + 1, 0x27d4eb2d), position, position)
  return position
}

/** Breaking the range's Prism hands its power to the pilot who landed the last hit. Returns where it broke. */
export function claimPracticePrize(world: CombatWorld, id: string, source: string) {
  const power = world.entities.get(id, prize)
  const position = world.entities.get(id, transform)?.position
  if (!power || !position) return undefined
  world.entities.destroy(id)
  const winner = world.entities.get(source, operatorMotor)
  if (winner && !isDead(winner.vitals)) grantPower(world, source, power)
  return { ...position }
}

export function enemyCombat(entity: Pilot, target: Dummy) {
  const now = entity.world.tick
  const chest = chestPoint(entity.movement)
  const origin = dummyStrikeOrigin(target)
  const delta = minus(chest, origin)
  const rifle = dummyBehavior(target) === 'drone'
  if (!target.strikeAt) {
    const reach = rifle ? t.droneRange : swordVolume.heavy.reach + 2
    const readyAt = target.readyAt
    if (now < readyAt || length(delta) > reach
      || !hasClearPath(entity.world.terrain, origin, chest)) return
    target.strikeAt = now + ticks(rifle ? t.droneWindup : swordTuning.heavyWindup)
    if (rifle) {
      target.aimPoint = plus(chest, scale(entity.movement.velocity, 0.12))
      emitCombat(entity, { type: 'telegraph', source: target.id, from: origin, attack: 'rifle' })
    }
    return
  }
  if (now < target.strikeAt) {
    if (!rifle && now === target.strikeAt - ticks(swordTuning.heavyWindup) + ticks(swordTuning.heavyCue)) {
      emitCombat(entity, { type: 'telegraph', source: target.id, from: origin, attack: 'heavy' })
    }
    return
  }
  if (!rifle) {
    sparringLunge(entity, target, chest, delta)
    return
  }
  const aim = target.aimPoint
  cancelStrike(target)
  target.readyAt = now + ticks(t.droneCooldown)
  if (aim) enemyShot(entity, target, aim)
}

function sparringLunge(entity: Pilot, target: Dummy, chest: Vec3, delta: Vec3) {
  const { terrain, tick } = entity.world
  const age = tick - target.strikeAt
  const finish = () => {
    cancelStrike(target)
    target.readyAt = tick + ticks(t.dummyCooldown)
  }
  if (age >= ticks(swordTuning.heavyActive)) {
    finish()
    return
  }
  if (!target.lunge) {
    const heading = unit(flat(delta))
    const pitch = clamp(Math.atan2(delta.y, length(flat(delta))), -0.35, 0.35)
    target.lunge = plus(scale(heading, Math.cos(pitch)), vec(0, Math.sin(pitch)))
  }
  const direction = target.lunge
  const forward = unit(flat(direction))
  if (age < swordTuning.heavyLungeTicks && length(forward) > cut) {
    const travel = Math.min(swordTuning.heavyLunge, Math.max(0, dot(flat(delta), forward) - 0.75))
    if (travel > cut) slideDummy(target, terrain, forward, travel)
  }
  const origin = dummyStrikeOrigin(target)
  if (age === 0) {
    const reach = distanceToTerrain(terrain, origin, direction, swordVolume.heavy.reach)
    emitCombat(entity, { type: 'melee', from: origin, to: plus(origin, scale(direction, reach)), heavy: true, source: target.id })
  }
  const offset = minus(chest, origin)
  if (entity.life.spawnProtectedUntil > tick || length(offset) > swordVolume.heavy.reach
    || dot(direction, unit(offset)) < Math.cos(swordVolume.heavy.halfWidth) || !hasClearPath(terrain, origin, chest)) return
  finish()
  if (canParry(entity)) {
    deflectMelee(target, entity, origin, chest, true)
    return
  }
  applyDamage(entity.world, { source: target.id, target: entity.id, amount: swordTuning.heavyDamage,
    delivery: 'melee', heavy: true, point: chest })
  if (!isDead(entity.vitals)) impulseBody(entity.world, entity.id, {
    vector: scale(unit(plus(direction, vec(0, 0.42))), swordTuning.heavyPush),
    strong: true, cause: { kind: 'actor', source: target.id },
  })
}

function enemyShot(entity: Pilot, target: Dummy, aim: Vec3) {
  const from = dummyStrikeOrigin(target)
  const dir = unit(minus(aim, from))
  if (length(dir) < cut) return
  const ray = new RAPIER.Ray(from, dir)
  const max = t.droneRange + 2
  const trace = traceShot(entity, from, dir, max, entity.world.entities.values(practiceMotor), { ignore: target.id })
  let distance = length(minus(trace.point, from))
  const playerHit = castPlayer(entity, ray, entity.movement, distance)
  if (playerHit) distance = playerHit.distance
  const point = ray.pointAt(distance)
  emitCombat(entity, { type: 'shot', from, to: point, source: target.id, surface: !playerHit && trace.surface, weapon: 'pistol' })
  const victim = playerHit ? entity.id : trace.target?.id
  const headshot = playerHit ? playerHit.headshot : trace.headshot
  if (victim) applyDamage(entity.world, { source: target.id, target: victim, delivery: 'weapon',
    amount: t.droneDamage * (headshot ? t.headshotMultiplier : 1), headshot, point })
}
