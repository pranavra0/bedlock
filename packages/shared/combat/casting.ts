import { stressTerrain } from './fracture'
import { stageSurface, cut, hasClearPath, canPlace, groundPosition } from '../physics/stage'
import { displacementDistance } from '../movement/motor'
import { startPlunge } from '../movement/plunge'
import { meteorContains, meteorOrigin, meteorPlan } from './meteor'
import { pushDummy, practiceEasyCastTargets, type Dummy } from './practice'
import { aimPose, directionOf, facingOf, type AimInput, validateAim } from './aim'
import { clamp, isDead, seconds, ticks } from './rules'
import { type Pilot, chestPoint, emitCombat, otherPilots } from './combatant'
import {
  type MirrorBarrier,
  type MeteorLanding,
  type EasyCastTarget,
  type CastRejection,
  easyCastPoint,
  type CastSolution,
  meteorDamage,
  type KnockdownMark,
  type ProjectileAbility,
} from './abilities'
import { plus, scale, type Vec3, length, minus, dot, unit, reject, vec, flat } from '../movement/math'
import { pilotAbilities, type Ability, isAbilitySlot } from '../../content/abilities/pilot'
import type { CombatEvent, CombatInput } from './combat-input'
import { traceShot, combatTargets, areaContact, areaTargetPoint, canAffect, strikeOrigin, abilityImpulse } from './hitboxes'
import { knockdownAvailableAt, receiveImpulse } from './motion'
import { projectileWall, abilityShapes, projectileTerrain, launchProjectile } from './projectiles'
import { bankStep, bounce } from './trajectory'
import { attacksBlocked, showingHeavyWindup } from './weapons'
import { launchTuning, acceptLaunch } from './recovery'
import { applyDamage } from './damage'
import { aimGrapple, attachGrapple, releaseGrapple } from './grapple'

export function mirrorBarrier(entity: Pilot): MirrorBarrier | undefined {
  const until = entity.abilities.mirrorUntil
  if (isDead(entity.vitals) || entity.world.tick >= until) return
  const direction = directionOf(entity.state.aim.yaw, entity.state.aim.pitch)
  return { until, direction, point: plus(chestPoint(entity), scale(direction, pilotAbilities.mirror.offset)) }
}

export function abilityRemaining(entity: Pilot, ability: Ability) { return seconds((entity.abilities.readyAt[ability] ?? 0) - entity.world.tick) }

export function equipAbility(entity: Pilot, ability: Ability, replace?: number) {
  if (entity.role !== 'pilot' || entity.abilities.slots.includes(ability)) return false
  const empty = entity.abilities.slots.indexOf(null)
  const slot = empty >= 0 ? empty : replace
  if (!isAbilitySlot(slot)) return false
  if (entity.abilities.slots[slot] === 'grapple') releaseGrapple(entity)
  entity.abilities.slots[slot] = ability
  const { acquired } = entity.abilities.stats
  acquired[ability] = (acquired[ability] ?? 0) + 1
  return true
}

export function abilityCue(entity: Pilot, ability: Ability, cue: Extract<CombatEvent, { type: 'ability' }>['cue'], point: Vec3, details: { to?: Vec3; radius?: number; duration?: number } = {}) {
  emitCombat(entity, { type: 'ability', ability, cue, point, source: entity.id, ...details })
}

function abilityAim(entity: Pilot, range: number, aim: AimInput, from: Vec3, aimAtTarget: boolean) {
  const { origin, direction } = aimPose(entity.state.aimRig, entity.movement, entity.movement.position, aim, 0)
  const point = traceShot(entity, origin, direction, range + length(minus(origin, from)), aimAtTarget ? combatTargets(entity) : []).point
  const offset = minus(point, from)
  return dot(offset, direction) > cut ? unit(offset) : direction
}

function targetSolution(entity: Pilot, candidates: readonly EasyCastTarget[], aim: AimInput, requestedId?: string) {
  const { range, halfAngle } = pilotAbilities.knockdown
  const from = chestPoint(entity)
  const { origin, direction } = aimPose(entity.state.aimRig, entity.movement, entity.movement.position, aim, 0)
  let best: { target: EasyCastTarget; reason?: CastRejection } | undefined
  let bestScore = -Infinity
  for (const target of candidates) {
    if (requestedId !== undefined && target.id !== requestedId) continue
    const distance = length(minus(target.point, from))
    const alignment = dot(unit(minus(target.point, origin)), direction)
    const angle = halfAngle + (requestedId !== undefined ? 0.045 : 0)
    if (alignment < Math.cos(angle)) continue
    const reason = distance > range ? 'Out of range' : !hasClearPath(entity.world.terrain, from, target.point) || !hasClearPath(entity.world.terrain, origin, target.point)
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
  const observed = entity.world.observed.flatMap(peer => peer.aimTarget ? [peer.aimTarget] : [])
  return [...practiceEasyCastTargets(entity), ...observed, ...peers
    .filter(peer => !isDead(peer.vitals) && entity.world.policy.allowsDamage(entity.id, peer.id))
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

export function solveCast(entity: Pilot, ability: Ability, aim = entity.state.aim, candidates?: readonly EasyCastTarget[], requestedId?: string) {
  return planCast(entity, ability, aim, candidates, requestedId).solution
}

function planCast(entity: Pilot, ability: Ability, aim: AimInput, candidates?: readonly EasyCastTarget[], requestedId?: string) {
  aim = validateAim(aim)
  const m = entity.movement
  const from = chestPoint(entity)
  const direction = directionOf(aim.yaw, aim.pitch)
  const result: CastSolution = { ability, from, direction, to: from }
  const definition = pilotAbilities[ability]
  const { tick } = entity.world
  const state = entity.abilities
  let apply: () => void
  switch (definition.kind) {
    case 'projectile': {
      if (ability === 'rail') {
        const lane = railLane(entity, aim)
        Object.assign(result, lane, railEndpoint(entity, lane.from, lane.direction))
        apply = () => {
          state.rail = { ...lane, at: tick + ticks(definition.windup), lockAt: tick + ticks(definition.windup - definition.lockTime) }
          abilityCue(entity, ability, 'charge', lane.from, { duration: definition.windup })
        }
      } else {
        result.direction = abilityAim(entity, definition.range, aim, from, false)
        Object.assign(result, bankPath(entity, from, result.direction))
        apply = () => launchAbility(entity, 'bankShot', from, result.direction)
      }
      result.radius = definition.radius
      break
    }
    case 'dodgeball': {
      const { radius, speed, duration } = definition
      const { terrain, arenaBounds } = entity.world
      const heading = facingOf(aim.yaw)
      const vertical = clamp(direction.y, -0.35, 0.78)
      result.direction = plus(scale(heading, Math.sqrt(1 - vertical * vertical)), vec(0, vertical))
      result.radius = radius
      const position = [0.16, 1.5].flatMap(lift => [radius + 1.2, radius * 0.6, 0].map(distance => {
        const point = plus(plus(m.position, vec(0, radius + lift)), scale(heading, distance))
        if (arenaBounds) {
          const x = arenaBounds.x - radius - 0.08
          const z = arenaBounds.z - radius - 0.08
          point.x = clamp(point.x, -x, x)
          point.z = clamp(point.z, -z, z)
        }
        return point
      })).find(point => hasClearPath(terrain, from, point) && canPlace(terrain, point, radius))
      if (position) result.to = position
      else result.reason = 'Blocked by cover'
      apply = () => {
        launchProjectile(entity, { kind: 'ability', ability: 'dodgeball', id: ++state.projectileSequence,
          owner: entity.id, position: result.to, direction: result.direction, distance: 0, struck: [],
          velocity: scale(result.direction, speed), until: tick + ticks(duration) })
        abilityCue(entity, 'dodgeball', 'cast', result.to)
      }
      break
    }
    case 'mirror':
      result.to = plus(from, scale(direction, definition.offset))
      result.radius = definition.radius
      apply = () => {
        state.mirrorUntil = tick + ticks(definition.duration)
        abilityCue(entity, ability, 'cast', result.to)
      }
      break
    case 'impulse':
      result.to = plus(from, scale(direction, definition.radius))
      result.radius = definition.radius
      apply = () => {
        receiveImpulse(entity, scale(direction, -definition.recoil), false, true)
        kickbackArea(entity, from, direction)
      }
      break
    case 'easyCast': {
      const target = targetSolution(entity, candidates ?? easyCastTargets(entity), aim, requestedId)
      result.target = target?.target
      result.to = target?.target.point ?? plus(from, scale(direction, definition.range))
      result.reason = target?.reason ?? (!result.target ? 'No target' : undefined)
      apply = () => {
        const id = result.target!.id
        const target = entity.world.pilots.get(id) ?? entity.world.dummies.get(id)
        if (target) markedState(target).mark = { source: entity.id, revision: entity.state.revision, at: tick + ticks(definition.delay) }
        abilityCue(entity, ability, 'marked', result.to, { duration: definition.delay })
      }
      break
    }
    case 'pad':
    case 'field': {
      result.direction = abilityAim(entity, definition.range, aim, from, false)
      const { terrain } = entity.world
      const hit = stageSurface(terrain, from, result.direction, definition.range)
      const distance = hit?.timeOfImpact ?? definition.range
      result.to = plus(from, scale(result.direction, distance))
      result.radius = definition.radius
      if (definition.kind === 'field') {
        if (hit) {
          const base = plus(result.to, scale(hit.normal, 0.12))
          const headroom = stageSurface(terrain, base, vec(0, 1), 4.5)?.timeOfImpact ?? 4.5
          result.to = plus(base, vec(0, Math.max(0, headroom - 0.3)))
        }
        if (distance < 0.45 || !canPlace(terrain, result.to, 0.06)) result.reason = 'Blocked by cover'
      } else if (!hit) result.reason = 'No placement surface'
      else if (distance < 0.38) result.reason = 'Blocked by cover'
      else {
        result.normal = hit.normal
        const tangent = unit(reject(result.direction, hit.normal))
        result.exit = unit(plus(plus(hit.normal, scale(tangent, 0.48)), vec(0, 0.58)))
        result.to = plus(result.to, scale(hit.normal, 0.045))
      }
      apply = () => {
        const until = tick + ticks(definition.duration)
        if (definition.kind === 'field') state.field = { point: result.to, until }
        else state.pad = { source: entity.id, point: result.to, direction: result.exit!, normal: result.normal!, until }
        abilityCue(entity, ability, 'cast', result.to, { radius: definition.radius })
      }
      break
    }
    case 'grapple':
      if (state.grapple) result.reason = 'Action in progress'
      else aimGrapple(entity, aim, result)
      apply = () => attachGrapple(entity, result)
      break
    case 'dash': {
      const dashDirection = m.grounded && dot(direction, m.surfaceNormal) <= 0
        ? unit(reject(facingOf(aim.yaw), m.surfaceNormal)) : direction
      const distance = displacementDistance(m, dashDirection, definition.range)
      result.direction = dashDirection
      result.to = plus(from, scale(dashDirection, distance))
      result.blocked = distance < definition.range
      if (distance < definition.minimum) result.reason = 'Blocked by cover'
      apply = () => {
        state.dash = { direction: dashDirection, distance, until: tick + ticks(definition.duration) }
        m.velocity = scale(dashDirection, Math.min(16, length(m.velocity) * 0.65))
        abilityCue(entity, ability, 'cast', from, { to: result.to, duration: definition.duration })
      }
      break
    }
    case 'plunge': {
      const { target, direction, landing } = meteorPlan(entity, aim)
      result.radius = definition.radius
      if (landing) {
        result.landing = landing
        result.to = landing.point
        result.damage = meteorDamage(m.position.y - landing.point.y)
      }
      apply = () => {
        startPlunge(m, target, direction)
        state.landing = landing
        abilityCue(entity, ability, 'cast', from, { to: landing?.point, radius: definition.radius })
      }
      break
    }
  }
  if (abilityRemaining(entity, ability)) result.reason = 'Cooldown'
  else if (attacksBlocked(entity)) result.reason = 'Attack recovery'
  else if (m.rocket.plunge > 0 || m.rocket.recovery > 0 || entity.abilities.dash) result.reason = 'Action in progress'
  else if ((definition.kind === 'dash' || definition.kind === 'plunge')
    && (showingHeavyWindup(entity) || entity.state.swordSwing?.heavy)) result.reason = 'Action in progress'
  return { solution: result, apply }
}

export function resolveAbilities(entity: Pilot, input: CombatInput) {
  const state = entity.abilities
  if (entity.meteorImpact) {
    meteorImpact(entity, entity.meteorImpact)
    entity.meteorImpact = undefined
  }
  const rail = state.rail
  if (rail) {
    if (entity.world.tick <= rail.lockAt) Object.assign(rail, railLane(entity, entity.state.aim))
    if (entity.world.tick >= rail.at) {
      if (hasClearPath(entity.world.terrain, chestPoint(entity), rail.from)) launchAbility(entity, 'rail', rail.from, rail.direction)
      else {
        state.stats.terrain++
        state.stats.misses++
        abilityCue(entity, 'rail', 'impact', chestPoint(entity))
      }
      state.rail = undefined
    }
  }
  if (!isAbilitySlot(input.abilitySlot) || input.replaceAbility) return
  const ability = state.slots[input.abilitySlot]
  if (ability === 'grapple' && !input.grappleHeld) return
  state.stats.attempts++
  const plan = ability && (!input.expectedAbility || ability === input.expectedAbility)
    && planCast(entity, ability, input.abilityAim ?? entity.state.aim, undefined, input.abilityTarget)
  const reason = !plan ? 'Slot changed' : plan.solution.reason
  if (!plan || !ability || reason) {
    state.stats.rejected++
    state.rejection = { slot: input.abilitySlot, reason: reason ?? 'Slot changed', at: entity.world.tick }
    return
  }
  state.rejection = undefined
  plan.apply()
  state.readyAt[ability] = entity.world.tick + ticks(pilotAbilities[ability].cooldown)
  state.stats.casts[ability] = (state.stats.casts[ability] ?? 0) + 1
}

function markedState(target: Pilot | Dummy) {
  return target.kind === 'pilot' ? target.abilities : target
}

export function advanceMark(entity: Pilot) {
  const mark = entity.abilities.mark
  if (mark) advanceKnockdown(entity, entity.world.pilots.get(mark.source), entity.world)
  for (const dummy of entity.world.dummies.values()) advanceKnockdown(dummy, entity, entity.world)
}

function advanceKnockdown(target: Pilot | Dummy, source: Pilot | undefined, { tick, terrain, authoritative }: Pilot['world']) {
  const state = markedState(target)
  const mark = state.mark
  if (!mark) return
  if (!source) {
    if (authoritative || tick >= mark.at) state.mark = undefined
    return
  }
  const point = strikeOrigin(target)
  const invalid = isDead(source.vitals) || source.state.revision !== mark.revision || isDead(target.vitals)
  const exposed = !invalid && hasClearPath(terrain, chestPoint(source), point)
  if (exposed) mark.hiddenSince = undefined
  else if (!invalid) mark.hiddenSince ??= tick
  if (invalid || !exposed && (tick >= mark.at || tick - mark.hiddenSince! + 1 >= ticks(pilotAbilities.knockdown.coverTime))) {
    state.mark = undefined
    source.abilities.stats.misses++
  } else if (tick >= mark.at) {
    state.mark = undefined
    source.abilities.stats.hits++
    if (target.kind === 'pilot') applyKnockdown(target)
    else {
      target.knockedDownUntil = tick + ticks(launchTuning.resistance)
      const airborne = !groundPosition(terrain, target.position, 0.5)
      target.velocity = scale(flat(target.velocity), 0.22)
      if (airborne) pushDummy(target, vec(0, -pilotAbilities.knockdown.strength))
      abilityCue(source, 'knockdown', 'knockdown', point)
    }
  }
}

function applyKnockdown(entity: Pilot) {
  const { knockdown } = pilotAbilities
  const resistance = entity.movement.tuning.propulsionResistance
  const grounded = entity.movement.grounded
  const duration = grounded ? knockdown.groundDuration : knockdown.duration
  const accepted = acceptLaunch(entity.state.recovery, entity.world.tick, duration, launchTuning.resistance + resistance * 1.7)
  if (accepted) {
    releaseGrapple(entity)
    entity.state.recovery.canRebound = false
    entity.abilities.knockedDownUntil = entity.state.recovery.until
    const velocity = entity.movement.velocity
    entity.movement.velocity = { ...scale(flat(velocity), 0.22 + resistance * 0.78), y: Math.min(velocity.y, 0) }
    if (entity.role === 'pilot') {
      entity.state.attackLockUntil = Math.max(entity.state.attackLockUntil, entity.state.recovery.until)
      entity.state.meleeSince = 0
      entity.state.swordSwing = undefined
    }
  }
  if (!grounded) receiveImpulse(entity, vec(0, -knockdown.strength * (accepted ? 1 : launchTuning.repeatedScale)))
  abilityCue(entity, 'knockdown', 'knockdown', chestPoint(entity))
}

function launchAbility(entity: Pilot, ability: ProjectileAbility, point: Vec3, direction: Vec3) {
  const state = entity.abilities
  launchProjectile(entity, { kind: 'ability', id: ++state.projectileSequence, position: point, direction, ability,
    distance: 0, owner: entity.id, struck: [],
    ...(ability === 'bankShot' && { velocity: scale(direction, pilotAbilities.bankShot.speed) }) })
  abilityCue(entity, ability, 'cast', point, { to: plus(point, scale(direction, 0.7)) })
}

function kickbackArea(entity: Pilot, point: Vec3, direction: Vec3) {
  const { radius, halfAngle, strength } = pilotAbilities.kickback
  abilityCue(entity, 'kickback', 'cast', point, { radius, to: plus(point, scale(direction, radius)) })
  let hits = 0
  for (const target of combatTargets(entity)) {
    if (target.kind === 'structure') continue
    const center = areaTargetPoint(target, point)
    const contact = areaContact(entity, target, point, radius, center)
    if (!contact || dot(unit(contact.offset), direction) < Math.cos(halfAngle)) continue
    hits++
    const away = unit(flat(contact.offset))
    abilityImpulse(target, scale(unit(plus(away, vec(0, 0.36))), strength), true)
    abilityCue(entity, 'kickback', 'impact', center)
  }
  entity.abilities.stats.hits += hits
  if (!hits) entity.abilities.stats.misses++
}

function meteorImpact(entity: Pilot, landing: MeteorLanding & { damage: number }) {
  const { point, direction, damage } = landing
  const { radius, waveRange, lift } = pilotAbilities.meteor
  const origin = meteorOrigin(point)
  stressTerrain(entity.world, origin, damage * 3.7, radius)
  abilityCue(entity, 'meteor', 'impact', point, { radius, to: plus(point, scale(direction, waveRange)) })
  let hits = 0
  for (const target of combatTargets(entity)) {
    if (isDead(target.vitals) || !canAffect(entity, target)) continue
    const center = areaTargetPoint(target, origin)
    if (!meteorContains(landing, center) || !hasClearPath(entity.world.terrain, origin, center)) continue
    hits++
    applyDamage(entity, { source: entity.id, target: target.id, point: center, amount: damage, delivery: 'ability' })
    const away = unit(flat(minus(center, point)))
    if (!isDead(target.vitals)) abilityImpulse(target, plus(scale(away, 3), vec(0, lift)), true)
  }
  entity.abilities.stats.hits += hits
  if (!hits) entity.abilities.stats.misses++
}
