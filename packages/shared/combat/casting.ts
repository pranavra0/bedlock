import { displacementDistance } from '../movement/motor'
import { plungeLanding, startPlunge } from '../movement/locomotion'
import { dummyStrikeOrigin, pushDummy } from "./targets"
import { aimPose } from "./aim"
import { isDead } from "./rules"
import { projectilesFor } from './world'
import { allowDamage } from '../match/round'
import { type Pilot, chestPoint, emitCombat, otherPilots } from './combatant'
import {
  type MirrorBarrier,
  type EasyCastTarget,
  type CastRejection,
  easyCastPoint,
  type CastSolution,
  meteorDamage,
  type KnockdownMark,
  type ProjectileAbility,
} from './abilities'
import { directionOf, type AimInput, validateAim } from './aim'
import { plus, scale, type Vec3, length, minus, dot, unit, reject, vec, flat } from '../movement/math'
import { pilotAbilities, type Ability, isAbilitySlot, type AbilityOfKind } from '../../content/abilities/pilot'
import { seconds, ticks } from './rules'
import type { CombatEvent, CombatInput } from './combat-input'
import { traceShot, combatTargets, canAffect, areaTargetPoint, abilityImpulse } from './hitboxes'
import { cut, visible, canPlace, groundPosition } from './terrain'
import { practiceEasyCastTargets } from './practice'
import { knockdownAvailableAt, receiveImpulse } from './status'
import { projectileWall, abilityShapes, projectileTerrain } from './projectiles'
import { bankStep, bounce } from './trajectory'
import RAPIER from '@dimforge/rapier3d-compat'
import { terrainQueries } from '../physics/stage'
import { attacksBlocked } from './weapons'
import { launchTuning, acceptLaunch } from './recovery'
import { applyDamage } from './damage'

export function mirrorBarrier(entity: Pilot): MirrorBarrier | undefined {
  const until = entity.abilities.mirrorUntil
  if (isDead(entity.vitals) || entity.world.tick >= until) return
  const direction = directionOf(entity.aim.input.yaw, entity.aim.input.pitch)
  return { until, direction, point: plus(chestPoint(entity), scale(direction, pilotAbilities.mirror.offset)) }
}

export function abilityRemaining(entity: Pilot, ability: Ability) { return seconds((entity.abilities.readyAt[ability] ?? 0) - entity.world.tick) }

export function equipAbility(entity: Pilot, ability: Ability, replace?: number) {
  if (entity.role !== 'pilot' || entity.abilities.slots.includes(ability)) return false
  const empty = entity.abilities.slots.indexOf(null)
  const slot = empty >= 0 ? empty : replace
  if (!isAbilitySlot(slot)) return false
  entity.abilities.slots[slot] = ability
  const { acquired } = entity.abilities.stats
  acquired[ability] = (acquired[ability] ?? 0) + 1
  return true
}

export function abilityCue(entity: Pilot, ability: Ability, cue: Extract<CombatEvent, { type: 'ability' }>['cue'], point: Vec3, details: { to?: Vec3; radius?: number; duration?: number } = {}) {
  emitCombat(entity, { type: 'ability', ability, cue, point, source: entity.id, ...details })
}

function abilityAim(entity: Pilot, range: number, aim: AimInput, from: Vec3, aimAtTarget: boolean) {
  const { origin, direction } = aimPose(entity.aim.rig, entity.movement, entity.movement.position, aim, 0)
  const point = traceShot(entity, origin, direction, range + length(minus(origin, from)), aimAtTarget ? combatTargets(entity) : []).point
  const offset = minus(point, from)
  return dot(offset, direction) > cut ? unit(offset) : direction
}

function targetSolution(entity: Pilot, candidates: readonly EasyCastTarget[], aim: AimInput, requestedId?: string) {
  const { range, halfAngle } = pilotAbilities.knockdown
  const from = chestPoint(entity)
  const { origin, direction } = aimPose(entity.aim.rig, entity.movement, entity.movement.position, aim, 0)
  let best: { target: EasyCastTarget; reason?: CastRejection } | undefined
  let bestScore = -Infinity
  for (const target of candidates) {
    if (requestedId !== undefined && target.id !== requestedId) continue
    const distance = length(minus(target.point, from))
    const alignment = dot(unit(minus(target.point, origin)), direction)
    const angle = halfAngle + (requestedId !== undefined ? 0.045 : 0)
    if (alignment < Math.cos(angle)) continue
    const reason = distance > range ? 'Out of range' : !visible(entity, from, target.point) || !visible(entity, origin, target.point)
      ? 'Blocked by cover' : target.availableAt > entity.world.tick ? 'Target recovering' : undefined
    const score = alignment - 0.025 * distance / range - (reason ? 1 : 0)
    if (score <= bestScore) continue
    best = { target, reason }
    bestScore = score
  }
  return best
}

function easyCastTargets(entity: Pilot) {
  const peers = otherPilots(entity)
  return [...practiceEasyCastTargets(entity), ...entity.world.remoteTargets, ...peers
    .filter(peer => !isDead(peer.vitals) && allowDamage(entity.world, entity.id, peer.id))
    .map(peer => ({ id: peer.id, point: easyCastPoint(peer.movement.position, peer.movement.height),
      availableAt: knockdownAvailableAt(peer) }))]
}

function railLane(entity: Pilot, aim: AimInput) {
  const from = chestPoint(entity)
  const direction = abilityAim(entity, pilotAbilities.rail.range, aim, from, true)
  return { from, direction }
}

export function railEndpoint(entity: Pilot, from: Vec3, direction: Vec3) {
  const { range } = pilotAbilities.rail
  const distance = projectileWall(entity, { position: from, direction }, abilityShapes.get('rail')!, range)
  return { to: plus(from, scale(direction, distance ?? range)), blocked: distance !== undefined }
}

function bankPath(entity: Pilot, from: Vec3, direction: Vec3) {
  const definition = pilotAbilities.bankShot
  const shape = abilityShapes.get('bankShot')!
  const path = [from]
  let position = from
  let velocity = scale(direction, definition.speed)
  let remaining: number = definition.range
  let bouncePoint: Vec3 | undefined
  let blocked = false
  while (remaining > cut) {
    const segment = bankStep(velocity)
    const distance = Math.min(remaining, segment.distance)
    if (distance <= cut) break
    const hit = projectileTerrain(entity, { position, direction: segment.direction }, shape, distance)
    position = plus(position, scale(segment.direction, hit?.time_of_impact ?? distance))
    path.push(position)
    remaining -= hit?.time_of_impact ?? distance
    if (!hit) {
      velocity = segment.velocity
      continue
    }
    if (bouncePoint) {
      blocked = true
      break
    }
    bouncePoint = position
    velocity = bounce(segment.velocity, hit.normal1)
    position = plus(position, scale(hit.normal1, 0.025))
    remaining -= 0.025
  }
  return { to: position, path, bouncePoint, blocked }
}

export function solveCast(entity: Pilot, ability: Ability, aim: AimInput = entity.aim.input, candidates?: readonly EasyCastTarget[], requestedId?: string): CastSolution {
  aim = validateAim(aim)
  const m = entity.movement
  const from = chestPoint(entity)
  const direction = directionOf(aim.yaw, aim.pitch)
  const result: CastSolution = { ability, from, direction, to: from }
  const definition = pilotAbilities[ability]
  switch (definition.kind) {
    case 'projectile': {
      if (ability === 'rail') {
        const lane = railLane(entity, aim)
        Object.assign(result, lane, railEndpoint(entity, lane.from, lane.direction))
      } else {
        result.direction = abilityAim(entity, definition.range, aim, from, false)
        Object.assign(result, bankPath(entity, from, result.direction))
      }
      result.radius = definition.radius
      break
    }
    case 'mirror':
      result.to = plus(from, scale(direction, definition.offset))
      result.radius = definition.radius
      break
    case 'easyCast': {
      const target = targetSolution(entity, candidates ?? easyCastTargets(entity), aim, requestedId)
      result.target = target?.target
      result.to = target?.target.point ?? plus(from, scale(direction, definition.range))
      result.reason = target?.reason ?? (!result.target ? 'No target' : undefined)
      break
    }
    case 'impulse':
      result.to = plus(from, scale(direction, definition.radius))
      result.radius = definition.radius
      break
    case 'pad': {
      result.direction = abilityAim(entity, definition.range, aim, from, false)
      const hit = entity.world.terrain.castRayAndGetNormal(new RAPIER.Ray(from, result.direction), definition.range, true,
        undefined, terrainQueries, entity.movement.physics.collider)
      result.to = plus(from, scale(result.direction, hit?.timeOfImpact ?? definition.range))
      result.radius = definition.radius
      if (!hit) result.reason = 'No placement surface'
      else if (hit.timeOfImpact < 0.38) result.reason = 'Blocked by cover'
      else {
        result.normal = hit.normal
        const tangent = unit(reject(result.direction, hit.normal))
        result.exit = unit(plus(plus(hit.normal, scale(tangent, 0.48)), vec(0, 0.58)))
        result.to = plus(result.to, scale(hit.normal, 0.045))
      }
      break
    }
    case 'field': {
      result.direction = abilityAim(entity, definition.range, aim, from, false)
      const hit = entity.world.terrain.castRayAndGetNormal(new RAPIER.Ray(from, result.direction), definition.range, true,
        undefined, terrainQueries, entity.movement.physics.collider)
      const distance = hit?.timeOfImpact ?? definition.range
      result.to = plus(from, scale(result.direction, distance))
      if (hit) result.to = plus(result.to, scale(hit.normal, 0.12))
      result.radius = definition.radius
      if (distance < 0.45 || !canPlace(entity, result.to, 0.06)) result.reason = 'Blocked by cover'
      break
    }
    case 'dash': {
      const distance = displacementDistance(m, direction, definition.range)
      result.to = plus(from, scale(direction, distance))
      result.blocked = distance < definition.range
      if (m.grounded) result.reason = 'Airborne only'
      else if (distance < definition.minimum) result.reason = 'Blocked by cover'
      break
    }
    case 'plunge': {
      const landing = plungeLanding(m, direction)
      result.to = landing ?? plus(from, scale(direction, m.tuning.rocket.plungeForwardSpeed * m.tuning.rocket.plungeSeconds))
      result.radius = definition.radius
      if (landing) result.damage = meteorDamage(m.position.y - landing.y)
      if (m.grounded) result.reason = 'Airborne only'
      else if (!landing) result.reason = 'No landing'
      break
    }
  }
  if (abilityRemaining(entity, ability)) result.reason = 'Cooldown'
  else if (attacksBlocked(entity)) result.reason = 'Attack recovery'
  else if (m.rocket.plunge > 0 || m.rocket.recovery > 0 || entity.abilities.dash) result.reason = 'Action in progress'
  return result
}

export function resolveAbilities(entity: Pilot, input: CombatInput) {
  const state = entity.abilities
  if (entity.meteorImpact) {
    const { point, damage } = entity.meteorImpact
    abilityArea(entity, 'meteor', plus(point, vec(0, 0.18)), { damage })
    entity.meteorImpact = undefined
  }
  const rail = state.rail
  if (rail) {
    if (entity.world.tick <= rail.lockAt) Object.assign(rail, railLane(entity, entity.aim.input))
    if (entity.world.tick >= rail.at) {
      if (visible(entity, chestPoint(entity), rail.from)) launchAbility(entity, 'rail', rail.from, rail.direction)
      else {
        state.stats.terrain++
        state.stats.misses++
        abilityCue(entity, 'rail', 'impact', chestPoint(entity))
      }
      state.rail = undefined
    }
  }
  if (!isAbilitySlot(input.abilitySlot) || input.replaceAbility) return
  state.stats.attempts++
  const ability = state.slots[input.abilitySlot]
  const solution = ability && solveCast(entity, ability, input.abilityAim ?? entity.aim.input, undefined, input.abilityTarget)
  const reason = !solution || !ability || input.expectedAbility && ability !== input.expectedAbility
    ? 'Slot changed' : solution.reason
  if (!solution || !ability || reason) {
    state.stats.rejected++
    state.rejection = { slot: input.abilitySlot, reason: reason ?? 'Slot changed', at: entity.world.tick }
    return
  }
  state.rejection = undefined
  const definition = pilotAbilities[ability]
  const { from, to, direction } = solution
  switch (definition.kind) {
    case 'projectile':
      if (ability !== 'rail') {
        launchAbility(entity, 'bankShot', from, direction)
        break
      }
      state.rail = { from, direction, at: entity.world.tick + ticks(definition.windup),
        lockAt: entity.world.tick + ticks(definition.windup - definition.lockTime) }
      abilityCue(entity, ability, 'charge', from, { duration: definition.windup })
      break
    case 'mirror':
      state.mirrorUntil = entity.world.tick + ticks(definition.duration)
      abilityCue(entity, ability, 'cast', to)
      break
    case 'easyCast': {
      const id = solution.target!.id
      const peer = entity.world.pilots.get(id)
      const mark = { source: entity.id, revision: entity.life.revision, at: entity.world.tick + ticks(definition.delay) }
      if (peer) peer.abilities.mark = mark
      else {
        const dummy = entity.world.dummies.get(id)
        if (dummy) dummy.mark = mark
      }
      abilityCue(entity, ability, 'marked', to, { duration: definition.delay })
      break
    }
    case 'impulse':
      receiveImpulse(entity, scale(direction, -definition.recoil), false, true)
      abilityArea(entity, 'kickback', from, { direction })
      break
    case 'pad':
      state.pad = { source: entity.id, point: to, direction: solution.exit!, normal: solution.normal!,
        until: entity.world.tick + ticks(definition.duration) }
      abilityCue(entity, ability, 'cast', to, { radius: definition.radius })
      break
    case 'field':
      state.field = { point: to, until: entity.world.tick + ticks(definition.duration) }
      abilityCue(entity, ability, 'cast', to, { radius: definition.radius })
      break
    case 'dash':
      state.dash = { direction, distance: length(minus(to, from)), until: entity.world.tick + ticks(definition.duration) }
      entity.movement.velocity = scale(entity.movement.velocity, 0.25)
      abilityCue(entity, ability, 'cast', from, { to, duration: definition.duration })
      break
    case 'plunge':
      startPlunge(entity.movement, direction)
      state.landing = to
      abilityCue(entity, ability, 'cast', from, { to, radius: definition.radius })
      break
  }
  state.readyAt[ability] = entity.world.tick + ticks(definition.cooldown)
  state.stats.casts[ability] = (state.stats.casts[ability] ?? 0) + 1
}

export function advanceMark(entity: Pilot) {
  const { knockdown } = pilotAbilities
  const pending = (mark: KnockdownMark, source: Pilot, point: Vec3) => {
    if (isDead(source.vitals) || source.life.revision !== mark.revision) return false
    const exposed = visible(source, chestPoint(source), point)
    if (exposed) mark.hiddenSince = undefined
    else {
      mark.hiddenSince ??= entity.world.tick
      if (entity.world.tick - mark.hiddenSince + 1 >= ticks(knockdown.coverTime)) return false
    }
    if (entity.world.tick >= mark.at && !exposed) return false
    return true
  }
  const mark = entity.abilities.mark
  if (mark) {
    const source = entity.world.pilots.get(mark.source)
    if (!source) {
      if (entity.world.authoritative || entity.world.tick >= mark.at) entity.abilities.mark = undefined
    } else if (!pending(mark, source, chestPoint(entity))) {
      entity.abilities.mark = undefined
      source.abilities.stats.misses++
    } else if (entity.world.tick >= mark.at) {
      entity.abilities.mark = undefined
      source.abilities.stats.hits++
      applyKnockdown(entity)
    }
  }
  for (const dummy of entity.world.dummies.values()) {
    const mark = dummy.mark
    if (!mark) continue
    if (isDead(dummy.health) || !pending(mark, entity, dummyStrikeOrigin(dummy))) {
      dummy.mark = undefined
      entity.abilities.stats.misses++
    } else if (entity.world.tick >= mark.at) {
      dummy.mark = undefined
      dummy.knockedDownUntil = entity.world.tick + ticks(launchTuning.resistance)
      const airborne = !groundPosition(entity, dummy.position, 0.5)
      dummy.velocity = scale(flat(dummy.velocity), 0.22)
      if (airborne) pushDummy(dummy, vec(0, -knockdown.strength))
      entity.abilities.stats.hits++
      abilityCue(entity, 'knockdown', 'knockdown', dummyStrikeOrigin(dummy))
    }
  }
}

function applyKnockdown(entity: Pilot) {
  const { knockdown } = pilotAbilities
  const resistance = entity.movement.tuning.propulsionResistance
  const grounded = entity.movement.grounded
  const duration = grounded ? knockdown.groundDuration : knockdown.duration
  const accepted = acceptLaunch(entity.defense.recovery, entity.world.tick, duration, launchTuning.resistance + resistance * 1.7)
  if (accepted) {
    entity.defense.recovery.canRebound = false
    entity.abilities.knockedDownUntil = entity.defense.recovery.until
    const velocity = entity.movement.velocity
    entity.movement.velocity = { ...scale(flat(velocity), 0.22 + resistance * 0.78), y: Math.min(velocity.y, 0) }
    if (entity.role === 'pilot') {
      entity.defense.attackLockUntil = Math.max(entity.defense.attackLockUntil, entity.defense.recovery.until)
      entity.melee.heldSince = 0
      entity.melee.swing = undefined
    }
  }
  if (!grounded) receiveImpulse(entity, vec(0, -knockdown.strength * (accepted ? 1 : launchTuning.repeatedScale)))
  abilityCue(entity, 'knockdown', 'knockdown', chestPoint(entity))
}

function launchAbility(entity: Pilot, ability: ProjectileAbility, point: Vec3, direction: Vec3) {
  const state = entity.abilities
  projectilesFor(entity).ability.push({ id: ++state.projectileSequence, position: point, direction, ability,
    distance: 0, owner: entity.id, struck: [],
    ...(ability === 'bankShot' && { velocity: scale(direction, pilotAbilities.bankShot.speed) }) })
  abilityCue(entity, ability, 'cast', point, { to: plus(point, scale(direction, 0.7)) })
}

function abilityArea(entity: Pilot, ability: AbilityOfKind<'impulse' | 'plunge'>, point: Vec3, { direction, damage }: { direction?: Vec3; damage?: number }) {
  const definition = pilotAbilities[ability]
  const { kind, radius } = definition
  abilityCue(entity, ability, kind === 'plunge' ? 'impact' : 'cast', point, { radius, to: direction && plus(point, scale(direction, radius)) })
  let hits = 0
  for (const target of combatTargets(entity)) {
    if (isDead(target.health) || !canAffect(entity, target)) continue
    const center = areaTargetPoint(target, point)
    const offset = minus(center, point)
    const distance = length(offset)
    if (distance > radius || !visible(entity, point, center)) continue
    if (kind === 'impulse' && (!direction || dot(unit(offset), direction) < Math.cos(definition.halfAngle)
      || target.structure)) continue
    hits++
    const away = unit(flat(offset))
    if (kind === 'plunge') {
      applyDamage(entity, { source: entity.id, target: target.id, point: center, amount: damage ?? definition.damage,
        delivery: 'ability' })
      if (!isDead(target.health)) abilityImpulse(target, plus(scale(away, 3), vec(0, definition.lift)), true)
    } else {
      abilityImpulse(target, scale(unit(plus(away, vec(0, 0.36))), definition.strength), true)
      abilityCue(entity, ability, 'impact', center)
    }
  }
  entity.abilities.stats.hits += hits
  if (!hits) entity.abilities.stats.misses++
}
