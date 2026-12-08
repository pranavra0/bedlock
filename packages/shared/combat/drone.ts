import RAPIER from '@dimforge/rapier3d-compat'
import { component, type Entity } from '../ecs/world'
import { dot, flat, length, minus, plus, reject, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import { canPlace, cut, hasClearPath, stageSurface, sweepStage } from '../physics/stage'
import { baseModule, droneModules, droneTuning, sentryFlight, type ModuleId } from '../../content/drone/modules'
import { pilotAbilities } from '../../content/abilities/pilot'
import { aimPose, facingOf } from './aim'
import type { Pilot } from './combatant'
import { contactSphere, guidanceTarget, health, hurtbox, lifetime, motionController, operatorMotor, ownership,
  transform, type Motion, type Transform } from './components'
import { abilityCue, emitCombat } from './events'
import { droneMuzzle } from './pilot'
import { createVitals, isDead, resetVitals, ticks, type Vitals } from './rules'
import { addBody, redirectContact, redirectedVelocity, spatialImpulse, spawnForceField, spawnRedirectSurface, spawnReflectSurface,
  sumImpulses, takeForce, swordResponse, useRedirect } from './spatial'
import { launchFlight } from './projectiles'
import { combatTargets, areaContact, type PropTarget } from './hitboxes'
import { applyDamage } from './damage'
import { flight } from './flight-components'
import { tether } from './effects'
import { releaseGrapple } from './grapple'
import type { CombatWorld } from './world'

/**
 * `docked` rides the shoulder and fires the module's weapon. `deploying` flies to the aim point,
 * `deployed` holds the module's deployed form, `recalling` flies home and `rebooting` waits after destruction.
 */
export type DronePhase = 'docked' | 'deploying' | 'deployed' | 'recalling' | 'rebooting'

export interface HeldModule { module: ModuleId; charge: number }

export interface DroneState {
  phase: DronePhase
  module: ModuleId
  /** Shared by docked fire and the deployed form. At zero the module burns out to the base module. */
  charge: number
  pose: Transform
  motion: Motion
  vitals: Vitals
  /** The deploy direction. Mirrors face it and tripwires fire down it. */
  facing: Vec3
  destination?: Vec3
  /** The terrain normal at the deploy point, when it stopped on a surface. */
  normal?: Vec3
  /** Loose chips collected while away. They are delivered on docking. */
  chips: number
  /** A loose module collected while away. It is mounted on docking. */
  carried?: HeldModule
  rebootAt: number
  /** The next tick a sentry, mine or tripwire can fire. */
  armedAt: number
  /** The deployed form's spatial entity or flight. */
  form?: Entity
}

/** The drone state lives on its pilot. The drone entity shares its pose, motion and vitals. */
export const droneControl = component<DroneState>('drone control')
/** Marks a drone entity with its pilot. */
export const droneOwner = component<Entity>('drone owner')
/** Bodies that a grapple can latch onto. The anchor follows the body. */
export const grappleAnchor = component<{ radius: number; active: () => boolean }>('grapple anchor')

export const droneId = (owner: Entity) => 'drone-' + owner

const droneShape = new RAPIER.Ball(droneTuning.radius)
/** A deployed form outlives its last refresh by this many ticks, so a lost drone can't leave one behind. */
const formTail = 30

export function freshDrone(position: Vec3): DroneState {
  return { phase: 'docked', module: baseModule, charge: droneTuning.charge, pose: { position: { ...position } },
    motion: { velocity: vec() }, vitals: createVitals(droneTuning.health), facing: vec(0, 0, -1), chips: 0,
    rebootAt: 0, armedAt: 0 }
}

export const droneOf = ({ world, id }: Pick<Pilot, 'world' | 'id'>) => world.entities.get(id, droneControl)

/** Away from the shoulder and physical: it can be shot, batted, pulled and grappled. */
export function droneActive(state: DroneState) {
  return state.phase === 'deploying' || state.phase === 'deployed' || state.phase === 'recalling'
}

export function dockedMuzzle(entity: Pilot) {
  const m = entity.movement
  return droneMuzzle(m.position, m.height, facingOf(entity.look.aim.yaw))
}

function ridingBall(state: DroneState) {
  return state.phase === 'deployed' && state.form !== undefined && droneModules[state.module].deployed.kind === 'ball'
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
      const push = sumImpulses(contributions)
      state.motion.velocity = plus(state.motion.velocity, scale(push, 1 / droneTuning.mass))
      if (length(push) >= droneTuning.tetherBreak) releaseAnchoredTethers(world, id)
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
  world.entities.set(id, grappleAnchor, { radius: droneTuning.radius, active: () => droneActive(state) })
  return state
}

export function removeDrone(world: CombatWorld, owner: Entity) {
  const state = world.entities.get(owner, droneControl)
  if (state) clearForm(world, state)
  world.entities.remove(owner, droneControl)
  world.entities.destroy(droneId(owner))
}

function releaseAnchoredTethers(world: CombatWorld, anchor: Entity) {
  for (const [id, cable] of world.entities.query(tether)) {
    if (cable.anchor !== anchor) continue
    const pilot = world.entities.get(id, operatorMotor)
    if (pilot) releaseGrapple(pilot)
  }
}

function clearForm(world: CombatWorld, state: DroneState) {
  if (state.form !== undefined && !world.prediction) world.entities.destroy(state.form)
  state.form = undefined
}

/** Returns the drone to the shoulder with the base module. Optionally drops what it holds. */
export function resetDrone(entity: Pilot, drop: boolean) {
  const { world } = entity
  const state = droneOf(entity)
  if (!state) return
  if (drop && !world.prediction) {
    const modules = [state.module !== baseModule && state.charge > 0 ? { module: state.module, charge: state.charge } : undefined,
      state.carried].filter(held => held !== undefined)
    const at = droneActive(state) ? state.pose.position : entity.movement.position
    if (state.chips || modules.length) world.policy.droneSpill?.(entity.id, at, state.chips, modules)
  }
  clearForm(world, state)
  releaseAnchoredTethers(world, droneId(entity.id))
  Object.assign(state, { phase: 'docked', module: baseModule, charge: droneTuning.charge, chips: 0, carried: undefined,
    destination: undefined, normal: undefined, rebootAt: 0, armedAt: 0 })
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
}

/** E sends the drone to the aim point. E again recalls it. */
export function commandDrone(entity: Pilot, pressed: boolean | undefined) {
  const state = droneOf(entity)
  if (!pressed || !state || entity.role !== 'pilot' || isDead(entity.vitals)) return
  const { tick } = entity.world
  if (state.phase === 'deploying' || state.phase === 'deployed') {
    recall(entity, state)
    return
  }
  if (state.phase !== 'docked' || tick < entity.defense.attackLockUntil) return
  const m = entity.movement
  const { origin, direction } = aimPose(entity.look.aimRig, m, m.position, entity.look.aim, 0)
  const ball = droneModules[state.module].deployed.kind === 'ball'
  if (ball && !ballPlacement(entity, direction)) {
    entity.abilities.rejection = { reason: 'Blocked by cover', at: tick }
    return
  }
  const from = dockedMuzzle(entity)
  const reach = droneTuning.range + length(minus(origin, from))
  const hit = stageSurface(entity.world.terrain, origin, direction, reach)
  let destination = plus(origin, scale(direction, hit?.timeOfImpact ?? reach))
  if (hit) destination = plus(destination, scale(hit.normal, droneTuning.radius * 1.3))
  const offset = minus(destination, from)
  if (length(offset) > droneTuning.range) destination = plus(from, scale(unit(offset), droneTuning.range))
  state.destination = destination
  state.normal = hit?.normal
  state.facing = direction
  state.pose.position = from
  state.phase = 'deploying'
  state.motion.velocity = scale(unit(minus(destination, from)), droneTuning.travelSpeed)
  emitCombat(entity, { type: 'drone', phase: 'deploy', source: entity.id, point: from, module: state.module })
  if (ball) arrive(entity, state)
}

function recall(entity: Pilot, state: DroneState) {
  clearForm(entity.world, state)
  state.phase = 'recalling'
  state.destination = undefined
  emitCombat(entity, { type: 'drone', phase: 'recall', source: entity.id, point: state.pose.position, module: state.module })
}

/** Spends module charge on a docked shot. Burns the module out at zero. */
export function spendCharge(entity: Pilot, cost: number) {
  const state = droneOf(entity)
  if (!state || !cost || state.module === baseModule) return
  state.charge -= cost
  if (state.charge <= 0) burnOut(entity, state)
}

function burnOut(entity: Pilot, state: DroneState) {
  const spent = state.module
  state.module = baseModule
  state.charge = droneTuning.charge
  emitCombat(entity, { type: 'drone', phase: 'burnout', source: entity.id, point: state.pose.position, module: spent })
  if (state.phase === 'deployed') {
    clearForm(entity.world, state)
    installForm(entity, state)
  }
}

/** Mounts a module on the drone, dropping the old one if it still has charge. */
export function mountModule(entity: Pilot, held: HeldModule) {
  const state = droneOf(entity)
  if (!state) return
  if (state.module !== baseModule && state.charge > 0 && !entity.world.prediction) {
    entity.world.policy.droneSpill?.(entity.id, entity.movement.position, 0, [{ module: state.module, charge: state.charge }])
  }
  state.module = held.module
  state.charge = held.charge
}

function arrive(entity: Pilot, state: DroneState) {
  state.phase = 'deployed'
  state.motion.velocity = vec()
  state.armedAt = entity.world.tick + ticks(0.25)
  installForm(entity, state)
}

function installForm(entity: Pilot, state: DroneState) {
  const { world } = entity
  if (world.prediction) return
  const form = droneModules[state.module].deployed
  const point = state.pose.position
  const until = world.tick + formTail
  const key = 'drone'
  const flatFacing = length(flat(state.facing)) > cut ? unit(flat(state.facing)) : facingOf(entity.look.aim.yaw)
  switch (form.kind) {
    case 'field': {
      const field = pilotAbilities[form.ability]
      state.form = spawnForceField(world, entity.id, point, until, { radius: field.radius, strength: field.strength, cue: form.ability }, key)
      break
    }
    case 'pad': {
      const pad = pilotAbilities[form.ability]
      const normal = state.normal && state.normal.y > -0.2 ? state.normal : vec(0, 1, 0)
      const tangent = reject(flatFacing, normal)
      const exit = unit(plus(plus(normal, scale(length(tangent) > cut ? unit(tangent) : vec(), 0.48)), vec(0, 0.58)))
      state.form = spawnRedirectSurface(world, entity.id, point, until, { direction: exit, normal, radius: pad.radius,
        speed: pad.speed, reuse: ticks(pad.reuse), cue: form.ability }, key)
      break
    }
    case 'mirror':
      state.form = spawnReflectSurface(world, entity.id, formPoint(state), until, { direction: flatFacing, radius: form.radius, cue: form.cue }, key)
      break
    case 'ball': {
      const placed = ballPlacement(entity, state.facing)
      if (!placed) {
        state.form = undefined
        break
      }
      state.form = launchFlight(entity, placed.point, placed.direction, pilotAbilities[form.ability], { kind: 'ability', ability: form.ability })
      abilityCue(entity, form.ability, 'cast', placed.point)
      break
    }
    default:
      state.form = undefined
  }
  if (state.form !== undefined && form.kind !== 'ball') abilityCue(entity, formCue(state.module), 'cast', point, { radius: 'radius' in form ? form.radius : undefined })
}

function formCue(module: ModuleId) {
  const form = droneModules[module].deployed
  return 'ability' in form ? form.ability : form.kind === 'mirror' ? form.cue : 'kickback'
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
    if (state.phase !== 'docked' && state.phase !== 'rebooting') resetDrone(entity, false)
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
    emitCombat(entity, { type: 'drone', phase: 'reboot', source: entity.id, point: dockedMuzzle(entity), module: state.module })
  }
  if (state.phase === 'docked' || state.phase === 'rebooting') {
    state.pose.position = dockedMuzzle(entity)
    state.motion.velocity = vec()
    takeForce(world, droneId(entity.id))
    return
  }
  const module = droneModules[state.module]
  if ((state.phase === 'deploying' || state.phase === 'deployed') && module.deployDrain) {
    state.charge -= module.deployDrain * TICK
    if (state.charge <= 0) burnOut(entity, state)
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
  const pull = takeForce(world, droneId(entity.id))
  if (pull) state.motion.velocity = plus(state.motion.velocity, pull)
  const ball = state.form !== undefined && droneModules[state.module].deployed.kind === 'ball'
  if (ball) {
    const pose = world.entities.get(state.form!, transform)
    if (pose && world.entities.get(state.form!, flight)) state.pose.position = { ...pose.position }
    else if (!world.prediction) state.form = undefined
    return
  }
  state.motion.velocity = scale(state.motion.velocity, Math.exp(-droneTuning.drag * TICK))
  const speed = length(state.motion.velocity)
  if (speed > cut) {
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
  if (world.prediction) return
  const form = state.form === undefined ? undefined : world.entities.get(state.form, transform)
  if (form) {
    form.position = formPoint(state)
    const life = world.entities.get(state.form!, lifetime)
    if (life) life.until = world.tick + formTail
  } else if (state.form !== undefined) state.form = undefined
  runForm(entity, state)
}

function dock(entity: Pilot, state: DroneState) {
  const { world } = entity
  state.phase = 'docked'
  state.motion.velocity = vec()
  state.pose.position = dockedMuzzle(entity)
  const { chips, carried } = state
  state.chips = 0
  state.carried = undefined
  if (carried) mountModule(entity, carried)
  if (chips && !world.prediction) world.policy.droneDocked?.(entity.id, chips)
  emitCombat(entity, { type: 'drone', phase: 'dock', source: entity.id, point: state.pose.position, module: state.module,
    ...(chips && { chips }) })
}

function destroyDrone(entity: Pilot, state: DroneState) {
  const { world } = entity
  const at = { ...state.pose.position }
  const destroyed = state.module
  if (!world.prediction) {
    const modules = [state.module !== baseModule && state.charge > 0 ? { module: state.module, charge: state.charge } : undefined,
      state.carried].filter(held => held !== undefined)
    if (state.chips || modules.length) world.policy.droneSpill?.(entity.id, at, state.chips, modules)
  }
  clearForm(world, state)
  releaseAnchoredTethers(world, droneId(entity.id))
  Object.assign(state, { phase: 'rebooting', module: baseModule, charge: droneTuning.charge, chips: 0, carried: undefined,
    destination: undefined, normal: undefined, rebootAt: world.tick + ticks(droneTuning.reboot) })
  state.motion.velocity = vec()
  emitCombat(entity, { type: 'drone', phase: 'destroyed', source: entity.id, point: at, module: destroyed })
}

/** Enemy pilot chests visible from the drone, nearest first. */
function visibleEnemies(entity: Pilot, from: Vec3, range: number) {
  const { entities, tick, policy, terrain } = entity.world
  return entities.query(guidanceTarget, operatorMotor).flatMap(([id, aim]) => {
    if (id === entity.id || !aim.eligible(tick) || !policy.allowsDamage(entity.id, id)) return []
    const point = aim.point()
    const distance = length(minus(point, from))
    return distance <= range && hasClearPath(terrain, from, point) ? [{ id, point, distance }] : []
  }).sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id))
}

/** A mirror is held just in front of the drone, so a shot meets the plane before the drone's body. */
function formPoint(state: DroneState) {
  const form = droneModules[state.module].deployed
  if (form.kind !== 'mirror' || length(flat(state.facing)) <= cut) return { ...state.pose.position }
  return plus(state.pose.position, scale(unit(flat(state.facing)), droneTuning.radius + 0.2))
}

function runForm(entity: Pilot, state: DroneState) {
  const { world } = entity
  const { tick } = world
  if (tick < state.armedAt) return
  const form = droneModules[state.module].deployed
  const from = state.pose.position
  switch (form.kind) {
    case 'sentry': {
      const target = visibleEnemies(entity, from, form.range)[0]
      if (!target) return
      const direction = unit(minus(target.point, from))
      launchFlight(entity, plus(from, scale(direction, droneTuning.radius + 0.1)), direction, sentryFlight, { kind: 'launcher', model: 'bolt' })
      emitCombat(entity, { type: 'shot', from, to: plus(from, scale(direction, 0.7)), source: entity.id, surface: false, weapon: 'pistol' })
      state.armedAt = tick + ticks(1 / form.rate)
      return
    }
    case 'mine': {
      const target = visibleEnemies(entity, from, form.trigger)[0]
      if (!target) return
      const direction = unit(minus(target.point, from))
      abilityCue(entity, 'kickback', 'cast', from, { radius: form.trigger, to: plus(from, scale(direction, form.trigger)) })
      for (const victim of combatTargets(entity)) {
        if (victim.kind !== 'pilot') continue
        const contact = areaContact(world, entity.id, victim, from, form.trigger)
        if (!contact || dot(unit(contact.offset), direction) < Math.cos(form.halfAngle)) continue
        applyDamage(world, { source: entity.id, target: victim.id, amount: form.damage, delivery: 'ability', direction })
      }
      spatialImpulse(world, entity.id, from, (_center, offset, id) => {
        if (id === droneId(entity.id) || length(offset) > form.trigger || dot(unit(offset), direction) < Math.cos(form.halfAngle)) return
        return scale(unit(plus(unit(flat(offset)), vec(0, 0.36))), form.strength)
      }, center => abilityCue(entity, 'kickback', 'impact', center))
      state.armedAt = tick + ticks(form.rearm)
      return
    }
    case 'tripwire': {
      const rail = pilotAbilities[form.ability]
      const lane = length(flat(state.facing)) > cut ? unit(flat(state.facing)) : facingOf(entity.look.aim.yaw)
      const crossing = visibleEnemies(entity, from, rail.range!).some(({ point }) => {
        const along = dot(minus(point, from), lane)
        return along > 0 && length(minus(minus(point, from), scale(lane, along))) <= rail.radius + 0.45
      })
      if (!crossing) return
      launchFlight(entity, plus(from, scale(lane, droneTuning.radius + 0.1)), lane, rail, { kind: 'ability', ability: form.ability })
      abilityCue(entity, form.ability, 'cast', from, { to: plus(from, scale(lane, 0.7)) })
      state.armedAt = tick + ticks(form.rearm)
      spendDeployed(entity, state, 15)
      return
    }
    default:
  }
}

function spendDeployed(entity: Pilot, state: DroneState, cost: number) {
  state.charge -= cost
  if (state.charge <= 0) burnOut(entity, state)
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
