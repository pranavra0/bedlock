import { emitCombat } from './events'
import { sweepingStrike } from './operator-actions'
import { dashOf } from './effects'
import { stressTerrain } from './fracture'
import { sweepStage, cut, hasClearPath, distanceToTerrain } from '../physics/stage'
import { chestPoint, aimPose, directionOf } from './aim'
import { isDead, ticks, seconds, clamp, combatTuning as t } from './rules'
import { deflectFlight, launchFlight } from './projectiles'
import RAPIER from '@dimforge/rapier3d-compat'
import { interruptSword, type Pilot, type SwordSwing } from './combatant'
import { canDamage, combatTargets, traceShot, sweepTarget, sweepHitboxes, sphereShape, canAffect, strikeOrigin, targetPosition, type CombatTarget } from './hitboxes'
import { unit, vec, plus, scale, minus, length, dot, type Vec3, flat } from '../movement/math'
import { applyDamage } from './damage'
import { swordMomentum, swordTuning, pilotWeapons, swordLungeTuning, heavyLaunch, weaponSwitchSeconds, type LauncherProjectileModel, type PilotWeapon } from '../../content/weapons/pilot'
import { guidanceTarget } from './components'
import { parryTuning, pilotAttackMovement, swordDeflection } from '../../content/combat/pilot'
import type { MovementMotor } from '../movement/motor'
import { activeSlot, activeWeapon as armedWeapon, dropSelected, droneMuzzle, unlimitedReserve } from './pilot'
import { commandDrone, droneOf } from './drone'
import { pierceDamage } from './projectiles'
import { TICK } from '../movement/tuning'
import type { FlightDefinition } from '../../content/weapons/projectiles'
import { dashState, startMovementCommitment } from './recovery'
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

/** The selected weapon. */
export function activeWeapon(entity: Pilot): PilotWeapon { return armedWeapon(entity.weaponControl.arsenal) }

export function currentWeapon(entity: Pilot) { return pilotWeapons[activeWeapon(entity)] }

/** Only a docked gunbot can fire. */
export function canShoot(entity: Pilot) { return droneOf(entity)?.phase === 'docked' }

function inGroundedSlide(entity: Pilot) {
  return entity.movement.grounded && entity.movement.sliding
}

/** A grounded slide fires without spending rounds, while the magazine is loaded and not reloading. */
export function hasSlideAmmo(entity: Pilot) {
  const slot = activeSlot(entity.weaponControl.arsenal)
  return Boolean(slot) && inGroundedSlide(entity) && slot!.ammo > 0 && !slot!.reloadAt
}

export function reloadRemaining(entity: Pilot) {
  return seconds((activeSlot(entity.weaponControl.arsenal)?.reloadAt ?? 0) - entity.world.tick)
}

export function chargingMelee(entity: Pilot) { return entity.swordControl.meleeSince > 0 }

export function showingHeavyWindup(entity: Pilot) {
  return chargingMelee(entity) && entity.world.tick - entity.swordControl.meleeSince >= ticks(swordTuning.heavyCue)
}

export function weaponSpread(entity: Pilot) {
  const base = currentWeapon(entity).spread * (entity.look.aim.ads ? 0.46 : 1)
  return base + entity.look.recoil * 0.3
}

export function prepareParry(entity: Pilot) {
  const now = entity.world.tick
  if (now < Math.max(entity.defense.guard.readyAt, entity.defense.attackLockUntil) || showingHeavyWindup(entity)
    || entity.swordControl.swordSwing || dashOf(entity)
    || entity.movement.rocket.plunge > 0) return
  entity.swordControl.meleeSince = entity.swordControl.meleeBufferedUntil = entity.weaponControl.fireBufferedUntil = 0
  const until = now + ticks(parryTuning.active)
  entity.defense.guard = { until, readyAt: now + ticks(parryTuning.cooldown), attackAt: until, successTick: -1 }
  // A whiffed parry locks the blade only. Success clears the lock for the punish.
  entity.swordControl.meleeAt = Math.max(entity.swordControl.meleeAt, until + ticks(parryTuning.whiffBlade))
  startMovementCommitment(entity, 'parry', until)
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
  entity.swordControl.meleeAt = Math.min(entity.swordControl.meleeAt, entity.defense.guard.attackAt)
  const action = dashState(entity)?.commitment
  if (action?.kind === 'parry') action.until = now + pilotAttackMovement.parryRecoveryTicks
}

export function attacksBlocked(entity: Pilot) {
  return entity.world.tick < Math.max(entity.defense.guard.attackAt, entity.defense.attackLockUntil)
}

export function prepareSword(entity: Pilot, input: CombatInput) {
  const m = entity.movement
  const now = entity.world.tick
  const dash = dashState(entity)
  const ending = entity.swordControl.swordSwing
  if (ending && now >= ending.start + ticks(ending.heavy ? swordTuning.heavyActive : swordTuning.active)) {
    if (ending.heavy && !ending.struck.length) {
      entity.defense.attackLockUntil = now + ticks(swordTuning.heavyWhiff)
      const action = dash?.commitment
      if (action && action.id === ending.actionId) {
        action.until = now + pilotAttackMovement.heavyWhiffRecoveryTicks
      }
    }
    if (ending.lunge && !ending.struck.length) {
      // A whiffed lunge costs blade and dash, never the drone.
      const lock = now + ticks(swordLungeTuning.whiffLock)
      entity.swordControl.meleeAt = Math.max(entity.swordControl.meleeAt, lock)
      if (dash) dash.readyAt = Math.max(dash.readyAt, lock)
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
  const { yaw, pitch } = entity.look.aim
  const windupEnd = entity.swordControl.meleeSince + ticks(swordTuning.lightWindup)
  entity.swordControl.meleeSince = 0
  entity.swordControl.meleeConsumed = heavy && input.melee
  const lunge = heavy ? undefined : lungeTarget(entity)
  const start = heavy ? now : lunge ? now + ticks(swordLungeTuning.travel) : Math.max(now, windupEnd)
  entity.swordControl.meleeAt = now + ticks(swordTuning.repeat)
  const verticalLimit = heavy ? 0.35 : m.grounded ? 0.42 : 0.92
  const aimed = directionOf(yaw, clamp(pitch, -verticalLimit, verticalLimit))
  entity.swordControl.swordSwing = {
    start, direction: lunge ? lunge.strike : aimed, struck: [],
    ...(heavy && { heavy, actionId: dash?.commitment?.id, launch: directionOf(yaw, pitch) }),
    ...(lunge && { lunge: { target: lunge.id, direction: lunge.direction, step: lunge.travel / Math.max(1, start - now) } }),
  }
  if (lunge) emitCombat(entity, { type: 'lunge', from: chestPoint(m), direction: lunge.direction, source: entity.id, target: lunge.id })
}

/**
 * The best lunge target inside the camera cone, or nothing when the closest target is already in reach.
 * Approach speed along the aim lengthens the cone, and a parry punish widens it toward the staggered attacker.
 */
export function lungeTarget(entity: Pilot) {
  const { entities, tick, policy, terrain } = entity.world
  const m = entity.movement
  const from = chestPoint(m)
  const { origin, direction: aim } = aimPose(entity.look.aimRig, m, m.position, entity.look.aim, 0)
  const { minimumSpeed, fullBonusSpeed } = swordMomentum
  const approach = clamp((dot(m.velocity, aim) - minimumSpeed) / (fullBonusSpeed - minimumSpeed), 0, 1)
  const t = swordLungeTuning
  const punish = entity.defense.punish && tick < entity.defense.punish.until ? entity.defense.punish.target : undefined
  let best: { id: string; direction: Vec3; strike: Vec3; travel: number; score: number } | undefined
  for (const [id, target] of entities.query(guidanceTarget)) {
    if (id === entity.id || !target.eligible(tick) || !policy.allowsDamage(entity.id, id)) continue
    const point = target.point()
    const offset = minus(point, from)
    const distance = length(offset)
    const punishing = id === punish
    const range = t.range + approach * t.momentumRange + (punishing ? 2 : 0)
    if (distance > range || distance < cut) continue
    const alignment = dot(unit(minus(point, origin)), aim)
    if (alignment < Math.cos(t.halfAngle * (punishing ? 2 : 1))) continue
    const score = alignment - 0.02 * distance + (punishing ? 1 : 0)
    if (best && score <= best.score) continue
    if (!hasClearPath(terrain, from, point)) continue
    const direction = unit(offset)
    // A target already inside light reach gets an ordinary strike.
    // Current velocity already covers part of the gap, so the lunge adds only the rest.
    const inReach = length(flat(offset)) <= swordTuning.reach
    const carried = Math.max(0, dot(m.velocity, direction)) * t.travel
    best = { id, direction, strike: direction, travel: inReach ? 0 : Math.max(0, distance - t.stopDistance - carried), score }
  }
  return best && best.travel > 0 ? best : undefined
}

export function swordLunge(swing: SwordSwing, motor: MovementMotor, now: number) {
  const elapsed = now - swing.start
  if (elapsed < 0) return swing.lunge && scale(swing.lunge.direction, swing.lunge.step)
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

export function resolvePilotCombat(entity: Pilot, input: CombatInput) {
  const now = entity.world.tick
  const control = entity.weaponControl
  const arsenal = control.arsenal
  const point = chestPoint(entity.movement)
  commandDrone(entity, input.deployPressed)
  const sliding = inGroundedSlide(entity)
  const slot = activeSlot(arsenal)
  for (const pending of arsenal.slots) {
    if (!pending.reloadAt) continue
    // A grounded slide with rounds loaded cancels the reload and keeps firing for free.
    if (pending === slot && sliding && pending.ammo > 0) pending.reloadAt = 0
    else if (now >= pending.reloadAt) {
      const unlimited = unlimitedReserve(pending.weapon)
      const rounds = Math.min(pilotWeapons[pending.weapon].magazine - pending.ammo, unlimited ? Infinity : pending.reserve)
      pending.ammo += rounds
      if (!unlimited) pending.reserve -= rounds
      pending.reloadAt = 0
      if (pending === slot) emitCombat(entity, { type: 'reload', phase: 'finish', point })
    }
  }
  const switchTo = input.selectSlot ?? (input.cycleWeapon ? (arsenal.selected + 1) % arsenal.slots.length : undefined)
  if (switchTo !== undefined && switchTo !== arsenal.selected && arsenal.slots[switchTo]) {
    arsenal.selected = switchTo
    arsenal.switchUntil = now + ticks(weaponSwitchSeconds)
    control.fireBufferedUntil = 0
    return
  }
  if (input.dropWeapon) {
    const dropped = dropSelected(arsenal)
    if (dropped) {
      arsenal.switchUntil = now + ticks(weaponSwitchSeconds)
      if (!entity.world.prediction) entity.world.policy.dropWeapon?.(entity.id, dropped)
    }
    control.fireBufferedUntil = 0
    return
  }
  if (!slot) return
  const weapon = pilotWeapons[slot.weapon]
  if (input.fire) control.fireBufferedUntil = now + ticks(0.08)
  const firing = !attacksBlocked(entity) && control.fireBufferedUntil >= now
  const hasReserve = unlimitedReserve(slot.weapon) || slot.reserve > 0
  const wantsReload = input.reload || firing && slot.ammo === 0
  // The gunbot reloads on the shoulder, so a reload can't start while it is away.
  if (wantsReload && canShoot(entity) && (!sliding || slot.ammo === 0) && slot.ammo < weapon.magazine && !slot.reloadAt && hasReserve) startReload()
  if (!firing || slot.ammo === 0 || slot.reloadAt || now < Math.max(control.fireAt, arsenal.switchUntil) || !canShoot(entity)) return
  if (!sliding) slot.ammo--
  control.fireAt = now + ticks(1 / weapon.rate)
  control.fireBufferedUntil = 0
  pilotFire(entity)
  if (slot.ammo === 0 && hasReserve) startReload()

  function startReload() {
    slot!.reloadAt = now + ticks(weapon.reload)
    emitCombat(entity, { type: 'reload', phase: 'start', point })
  }
}

export function collectMelee(entity: Pilot) {
  const swing = entity.swordControl.swordSwing
  if (isDead(entity.vitals) || !swing || entity.world.tick < swing.start) return
  const origin = chestPoint(entity.movement)
  const { punish } = entity.defense
  const punishing = punish && entity.world.tick < punish.until ? punish.target : undefined
  const reachOf = (id: string) => (swing.heavy ? swordTuning.heavyReach : swordTuning.reach) + (id === punishing ? parryTuning.punishReach : 0)
  const reach = reachOf(punishing ?? '')
  const targets = entity.world.prediction ? [] : combatTargets(entity).filter(target => !isDead(target.vitals) && !swing.struck.includes(target.id)
    && length(flat(minus(targetPosition(target), origin))) <= reachOf(target.id) + (target.kind === 'pilot' ? Math.max(0.85, target.movement.tuning.radius + 0.3) : 0.85)
    && canAffect(entity, target)
    && hasClearPath(entity.world.terrain, origin, strikeOrigin(target)))
  let direction = swing.direction
  let best = 0.91
  // A small pull inside the frontal cone helps connect during a fast pass.
  // It changes the blade aim only. The lunge follows the same input on both peers.
  // The guaranteed punish turns the blade fully toward the staggered attacker.
  for (const target of targets) {
    const offset = minus(strikeOrigin(target), origin)
    if (length(offset) > reachOf(target.id) + 0.45) continue
    const towards = unit(offset)
    if (target.id === punishing) {
      direction = towards
      break
    }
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
      // Only a committed heavy or lunge can be parried. A plain light beats the parrying pilot.
      .map(([target, point]) => ({ target, point,
        guarding: (swing.heavy || swing.lunge) && target.kind === 'pilot' && canParry(target) ? target : undefined })),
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
    if (target.kind === 'pilot' && target.id === entity.defense.punish?.target) delete entity.defense.punish
    if (isDead(target.vitals)) continue
    if (damage && !swing.heavy && target.kind === 'pilot' && target.role === 'pilot' && showingHeavyWindup(target)) {
      interruptSword(target)
    }
    const away = swing.heavy ? swing.direction : unit(flat(minus(strikeOrigin(target), origin)))
    const launch = swing.heavy ? aimedLaunch(away, swing.launch) : unit(plus(away, vec(0, 0.17)))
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
      if (!deflectFlight(world, id, entity.id, swing.direction)) continue
    } else {
      impulseBody(world, id, { vector: scale(swing.direction, swordDeflection.propImpulse),
        strong: false, cause: { kind: 'actor', source: entity.id } })
    }
    response.lastHitAt = world.tick
    emitCombat(entity, { type: 'impact', point, ...(deflection && { deflection }) })
  }
}

/**
 * A successful parry staggers the attacker: blade, drone fire and parry lock, and steering drops.
 * The defender is marked for a guaranteed punish against the attacker until the stagger ends.
 */
export function deflectMelee(attacker: Pilot | Dummy, defender: Pilot, origin: Vec3, point: Vec3, heavy: boolean, lockout = parryTuning.stagger) {
  parrySuccess(defender)
  const away = unit(flat(minus(origin, chestPoint(defender.movement))))
  const direction = unit(plus(away, vec(0, 0.2)))
  const lockUntil = defender.world.tick + ticks(lockout)
  if (attacker.kind === 'pilot') {
    attacker.swordControl.swordSwing = undefined
    attacker.swordControl.meleeSince = 0
    const dash = dashState(attacker)
    if (dash?.commitment?.kind === 'heavy') delete dash.commitment
    const strike = attacker.world.entities.get(attacker.id, sweepingStrike)
    if (strike) strike.swing = undefined
    attacker.defense.attackLockUntil = Math.max(attacker.defense.attackLockUntil, lockUntil)
    attacker.defense.staggerUntil = Math.max(attacker.defense.staggerUntil ?? 0, lockUntil)
    defender.defense.punish = { target: attacker.id, until: lockUntil }
  } else attacker.readyAt = lockUntil
  impulseBody(defender.world, attacker.id, {
    vector: scale(direction, parryTuning.shove),
    strong: false, cause: { kind: 'actor', source: defender.id },
  })
  emitCombat(defender, { type: 'parry', point, source: defender.id, attacker: attacker.id,
    attackerRevision: attacker.kind === 'pilot' ? attacker.life.revision : undefined, heavy, direction })
}

/** Clamps the attacker's aim into a cone around the default launch line. */
export function aimedLaunch(away: Vec3, aim: Vec3 | undefined) {
  const axis = unit(plus(unit(flat(away)), vec(0, heavyLaunch.lift)))
  if (!aim) return unit(plus(away, vec(0, 0.66)))
  const alignment = clamp(dot(aim, axis), -1, 1)
  if (alignment >= Math.cos(heavyLaunch.halfAngle)) return unit(aim)
  const across = minus(aim, scale(axis, alignment))
  const side = length(across) > cut ? unit(across) : vec(0, 1)
  return unit(plus(scale(axis, Math.cos(heavyLaunch.halfAngle)), scale(side, Math.sin(heavyLaunch.halfAngle))))
}

function pilotFire(entity: Pilot) {
  const weaponId = activeWeapon(entity)
  const weapon = pilotWeapons[weaponId]
  const { from, direction, blocked } = weaponLane(entity, weapon.range)
  const spread = weaponSpread(entity)
  entity.look.recoil = Math.min(t.recoilLimit, entity.look.recoil + weapon.recoil * (entity.look.aim.ads ? 0.68 : 1))
  const model = 'projectileModel' in weapon ? weapon.projectileModel : undefined
  for (let pellet = 0; pellet < weapon.pellets; pellet++) {
    const heading = blocked ? direction : spreadDirection(entity, direction, spread)
    launchBolt(entity, from, heading, weapon.flight, model)
    if (pellet < 3) emitCombat(entity, { type: 'shot', from, to: plus(from, scale(heading, 0.7)), source: entity.id, surface: false, weapon: weaponId })
  }
}

/**
 * Launches a docked shot. On the server a piercing bolt first catches up by the shooter's latency
 * against rewound target poses, so a shot that looked like a hit on the shooter's screen lands.
 */
function launchBolt(entity: Pilot, from: Vec3, direction: Vec3, definition: FlightDefinition, model?: LauncherProjectileModel) {
  const { world } = entity
  const latency = definition.pierce && !world.prediction ? world.policy.latency?.(entity.id) ?? 0 : 0
  const catchUp = Math.min(definition.range ?? Infinity, definition.speed * latency * TICK)
  if (catchUp > cut) {
    const trace = traceShot(entity, from, direction, catchUp, combatTargets(entity), { rewind: true })
    const pierce = definition.pierce!
    if (trace.target) {
      if (canDamage(world, entity.id, trace.target)) {
        const travelled = length(minus(trace.point, from))
        applyDamage(world, { source: entity.id, target: trace.target.id, delivery: pierce.delivery ?? 'weapon', direction,
          amount: pierceDamage(pierce, travelled, definition.range ?? Infinity) * (trace.headshot ? pierce.headshot ?? 1 : 1),
          ...(trace.headshot && { headshot: true }), point: trace.point })
        if (pierce.push && !isDead(trace.target.vitals)) impulseBody(world, trace.target.id, {
          vector: scale(direction, pierce.push), strong: false, cause: { kind: 'actor', source: entity.id } })
      }
      if (pierce.hits <= 1) return
    }
    if (trace.surface) {
      stressTerrain(world, trace.point, pierce.terrainStress, 0.8)
      return
    }
    from = trace.target ? trace.point : plus(from, scale(direction, catchUp))
  }
  launchFlight(entity, from, direction, definition, { kind: 'launcher', ...(model && { model }) })
}

function weaponLane(entity: Pilot, range: number) {
  const m = entity.movement
  const aim = aimPose(entity.look.aimRig, m, m.position, entity.look.aim, entity.look.recoil)
  const chest = chestPoint(entity.movement)
  const muzzle = droneMuzzle(m.position, m.height, aim.facing)
  const barrel = minus(muzzle, chest)
  const targets = combatTargets(entity)
  const clearance = traceShot(entity, chest, unit(barrel), length(barrel), targets)
  const blocked = clearance.surface || Boolean(clearance.target)
  const intended = traceShot(entity, aim.origin, aim.direction, range, targets, { rewind: true })
  const delta = minus(intended.point, muzzle)
  const direction = blocked ? unit(barrel) : dot(delta, aim.direction) > cut ? unit(delta) : aim.direction
  return { from: blocked ? chest : muzzle, direction, blocked }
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
