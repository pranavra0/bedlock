import RAPIER from '@dimforge/rapier3d-compat'
import { component, type Entity } from '../ecs/world'
import { flat, length, minus, plus, reject, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import { canPlace, cut, hasClearPath, stageSurface, sweepStage } from '../physics/stage'
import { droneTuning } from '../../content/drone/gunbot'
import { pilotAbilities, type Ability } from '../../content/abilities/pilot'
import { aimPose, facingOf } from './aim'
import type { Pilot } from './combatant'
import { contactSphere, health, hurtbox, lifetime, motionController, ownership, transform, type Motion, type Transform } from './components'
import { abilityCue, emitCombat } from './events'
import { droneMuzzle } from './pilot'
import { createVitals, isDead, resetVitals, ticks, type Vitals } from './rules'
import { addBody, redirectContact, redirectedVelocity, spawnForceField, spawnRedirectSurface, sumImpulses, takeForce,
  swordResponse, useRedirect } from './spatial'
import { launchFlight } from './projectiles'
import type { PropTarget } from './hitboxes'
import type { ProjectileAbility } from './abilities'
import { flight } from './flight-components'
import { activationBlocked, actsOnPilot, performingAbility, planPilotAbility } from './casting'
import type { CombatWorld } from './world'
import { operatorMotor } from './components'

/**
 * `docked` rides the shoulder and fires the selected weapon. `deploying` flies to the aim point, `deployed` performs
 * the ability, `recalling` flies home and `rebooting` waits after destruction. The pilot can only fire while docked.
 */
export type DronePhase = 'docked' | 'deploying' | 'deployed' | 'recalling' | 'rebooting'

export interface DroneState {
  phase: DronePhase
  /** The ability the gunbot left to perform. Replacing the equipped ability doesn't change it. */
  ability?: Ability
  pose: Transform
  motion: Motion
  vitals: Vitals
  /** The deploy direction. Pads tilt along it. */
  facing: Vec3
  destination?: Vec3
  /** The terrain normal at the deploy point, when it stopped on a surface. */
  normal?: Vec3
  rebootAt: number
  /** The tick the gunbot heads home on its own. */
  recallAt: number
  /** The deployed form's spatial entity or flight. */
  form?: Entity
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

/** Away from the shoulder and physical: it can be shot, batted and pulled. */
export function droneActive(state: DroneState) {
  return state.phase === 'deploying' || state.phase === 'deployed' || state.phase === 'recalling'
}

export function dockedMuzzle(entity: Pilot) {
  const m = entity.movement
  return droneMuzzle(m.position, m.height, facingOf(entity.look.aim.yaw))
}

function ridingBall(state: DroneState) {
  return state.phase === 'deployed' && state.form !== undefined && state.ability !== undefined
    && pilotAbilities[state.ability].kind === 'projectile'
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
    available: () => droneActive(state) && !ridingBall(state),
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
    protectedUntil: () => droneActive(state) ? 0 : Infinity,
    parts: () => droneActive(state) ? [{ shape: droneShape, center: vec() }] : [] })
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
  Object.assign(state, { phase: 'docked', ability: undefined, destination: undefined, normal: undefined, rebootAt: 0, recallAt: 0 })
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

/** E sends the docked gunbot to perform the equipped ability. E again recalls it early. */
export function commandDrone(entity: Pilot, pressed: boolean | undefined) {
  const state = droneOf(entity)
  if (!pressed || !state || entity.role !== 'pilot' || isDead(entity.vitals)) return
  const { tick } = entity.world
  if (state.phase === 'deploying' || state.phase === 'deployed') {
    recall(entity, state)
    return
  }
  const abilities = entity.abilities
  const ability = abilities.equipped
  const reject = (reason: NonNullable<typeof abilities.rejection>['reason']) => {
    abilities.stats.rejected++
    abilities.rejection = { reason, at: tick }
  }
  if (state.phase !== 'docked') return reject('Gunbot away')
  if (!ability) return reject('No ability')
  abilities.stats.attempts++
  const from = dockedMuzzle(entity)
  const m = entity.movement
  const { origin, direction } = aimPose(entity.look.aimRig, m, m.position, entity.look.aim, 0)
  if (actsOnPilot(ability)) {
    const plan = planPilotAbility(entity, ability)
    if (plan.reason) return reject(plan.reason)
    plan.apply()
    Object.assign(state, { ability, phase: 'deployed', facing: direction, destination: undefined, normal: undefined,
      recallAt: tick + ticks(droneTuning.linger) })
    state.pose.position = from
    state.motion.velocity = vec()
  } else {
    const blocked = activationBlocked(entity, false)
      ?? (pilotAbilities[ability].kind === 'projectile' && !ballPlacement(entity, direction) ? 'Blocked by cover' : undefined)
    if (blocked) return reject(blocked)
    const reach = droneTuning.range + length(minus(origin, from))
    const hit = stageSurface(entity.world.terrain, origin, direction, reach)
    let destination = plus(origin, scale(direction, hit?.timeOfImpact ?? reach))
    if (hit) destination = plus(destination, scale(hit.normal, droneTuning.radius * 1.3))
    const offset = minus(destination, from)
    if (length(offset) > droneTuning.range) destination = plus(from, scale(unit(offset), droneTuning.range))
    Object.assign(state, { ability, phase: 'deploying', destination, normal: hit?.normal, facing: direction })
    state.pose.position = from
    state.motion.velocity = scale(unit(minus(destination, from)), droneTuning.travelSpeed)
  }
  abilities.rejection = undefined
  abilities.stats.casts[ability] = (abilities.stats.casts[ability] ?? 0) + 1
  emitCombat(entity, { type: 'drone', phase: 'deploy', source: entity.id, point: from, ability })
  if (pilotAbilities[ability].kind === 'projectile') arrive(entity, state)
}

function recall(entity: Pilot, state: DroneState) {
  clearForm(entity.world, state)
  state.phase = 'recalling'
  state.destination = undefined
  emitCombat(entity, { type: 'drone', phase: 'recall', source: entity.id, point: state.pose.position, ability: state.ability })
}

function arrive(entity: Pilot, state: DroneState) {
  state.phase = 'deployed'
  state.motion.velocity = vec()
  const ability = state.ability!
  const definition = pilotAbilities[ability]
  state.recallAt = entity.world.tick + ticks('duration' in definition ? definition.duration ?? 0 : 0)
  installForm(entity, state, ability)
}

function installForm(entity: Pilot, state: DroneState, ability: Ability) {
  const { world } = entity
  if (world.prediction) return
  const definition = pilotAbilities[ability]
  const point = state.pose.position
  const until = world.tick + formTail
  const key = 'drone'
  const flatFacing = length(flat(state.facing)) > cut ? unit(flat(state.facing)) : facingOf(entity.look.aim.yaw)
  switch (definition.kind) {
    case 'field':
      state.form = spawnForceField(world, entity.id, point, until, { radius: definition.radius, strength: definition.strength, cue: ability }, key)
      abilityCue(entity, ability, 'cast', point, { radius: definition.radius })
      break
    case 'pad': {
      const normal = state.normal && state.normal.y > -0.2 ? state.normal : vec(0, 1, 0)
      const tangent = reject(flatFacing, normal)
      const exit = unit(plus(plus(normal, scale(length(tangent) > cut ? unit(tangent) : vec(), 0.48)), vec(0, 0.58)))
      state.form = spawnRedirectSurface(world, entity.id, point, until, { direction: exit, normal, radius: definition.radius,
        speed: definition.speed, reuse: ticks(definition.reuse), cue: ability }, key)
      abilityCue(entity, ability, 'cast', point, { radius: definition.radius })
      break
    }
    case 'projectile': {
      const placed = ballPlacement(entity, state.facing)
      if (!placed) break
      state.form = launchFlight(entity, placed.point, placed.direction, definition, { kind: 'ability', ability: ability as ProjectileAbility })
      abilityCue(entity, ability, 'cast', placed.point)
      break
    }
    default:
  }
}

/** Moves every drone, runs deployed forms, docks returning drones and retires destroyed ones. */
export function advanceDrones(world: CombatWorld) {
  for (const [owner, state] of world.entities.query(droneControl)) {
    const pilot = world.entities.get(owner, operatorMotor)
    if (!pilot) continue
    advanceDrone(pilot, state)
  }
}

function advanceDrone(entity: Pilot, state: DroneState) {
  const { world } = entity
  const { tick } = world
  if (isDead(entity.vitals) || entity.role !== 'pilot') {
    if (state.phase !== 'docked' && state.phase !== 'rebooting') resetDrone(entity)
    state.pose.position = dockedMuzzle(entity)
    return
  }
  if (droneActive(state) && isDead(state.vitals)) {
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
  if (state.phase === 'deploying') travel(entity, state)
  else if (state.phase === 'recalling') returnHome(entity, state)
  else hover(entity, state)
}

function travel(entity: Pilot, state: DroneState) {
  const { world } = entity
  const destination = state.destination ?? state.pose.position
  const offset = minus(destination, state.pose.position)
  const distance = length(offset)
  const step = droneTuning.travelSpeed * TICK
  takeForce(world, droneId(entity.id))
  if (distance <= step) {
    state.pose.position = destination
    arrive(entity, state)
    return
  }
  const direction = unit(offset)
  const hit = sweepStage(world.terrain, state.pose.position, direction, droneShape, step)
  state.pose.position = plus(state.pose.position, scale(direction, hit ? Math.max(0, hit.time_of_impact - 0.02) : step))
  state.motion.velocity = scale(direction, droneTuning.travelSpeed)
  if (hit) {
    state.normal = hit.normal1
    arrive(entity, state)
  }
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

function hover(entity: Pilot, state: DroneState) {
  const { world } = entity
  const { tick } = world
  const pull = takeForce(world, droneId(entity.id))
  if (pull) state.motion.velocity = plus(state.motion.velocity, pull)
  const ability = state.ability
  // Wrong Way and Meteor hold the gunbot at the cast point until the pilot's move ends.
  if (ability && actsOnPilot(ability) && performingAbility(entity)) state.recallAt = tick + ticks(droneTuning.linger)
  if (ridingBall(state)) {
    const pose = world.entities.get(state.form!, transform)
    if (pose && world.entities.get(state.form!, flight)) state.pose.position = { ...pose.position }
    else if (!world.prediction) state.form = undefined
  } else {
    drift(entity, state)
    if (!world.prediction) {
      const form = state.form === undefined ? undefined : world.entities.get(state.form, transform)
      if (form) {
        form.position = { ...state.pose.position }
        const life = world.entities.get(state.form!, lifetime)
        if (life) life.until = tick + formTail
      } else state.form = undefined
    }
  }
  // A popped ball sends the gunbot home early on the server. Prediction follows the snapshot.
  const lost = !world.prediction && ability && !actsOnPilot(ability) && state.form === undefined
  if (tick >= state.recallAt || lost) recall(entity, state)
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
  // A batted drone takes pads like any other body, except the pad it is holding.
  const id = droneId(entity.id)
  const pad = redirectContact(world, id, state.pose.position, end, droneTuning.radius)
  if (pad && pad.id !== state.form) {
    state.pose.position = plus(state.pose.position, scale(minus(end, state.pose.position), pad.time))
    state.motion.velocity = redirectedVelocity(state.motion.velocity, pad.surface, droneTuning.mass)
    useRedirect(world, id, pad)
    abilityCue(entity, pad.surface.cue, 'bounce', state.pose.position, { to: plus(state.pose.position, scale(pad.surface.direction, 1.8)) })
  } else {
    state.pose.position = end
    if (hit) state.motion.velocity = reject(state.motion.velocity, hit.normal1)
  }
}

function dock(entity: Pilot, state: DroneState) {
  state.phase = 'docked'
  state.motion.velocity = vec()
  state.pose.position = dockedMuzzle(entity)
  emitCombat(entity, { type: 'drone', phase: 'dock', source: entity.id, point: state.pose.position, ability: state.ability })
  state.ability = undefined
}

function destroyDrone(entity: Pilot, state: DroneState) {
  const { world } = entity
  const at = { ...state.pose.position }
  const ability = state.ability
  clearForm(world, state)
  Object.assign(state, { phase: 'rebooting', ability: undefined, destination: undefined, normal: undefined,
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
  Object.assign(state, copy, { pose, motion, vitals })
  state.pose.position = copy.pose.position
  state.motion.velocity = copy.motion.velocity
  Object.assign(state.vitals, copy.vitals)
}
