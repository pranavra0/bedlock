import { milestones, milestoneCount } from '../../content/patches/pilot'
import { activeShift, heavyTrigger } from './gravity'
import { fireRateScale, formedWeapon, impactScale, magazineSize, reachScale } from './patches'
import { recoilThroughRig } from './rig'
import { gunHit } from './gun-hits'
import { emitCombat } from './events'
import { stressTerrain } from './fracture'
import { cut, hasClearPath, distanceToTerrain } from '../physics/stage'
import { chestPoint, aimPose, directionOf } from './aim'
import { isDead, ticks, seconds, clamp, combatTuning as t } from './rules'
import { deflectFlight, launchFlight, returnGuardedFlight } from './projectiles'
import RAPIER from '@dimforge/rapier3d-compat'
import { applyRoleProfile, interruptSword, type Pilot, type SwordSwing } from './combatant'
import { canDamage, combatTargets, traceShot, canAffect, strikeOrigin, targetPosition, type CombatTarget, type Hitbox } from './hitboxes'
import { unit, vec, plus, scale, minus, length, dot, type Vec3, flat } from '../movement/math'
import { applyDamage } from './damage'
import { swordMomentum, swordTuning, swordVolume, pilotWeapons, swordLungeTuning, heavyLaunch, weaponSwitchSeconds, type LauncherProjectileModel, type PilotWeapon, type WeaponDefinition } from '../../content/weapons/pilot'
import { actionPolicy, attacksBlocked, heavyPhase } from './action-policy'
import { guidanceTarget, hurtbox } from './components'
import { heavyCharge, heavyFuelCharge, parryTuning, pilotAttackMovement, pilotSpike, swordDeflection } from '../../content/combat/pilot'
import { activeSlot, activeWeapon as armedWeapon, dropSelected, droneMuzzle, unlimitedReserve } from './pilot'
import { commandDrone, droneOf } from './drone'
import { pierceDamage, piercePush } from './projectiles'
import { TICK } from '../movement/tuning'
import { spendFuel } from '../movement/locomotion'
import { dashState, startMovementCommitment } from './recovery'
import { catchingShots, guarding } from './reaction'
import type { CombatInput } from './combat-input'
import { bladeBat, impulseBody, swordResponse } from './spatial'
import { body, contactSphere, lifetime, motion, sphere, transform } from './components'
import { flight } from './flight-components'
import { compareEntities } from '../ecs/world'
import { bladeReactions, endHang, enterHang, knockedDown, punishes, rewardAirCombat, spike, strikeReactingBody } from './air-melee'
import type { Dummy } from './practice-targets'
import { airChargeSpeed, beginHeavyCharge, extendHeavyHold, holdSpeed, momentumFraction, releaseHeavyCharge, spendStored, startWhiffCarry, storedSpeed } from './air-duel'


/** The selected weapon. */
export function activeWeapon(entity: Pilot): PilotWeapon { return armedWeapon(entity.weaponControl.arsenal) }

/** The selected weapon as it fires: grown into the pilot's form. */
export function currentWeapon(entity: Pilot): WeaponDefinition {
  const slot = activeSlot(entity.weaponControl.arsenal)
  return slot ? formedWeapon(entity, slot) : pilotWeapons[activeWeapon(entity)]
}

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

/** Request a top-off through ordinary input so prediction and replays see the same command. */
export function shouldTopOff(entity: Pilot) {
  const { arsenal, fireAt, fireBufferedUntil } = entity.weaponControl
  const now = entity.world.tick
  const slot = activeSlot(arsenal)
  return Boolean(slot && !slot.reloadAt && now >= Math.max(fireAt, arsenal.switchUntil)
    && now > fireBufferedUntil && !inGroundedSlide(entity) && slot.ammo < magazineSize(entity, slot.weapon)
    && (unlimitedReserve(slot.weapon) || slot.reserve > 0) && canShoot(entity))
}

export function reloadRemaining(entity: Pilot) {
  return seconds((activeSlot(entity.weaponControl.arsenal)?.reloadAt ?? 0) - entity.world.tick)
}

export function chargingMelee(entity: Pilot) { return entity.swordControl.meleeSince > 0 }

/** The heavy's visible preparation has begun. */
export function showingHeavyWindup(entity: Pilot) {
  return chargingMelee(entity) && entity.world.tick - entity.swordControl.meleeSince >= ticks(swordTuning.heavyCue)
}

export { attacksBlocked }

export function weaponSpread(entity: Pilot) {
  const base = currentWeapon(entity).spread * (entity.look.aim.ads ? 0.46 : 1)
  return base + entity.look.recoil * 0.12
}

export function parryReady(entity: Pilot) {
  // A heavy that shows its preparation can only be cancelled by a dash feint, never by a free parry.
  return !(entity.world.tick < Math.max(entity.defense.guard.readyAt, entity.defense.attackLockUntil) || knockedDown(entity) || showingHeavyWindup(entity)
    || entity.swordControl.swordSwing
    || entity.movement.rocket.plunge > 0)
}

export function prepareParry(entity: Pilot, pressed = false) {
  const now = entity.world.tick
  if (pressed) entity.defense.guard.bufferedUntil = now + ticks(parryTuning.buffer)
  if (entity.defense.guard.bufferedUntil === undefined) return false
  if (now > entity.defense.guard.bufferedUntil) {
    delete entity.defense.guard.bufferedUntil
    return false
  }
  if (!parryReady(entity)) return false
  entity.swordControl.meleeSince = entity.swordControl.meleeBufferedUntil = entity.weaponControl.fireBufferedUntil = 0
  const until = now + ticks(parryTuning.active)
  entity.defense.guard = { until, readyAt: now + ticks(parryTuning.cooldown), attackAt: until, successTick: -1 }
  // A whiffed parry leaves the pilot open: the blade stays locked. Success clears the lock for the punish.
  entity.swordControl.meleeAt = Math.max(entity.swordControl.meleeAt, until + ticks(parryTuning.open))
  startMovementCommitment(entity, 'parry', until)
  emitCombat(entity, { type: 'telegraph', from: chestPoint(entity.movement), source: entity.id, attack: 'guard' })
  return true
}

export function canParry(entity: Pilot) {
  return guarding(entity) || entity.defense.guard.successTick === entity.world.tick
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

export function prepareSword(entity: Pilot, input: CombatInput) {
  const m = entity.movement
  const now = entity.world.tick
  const dash = dashState(entity)
  const ending = entity.swordControl.swordSwing
  if (ending && now >= ending.start + ticks(ending.heavy ? swordTuning.heavyActive : swordTuning.active)) {
    if ((ending.heavy || ending.lunge) && !ending.struck.length) {
      emitCombat(entity, { type: 'telegraph', from: m.position, source: entity.id, attack: 'whiff' })
      startWhiffCarry(entity)
    }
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
  if (attacksBlocked(entity) || entity.world.tick < entity.swordControl.meleeAt || m.rocket.plunge > 0 || m.rocket.recovery > 0) return
  if (!entity.swordControl.meleeSince) {
    if (entity.swordControl.meleeBufferedUntil < entity.world.tick && !(input.melee && !entity.swordControl.meleeConsumed)) return
    entity.swordControl.meleeBufferedUntil = 0
    entity.swordControl.meleeSince = entity.world.tick
  }
  const held = now - entity.swordControl.meleeSince
  // Once the heavy shows its preparation it is latched: releasing the button no longer turns it into a light.
  const heavy = input.melee || showingHeavyWindup(entity)
  if (heavy && held === ticks(swordTuning.heavyCue)) {
    emitCombat(entity, { type: 'telegraph', from: chestPoint(entity.movement), source: entity.id, attack: 'heavy',
      direction: directionOf(entity.look.aim.yaw, entity.look.aim.pitch) })
    beginHeavyCharge(entity)
  }
  if (heavy && held === ticks(swordTuning.heavyCommit)) {
    emitCombat(entity, { type: 'telegraph', from: chestPoint(entity.movement), source: entity.id, attack: 'commit',
      direction: directionOf(entity.look.aim.yaw, entity.look.aim.pitch) })
    const activeAt = entity.swordControl.meleeSince + ticks(swordTuning.heavyWindup)
    startMovementCommitment(entity, 'heavy', activeAt + ticks(swordTuning.heavyActive) + pilotAttackMovement.heavyRecoveryTicks)
  }
  if (heavy && held < ticks(swordTuning.heavyWindup)) return
  let fuelCharge = entity.swordControl.fuelCharge ?? 0
  if (heavy && input.melee && m.rocket.fuel > 0) {
    const capacity = entity.baseline.movement.rocket.capacity
    const perTick = capacity * heavyFuelCharge.fuelPerSecond * TICK
    const cost = m.rocket.fuel <= perTick + 1e-8 ? m.rocket.fuel : perTick
    spendFuel(m, cost)
    fuelCharge += cost / capacity
    if (m.rocket.fuel > 0) {
      entity.swordControl.fuelCharge = fuelCharge
      if (dash?.commitment?.kind === 'heavy') dash.commitment.until++
      extendHeavyHold(entity, now + 1)
      return
    }
  }
  const airCharge = heavy && !m.grounded ? entity.swordControl.airCharge : undefined
  delete entity.swordControl.fuelCharge
  delete entity.swordControl.airCharge
  const { yaw, pitch } = entity.look.aim
  const windupEnd = entity.swordControl.meleeSince + ticks(swordTuning.lightWindup)
  entity.swordControl.meleeSince = 0
  entity.swordControl.meleeConsumed = heavy && input.melee
  const lunge = heavy ? undefined : lungeTarget(entity)
  // A lunge spends held speed (from a parry): it travels at least that fast and counts it as approach.
  const spent = lunge ? spendStored(entity) : 0
  const start = heavy ? now : lunge ? now + lunge.ticks : Math.max(now, windupEnd)
  entity.swordControl.meleeAt = now + ticks(swordTuning.repeat)
  const verticalLimit = heavy ? 0.45 : m.grounded ? 0.42 : 0.92
  const aimed = directionOf(yaw, clamp(pitch, -verticalLimit, verticalLimit))
  const edge = milestones.edge
  if (heavy && entity.patches.edge >= milestoneCount &&
      fuelCharge * entity.baseline.movement.rocket.capacity + 1e-8 >= m.tuning.rocket.capacity * edge.tankShare) {
    launchFlight(entity, chestPoint(m), directionOf(yaw, pitch), edge.flight, { kind: 'launcher', model: 'moonCutter' })
  }
  entity.swordControl.swordSwing = {
    start, direction: lunge ? lunge.direction : aimed, struck: [],
    ...(heavy && { heavy, actionId: dash?.commitment?.id, launch: directionOf(yaw, pitch) }),
    ...(fuelCharge > 0 && { fuelCharge }),
    ...(airCharge && { airCharge }),
    ...(spent > 0 && { momentum: momentumFraction(spent) }),
    ...(lunge && { lunge: { target: lunge.id, direction: lunge.direction, travelFrom: now + ticks(swordLungeTuning.ignition),
      guideUntil: now + ticks(swordLungeTuning.ignition) + Math.round((lunge.ticks - ticks(swordLungeTuning.ignition)) * swordLungeTuning.guidance),
      step: Math.max(swordLungeTuning.speed, spent) * TICK } }),
  }
  if (lunge) emitCombat(entity, { type: 'lunge', from: chestPoint(m), direction: lunge.direction, source: entity.id, target: lunge.id,
    travel: lunge.ticks })
}

/** Opponents the blade can consider, with their aim point. */
function bladeTargets(entity: Pilot) {
  const { entities, tick, policy } = entity.world
  return entities.query(guidanceTarget).filter(([id, target]) => id !== entity.id && target.eligible(tick) && policy.allowsDamage(entity.id, id))
}

/**
 * A lunge toward a target near the crosshair, or nothing when an opponent is already inside strike reach
 * (that press is a plain light). Approach speed along the aim lengthens the range, and a parry punish widens the cone.
 */
export function lungeTarget(entity: Pilot) {
  const { tick, terrain } = entity.world
  const m = entity.movement
  const from = chestPoint(m)
  const { origin, direction: aim } = aimPose(entity.look.aimRig, m, m.position, entity.look.aim, 0)
  const forward = unit(flat(aim))
  const held = storedSpeed(entity)
  const approach = momentumFraction(Math.max(dot(m.velocity, aim), held))
  const t = swordLungeTuning
  const close = swordVolume.light.reach * reachScale(entity) + 0.4
  const punish = entity.defense.punish && tick < entity.defense.punish.until ? entity.defense.punish.target : undefined
  const candidates = bladeTargets(entity)
  // Anyone in front who will be inside reach when a light lands gets an ordinary strike,
  // so close lights never turn into lunges.
  for (const [, target] of candidates) {
    const offset = minus(target.point(), from)
    const closing = Math.max(0, dot(m.velocity, unit(offset))) * swordTuning.lightWindup
    if (length(offset) - closing <= close && dot(unit(flat(offset)), forward) > Math.cos(swordVolume.light.halfWidth)) return
  }
  let best: { id: string; point: Vec3; score: number } | undefined
  for (const [id, target] of candidates) {
    const point = target.point()
    const distance = length(minus(point, from))
    const punishing = id === punish
    const range = t.range + approach * t.momentumRange + (punishing ? 2 : 0)
    if (distance > range || distance < cut) continue
    const alignment = dot(unit(minus(point, origin)), aim)
    if (alignment < Math.cos(t.halfAngle * (punishing ? 2 : 1))) continue
    // Alignment matters most; nearer targets win close calls. Ties keep the lower entity ID (query order).
    const score = alignment - 0.025 * distance + (punishing ? 1 : 0)
    if (best && score <= best.score) continue
    if (!hasClearPath(terrain, from, point)) continue
    best = { id, point, score }
  }
  if (!best) return
  const intercept = leadPoint(entity, best.id, best.point, t.maxTravel)
  const direction = unit(minus(intercept, from))
  const carried = Math.max(0, dot(m.velocity, direction), held)
  const travel = Math.max(0, length(minus(intercept, from)) - t.stopDistance)
  const speed = Math.max(t.speed, carried)
  const ticksToContact = ticks(t.ignition) + clamp(Math.ceil(travel / (speed * TICK)), 2, ticks(t.maxTravel))
  return { id: best.id, direction, ticks: ticksToContact }
}

/** A target's aim point led by its velocity over `seconds`, within a credible distance. */
function leadPoint(entity: Pilot, id: string, point: Vec3, seconds: number) {
  const velocity = entity.world.entities.get(id, motion)?.velocity
  if (!velocity) return point
  const lead = scale(velocity, Math.min(seconds, swordLungeTuning.lead))
  const distance = length(lead)
  return plus(point, distance > swordLungeTuning.leadLimit ? scale(lead, swordLungeTuning.leadLimit / distance) : lead)
}

/**
 * The blade's movement for this tick. A lunge ignites in place, travels toward its target with a little early
 * guidance, then holds its committed line and stops short of the target. Swings step forward a little.
 */
export function swordLunge(entity: Pilot, swing: SwordSwing) {
  if (swing.stopped) return
  const motor = entity.movement
  const now = entity.world.tick
  const elapsed = now - swing.start
  if (elapsed < 0) {
    const lunge = swing.lunge
    if (!lunge || now < lunge.travelFrom) return
    const from = chestPoint(motor)
    const target = entity.world.entities.get(lunge.target, guidanceTarget)
    const live = target?.eligible(now)
    if (live && now < lunge.guideUntil) {
      const desired = unit(minus(leadPoint(entity, lunge.target, target!.point(), seconds(swing.start - now)), from))
      lunge.direction = turnToward(lunge.direction, desired, swordLungeTuning.turnRate)
      swing.direction = lunge.direction
    }
    // A grounded lunge at a level target runs along the ground instead of grinding into it.
    const line = motor.grounded && Math.abs(lunge.direction.y) < 0.2 ? unit(flat(lunge.direction)) : lunge.direction
    // Inherited velocity already covers part of each step, so the lunge adds only the rest.
    const carried = Math.max(0, dot(motor.velocity, line)) * TICK
    let step = Math.max(0, lunge.step - carried)
    if (live) step = Math.min(step, Math.max(0, dot(minus(target!.point(), from), line) - swordLungeTuning.stopDistance - carried))
    return scale(line, step)
  }
  const { heavy } = swing
  const direction = heavy && !motor.grounded ? swing.direction : unit(flat(swing.direction))
  if (elapsed === 0 && swing.momentum === undefined) {
    // A heavy releases its held speed (a hover brake or a parry) along the strike, and it counts as approach.
    const released = heavy ? releaseHeavyCharge(entity, direction, swing.airCharge) : 0
    const approach = Math.max(0, dot(motor.velocity, direction), released)
    swing.momentum = momentumFraction(approach)
  }
  if (swing.lunge || elapsed >= (heavy ? swordTuning.heavyLungeTicks : swordTuning.lungeTicks)) return
  const { lungeBonus } = heavy ? swordMomentum.heavy : swordMomentum.light
  const distance = (heavy ? swordTuning.heavyLunge : swordTuning.lunge) * (motor.grounded || heavy ? 1 : 0.72)
  const extra = (swing.fuelCharge ?? 0) * heavyFuelCharge.distancePerTank / swordTuning.heavyLungeTicks
  return scale(direction, distance * (1 + (swing.momentum ?? 0) * lungeBonus) + extra)
}

/** Rotates a unit vector toward another by at most `limit` radians. */
function turnToward(from: Vec3, to: Vec3, limit: number) {
  const cosine = clamp(dot(from, to), -1, 1)
  const angle = Math.acos(cosine)
  if (angle <= limit || angle < 1e-6) return to
  const across = minus(to, scale(from, cosine))
  return unit(plus(scale(from, Math.cos(limit)), scale(unit(across), Math.sin(limit))))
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
      const rounds = Math.min(Math.max(0, magazineSize(entity, pending.weapon) - pending.ammo), unlimited ? Infinity : pending.reserve)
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
      applyRoleProfile(entity)
      arsenal.switchUntil = now + ticks(weaponSwitchSeconds)
      if (!entity.world.prediction) entity.world.policy.dropWeapon?.(entity.id, dropped)
    }
    control.fireBufferedUntil = 0
    return
  }
  if (!slot) return
  const weapon = formedWeapon(entity, slot)
  if (input.fire) control.fireBufferedUntil = now + ticks(0.08)
  else if (input.reload) control.fireBufferedUntil = 0
  const firing = actionPolicy(entity).fire && control.fireBufferedUntil >= now
  const hasReserve = unlimitedReserve(slot.weapon) || slot.reserve > 0
  // A loaded round can interrupt a top-off. Empty magazines still require the full reload.
  if (firing && slot.ammo > 0 && canShoot(entity)) slot.reloadAt = 0
  const wantsReload = firing ? slot.ammo === 0 : input.reload
  // The gunbot reloads on the shoulder, so a reload can't start while it is away.
  if (wantsReload && canShoot(entity) && (!sliding || slot.ammo === 0) && slot.ammo < magazineSize(entity, slot.weapon) && !slot.reloadAt && hasReserve) startReload()
  if (!firing || slot.ammo === 0 || slot.reloadAt || now < Math.max(control.fireAt, arsenal.switchUntil) || !canShoot(entity)) return
  if (!sliding) slot.ammo--
  // Drone patches shorten the interval by a fraction of a tick, so held fire chains from the last shot's due tick.
  const interval = ticks(1 / weapon.rate) / fireRateScale(entity)
  control.fireAt = (control.fireAt > now - 1 ? control.fireAt : now) + interval
  control.fireBufferedUntil = 0
  pilotFire(entity)
  if (slot.ammo === 0 && hasReserve) startReload()

  function startReload() {
    slot!.reloadAt = now + ticks(weapon.reload)
    emitCombat(entity, { type: 'reload', phase: 'start', point })
  }
}

/** The point of a target's hitboxes nearest to `from`. */
function nearestPart(position: Vec3, parts: readonly Hitbox[], from: Vec3) {
  let best: Vec3 | undefined
  let distance = Infinity
  for (const part of parts) {
    const center = plus(position, part.center)
    let point = center
    if (part.shape instanceof RAPIER.Cuboid) {
      const half = part.shape.halfExtents
      point = vec(clamp(from.x, center.x - half.x, center.x + half.x), clamp(from.y, center.y - half.y, center.y + half.y),
        clamp(from.z, center.z - half.z, center.z + half.z))
    } else if (part.shape instanceof RAPIER.Ball) {
      const offset = minus(from, center)
      const reach = length(offset)
      point = reach > cut ? plus(center, scale(offset, Math.min(1, part.shape.radius / reach))) : center
    }
    const gap = length(minus(point, from))
    if (gap < distance) {
      distance = gap
      best = point
    }
  }
  return best
}

interface BladeVolume { reach: number; radius: number; halfWidth: number; halfHeight: number }

/** Whether `point` is inside the blade's frontal volume swept from `origin` along `direction`. */
function insideBlade(origin: Vec3, direction: Vec3, point: Vec3, volume: BladeVolume, padding = 0) {
  const offset = minus(point, origin)
  const radius = volume.radius + padding
  if (length(offset) > volume.reach + radius) return false
  const across = flat(offset)
  const spread = length(across)
  const forward = unit(flat(direction))
  // Overlapping bodies connect anywhere in the front half, never behind.
  if (spread <= swordVolume.closeRange) return dot(across, forward) > -0.25 * spread
  const slack = Math.asin(Math.min(1, radius / spread))
  if (Math.acos(clamp(dot(scale(across, 1 / spread), forward), -1, 1)) > volume.halfWidth + slack) return false
  const elevation = Math.atan2(offset.y, spread) - Math.asin(clamp(direction.y, -1, 1))
  return Math.abs(elevation) <= volume.halfHeight + slack
}

/**
 * Gathers what the blade touches this tick without resolving anything. The volume follows both bodies across the tick,
 * so a fast crossing still connects. Terrain between the chest and the contact blocks it.
 */
export function collectMelee(entity: Pilot, starts?: ReadonlyMap<string, Vec3>) {
  const swing = entity.swordControl.swordSwing
  if (isDead(entity.vitals) || !swing || entity.world.tick < swing.start) return
  const { world } = entity
  const { entities, terrain, tick, prediction } = world
  const m = entity.movement
  const origin = chestPoint(m)
  const originBefore = plus(origin, minus(starts?.get(entity.id) ?? m.position, m.position))
  const shape = swing.heavy ? swordVolume.heavy : swordVolume.light
  const base = { ...shape, reach: shape.reach * reachScale(entity), halfHeight: m.grounded ? shape.halfHeight : shape.airHalfHeight }
  const { punish } = entity.defense
  const punishing = punish && tick < punish.until ? punish.target : undefined
  const volumeOf = (id: string) => id === punishing ? { ...base, reach: base.reach + parryTuning.punishReach } : base
  const targets = prediction ? [] : combatTargets(entity).filter(target => !isDead(target.vitals) && !swing.struck.includes(target.id)
    && canAffect(entity, target))
  // The guaranteed punish turns the blade fully toward the staggered attacker.
  let direction = swing.direction
  const punished = targets.find(target => target.id === punishing)
  if (punished && length(minus(strikeOrigin(punished), origin)) <= volumeOf(punished.id).reach + 0.45) {
    direction = unit(minus(strikeOrigin(punished), origin))
  }
  if (tick === swing.start) {
    const charge = airChargeSpeed(swing.airCharge) / heavyCharge.maximumRelease
    emitCombat(entity, { type: 'melee', from: origin, to: plus(origin, scale(direction, distanceToTerrain(terrain, origin, direction, base.reach))),
      source: entity.id, heavy: Boolean(swing.heavy), ...(charge > 0 && { charge }) })
  }
  const contacts: { target: CombatTarget; point: Vec3 }[] = []
  for (const target of targets) {
    const parts = entities.get(target.id, hurtbox)?.parts() ?? []
    const position = targetPosition(target)
    const start = starts?.get(target.id) ?? position
    const volume = volumeOf(target.id)
    const relative = length(minus(minus(position, start), minus(m.position, starts?.get(entity.id) ?? m.position)))
    const samples = Math.max(1, Math.ceil(relative / volume.radius))
    for (let index = samples; index >= 0; index--) {
      const time = index / samples
      const from = plus(originBefore, scale(minus(origin, originBefore), time))
      const point = nearestPart(plus(start, scale(minus(position, start), time)), parts, from)
      if (!point || !insideBlade(from, direction, point, volume) || !hasClearPath(terrain, from, point)) continue
      contacts.push({ target, point })
      break
    }
  }
  const physical = new Map<string, Vec3>()
  if (!prediction) for (const [id, , pose] of entities.query(swordResponse, transform)) {
    const response = entities.get(id, body)
    const flying = entities.get(id, flight)
    if (id === entity.id || swing.struck.includes(id) || (entities.get(id, lifetime)?.until ?? Infinity) <= tick
      || response?.available?.(entity.id) === false || !response && !flying && !entities.get(id, bladeBat) && !(swing.heavy && entities.get(id, heavyTrigger))) continue
    const radius = entities.get(id, contactSphere)?.radius ?? entities.get(id, sphere)?.radius ?? 0.3
    // A flight is caught anywhere along the step it is about to take, so fast bolts can't skip the blade.
    const velocity = flying ? entities.get(id, motion)?.velocity : undefined
    const steps = velocity ? 4 : 0
    for (let index = 0; index <= steps; index++) {
      const point = velocity ? plus(pose.position, scale(velocity, TICK * index / steps)) : plus(pose.position, entities.get(id, contactSphere)?.center ?? vec())
      if (!insideBlade(origin, direction, point, base, radius) || !hasClearPath(terrain, origin, point)) continue
      physical.set(id, point)
      break
    }
  }
  if (!contacts.length && !physical.size) return
  return {
    entity, swing, origin, physical, direction,
    contacts: contacts.sort((a, b) => a.target.id.localeCompare(b.target.id))
      // The parry window catches every melee hit, lights included.
      .map(({ target, point }) => ({ target, point,
        guarding: target.kind === 'pilot' && canParry(target) ? target : undefined })),
  }
}

export function resolveMelee({ entity, swing, origin, contacts, physical, direction }: NonNullable<ReturnType<typeof collectMelee>>) {
  let countered = false
  for (const { point, guarding } of contacts) {
    if (!guarding || countered) continue
    deflectMelee(entity, guarding, origin, point, Boolean(swing.heavy))
    countered = true
  }
  if (countered) return
  for (const { target, point } of contacts) {
    if (isDead(target.vitals)) continue
    swing.struck.push(target.id)
    const airborne = target.kind === 'pilot' && !target.movement.grounded
    // A light on a parried or open pilot lands as a launch. A heavy aimed down at an airborne pilot spikes.
    const punish = !swing.heavy && target.kind === 'pilot' && punishes(entity, target)
    const hangingHit = !swing.heavy && airborne && !punish
    const spiking = Boolean(swing.heavy && airborne && swing.launch && swing.launch.y < -Math.sin(pilotSpike.pitch))
    const damage = applyDamage(entity.world, { source: entity.id, target: target.id, point,
      amount: swing.heavy ? swordTuning.heavyDamage : swordTuning.damage,
      delivery: 'melee', heavy: swing.heavy, direction })
    if (damage && swing.heavy && !swing.stopped) {
      // The confirmed contact spends the heavy's forward carry. Its hit was collected before this phase,
      // so simultaneous contacts still resolve against the same movement snapshot.
      swing.stopped = true
      entity.movement.velocity = vec()
    }
    if (damage && target.kind === 'pilot' && !hangingHit) rewardAirCombat(entity)
    if (target.kind === 'pilot' && target.id === entity.defense.punish?.target) delete entity.defense.punish
    if (swing.heavy) {
      // A connected heavy recovers quickly into the follow-up.
      const action = dashState(entity)?.commitment
      if (action?.kind === 'heavy') action.until = Math.min(action.until, entity.world.tick + pilotAttackMovement.heavyHitRecoveryTicks)
    }
    if (isDead(target.vitals)) continue
    // A light only interrupts a heavy that is still preparing. A committed heavy goes through.
    if (damage && !swing.heavy && target.kind === 'pilot' && heavyPhase(target) === 'preparing') {
      interruptSword(target)
    }
    const launches = Boolean(swing.heavy) || punish
    const away = swing.heavy ? direction : unit(flat(minus(strikeOrigin(target), origin)))
    const launch = spiking ? unit(swing.launch!)
      : launches ? aimedLaunch(away, swing.launch ?? directionOf(entity.look.aim.yaw, entity.look.aim.pitch))
        : unit(plus(away, vec(0, 0.17)))
    const { impulseBonus } = swing.heavy ? swordMomentum.heavy : swordMomentum.light
    // A simultaneous ringing strike cannot change the other contacts in this batch.
    const shift = launches ? activeShift(entity.world) : undefined
    const field = shift?.start === entity.world.tick ? undefined : shift
    const push = (spiking ? pilotSpike.push : launches ? swordTuning.heavyPush : swordTuning.lightPush)
      * (1 + (swing.momentum ?? 0) * impulseBonus) * impactScale(entity)
    if (!physical.has(target.id)) impulseBody(entity.world, target.id, {
      vector: scale(launch, push * (field?.melee ?? 1)),
      launchLimit: field?.limit,
      strong: launches, cause: { kind: 'actor', source: entity.id },
    })
    if (!damage || target.kind !== 'pilot') continue
    if (spiking) spike(target)
    if (launches) {
      entity.world.policy.knocked?.(entity.id, target.id, spiking ? 'spike' : 'launch', launch)
      endHang(target)
      endHang(entity)
    } else if (airborne) {
      enterHang(target)
      enterHang(entity)
    }
  }
  const { world } = entity
  for (const [id, point] of [...physical].sort(([a], [b]) => compareEntities(a, b))) {
    const response = world.entities.get(id, swordResponse)
    if (!response) continue
    if (!swing.struck.includes(id)) swing.struck.push(id)
    if (response.lastHitAt === world.tick) continue
    const trigger = world.entities.get(id, heavyTrigger)
    if (trigger && swing.heavy) {
      trigger()
      continue
    }
    const isFlight = Boolean(world.entities.get(id, flight))
    const bat = world.entities.get(id, bladeBat)
    const aimed = isFlight || bat && !swing.heavy ? batDirection(entity, point) : direction
    if (bat) {
      // A batted object leaves along the aim: a light toward the crosshair, a heavy along the swing.
      bat.batted(entity.id, swing.heavy ? scale(aimed, bat.heavy) : plus(scale(aimed, bat.light), vec(0, bat.lift)))
    } else if (isFlight) {
      if (!deflectFlight(world, id, entity.id, aimed, point)) continue
    } else {
      const reactions = world.entities.get(id, bladeReactions)
      if (reactions) strikeReactingBody(entity, id, reactions, Boolean(swing.heavy), direction)
      else impulseBody(world, id, { vector: scale(direction, swordDeflection.propImpulse),
        strong: false, cause: { kind: 'actor', source: entity.id } })
    }
    response.lastHitAt = world.tick
    emitCombat(entity, { type: 'impact', point, ...((isFlight || bat) && { deflection: { direction: aimed, heavy: Boolean(swing.heavy) } }) })
  }
}

/** A batted flight heads for whatever the batter's crosshair is on. */
function batDirection(entity: Pilot, from: Vec3) {
  const m = entity.movement
  const aim = aimPose(entity.look.aimRig, m, m.position, entity.look.aim, 0)
  const sighted = traceShot(entity, aim.origin, aim.direction, 120, combatTargets(entity)).point
  const direction = unit(minus(sighted, from))
  return dot(direction, aim.direction) > 0.3 ? direction : aim.direction
}

/** A successful parry staggers the attacker and hands its closing speed to the defender for a punish. */
export function deflectMelee(attacker: Pilot | Dummy, defender: Pilot, origin: Vec3, point: Vec3, heavy: boolean, lockout = parryTuning.stagger) {
  const first = defender.defense.guard.successTick !== defender.world.tick
  parrySuccess(defender)
  const away = unit(flat(minus(origin, chestPoint(defender.movement))))
  let direction = unit(plus(away, vec(0, 0.2)))
  let vector = scale(direction, parryTuning.shove)
  const lockUntil = defender.world.tick + ticks(lockout)
  if (attacker.kind === 'pilot') {
    // A lunge travels by displacement, so its speed counts toward the steal but has no velocity to cancel.
    const lunge = attacker.swordControl.swordSwing?.lunge
    const relative = plus(minus(attacker.movement.velocity, defender.movement.velocity),
      lunge ? scale(lunge.direction, lunge.step / TICK) : vec())
    const closing = Math.max(0, -dot(relative, away))
    const approach = length(relative) > 1 ? unit(relative) : scale(away, -1)
    direction = unit(plus(scale(approach, -1), vec(0, 0.2)))
    attacker.movement.velocity = scale(attacker.movement.velocity, parryTuning.attackerKeep)
    vector = scale(direction, parryTuning.shove)
    holdSpeed(defender, closing * parryTuning.steal, parryTuning.stealHold)
  }
  if (attacker.kind === 'pilot') {
    interruptSword(attacker)
    attacker.defense.attackLockUntil = Math.max(attacker.defense.attackLockUntil, lockUntil)
    attacker.defense.staggerUntil = Math.max(attacker.defense.staggerUntil ?? 0, lockUntil)
    defender.defense.punish = { target: attacker.id, until: lockUntil }
    if (first) rewardAirCombat(defender)
  } else attacker.readyAt = lockUntil
  impulseBody(defender.world, attacker.id, {
    vector, strong: false, cause: { kind: 'actor', source: defender.id },
  })
  emitCombat(defender, { type: 'parry', point, source: defender.id, attacker: attacker.id,
    attackerRevision: attacker.kind === 'pilot' ? attacker.life.revision : undefined, heavy, direction })
  if (first) defender.world.policy.parried?.(defender.id, attacker.id)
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
  const weapon = currentWeapon(entity)
  const { from, direction, blocked } = weaponLane(entity, weapon.range)
  const spread = weaponSpread(entity)
  entity.look.recoil = Math.min(t.recoilLimit, entity.look.recoil + weapon.recoil * (entity.look.aim.ads ? 0.68 : 1))
  const model = 'projectileModel' in weapon ? weapon.projectileModel : undefined
  // Pellets leave in a fixed ring, turned a little each shot, so a shotgun blast reads the same every time.
  const turn = weapon.pellets > 1 ? spreadDirection(entity, direction, 1) : undefined
  for (let pellet = 0; pellet < weapon.pellets; pellet++) {
    const heading = blocked ? direction : turn ? patternDirection(direction, turn, pellet, weapon.pellets, spread)
      : spreadDirection(entity, direction, spread)
    const hit = launchBolt(entity, from, heading, weapon, weaponId, model)
    if (pellet < 3) emitCombat(entity, { type: 'shot', from, to: hit?.point ?? plus(from, scale(heading, 0.7)),
      source: entity.id, surface: hit?.surface ?? false, ...(hit && { hitscan: true }), weapon: weaponId })
  }
  // The blast shoves the shooter back along the aim, and the rig reads the kick.
  if (weapon.kick) {
    impulseBody(entity.world, entity.id, {
      vector: scale(direction, -weapon.kick), strong: false, cause: { kind: 'actor', source: entity.id } })
    recoilThroughRig(entity, weapon.kick)
  }
}

/**
 * Launches a docked shot. On the server a piercing bolt first catches up by the shooter's latency
 * against rewound target poses, so a shot that looked like a hit on the shooter's screen lands.
 */
function launchBolt(entity: Pilot, from: Vec3, direction: Vec3, weapon: WeaponDefinition, weaponId: PilotWeapon, model?: LauncherProjectileModel) {
  const { world } = entity
  const { flight: definition, hitscan } = weapon
  const range = definition.range ?? weapon.range
  const latency = definition.pierce && !definition.bounce && !world.prediction ? world.policy.latency?.(entity.id) ?? 0 : 0
  const catchUp = hitscan ? range : Math.min(range, definition.speed * latency * TICK)
  const style = { kind: 'launcher' as const, ...(model && { model }) }
  if (catchUp > cut) {
    const pierce = definition.pierce!
    let targets = combatTargets(entity)
    let remaining = pierce.hits
    // Keep the muzzle fixed for falloff and exclude each pierced target from the next ray.
    while (true) {
      const trace = traceShot(entity, from, direction, catchUp, targets, { rewind: true })
      if (world.prediction) return trace
      if (!trace.target) {
        if (trace.surface) stressTerrain(world, trace.point, pierce.terrainStress, 0.8, entity.id)
        if (hitscan) return trace
        if (trace.surface) return
        from = trace.point
        break
      }
      if (canDamage(world, entity.id, trace.target)) {
        const travelled = length(minus(trace.point, from))
        const target = trace.target
        if (definition.swordDeflectable && target.kind === 'pilot' && catchingShots(target)) {
          const id = launchFlight(entity, trace.point, direction, definition, style, weaponId)
          world.entities.get(id, flight)!.distance = travelled
          returnGuardedFlight(target, id, trace.point, direction)
          return hitscan ? trace : undefined
        }
        applyDamage(world, { source: entity.id, target: trace.target.id, weapon: weaponId, delivery: pierce.delivery ?? 'weapon', direction,
          amount: pierceDamage(pierce, travelled, definition.range ?? Infinity) * (trace.headshot ? pierce.headshot ?? 1 : 1),
          ...(trace.headshot && { headshot: true }), point: trace.point })
        if (pierce.push && !isDead(trace.target.vitals)) impulseBody(world, trace.target.id, {
          vector: piercePush(pierce, direction), strong: false, cause: { kind: 'actor', source: entity.id } })
        gunHit(world, entity.id, trace.target.id, pierce, direction, Boolean(trace.headshot))
      }
      if (!hitscan) {
        if (pierce.hits <= 1) return
        from = trace.point
        break
      }
      if (--remaining <= 0) return trace
      targets = targets.filter(target => target !== trace.target)
    }
  }
  launchFlight(entity, from, direction, definition, style, weaponId)
  return undefined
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

function patternDirection(forward: Vec3, turn: Vec3, pellet: number, pellets: number, spread: number) {
  if (pellet === 0) return forward
  const side = unit(vec(-forward.z, 0, forward.x))
  if (length(side) < cut) return forward
  const up = vec(side.y * forward.z - side.z * forward.y, side.z * forward.x - side.x * forward.z,
    side.x * forward.y - side.y * forward.x)
  const angle = Math.atan2(dot(turn, up), dot(turn, side)) + (pellet - 1) * 2 * Math.PI / (pellets - 1)
  // Alternate inner and outer ring so the pattern has a dense core.
  const radius = spread * (pellet % 2 ? 0.62 : 1)
  return unit(plus(forward, plus(scale(side, Math.cos(angle) * radius), scale(up, Math.sin(angle) * radius))))
}

/**
 * Where the shot would stop short of the crosshair because cover sits between the gunbot and the aim point.
 * Used by the HUD to show the obstruction instead of a misleading crosshair.
 */
export function muzzleObstruction(entity: Pilot) {
  const weapon = currentWeapon(entity)
  const m = entity.movement
  const aim = aimPose(entity.look.aimRig, m, m.position, entity.look.aim, entity.look.recoil)
  const muzzle = droneMuzzle(m.position, m.height, aim.facing)
  const intended = traceShot(entity, aim.origin, aim.direction, weapon.range, combatTargets(entity)).point
  const path = minus(intended, muzzle)
  const distance = length(path)
  if (distance < 1) return
  const trace = traceShot(entity, muzzle, scale(path, 1 / distance), distance, [])
  return trace.surface && length(minus(trace.point, intended)) > 0.75 ? trace.point : undefined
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
