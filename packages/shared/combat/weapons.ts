import { stressTerrain } from './fracture'
import { sweepStage, cut, hasClearPath, distanceToTerrain, groundPosition } from '../physics/stage'
import { aimPose, directionOf } from './aim'
import { isDead, ticks, seconds, clamp, combatTuning as t } from './rules'
import { launchProjectile } from './projectiles'
import RAPIER from '@dimforge/rapier3d-compat'
import { type Pilot, chestPoint, emitCombat } from './combatant'
import { combatTargets, traceShot, sweepTarget, canAffect, areaTargetPoint, areaContact, strikeOrigin, targetPosition, abilityImpulse, type CombatTarget } from './hitboxes'
import { unit, vec, plus, scale, minus, length, dot, type Vec3, flat } from '../movement/math'
import { applyDamage } from './damage'
import { swordTuning, pilotWeapons, type SecondaryWeapon } from '../../content/weapons/pilot'
import { activeSlot, loadedSlot, type PilotCombatState, switchSlot, droneMuzzle } from './pilot'
import { parryTuning } from './recovery'
import { guarding, propulsionScale } from './motion'
import type { ArenaInput, CombatInput } from './combat-input'
import { impulseMovement } from '../movement/motor'
import type { Dummy } from './practice'

const mechCannonShape = new RAPIER.Ball(0.28)

function mechFire(entity: Pilot) {
  const { from: origin, direction: heading, clearance, blocked, targets } = weaponLane(entity, 48, true)
  const trace = blocked ? clearance : traceShot(entity, origin, heading, 48, targets)
  let target = trace.target
  let point = trace.point
  let surface = trace.surface
  if (!target) {
    const wall = sweepStage(entity.world.terrain, origin, heading, mechCannonShape, 48)
    let closest = wall?.time_of_impact ?? 48
    for (const candidate of targets) {
      if (candidate.kind !== 'pilot' || isDead(candidate.vitals)) continue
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
  emitCombat(entity, { type: 'shot', from: origin, to: point, source: entity.id, surface, weapon: 'launcher',
    ...(target?.kind === 'pilot' && { cannonHit: true }) })
  if (surface) stressTerrain(entity.world, point, 24)
  if (target && target.kind === 'pilot') {
    applyDamage(entity, { source: entity.id, target: target.id, point, amount: 18, delivery: 'weapon' })
  }
}

export function mechRocket(entity: Pilot, from: Vec3, to: Vec3, duration: number, radius: number, damage: number) {
  if (entity.role !== 'mech' || isDead(entity.vitals)) return
  const offset = minus(to, from)
  const range = length(offset)
  launchProjectile(entity, { kind: 'mech', id: ++entity.state.arsenal.projectileSequence, position: from, direction: unit(offset),
    distance: 0, speed: range / duration, range: range * 2.3, radius, damage,
    arc: { from, to, start: entity.world.tick, duration: ticks(duration) } })
}

function mechSwing(entity: Pilot, direction: Vec3) {
  const from = plus(entity.movement.position, vec(0, entity.movement.height * 0.72))
  emitCombat(entity, { type: 'melee', from, to: plus(from, scale(unit(direction), 9)), source: entity.id, heavy: true })
}

export function mechImpact(entity: Pilot, point: Vec3, radius: number, amount: number, shockwave = false, normal?: Vec3) {
  stressTerrain(entity.world, point, amount * 2, radius)
  emitCombat(entity, { type: 'area', point, radius, authoritative: true,
    blast: shockwave ? 'mechSlam' : 'mechVolley', ...(normal && { normal }) })
  for (const target of combatTargets(entity)) {
    if (target.kind !== 'pilot') continue
    const chest = strikeOrigin(target)
    const contact = areaContact(entity, target, point, radius, target.role === 'mech' ? areaTargetPoint(target, point) : chest)
    if (!contact?.strength) continue
    const { strength: fraction, offset } = contact
    applyDamage(entity, { source: entity.id, target: target.id, point: chest,
      amount: amount * (shockwave ? 0.55 + fraction * 0.45 : fraction),
      delivery: shockwave ? 'melee' : 'weapon' })
    if (isDead(target.vitals)) continue
    const away = unit(offset)
    const push = shockwave ? scale(unit(plus(away, vec(0, 0.42))), 12 * fraction) : scale(away, 7)
    abilityImpulse(target, push, shockwave && fraction > 0.25)
  }
}

function mechTelegraph(entity: Pilot, point: Vec3, radius: number) {
  emitCombat(entity, { type: 'telegraph', source: entity.id, from: point, attack: 'heavy' })
  emitCombat(entity, { type: 'area', point, radius })
}

export function freshMechAttacks(fireAt = 0) {
  return { fireAt, heat: 0, ventUntil: 0, volleyAt: 0, boostAt: 0, closeAt: 0,
    shockwaves: [] as { at: number; point: Vec3 }[] }
}

export function resolveMechCombat(entity: Pilot, input: ArenaInput, attacks: ReturnType<typeof freshMechAttacks>) {
  const { tick, terrain } = entity.world
  const { aimRig, aim, recoil } = entity.state
  const { position } = entity.movement
  const armed = entity.role === 'mech' && !isDead(entity.vitals)
  attacks.heat = Math.max(0, attacks.heat - 0.4)
  if (attacks.heat >= 100) attacks.ventUntil = Math.max(attacks.ventUntil, tick + ticks(1.4))
  if (input.combat.fire && tick >= Math.max(attacks.fireAt, attacks.ventUntil)) {
    attacks.fireAt = tick + ticks(0.18)
    if (armed) mechFire(entity)
    attacks.heat = Math.min(100, attacks.heat + 8)
  }
  if (input.aim.ads && tick >= attacks.volleyAt) {
    attacks.volleyAt = tick + ticks(8)
    const { origin, direction } = aimPose(aimRig, entity.movement, position, aim, recoil)
    const target = plus(origin, scale(direction, 24))
    const side = unit(vec(-direction.z, 0, direction.x))
    const from = plus(chestPoint(entity), scale(side, 2.5))
    for (const index of [-1, 0, 1]) {
      const point = plus(target, scale(side, index * 2.6))
      mechRocket(entity, from, point, 0.72 + (index + 1) * 0.16, 4.8, 55)
      mechTelegraph(entity, point, 4.8)
    }
  }
  attacks.shockwaves = attacks.shockwaves.filter(({ at, point }) => {
    if (at > tick) return true
    if (armed) mechImpact(entity, point, 9, 78, true)
    return false
  })
  if (input.combat.meleePressed && tick >= attacks.closeAt) {
    attacks.closeAt = tick + ticks(10)
    const { direction } = aimPose(aimRig, entity.movement, position, aim, recoil)
    const offset = plus(position, scale(unit(flat(direction)), 5))
    const point = groundPosition(terrain, offset, 8) ?? offset
    if (armed) mechSwing(entity, direction)
    mechTelegraph(entity, point, 9)
    attacks.shockwaves.push({ at: tick + ticks(0.72), point })
  }
  if (input.movement.boost && tick >= attacks.boostAt) {
    attacks.boostAt = tick + ticks(6)
    impulseMovement(entity.movement, scale(unit(plus(input.movement.wish, vec(0, 0.25))), 9 * propulsionScale(entity)))
  }
}

const swordShape = new RAPIER.Ball(swordTuning.sweepRadius)

const slashAngles = Array.from({ length: 9 }, (_, index) => (index / 4 - 1) * swordTuning.halfArc)
  .map(angle => ({ sin: Math.sin(angle), cos: Math.cos(angle) }))

export function currentWeapon(entity: Pilot) { return pilotWeapons[activeSlot(entity.state.arsenal).weapon] }

export function ammoRemaining(entity: Pilot) { return activeSlot(entity.state.arsenal).ammo }

function inGroundedSlide(entity: Pilot) {
  return entity.movement.grounded && entity.movement.sliding
}

export function hasSlideAmmo(entity: Pilot) {
  const slot = activeSlot(entity.state.arsenal)
  return inGroundedSlide(entity) && slot.ammo > 0 && !slot.reloadAt
}

export function reloadRemaining(entity: Pilot) { return seconds(activeSlot(entity.state.arsenal).reloadAt - entity.world.tick) }

export function chargingMelee(entity: Pilot) { return entity.state.meleeSince > 0 }

export function showingHeavyWindup(entity: Pilot) {
  return chargingMelee(entity) && entity.world.tick - entity.state.meleeSince >= ticks(swordTuning.heavyCue)
}

export function weaponSpread(entity: Pilot) {
  const speed = length(flat(entity.movement.velocity))
  const movementSpread = clamp((speed - 1) / 16, 0, 1) * (entity.state.aim.ads ? 0.004 : 0.011)
  const base = currentWeapon(entity).spread * (entity.state.aim.ads ? 0.46 : 1)
  return base + movementSpread + entity.state.recoil * 0.3
}

export function equipSecondary(entity: Pilot, weapon: SecondaryWeapon) {
  if (isDead(entity.vitals) || entity.state.arsenal.secondary) return false
  entity.state.arsenal.secondary = loadedSlot(weapon)
  return true
}

export function setSecondary(entity: Pilot, weapon?: SecondaryWeapon) {
  entity.state.arsenal.secondary = weapon && loadedSlot(weapon)
  entity.state.arsenal.active = 'primary'
}

export function prepareParry(entity: Pilot) {
  const now = entity.world.tick
  if (now < Math.max(entity.state.guard.readyAt, entity.state.attackLockUntil) || showingHeavyWindup(entity)
    || entity.state.swordSwing || entity.abilities.dash
    || entity.movement.rocket.plunge > 0) return
  entity.state.meleeSince = entity.state.meleeBufferedUntil = entity.state.fireBufferedUntil = 0
  entity.state.guard = { until: now + ticks(parryTuning.active), readyAt: now + ticks(parryTuning.cooldown),
    attackAt: now + ticks(parryTuning.whiffDuration), successTick: -1 }
}

export function canParry(entity: Pilot) {
  return entity.role === 'pilot' && (guarding(entity) || entity.state.guard.successTick === entity.world.tick)
}

export function parrySuccess(entity: Pilot) {
  const now = entity.world.tick
  if (entity.state.guard.successTick === now) return
  // The repeat delay starts at the original press. Attack recovery starts on contact.
  const startedAt = entity.state.guard.until - ticks(parryTuning.active)
  entity.state.guard = { until: now, readyAt: Math.max(now, startedAt + ticks(parryTuning.repeatDelay)),
    attackAt: now + ticks(parryTuning.successRecovery), successTick: now }
}

export function attacksBlocked(entity: Pilot) {
  return entity.world.tick < Math.max(entity.state.guard.attackAt, entity.state.attackLockUntil)
}

export function prepareSword(entity: Pilot, input: CombatInput) {
  const m = entity.movement
  const now = entity.world.tick
  if (entity.state.swordSwing && entity.world.tick >= entity.state.swordSwing.start
    + ticks(entity.state.swordSwing.heavy ? swordTuning.heavyActive : swordTuning.active)) {
    if (entity.state.swordSwing.heavy && !entity.state.swordSwing.struck.length) {
      entity.state.attackLockUntil = entity.world.tick + ticks(swordTuning.heavyWhiff)
    }
    entity.state.swordSwing = undefined
  }
  if (!input.melee) entity.state.meleeConsumed = false
  if (input.meleePressed) entity.state.meleeBufferedUntil = entity.world.tick + ticks(swordTuning.buffer)
  if (attacksBlocked(entity) || entity.abilities.dash || entity.world.tick < entity.state.meleeAt || m.rocket.plunge > 0 || m.rocket.recovery > 0) return
  if (!entity.state.meleeSince) {
    if (entity.state.meleeBufferedUntil < entity.world.tick && !(input.melee && !entity.state.meleeConsumed)) return
    entity.state.meleeBufferedUntil = 0
    entity.state.meleeSince = entity.world.tick
  }
  const held = now - entity.state.meleeSince
  const heavy = input.melee || showingHeavyWindup(entity)
  if (heavy && held === ticks(swordTuning.heavyCue)) {
    emitCombat(entity, { type: 'telegraph', from: chestPoint(entity), source: entity.id, attack: 'heavy' })
  }
  if (heavy && held < ticks(swordTuning.heavyWindup)) return
  const start = heavy ? now : Math.max(now, entity.state.meleeSince + ticks(swordTuning.lightWindup))
  entity.state.meleeSince = 0
  entity.state.meleeAt = now + ticks(swordTuning.repeat)
  entity.state.meleeConsumed = heavy && input.melee
  const verticalLimit = heavy ? 0.35 : m.grounded ? 0.42 : 0.92
  const { yaw, pitch } = entity.state.aim
  entity.state.swordSwing = { start, direction: directionOf(yaw, clamp(pitch, -verticalLimit, verticalLimit)), struck: [],
    ...(heavy && { heavy }) }
}

export function resolvePilotCombat(entity: Pilot, input: CombatInput, arsenal: PilotCombatState) {
  const point = chestPoint(entity)
  const now = entity.world.tick
  const sliding = inGroundedSlide(entity)
  let slot = activeSlot(arsenal)
  // A slide can interrupt a tactical reload while the weapon still has a round.
  if (sliding && slot.ammo > 0) slot.reloadAt = 0
  else if (slot.reloadAt && now >= slot.reloadAt) {
    slot.ammo = pilotWeapons[slot.weapon].magazine
    slot.reloadAt = 0
    emitCombat(entity, { type: 'reload', phase: 'finish', point })
  }
  if (input.dropWeapon && arsenal.secondary) {
    const weapon = arsenal.secondary.weapon
    arsenal.secondary = undefined
    arsenal.active = 'primary'
    arsenal.switchUntil = now + ticks(0.2)
    entity.world.policy.dropWeapon(entity, weapon)
  } else if (input.switchWeapon) switchSlot(arsenal, now)
  slot = activeSlot(arsenal)
  // Slashes and melee windup can overlap gunfire. A heavy lunge briefly owns
  // the attack animation, but does not pause the authoritative simulation.

  if (input.fire) entity.state.fireBufferedUntil = now + ticks(0.08)
  const firing = !attacksBlocked(entity) && entity.state.fireBufferedUntil >= now
  const weapon = pilotWeapons[slot.weapon]
  const wantsReload = input.reload || firing && slot.ammo === 0 && now >= slot.fireAt
  if (wantsReload && (!sliding || slot.ammo === 0) && slot.ammo < weapon.magazine && !slot.reloadAt) {
    slot.reloadAt = now + ticks(weapon.reload)
    emitCombat(entity, { type: 'reload', phase: 'start', point })
  }
  if (firing && slot.ammo > 0 && !slot.reloadAt && now >= slot.fireAt && now >= arsenal.switchUntil) {
    if (!sliding) slot.ammo--
    slot.fireAt = now + ticks(1 / weapon.rate)
    entity.state.fireAt = slot.fireAt
    entity.state.fireBufferedUntil = 0
    pilotFire(entity, arsenal)
    if (slot.ammo === 0 && !slot.reloadAt) {
      slot.reloadAt = now + ticks(weapon.reload)
      emitCombat(entity, { type: 'reload', phase: 'start', point })
    }
  }
}

export function collectMelee(entity: Pilot) {
  const swing = entity.state.swordSwing
  if (isDead(entity.vitals) || entity.role !== 'pilot' || !swing || entity.world.tick < swing.start) return
  const origin = chestPoint(entity)
  const reach = swing.heavy ? swordTuning.heavyReach : swordTuning.reach
  const targets = combatTargets(entity).filter(target => !isDead(target.vitals) && !swing.struck.includes(target.id)
    && length(flat(minus(targetPosition(target), origin))) <= reach + (target.kind === 'pilot' && target.role === 'mech' ? 2.6 : 0.85)
    && canAffect(entity, target)
    && hasClearPath(entity.world.terrain, origin, strikeOrigin(target)))
  let direction = swing.direction
  let best = 0.91
  // A small pull inside the frontal cone helps connect during a fast pass.
  // It changes the blade aim only. The lunge follows the same input on both peers.
  for (const target of targets) {
    const offset = minus(strikeOrigin(target), origin)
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
  const verticalTangent = unit(vec(-direction.x * direction.y, dot(flat(direction), flat(direction)), -direction.z * direction.y))
  for (const { sin, cos } of slashAngles) {
    const ray = swing.heavy
      ? plus(scale(direction, cos), scale(verticalTangent, sin))
      : vec(direction.x * cos + direction.z * sin, direction.y, direction.z * cos - direction.x * sin)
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
      .map(([target, point]) => ({ target, point, guarding: target.kind === 'pilot' && canParry(target) ? target : undefined })),
  }
}

export function resolveMelee({ entity, swing, origin, contacts }: NonNullable<ReturnType<typeof collectMelee>>) {
  let countered = false
  for (const { point, guarding } of contacts) {
    if (!guarding || countered) continue
    deflectMelee(entity, guarding, origin, point, Boolean(swing.heavy))
    countered = true
  }
  for (const { target, point, guarding } of contacts) {
    if (guarding || isDead(target.vitals)) continue
    swing.struck.push(target.id)
    applyDamage(entity, { source: entity.id, target: target.id, point,
      amount: swing.heavy ? swordTuning.heavyDamage : swordTuning.damage,
      delivery: 'melee', heavy: swing.heavy })
    if (isDead(target.vitals)) continue
    const away = swing.heavy ? swing.direction : unit(flat(minus(strikeOrigin(target), origin)))
    const launch = unit(plus(away, vec(0, swing.heavy ? 0.66 : 0.17)))
    abilityImpulse(target, scale(launch, swing.heavy ? swordTuning.heavyPush : swordTuning.lightPush), Boolean(swing.heavy))
  }
}

export function deflectMelee(attacker: Pilot | Dummy, defender: Pilot, origin: Vec3, point: Vec3, heavy: boolean) {
  parrySuccess(defender)
  const away = unit(flat(minus(origin, chestPoint(defender))))
  const direction = unit(plus(away, vec(0, heavy ? 0.23 : 0.63)))
  const lockUntil = defender.world.tick + ticks(parryTuning.attackerLockout)
  if (attacker.kind === 'pilot') {
    attacker.state.swordSwing = undefined
    attacker.state.attackLockUntil = Math.max(attacker.state.attackLockUntil, lockUntil)
  } else attacker.readyAt = lockUntil
  abilityImpulse(attacker, scale(direction, heavy ? parryTuning.heavyShove : parryTuning.lightLaunch), true)
  emitCombat(defender, { type: 'parry', point, source: defender.id, attacker: attacker.id, heavy, direction })
}

function pilotFire(entity: Pilot, arsenal: PilotCombatState) {
  const weaponId = activeSlot(arsenal).weapon
  const weapon = pilotWeapons[weaponId]
  const { from, direction, blocked, clearance, targets, options } = weaponLane(entity, weapon.range, false, weapon.delivery === 'hitscan')
  const spread = weaponSpread(entity)
  entity.state.recoil = Math.min(t.recoilLimit, entity.state.recoil + weapon.recoil * (entity.state.aim.ads ? 0.68 : 1))
  if (weapon.delivery === 'rocket') {
    const heading = blocked ? direction : spreadDirection(entity, direction, spread)
    launchProjectile(entity, { kind: 'launcher', id: ++arsenal.projectileSequence, position: from, direction: heading, distance: 0 })
    emitCombat(entity, { type: 'shot', from, to: plus(from, scale(heading, 0.7)), source: entity.id, surface: false, weapon: weaponId })
    return
  }
  for (let pellet = 0; pellet < weapon.pellets; pellet++) {
    const trace = blocked ? clearance : traceShot(entity, from, spreadDirection(entity, direction, spread), weapon.range, targets, options)
    if (pellet < 3) emitCombat(entity, { type: 'shot', from, to: trace.point, source: entity.id, surface: trace.surface, weapon: weaponId })
    if (trace.surface) stressTerrain(entity.world, trace.point, weapon.damage * 0.46)
    if (!trace.target) continue
    const distance = length(minus(trace.point, from))
    const falloff = clamp((distance - weapon.falloff) / (weapon.range - weapon.falloff), 0, 1)
    applyDamage(entity, { source: entity.id, target: trace.target.id, delivery: 'weapon',
      amount: weapon.damage * (1 - falloff * 0.55) * (trace.headshot ? 1.35 : 1),
      headshot: trace.headshot, point: trace.point })
  }
}

function weaponLane(entity: Pilot, range: number, mech: boolean, rewind = false) {
  const m = entity.movement
  const aim = aimPose(entity.state.aimRig, m, m.position, entity.state.aim, entity.state.recoil)
  const chest = chestPoint(entity)
  const muzzle = mech ? plus(chest, scale(unit(vec(-aim.facing.z, 0, aim.facing.x)), 2.5))
    : droneMuzzle(m.position, m.height, aim.facing)
  const barrel = minus(muzzle, chest)
  const targets = combatTargets(entity)
  const options = { rewind }
  const clearance = traceShot(entity, chest, unit(barrel), length(barrel), targets, options)
  const blocked = clearance.surface || Boolean(clearance.target)
  const intended = traceShot(entity, aim.origin, aim.direction, range, targets, options)
  const delta = minus(intended.point, muzzle)
  const direction = blocked ? unit(barrel) : dot(delta, aim.direction) > cut ? unit(delta) : aim.direction
  return { from: blocked ? chest : muzzle, direction, blocked, clearance, targets, options }
}

function spreadDirection(entity: Pilot, forward: Vec3, spread = weaponSpread(entity)) {
  let bits = (entity.weaponSeed + Math.imul(++entity.state.shots, 0x9e3779b9)) | 0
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
