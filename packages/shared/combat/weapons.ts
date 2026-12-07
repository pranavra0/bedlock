import { emitCombat } from './events'
import { sweepingStrike } from './operator-actions'
import { dashOf } from './effects'
import { stressTerrain } from './fracture'
import { sweepStage, cut, hasClearPath, distanceToTerrain } from '../physics/stage'
import { chestPoint, aimPose, directionOf } from './aim'
import { isDead, ticks, seconds, clamp, combatTuning as t } from './rules'
import { launchFlight } from './projectiles'
import RAPIER from '@dimforge/rapier3d-compat'
import { interruptSword, type Pilot, type SwordSwing } from './combatant'
import { combatTargets, traceShot, sweepTarget, canAffect, strikeOrigin, targetPosition, type CombatTarget } from './hitboxes'
import { unit, vec, plus, scale, minus, length, dot, type Vec3, flat } from '../movement/math'
import { applyDamage } from './damage'
import { swordMomentum, swordTuning, pilotWeapons, type SecondaryWeapon } from '../../content/weapons/pilot'
import { pilotMovementCancel } from '../../content/combat/pilot'
import { swordBrake } from '../movement/locomotion'
import type { MovementMotor } from '../movement/motor'
import { activeSlot, loadedSlot, type PilotCombatState, switchSlot, droneMuzzle } from './pilot'
import { grantMovementCancel, parryTuning, startMovementCommitment } from './recovery'
import { guarding } from './reaction'
import type { CombatInput } from './combat-input'
import { impulseBody } from './spatial'
import type { Dummy } from './practice-targets'

const swordShape = new RAPIER.Ball(swordTuning.sweepRadius)

const slashAngles = Array.from({ length: 9 }, (_, index) => (index / 4 - 1) * swordTuning.halfArc)
  .map(angle => ({ sin: Math.sin(angle), cos: Math.cos(angle) }))

export function currentWeapon(entity: Pilot) { return pilotWeapons[activeSlot(entity.weaponControl.arsenal).weapon] }

export function ammoRemaining(entity: Pilot) { return activeSlot(entity.weaponControl.arsenal).ammo }

function inGroundedSlide(entity: Pilot) {
  return entity.movement.grounded && entity.movement.sliding
}

export function hasSlideAmmo(entity: Pilot) {
  const slot = activeSlot(entity.weaponControl.arsenal)
  return inGroundedSlide(entity) && slot.ammo > 0 && !slot.reloadAt
}

export function reloadRemaining(entity: Pilot) { return seconds(activeSlot(entity.weaponControl.arsenal).reloadAt - entity.world.tick) }

export function chargingMelee(entity: Pilot) { return entity.swordControl.meleeSince > 0 }

export function showingHeavyWindup(entity: Pilot) {
  return chargingMelee(entity) && entity.world.tick - entity.swordControl.meleeSince >= ticks(swordTuning.heavyCue)
}

export function weaponSpread(entity: Pilot) {
  const speed = length(flat(entity.movement.velocity))
  const movementSpread = clamp((speed - 1) / 16, 0, 1) * (entity.look.aim.ads ? 0.004 : 0.011)
  const base = currentWeapon(entity).spread * (entity.look.aim.ads ? 0.46 : 1)
  return base + movementSpread + entity.look.recoil * 0.3
}

export function equipSecondary(entity: Pilot, weapon: SecondaryWeapon) {
  if (isDead(entity.vitals) || entity.weaponControl.arsenal.secondary) return false
  entity.weaponControl.arsenal.secondary = loadedSlot(weapon)
  return true
}

export function setSecondary(entity: Pilot, weapon?: SecondaryWeapon) {
  entity.weaponControl.arsenal.secondary = weapon && loadedSlot(weapon)
  entity.weaponControl.arsenal.active = 'primary'
}

export function prepareParry(entity: Pilot) {
  const now = entity.world.tick
  if (now < Math.max(entity.defense.guard.readyAt, entity.defense.attackLockUntil) || showingHeavyWindup(entity)
    || entity.swordControl.swordSwing || dashOf(entity)
    || entity.movement.rocket.plunge > 0) return
  entity.swordControl.meleeSince = entity.swordControl.meleeBufferedUntil = entity.weaponControl.fireBufferedUntil = 0
  entity.defense.guard = { until: now + ticks(parryTuning.active), readyAt: now + ticks(parryTuning.cooldown),
    attackAt: now + ticks(parryTuning.whiffDuration), successTick: -1 }
  startMovementCommitment(entity, 'parry', entity.defense.guard.attackAt)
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
  const action = entity.defense.movementCommitment
  if (action?.kind === 'parry') {
    action.until = now + pilotMovementCancel.parryRecoveryTicks
    grantMovementCancel(entity, action.id)
  }
}

export function attacksBlocked(entity: Pilot) {
  return entity.world.tick < Math.max(entity.defense.guard.attackAt, entity.defense.attackLockUntil)
}

export function prepareSword(entity: Pilot, input: CombatInput) {
  const m = entity.movement
  const now = entity.world.tick
  if (entity.swordControl.swordSwing && entity.world.tick >= entity.swordControl.swordSwing.start
    + ticks(entity.swordControl.swordSwing.heavy ? swordTuning.heavyActive : swordTuning.active)) {
    if (entity.swordControl.swordSwing.heavy && !entity.swordControl.swordSwing.struck.length) {
      entity.defense.attackLockUntil = entity.world.tick + ticks(swordTuning.heavyWhiff)
      const action = entity.defense.movementCommitment
      if (action && action.id === entity.swordControl.swordSwing.actionId) {
        action.until = now + pilotMovementCancel.heavyWhiffRecoveryTicks
      }
    }
    entity.swordControl.swordSwing = undefined
  }
  if (!input.melee) entity.swordControl.meleeConsumed = false
  if (input.meleePressed) entity.swordControl.meleeBufferedUntil = entity.world.tick + ticks(swordTuning.buffer)
  if (attacksBlocked(entity) || dashOf(entity) || entity.world.tick < entity.swordControl.meleeAt || m.rocket.plunge > 0 || m.rocket.recovery > 0) return
  if (!entity.swordControl.meleeSince) {
    if (entity.swordControl.meleeBufferedUntil < entity.world.tick && !(input.melee && !entity.swordControl.meleeConsumed)) return
    entity.swordControl.meleeBufferedUntil = 0
    entity.swordControl.meleeSince = entity.world.tick
    startMovementCommitment(entity, 'sword', now + ticks(swordTuning.heavyWindup) + 1)
  }
  const held = now - entity.swordControl.meleeSince
  const heavy = input.melee || showingHeavyWindup(entity)
  if (heavy && held === ticks(swordTuning.heavyCue)) {
    emitCombat(entity, { type: 'telegraph', from: chestPoint(entity.movement), source: entity.id, attack: 'heavy' })
  }
  if (heavy && held < ticks(swordTuning.heavyWindup)) return
  const start = heavy ? now : Math.max(now, entity.swordControl.meleeSince + ticks(swordTuning.lightWindup))
  entity.swordControl.meleeSince = 0
  entity.swordControl.meleeAt = now + ticks(swordTuning.repeat)
  entity.swordControl.meleeConsumed = heavy && input.melee
  const verticalLimit = heavy ? 0.35 : m.grounded ? 0.42 : 0.92
  const { yaw, pitch } = entity.look.aim
  const until = start + ticks(heavy ? swordTuning.heavyActive : swordTuning.active) + pilotMovementCancel.swordRecoveryTicks
  const previous = entity.defense.movementCommitment
  const action = previous?.kind === 'sword' ? previous : startMovementCommitment(entity, 'sword', until)
  action.until = until
  entity.swordControl.swordSwing = { actionId: action.id, start, direction: directionOf(yaw, clamp(pitch, -verticalLimit, verticalLimit)), struck: [],
    ...(heavy && { heavy }) }
}

export function swordLunge(swing: SwordSwing, motor: MovementMotor, now: number) {
  const elapsed = now - swing.start
  if (elapsed < 0) return
  const { heavy } = swing
  const direction = heavy && !motor.grounded ? swing.direction : unit(flat(swing.direction))
  if (elapsed === 0 && swing.momentum === undefined) {
    const approach = Math.max(0, dot(motor.velocity, direction))
    const { minimumSpeed, fullBonusSpeed } = swordMomentum
    swing.momentum = clamp((approach - minimumSpeed) / (fullBonusSpeed - minimumSpeed), 0, 1)
    if (!heavy) swordBrake(motor)
  }
  if (elapsed >= (heavy ? swordTuning.heavyLungeTicks : swordTuning.lungeTicks)) return
  const { lungeBonus } = heavy ? swordMomentum.heavy : swordMomentum.light
  const distance = (heavy ? swordTuning.heavyLunge : swordTuning.lunge) * (motor.grounded || heavy ? 1 : 0.72)
  return scale(direction, distance * (1 + (swing.momentum ?? 0) * lungeBonus))
}

export function resolvePilotCombat(entity: Pilot, input: CombatInput, arsenal: PilotCombatState) {
  const point = chestPoint(entity.movement)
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

  if (input.fire) entity.weaponControl.fireBufferedUntil = now + ticks(0.08)
  const firing = !attacksBlocked(entity) && entity.weaponControl.fireBufferedUntil >= now
  const weapon = pilotWeapons[slot.weapon]
  const wantsReload = input.reload || firing && slot.ammo === 0 && now >= slot.fireAt
  if (wantsReload && (!sliding || slot.ammo === 0) && slot.ammo < weapon.magazine && !slot.reloadAt) {
    slot.reloadAt = now + ticks(weapon.reload)
    emitCombat(entity, { type: 'reload', phase: 'start', point })
  }
  if (firing && slot.ammo > 0 && !slot.reloadAt && now >= slot.fireAt && now >= arsenal.switchUntil) {
    if (!sliding) slot.ammo--
    slot.fireAt = now + ticks(1 / weapon.rate)
    entity.weaponControl.fireAt = slot.fireAt
    entity.weaponControl.fireBufferedUntil = 0
    pilotFire(entity, arsenal)
    if (slot.ammo === 0 && !slot.reloadAt) {
      slot.reloadAt = now + ticks(weapon.reload)
      emitCombat(entity, { type: 'reload', phase: 'start', point })
    }
  }
}

export function collectMelee(entity: Pilot) {
  const swing = entity.swordControl.swordSwing
  if (isDead(entity.vitals) || !swing || entity.world.tick < swing.start) return
  const origin = chestPoint(entity.movement)
  const reach = swing.heavy ? swordTuning.heavyReach : swordTuning.reach
  const targets = entity.world.prediction ? [] : combatTargets(entity).filter(target => !isDead(target.vitals) && !swing.struck.includes(target.id)
    && length(flat(minus(targetPosition(target), origin))) <= reach + (target.kind === 'pilot' ? Math.max(0.85, target.movement.tuning.radius + 0.3) : 0.85)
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
      const impact = sweepTarget(swordShape, origin, ray, target, reach)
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
    const damage = applyDamage(entity.world, { source: entity.id, target: target.id, point,
      amount: swing.heavy ? swordTuning.heavyDamage : swordTuning.damage,
      delivery: 'melee', heavy: swing.heavy })
    if (damage && !countered && entity.swordControl.swordSwing === swing) grantMovementCancel(entity, swing.actionId)
    if (isDead(target.vitals)) continue
    if (damage && !swing.heavy && target.kind === 'pilot' && target.role === 'pilot' && showingHeavyWindup(target)) {
      interruptSword(target)
    }
    const away = swing.heavy ? swing.direction : unit(flat(minus(strikeOrigin(target), origin)))
    const launch = unit(plus(away, vec(0, swing.heavy ? 0.66 : 0.17)))
    const { impulseBonus } = swing.heavy ? swordMomentum.heavy : swordMomentum.light
    const push = (swing.heavy ? swordTuning.heavyPush : swordTuning.lightPush) * (1 + (swing.momentum ?? 0) * impulseBonus)
    impulseBody(entity.world, target.id, {
      vector: scale(launch, push),
      strong: Boolean(swing.heavy), cause: { kind: 'actor', source: entity.id },
    })
  }
}

export function deflectMelee(attacker: Pilot | Dummy, defender: Pilot, origin: Vec3, point: Vec3, heavy: boolean, lockout = parryTuning.attackerLockout) {
  parrySuccess(defender)
  const away = unit(flat(minus(origin, chestPoint(defender.movement))))
  const direction = unit(plus(away, vec(0, heavy ? 0.23 : 0.63)))
  const lockUntil = defender.world.tick + ticks(lockout)
  if (attacker.kind === 'pilot') {
    attacker.swordControl.swordSwing = undefined
    if (attacker.defense.movementCommitment?.kind === 'sword') delete attacker.defense.movementCommitment
    const strike = attacker.world.entities.get(attacker.id, sweepingStrike)
    if (strike) strike.swing = undefined
    attacker.defense.attackLockUntil = Math.max(attacker.defense.attackLockUntil, lockUntil)
  } else attacker.readyAt = lockUntil
  impulseBody(defender.world, attacker.id, {
    vector: scale(direction, heavy ? parryTuning.heavyShove : parryTuning.lightLaunch),
    strong: true, cause: { kind: 'actor', source: defender.id },
  })
  emitCombat(defender, { type: 'parry', point, source: defender.id, attacker: attacker.id, heavy, direction })
}

function pilotFire(entity: Pilot, arsenal: PilotCombatState) {
  const weaponId = activeSlot(arsenal).weapon
  const weapon = pilotWeapons[weaponId]
  const { from, direction, blocked, clearance, targets, options } = weaponLane(entity, weapon.range, weapon.delivery === 'hitscan')
  const spread = weaponSpread(entity)
  entity.look.recoil = Math.min(t.recoilLimit, entity.look.recoil + weapon.recoil * (entity.look.aim.ads ? 0.68 : 1))
  if (weapon.delivery === 'rocket') {
    const heading = blocked ? direction : spreadDirection(entity, direction, spread)
    launchFlight(entity, from, heading, weapon.flight, { kind: 'launcher' })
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
    applyDamage(entity.world, { source: entity.id, target: trace.target.id, delivery: 'weapon',
      amount: weapon.damage * (1 - falloff * 0.55) * (trace.headshot ? 1.35 : 1),
      headshot: trace.headshot, point: trace.point })
  }
}

function weaponLane(entity: Pilot, range: number, rewind = false) {
  const m = entity.movement
  const aim = aimPose(entity.look.aimRig, m, m.position, entity.look.aim, entity.look.recoil)
  const chest = chestPoint(entity.movement)
  const muzzle = droneMuzzle(m.position, m.height, aim.facing)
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
  let bits = (entity.weaponSeed + Math.imul(++entity.weaponControl.shots, 0x9e3779b9)) | 0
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
