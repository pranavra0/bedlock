import type { Pilot } from './combatant'
import { directionOf, facingOf } from './aim'
import { emitCombat } from './events'
import type { CombatInput } from './combat-input'
import { activeModifiers, damageEnergy, directionalCharge, landingAttack, sweepingStrike, type ActiveCharge } from './operator-actions'
import { attacksBlocked } from './weapons'
import { dashOf, landingImpact, setLanding } from './effects'
import { recovering } from './reaction'
import { clamp, isDead, ticks } from './rules'
import { flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { displacementContact, down, motorCenter, rayTerrain, slideAgainstTerrain } from '../movement/motor'
import { plungeLanding, startPlunge } from '../movement/plunge'
import { fallDeathY, TICK } from '../movement/tuning'
import { cut, hasClearPath } from '../physics/stage'
import { contactCandidates, sweepHitboxes } from './hitboxes'
import { compareEntities } from '../ecs/world'
import { queueImpulse } from './spatial'
import { applyDamage } from './damage'
import { detonate } from './impacts'
import { stressTerrain } from './fracture'

export function prepareActions(entity: Pilot, input: CombatInput, active: boolean) {
  const { id, world, movement: m } = entity
  const { entities, tick } = world
  const charge = entities.get(id, directionalCharge)
  const slam = entities.get(id, landingAttack)
  const strike = entities.get(id, sweepingStrike)
  // Half-ticks keep the 3/2 cooldown rate exact.
  const progress = activeModifiers(entity)?.mobilityProgress ?? 2
  if (charge) charge.cooldown = Math.max(0, charge.cooldown - progress)
  if (slam) slam.cooldown = Math.max(0, slam.cooldown - progress)
  if (strike?.swing && tick >= strike.swing.start + ticks(strike.profile.active)) strike.swing = undefined
  if (charge?.active && tick >= charge.active.start && !charge.active.direction) {
    const { yaw, pitch } = entity.look.aim
    const direction = charge.active.direction = directionOf(yaw, pitch)
    m.velocity = scale(direction, charge.profile.speed)
    if (direction.y > cut) {
      m.grounded = false
      m.coyoteTime = 0
    }
    emitCombat(entity, { type: 'action', action: 'charge', phase: 'active', point: m.position, direction, actionId: charge.active.actionId })
  }

  if (!active || charge?.active || m.rocket.plunge || m.rocket.recovery > 0
    || strike?.swing || dashOf(entity) || attacksBlocked(entity) || recovering(entity)) return
  const { yaw, pitch } = entity.look.aim
  const actionId = input.actionSequence || tick
  if (charge && !charge.cooldown && input.chargePressed) {
    const start = tick + ticks(charge.profile.windup)
    charge.active = { actionId, start, until: start + ticks(Math.min(charge.profile.active, charge.profile.maxActive)), struck: [] }
    charge.cooldown = 2 * ticks(charge.profile.cooldown)
    m.jumpBuffer = 0
    emitCombat(entity, { type: 'action', action: 'charge', phase: 'windup', point: m.position, direction: directionOf(yaw, pitch), actionId })
    return
  }
  if (slam && !slam.cooldown && input.slamPressed && !m.grounded) {
    const direction = facingOf(yaw)
    const ahead = plus(m.position, scale(direction, slam.profile.reach))
    const under = rayTerrain(m, ahead, down, Math.max(0, m.position.y - fallDeathY))
    const floor = under && under.normal.y >= m.physics.walkableNormal ? under
      : rayTerrain(m, m.position, down, Math.max(0, m.position.y - fallDeathY))
    if (!floor || floor.normal.y < m.physics.walkableNormal) return
    const origin = floor === under ? ahead : m.position
    const target = plus(origin, scale(down, floor.timeOfImpact))
    const landing = plungeLanding(m, target)
    if (landing && m.position.y - landing.y >= slam.profile.minDrop) {
      startPlunge(m, target, direction)
      setLanding(entity, landing, direction, slam.profile.radius)
      m.jumpBuffer = 0
      slam.started = tick
      slam.cooldown = 2 * ticks(slam.profile.cooldown)
      emitCombat(entity, { type: 'action', action: 'slam', phase: 'active', point: m.position, direction, actionId })
      return
    }
  }
  const energy = entities.get(id, damageEnergy)
  if (input.overdrivePressed && energy?.value === 100 && tick >= energy.until) {
    energy.value = 0
    energy.until = tick + ticks(energy.profile.duration)
    emitCombat(entity, { type: 'action', action: 'overdrive', phase: 'active', point: m.position, actionId })
    return
  }
  if (strike && tick >= strike.readyAt && (input.fire || input.fireHeld || input.melee || input.meleePressed)) {
    const { profile } = strike
    const empowered = tick >= strike.empoweredAt ? profile.empowered : undefined
    if (empowered) strike.empoweredAt = tick + ticks(empowered.interval)
    strike.swing = { actionId, start: tick + ticks(profile.windup), direction: directionOf(yaw, pitch), struck: [], splashed: [], empowered: Boolean(empowered) }
    strike.readyAt = tick + ticks(profile.interval)
    emitCombat(entity, { type: 'action', action: empowered ? 'seismic' : 'strike', phase: 'windup', point: m.position, actionId })
  }
}

export interface ChargeTravel {
  action: ActiveCharge
  from: Vec3
  to: Vec3
  terrainPoint?: Vec3
  endFraction?: number
}

export function moveCharge(entity: Pilot, externalImpulse?: Vec3): ChargeTravel | undefined {
  const { world, id, movement: m } = entity
  const charge = world.entities.get(id, directionalCharge)
  const action = charge?.active
  if (!charge || !action?.direction) return
  const from = motorCenter(m)
  const before = m.velocity
  if (externalImpulse) m.velocity = plus(m.velocity, externalImpulse)
  const direction = unit(m.velocity)
  const distance = Math.min(m.tuning.airMomentumLimit, length(m.velocity)) * TICK
  m.velocity = scale(direction, distance / TICK)
  const wall = displacementContact(m, direction, distance)
  const available = wall?.time_of_impact ?? distance
  slideAgainstTerrain(m, scale(direction, available), m.grounded, direction.y <= cut)
  const to = motorCenter(m)
  const blocked = available < distance - cut
    || (distance > cut && length(flat(direction)) > cut && length(minus(to, from)) < distance - 2 * cut)
  if (blocked || world.tick + 1 >= action.until) {
    charge.active = undefined
    m.velocity = scale(m.velocity, charge.profile.exitRatio)
    if (blocked) m.rocket.recovery = charge.profile.recovery
  }
  m.acceleration = scale(minus(m.velocity, before), 1 / TICK)
  m.mode = m.grounded ? 'Run' : 'Launch'
  return { action, from, to, terrainPoint: blocked ? wall?.witness1 : undefined }
}

export function collectCharge(entity: Pilot, travel?: ChargeTravel, starts?: ReadonlyMap<string, Vec3>) {
  if (!travel || entity.world.prediction) return
  const { world, id, movement: m } = entity
  const charge = world.entities.get(id, directionalCharge)
  if (!charge) return
  const delta = minus(travel.to, travel.from)
  const shape = m.height === m.tuning.standingHeight ? m.physics.standing : m.physics.crouching
  const hits = contactCandidates(world, id).flatMap(candidate => {
    if (travel.action.struck.includes(candidate.id)) return []
    const start = starts?.get(candidate.id) ?? candidate.position
    const targetTravel = scale(minus(candidate.position, start), travel.endFraction ?? 1)
    const relativeTravel = minus(delta, targetTravel)
    const distance = length(relativeTravel)
    const hit = sweepHitboxes(shape, travel.from, unit(relativeTravel), start, candidate.parts, distance)
    if (!hit) return []
    const time = distance > 1e-6 ? hit.time_of_impact / distance : 0
    const point = plus(travel.from, scale(delta, time))
    const targetPoint = plus(plus(start, scale(targetTravel, time)), candidate.parts[0].center)
    if (!hasClearPath(world.terrain, point, targetPoint)) return []
    return [{ ...candidate, point, time }]
  }).sort((a, b) => a.time - b.time || compareEntities(a.id, b.id))
  return { entity, charge, travel, hits }
}

export function resolveCharge({ entity, charge, travel, hits }: NonNullable<ReturnType<typeof collectCharge>>) {
  const { world, id } = entity
  const push = unit(plus(travel.action.direction!, vec(0, 0.35)))
  const bonus = activeModifiers(entity)?.outgoingImpulse ?? 1
  for (const hit of hits) {
    travel.action.struck.push(hit.id)
    if (hit.target) applyDamage(world, { source: id, target: hit.id, point: hit.point, direction: travel.action.direction,
      amount: charge.profile.damage, delivery: 'ability' })
    if (hit.pushable) queueImpulse(world, hit.id, {
      vector: scale(push, bonus * charge.profile.impulse), strong: true, cause: { kind: 'actor', source: id },
    })
  }
  if (travel.terrainPoint) stressTerrain(world, travel.terrainPoint, charge.profile.terrainStress)
}

export function captureActionLanding(entity: Pilot, direction: Vec3) {
  const { world: { entities }, id, movement: m } = entity
  const slam = entities.get(id, landingAttack)
  if (slam?.started === undefined || !m.plunged) return
  const { started, profile } = slam
  slam.started = undefined
  const q = clamp((m.plungeImpactSpeed - profile.minSpeed) / (profile.maxSpeed - profile.minSpeed), 0, 1)
  entities.set(id, landingImpact, { point: m.position, direction, action: started, intensity: q,
    blast: { cue: 'cataclysm', delivery: 'ability', radius: profile.radius + profile.bonusRadius * q,
      damage: profile.damage + profile.bonusDamage * q, terrainStress: profile.stress + profile.bonusStress * q,
      impulse: profile.impulse + profile.bonusImpulse * q, lift: profile.lift, strongThreshold: 0.35,
      impulseFalloff: true, normalizeImpulse: true } })
}

export function resolveActionImpacts(entity: Pilot) {
  if (isDead(entity.vitals)) return
  const { world, id, movement } = entity
  const impact = world.entities.get(id, landingImpact)
  const energy = world.entities.get(id, damageEnergy)
  if (!impact && !energy) return
  const bonus = activeModifiers(entity)?.outgoingImpulse ?? 1
  if (impact && 'blast' in impact) {
    world.entities.remove(id, landingImpact)
    detonate(world, id, { kind: 'actor', source: id }, plus(impact.point, vec(0, 0.18)), { ...impact.blast, impulse: impact.blast.impulse * bonus },
      undefined, movement.surfaceNormal, { closest: true })
  }
  if (energy && world.tick === energy.until - ticks(energy.profile.duration)) {
    const blast = energy.profile.blast
    detonate(world, id, { kind: 'actor', source: id }, plus(movement.position, vec(0, 0.25)), { ...blast, impulse: blast.impulse * bonus },
      undefined, undefined, { closest: true })
  }
}
