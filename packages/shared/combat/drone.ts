import RAPIER from '@dimforge/rapier3d-compat'
import { component, type Entity } from '../ecs/world'
import { dot, flat, length, minus, plus, reject, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import { turnToward } from '../movement/locomotion'
import { canPlace, cut, fallDeathOf, hasClearPath, sweepStage } from '../physics/stage'
import { droneTuning } from '../../content/drone/gunbot'
import { abilityKind, fullCharges, pilotAbilities, type Ability, type GuidedTuning, type ShoutTuning,
  type VortexTuning } from '../../content/abilities/pilot'
import { chestPoint, directionOf, facingOf } from './aim'
import type { Pilot } from './combatant'
import { contactSphere, health, hurtbox, lifetime, motionController, ownership, transform, type Motion,
  type Transform } from './components'
import { abilityCue, emitCombat } from './events'
import { droneMuzzle } from './pilot'
import { clamp, createVitals, isDead, resetVitals, ticks, type Vitals } from './rules'
import { addBody, bladeBat, radialForce, redirectContact, redirectedVelocity, spatialImpulse, spawnForceField, sumImpulses, takeForce,
  swordResponse, useRedirect } from './spatial'
import { launchFlight } from './projectiles'
import { areaTargetPoint, canAffect, combatTargets, type PropTarget } from './hitboxes'
import { equipAbility, type ProjectileAbility } from './abilities'
import { flight } from './flight-components'
import { activationBlocked, performingAbility, planPilotAbility } from './casting'
import { applyDamage } from './damage'
import { detonate } from './impacts'
import type { CombatTurn, CombatWorld } from './world'
import { operatorMotor } from './components'
import { spawnPlaceable, placeableThrow, throwPlaceable } from './placeables'
import { impulseBody } from './spatial'
import { castChillWave } from './chill-wave'

/**
 * `docked` rides the shoulder and fires the selected weapon. `deployed` performs the ability, `recalling` flies
 * home and `rebooting` waits after destruction. The pilot can only fire while docked.
 */
export type DronePhase = 'docked' | 'deployed' | 'recalling' | 'rebooting'

export interface DroneState {
  phase: DronePhase
  /** The ability the gunbot left to perform. Replacing the equipped ability doesn't change it. */
  ability?: Ability
  pose: Transform
  motion: Motion
  vitals: Vitals
  /** The cast direction, and for a thrown or flown gunbot its heading. */
  facing: Vec3
  rebootAt: number
  /** The tick the gunbot heads home on its own (a Wild Goose explodes instead). */
  recallAt: number
  /** The tick it left the shoulder. */
  castAt?: number
  /** The deployed form's spatial entity or flight. */
  form?: Entity
  /** Big Wheel: each rammed entity and the tick it can be rammed again. */
  struck?: Record<Entity, number>
}

/** The drone state lives on its pilot. The drone entity shares its pose, motion and vitals. */
export const droneControl = component<DroneState>('drone control')
/** Marks a drone entity with its pilot. */
export const droneOwner = component<Entity>('drone owner')

export const droneId = (owner: Entity) => 'drone-' + owner

const droneShape = new RAPIER.Ball(droneTuning.radius)
/** A deployed form outlives its last refresh by this many ticks, so a lost drone can't leave one behind. */
const formTail = 30

export function freshDrone(position: Vec3): DroneState {
  return { phase: 'docked', pose: { position: { ...position } }, motion: { velocity: vec() },
    vitals: createVitals(droneTuning.health), facing: vec(0, 0, -1), rebootAt: 0, recallAt: 0 }
}

export const droneOf = ({ world, id }: Pick<Pilot, 'world' | 'id'>) => world.entities.get(id, droneControl)

/** Away from the shoulder. */
export function droneActive(state: DroneState) {
  return state.phase === 'deployed' || state.phase === 'recalling'
}

/** The kind of the ability the deployed gunbot is performing, if it is performing one. */
export function deployedKind(state: DroneState | undefined) {
  return state?.phase === 'deployed' && state.ability ? abilityKind(state.ability) : undefined
}

/** The deployed gunbot is part of something else (its ball, the pilot's wheel, the speaker on the shoulder). */
function partOfForm(state: DroneState) {
  const kind = deployedKind(state)
  return kind === 'projectile' && state.form !== undefined || kind === 'overdrive' || kind === 'roll' || kind === 'shout' || kind === 'railgun'
}

/** Physical: it can be shot, batted and pulled. */
const physical = (state: DroneState) => droneActive(state) && !partOfForm(state)

export function overdrive(entity: Pilot) {
  const state = droneOf(entity)
  const definition = state?.phase === 'deployed' && state.ability ? pilotAbilities[state.ability] : undefined
  return definition?.kind === 'overdrive' ? definition : undefined
}

/** Big Wheel's tuning while the pilot is rolling. */
export function rollingWith(entity: Pilot) {
  const state = droneOf(entity)
  return deployedKind(state) === 'roll' ? pilotAbilities[state!.ability as 'wheel'] : undefined
}

/** True while the pilot has let go of its body to fly a Wild Goose. */
export function pilotingDrone(entity: Pilot) {
  return deployedKind(droneOf(entity)) === 'guided'
}

export function dockedMuzzle(entity: Pilot) {
  const m = entity.movement
  return droneMuzzle(m.position, m.height, facingOf(entity.look.aim.yaw))
}

/** Installs the drone component on a pilot and its physical drone entity. */
export function installDrone(world: CombatWorld, pilot: Pilot) {
  const state = freshDrone(dockedMuzzle(pilot))
  world.entities.set(pilot.id, droneControl, state)
  const id = world.entities.create(droneId(pilot.id))
  world.entities.set(id, droneOwner, pilot.id)
  world.entities.set(id, motionController, 'drone')
  addBody(world, id, state.pose, state.motion, {
    mass: droneTuning.mass,
    // Inside its own Dodgeball the drone is the ball, so contacts meet the ball rather than the drone.
    available: () => physical(state),
    impulse: contributions => {
      state.motion.velocity = plus(state.motion.velocity, scale(sumImpulses(contributions), 1 / droneTuning.mass))
    },
  })
  world.entities.set(id, contactSphere, { radius: droneTuning.radius })
  world.entities.set(id, swordResponse, {})
  world.entities.set(id, ownership, { origin: pilot.id, credit: pilot.id })
  world.entities.set(id, health, state.vitals)
  const target: PropTarget = { kind: 'prop', id, world, vitals: state.vitals }
  world.entities.set(id, hurtbox, { target, owner: pilot.id, scoresKill: false,
    protectedUntil: () => physical(state) ? 0 : Infinity,
    parts: () => physical(state) ? [{ shape: droneShape, center: vec() }] : [] })
  return state
}

export function removeDrone(world: CombatWorld, owner: Entity) {
  const state = world.entities.get(owner, droneControl)
  if (state) clearForm(world, state)
  world.entities.remove(owner, droneControl)
  world.entities.destroy(droneId(owner))
}

function clearForm(world: CombatWorld, state: DroneState) {
  if (state.form !== undefined && !world.prediction) world.entities.destroy(state.form)
  state.form = undefined
}

/** Returns the drone to the shoulder, ready. */
export function resetDrone(entity: Pilot) {
  const state = droneOf(entity)
  if (!state) return
  clearForm(entity.world, state)
  Object.assign(state, { phase: 'docked', ability: undefined, rebootAt: 0, recallAt: 0, castAt: undefined, struck: undefined })
  resetVitals(state.vitals)
  state.motion.velocity = vec()
  state.pose.position = dockedMuzzle(entity)
}

/**
 * Where a drone inflates into its ball: in front of the pilot, high enough to clear the floor.
 * Nothing when nearby cover leaves no room for the sphere.
 */
export function ballPlacement(entity: Pilot, aim: Vec3) {
  const { terrain, arenaBounds } = entity.world
  const { radius } = pilotAbilities.dodgeball
  const heading = length(flat(aim)) > cut ? unit(flat(aim)) : facingOf(entity.look.aim.yaw)
  const vertical = Math.min(0.78, Math.max(-0.35, aim.y))
  const direction = plus(scale(heading, Math.sqrt(1 - vertical * vertical)), vec(0, vertical))
  const from = dockedMuzzle(entity)
  for (const lift of [0.16, 1.5]) for (const distance of [radius + 1.2, radius * 0.6, 0]) {
    const point = plus(plus(entity.movement.position, vec(0, radius + lift)), scale(heading, distance))
    if (arenaBounds) {
      const x = arenaBounds.x - radius - 0.08
      const z = arenaBounds.z - radius - 0.08
      point.x = Math.min(x, Math.max(-x, point.x))
      point.z = Math.min(z, Math.max(-z, point.z))
    }
    if (hasClearPath(terrain, from, point) && canPlace(terrain, point, radius)) return { point, direction }
  }
  return undefined
}

/** Spends a charge. The last one unequips the ability, unless the loadout is endless (practice). */
function spendCharge(entity: Pilot) {
  const abilities = entity.abilities
  abilities.charges--
  if (abilities.charges > 0) return
  if (abilities.endless && abilities.equipped) abilities.charges = fullCharges(abilities.equipped)
  else equipAbility(abilities, undefined)
}

/**
 * E spends a charge to throw a placeable or deploy the docked gunbot. While deployed, E can also recall the
 * gunbot early, bail out of a Big Wheel or pop a Wild Goose.
 */
export function commandDrone(entity: Pilot, pressed: boolean | undefined) {
  const state = droneOf(entity)
  if (!pressed || !state || isDead(entity.vitals)) return
  const { tick } = entity.world
  const abilities = entity.abilities
  const ability = abilities.equipped
  const placeable = ability && pilotAbilities[ability].kind === 'placeable'
  if (!placeable && state.phase === 'deployed') {
    const definition = state.ability && pilotAbilities[state.ability]
    if (definition?.kind === 'guided') pop(entity, state, definition)
    else if (definition?.kind !== 'shout' && definition?.kind !== 'railgun') recall(entity, state)
    return
  }
  const reject = (reason: NonNullable<typeof abilities.rejection>['reason']) => {
    abilities.stats.rejected++
    abilities.rejection = { reason, at: tick }
  }
  if (!placeable && state.phase !== 'docked') return reject('Gunbot away')
  if (!ability) return reject('No ability')
  abilities.stats.attempts++
  const from = dockedMuzzle(entity)
  const aim = directionOf(entity.look.aim.yaw, entity.look.aim.pitch)
  const definition = pilotAbilities[ability]
  if (definition.kind === 'placeable') {
    const blocked = activationBlocked(entity, true)
    if (blocked) return reject(blocked)
    const shot = placeableThrow(entity, definition)
    if (!shot) return reject('Blocked by cover')
    throwPlaceable(entity, shot.point, shot.direction, definition, ability)
    recordCast(ability)
    return
  }
  const plan = definition.kind === 'plunge' ? planPilotAbility(entity, 'meteor') : undefined
  const blocked = plan?.reason ?? activationBlocked(entity, definition.kind === 'roll')
    ?? (definition.kind === 'projectile' && !ballPlacement(entity, aim) ? 'Blocked by cover' : undefined)
  if (blocked) return reject(blocked)
  // A set of shouts grows louder: the charge spent is the shout's place in the set.
  const loudness = 1 + (fullCharges(ability) - abilities.charges) * (definition.kind === 'shout' ? definition.crescendo : 0)
  recordCast(ability)
  Object.assign(state, { ability, phase: 'deployed', facing: aim, castAt: tick, struck: undefined,
    recallAt: tick + ticks(definition.kind === 'railgun' ? definition.charge + definition.recovery : 'duration' in definition ? definition.duration ?? 0 : droneTuning.linger) })
  state.pose.position = from
  state.motion.velocity = vec()
  switch (definition.kind) {
    case 'plunge': plan!.apply(); break
    case 'vortex':
      state.motion.velocity = scale(aim, definition.speed)
      abilityCue(entity, ability, 'cast', from, { to: plus(from, scale(aim, definition.speed * definition.out * 0.5)), radius: definition.radius })
      break
    case 'guided':
      state.motion.velocity = scale(aim, definition.cruiseSpeed)
      abilityCue(entity, ability, 'cast', from, { to: plus(from, aim) })
      break
    case 'overdrive':
    case 'roll':
      state.pose.position = chestPoint(entity.movement)
      abilityCue(entity, ability, 'cast', state.pose.position, { duration: definition.duration })
      break
    case 'attract':
      abilityCue(entity, ability, 'cast', chestPoint(entity.movement), { radius: definition.radius })
      break
    case 'shout': shout(entity, ability, definition, loudness, aim); break
    case 'chill-wave': castChillWave(entity, ability, chestPoint(entity.movement), definition); break
    case 'railgun':
      state.pose.position = from
      abilityCue(entity, ability, 'cast', from, { to: plus(from, scale(aim, definition.range)), duration: definition.charge, radius: definition.radius })
      break
    default:
  }
  emitCombat(entity, { type: 'drone', phase: 'deploy', source: entity.id, point: from, ability })
  installForm(entity, state, ability)

  function recordCast(cast: Ability) {
    spendCharge(entity)
    abilities.rejection = undefined
    abilities.stats.casts[cast] = (abilities.stats.casts[cast] ?? 0) + 1
  }
}

function recall(entity: Pilot, state: DroneState) {
  clearForm(entity.world, state)
  state.phase = 'recalling'
  emitCombat(entity, { type: 'drone', phase: 'recall', source: entity.id, point: state.pose.position, ability: state.ability })
}

function installForm(entity: Pilot, state: DroneState, ability: Ability) {
  const { world } = entity
  if (world.prediction) return
  const definition = pilotAbilities[ability]
  if (definition.kind === 'vortex') {
    const { radius, below, above, swirl, lift, ring, grip } = definition
    state.form = spawnForceField(world, entity.id, state.pose.position, world.tick + formTail, { radius, strength: 0, cue: ability,
      vortex: { below, above, swirl, lift, ring, grip, velocity: state.motion.velocity } }, 'drone')
  } else if (definition.kind === 'attract') {
    const { radius, speed, grip } = definition
    state.form = spawnForceField(world, entity.id, chestPoint(entity.movement), state.recallAt,
      { radius, strength: 0, cue: ability, lootPull: { speed, grip } }, 'drone')
  } else if (definition.kind === 'projectile') {
    const placed = ballPlacement(entity, state.facing)
    if (!placed) return
    state.form = launchFlight(entity, placed.point, placed.direction, definition, { kind: 'ability', ability: ability as ProjectileAbility })
    abilityCue(entity, ability, 'cast', placed.point)
  }
}

/** Moves every drone, runs deployed forms, docks returning drones and retires destroyed ones. */
export function advanceDrones(world: CombatWorld, turns: readonly CombatTurn[]) {
  for (const [owner, state] of world.entities.query(droneControl)) {
    const pilot = world.entities.get(owner, operatorMotor)
    if (!pilot) continue
    const turn = deployedKind(state) === 'guided' ? turns.find(({ pilot }) => pilot.id === owner) : undefined
    advanceDrone(pilot, state, turn?.input.active !== false && turn?.input.combat.forwardHeld === true)
  }
}

function advanceDrone(entity: Pilot, state: DroneState, forwardHeld: boolean) {
  const { world } = entity
  const { tick } = world
  if (isDead(entity.vitals)) {
    if (state.phase !== 'docked' && state.phase !== 'rebooting') resetDrone(entity)
    state.pose.position = dockedMuzzle(entity)
    return
  }
  if (physical(state) && isDead(state.vitals)) {
    destroyDrone(entity, state)
    return
  }
  if (state.phase === 'rebooting' && tick >= state.rebootAt) {
    state.phase = 'docked'
    resetVitals(state.vitals)
    emitCombat(entity, { type: 'drone', phase: 'reboot', source: entity.id, point: dockedMuzzle(entity) })
  }
  if (state.phase === 'docked' || state.phase === 'rebooting') {
    state.pose.position = dockedMuzzle(entity)
    state.motion.velocity = vec()
    takeForce(world, droneId(entity.id))
    return
  }
  if (state.phase === 'recalling') returnHome(entity, state)
  else perform(entity, state, forwardHeld)
}

function returnHome(entity: Pilot, state: DroneState) {
  const home = dockedMuzzle(entity)
  const offset = minus(home, state.pose.position)
  const distance = length(offset)
  const step = droneTuning.recallSpeed * TICK
  takeForce(entity.world, droneId(entity.id))
  // A batted recall carries its knock for a moment, then resumes the trip home.
  const knock = state.motion.velocity
  state.motion.velocity = scale(knock, Math.exp(-droneTuning.drag * 2 * TICK))
  if (distance <= Math.max(step, droneTuning.dockDistance)) {
    dock(entity, state)
    return
  }
  state.pose.position = plus(plus(state.pose.position, scale(unit(offset), step)), scale(state.motion.velocity, TICK))
}

/** Runs the deployed gunbot's form for one tick. */
function perform(entity: Pilot, state: DroneState, forwardHeld: boolean) {
  const { world } = entity
  const { tick } = world
  const pull = takeForce(world, droneId(entity.id))
  if (pull) state.motion.velocity = plus(state.motion.velocity, pull)
  const ability = state.ability!
  const definition = pilotAbilities[ability]
  switch (definition.kind) {
    case 'projectile': {
      const pose = state.form === undefined ? undefined : world.entities.get(state.form, transform)
      if (pose && world.entities.get(state.form!, flight)) state.pose.position = { ...pose.position }
      // A popped ball sends the gunbot home early on the server. Prediction follows the snapshot.
      else if (!world.prediction) return recall(entity, state)
      else drift(entity, state)
      break
    }
    case 'plunge':
      // Meteor holds the gunbot at the cast point until the pilot's dive ends.
      if (performingAbility(entity)) state.recallAt = tick + ticks(droneTuning.linger)
      drift(entity, state)
      break
    case 'overdrive':
    case 'roll':
      state.pose.position = chestPoint(entity.movement)
      if (definition.kind === 'overdrive' && length(entity.movement.velocity) >= definition.ram.minimumSpeed
        && (tick - (state.castAt ?? tick)) % Math.max(1, ticks(definition.interval)) === 0) {
        const id = JSON.stringify(['trail', entity.id, entity.life.revision, tick])
        spawnPlaceable(world, id, state.pose.position, vec(), definition.trail,
          { origin: entity.id, credit: entity.id, lifecycle: entity.id }, ability)
      }
      state.motion.velocity = { ...entity.movement.velocity }
      break
    case 'attract': {
      const field = state.form === undefined ? undefined : world.entities.get(state.form, transform)
      if (field) field.position = chestPoint(entity.movement)
      // The gunbot holds position at the shoulder while powering the field.
      state.pose.position = dockedMuzzle(entity)
      state.motion.velocity = vec()
      break
    }
    case 'shout':
    case 'chill-wave':
      state.pose.position = dockedMuzzle(entity)
      state.motion.velocity = vec()
      break
    case 'railgun':
      state.pose.position = dockedMuzzle(entity)
      state.motion.velocity = vec()
      if (tick === (state.castAt ?? tick) + ticks(definition.charge)) fireRailgun(entity, state, definition)
      break
    case 'vortex':
      if (twist(entity, state, definition)) return
      break
    case 'guided':
      if (fly(entity, state, definition, forwardHeld)) return
      break
  }
  if (tick < state.recallAt) return
  if (definition.kind === 'guided') pop(entity, state, definition)
  else recall(entity, state)
}

function drift(entity: Pilot, state: DroneState) {
  const { world } = entity
  state.motion.velocity = scale(state.motion.velocity, Math.exp(-droneTuning.drag * TICK))
  const speed = length(state.motion.velocity)
  if (speed <= cut) return
  const direction = scale(state.motion.velocity, 1 / speed)
  const travel = speed * TICK
  const hit = sweepStage(world.terrain, state.pose.position, direction, droneShape, travel)
  const reach = hit ? Math.max(0, hit.time_of_impact - 0.02) : travel
  const end = plus(state.pose.position, scale(direction, reach))
  // A batted drone takes pads like any other body.
  const id = droneId(entity.id)
  const pad = redirectContact(world, id, state.pose.position, end, droneTuning.radius)
  if (pad) {
    state.pose.position = plus(state.pose.position, scale(minus(end, state.pose.position), pad.time))
    state.motion.velocity = redirectedVelocity(state.motion.velocity, pad.surface, droneTuning.mass)
    useRedirect(world, id, pad)
    if (pad.surface.cue) abilityCue(entity, pad.surface.cue, 'bounce', state.pose.position, { to: plus(state.pose.position, scale(pad.surface.direction, 1.8)) })
  } else {
    state.pose.position = end
    if (hit) state.motion.velocity = reject(state.motion.velocity, hit.normal1)
  }
}

/**
 * Moves the gunbot along `velocity` for a tick, sliding along terrain. Returns the terrain normal it touched.
 * A body that leaves the map stops at its edge.
 */
function glide(entity: Pilot, state: DroneState) {
  const { world } = entity
  const speed = length(state.motion.velocity)
  if (speed <= cut) return undefined
  const direction = scale(state.motion.velocity, 1 / speed)
  const travel = speed * TICK
  const hit = sweepStage(world.terrain, state.pose.position, direction, droneShape, travel)
  state.pose.position = plus(state.pose.position, scale(direction, hit ? Math.max(0, hit.time_of_impact - 0.02) : travel))
  if (!hit) return undefined
  state.motion.velocity = reject(state.motion.velocity, hit.normal1)
  return hit.normal1
}

/**
 * Twister: out along the throw, slowing to a stop over `out`, then home to the pilot, turning at `homing`. The
 * funnel (a vortex field, `form`) travels with it, and it carries loose patches it passes. Returns true once it docks.
 */
function twist(entity: Pilot, state: DroneState, tuning: VortexTuning) {
  const { world } = entity
  const { tick } = world
  const age = (tick - (state.castAt ?? tick)) * TICK
  const velocity = state.motion.velocity
  const speed = length(velocity)
  const heading = speed > cut ? scale(velocity, 1 / speed) : state.facing
  const home = chestPoint(entity.movement)
  if (age < tuning.out) {
    state.motion.velocity = scale(heading, Math.max(tuning.speed * (1 - age / tuning.out), Math.min(speed, 2)))
  } else {
    const offset = minus(home, state.pose.position)
    const distance = length(offset)
    if (distance <= Math.max(droneTuning.dockDistance * 1.5, tuning.returnSpeed * TICK)) {
      dock(entity, state)
      return true
    }
    const toward = scale(offset, 1 / distance)
    const turned = speed > 1 ? turnToward(heading, toward, tuning.homing * TICK) : toward
    state.motion.velocity = scale(turned, Math.min(tuning.returnSpeed, Math.max(speed, 3) + tuning.returnSpeed * 2.2 * TICK))
  }
  state.facing = unit(state.motion.velocity)
  glide(entity, state)
  if (world.prediction) return false
  const form = state.form === undefined ? undefined : world.entities.get(state.form, transform)
  if (!form) {
    recall(entity, state)
    return true
  }
  form.position = { ...state.pose.position }
  const life = world.entities.get(state.form!, lifetime)
  if (life) life.until = tick + formTail
  const vortex = world.entities.get(state.form!, radialForce)?.vortex
  if (vortex) vortex.velocity = { ...state.motion.velocity }
  carryLoot(entity, state, tuning)
  if (tuning.damage > 0 && (tick - (state.castAt ?? tick)) % Math.max(1, ticks(tuning.rehit)) === 0) grind(entity, state, tuning)
  return false
}

/** Inside the funnel: the offset from its axis, or nothing outside it. */
function inFunnel(tuning: Pick<VortexTuning, 'radius' | 'below' | 'above'>, center: Vec3, point: Vec3) {
  const offset = minus(point, center)
  if (offset.y < -tuning.below || offset.y > tuning.above || length(flat(offset)) >= tuning.radius) return undefined
  return offset
}

/** Loose patches in the funnel swirl up its middle and ride it home; only the thrower can catch them on the way. */
function carryLoot(entity: Pilot, state: DroneState, tuning: VortexTuning) {
  const { world } = entity
  const center = state.pose.position
  for (const [, bat, pose] of world.entities.query(bladeBat, transform)) {
    const offset = inFunnel(tuning, center, pose.position)
    if (!offset) continue
    const across = flat(offset)
    const r = length(across)
    const outward = r > cut ? scale(across, 1 / r) : vec(1, 0, 0)
    const tangent = vec(-outward.z, 0, outward.x)
    const climb = Math.max(-1, Math.min(1, (tuning.above * 0.5 - offset.y) / 1.5)) * tuning.lift
    bat.batted(entity.id, plus(plus(state.motion.velocity, scale(tangent, tuning.swirl * 0.5)),
      plus(scale(outward, -r * 4), vec(0, climb))))
  }
}

/** Everything caught in the funnel takes a little damage on the beat. */
function grind(entity: Pilot, state: DroneState, tuning: VortexTuning) {
  for (const target of combatTargets(entity)) {
    if (isDead(target.vitals) || target.id === droneId(entity.id) || !canAffect(entity, target)) continue
    const point = areaTargetPoint(target, state.pose.position)
    if (!inFunnel(tuning, state.pose.position, point)) continue
    applyDamage(entity.world, { source: entity.id, target: target.id, point, amount: tuning.damage, ability: state.ability, delivery: 'ability' })
  }
}

/**
 * Guided flight cruises forwards and accelerates while forward is held. The turn tightens at cruise speed.
 * A knock can change the heading. Terrain, a visible hostile and timeout can all end the flight.
 */
function fly(entity: Pilot, state: DroneState, tuning: GuidedTuning, forwardHeld: boolean) {
  const { world } = entity
  const aim = directionOf(entity.look.aim.yaw, entity.look.aim.pitch)
  const speed = length(state.motion.velocity)
  const heading = speed > cut ? scale(state.motion.velocity, 1 / speed) : aim
  const speedFraction = clamp((speed - tuning.cruiseSpeed) / (tuning.topSpeed - tuning.cruiseSpeed), 0, 1)
  const turnRate = tuning.turnRate + (tuning.boostTurnRate - tuning.turnRate) * speedFraction
  // At exactly opposite aim, choose a horizontal turn so the heading can leave the antipode.
  const target = dot(heading, aim) < -0.99999 ? unit(vec(-heading.z, 0, heading.x)) : aim
  const turned = turnToward(heading, target, turnRate * TICK)
  const targetSpeed = forwardHeld ? tuning.topSpeed : tuning.cruiseSpeed
  const next = speed + clamp(targetSpeed - speed, -tuning.deceleration * TICK, tuning.acceleration * TICK)
  state.motion.velocity = scale(turned, next)
  state.facing = turned
  const normal = glide(entity, state)
  const { position } = state.pose
  const outside = position.y < fallDeathOf(world.terrain) || world.map && !world.map.contains(position)
  if (normal || outside || nearHostile(entity, position, tuning.trigger)) {
    pop(entity, state, tuning, normal)
    return true
  }
  return false
}

function nearHostile(entity: Pilot, point: Vec3, reach: number) {
  for (const target of combatTargets(entity)) {
    if (isDead(target.vitals) || target.id === droneId(entity.id) || !canAffect(entity, target)) continue
    const contact = areaTargetPoint(target, point)
    if (length(minus(contact, point)) <= reach && hasClearPath(entity.world.terrain, point, contact)) return true
  }
  return false
}

/** The Wild Goose goes off where it is. The gunbot, singed, flies home from the blast. */
function pop(entity: Pilot, state: DroneState, tuning: GuidedTuning, normal?: Vec3) {
  const { world } = entity
  const point = { ...state.pose.position }
  abilityCue(entity, state.ability!, 'impact', point, { radius: tuning.blast.radius, to: plus(point, state.facing) })
  if (!world.prediction) detonate(world, entity.id, { kind: 'actor', source: entity.id }, point, tuning.blast, undefined, normal, undefined, { ability: state.ability })
  state.motion.velocity = vec()
  recall(entity, state)
}

/**
 * Boombox: a cone of noise along the aim. Bodies in it are launched away, pilots in it are hurt and shaken loose of
 * patches (the match's launch spill), and loose patches are blown off. `loudness` scales range and push.
 */
function shout(entity: Pilot, ability: Ability, tuning: ShoutTuning, loudness: number, aim: Vec3) {
  const { world } = entity
  const origin = chestPoint(entity.movement)
  const range = tuning.range * loudness
  abilityCue(entity, ability, 'cast', origin, { to: plus(origin, scale(aim, range)), radius: range, duration: loudness })
  if (world.prediction) return
  const within = (point: Vec3) => {
    const offset = minus(point, origin)
    const distance = length(offset)
    if (distance > range || distance > cut && Math.acos(Math.max(-1, Math.min(1, dot(offset, aim) / distance))) > tuning.halfAngle) return undefined
    return { offset, distance }
  }
  const push = (distance: number) => tuning.impulse * loudness * (1 - (1 - tuning.edge) * distance / range)
  const along = (offset: Vec3) => unit(plus(unit(plus(scale(aim, 2), unit(offset))), vec(0, tuning.lift)))
  const own = droneId(entity.id)
  spatialImpulse(world, entity.id, origin, (point, _offset, id) => {
    const contact = id === own ? undefined : within(point)
    return contact && scale(along(contact.offset), push(contact.distance))
  })
  for (const target of combatTargets(entity)) {
    if (isDead(target.vitals) || target.id === own || !canAffect(entity, target)) continue
    const point = areaTargetPoint(target, origin)
    const contact = within(point)
    if (!contact || !hasClearPath(world.terrain, origin, point)) continue
    applyDamage(world, { source: entity.id, target: target.id, point, direction: along(contact.offset),
      amount: tuning.damage * loudness, ability, delivery: 'ability' })
    if (world.entities.get(target.id, operatorMotor)) world.policy.knocked?.(entity.id, target.id, 'launch', along(contact.offset))
  }
  for (const [, bat, pose] of world.entities.query(bladeBat, transform)) {
    const contact = within(pose.position)
    if (contact && hasClearPath(world.terrain, origin, pose.position)) {
      bat.batted(entity.id, scale(along(contact.offset), tuning.scatter * loudness))
    }
  }
}

/** A single wide ray, resolved at the end of the tell. Query targets before applying any hit. */
function fireRailgun(entity: Pilot, state: DroneState, tuning: typeof pilotAbilities.railgun) {
  const { world } = entity
  const origin = { ...state.pose.position }
  const direction = state.facing
  let reach: number = tuning.range
  const terrain = sweepStage(world.terrain, origin, direction, new RAPIER.Ball(0.08), reach)
  if (terrain) reach = Math.max(0, terrain.time_of_impact)
  const end = plus(origin, scale(direction, reach))
  abilityCue(entity, 'railgun', 'fire', origin, { to: end, radius: tuning.radius })
  if (!world.prediction) {
    const targets = combatTargets(entity).flatMap(target => {
      if (isDead(target.vitals) || target.id === droneId(entity.id) || !canAffect(entity, target)) return []
      const point = areaTargetPoint(target, origin)
      const offset = minus(point, origin)
      const distance = dot(offset, direction)
      if (distance < 0 || distance > reach || length(minus(offset, scale(direction, distance))) > tuning.radius + 0.8) return []
      if (!hasClearPath(world.terrain, origin, point)) return []
      return [{ target, point, distance }]
    }).sort((a, b) => a.distance - b.distance || a.target.id.localeCompare(b.target.id))
    for (const { target, point } of targets) {
      applyDamage(world, { source: entity.id, target: target.id, point, direction, amount: tuning.damage, ability: state.ability, delivery: 'ability' })
      if (!isDead(target.vitals)) impulseBody(world, target.id, { vector: scale(direction, tuning.impulse), strong: true,
        cause: { kind: 'actor', source: entity.id } })
      abilityCue(entity, 'railgun', 'impact', point, { to: plus(point, scale(direction, 4)), radius: tuning.radius })
    }
  }
  impulseBody(world, entity.id, { vector: scale(direction, -tuning.recoil), strong: false,
    cause: { kind: 'actor', source: entity.id } })
}

function dock(entity: Pilot, state: DroneState) {
  clearForm(entity.world, state)
  state.phase = 'docked'
  state.motion.velocity = vec()
  state.pose.position = dockedMuzzle(entity)
  emitCombat(entity, { type: 'drone', phase: 'dock', source: entity.id, point: state.pose.position, ability: state.ability })
  state.ability = state.castAt = state.struck = undefined
}

function destroyDrone(entity: Pilot, state: DroneState) {
  const { world } = entity
  const at = { ...state.pose.position }
  const ability = state.ability
  clearForm(world, state)
  Object.assign(state, { phase: 'rebooting', ability: undefined, castAt: undefined, struck: undefined,
    rebootAt: world.tick + ticks(droneTuning.reboot) })
  state.motion.velocity = vec()
  emitCombat(entity, { type: 'drone', phase: 'destroyed', source: entity.id, point: at, ability })
}

/** Drone state for snapshots. The pose, motion and vitals objects stay owned by the drone entity. */
export function snapshotDrone(state: DroneState): DroneState {
  return structuredClone(state)
}

export function restoreDrone(entity: Pilot, snapshot: DroneState | undefined) {
  const state = droneOf(entity)
  if (!state) return
  const copy = structuredClone(snapshot ?? freshDrone(dockedMuzzle(entity)))
  const { pose, motion, vitals } = state
  for (const key of ['ability', 'castAt', 'form', 'struck'] as const) delete state[key]
  Object.assign(state, copy, { pose, motion, vitals })
  state.pose.position = copy.pose.position
  state.motion.velocity = copy.motion.velocity
  Object.assign(state.vitals, copy.vitals)
}
