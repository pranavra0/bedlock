import { firmware } from '../../content/combat/modifications'
import { hasFirmware } from './modifications'
import { cardWeaponSwitchSeconds } from '../../content/combat/equipment'
import { emitCombat } from './events'
import { sweepingStrike } from './operator-actions'
import { chargeOf, dashOf } from './effects'
import { stressTerrain } from './fracture'
import { sweepStage, cut, hasClearPath, distanceToTerrain } from '../physics/stage'
import { chestPoint, aimPose, directionOf } from './aim'
import { isDead, ticks, seconds, clamp, combatTuning as t } from './rules'
import { deflectFlight, launchFlight } from './projectiles'
import RAPIER from '@dimforge/rapier3d-compat'
import { interruptSword, type Pilot, type SwordSwing } from './combatant'
import { combatTargets, traceShot, sweepTarget, sweepHitboxes, sphereShape, canAffect, strikeOrigin, targetPosition, type CombatTarget } from './hitboxes'
import { unit, vec, plus, scale, minus, length, dot, type Vec3, flat } from '../movement/math'
import { applyDamage } from './damage'
import { swordMomentum, swordTuning, pilotWeapons, permanentWeapon } from '../../content/weapons/pilot'
import { pilotAttackMovement, swordDeflection } from '../../content/combat/pilot'
import type { MovementMotor } from '../movement/motor'
import { activeSlot, activeWeapon, cardWeapon, consumeCard, selectedCard, type PilotCombatState, droneMuzzle } from './pilot'
import { clearPursuit, dashState, grantPursuit, parryTuning, startMovementCommitment } from './recovery'
import { guarding } from './reaction'
import type { CombatInput } from './combat-input'
import { impulseBody, swordResponse } from './spatial'
import { body, contactGeometry, contactSphere, lifetime, sphere, transform } from './components'
import { flight } from './flight-components'
import { compareEntities } from '../ecs/world'
import type { Dummy } from './practice-targets'

const swordShape = new RAPIER.Ball(swordTuning.sweepRadius)

const slashAngles = Array.from({ length: 9 }, (_, index) => (index / 4 - 1) * swordTuning.halfArc)
  .map(angle => ({ sin: Math.sin(angle), cos: Math.cos(angle) }))

export function currentWeapon(entity: Pilot) { return pilotWeapons[activeWeapon(entity.weaponControl.arsenal)] }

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
  const action = dashState(entity)?.commitment
  if (action?.kind === 'parry') {
    action.until = now + pilotAttackMovement.parryRecoveryTicks
    grantPursuit(entity, action.id)
  }
}

export function attacksBlocked(entity: Pilot) {
  return entity.world.tick < Math.max(entity.defense.guard.attackAt, entity.defense.attackLockUntil)
}

export function prepareSword(entity: Pilot, input: CombatInput) {
  const m = entity.movement
  const now = entity.world.tick
  const dash = dashState(entity)
  if (entity.swordControl.swordSwing && entity.world.tick >= entity.swordControl.swordSwing.start
    + ticks(entity.swordControl.swordSwing.heavy ? swordTuning.heavyActive : swordTuning.active)) {
    if (entity.swordControl.swordSwing.heavy && !entity.swordControl.swordSwing.struck.length) {
      entity.defense.attackLockUntil = entity.world.tick + ticks(swordTuning.heavyWhiff)
      const action = dash?.commitment
      if (dash && action && action.id === entity.swordControl.swordSwing.actionId) {
        action.until = now + pilotAttackMovement.heavyWhiffRecoveryTicks
        delete dash.pending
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
  }
  const held = now - entity.swordControl.meleeSince
  const heavy = input.melee || showingHeavyWindup(entity)
  if (heavy && held === ticks(swordTuning.heavyCue)) {
    emitCombat(entity, { type: 'telegraph', from: chestPoint(entity.movement), source: entity.id, attack: 'heavy' })
    const activeAt = entity.swordControl.meleeSince + ticks(swordTuning.heavyWindup)
    startMovementCommitment(entity, 'heavy', activeAt + ticks(swordTuning.heavyActive) + pilotAttackMovement.heavyRecoveryTicks)
  }
  if (heavy && held < ticks(swordTuning.heavyWindup)) return
  const start = heavy ? now : Math.max(now, entity.swordControl.meleeSince + ticks(swordTuning.lightWindup))
  entity.swordControl.meleeSince = 0
  entity.swordControl.meleeAt = now + ticks(swordTuning.repeat)
  entity.swordControl.meleeConsumed = heavy && input.melee
  const verticalLimit = heavy ? 0.35 : m.grounded ? 0.42 : 0.92
  const { yaw, pitch } = entity.look.aim
  entity.swordControl.swordSwing = { start, direction: directionOf(yaw, clamp(pitch, -verticalLimit, verticalLimit)), struck: [],
    ...(heavy && { heavy, actionId: dash?.commitment?.id }) }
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
  }
  if (elapsed >= (heavy ? swordTuning.heavyLungeTicks : swordTuning.lungeTicks)) return
  const { lungeBonus } = heavy ? swordMomentum.heavy : swordMomentum.light
  const distance = (heavy ? swordTuning.heavyLunge : swordTuning.lunge) * (motor.grounded || heavy ? 1 : 0.72)
  return scale(direction, distance * (1 + (swing.momentum ?? 0) * lungeBonus))
}

export function resolvePilotCombat(entity: Pilot, input: CombatInput, arsenal: PilotCombatState, equipmentAction = false) {
  const point = chestPoint(entity.movement)
  const now = entity.world.tick
  const sliding = inGroundedSlide(entity)
  const control = entity.weaponControl
  const card = selectedCard(arsenal)
  const slot = card ?? arsenal.primary
  const weapon = pilotWeapons[card ? cardWeapon(card) : permanentWeapon]
  for (const pending of [arsenal.primary, ...arsenal.cards]) {
    if (!pending.reloadAt) continue
    if (pending === slot && sliding && pending.ammo > 0) pending.reloadAt = 0
    else if (now >= pending.reloadAt) {
      const missing = pilotWeapons['equipment' in pending ? cardWeapon(pending) : permanentWeapon].magazine - pending.ammo
      const rounds = 'reserve' in pending ? Math.min(missing, pending.reserve) : missing
      pending.ammo += rounds
      if ('reserve' in pending) pending.reserve -= rounds
      pending.reloadAt = 0
      if (pending === slot) emitCombat(entity, { type: 'reload', phase: 'finish', point })
    }
  }
  if (equipmentAction || input.castCard || input.selectCard !== undefined) {
    control.fireBufferedUntil = 0
    const requested = input.selectCard
    if (!input.castCard && requested !== undefined && requested !== arsenal.selected
      && (requested === 0 || arsenal.cards.some(held => held.id === requested))) {
      arsenal.selected = requested
      arsenal.switchUntil = now + ticks(cardWeaponSwitchSeconds)
    }
    return
  }
  if ((card?.id ?? 0) !== (input.cardId ?? 0)) {
    control.fireBufferedUntil = 0
    return
  }
  if (input.fire) control.fireBufferedUntil = now + ticks(0.08)
  const firing = !attacksBlocked(entity) && !chargeOf(entity) && control.fireBufferedUntil >= now
  const reserve = 'reserve' in slot ? slot.reserve : Infinity
  const wantsReload = input.reload || firing && slot.ammo === 0
  if (wantsReload && (!sliding || slot.ammo === 0) && slot.ammo < weapon.magazine && !slot.reloadAt && reserve > 0) startReload()
  if (!firing || slot.ammo === 0 || slot.reloadAt || now < Math.max(control.fireAt, arsenal.switchUntil)) return

  if (!sliding) slot.ammo--
  control.fireAt = now + ticks(1 / weapon.rate)
  control.fireBufferedUntil = 0
  pilotFire(entity, arsenal)
  if (slot.ammo > 0) return
  if (reserve > 0) startReload()
  else if (card) consumeCard(arsenal, card)

  function startReload() {
    const accelerated = card && entity.build.overclockArmed && hasFirmware(entity, 'overclock')
    slot.reloadAt = now + ticks(weapon.reload * (accelerated ? firmware.overclock.reloadScale : 1))
    if (accelerated) {
      delete entity.build.overclockArmed
      emitCombat(entity, { type: 'firmware', perk: 'overclock', armed: false })
    }
    emitCombat(entity, { type: 'reload', phase: 'start', point })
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
  const { entities, terrain, tick, prediction } = entity.world
  const bodies = prediction ? [] : entities.query(swordResponse, transform).flatMap(([id, , pose]) => {
    const contact = entities.get(id, contactSphere)
    const collider = contact ?? entities.get(id, sphere)
    const response = entities.get(id, body)
    if (id === entity.id || swing.struck.includes(id) || (entities.get(id, lifetime)?.until ?? Infinity) <= tick
      || response?.available?.(entity.id) === false || !response && !entities.get(id, flight)) return []
    const parts = entities.get(id, contactGeometry)?.()
      ?? (collider && [{ shape: sphereShape(collider.radius), center: contact?.center ?? vec() }])
    return parts?.length ? [{ id, position: pose.position, parts }] : []
  })
  if (!targets.length && !bodies.length) return
  const physical = new Map<string, Vec3>()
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
    for (const { id, position, parts } of bodies) {
      if (physical.has(id)) continue
      const impact = sweepHitboxes(swordShape, origin, ray, position, parts, reach)?.time_of_impact
      if (impact === undefined || wall && impact >= wall.time_of_impact) continue
      const point = plus(origin, scale(ray, impact))
      if (hasClearPath(terrain, origin, point)) physical.set(id, point)
    }
  }
  return {
    entity, swing, origin, physical,
    contacts: [...contacts].sort(([a], [b]) => a.id.localeCompare(b.id))
      .map(([target, point]) => ({ target, point, guarding: target.kind === 'pilot' && canParry(target) ? target : undefined })),
  }
}

export function resolveMelee({ entity, swing, origin, contacts, physical }: NonNullable<ReturnType<typeof collectMelee>>) {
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
      delivery: 'melee', heavy: swing.heavy, direction: swing.direction })
    if (damage && swing.heavy && !countered && entity.swordControl.swordSwing === swing
      && (target.kind === 'pilot' || target.kind === 'dummy')) grantPursuit(entity, swing.actionId)
    if (isDead(target.vitals)) continue
    if (damage && !swing.heavy && target.kind === 'pilot' && target.role === 'pilot' && showingHeavyWindup(target)) {
      interruptSword(target)
    }
    const away = swing.heavy ? swing.direction : unit(flat(minus(strikeOrigin(target), origin)))
    const launch = unit(plus(away, vec(0, swing.heavy ? 0.66 : 0.17)))
    const { impulseBonus } = swing.heavy ? swordMomentum.heavy : swordMomentum.light
    const push = (swing.heavy ? swordTuning.heavyPush : swordTuning.lightPush) * (1 + (swing.momentum ?? 0) * impulseBonus)
    if (!physical.has(target.id)) impulseBody(entity.world, target.id, {
      vector: scale(launch, push),
      strong: Boolean(swing.heavy), cause: { kind: 'actor', source: entity.id },
    })
  }
  const { world } = entity
  for (const [id, point] of [...physical].sort(([a], [b]) => compareEntities(a, b))) {
    const response = world.entities.get(id, swordResponse)
    if (!response) continue
    if (!swing.struck.includes(id)) swing.struck.push(id)
    if (response.lastHitAt === world.tick) continue
    const deflection = world.entities.get(id, flight) && { direction: swing.direction, heavy: Boolean(swing.heavy) }
    if (deflection) {
      const boost = hasFirmware(entity, 'resonance') ? firmware.resonance.speedScale : 1
      if (!deflectFlight(world, id, entity.id, swing.direction, boost)) continue
      if (boost !== 1) emitCombat(entity, { type: 'firmware', perk: 'resonance' })
    } else {
      impulseBody(world, id, { vector: scale(swing.direction, swordDeflection.propImpulse),
        strong: false, cause: { kind: 'actor', source: entity.id } })
    }
    response.lastHitAt = world.tick
    emitCombat(entity, { type: 'impact', point, ...(deflection && { deflection }) })
  }
}

export function deflectMelee(attacker: Pilot | Dummy, defender: Pilot, origin: Vec3, point: Vec3, heavy: boolean, lockout = parryTuning.attackerLockout) {
  parrySuccess(defender)
  const away = unit(flat(minus(origin, chestPoint(defender.movement))))
  const direction = unit(plus(away, vec(0, heavy ? 0.23 : 0.63)))
  const lockUntil = defender.world.tick + ticks(lockout)
  if (attacker.kind === 'pilot') {
    attacker.swordControl.swordSwing = undefined
    const dash = dashState(attacker)
    if (dash?.commitment?.kind === 'heavy') delete dash.commitment
    clearPursuit(attacker)
    const strike = attacker.world.entities.get(attacker.id, sweepingStrike)
    if (strike) strike.swing = undefined
    attacker.defense.attackLockUntil = Math.max(attacker.defense.attackLockUntil, lockUntil)
  } else attacker.readyAt = lockUntil
  impulseBody(defender.world, attacker.id, {
    vector: scale(direction, heavy ? parryTuning.heavyShove : parryTuning.lightLaunch),
    strong: true, cause: { kind: 'actor', source: defender.id },
  })
  emitCombat(defender, { type: 'parry', point, source: defender.id, attacker: attacker.id,
    attackerRevision: attacker.kind === 'pilot' ? attacker.life.revision : undefined, heavy, direction })
}

function pilotFire(entity: Pilot, arsenal: PilotCombatState) {
  const weaponId = activeWeapon(arsenal)
  const weapon = pilotWeapons[weaponId]
  const { from, direction, blocked, clearance, targets, options } = weaponLane(entity, weapon.range, weapon.delivery === 'hitscan')
  const spread = weaponSpread(entity)
  entity.look.recoil = Math.min(t.recoilLimit, entity.look.recoil + weapon.recoil * (entity.look.aim.ads ? 0.68 : 1))
  if (weapon.delivery === 'projectile') {
    const heading = blocked ? direction : spreadDirection(entity, direction, spread)
    const model = 'projectileModel' in weapon ? weapon.projectileModel : undefined
    launchFlight(entity, from, heading, weapon.flight, { kind: 'launcher', ...(model && { model }) })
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
      headshot: trace.headshot, point: trace.point, direction: unit(minus(trace.point, from)) })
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
