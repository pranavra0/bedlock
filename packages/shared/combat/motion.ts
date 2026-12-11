import { emitCombat, abilityCue } from './events'
import { type MovementMotor, impulseMovement } from '../movement/motor'
import { spendFuel, stepMovement, type MovementBurst, type MovementInput } from '../movement/locomotion'
import { plungeLanding, cancelPlunge } from '../movement/plunge'
import { meteorPlan } from './meteor'
import { enemyCombat } from './practice'
import { dummyBehavior } from './practice-targets'
import { chestPoint, directionOf, stepAim, validateAim, facingOf } from './aim'
import { isDead, ticks, combatTuning as t } from './rules'
import { type Pilot, interruptSword, respawn } from './combatant'
import type { ArenaInput, CombatInput } from './combat-input'
import { TICK } from '../movement/tuning'
import { prepareParry, prepareSword, resolvePilotCombat, swordLunge } from './weapons'
import { scale, unit, flat, length, plus, vec, type Vec3, minus, dot, reject } from '../movement/math'
import { cut, fallDeathOf } from '../physics/stage'
import { launchSteering, recovering } from './reaction'
import { launchTuning, pilotLaunch } from '../../content/combat/pilot'
import { dashSpeed, dashTuning, fireTether, releaseTether, rigTuning, tetherRope } from './rig'
import { swordTuning } from '../../content/weapons/pilot'
import { actionPolicy, heavyPhase } from './action-policy'
import { dashState, type DashControl } from './recovery'
import { applyDamage } from './damage'
import { meteorDamage } from './abilities'
import { resolveLanding } from './casting'
import { landingImpact, setLanding } from './effects'
import { loadout, practiceMotor, swordControl, weaponControl } from './components'
import { activeModifiers, aimedPounce, cancelActionMotion, held, sweepingStrike, thrown, transforming } from './operator-actions'
import { landPounce, prepareActions } from './action-motion'
import { stepThrownMotor } from '../movement/titan-motor'
import { airMeleeCues, canGetUp, dashOutOfReactions, hangMotion, knockedDown, settleAirReactions } from './air-melee'
import { strikeLunge } from './sweeping-strike'
import { airChargeSpeed, airTurnScale, chargeMotion, holdHoverSpeed, spendStored } from './air-duel'
import { impulseBody, redirectContact, redirectedVelocity, takeForce, useRedirect } from './spatial'
import { pilotingDrone, rollingWith } from './drone'
import { catchRail, settleTraversal, stepRail, touchGadgets, type TraversalCue } from '../movement/traversal'

export function movePilot(entity: Pilot, input: ArenaInput & { active?: boolean }) {
  const { world, id } = entity
  world.entities.remove(id, landingImpact)
  const previousAim = entity.look.aim
  const aim = entity.look.aim = validateAim(input.aim)
  if (entity.role === 'mech') entity.look.aim.ads = false
  if (world.tick > entity.weaponControl.fireAt + ticks(0.035)) entity.look.recoil = Math.max(0, entity.look.recoil - t.recoilRecovery * TICK)
  if (isDead(entity.vitals)) {
    if (entity.vitals.respawnAt > 0 && world.tick >= entity.vitals.respawnAt) respawn(entity)
    return false
  }
  const m = entity.movement
  // A held body rides at its holder's hands and can't act. A thrown character flies as a bouncing free body.
  if (world.entities.get(id, held)) return false
  const flung = world.entities.get(id, thrown)
  if (flung) {
    if (stepThrownMotor(m, flung.profile.restitution, flung.profile.stopSpeed)) world.entities.remove(id, thrown)
    if (m.position.y < fallDeathOf(m.physics.world) && !world.prediction) applyDamage(world, { source: flung.thrower, target: id, amount: entity.vitals.max,
      delivery: 'environment', unarmored: true })
    return false
  }
  // A growing Titan is rooted: it can look around, but falls and stands still until the growth ends.
  if (transforming(entity)) input = { ...input, active: false,
    movement: { ...input.movement, wish: vec(), jump: false, jumpHeld: false, crouch: false, boost: false, boostPressed: false },
    combat: { fire: false, melee: false, meleePressed: false } }
  // Flying a Wild Goose, the pilot has let go of its body: it drifts and falls but does nothing.
  if (entity.role === 'pilot' && pilotingDrone(entity)) input = { ...input,
    movement: { ...input.movement, wish: vec(), jump: false, jumpHeld: false, crouch: false, boost: false, boostPressed: false },
    combat: { ...input.combat, melee: false, meleePressed: false, parryPressed: false, dashPressed: false } }
  // Inside a Big Wheel the blade is put away and the jets are off; the wheel rolls where the camera looks.
  const wheel = entity.role === 'pilot' ? rollingWith(entity) : undefined
  if (wheel) input = { ...input,
    movement: { ...input.movement, crouch: false, boost: false, boostPressed: false },
    combat: { ...input.combat, melee: false, meleePressed: false, parryPressed: false } }

  const { combat } = input
  const sword = world.entities.get(id, swordControl)
  if (sword) airMeleeCues(entity)
  const grounded = m.grounded
  const mode = m.mode
  const movement = { ...input.movement, facing: facingOf(entity.look.aim.yaw), pitch: entity.look.aim.pitch }
  const strike = world.entities.get(id, sweepingStrike)
  if (sword) {
    prepareParry(entity, combat.parryPressed)
    if (!strike) prepareSword(entity, combat)
  }
  const pounce = world.entities.get(id, aimedPounce)
  if (pounce && input.active === false) m.jumpBuffer = 0
  const modifiers = activeModifiers(entity)
  if (strike || pounce || modifiers || combat.roarPressed) prepareActions(entity, combat, input.active !== false)
  const requests = prepareMovementRequests(entity, movement, combat, input.active !== false)
  const swing = sword?.swordSwing
  const lunge = (swing && swordLunge(entity, swing)) ?? strikeLunge(entity)
  const facing = movement.facing
  // Hold the world-space target between aim changes so the moving camera cannot push it ahead of the dive.
  const aimChanged = aim.yaw !== previousAim.yaw || aim.pitch !== previousAim.pitch
    || aim.shoulder !== previousAim.shoulder || aim.ads !== previousAim.ads
  const correction = m.rocket.plunge > 0 && !grounded && aimChanged ? meteorPlan(entity, aim) : undefined
  if (correction) {
    m.rocket.plungeTarget = correction.target
    m.rocket.plungeFacing = correction.direction
  }
  const plungeFacing = m.rocket.plungeFacing ?? facing
  const before = m.position
  const impulse = takeForce(world, id, launchTuning.maximumImpulse)
  const policy = sword ? actionPolicy(entity) : undefined
  const steering = launchSteering(entity)
  // A knocked-down pilot lies still. Its dash (the get-up) was read from the real input above.
  const downed = sword && knockedDown(entity)
  const step = downed ? { ...movement, wish: vec(), jump: false, jumpHeld: false, crouch: false, boost: false } : movement
  const chargeGravity = sword ? chargeMotion(entity, combat.melee) : 1
  const gravityScale = sword ? Math.min(hangMotion(entity), chargeGravity) : 1
  const rig = entity.role === 'pilot' ? rigTuning(entity) : undefined
  const rope = downed ? undefined : tetherRope(entity)
  const hoverHold = rig?.hoverHold
  // Map infrastructure: a rail replaces the motor step while it's ridden. A dash, hit, line, wheel or plunge lets go.
  const network = world.map?.traversal
  const cues: TraversalCue[] = []
  const fueledStrike = lunge && swing?.fuelCharge
  const rail = network ? stepRail(m, network, step, {
    release: Boolean(impulse || requests?.burst || fueledStrike || rope || wheel || downed || m.rocket.plunge > 0 || m.mantle),
    jetsBlocked: policy?.jetsCut }, cues) : 'off'
  const fallSpeed = rail === 'riding' ? undefined : stepMovement(m, rail === 'hopped' ? { ...step, jump: false } : step, lunge,
    steering * (policy?.thrust ?? 1), steering, impulse,
    { acceleration: activeModifiers(entity)?.acceleration, lateral: policy?.lateral, boostBlocked: policy?.jetsCut,
      gravityScale, turnScale: sword ? airTurnScale(entity) : undefined,
      glide: chargeGravity === 1 && m.traversal.carry <= 0 ? rig?.glide : undefined,
      hoverBrake: sword && hoverHold ? (entry, loss) => holdHoverSpeed(entity, hoverHold, entry, loss) : undefined,
      rope, skate: rig?.skate, roll: wheel?.roll, ...requests })
  if (network) {
    if (rail === 'off' && !rope && !wheel) catchRail(m, network, cues)
    touchGadgets(m, network, before, cues)
    for (const { kind, point } of cues) {
      if (kind === 'launch' || kind === 'cannon') {
        cancelPlunge(m)
        cancelActionMotion(entity)
        m.rocket.recovery = 0
      }
      emitCombat(entity, { type: 'traverse', kind, point })
    }
  }
  settleTraversal(m)
  if (sword) settleAirReactions(entity)
  if (grounded && !m.grounded && m.mode === 'Jump' && entity.role === 'mech') {
    emitCombat(entity, { type: 'action', action: 'leap', phase: 'active', point: m.position, actionId: combat.actionSequence || world.tick })
  }
  if (m.position.y < fallDeathOf(m.physics.world)) {
    if (!world.prediction || entity.role === 'pilot') applyDamage(world, { source: 'fall', target: id, amount: entity.vitals.max,
      delivery: 'environment', unarmored: true })
    return false
  }
  movementEvents(entity, before, grounded, mode)
  const redirected = tryBouncePad(entity, before)
  if (!redirected && pounce?.flight && m.grounded && world.tick > pounce.flight.start) {
    landPounce(entity, fallSpeed ?? 0, length(flat(m.velocity)))
  }
  if (!redirected && m.plunged && world.entities.get(id, loadout)) {
    world.entities.set(id, landingImpact, { point: m.position, direction: plungeFacing, damage: meteorDamage(m.plungeDrop) })
    if (movement.jumpHeld || movement.jump) {
      m.rocket.recovery = 0
      impulseBody(world, id, { vector: vec(0, 11), strong: false, cause: { kind: 'actor', source: id } })
    }
  }
  const landing = m.rocket.plunge > 0 ? (correction ? correction.landing?.point : plungeLanding(m)) : undefined
  setLanding(entity, landing, plungeFacing)
  stepAim(entity.look.aimRig, m, entity.look.aim, entity.look.recoil)
  return true
}

function prepareMovementRequests(entity: Pilot, movement: MovementInput, combat: CombatInput, active: boolean) {
  const dash = dashState(entity)
  if (!dash) return
  const { tick } = entity.world
  if (dash.commitment && tick >= dash.commitment.until) delete dash.commitment
  if (!active) return
  if (dash.bufferedUntil !== undefined && tick > dash.bufferedUntil) {
    delete dash.bufferedUntil
    delete dash.bufferedWish
    delete dash.bufferedFacing
    delete dash.bufferedActionId
  }
  if (combat.parryPressed) {
    delete dash.bufferedUntil
    delete dash.bufferedWish
    delete dash.bufferedFacing
    delete dash.bufferedActionId
  } else if (combat.dashPressed) {
    dash.bufferedUntil = tick + ticks(dashTuning(entity).inputBuffer)
    dash.bufferedWish = { ...movement.wish }
    dash.bufferedFacing = { ...movement.facing }
    dash.bufferedActionId = combat.actionSequence ?? tick
  }
  const m = entity.movement
  const mobile = !m.mantle
    && m.rocket.plunge <= 0 && m.rocket.recovery === 0
  // The Titan has no sword actions; only its launch recovery limits the dash.
  const allowed = entity.world.entities.get(entity.id, swordControl) ? actionPolicy(entity).dash : !recovering(entity)
  const burst = prepareDash(entity, dash, movement, combat, mobile && allowed)
  return { burst }
}

function prepareDash(entity: Pilot, dash: DashControl, movement: MovementInput, combat: CombatInput, mobile: boolean): MovementBurst | undefined {
  const { tick } = entity.world
  if (!mobile || dash.bufferedUntil === undefined || tick > dash.bufferedUntil || tick < dash.readyAt) return
  const sequence = dash.bufferedActionId ?? combat.actionSequence ?? tick

  const m = entity.movement
  const { yaw, pitch } = entity.look.aim
  const facing = movement.facing
  if (!Number.isFinite(movement.wish.x) || !Number.isFinite(movement.wish.z)) return
  const wish = unit(flat(dash.bufferedWish ?? movement.wish))
  const hasWish = length(wish) > 0
  const aim = directionOf(yaw, pitch)
  const bufferedFacing = dash.bufferedFacing ?? facing
  const right = vec(-bufferedFacing.z, 0, bufferedFacing.x)
  const direction = m.grounded
    ? unit(reject(hasWish ? wish : bufferedFacing, m.surfaceNormal))
    : hasWish ? unit(plus(scale(aim, dot(wish, bufferedFacing)), scale(right, dot(wish, right)))) : aim
  const magnitude = length(direction)
  if (!Number.isFinite(magnitude) || magnitude <= cut) return
  // Redirecting out of a launch costs more fuel than an ordinary dash. Getting up from a knockdown costs the usual.
  const gettingUp = canGetUp(entity)
  const teching = recovering(entity) || entity.defense.spikeUntil !== undefined && tick < entity.defense.spikeUntil
  const tuning = dashTuning(entity)
  // Tether: a press while the line is out lets go with a slingshot. It costs no fuel.
  if (entity.rig.tether && !teching) {
    releaseTether(entity, true)
    dash.readyAt = tick + tuning.rearmTicks
    delete dash.bufferedUntil
    delete dash.bufferedWish
    delete dash.bufferedFacing
    delete dash.bufferedActionId
    return
  }
  const cost = tuning.fuelFraction * (recovering(entity) && !gettingUp ? pilotLaunch.dashFuelScale : 1)
    * (m.grounded ? tuning.groundFuel : 1)
  if (!spendFuel(m, entity.baseline.movement.rocket.capacity * cost)) return
  delete dash.bufferedUntil
  delete dash.bufferedWish
  delete dash.bufferedFacing
  delete dash.bufferedActionId
  dashOutOfReactions(entity)
  if (teching) releaseTether(entity, false)

  dash.readyAt = tick + tuning.rearmTicks
  const sword = entity.world.entities.get(entity.id, swordControl)
  // A dash during lunge travel cancels the lunge without the whiff lock.
  const swing = sword?.swordSwing
  if (swing?.lunge && tick < swing.start) sword!.swordSwing = undefined
  // A dash before the heavy's commitment point is a feint: the heavy is gone and the blade rests a moment.
  let chargeSpeed = 0
  if (sword && heavyPhase(entity) === 'preparing') {
    chargeSpeed = airChargeSpeed(sword.airCharge)
    interruptSword(entity)
    sword.meleeAt = Math.max(sword.meleeAt, tick + ticks(swordTuning.feintLock))
    emitCombat(entity, { type: 'telegraph', from: chestPoint(m), source: entity.id, attack: 'feint' })
  }
  // Tether: the press fires the line instead, when it finds something to hook. Getting up from a knockdown always dashes.
  if (!gettingUp && !teching && entity.role === 'pilot' && fireTether(entity)) return
  emitCombat(entity, { type: 'dash', point: chestPoint(m), direction, actionId: sequence })
  const speed = dashSpeed(entity) + (m.grounded ? tuning.groundSpeed : 0)
  return { direction, speed, opposingRetention: tuning.opposingRetention, minimumSpeed: Math.max(chargeSpeed, spendStored(entity)) }
}

export function resolvePilot(entity: Pilot, combat: CombatInput) {
  if (isDead(entity.vitals)) return
  if (entity.world.entities.get(entity.id, loadout)) resolveLanding(entity)
  if (!entity.world.entities.get(entity.id, weaponControl)) return
  resolvePilotCombat(entity, combat)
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
    const pounce = entity.world.entities.get(entity.id, aimedPounce)
    if (pounce) pounce.charges = Math.max(pounce.charges, 1)
  }
  cancelPlunge(movement)
  cancelActionMotion(entity)
  movement.rocket.recovery = 0
  movement.velocity = redirectedVelocity(movement.velocity, contact.surface, mass)
  if (movement.velocity.y > 0) {
    const lift = movement.velocity.y
    movement.velocity.y = 0
    impulseMovement(movement, vec(0, lift))
  }
  if (contact.surface.cue) abilityCue(entity, contact.surface.cue, 'bounce', contact.point, {
    to: plus(contact.point, scale(contact.surface.direction, 1.8)),
  })
  return contact
}
