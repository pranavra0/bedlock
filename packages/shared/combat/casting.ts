import { pilotWeapons } from '../../content/weapons/pilot'
import { firmware } from '../../content/combat/modifications'
import { hasFirmware, refundSacrifice } from './modifications'
import { cardAbility, cardWeapon, consumeCard, selectedCard } from './pilot'
import { cancelActionMotion, directionalCharge, landingAttack } from './operator-actions'
import { cancelPlunge } from '../movement/plunge'
import { abilityCue } from './events'
import { stressTerrain } from './fracture'
import { stageSurface, cut, hasClearPath, canPlace, groundPosition } from '../physics/stage'
import { displacementDistance } from '../movement/motor'
import { startPlunge } from '../movement/plunge'
import { meteorContains, meteorOrigin, meteorPlan } from './meteor'
import { practiceEasyCastTargets } from './practice'
import type { Dummy } from './practice-targets'
import { chestPoint, aimPose, directionOf, facingOf, type AimInput, validateAim } from './aim'
import { clamp, isDead, ticks } from './rules'
import { type Pilot, interruptSword, otherPilots } from './combatant'
import {
  type LandingPreview,
  type EasyCastTarget,
  type CastRejection,
  easyCastPoint,
  type CastSolution,
  meteorDamage,
  type KnockdownMark,
  type ProjectileAbility,
} from './abilities'
import { plus, scale, type Vec3, length, minus, dot, unit, reject, vec, flat } from '../movement/math'
import { pilotAbilities, type EquippableAbility } from '../../content/abilities/pilot'
import type { CombatInput } from './combat-input'
import { traceShot, combatTargets, areaTargetPoint, canAffect, strikeOrigin, sphereShape } from './hitboxes'
import { isHostileImpulse, knockdownAvailableAt } from './reaction'
import { projectileWall, launchFlight } from './projectiles'
import { forecastBallistic } from './trajectory'
import { attacksBlocked, showingHeavyWindup } from './weapons'
import { beginRecovery, clearPursuit, dashState } from './recovery'
import { launchTuning, pilotDash } from '../../content/combat/pilot'
import { applyDamage } from './damage'
import { releaseGrapple } from './grapple'
import { aimTarget, operatorMotor, practiceMotor, type ImpulseCause } from './components'
import { attachedReflector, chargeOf, chargedShot, dashMotion, dashOf, descentMark, forcedDescent, landingImpact, setLanding } from './effects'
import type { CombatWorld } from './world'
import { impulseBody, spawnForceField, spawnRedirectSurface, spatialImpulse } from './spatial'
import type { FlightDefinition } from '../../content/weapons/projectiles'
import { TICK } from '../movement/tuning'

function abilityAim(entity: Pilot, range: number, aim: AimInput, from: Vec3, aimAtTarget: boolean) {
  const { origin, direction } = aimPose(entity.look.aimRig, entity.movement, entity.movement.position, aim, 0)
  const point = traceShot(entity, origin, direction, range + length(minus(origin, from)), aimAtTarget ? combatTargets(entity) : []).point
  const offset = minus(point, from)
  return dot(offset, direction) > cut ? unit(offset) : direction
}

function targetSolution(entity: Pilot, candidates: readonly EasyCastTarget[], aim: AimInput,
  { range, halfAngle }: AbilityDefinition<'easyCast'>, requestedId?: string) {
  const from = chestPoint(entity.movement)
  const { origin, direction } = aimPose(entity.look.aimRig, entity.movement, entity.movement.position, aim, 0)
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
  const observed = entity.world.entities.values(aimTarget)
  return [...practiceEasyCastTargets(entity), ...observed, ...peers
    .filter(peer => !isDead(peer.vitals) && entity.world.policy.allowsDamage(entity.id, peer.id))
    .map(peer => ({ id: peer.id, point: easyCastPoint(peer.movement.position, peer.movement.height),
      availableAt: knockdownAvailableAt(peer) }))]
}

function projectileLane(entity: Pilot, aim: AimInput, definition: FlightDefinition & { loft?: number }, aimAtTarget: boolean) {
  const from = chestPoint(entity.movement)
  const corrected = abilityAim(entity, definition.range!, aim, from, aimAtTarget)
  if (!definition.loft) return { from, direction: corrected }
  const yaw = Math.atan2(-corrected.x, -corrected.z)
  const pitch = Math.min(Math.PI / 2, Math.asin(clamp(corrected.y, -1, 1)) + definition.loft)
  return { from, direction: directionOf(yaw, pitch) }
}

export function chargeEndpoint(entity: Pilot, { ability, from, direction }: import('./abilities').RailCharge) {
  return flightEndpoint(entity, from, direction, pilotAbilities[ability])
}

function flightEndpoint(entity: Pilot, from: Vec3, direction: Vec3, definition: FlightDefinition) {
  const range = definition.range!
  const distance = projectileWall(entity, { position: from, direction }, sphereShape(definition.radius), range)
  return { to: plus(from, scale(direction, distance ?? range)), blocked: distance !== undefined }
}

function ballisticPath(entity: Pilot, from: Vec3, direction: Vec3, definition: FlightDefinition) {
  const velocity = scale(direction, definition.speed)
  const gravity = definition.gravity ?? 0
  const life = definition.duration === undefined ? Infinity : ticks(definition.duration)
  const { path, distances, distance, normal } = forecastBallistic(entity.world, definition, from, velocity, gravity,
    definition.range ?? Infinity, life, life)
  const config = definition.terminalGuidance
  const last = path.length - 1
  const descending = gravity > 0 ? Math.floor(velocity.y / (gravity * TICK)) + 1 : Infinity
  const first = config ? Math.max(config.minimumAge, descending, last - config.lookahead) : last
  const assistFrom = config && first < last ? Math.max(distances[first], distance - config.corridorLength) : undefined
  const end = path[last]
  return { to: normal ? minus(end, scale(normal, definition.radius)) : end, path, assistFrom, normal, blocked: Boolean(normal) }
}

function throwablePlacement(entity: Pilot, aim: AimInput, result: CastSolution, radius: number) {
  const { terrain, arenaBounds } = entity.world
  const heading = facingOf(aim.yaw)
  const vertical = clamp(result.direction.y, -0.35, 0.78)
  result.direction = plus(scale(heading, Math.sqrt(1 - vertical * vertical)), vec(0, vertical))
  const position = [0.16, 1.5].flatMap(lift => [radius + 1.2, radius * 0.6, 0].map(distance => {
    const point = plus(plus(entity.movement.position, vec(0, radius + lift)), scale(heading, distance))
    if (arenaBounds) {
      const x = arenaBounds.x - radius - 0.08
      const z = arenaBounds.z - radius - 0.08
      point.x = clamp(point.x, -x, x)
      point.z = clamp(point.z, -z, z)
    }
    return point
  })).find(point => hasClearPath(terrain, result.from, point) && canPlace(terrain, point, radius))
  if (position) result.to = position
  else result.reason = 'Blocked by cover'
}

type Definition = (typeof pilotAbilities)[EquippableAbility]
type AbilityDefinition<Kind extends Definition['kind']> = Extract<Definition, { kind: Kind }>

function planProjectile(entity: Pilot, aim: AimInput, result: CastSolution, definition: AbilityDefinition<'projectile'>, preview: boolean) {
  const ability = result.ability as ProjectileAbility
  const { tick } = entity.world
  result.radius = definition.radius
  if ('placement' in definition && definition.placement === 'clearance') {
    throwablePlacement(entity, aim, result, definition.radius)
    return () => launchAbility(entity, ability, result.to, result.direction, true)
  }
  const lane = projectileLane(entity, aim, definition, definition.windup > 0)
  Object.assign(result, lane)
  if (preview) Object.assign(result, 'gravity' in definition
    ? ballisticPath(entity, lane.from, lane.direction, definition)
    : flightEndpoint(entity, lane.from, lane.direction, definition))
  return () => {
    if (!definition.windup) {
      launchAbility(entity, ability, lane.from, lane.direction)
      return
    }
    const scale = entity.build.overclockArmed ? firmware.overclock.startupScale : 1
    const windup = definition.windup * scale
    entity.world.entities.set(entity.id, chargedShot, { ...lane, ability, at: tick + ticks(windup),
      lockAt: tick + ticks(Math.max(0, windup - definition.lockTime)) })
    abilityCue(entity, ability, 'charge', lane.from, { duration: windup })
  }
}

function planPlacement(entity: Pilot, aim: AimInput, result: CastSolution, definition: AbilityDefinition<'pad' | 'field'>) {
  const { from, ability } = result
  const { tick } = entity.world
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
  return () => {
    const until = tick + ticks(definition.duration)
    if (definition.kind === 'field') {
      spawnForceField(entity.world, entity.id, result.to, until, { radius: definition.radius, strength: definition.strength, cue: ability }, ability)
    } else {
      spawnRedirectSurface(entity.world, entity.id, result.to, until, { direction: result.exit!, normal: result.normal!,
        radius: definition.radius, speed: definition.speed, reuse: ticks(definition.reuse), cue: ability }, ability)
    }
    abilityCue(entity, ability, 'cast', result.to, { radius: definition.radius })
  }
}

export function solveCast(entity: Pilot, ability: EquippableAbility, aim = entity.look.aim, candidates?: readonly EasyCastTarget[], requestedId?: string) {
  return planCast(entity, ability, aim, candidates, requestedId, true).solution
}

function planCast(entity: Pilot, ability: EquippableAbility, aim: AimInput, candidates?: readonly EasyCastTarget[], requestedId?: string, preview = false) {
  aim = validateAim(aim)
  const m = entity.movement
  const from = chestPoint(entity.movement)
  const direction = directionOf(aim.yaw, aim.pitch)
  const result: CastSolution = { ability, from, direction, to: from }
  const definition = pilotAbilities[ability]
  const { tick } = entity.world
  let apply: () => void
  switch (definition.kind) {
    case 'projectile':
      apply = planProjectile(entity, aim, result, definition, preview)
      break
    case 'mirror':
      result.to = plus(from, scale(direction, definition.offset))
      result.radius = definition.radius
      apply = () => {
        entity.world.entities.set(entity.id, attachedReflector, { until: tick + ticks(definition.duration),
          offset: definition.offset, radius: definition.radius, cue: ability })
        abilityCue(entity, ability, 'cast', result.to)
      }
      break
    case 'impulse':
      result.to = plus(from, scale(direction, definition.radius))
      result.radius = definition.radius
      apply = () => {
        impulseBody(entity.world, entity.id, {
          vector: scale(direction, -definition.recoil), strong: false, cause: { kind: 'actor', source: entity.id },
        })
        kickbackArea(entity, ability, definition, from, direction)
      }
      break
    case 'easyCast': {
      const target = targetSolution(entity, candidates ?? easyCastTargets(entity), aim, definition, requestedId)
      result.target = target?.target
      result.to = target?.target.point ?? plus(from, scale(direction, definition.range))
      result.reason = target?.reason ?? (!result.target ? 'No target' : undefined)
      apply = () => {
        const id = result.target!.id
        const target = entity.world.entities.get(id, operatorMotor) ?? entity.world.entities.get(id, practiceMotor)
        if (target) entity.world.entities.set(id, descentMark, { source: entity.id, revision: entity.life.revision, at: tick + ticks(definition.delay) })
        abilityCue(entity, ability, 'marked', result.to, { duration: definition.delay })
      }
      break
    }
    case 'pad':
    case 'field':
      apply = planPlacement(entity, aim, result, definition)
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
        entity.world.entities.set(entity.id, dashMotion, { direction: dashDirection, distance,
          until: tick + ticks(definition.duration), speed: definition.range / definition.duration, exitSpeed: definition.exitSpeed })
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
        setLanding(entity, landing?.point, direction)
        abilityCue(entity, ability, 'cast', from, { to: landing?.point, radius: definition.radius })
      }
      break
    }
  }
  if (attacksBlocked(entity)) result.reason = 'Attack recovery'
  else if (m.rocket.plunge > 0 || m.rocket.recovery > 0 || dashOf(entity) || chargeOf(entity)) result.reason = 'Action in progress'
  else if (definition.kind === 'dash' && dashState(entity)?.readyAt === tick + pilotDash.rearmTicks) {
    // The pilot burst resolves in pre-motion, ahead of equipment activation.
    result.reason = 'Action in progress'
  } else if ((definition.kind === 'dash' || definition.kind === 'plunge')
    && (showingHeavyWindup(entity) || entity.swordControl.swordSwing?.heavy)) result.reason = 'Action in progress'
  return { solution: result, apply }
}

export function resolveAbilities(entity: Pilot, input: CombatInput) {
  const state = entity.abilities
  const impact = entity.world.entities.get(entity.id, landingImpact)
  if (impact && 'damage' in impact) {
    meteorImpact(entity, impact)
    const { speed, minimumDrop, radius, strength } = firmware.aftershock
    if (!entity.world.prediction && entity.movement.plungeImpactSpeed >= speed
      && entity.movement.plungeDrop >= minimumDrop && hasFirmware(entity, 'aftershock')) {
      spatialImpulse(entity.world, entity.id, impact.point, (_, offset) => {
        const distance = length(offset)
        if (distance >= radius) return
        return scale(unit(plus(offset, vec(0, 0.5))), strength * (1 - distance / radius))
      })
      abilityCue(entity, 'meteor', 'bounce', impact.point, { radius })
    }
    entity.world.entities.remove(entity.id, landingImpact)
  }
  const rail = chargeOf(entity)
  if (rail) {
    if (entity.world.tick <= rail.lockAt) Object.assign(rail, projectileLane(entity, entity.look.aim, pilotAbilities[rail.ability], true))
    if (entity.world.tick >= rail.at) {
      if (hasClearPath(entity.world.terrain, chestPoint(entity.movement), rail.from)) launchAbility(entity, rail.ability, rail.from, rail.direction)
      else {
        state.stats.terrain++
        state.stats.misses++
        abilityCue(entity, rail.ability, 'impact', chestPoint(entity.movement))
      }
      entity.world.entities.remove(entity.id, chargedShot)
      return true
    }
  }
  const arsenal = entity.weaponControl.arsenal
  const card = selectedCard(arsenal)
  if (input.selectCard !== undefined || !input.castCard || !card || card.id !== input.cardId) return false
  const ability = cardAbility(card)
  state.stats.attempts++
  const plan = planCast(entity, ability, input.abilityAim ?? entity.look.aim, undefined, input.abilityTarget)
  const reason = plan.solution.reason
  if (reason) {
    state.stats.rejected++
    state.rejection = { reason, at: entity.world.tick }
    return false
  }
  state.rejection = undefined
  plan.apply()
  delete entity.build.overclockArmed
  refundSacrifice(entity, card.ammo + card.reserve, pilotWeapons[cardWeapon(card)].magazine)
  if (hasFirmware(entity, 'overclock')) entity.build.overclockArmed = true
  consumeCard(arsenal, card)
  state.stats.casts[ability] = (state.stats.casts[ability] ?? 0) + 1
  return true
}

export function advanceMarks(world: CombatWorld) {
  for (const [id, mark] of world.entities.query(descentMark)) {
    const target = world.entities.get(id, operatorMotor) ?? world.entities.get(id, practiceMotor)
    if (!target) continue
    const source = world.entities.get(mark.source, operatorMotor)
    advanceKnockdown(target, source, mark, world)
  }
}

function advanceKnockdown(target: Pilot | Dummy, source: Pilot | undefined, mark: KnockdownMark,
  { tick, terrain, authoritative, entities }: CombatWorld) {
  if (!source) {
    if (authoritative || tick >= mark.at) entities.remove(target.id, descentMark)
    return
  }
  const point = strikeOrigin(target)
  const cause = { kind: 'actor', source: mark.source } as const
  const invalid = isDead(source.vitals) || source.life.revision !== mark.revision || isDead(target.vitals)
    || target.kind === 'pilot' && !isHostileImpulse(target, cause)
  const exposed = !invalid && hasClearPath(terrain, chestPoint(source.movement), point)
  if (exposed) mark.hiddenSince = undefined
  else if (!invalid) mark.hiddenSince ??= tick
  if (invalid || !exposed && (tick >= mark.at || tick - mark.hiddenSince! + 1 >= ticks(pilotAbilities.knockdown.coverTime))) {
    entities.remove(target.id, descentMark)
    source.abilities.stats.misses++
  } else if (tick >= mark.at) {
    entities.remove(target.id, descentMark)
    source.abilities.stats.hits++
    if (target.kind === 'pilot') applyKnockdown(target, cause)
    else {
      entities.set(target.id, forcedDescent, { until: tick + ticks(launchTuning.resistance) })
      const airborne = !groundPosition(terrain, target.position, 0.5)
      target.velocity = scale(flat(target.velocity), 0.22)
      if (airborne) impulseBody(target.world, target.id, {
        vector: vec(0, -pilotAbilities.knockdown.strength), strong: false, cause,
      })
      abilityCue(source, 'knockdown', 'knockdown', point)
    }
  }
}

function applyKnockdown(entity: Pilot, cause: ImpulseCause) {
  const { knockdown } = pilotAbilities
  const resistance = entity.movement.tuning.propulsionResistance
  const grounded = entity.movement.grounded
  const duration = grounded ? knockdown.groundDuration : knockdown.duration
  const accepted = beginRecovery(entity.defense.recovery, entity.world.tick, duration, launchTuning.resistance + resistance * 1.7)
  if (accepted) {
    const dash = dashState(entity)
    if (dash) delete dash.commitment
    clearPursuit(entity)
    releaseGrapple(entity)
    const { entities } = entity.world
    if (entities.get(entity.id, directionalCharge) || entities.get(entity.id, landingAttack)) {
      cancelActionMotion(entity)
      cancelPlunge(entity.movement)
      setLanding(entity, undefined, vec())
    }
    entity.world.entities.set(entity.id, forcedDescent, { until: entity.defense.recovery.until })
    const velocity = entity.movement.velocity
    entity.movement.velocity = { ...scale(flat(velocity), 0.22 + resistance * 0.78), y: Math.min(velocity.y, 0) }
    if (entity.role === 'pilot') {
      entity.defense.attackLockUntil = Math.max(entity.defense.attackLockUntil, entity.defense.recovery.until)
      interruptSword(entity)
    }
  }
  if (!grounded) impulseBody(entity.world, entity.id, {
    vector: vec(0, -knockdown.strength * (accepted ? 1 : launchTuning.repeatedScale)), strong: false, cause,
  })
  abilityCue(entity, 'knockdown', 'knockdown', chestPoint(entity.movement))
}

function launchAbility(entity: Pilot, ability: ProjectileAbility, point: Vec3, direction: Vec3, placement = false) {
  const definition: FlightDefinition = pilotAbilities[ability]
  launchFlight(entity, point, direction, definition, { kind: 'ability', ability })
  if (!definition.reportFlight) abilityCue(entity, ability, 'cast', point, placement ? undefined : { to: plus(point, scale(direction, 0.7)) })
}

function kickbackArea(entity: Pilot, ability: EquippableAbility, definition: { radius: number; halfAngle: number; strength: number },
  point: Vec3, direction: Vec3) {
  const { radius, halfAngle, strength } = definition
  abilityCue(entity, ability, 'cast', point, { radius, to: plus(point, scale(direction, radius)) })
  let hits = 0
  spatialImpulse(entity.world, entity.id, point, (_center, offset) => {
    if (length(offset) > radius || dot(unit(offset), direction) < Math.cos(halfAngle)) return
    return scale(unit(plus(unit(flat(offset)), vec(0, 0.36))), strength)
  }, center => {
    hits++
    abilityCue(entity, ability, 'impact', center)
  })
  entity.abilities.stats.hits += hits
  if (!hits) entity.abilities.stats.misses++
}

function meteorImpact(entity: Pilot, landing: LandingPreview & { damage: number }) {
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
    applyDamage(entity.world, { source: entity.id, target: target.id, point: center, amount: damage, delivery: 'ability' })
  }
  spatialImpulse(entity.world, entity.id, origin, center => {
    if (meteorContains(landing, center)) return plus(scale(unit(flat(minus(center, point))), 3), vec(0, lift))
  })
  entity.abilities.stats.hits += hits
  if (!hits) entity.abilities.stats.misses++
}
