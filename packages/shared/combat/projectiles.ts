import RAPIER from '@dimforge/rapier3d-compat'
import { rocketTuning, pilotWeapons } from '../../content/weapons/pilot'
import { abilityIds, pilotAbilities } from '../../content/abilities/pilot'
import { type Pilot, chestPoint, emitCombat } from './combatant'
import { advanceField } from './status'
import { TICK } from '../movement/tuning'
import { combatTargets, canAffect, type CombatTarget, sweepTarget, abilityImpulse } from './hitboxes'
import { cut, visible } from './terrain'
import { plus, scale, type Vec3, dot, minus, length, unit, vec } from '../movement/math'
import type { PilotProjectile, MechProjectile } from './pilot'
import { upright } from './targets'
import { terrainQueries } from '../physics/stage'
import { mirrorBarrier, abilityCue } from './casting'
import { reflect, bankStep, bounce } from './trajectory'
import type { AbilityProjectile } from './abilities'
import { applyDamage } from './damage'
import { mechImpact } from './mech'

const rocketShape = new RAPIER.Ball(rocketTuning.sweepRadius)

const mechRocketRadius = 0.16

const mechRocketShape = new RAPIER.Ball(mechRocketRadius)

export const abilityShapes = new Map(abilityIds.flatMap(ability => {
  const definition = pilotAbilities[ability]
  return definition.kind === 'projectile' ? [[ability, new RAPIER.Ball(definition.radius)] as const] : []
}))

const bankNearShape = new RAPIER.Ball(pilotAbilities.bankShot.radius + 0.65)

const railNearShape = new RAPIER.Ball(pilotAbilities.rail.radius + 0.65)

export function advanceProjectiles(entity: Pilot) {
  advanceField(entity)
  if (entity.abilities.projectiles.length) {
    entity.abilities.projectiles = entity.abilities.projectiles.filter(projectile => advanceAbilityProjectile(entity, projectile))
  }
  if (entity.mechRockets.length) entity.mechRockets = entity.mechRockets.filter(rocket => advanceMechRocket(entity, rocket))
  if (!entity.weapon.arsenal.projectiles.length) return
  const step = rocketTuning.speed * TICK
  entity.weapon.arsenal.projectiles = entity.weapon.arsenal.projectiles.filter(rocket => {
    const owner = projectileOwner(entity, rocket.owner)
    if (!owner) return !entity.world.authoritative
    const targets = combatTargets(owner).filter(target => canAffect(owner, target))
    const travel = Math.min(step, pilotWeapons.launcher.range - rocket.distance)
    if (travel <= cut) return false
    const { position, direction } = rocket
    const wall = projectileWall(entity, rocket, rocketShape, travel)
    const impact = projectileTargets(entity, rocket, rocketShape, targets, wall ?? travel)[0]
    const reflection = projectileMirror(owner, rocket, rocketTuning.sweepRadius, targets, impact?.time ?? wall ?? travel)
    if (reflection) {
      reflectProjectile(rocket, reflection)
      return true
    }
    const time = impact?.time ?? wall ?? travel
    rocket.position = plus(position, scale(direction, time))
    rocket.distance += time
    if (impact || wall !== undefined || travel < step) {
      rocketBlast(owner, rocket.position, targets, impact?.target)
      return false
    }
    return true
  })
}

function projectileOwner(entity: Pilot, owner?: string) {
  if (!owner || owner === entity.id) return entity
  return entity.world.pilots.get(owner)
}

export function projectileTerrain(entity: Pilot, projectile: Pick<PilotProjectile, 'position' | 'direction'>, shape: RAPIER.Shape, travel: number) {
  return entity.world.terrain.castShape(projectile.position, upright, projectile.direction, shape, 0, travel, true,
    undefined, terrainQueries, entity.movement.collider)
}

export function projectileWall(entity: Pilot, projectile: Pick<PilotProjectile, 'position' | 'direction'>, shape: RAPIER.Shape, travel: number) {
  return projectileTerrain(entity, projectile, shape, travel)?.time_of_impact
}

function projectileTargets(entity: Pilot, projectile: PilotProjectile, shape: RAPIER.Shape, targets: readonly CombatTarget[], limit: number, struck: readonly string[] = []) {
  const hits: { target: CombatTarget; time: number }[] = []
  for (const target of targets) {
    if (target.health.dead || struck.includes(target.id)) continue
    const time = sweepTarget(entity, shape, projectile.position, projectile.direction, target, limit)
    if (time !== undefined && time < limit) hits.push({ target, time })
  }
  return hits.sort((a, b) => a.time - b.time || a.target.id.localeCompare(b.target.id))
}

function projectileMirror(entity: Pilot, projectile: PilotProjectile, radius: number, targets: readonly CombatTarget[], limit: number) {
  if ((projectile.reflections ?? 0) >= 2) return
  const { direction, position } = projectile
  let contact: { time: number; normal: Vec3; peer: Pilot } | undefined
  for (const target of targets) {
    const peer = target.peer
    const mirror = (peer && mirrorBarrier(peer))
    if (!peer || !mirror || !canAffect(entity, target)) continue
    const alignment = dot(direction, mirror.direction)
    if (alignment >= -0.15) continue
    const front = dot(minus(position, mirror.point), mirror.direction)
    if (front < -cut) continue
    const time = Math.max(0, (front - radius) / -alignment)
    if (time >= (contact?.time ?? limit)) continue
    const point = plus(position, scale(direction, time))
    const offset = minus(point, mirror.point)
    if (length(minus(offset, scale(mirror.direction, dot(offset, mirror.direction)))) > pilotAbilities.mirror.radius + radius) continue
    if (!visible(peer, chestPoint(peer), point)) continue
    contact = { time, normal: mirror.direction, peer }
  }
  return contact
}

function reflectProjectile(projectile: PilotProjectile, { time, normal, peer }: {
    time: number; normal: Vec3; peer: Pilot
  }) {
  const point = plus(projectile.position, scale(projectile.direction, time))
  projectile.owner = peer.id
  projectile.reflections = (projectile.reflections ?? 0) + 1
  projectile.distance += time + 0.025
  projectile.direction = unit(reflect(projectile.direction, normal))
  projectile.position = plus(point, scale(projectile.direction, 0.025))
  abilityCue(peer, 'mirror', 'reflect', point, { to: plus(point, scale(projectile.direction, 1.4)) })
}

function advanceAbilityProjectile(entity: Pilot, projectile: AbilityProjectile) {
  const owner = projectileOwner(entity, projectile.owner)
  if (!owner) return !entity.world.authoritative
  const { ability, position } = projectile
  const definition = pilotAbilities[ability]
  const bank = projectile.velocity && bankStep(projectile.velocity)
  if (bank) {
    projectile.direction = bank.direction
    projectile.velocity = bank.velocity
  }
  const direction = projectile.direction
  const step = bank?.distance ?? definition.speed * TICK
  const travel = Math.min(step, definition.range - projectile.distance)
  if (travel <= cut) return false
  const stats = entity.abilities.stats
  const shape = abilityShapes.get(ability)!
  const terrain = projectileTerrain(entity, projectile, shape, travel)
  const wall = terrain?.time_of_impact
  const limit = wall ?? travel
  const targets = combatTargets(owner).filter(target => canAffect(owner, target))
  const reflection = projectileMirror(owner, projectile, definition.radius, targets, limit)
  const hits = projectileTargets(entity, projectile, shape, targets, reflection?.time ?? limit, projectile.struck)
  for (const { target, time } of hits) {
    const point = plus(position, scale(direction, time))
    applyDamage(owner, { source: owner.id, target: target.id, point, amount: definition.damage,
      damageType: 'true', delivery: 'ability' })
    abilityCue(owner, ability, 'impact', point)
    if (!target.health.dead) abilityImpulse(target, scale(direction, definition.push))
    stats.hits++
    projectile.hit = true
    projectile.struck.push(target.id)
    if (target.structure || projectile.struck.length >= definition.maxHits) {
      stats.travel += time
      if (target.structure) stats.terrain++
      return false
    }
  }
  if (reflection) {
    stats.reflected++
    stats.travel += reflection.time
    reflectProjectile(projectile, reflection)
    if (projectile.velocity) projectile.velocity = scale(projectile.direction, length(projectile.velocity))
    projectile.struck = []
    return true
  }
  const nearShape = ability === 'rail' ? railNearShape : bankNearShape
  projectile.near ||= !projectile.hit && targets.some(target => !target.health.dead
    && sweepTarget(entity, nearShape, position, direction, target, limit) !== undefined
    && visible(entity, position, target.strikeOrigin))
  projectile.position = plus(position, scale(direction, limit))
  projectile.distance += limit
  stats.travel += limit
  if (terrain) {
    stats.terrain++
    if (projectile.velocity && !projectile.bounced && projectile.distance + 0.025 < definition.range) {
      projectile.bounced = true
      projectile.velocity = bounce(projectile.velocity, terrain.normal1)
      projectile.direction = unit(projectile.velocity)
      projectile.struck = []
      abilityCue(owner, ability, 'bounce', projectile.position, { to: plus(projectile.position, scale(projectile.direction, 1.5)) })
      projectile.position = plus(projectile.position, scale(terrain.normal1, 0.025))
      projectile.distance += 0.025
      return true
    }
    abilityCue(owner, ability, 'impact', projectile.position)
  } else if (projectile.distance < definition.range - cut) return true
  else stats.expired++
  if (!projectile.hit) {
    stats.misses++
    if (projectile.near) stats.nearMisses++
  }
  return false
}

function rocketBlast(entity: Pilot, point: Vec3, targets: readonly CombatTarget[], direct?: CombatTarget) {
  const { radius, selfScale, impulse } = rocketTuning
  emitCombat(entity, { type: 'area', point, radius, authoritative: true })
  const center = chestPoint(entity)
  const self: CombatTarget = { id: entity.id, position: entity.movement.position, strikeOrigin: center, health: entity.vitals,
    peer: entity, knockback: push => entity.movement.impulse(push) }
  for (const target of [...targets, self]) {
    const hit = target === direct
    const offset = minus(target.strikeOrigin, point)
    const distance = length(offset)
    if (target.health.dead || target !== self && !canAffect(entity, target) || !hit && (distance >= radius || !visible(entity, point, target.strikeOrigin))) continue
    const strength = hit ? 1 : 1 - distance / radius
    applyDamage(entity, { source: entity.id, target: target.id, point: target.strikeOrigin,
      amount: pilotWeapons.launcher.damage * strength * (target === self ? selfScale : 1),
      damageType: 'ballistic', delivery: 'weapon' })
    if (!target.health.dead) abilityImpulse(target, scale(plus(unit(offset), vec(0, 0.42)), impulse * strength))
  }
}

function advanceMechRocket(entity: Pilot, rocket: MechProjectile) {
  const owner = projectileOwner(entity, rocket.owner)
  if (!owner) return !entity.world.authoritative
  const { arc } = rocket
  const fraction = arc ? Math.min(1, (entity.world.tick - arc.start) / arc.duration) : 0
  const targets = combatTargets(owner)
  let step = rocket.speed * TICK
  if (arc) {
    const point = plus(plus(arc.from, scale(minus(arc.to, arc.from), fraction)), vec(0, Math.sin(fraction * Math.PI) * 2.8))
    const offset = minus(point, rocket.position)
    step = length(offset)
    if (step < cut && fraction < 1) return true
    if (step >= cut) rocket.direction = unit(offset)
  }
  const travel = Math.min(step, rocket.range - rocket.distance)
  if (travel <= cut) return false
  const wall = projectileWall(entity, rocket, mechRocketShape, travel)
  const impact = projectileTargets(entity, rocket, mechRocketShape, targets.filter(target => canAffect(owner, target)), wall ?? travel)[0]
  const time = impact?.time ?? wall ?? travel
  const reflection = projectileMirror(owner, rocket, mechRocketRadius, targets, time)
  if (reflection) {
    reflectProjectile(rocket, reflection)
    rocket.arc = undefined
    return true
  }
  rocket.position = plus(rocket.position, scale(rocket.direction, time))
  rocket.distance += time
  if (impact || wall !== undefined || travel < step || fraction >= 1) {
    mechImpact(owner, rocket.position, rocket.radius, rocket.damage)
    return false
  }
  return true
}
