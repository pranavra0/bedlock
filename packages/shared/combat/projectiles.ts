import { abilityCue, emitCombat } from './events'
import type RAPIER from '@dimforge/rapier3d-compat'
import { firmware } from '../../content/combat/modifications'
import { hasFirmware } from './modifications'
import { swordDeflection } from '../../content/combat/pilot'
import type { FlightDefinition } from '../../content/weapons/projectiles'
import type { LauncherProjectileModel } from '../../content/weapons/pilot'
import { compareEntities, type Entity } from '../ecs/world'
import { stressTerrain } from './fracture'
import { sweepStage, cut, hasClearPath } from '../physics/stage'
import { isDead, ticks } from './rules'
import { type Pilot } from './combatant'
import { TICK } from '../movement/tuning'
import { targetsIn, canDamage, type CombatTarget, sweepTarget, sweepTargetContact, strikeOrigin, bodyContacts, sphereShape } from './hitboxes'
import { plus, scale, type Vec3, dot, flat, minus, length, unit, vec } from '../movement/math'
import { mirrorBarrier } from './effects'
import { reflect, ballisticStep, bounce, flightTerrain } from './trajectory'
import type { ProjectileAbility } from './abilities'
import { applyDamage } from './damage'
import { detonate } from './impacts'
import { captureGuidanceTargets, guideFlight, stopGuidance } from './guidance'
import type { FlightCue } from './combat-input'
import { body, hurtbox, lifetime, motion, motionController, operatorMotor, ownership, sphere, transform, type ImpulseCause, type Motion, type Ownership, type Transform } from './components'
import { addBody, bodyContactPoint, impulseBody, swordResponse, redirectContact, redirectedVelocity, reflectSurface, replica, takeForce, useRedirect } from './spatial'
import {
  arcPath, contactLaunch, explosion, flight, flightContacts, piercing, restitution, terminalGuidance, trajectory,
  type Arc, type Collider, type Flight, type FlightStyle, type Trajectory,
} from './flight-components'
import type { CombatWorld } from './world'

export interface ProjectileFlight {
  id: Entity
  position: Vec3
  direction: Vec3
  distance: number
  model?: LauncherProjectileModel
  owner?: Entity
  reflections?: number
  velocity?: Vec3
  discontinuity?: Flight['discontinuity']
  until?: number
}

export type AbilityProjectile = ProjectileFlight & { ability: ProjectileAbility }

export function spawnFlight(world: CombatWorld, id: Entity, position: Vec3, direction: Vec3, definition: FlightDefinition,
  style: FlightStyle, owner: Ownership = {}, arc?: Arc) {
  const { radius, arenaBounded, reflectable, gravity, range, speed, fixedTrajectory, mass, duration, bounce, pierce, launch, blast } = definition
  const entities = world.entities
  entities.create(id)
  const pose = { position }
  const velocity = { velocity: scale(direction, speed) }
  if (!fixedTrajectory) addBody(world, id, pose, velocity, { mass })
  else {
    entities.set(id, transform, pose)
    entities.set(id, motion, velocity)
  }
  entities.set(id, ownership, owner)
  entities.set(id, motionController, 'flight')
  const state: Flight = { style, direction, distance: 0, ...(definition.reportFlight && { report: true }),
    ...(definition.detonateOnExpiry && { detonateOnExpiry: true }) }
  entities.set(id, flight, state)
  if (definition.swordDeflectable) entities.set(id, swordResponse, {})
  entities.set(id, sphere, { radius, arenaBounded, reflectable })
  entities.set(id, trajectory, { gravity, range, speed, fixedTrajectory })
  if (duration !== undefined) entities.set(id, lifetime, { until: world.tick + ticks(duration) })
  if (bounce) entities.set(id, restitution, { ...bounce })
  if (pierce) entities.set(id, piercing, pierce)
  if (launch) entities.set(id, contactLaunch, launch)
  if (blast) entities.set(id, explosion, blast)
  if (arc) entities.set(id, arcPath, arc)
  if (pierce || launch) entities.set(id, flightContacts, { struck: [] })
  if (definition.terminalGuidance) entities.set(id, terminalGuidance, {
    config: definition.terminalGuidance, launchTick: world.tick, acquisitionAvailable: true, turnSpent: 0,
  })
  if (state.report) emitFlightCue(world, id, state, owner, 'launch', position)
  return id
}

export function deflectFlight(world: CombatWorld, id: Entity, source: Entity, direction: Vec3, speedScale = 1) {
  const { entities } = world
  const state = entities.get(id, flight)
  const owner = entities.get(id, ownership)
  const pose = entities.get(id, transform)
  const speed = entities.get(id, motion)
  if (!state || !owner || !pose || !speed || (state.reflections ?? 0) >= swordDeflection.flightLimit) return false
  breakFlight(state, pose.position, true)
  stopGuidance(entities.get(id, terminalGuidance))
  entities.remove(id, arcPath)
  const contacts = entities.get(id, flightContacts)
  if (contacts) contacts.struck = []
  owner.credit = source
  state.reflections = (state.reflections ?? 0) + 1
  state.direction = direction
  const burst = Math.min(swordDeflection.maximumSpeed, Math.max(swordDeflection.minimumSpeed, length(speed.velocity) * speedScale))
  speed.velocity = scale(direction, burst)
  return true
}

function breakFlight(state: Flight, point: Vec3, deliberate = false) {
  if (state.report || deliberate) state.discontinuity = { index: (state.discontinuity?.index ?? 0) + 1, point, distance: state.distance }
}

export function launchFlight(pilot: Pilot, position: Vec3, direction: Vec3, definition: FlightDefinition, style: FlightStyle, arc?: Arc) {
  const sequence = style.kind === 'ability' ? ++pilot.abilities.projectileSequence : ++pilot.weaponControl.arsenal.projectileSequence
  const id = JSON.stringify(['flight', pilot.id, pilot.life.revision, style.kind, sequence])
  const world = pilot.world
  spawnFlight(world, id, position, direction, definition, style,
    { origin: pilot.id, credit: pilot.id, lifecycle: pilot.id }, arc)
  if (definition.firmwareRicochet && hasFirmware(pilot, 'ricochet')) {
    world.entities.get(id, flight)!.extraBounceUntil = world.tick + firmware.ricochet.maximumAgeTicks
  }
  return id
}

export function flightViews(world: CombatWorld, origin?: Entity) {
  return world.entities.query(flight, ownership, transform).flatMap(([id, state, owner, pose]) => {
    if (origin !== undefined && owner.origin !== origin) return []
    return [{ ...state.style, id, position: pose.position, direction: state.direction, distance: state.distance, origin: owner.origin,
      owner: owner.credit, reflections: state.reflections, discontinuity: state.discontinuity,
      velocity: world.entities.get(id, motion)?.velocity, until: world.entities.get(id, lifetime)?.until }]
  })
}

export function projectileGroups(entity: Pilot) {
  const views = flightViews(entity.world, entity.id)
  return {
    launcher: views.filter(view => view.kind === 'launcher').map(({ kind: _kind, ...view }) => view),
    ability: views.filter(view => view.kind === 'ability').map(({ kind: _kind, ...view }) => view),
  }
}

interface Sweep { position: Vec3; direction: Vec3 }
export function projectileTerrain(entity: Pilot, path: Sweep, shape: RAPIER.Shape, travel: number) {
  return sweepStage(entity.world.terrain, path.position, path.direction, shape, travel)
}

export function projectileWall(entity: Pilot, path: Sweep, shape: RAPIER.Shape, travel: number) {
  return projectileTerrain(entity, path, shape, travel)?.time_of_impact
}

function targetContacts(path: Sweep, shape: RAPIER.Shape, targets: readonly CombatTarget[], limit: number, struck: readonly string[]) {
  const hits: { target: CombatTarget; time: number; contact: RAPIER.ShapeCastHit }[] = []
  for (const target of targets) {
    if (isDead(target.vitals) || struck.includes(target.id)) continue
    const contact = sweepTargetContact(shape, path.position, path.direction, target, limit)
    if (contact && contact.time_of_impact < limit) hits.push({ target, time: contact.time_of_impact, contact })
  }
  return hits.sort((a, b) => a.time - b.time || compareEntities(a.target.id, b.target.id))
}

function reflectionContact(world: CombatWorld, path: Sweep, radius: number, limit: number, owner: Ownership) {
  const surfaces = world.entities.query(reflectSurface, transform, lifetime, ownership).flatMap(([id, surface, pose, life, relation]) =>
    life.until > world.tick ? [{ id, surface, position: pose.position, source: relation.credit }] : [])
  for (const [id, pilot] of world.entities.query(operatorMotor)) {
    const mirror = mirrorBarrier(pilot)
    if (mirror) surfaces.push({ id, surface: mirror, position: mirror.point, source: id })
  }
  surfaces.sort((a, b) => compareEntities(a.id, b.id))
  let first: { time: number; normal: Vec3; source?: Entity; cue: ProjectileMirrorCue } | undefined
  for (const { surface, position, source } of surfaces) {
    if (source === owner.credit || source && owner.credit && world.policy.allowsInfluence?.(owner.credit, source) === false) continue
    const alignment = dot(path.direction, surface.direction)
    if (alignment >= -0.15) continue
    const front = dot(minus(path.position, position), surface.direction)
    if (front < -cut) continue
    const time = Math.max(0, (front - radius) / -alignment)
    if (time >= (first?.time ?? limit)) continue
    const point = plus(path.position, scale(path.direction, time))
    const offset = minus(point, position)
    if (length(minus(offset, scale(surface.direction, dot(offset, surface.direction)))) > surface.radius + radius) continue
    if (!hasClearPath(world.terrain, surface.anchor ?? position, point)) continue
    first = { time, normal: surface.direction, source, cue: surface.cue }
  }
  return first
}

type ProjectileMirrorCue = Parameters<typeof abilityCue>[1]

function emitFlightCue(world: CombatWorld, id: Entity, state: Flight, owner: Ownership,
  beat: FlightCue['beat'], point: Vec3, normal?: Vec3, head?: Vec3, correction?: Vec3) {
  const source = owner.origin ?? owner.credit ?? id
  world.events.push({ owner: source, tick: world.tick, revision: world.entities.get(source, operatorMotor)?.life.revision ?? 0,
    event: { type: 'flight', flightId: id, style: state.style, beat, point, direction: state.direction, normal, head,
      ...(correction && { correction }), ...(state.discontinuity && { segment: state.discontinuity.index }) } })
}

export function advanceFlights(world: CombatWorld) {
  const entities = world.entities
  const rows = entities.query(flight, transform, motion, trajectory, sphere, ownership)
  const aimPoints = entities.query(terminalGuidance).length ? captureGuidanceTargets(world) : []
  // Launcher and ability sequences are independent. Sort by network identity within each phase.
  for (const [id, state, pose, velocity, path, collider, owner] of rows) {
    if (!entities.has(id)) continue
    if (!advanceFlight(world, id, state, pose, velocity, path, collider, owner, aimPoints)) entities.destroy(id)
  }
}

function advanceFlight(world: CombatWorld, id: Entity, state: Flight, pose: Transform, motionState: Motion,
  trajectoryState: Trajectory, collider: Collider, owner: Ownership, aimPoints: ReturnType<typeof captureGuidanceTargets>) {
  const { entities, tick } = world
  const origin = owner.origin === undefined ? undefined : entities.get(owner.origin, operatorMotor)
  const credited = owner.credit === undefined ? undefined : entities.get(owner.credit, operatorMotor)
  const remote = entities.get(id, replica) || world.prediction && !credited
  const pierce = entities.get(id, piercing)
  const confirmsContact = !remote && !(pierce?.confirmedOnly && world.prediction)
  const ability = state.style.kind === 'ability' ? state.style.ability : undefined
  const stats = ability && origin && !remote ? origin.abilities.stats : undefined
  const { position } = pose
  const contacts = entities.get(id, flightContacts)
  const life = entities.get(id, lifetime)
  const blast = entities.get(id, explosion)
  const source = owner.credit ?? id
  const cause: ImpulseCause = owner.credit === undefined
    ? { kind: 'environment' } : { kind: 'actor', source: owner.credit }
  if (life && life.until <= tick) {
    if (stats) stats.expired++
    if (stats && !contacts?.hit) stats.misses++
    if (state.detonateOnExpiry && blast && !remote && !world.prediction) detonate(world, source, cause, position, blast)
    return end('expire', position)
  }

  const delta = takeForce(world, id)
  if (delta) motionState.velocity = plus(motionState.velocity, delta)
  const arc = entities.get(id, arcPath)
  const guidance = entities.get(id, terminalGuidance)
  const { gravity } = trajectoryState
  const range = trajectoryState.range ?? Infinity
  let finishedArc = false
  let step: number
  if (arc) {
    const fraction = Math.min(1, (tick - arc.start) / arc.duration)
    const point = plus(plus(arc.from, scale(minus(arc.to, arc.from), fraction)), vec(0, Math.sin(fraction * Math.PI) * 2.8))
    const offset = minus(point, position)
    step = length(offset)
    finishedArc = fraction >= 1
    if (step < cut && !finishedArc) return true
    if (step >= cut) {
      state.direction = unit(offset)
      motionState.velocity = scale(state.direction, trajectoryState.speed)
    }
  } else if (gravity !== undefined) {
    const firstTurn = guidance?.turnSpent === 0
    const guided = guidance && guideFlight(world, source, guidance, aimPoints, collider, position, motionState.velocity,
      gravity, range - state.distance, (life?.until ?? Infinity) - tick)
    const correction = guided && firstTurn && state.report && !remote
      ? minus(unit(guided), unit(motionState.velocity)) : undefined
    const next = ballisticStep(guided ?? motionState.velocity, gravity)
    motionState.velocity = next.velocity
    state.direction = next.direction
    step = next.distance
    if (correction) emitFlightCue(world, id, state, owner, 'turn', position, undefined, undefined, correction)
  } else {
    const speed = length(motionState.velocity)
    const dir = state.direction
    // Keep the authored heading for untouched straight shots.
    if (length(minus(motionState.velocity, scale(dir, speed))) > 1e-9) state.direction = unit(motionState.velocity)
    step = (Math.abs(speed - trajectoryState.speed) < 1e-9 ? trajectoryState.speed : speed) * TICK
  }
  const { direction } = state
  const travel = Math.min(step, range - state.distance)
  if (travel <= cut) return (state.distance < range - cut && !finishedArc) || end('expire', position)
  const path = { position, direction }
  const shape = sphereShape(collider.radius)
  const terrain = flightTerrain(world, position, direction, collider, travel)
  const limit = terrain?.time ?? travel
  const launch = entities.get(id, contactLaunch)
  const actor = credited ?? origin
  const targets = confirmsContact && (pierce || blast) ? targetsIn(world, source).filter(target => canDamage(world, source, target)) : []
  const hits = targets.length ? targetContacts(path, shape, targets, limit, contacts?.struck ?? []) : []
  const stop = blast ? hits[0]?.time ?? limit : limit
  const reflection = collider.reflectable !== false && (state.reflections ?? 0) < swordDeflection.flightLimit
    ? reflectionContact(world, path, collider.radius, stop, owner) : undefined
  const redirect = redirectContact(world, id, position, plus(position, scale(direction, travel)), collider.radius,
    false, undefined, (reflection?.time ?? stop) / travel)
  const redirectTime = redirect ? redirect.time * travel : Infinity
  const interactionLimit = Math.min(reflection?.time ?? stop, redirectTime)

  if (pierce && contacts) for (const { target, time, contact } of hits) {
    if (time >= interactionLimit) break
    const point = plus(position, scale(direction, time))
    applyDamage(world, { source, target: target.id, point, direction, amount: pierce.damage, delivery: 'ability',
      ...(state.report && { flightId: id }) })
    if (!isDead(target.vitals)) impulseBody(world, target.id, { vector: scale(direction, pierce.push), strong: false, cause })
    if (actor && ability && !state.report) abilityCue(actor, ability, 'impact', point)
    contacts.struck.push(target.id)
    contacts.hit = true
    if (stats) stats.hits++
    const stopsPiercing = entities.get(target.id, hurtbox)?.blocksPiercing
    if (contacts.struck.length >= pierce.hits || stopsPiercing) {
      if (stats) {
        stats.travel += time
        if (stopsPiercing) stats.terrain++
      }
      return end(stopsPiercing ? 'terrain' : 'direct', plus(point, contact.witness1), contact.normal2, point)
    }
  }

  if (launch && contacts) {
    const bodyHits = bodyContacts(world, source, shape, position, direction, interactionLimit, contacts.struck)
      .sort((a, b) => a.time - b.time || compareEntities(a.id, b.id))
    // A contact can launch again after the body leaves the sphere.
    const previous = contacts.struck
    contacts.struck = []
    for (const hit of bodyHits) {
      if (world.prediction && remote && cause.kind === 'actor'
        && entities.get(hit.id, motionController) === 'character') continue
      if (previous.includes(hit.id)) {
        contacts.struck.push(hit.id)
        continue
      }
      const center = plus(position, scale(direction, hit.time))
      const point = bodyContactPoint(world, hit.id, center)
      if (!hasClearPath(world.terrain, center, point)) continue
      const offset = flat(minus(point, center))
      const away = length(offset) > cut ? unit(offset) : unit(flat(direction))
      impulseBody(world, hit.id, {
        vector: scale(unit(plus(away, vec(0, launch.lift))), launch.strength), strong: true, cause,
      })
      if (actor && ability && !remote) abilityCue(actor, ability, 'impact', point)
      contacts.struck.push(hit.id)
      contacts.hit = true
      if (stats) stats.hits++
    }
  }

  if (redirect && redirectTime < (reflection?.time ?? Infinity)) {
    const { surface } = redirect
    move(redirectTime)
    breakFlight(state, pose.position)
    stopGuidance(guidance)
    useRedirect(world, id, redirect)
    entities.remove(id, arcPath)
    motionState.velocity = redirectedVelocity(motionState.velocity, surface, entities.get(id, body)?.mass ?? 1)
    state.direction = unit(motionState.velocity)
    if (actor && !remote) abilityCue(actor, surface.cue, 'bounce', redirect.point,
      { to: plus(redirect.point, scale(surface.direction, 1.8)) })
    return true
  }

  if (reflection) {
    const { time, normal, source, cue } = reflection
    move(time)
    const point = pose.position
    breakFlight(state, point)
    stopGuidance(guidance)
    owner.credit = source
    state.reflections = (state.reflections ?? 0) + 1
    state.direction = unit(reflect(direction, normal))
    motionState.velocity = scale(state.direction, length(motionState.velocity))
    pose.position = plus(point, scale(state.direction, 0.025))
    state.distance += 0.025
    entities.remove(id, arcPath)
    if (contacts) contacts.struck = []
    if (stats) stats.reflected++
    const reflector = source === undefined ? undefined : entities.get(source, operatorMotor)
    if (reflector && !remote) abilityCue(reflector, cue, 'reflect', point,
      { to: plus(point, scale(state.direction, 1.4)) })
    return true
  }

  if (pierce && contacts && !contacts.hit && !contacts.near) {
    contacts.near = targets.some(target => !isDead(target.vitals) &&
      sweepTarget(sphereShape(collider.radius + pierce.nearMargin), position, direction, target, limit) !== undefined &&
      hasClearPath(world.terrain, position, strikeOrigin(target)))
  }
  move(stop)
  const direct = blast ? hits[0]?.target : undefined
  const surface = direct ? undefined : terrain
  const authored = entities.get(id, restitution)
  const extra: FlightDefinition['bounce'] = (state.extraBounceUntil ?? 0) > tick ? { restitution: firmware.ricochet.restitution } : undefined
  const response = authored && (authored.remaining ?? Infinity) > 0 ? authored : extra
  if (state.extraBounceUntil !== undefined && state.extraBounceUntil <= tick) delete state.extraBounceUntil
  if (surface && response && state.distance + (response === extra ? 0.04 : 0.025) < range) {
    if (response === extra) delete state.extraBounceUntil
    breakFlight(state, pose.position)
    if (response.remaining !== undefined) response.remaining--
    const shift = response.tangentialLoss ? 0.025 : 0.04
    pose.position = plus(pose.position, scale(surface.normal, shift))
    if (response.tangentialLoss || dot(motionState.velocity, surface.normal) < 0) {
      motionState.velocity = bounce(motionState.velocity, surface.normal, response)
      state.direction = unit(motionState.velocity)
      if (contacts && response.tangentialLoss) contacts.struck = []
      if (response.tangentialLoss) state.distance += shift
      if (stats) stats.terrain++
      if (origin && !remote && response === extra) {
        emitCombat(origin, { type: 'firmware', perk: 'ricochet', point: minus(pose.position, scale(surface.normal, shift + collider.radius)) })
      }
      if (actor && ability && !remote) {
        if (response.tangentialLoss) {
          const point = minus(pose.position, scale(surface.normal, shift))
          abilityCue(actor, ability, 'bounce', point, { to: plus(point, scale(state.direction, 1.5)) })
        } else abilityCue(actor, ability, 'bounce', minus(pose.position, scale(surface.normal, collider.radius)))
      }
    }
    return true
  }
  if (!terrain && !direct && travel === step && !finishedArc && (blast || state.distance < range - cut)) return true
  if (confirmsContact) {
    if (blast && (!state.detonateOnExpiry || !world.prediction)) detonate(world, source, cause, pose.position, blast, direct, surface?.normal)
    if (pierce && terrain) {
      stressTerrain(world, pose.position, pierce.terrainStress, 0.8)
      if (actor && ability && !state.report) abilityCue(actor, ability, 'impact', pose.position)
    }
  }
  if (stats) {
    if (terrain) stats.terrain++
    else stats.expired++
    if (!contacts?.hit) {
      stats.misses++
      if (contacts?.near) stats.nearMisses++
    }
  }
  return direct ? end('direct', pose.position)
    : terrain ? end('terrain', minus(pose.position, scale(terrain.normal, collider.radius)), terrain.normal, pose.position)
      : end('expire', pose.position)

  function end(beat: FlightCue['beat'], point: Vec3, normal?: Vec3, head?: Vec3) {
    if (state.report && !remote && !world.prediction) emitFlightCue(world, id, state, owner, beat, point, normal, head)
    return false
  }

  function move(distance: number) {
    pose.position = plus(position, scale(direction, distance))
    state.distance += distance
    if (stats) stats.travel += distance
  }
}
