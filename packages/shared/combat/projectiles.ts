import { impactReward, impactReceipt } from './impact-rewards'
import { abilityCue, emitCombat } from './events'
import { rewardAirCombat } from './air-melee'
import { catchingShots } from './reaction'
import { chestPoint } from './aim'
import type RAPIER from '@dimforge/rapier3d-compat'
import { parryTuning, swordDeflection } from '../../content/combat/pilot'
import type { FlightDefinition } from '../../content/weapons/projectiles'
import type { LauncherProjectileModel, PilotWeapon } from '../../content/weapons/pilot'
import { compareEntities, type Entity } from '../ecs/world'
import { stressTerrain } from './fracture'
import { sweepStage, cut, hasClearPath } from '../physics/stage'
import { isDead, ticks } from './rules'
import { type Pilot } from './combatant'
import { TICK } from '../movement/tuning'
import { targetsIn, canDamage, contactHeadshot, type CombatTarget, sweepTarget, sweepTargetContact, strikeOrigin, bodyContacts, sphereShape } from './hitboxes'
import { plus, scale, type Vec3, dot, flat, minus, length, unit, vec } from '../movement/math'
import { ballisticStep, bounce, flightTerrain } from './trajectory'
import type { ProjectileAbility } from './abilities'
import { applyDamage } from './damage'
import { detonate } from './impacts'
import { gunHit, rocketDirectHit } from './gun-hits'
import { body, hurtbox, lifetime, motion, motionController, operatorMotor, ownership, sphere, transform, type ImpulseCause, type Motion, type Ownership, type Transform } from './components'
import { addBody, bodyContactPoint, impulseBody, swordResponse, redirectContact, redirectedVelocity, replica, takeForce, useRedirect } from './spatial'
import {
  contactLaunch, explosion, flight, flightContacts, piercing, restitution, trajectory,
  firedWith, type Collider, type Flight, type FlightStyle, type Trajectory,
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
  style: FlightStyle, owner: Ownership = {}) {
  const { radius, arenaBounded, gravity, range, speed, fixedTrajectory, mass, duration, bounce, pierce, launch, blast } = definition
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
  const state: Flight = { style, direction, distance: 0,
    ...(definition.detonateOnExpiry && { detonateOnExpiry: true }) }
  entities.set(id, flight, state)
  if (definition.swordDeflectable) entities.set(id, swordResponse, {})
  entities.set(id, sphere, { radius, arenaBounded, ...(definition.terrainOnly && { terrainOnly: true }) })
  entities.set(id, trajectory, { gravity, range, speed, fixedTrajectory })
  if (duration !== undefined) entities.set(id, lifetime, { until: world.tick + ticks(duration) })
  if (bounce) entities.set(id, restitution, { ...bounce })
  if (pierce) entities.set(id, piercing, pierce)
  if (launch) entities.set(id, contactLaunch, launch)
  if (blast) entities.set(id, explosion, blast)
  if (pierce || launch) entities.set(id, flightContacts, { struck: [] })
  return id
}

/** Bats a flight toward `direction` from `at` (its current position by default). Credit moves to the batter. */
export function deflectFlight(world: CombatWorld, id: Entity, source: Entity, direction: Vec3, at?: Vec3) {
  const { entities } = world
  const state = entities.get(id, flight)
  const owner = entities.get(id, ownership)
  const pose = entities.get(id, transform)
  const speed = entities.get(id, motion)
  if (!state || !owner || !pose || !speed || (state.reflections ?? 0) >= swordDeflection.flightLimit) return false
  if (at) pose.position = at
  state.discontinuity = { index: (state.discontinuity?.index ?? 0) + 1, point: pose.position, distance: state.distance }
  const contacts = entities.get(id, flightContacts)
  if (contacts) contacts.struck = []
  const previous = owner.credit
  const defender = entities.get(source, operatorMotor)
  if (defender && previous !== undefined && previous !== source && entities.get(previous, operatorMotor)
    && world.policy.allowsDamage(previous, source) && entities.get(id, piercing)?.fuelOnReturn !== false) {
    rewardAirCombat(defender)
  }
  owner.credit = source
  state.reflections = (state.reflections ?? 0) + 1
  state.direction = direction
  const burst = Math.min(swordDeflection.maximumSpeed, Math.max(swordDeflection.minimumSpeed, length(speed.velocity) * swordDeflection.boost))
  speed.velocity = scale(direction, burst)
  return true
}

/** Returns a blade-deflectable shot during the opening of a live guard. */
export function returnGuardedFlight(target: CombatTarget, id: Entity, point: Vec3, direction: Vec3) {
  if (target.kind !== 'pilot' || target.world.prediction || !catchingShots(target)) return false
  const { world, defense: { guard } } = target
  if (!world.entities.get(id, swordResponse)) return false
  const owner = world.entities.get(id, ownership)?.credit
  const shooter = owner === undefined ? undefined : world.entities.get(owner, operatorMotor)
  const offset = shooter ? minus(chestPoint(shooter.movement), point) : vec()
  const back = length(offset) > cut ? unit(offset) : scale(direction, -1)
  if (!deflectFlight(world, id, target.id, back, point)) return false
  if (!guard.caught) {
    guard.caught = true
    guard.readyAt = world.tick + ticks(parryTuning.repeatDelay)
    target.swordControl.meleeAt = Math.min(target.swordControl.meleeAt, guard.until)
    emitCombat(target, { type: 'impact', point, deflection: { direction: back, heavy: false, returned: true } })
  }
  return true
}

export function launchFlight(pilot: Pilot, position: Vec3, direction: Vec3, definition: FlightDefinition, style: FlightStyle,
  weapon?: PilotWeapon) {
  const sequence = style.kind === 'ability' ? ++pilot.abilities.projectileSequence : ++pilot.weaponControl.projectileSequence
  const id = JSON.stringify(['flight', pilot.id, pilot.life.revision, style.kind, sequence])
  const world = pilot.world
  spawnFlight(world, id, position, direction, definition, style,
    { origin: pilot.id, credit: pilot.id, lifecycle: pilot.id })
  if (weapon && !world.prediction) world.entities.set(id, firedWith, { weapon })
  return id
}

/** Piercing damage after distance falloff. */
export function pierceDamage(pierce: NonNullable<FlightDefinition['pierce']>, travelled: number, range: number) {
  const falloff = pierce.falloff
  if (!falloff || !Number.isFinite(range) || range <= falloff.start) return pierce.damage
  const fraction = Math.min(1, Math.max(0, (travelled - falloff.start) / (range - falloff.start)))
  return pierce.damage * (1 - fraction * (1 - falloff.floor))
}

/** A piercing hit's shove along the shot, tilted up by `pushLift`. */
export function piercePush(pierce: NonNullable<FlightDefinition['pierce']>, direction: Vec3) {
  const along = pierce.pushLift ? unit(plus(flat(direction), vec(0, pierce.pushLift))) : direction
  return scale(along, pierce.push)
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

export function advanceFlights(world: CombatWorld) {
  const entities = world.entities
  const rows = entities.query(flight, transform, motion, trajectory, sphere, ownership)
  // Launcher and ability sequences are independent. Sort by network identity within each phase.
  for (const [id, state, pose, velocity, path, collider, owner] of rows) {
    if (!entities.has(id)) continue
    if (!advanceFlight(world, id, state, pose, velocity, path, collider, owner)) entities.destroy(id)
  }
}

function advanceFlight(world: CombatWorld, id: Entity, state: Flight, pose: Transform, motionState: Motion,
  trajectoryState: Trajectory, collider: Collider, owner: Ownership) {
  const { entities, tick } = world
  const origin = owner.origin === undefined ? undefined : entities.get(owner.origin, operatorMotor)
  const credited = owner.credit === undefined ? undefined : entities.get(owner.credit, operatorMotor)
  const remote = entities.get(id, replica) || world.prediction && !credited
  const pierce = entities.get(id, piercing)
  const confirmsContact = !remote
  const ability = state.style.kind === 'ability' ? state.style.ability : undefined
  const stats = ability && origin && !remote ? origin.abilities.stats : undefined
  const { position } = pose
  const contacts = entities.get(id, flightContacts)
  const life = entities.get(id, lifetime)
  const blast = entities.get(id, explosion)
  const source = owner.credit ?? id
  const attribution = (): import('./rules').HitOrigin => ({
    weapon: entities.get(id, firedWith)?.weapon, ability,
    hazard: state.style.kind === 'meteor' ? 'meteor' as const : undefined,
    reflected: Boolean(state.reflections),
  })
  const cause: ImpulseCause = owner.credit === undefined
    ? { kind: 'environment' } : { kind: 'actor', source: owner.credit }
  if (life && life.until <= tick) {
    if (stats) stats.expired++
    if (stats && !contacts?.hit) stats.misses++
    if (state.detonateOnExpiry && blast && !remote && !world.prediction) detonate(world, source, cause, position, blast, undefined, undefined, undefined, attribution())
    return false
  }

  const delta = takeForce(world, id)
  if (delta) motionState.velocity = plus(motionState.velocity, delta)
  const { gravity } = trajectoryState
  const range = trajectoryState.range ?? Infinity
  let step: number
  if (gravity !== undefined) {
    const next = ballisticStep(motionState.velocity, gravity)
    motionState.velocity = next.velocity
    state.direction = next.direction
    step = next.distance
  } else {
    const speed = length(motionState.velocity)
    const dir = state.direction
    // Keep the authored heading for untouched straight shots.
    if (length(minus(motionState.velocity, scale(dir, speed))) > 1e-9) state.direction = unit(motionState.velocity)
    step = (Math.abs(speed - trajectoryState.speed) < 1e-9 ? trajectoryState.speed : speed) * TICK
  }
  const { direction } = state
  const travel = Math.min(step, range - state.distance)
  if (travel <= cut) return state.distance < range - cut
  const path = { position, direction }
  const shape = sphereShape(collider.radius)
  const terrain = flightTerrain(world, position, direction, collider, travel)
  const limit = terrain?.time ?? travel
  const launch = entities.get(id, contactLaunch)
  const actor = credited ?? origin
  const targets = confirmsContact && !collider.terrainOnly && (pierce || blast) ? targetsIn(world, source).filter(target => canDamage(world, source, target)) : []
  const hits = targets.length ? targetContacts(path, shape, targets, limit, contacts?.struck ?? []) : []
  const stop = blast ? hits[0]?.time ?? limit : limit
  const redirect = collider.terrainOnly ? undefined : redirectContact(world, id, position, plus(position, scale(direction, travel)), collider.radius,
    false, undefined, stop / travel)
  const redirectTime = redirect ? redirect.time * travel : Infinity
  const interactionLimit = Math.min(stop, redirectTime)

  const returned = (target: CombatTarget, time: number) =>
    returnGuardedFlight(target, id, plus(position, scale(direction, time)), direction)
  if (blast && hits[0] && hits[0].time < Math.min(limit, redirectTime) && returned(hits[0].target, hits[0].time)) return true

  if (pierce && contacts) for (const { target, time } of hits) {
    if (time >= interactionLimit) break
    if (returned(target, time)) return true
    const point = plus(position, scale(direction, time))
    const headshot = pierce.headshot !== undefined && contactHeadshot(target, point, collider.radius)
    applyDamage(world, { ...attribution(), source, target: target.id, point, direction,
      amount: pierceDamage(pierce, state.distance + time, range) * (headshot ? pierce.headshot! : 1),
      delivery: pierce.delivery ?? 'ability', ...(headshot && { headshot }),
    })
    if (!isDead(target.vitals)) impulseBody(world, target.id, { vector: piercePush(pierce, direction), strong: false, cause })
    gunHit(world, source, target.id, pierce, direction, headshot)
    if (actor && ability) abilityCue(actor, ability, 'impact', point)
    contacts.struck.push(target.id)
    contacts.hit = true
    if (stats) stats.hits++
    const stopsPiercing = entities.get(target.id, hurtbox)?.blocksPiercing
    if (contacts.struck.length >= pierce.hits || stopsPiercing) {
      if (stats) {
        stats.travel += time
        if (stopsPiercing) stats.terrain++
      }
      return false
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

  if (redirect) {
    const { surface } = redirect
    move(redirectTime)
    useRedirect(world, id, redirect)
      motionState.velocity = redirectedVelocity(motionState.velocity, surface, entities.get(id, body)?.mass ?? 1)
    state.direction = unit(motionState.velocity)
    if (actor && !remote && surface.cue) abilityCue(actor, surface.cue, 'bounce', redirect.point,
      { to: plus(redirect.point, scale(surface.direction, 1.8)) })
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
  const response = authored && (authored.remaining ?? Infinity) > 0 ? authored : undefined
  if (surface && response && state.distance + 0.025 < range) {
    if (response.remaining !== undefined) response.remaining--
    const shift = response.tangentialLoss ? 0.025 : 0.04
    pose.position = plus(pose.position, scale(surface.normal, shift))
    if (response.tangentialLoss || dot(motionState.velocity, surface.normal) < 0) {
      motionState.velocity = bounce(motionState.velocity, surface.normal, response)
      state.direction = unit(motionState.velocity)
      if (contacts && response.tangentialLoss) contacts.struck = []
      if (response.tangentialLoss) state.distance += shift
      if (stats) stats.terrain++
      if (actor && ability && !remote) {
        if (response.tangentialLoss) {
          const point = minus(pose.position, scale(surface.normal, shift))
          abilityCue(actor, ability, 'bounce', point, { to: plus(point, scale(state.direction, 1.5)) })
        } else abilityCue(actor, ability, 'bounce', minus(pose.position, scale(surface.normal, collider.radius)))
      }
    }
    return true
  }
  if (!terrain && !direct && travel === step && (blast || state.distance < range - cut)) return true
  if (confirmsContact) {
    const reward = entities.get(id, impactReward)
    if (reward && terrain && !world.prediction) {
      const receipt = entities.create(id + '/impact')
      entities.set(receipt, transform, { position: { ...pose.position } })
      entities.set(receipt, impactReceipt, { ...reward, tick })
    }
    if (blast && (!state.detonateOnExpiry || !world.prediction)) {
      detonate(world, source, cause, pose.position, blast, direct, surface?.normal, undefined, attribution())
      if (direct && blast.delivery !== 'ability' && state.style.kind === 'launcher') rocketDirectHit(world, source, direct.id, direction)
    }
    if (pierce && terrain) {
      stressTerrain(world, pose.position, pierce.terrainStress, 0.8, source)
      if (actor && ability) abilityCue(actor, ability, 'impact', pose.position)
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
  return false

  function move(distance: number) {
    pose.position = plus(position, scale(direction, distance))
    state.distance += distance
    if (stats) stats.travel += distance
  }
}
