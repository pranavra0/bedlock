import { sweepStage, cut, hasClearPath, distanceToTerrain } from '../physics/stage'
import { aimPose, facingOf } from './aim'
import { isDead, ticks, seconds, clamp, combatTuning as t } from './rules'
import { projectilesFor } from './world'
import RAPIER from '@dimforge/rapier3d-compat'
import { type Pilot, chestPoint, emitCombat } from './combatant'
import { combatTargets, traceShot, sweepTarget, canAffect, areaTargetPoint, abilityImpulse, type CombatTarget } from './hitboxes'
import { unit, vec, plus, scale, minus, length, dot, type Vec3, flat } from '../movement/math'
import { applyDamage } from './damage'
import { isMatch } from '../match/world'
import { scatter } from '../match/loot'
import { swordTuning, pilotWeapons, type SecondaryWeapon } from '../../content/weapons/pilot'
import { activeSlot, loadedSlot, type PilotCombatState, switchSlot, droneMuzzle } from './pilot'
import { parryTuning } from './recovery'
import { guarding, receiveImpulse } from './motion'
import type { CombatInput } from './combat-input'

const mechCannonShape = new RAPIER.Ball(0.28)

export function mechFire(entity: Pilot, amount: number) {
  if (entity.role !== 'mech' || isDead(entity.vitals)) return
  const targets = combatTargets(entity)
  const aim = aimPose(entity.aim.rig, entity.movement, entity.movement.position, entity.aim.input, entity.aim.recoil)
  const side = unit(vec(-aim.facing.z, 0, aim.facing.x))
  const chest = chestPoint(entity)
  const muzzle = plus(chest, scale(side, 2.5))
  const barrel = minus(muzzle, chest)
  const clearance = traceShot(entity, chest, unit(barrel), length(barrel), targets)
  const blocked = clearance.surface || Boolean(clearance.target)
  const intended = traceShot(entity, aim.origin, aim.direction, 48, targets)
  const delta = minus(intended.point, muzzle)
  const heading = blocked ? unit(barrel)
    : dot(delta, aim.direction) > cut ? unit(delta) : aim.direction
  const origin = blocked ? chest : muzzle
  const trace = blocked ? clearance : traceShot(entity, origin, heading, 48, targets)
  let target = trace.target
  let point = trace.point
  let surface = trace.surface
  if (!target) {
    const wall = sweepStage(entity.world.terrain, origin, heading, mechCannonShape, 48)
    let closest = wall?.time_of_impact ?? 48
    for (const candidate of targets) {
      if (candidate.height === undefined || isDead(candidate.health)) continue
      const impact = sweepTarget(entity, mechCannonShape, origin, heading, candidate, closest)
      if (impact === undefined || impact >= closest) continue
      closest = impact
      target = candidate
    }
    if (target) {
      point = plus(origin, scale(heading, closest))
      surface = false
    } else if (wall) {
      point = plus(origin, scale(heading, closest))
      surface = true
    }
  }
  emitCombat(entity, { type: 'shot', from: origin, to: point, source: entity.id, surface, weapon: 'launcher' })
  if (target && target.height !== undefined) {
    applyDamage(entity, { source: entity.id, target: target.id, point, amount,
      delivery: 'weapon' })
  }
}

export function mechRocket(entity: Pilot, from: Vec3, to: Vec3, duration: number, radius: number, damage: number) {
  if (entity.role !== 'mech' || isDead(entity.vitals)) return
  const offset = minus(to, from)
  const range = length(offset)
  projectilesFor(entity).mech.push({ id: ++entity.weapon.arsenal.projectileSequence, position: from, direction: unit(offset),
    distance: 0, speed: range / duration, range: range * 2.3, radius, damage,
    arc: { from, to, start: entity.world.tick, duration: ticks(duration) } })
}

export function mechSwing(entity: Pilot, direction: Vec3, range: number) {
  if (entity.role !== 'mech' || isDead(entity.vitals)) return
  const from = plus(entity.movement.position, vec(0, entity.movement.height * 0.72))
  emitCombat(entity, { type: 'melee', from, to: plus(from, scale(unit(direction), range)), source: entity.id, heavy: true })
}

export function mechShockwave(entity: Pilot, point: Vec3, radius: number, amount: number) {
  if (entity.role === 'mech' && !isDead(entity.vitals)) mechImpact(entity, point, radius, amount, true)
}

export function mechImpact(entity: Pilot, point: Vec3, radius: number, amount: number, shockwave = false) {
  emitCombat(entity, { type: 'area', point, radius, authoritative: true })
  for (const target of combatTargets(entity)) {
    if (target.height === undefined || isDead(target.health) || !canAffect(entity, target)) continue
    const center = target.mech ? areaTargetPoint(target, point) : target.strikeOrigin
    const distance = length(minus(center, point))
    if (distance >= radius || !hasClearPath(entity.world.terrain, point, center)) continue
    const fraction = 1 - distance / radius
    applyDamage(entity, { source: entity.id, target: target.id, point: target.strikeOrigin,
      amount: amount * (shockwave ? 0.55 + fraction * 0.45 : fraction),
      delivery: shockwave ? 'melee' : 'weapon' })
    if (isDead(target.health)) continue
    const away = unit(minus(center, point))
    const push = shockwave ? scale(unit(plus(away, vec(0, 0.42))), 12 * fraction) : scale(away, 7)
    abilityImpulse(target, push, shockwave && fraction > 0.25)
  }
}

export function mechTelegraph(entity: Pilot, point: Vec3, radius: number) {
  emitCombat(entity, { type: 'telegraph', source: entity.id, from: point, attack: 'heavy' })
  emitCombat(entity, { type: 'area', point, radius })
}

const swordShape = new RAPIER.Ball(swordTuning.sweepRadius)

const slashAngles = Array.from({ length: 9 }, (_, index) => (index / 4 - 1) * swordTuning.halfArc)
  .map(angle => ({ sin: Math.sin(angle), cos: Math.cos(angle) }))

export function currentWeapon(entity: Pilot) { return pilotWeapons[activeSlot(entity.weapon.arsenal).weapon] }

export function ammoRemaining(entity: Pilot) { return activeSlot(entity.weapon.arsenal).ammo }

export function reloadRemaining(entity: Pilot) { return seconds(activeSlot(entity.weapon.arsenal).reloadAt - entity.world.tick) }

export function chargingMelee(entity: Pilot) { return entity.melee.heldSince > 0 }

export function showingHeavyWindup(entity: Pilot) {
  return chargingMelee(entity) && entity.world.tick - entity.melee.heldSince >= ticks(swordTuning.heavyCue)
}

export function weaponSpread(entity: Pilot) {
  const speed = length(flat(entity.movement.velocity))
  const movementSpread = clamp((speed - 1) / 16, 0, 1) * (entity.aim.input.ads ? 0.004 : 0.011)
  const base = currentWeapon(entity).spread * (entity.aim.input.ads ? 0.46 : 1)
  return base + movementSpread + entity.aim.recoil * 0.3
}

export function equipSecondary(entity: Pilot, weapon: SecondaryWeapon) {
  if (isDead(entity.vitals) || entity.weapon.arsenal.secondary) return false
  entity.weapon.arsenal.secondary = loadedSlot(weapon)
  return true
}

export function setSecondary(entity: Pilot, weapon?: SecondaryWeapon) {
  entity.weapon.arsenal.secondary = weapon && loadedSlot(weapon)
  entity.weapon.arsenal.active = 'primary'
}

export function prepareParry(entity: Pilot) {
  const now = entity.world.tick
  if (now < Math.max(entity.defense.guard.readyAt, entity.defense.attackLockUntil) || entity.melee.swing || entity.abilities.dash
    || entity.movement.rocket.plunge > 0) return
  entity.melee.heldSince = entity.melee.bufferedUntil = entity.weapon.bufferedUntil = 0
  entity.defense.guard = { until: now + ticks(parryTuning.active), readyAt: now + ticks(parryTuning.cooldown),
    attackAt: now + ticks(parryTuning.whiffDuration), successTick: -1 }
}

export function canParry(entity: Pilot) {
  return entity.role === 'pilot' && (guarding(entity) || entity.defense.guard.successTick === entity.world.tick)
}

export function parrySuccess(entity: Pilot) {
  const now = entity.world.tick
  if (entity.defense.guard.successTick === now) return
  // The repeat delay starts at the original press. Attack recovery starts on contact.
  const startedAt = entity.defense.guard.until - ticks(parryTuning.active)
  entity.defense.guard = { until: now, readyAt: Math.max(now, startedAt + ticks(parryTuning.repeatDelay)),
    attackAt: now + ticks(parryTuning.successRecovery), successTick: now }
}

export function attacksBlocked(entity: Pilot) {
  return entity.world.tick < Math.max(entity.defense.guard.attackAt, entity.defense.attackLockUntil)
}

export function prepareSword(entity: Pilot, input: CombatInput) {
  const m = entity.movement
  const now = entity.world.tick
  if (entity.melee.swing && entity.world.tick >= entity.melee.swing.start
    + ticks(entity.melee.swing.heavy ? swordTuning.heavyActive : swordTuning.active)) {
    if (entity.melee.swing.heavy && !entity.melee.swing.struck.length) {
      entity.defense.attackLockUntil = entity.world.tick + ticks(swordTuning.heavyWhiff)
    }
    entity.melee.swing = undefined
  }
  if (!input.melee) entity.melee.consumed = false
  if (input.meleePressed) entity.melee.bufferedUntil = entity.world.tick + ticks(swordTuning.buffer)
  if (attacksBlocked(entity) || entity.abilities.dash || entity.world.tick < entity.melee.readyAt || m.rocket.plunge > 0 || m.rocket.recovery > 0) return
  if (!entity.melee.heldSince) {
    if (entity.melee.bufferedUntil < entity.world.tick && !(input.melee && !entity.melee.consumed)) return
    entity.melee.bufferedUntil = 0
    entity.melee.heldSince = entity.world.tick
  }
  if (input.melee) {
    const held = now - entity.melee.heldSince
    if (held === ticks(swordTuning.heavyCue)) {
      emitCombat(entity, { type: 'telegraph', from: chestPoint(entity), source: entity.id, attack: 'heavy' })
    }
    if (held < ticks(swordTuning.heavyWindup)) return
    entity.melee.heldSince = 0
    entity.melee.readyAt = entity.world.tick + ticks(swordTuning.repeat)
    entity.melee.consumed = true
    const pitch = clamp(entity.aim.input.pitch, -0.35, 0.35)
    const direction = plus(scale(facingOf(entity.aim.input.yaw), Math.cos(pitch)), vec(0, Math.sin(pitch)))
    entity.melee.swing = { start: entity.world.tick, direction, struck: [], heavy: true }
    return
  }
  const start = Math.max(now, entity.melee.heldSince + ticks(swordTuning.lightWindup))
  entity.melee.heldSince = 0
  entity.melee.readyAt = now + ticks(swordTuning.repeat)
  const verticalLimit = m.grounded ? 0.42 : 0.92
  const pitch = clamp(entity.aim.input.pitch, -verticalLimit, verticalLimit)
  const direction = plus(scale(facingOf(entity.aim.input.yaw), Math.cos(pitch)), vec(0, Math.sin(pitch)))
  entity.melee.swing = { start, direction, struck: [] }
}

export function resolvePilotCombat(entity: Pilot, input: CombatInput, arsenal: PilotCombatState) {
  const point = chestPoint(entity)
  const now = entity.world.tick
  let slot = activeSlot(arsenal)
  if (slot.reloadAt && now >= slot.reloadAt) {
    slot.ammo = pilotWeapons[slot.weapon].magazine
    slot.reloadAt = 0
    emitCombat(entity, { type: 'reload', phase: 'finish', point })
  }
  if (input.dropWeapon && arsenal.secondary) {
    const weapon = arsenal.secondary.weapon
    arsenal.secondary = undefined
    arsenal.active = 'primary'
    arsenal.switchUntil = now + ticks(0.2)
    if (isMatch(entity.world)) {
      scatter(entity.world, entity.world.pilots.get(entity.id)!, entity.movement.position, { kind: 'weapon', weapon }, entity.id)
    }
  } else if (input.switchWeapon) switchSlot(arsenal, now)
  slot = activeSlot(arsenal)
  // Slashes and melee windup can overlap gunfire. A heavy lunge briefly owns
  // the attack animation, but does not pause the authoritative simulation.

  if (input.fire) entity.weapon.bufferedUntil = now + ticks(0.08)
  const firing = !attacksBlocked(entity) && entity.weapon.bufferedUntil >= now
  const weapon = pilotWeapons[slot.weapon]
  if ((input.reload || firing && !slot.ammo && now >= slot.fireAt) && slot.ammo < weapon.magazine && !slot.reloadAt) {
    slot.reloadAt = now + ticks(weapon.reload)
    emitCombat(entity, { type: 'reload', phase: 'start', point })
  }
  if (firing && slot.ammo > 0 && !slot.reloadAt && now >= slot.fireAt && now >= arsenal.switchUntil) {
    slot.ammo--
    slot.fireAt = now + ticks(1 / weapon.rate)
    entity.weapon.fireAt = slot.fireAt
    entity.weapon.bufferedUntil = 0
    pilotFire(entity, point, arsenal)
  }
}

export function collectMelee(entity: Pilot) {
  const swing = entity.melee.swing
  if (isDead(entity.vitals) || entity.role !== 'pilot' || !swing || entity.world.tick < swing.start) return
  const origin = chestPoint(entity)
  const reach = swing.heavy ? swordTuning.heavyReach : swordTuning.reach
  const targets = combatTargets(entity).filter(target => !isDead(target.health) && !swing.struck.includes(target.id)
    && length(flat(minus(target.position, origin))) <= reach + (target.mech ? 2.6 : 0.85)
    && canAffect(entity, target)
    && hasClearPath(entity.world.terrain, origin, target.strikeOrigin))
  let direction = swing.direction
  let best = 0.91
  // A small pull inside the frontal cone helps connect during a fast pass.
  // It changes the blade aim only. The lunge follows the same input on both peers.
  for (const target of targets) {
    const offset = minus(target.strikeOrigin, origin)
    if (length(offset) > reach + 0.45) continue
    const towards = unit(offset)
    const alignment = dot(swing.direction, towards)
    if (alignment <= best) continue
    best = alignment
    direction = unit(plus(scale(swing.direction, 0.68), scale(towards, 0.32)))
  }
  if (entity.world.tick === swing.start) {
    emitCombat(entity, { type: 'melee', from: origin, to: plus(origin, scale(direction, distanceToTerrain(entity.world.terrain, origin, direction, reach))),
      source: entity.id, heavy: Boolean(swing.heavy) })
  }
  if (!targets.length) return
  const contacts = new Map<CombatTarget, Vec3>()
  for (const { sin, cos } of slashAngles) {
    const ray = vec(direction.x * cos + direction.z * sin, direction.y, direction.z * cos - direction.x * sin)
    const wall = sweepStage(entity.world.terrain, origin, ray, swordShape, reach)
    for (const target of targets) {
      if (contacts.has(target)) continue
      const impact = sweepTarget(entity, swordShape, origin, ray, target, reach)
      if (impact === undefined || wall && impact >= wall.time_of_impact) continue
      contacts.set(target, plus(origin, scale(ray, impact)))
    }
  }
  return {
    entity, swing, origin,
    contacts: [...contacts].sort(([a], [b]) => a.id.localeCompare(b.id))
      .map(([target, point]) => ({ target, point, guarding: target.peer && canParry(target.peer) ? target.peer : undefined })),
  }
}

export function resolveMelee({ entity, swing, origin, contacts }: NonNullable<ReturnType<typeof collectMelee>>) {
  let countered = false
  for (const { point, guarding } of contacts) {
    if (!guarding || countered) continue
    const defender = guarding
    parrySuccess(defender)
    entity.melee.swing = undefined
    const away = unit(flat(minus(origin, chestPoint(defender))))
    const launch = unit(plus(away, vec(0, swing.heavy ? 0.23 : 0.63)))
    entity.defense.attackLockUntil = Math.max(entity.defense.attackLockUntil, entity.world.tick + ticks(parryTuning.attackerLockout))
    receiveImpulse(entity, scale(launch, swing.heavy ? parryTuning.heavyShove : parryTuning.lightLaunch), true)
    emitCombat(defender, { type: 'parry', point, source: defender.id, attacker: entity.id, heavy: Boolean(swing.heavy), direction: launch })
    countered = true
  }
  for (const { target, point, guarding } of contacts) {
    if (guarding || isDead(target.health)) continue
    swing.struck.push(target.id)
    applyDamage(entity, { source: entity.id, target: target.id, point,
      amount: swing.heavy ? swordTuning.heavyDamage : swordTuning.damage,
      delivery: 'melee', heavy: swing.heavy })
    if (isDead(target.health)) continue
    const away = swing.heavy ? swing.direction : unit(flat(minus(target.strikeOrigin, origin)))
    const launch = unit(plus(away, vec(0, swing.heavy ? 0.42 : 0.17)))
    abilityImpulse(target, scale(launch, swing.heavy ? swordTuning.heavyPush : swordTuning.lightPush), Boolean(swing.heavy))
  }
}

function pilotFire(entity: Pilot, chest: Vec3, arsenal: PilotCombatState) {
  const weaponId = activeSlot(arsenal).weapon
  const weapon = pilotWeapons[weaponId]
  const m = entity.movement
  const aim = aimPose(entity.aim.rig, m, m.position, entity.aim.input, entity.aim.recoil)
  const muzzle = droneMuzzle(m.position, m.height, aim.facing)
  const barrel = minus(muzzle, chest)
  const targets = combatTargets(entity, weapon.delivery === 'hitscan')
  const clearance = traceShot(entity, chest, unit(barrel), length(barrel), targets)
  const blocked = clearance.surface || clearance.target
  const intended = traceShot(entity, aim.origin, aim.direction, weapon.range, targets)
  const delta = minus(intended.point, muzzle)
  const from = blocked ? chest : muzzle
  const direction = blocked ? unit(barrel) : dot(delta, aim.direction) > cut ? unit(delta) : aim.direction
  const spread = weaponSpread(entity)
  entity.aim.recoil = Math.min(t.recoilLimit, entity.aim.recoil + weapon.recoil * (entity.aim.input.ads ? 0.68 : 1))
  if (weapon.delivery === 'rocket') {
    const heading = blocked ? direction : spreadDirection(entity, direction, spread)
    projectilesFor(entity).launcher.push({ id: ++arsenal.projectileSequence, position: from, direction: heading, distance: 0 })
    emitCombat(entity, { type: 'shot', from, to: plus(from, scale(heading, 0.7)), source: entity.id, surface: false, weapon: weaponId })
    return
  }
  for (let pellet = 0; pellet < weapon.pellets; pellet++) {
    const trace = blocked ? clearance : traceShot(entity, from, spreadDirection(entity, direction, spread), weapon.range, targets)
    if (pellet < 3) emitCombat(entity, { type: 'shot', from, to: trace.point, source: entity.id, surface: trace.surface, weapon: weaponId })
    if (!trace.target) continue
    const distance = length(minus(trace.point, from))
    const falloff = clamp((distance - weapon.falloff) / (weapon.range - weapon.falloff), 0, 1)
    applyDamage(entity, { source: entity.id, target: trace.target.id, delivery: 'weapon',
      amount: weapon.damage * (1 - falloff * 0.55) * (trace.headshot ? 1.35 : 1),
      headshot: trace.headshot, point: trace.point })
  }
}

function spreadDirection(entity: Pilot, forward: Vec3, spread = weaponSpread(entity)) {
  let bits = (entity.weapon.seed + Math.imul(++entity.weapon.shots, 0x9e3779b9)) | 0
  bits ^= bits >>> 16
  bits = Math.imul(bits, 0x21f0aaad)
  bits ^= bits >>> 15
  bits = Math.imul(bits, 0x735a2d97)
  bits ^= bits >>> 15
  const angle = (bits >>> 16) / 65536 * Math.PI * 2
  const radius = Math.sqrt((bits & 0xffff) / 65536) * spread
  const side = unit(vec(-forward.z, 0, forward.x))
  if (length(side) < cut) return forward
  const up = vec(side.y * forward.z - side.z * forward.y, side.z * forward.x - side.x * forward.z,
    side.x * forward.y - side.y * forward.x)
  return unit(plus(forward, plus(scale(side, Math.cos(angle) * radius), scale(up, Math.sin(angle) * radius))))
}
