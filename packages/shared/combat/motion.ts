import { emitCombat, abilityCue } from './events'
import { displacementDistance, type MovementMotor, impulseMovement } from '../movement/motor'
import { spendFuel, stepMovement, type MovementBurst, type MovementInput } from '../movement/locomotion'
import { plungeLanding, cancelPlunge } from '../movement/plunge'
import { meteorPlan } from './meteor'
import { enemyCombat } from './practice'
import { dummyBehavior } from './practice-targets'
import { chestPoint, directionOf, stepAim, validateAim, facingOf } from './aim'
import { isDead, ticks, combatTuning as t } from './rules'
import { type Pilot, respawn } from './combatant'
import type { ArenaInput, CombatInput } from './combat-input'
import { fallDeathY, TICK } from '../movement/tuning'
import { prepareParry, prepareSword, resolvePilotCombat, showingHeavyWindup, swordLunge } from './weapons'
import { scale, unit, flat, length, plus, vec, type Vec3, minus, dot, reject } from '../movement/math'
import { cut } from '../physics/stage'
import { guarding, knockedDown, launchSteering, propulsionScale, recovering } from './reaction'
import { launchTuning, pilotDash, pilotLaunch } from '../../content/combat/pilot'
import { firmware } from '../../content/combat/modifications'
import { hasFirmware } from './modifications'
import { dashState, prepareWallRebound, type DashControl } from './recovery'
import { applyDamage } from './damage'
import { meteorDamage } from './abilities'
import { resolveAbilities } from './casting'
import { attachGrapple, grappleImpulse, releaseGrapple, solveGrapple } from './grapple'
import { dashOf, dashMotion, landingImpact, setLanding } from './effects'
import { loadout, practiceMotor, swordControl, weaponControl } from './components'
import { activeModifiers, cancelActionMotion, directionalCharge, extraJump, landingAttack, sweepingStrike } from './operator-actions'
import { captureActionLanding, moveCharge, prepareActions, type ChargeTravel } from './action-motion'
import { strikeLunge } from './sweeping-strike'
import { impulseBody, redirectContact, redirectedVelocity, takeForce, useRedirect } from './spatial'

export function movePilot(entity: Pilot, input: ArenaInput & { active?: boolean }, chargeTravel?: (travel: ChargeTravel) => void) {
  entity.world.entities.remove(entity.id, landingImpact)
  const previousAim = entity.look.aim
  const aim = entity.look.aim = validateAim(input.aim)
  if (entity.role === 'mech') entity.look.aim.ads = false
  if (entity.world.tick > entity.weaponControl.fireAt + ticks(0.035)) entity.look.recoil = Math.max(0, entity.look.recoil - t.recoilRecovery * TICK)
  if (isDead(entity.vitals)) {
    if (entity.vitals.respawnAt > 0 && entity.world.tick >= entity.vitals.respawnAt) respawn(entity)
    return false
  }

  const { combat } = input
  if (input.active === false || !combat.grappleHeld || combat.grappleReleased) releaseGrapple(entity, input.active !== false && Boolean(combat.grappleReleased))
  const m = entity.movement
  const grounded = m.grounded
  if (grounded || (entity.build.slipstreamUntil ?? 0) <= entity.world.tick) delete entity.build.slipstreamUntil
  const mode = m.mode
  const movement = { ...input.movement, facing: facingOf(entity.look.aim.yaw), pitch: entity.look.aim.pitch }
  const strike = entity.world.entities.get(entity.id, sweepingStrike)
  const sword = entity.world.entities.get(entity.id, swordControl)
  if (sword) {
    if (combat.parryPressed) prepareParry(entity)
    if (!strike) prepareSword(entity, combat)
  }
  const jump = entity.world.entities.get(entity.id, extraJump)
  const charge = entity.world.entities.get(entity.id, directionalCharge)
  const slam = entity.world.entities.get(entity.id, landingAttack)
  if (entity.role === 'mech') movement.boost = false
  if ((jump || charge || slam) && input.active === false) m.jumpBuffer = 0
  const modifiers = activeModifiers(entity)
  if (charge || slam || strike || modifiers || combat.overdrivePressed) prepareActions(entity, combat, input.active !== false)
  if (charge?.active?.direction || slam?.started !== undefined || jump && m.rocket.recovery > 0) {
    movement.jump = movement.jumpHeld = false
    m.jumpBuffer = 0
  }
  const rebound = prepareWallRebound(entity, movement)
  const requests = prepareMovementRequests(entity, movement, combat, input.active !== false)
  const dash = dashOf(entity)
  const launched = recovering(entity)
  const extra = !launched && jump && jump.remaining > 0 && movement.jump && !m.grounded && m.coyoteTime <= TICK
    && !m.rocket.plunge && m.rocket.recovery <= TICK && !charge?.active?.direction
  const swing = sword?.swordSwing
  let lunge = (swing && swordLunge(swing, m, entity.world.tick)) ?? strikeLunge(entity)
  if (dash) {
    const steer = length(movement.wish) ? movement.wish : dash.direction
    dash.direction = unit(plus(dash.direction, scale(steer, 0.035)))
    const distance = Math.min(dash.distance, dash.speed * TICK)
    const available = displacementDistance(m, dash.direction, distance)
    lunge = scale(dash.direction, available)
    dash.distance -= available
    movement.boost = false
    if (available < distance - cut || dash.distance < cut || entity.world.tick >= dash.until) {
      entity.world.entities.remove(entity.id, dashMotion)
      if (available >= distance - cut) impulseBody(entity.world, entity.id, {
        vector: scale(dash.direction, dash.exitSpeed), strong: false, cause: { kind: 'actor', source: entity.id },
      })
    }
  }
  const facing = movement.facing
  // Hold the world-space target between aim changes so the moving camera cannot push it ahead of the dive.
  const aimChanged = aim.yaw !== previousAim.yaw || aim.pitch !== previousAim.pitch
    || aim.shoulder !== previousAim.shoulder || aim.ads !== previousAim.ads
  const correction = !slam && m.rocket.plunge > 0 && !grounded && aimChanged ? meteorPlan(entity, aim) : undefined
  if (correction) {
    m.rocket.plungeTarget = correction.target
    m.rocket.plungeFacing = correction.direction
  }
  const plungeFacing = m.rocket.plungeFacing ?? facing
  const before = m.position
  const tether = grappleImpulse(entity)
  const field = takeForce(entity.world, entity.id, launchTuning.maximumImpulse)
  const impulse = tether && field ? plus(tether, field) : tether ?? field
  const travel = charge?.active?.direction ? moveCharge(entity, impulse) : undefined
  const landingSpeed = travel ? undefined : stepMovement(m, movement, lunge, propulsionScale(entity), launchSteering(entity), impulse, rebound,
    { airJump: extra ? jump.profile : undefined,
      acceleration: activeModifiers(entity)?.acceleration, plungeAffected: Boolean(slam),
      airSpeedRetention: entity.build.slipstreamUntil ? firmware.slipstream.retention : undefined, ...requests })
  if (jump) {
    if (extra && !travel) jump.remaining--
    if (extra || grounded && !m.grounded && m.mode === 'Jump') {
      emitCombat(entity, { type: 'action', action: 'leap', phase: 'active', point: m.position, actionId: combat.actionSequence || entity.world.tick })
    }
  }
  if (!travel && m.wallRebound) {
    delete entity.defense.recovery.reboundUntil
    delete entity.defense.recovery.reboundInputUntil
    emitCombat(entity, { type: 'rebound', point: chestPoint(entity.movement), direction: m.wallRebound })
    if (hasFirmware(entity, 'elastic')) emitCombat(entity, { type: 'firmware', perk: 'elastic' })
  }
  if (m.position.y < fallDeathY) {
    if (!entity.world.prediction || entity.role === 'pilot') applyDamage(entity.world, { source: 'fall', target: entity.id, amount: entity.vitals.max,
      delivery: 'environment' })
    return false
  }
  movementEvents(entity, before, grounded, mode)
  const redirected = tryBouncePad(entity, before)
  if (jump && m.grounded && !redirected) jump.remaining = jump.profile.count
  if (travel && chargeTravel) {
    chargeTravel(redirected ? { ...travel, to: plus(travel.from, scale(minus(travel.to, travel.from), redirected.time)),
      terrainPoint: undefined, endFraction: redirected.time } : travel)
  }
  if (!redirected && slam) captureActionLanding(entity, plungeFacing)
  const aftershock = !entity.world.prediction && !grounded && !redirected
    && landingSpeed !== undefined && landingSpeed >= firmware.aftershock.speed && hasFirmware(entity, 'aftershock')
  if (!redirected && m.plunged && !slam && entity.world.entities.get(entity.id, loadout)) {
    entity.world.entities.set(entity.id, landingImpact, { point: m.position, direction: plungeFacing, damage: meteorDamage(m.plungeDrop),
      ...(aftershock && { aftershock: true }) })
    if (movement.jumpHeld || movement.jump) {
      m.rocket.recovery = 0
      impulseBody(entity.world, entity.id, { vector: vec(0, 11), strong: false, cause: { kind: 'actor', source: entity.id } })
    }
  } else if (aftershock) {
    entity.world.entities.set(entity.id, landingImpact, { point: m.position, aftershock: true })
  }
  if (!slam || !m.rocket.plunge) {
    const landing = m.rocket.plunge > 0 ? (correction ? correction.landing?.point : plungeLanding(m)) : undefined
    setLanding(entity, landing, plungeFacing)
  }
  stepAim(entity.look.aimRig, m, entity.look.aim, entity.look.recoil)
  return true
}

function prepareMovementRequests(entity: Pilot, movement: MovementInput, combat: CombatInput, active: boolean) {
  const dash = dashState(entity)
  if (!dash || entity.role !== 'pilot') return
  const { tick } = entity.world
  if (dash.commitment && tick >= dash.commitment.until) delete dash.commitment
  if (dash.pursuit && tick >= dash.pursuit.expiresAt) delete dash.pursuit
  if (!active) return { boostBlocked: Boolean(dash.commitment) }
  const m = entity.movement
  const mobile = !knockedDown(entity) && !dashOf(entity) && !m.mantle
    && m.rocket.plunge <= 0 && m.rocket.recovery === 0
  if (!dash.commitment && mobile && recovering(entity) && movement.boostPressed
    && length(unit(flat(movement.wish))) > 0
    && spendFuel(m, entity.baseline.movement.rocket.capacity * pilotLaunch.emergencyFuelFraction)) {
    entity.defense.recovery.until = tick
    // The recovery press restores steering on this step. A held jet can boost from the next step.
    return { boostBlocked: true }
  }

  if (combat.grapplePressed && combat.grappleHeld && !combat.grappleReleased) {
    attachGrapple(entity, solveGrapple(entity))
  }
  const burst = prepareDash(entity, dash, movement, combat, mobile && !recovering(entity))
  return { boostBlocked: Boolean(dash.commitment), burst }
}

function prepareDash(entity: Pilot, dash: DashControl, movement: MovementInput, combat: CombatInput, mobile: boolean): MovementBurst | undefined {
  const { tick } = entity.world
  const { commitment, pursuit } = dash
  const swing = entity.swordControl.swordSwing
  const canConfirm = commitment?.kind === 'parry' ? guarding(entity)
    : commitment?.kind === 'heavy' && (showingHeavyWindup(entity) || swing?.actionId === commitment.id)
  if (dash.pending && (tick >= dash.pending.expiresAt || !pursuit && !canConfirm)) delete dash.pending
  if (!mobile) return

  const grant = pursuit && pursuit.grantedAt < tick && (!commitment || pursuit.actionId === commitment.id) ? pursuit : undefined
  const sequence = combat.dashPressed ? combat.actionSequence ?? tick
    : grant && dash.pending?.actionId === grant.actionId ? dash.pending.sequence : undefined
  if (sequence === undefined) return
  if (commitment && !grant) {
    // Movement comes before contact. Include the step after the last confirmable tick.
    if (canConfirm && !pursuit) dash.pending = { actionId: commitment.id, sequence, expiresAt: tick + pilotDash.bufferTicks + 2 }
    return
  }
  delete dash.pending
  if (!grant && tick < dash.readyAt) return

  const m = entity.movement
  const { yaw, pitch } = entity.look.aim
  const facing = movement.facing
  if (!Number.isFinite(movement.wish.x) || !Number.isFinite(movement.wish.z)) return
  const wish = unit(flat(movement.wish))
  const hasWish = length(wish) > 0
  const aim = directionOf(yaw, pitch)
  const right = vec(-facing.z, 0, facing.x)
  const direction = m.grounded
    ? unit(reject(hasWish ? wish : facing, m.surfaceNormal))
    : hasWish ? unit(plus(scale(aim, dot(wish, facing)), scale(right, dot(wish, right)))) : aim
  const magnitude = length(direction)
  if (!Number.isFinite(magnitude) || magnitude <= cut) return
  const fuelFraction = grant ? pilotDash.pursuitFuelFraction : pilotDash.fuelFraction
  const discount = grant && hasFirmware(entity, 'pursuit') ? firmware.pursuit.fuelScale : 1
  if (!spendFuel(m, entity.baseline.movement.rocket.capacity * fuelFraction * discount)) return

  dash.readyAt = tick + pilotDash.rearmTicks
  if (grant) {
    delete dash.pursuit
    if (commitment?.id === grant.actionId) delete dash.commitment
    if (swing?.actionId === grant.actionId) entity.swordControl.swordSwing = undefined
  }
  emitCombat(entity, { type: 'dash', point: chestPoint(m), direction, empowered: Boolean(grant), actionId: sequence })
  if (discount !== 1) emitCombat(entity, { type: 'firmware', perk: 'pursuit' })
  return {
    direction, speed: grant ? pilotDash.pursuitBurstSpeed : pilotDash.burstSpeed,
    opposingRetention: pilotDash.opposingRetention,
  }
}

export function resolvePilot(entity: Pilot, combat: CombatInput) {
  if (isDead(entity.vitals)) return
  const equipmentAction = entity.world.entities.get(entity.id, loadout) && resolveAbilities(entity, combat)
  const weapons = entity.world.entities.get(entity.id, weaponControl)
  if (!weapons) return
  resolvePilotCombat(entity, combat, weapons.arsenal, equipmentAction)
  for (const target of entity.world.entities.values(practiceMotor)) {
    if (isDead(entity.vitals)) break
    if (!isDead(target.vitals) && dummyBehavior(target) !== 'static') enemyCombat(entity, target)
  }
}

function movementEvents(entity: Pilot, before: Vec3, grounded: boolean, mode: MovementMotor['mode']) {
  const { position, grounded: onGround, mode: current } = entity.movement
  if (current === 'Boost' && current !== mode) emitCombat(entity, { type: 'boost', point: position })
  if (onGround && !grounded) emitCombat(entity, { type: 'land', point: position })
  if (onGround && (current === 'Run' || current === 'Crouch')) {
    entity.look.stride += length(flat(minus(position, before)))
    if (entity.look.stride >= 2.15) {
      entity.look.stride -= 2.15
      emitCombat(entity, { type: 'footstep', point: position, heavy: entity.role === 'mech' })
    }
  }
}

function tryBouncePad(entity: Pilot, before: Vec3) {
  const movement = entity.movement
  const { radius, mass } = movement.tuning
  const contact = redirectContact(entity.world, entity.id, before, movement.position, radius, movement.grounded,
    normal => vec(0, normal.y > 0.6 ? radius : normal.y < -0.6 ? movement.height - radius : movement.height * 0.62))
  if (!contact) return
  useRedirect(entity.world, entity.id, contact)
  if (contact.surface.rechargeAirJump) {
    const jump = entity.world.entities.get(entity.id, extraJump)
    if (jump) jump.remaining = jump.profile.count
  }
  cancelPlunge(movement)
  cancelActionMotion(entity)
  movement.rocket.recovery = 0
  entity.world.entities.remove(entity.id, dashMotion)
  movement.velocity = redirectedVelocity(movement.velocity, contact.surface, mass)
  if (movement.velocity.y > 0) {
    const lift = movement.velocity.y
    movement.velocity.y = 0
    impulseMovement(movement, vec(0, lift))
  }
  abilityCue(entity, contact.surface.cue, 'bounce', contact.point, {
    to: plus(contact.point, scale(contact.surface.direction, 1.8)),
  })
  return contact
}
