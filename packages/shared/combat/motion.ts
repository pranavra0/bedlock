import { milestones, milestoneCount } from '../../content/patches/pilot'
import { component } from '../ecs/world'
import { detonate } from './impacts'
import { activeShift, gravityShift } from './gravity'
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
import { launchFlight } from './projectiles'
import { dashSpeed, dashTuning, fireTether, releaseTether, rigTuning, tetherRope } from './rig'
import { swordTuning } from '../../content/weapons/pilot'
import { actionPolicy, heavyPhase } from './action-policy'
import { dashState, type DashControl } from './recovery'
import { applyDamage } from './damage'
import { meteorDamage } from './abilities'
import { resolveLanding } from './casting'
import { landingImpact, setLanding } from './effects'
import { loadout, practiceMotor, swordControl, weaponControl } from './components'
import { airMeleeCues, canGetUp, dashOutOfReactions, hangMotion, knockedDown, settleAirReactions } from './air-melee'
import { airChargeSpeed, airTurnScale, chargeMotion, holdHoverSpeed, spendStored } from './air-duel'
import { impulseBody, redirectContact, redirectedVelocity, takeForce, useRedirect } from './spatial'
import { chillOf, surfaceGrip } from './traction'
import { overdrive, pilotingDrone, rollingWith } from './drone'
import { catchRail, settleTraversal, stepRail, touchGadgets, type TraversalCue } from '../movement/traversal'

const shockwaves = component<('weight' | 'thrust')[]>('pending shockwaves')

export function movePilot(entity: Pilot, input: ArenaInput & { active?: boolean }) {
  const { world, id } = entity
  world.entities.remove(id, shockwaves)
  world.entities.remove(id, landingImpact)
  const previousAim = entity.look.aim
  const aim = entity.look.aim = validateAim(input.aim)
  if (world.tick > entity.weaponControl.fireAt + ticks(0.035)) entity.look.recoil = Math.max(0, entity.look.recoil - t.recoilRecovery * TICK)
  if (isDead(entity.vitals)) {
    if (entity.vitals.respawnAt > 0 && world.tick >= entity.vitals.respawnAt) respawn(entity)
    return false
  }
  const m = entity.movement
  // Flying a Wild Goose, the pilot has let go of its body: it drifts and falls but does nothing.
  if (pilotingDrone(entity)) input = { ...input,
    movement: { ...input.movement, wish: vec(), jump: false, jumpHeld: false, crouch: false, boost: false, boostPressed: false },
    combat: { ...input.combat, melee: false, meleePressed: false, parryPressed: false, dashPressed: false,
      grapplePressed: false, grappleHeld: false } }
  // Inside a Big Wheel the blade is put away and the jets are off; the wheel rolls where the camera looks.
  const wheel = rollingWith(entity)
  if (wheel) input = { ...input,
    movement: { ...input.movement, crouch: false, boost: false, boostPressed: false },
    combat: { ...input.combat, melee: false, meleePressed: false, parryPressed: false, grapplePressed: false, grappleHeld: false } }

  const { combat } = input
  const sword = world.entities.get(id, swordControl)
  if (sword) airMeleeCues(entity)
  const grounded = m.grounded
  const mode = m.mode
  const wallKick = m.wallKick
  const movement = { ...input.movement, facing: facingOf(entity.look.aim.yaw), pitch: entity.look.aim.pitch }
  if (sword) {
    prepareParry(entity, combat.parryPressed)
    prepareSword(entity, combat)
  }
  const requests = prepareMovementRequests(entity, movement, combat, input.active !== false)
  const swing = sword?.swordSwing
  const lunge = swing && swordLunge(entity, swing)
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
  // The return pulse happens before steering, including on a replay crossing the deadline.
  if (!grounded) for (const shift of world.entities.values(gravityShift)) {
    if (shift.end === world.tick) m.velocity.y = Math.min(-shift.returnSpeed, m.velocity.y)
  }
  const impulse = takeForce(world, id, launchTuning.maximumImpulse)
  const policy = sword ? actionPolicy(entity) : undefined
  const chill = chillOf(world, id)
  const surface = grounded ? surfaceGrip(world, m.position, m.surfaceNormal) : undefined
  const steering = launchSteering(entity) * Math.min(chill?.steering ?? 1, surface?.steering ?? 1)
  const groundDrag = Math.min(chill?.drag ?? 1, surface?.drag ?? 1)
  // A knocked-down pilot lies still. Its dash (the get-up) was read from the real input above.
  const downed = sword && knockedDown(entity)
  const step = downed ? { ...movement, wish: vec(), jump: false, jumpHeld: false, crouch: false, boost: false } : movement
  const chargeGravity = sword ? chargeMotion(entity, combat.melee) : 1
  const field = activeShift(world)
  const gravityScale = (sword ? Math.min(hangMotion(entity), chargeGravity) : 1) * (field?.scale ?? 1)
  if (field) m.rocket.fuel = Math.min(m.tuning.rocket.capacity, m.rocket.fuel + field.fuel * TICK)
  const rig = rigTuning(entity)
  const canGrapple = input.active !== false && !wheel && !downed && !pilotingDrone(entity)
    && !combat.parryPressed && !m.mantle && m.rocket.plunge === 0 && m.rocket.recovery === 0
    && (policy?.dash ?? true) && !recovering(entity)
  let rope = tetherRope(entity)
  if (rope && (!canGrapple || !combat.grappleHeld)) {
    releaseTether(entity, Boolean(canGrapple))
    rope = undefined
  }
  if (!rope && canGrapple && combat.grapplePressed && combat.grappleHeld) {
    fireTether(entity)
    rope = tetherRope(entity)
  }
  const hoverHold = rig?.hoverHold
  // Map infrastructure: a rail replaces the motor step while it's ridden. A dash, hit, line, wheel or plunge lets go.
  const network = world.map?.traversal
  const cues: TraversalCue[] = []
  const fueledStrike = lunge && swing?.fuelCharge
  const rail = network ? stepRail(m, network, step, {
    release: Boolean(impulse || requests?.burst || fueledStrike || rope || wheel || downed || m.rocket.plunge > 0 || m.mantle),
    jetsBlocked: policy?.jetsCut }, cues) : 'off'
  const boost = overdrive(entity)
  const base = m.tuning
  if (boost) {
    const rocket = base.rocket
    m.rocket.fuel = rocket.capacity
    m.rocket.depleted = false
    m.rocket.refuelIn = 0
    m.tuning = { ...base, runSpeed: boost.runSpeed, groundAcceleration: base.groundAcceleration * boost.acceleration,
      rocket: { ...rocket, consumption: 0, softSpeed: boost.topSpeed, maxSpeed: Math.max(rocket.maxSpeed, boost.topSpeed),
        acceleration: rocket.acceleration * boost.acceleration, airTurnRate: rocket.airTurnRate * boost.acceleration,
        fastTurnRate: rocket.fastTurnRate * boost.acceleration } }
  }
  const control = dashState(entity)
  const falling = -m.velocity.y
  const { stride, lift } = milestones
  if (control && grounded) delete control.airJumpSpent
  const airJump = control && !control.airJumpSpent && entity.patches.lift >= milestoneCount && !wheel && !recovering(entity)
    ? { ...lift, onJump() {
      control.airJumpSpent = true
      emitCombat(entity, { type: 'milestone', kind: 'lift', point: m.position, direction: vec(0, 1) })
    } } : undefined
  if (control && grounded && mode === 'Run' && !wheel && !step.crouch && !step.jump && !step.boost
      && entity.patches.stride >= milestoneCount && dot(step.wish, m.velocity) > base.runSpeed * stride.entryShare) {
    control.runningTicks = (control.runningTicks ?? 0) + 1
    if (control.runningTicks >= stride.ticks) {
      m.tuning = { ...m.tuning, runSpeed: m.tuning.runSpeed * stride.multiplier }
      if ((control.runningTicks - stride.ticks) % stride.pulse === 0)
        emitCombat(entity, { type: 'milestone', kind: 'stride', point: m.position, direction: unit(m.velocity) })
    }
  } else if (control) delete control.runningTicks
  if (rail !== 'riding') stepMovement(m, rail === 'hopped' ? { ...step, jump: false } : step, lunge,
    steering * (policy?.thrust ?? 1), steering, impulse,
    { airJump, lateral: policy?.lateral, boostBlocked: policy?.jetsCut,
      groundDrag, airDrag: chill?.drag, gravityScale, turnScale: sword ? airTurnScale(entity) : undefined,
      glide: chargeGravity === 1 && m.traversal.carry <= 0 ? rig?.glide : undefined,
      hoverBrake: sword && hoverHold ? (entry, loss) => holdHoverSpeed(entity, hoverHold, entry, loss) : undefined,
      rope: requests?.burst ? undefined : rope, skate: rig?.skate, roll: wheel?.roll, ...requests })
  m.tuning = base
  if (network) {
    if (rail === 'off' && !rope && !wheel) catchRail(m, network, cues)
    touchGadgets(m, network, before, cues)
    for (const { kind, point } of cues) {
      if (kind === 'launch' || kind === 'cannon') {
        cancelPlunge(m)
              m.rocket.recovery = 0
      }
      emitCombat(entity, { type: 'traverse', kind, point })
    }
  }
  settleTraversal(m)
  if (sword) settleAirReactions(entity)
  if (m.position.y < fallDeathOf(m.physics.world)) {
    applyDamage(world, { source: 'fall', target: id, amount: entity.vitals.max,
      delivery: 'environment', unarmored: true, lethal: true })
    return false
  }
  movementEvents(entity, before, grounded, mode, wallKick, groundDrag < 1)
  const redirected = tryBouncePad(entity, before)
  const speed = length(flat(m.velocity))
  const waves: ('weight' | 'thrust')[] = []
  if (!redirected && !grounded && m.grounded && falling >= milestones.weight.fallSpeed && entity.patches.weight >= milestoneCount)
    waves.push('weight')
  if (control) {
    if (speed < milestones.thrust.reset || entity.patches.thrust < milestoneCount) delete control.supersonic
    if (!control.supersonic && speed >= milestones.thrust.speed && entity.patches.thrust >= milestoneCount) {
      control.supersonic = true
      waves.push('thrust')
    }
  }
  if (waves.length) {
    world.entities.set(id, shockwaves, waves)
    for (const kind of waves) emitCombat(entity, { type: 'milestone', kind, point: m.position,
      direction: kind === 'weight' ? m.surfaceNormal : unit(m.velocity) })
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
  const volley = rigTuning(entity)?.dashVolley
  if (volley) {
    for (const offset of volley.offsets) {
      launchFlight(entity, chestPoint(m), unit(plus(aim, scale(right, offset))), volley.flight, { kind: 'launcher', model: volley.model })
    }
  }
  emitCombat(entity, { type: 'dash', ...(volley && { volley: true as const }), point: chestPoint(m), direction, actionId: sequence })
  const speed = dashSpeed(entity) + (m.grounded ? tuning.groundSpeed : 0)
  const turn = milestones.turn
  const incoming = length(m.velocity)
  if (entity.patches.turn >= milestoneCount && incoming >= turn.minimum && dot(direction, m.velocity) <= incoming * turn.alignment) {
    emitCombat(entity, { type: 'milestone', kind: 'turn', point: chestPoint(m), direction })
    return { direction, speed: Math.max(incoming, speed, chargeSpeed, spendStored(entity)), opposingRetention: 0, redirect: true }
  }
  return { direction, speed, opposingRetention: tuning.opposingRetention, minimumSpeed: Math.max(chargeSpeed, spendStored(entity)) }
}

export function resolvePilot(entity: Pilot, combat: CombatInput) {
  if (isDead(entity.vitals)) return
  for (const kind of entity.world.entities.get(entity.id, shockwaves) ?? []) {
    const point = kind === 'weight' ? plus(entity.movement.position, vec(0, .2)) : chestPoint(entity.movement)
    detonate(entity.world, entity.id, { kind: 'actor', source: entity.id }, point, milestones[kind].blast, undefined, undefined, {})
  }
  if (entity.world.entities.get(entity.id, loadout)) resolveLanding(entity)
  if (!entity.world.entities.get(entity.id, weaponControl)) return
  resolvePilotCombat(entity, combat)
  for (const target of entity.world.entities.values(practiceMotor)) {
    if (isDead(entity.vitals)) break
    if (!isDead(target.vitals) && dummyBehavior(target) !== 'static') enemyCombat(entity, target)
  }
}

function movementEvents(entity: Pilot, before: Vec3, grounded: boolean, mode: MovementMotor['mode'], previousWallKick: number, slick: boolean) {
  const m = entity.movement
  const { position, grounded: onGround, mode: current } = m
  if (current === 'Boost' && current !== mode) emitCombat(entity, { type: 'boost', point: position })
  if (onGround && !grounded) emitCombat(entity, { type: 'land', point: position })
  if (m.wallKick > previousWallKick && m.lastWallNormal) {
    const normal = m.lastWallNormal
    const point = plus(chestPoint(m), scale(normal, -(m.tuning.radius + m.tuning.wallReach * 0.55)))
    emitCombat(entity, { type: 'maneuver', kind: 'wall-kick', point, normal, direction: unit(m.velocity), speed: length(m.velocity) })
  } else if (m.sliding && mode !== 'Slide') {
    emitCombat(entity, { type: 'maneuver', kind: 'slide', point: position, normal: m.surfaceNormal,
      direction: unit(m.velocity), speed: length(m.velocity) })
  }
  if (onGround && !slick && (current === 'Run' || current === 'Crouch')) {
    if (takeStep(entity, before)) emitCombat(entity, { type: 'footstep', point: position })
  }
}

export function takeStep(entity: Pilot, before: Vec3) {
  entity.look.stride += length(flat(minus(entity.movement.position, before)))
  if (entity.look.stride < 2.15) return false
  entity.look.stride -= 2.15
  return true
}

function tryBouncePad(entity: Pilot, before: Vec3) {
  const movement = entity.movement
  const { radius, mass } = movement.tuning
  const contact = redirectContact(entity.world, entity.id, before, movement.position, radius, movement.grounded,
    normal => vec(0, normal.y > 0.6 ? radius : normal.y < -0.6 ? movement.height - radius : movement.height * 0.62))
  if (!contact) return
  useRedirect(entity.world, entity.id, contact)
  cancelPlunge(movement)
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
