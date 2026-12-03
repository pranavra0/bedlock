import { stressTerrain } from './fracture'
import { sweepStage, cut, hasClearPath } from '../physics/stage'
import { isDead } from './rules'
import RAPIER from '@dimforge/rapier3d-compat'
import { rocketTuning, pilotWeapons } from '../../content/weapons/pilot'
import { abilityIds, pilotAbilities } from '../../content/abilities/pilot'
import { type Pilot, chestPoint, emitCombat } from './combatant'
import { TICK } from '../movement/tuning'
import { combatTargets, canAffect, type CombatTarget, sweepTarget, strikeOrigin, areaContact, areaTargetPoint, abilityImpulse } from './hitboxes'
import { plus, scale, type Vec3, dot, flat, minus, length, unit, vec } from '../movement/math'
import { mirrorBarrier, abilityCue } from './casting'
import { reflect, bankStep, bounce } from './trajectory'
import type { ProjectileAbility } from './abilities'
import { applyDamage } from './damage'
import { mechImpact } from './weapons'

export interface ProjectileFlight {
  id: number
  position: Vec3
  direction: Vec3
  distance: number
  owner?: string
  reflections?: number
}

interface AbilityFlight extends ProjectileFlight {
  owner: string
  struck: string[]
}

interface AttackProjectile extends AbilityFlight {
  ability: ProjectileAbility
  near?: boolean
  hit?: boolean
  velocity?: Vec3
  bounced?: boolean
}

interface DodgeballProjectile extends AbilityFlight {
  ability: 'dodgeball'
  velocity: Vec3
  until: number
  hit?: boolean
}

export type AbilityProjectile = AttackProjectile | DodgeballProjectile

export interface MechProjectile extends ProjectileFlight {
  arc?: { from: Vec3; to: Vec3; start: number; duration: number }
  speed: number
  range: number
  radius: number
  damage: number
}

export type Projectile = ProjectileFlight & { kind: 'launcher' }
  | AbilityProjectile & { kind: 'ability' }
  | MechProjectile & { kind: 'mech' }

const flightOrder = { ability: 0, mech: 1, launcher: 2 } satisfies Record<Projectile['kind'], number>

// Use launch ownership for identity and tick order. Reflection changes only damage ownership.
export function launchProjectile(entity: Pilot, projectile: Projectile) {
  const index = entity.projectiles.findIndex(other => flightOrder[other.kind] > flightOrder[projectile.kind])
  if (index < 0) entity.projectiles.push(projectile)
  else entity.projectiles.splice(index, 0, projectile)
}

export function projectileGroups(entity: Pilot) {
  const launcher: ProjectileFlight[] = []
  const ability: AbilityProjectile[] = []
  const mech: MechProjectile[] = []
  for (const projectile of entity.projectiles) {
    switch (projectile.kind) {
      case 'ability': {
        const { kind, ...flight } = projectile
        ability.push(flight)
        break
      }
      case 'mech': {
        const { kind, ...flight } = projectile
        mech.push(flight)
        break
      }
      case 'launcher': {
        const { kind, ...flight } = projectile
        launcher.push(flight)
        break
      }
    }
  }
  return { launcher, ability, mech }
}

const rocketShape = new RAPIER.Ball(rocketTuning.sweepRadius)

const mechRocketShape = new RAPIER.Ball(0.16)

export const abilityShapes = new Map(abilityIds.flatMap(ability => {
  const definition = pilotAbilities[ability]
  return definition.kind === 'projectile' || definition.kind === 'dodgeball' ? [[ability, new RAPIER.Ball(definition.radius)] as const] : []
}))

const bankNearShape = new RAPIER.Ball(pilotAbilities.bankShot.radius + 0.65)

const railNearShape = new RAPIER.Ball(pilotAbilities.rail.radius + 0.65)

export function advanceProjectiles(entity: Pilot) {
  if (entity.projectiles.length) {
    entity.projectiles = entity.projectiles.filter(projectile => advanceProjectile(entity, projectile))
  }
}

export function projectileTerrain(entity: Pilot, projectile: Pick<ProjectileFlight, 'position' | 'direction'>, shape: RAPIER.Shape, travel: number) {
  return sweepStage(entity.world.terrain, projectile.position, projectile.direction, shape, travel)
}

export function projectileWall(entity: Pilot, projectile: Pick<ProjectileFlight, 'position' | 'direction'>, shape: RAPIER.Shape, travel: number) {
  return projectileTerrain(entity, projectile, shape, travel)?.time_of_impact
}

function projectileTargets(entity: Pilot, projectile: ProjectileFlight, shape: RAPIER.Shape, targets: readonly CombatTarget[], limit: number, struck: readonly string[] = []) {
  const hits: { target: CombatTarget; time: number }[] = []
  for (const target of targets) {
    if (isDead(target.vitals) || struck.includes(target.id)) continue
    const time = sweepTarget(entity, shape, projectile.position, projectile.direction, target, limit)
    if (time !== undefined && time < limit) hits.push({ target, time })
  }
  return hits.sort((a, b) => a.time - b.time || a.target.id.localeCompare(b.target.id))
}

function projectileMirror(entity: Pilot, projectile: ProjectileFlight, radius: number, targets: readonly CombatTarget[], limit: number) {
  if ((projectile.reflections ?? 0) >= 2) return
  const { direction, position } = projectile
  let contact: { time: number; normal: Vec3; peer: Pilot } | undefined
  for (const target of targets) {
    if (target.kind !== 'pilot' || !canAffect(entity, target)) continue
    const peer = target
    const mirror = mirrorBarrier(peer)
    if (!mirror) continue
    const alignment = dot(direction, mirror.direction)
    if (alignment >= -0.15) continue
    const front = dot(minus(position, mirror.point), mirror.direction)
    if (front < -cut) continue
    const time = Math.max(0, (front - radius) / -alignment)
    if (time >= (contact?.time ?? limit)) continue
    const point = plus(position, scale(direction, time))
    const offset = minus(point, mirror.point)
    if (length(minus(offset, scale(mirror.direction, dot(offset, mirror.direction)))) > pilotAbilities.mirror.radius + radius) continue
    if (!hasClearPath(peer.world.terrain, chestPoint(peer), point)) continue
    contact = { time, normal: mirror.direction, peer }
  }
  return contact
}

function reflectProjectile(projectile: ProjectileFlight, { time, normal, peer }: {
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

function advanceProjectile(entity: Pilot, projectile: Projectile) {
  if (projectile.kind === 'ability' && projectile.ability === 'dodgeball') return advanceDodgeball(entity, projectile)
  const owner = projectile.owner && projectile.owner !== entity.id ? entity.world.pilots.get(projectile.owner) : entity
  if (!owner) return !entity.world.authoritative
  const cast = projectile.kind === 'ability' ? pilotAbilities[projectile.ability] : undefined
  const shape = projectile.kind === 'ability' ? abilityShapes.get(projectile.ability)!
    : projectile.kind === 'mech' ? mechRocketShape : rocketShape
  const range = projectile.kind === 'mech' ? projectile.range : cast?.range ?? pilotWeapons.launcher.range
  let step = (projectile.kind === 'mech' ? projectile.speed : cast?.speed ?? rocketTuning.speed) * TICK
  let arcFinished = false
  if (projectile.kind === 'mech' && projectile.arc) {
    const { from, to, start, duration } = projectile.arc
    const fraction = Math.min(1, (entity.world.tick - start) / duration)
    const point = plus(plus(from, scale(minus(to, from), fraction)), vec(0, Math.sin(fraction * Math.PI) * 2.8))
    const offset = minus(point, projectile.position)
    step = length(offset)
    arcFinished = fraction >= 1
    if (step < cut && !arcFinished) return true
    if (step >= cut) projectile.direction = unit(offset)
  }
  if (projectile.kind === 'ability' && projectile.velocity) {
    const bank = bankStep(projectile.velocity)
    projectile.direction = bank.direction
    projectile.velocity = bank.velocity
    step = bank.distance
  }
  const travel = Math.min(step, range - projectile.distance)
  if (travel <= cut) return false
  const terrain = projectileTerrain(entity, projectile, shape, travel)
  const targets = combatTargets(owner).filter(target => canAffect(owner, target))
  const limit = terrain?.time_of_impact ?? travel
  const hits = projectileTargets(entity, projectile, shape, targets, limit, projectile.kind === 'ability' ? projectile.struck : undefined)
  const reflection = projectileMirror(owner, projectile, shape.radius, targets, projectile.kind === 'ability' ? limit : hits[0]?.time ?? limit)
  if (projectile.kind === 'ability') return resolveAbilityFlight(entity, owner, projectile, targets, hits, reflection, terrain, limit)
  if (reflection) {
    reflectProjectile(projectile, reflection)
    if (projectile.kind === 'mech') projectile.arc = undefined
    return true
  }
  moveProjectile(projectile, hits[0]?.time ?? limit)
  if (!terrain && !hits.length && travel === step && !arcFinished) return true
  const normal = hits.length ? undefined : terrain?.normal1
  if (projectile.kind === 'mech') mechImpact(owner, projectile.position, projectile.radius, projectile.damage, false, normal)
  else rocketBlast(owner, projectile.position, targets, hits[0]?.target, normal)
  return false
}

function moveProjectile(projectile: ProjectileFlight, distance: number) {
  projectile.position = plus(projectile.position, scale(projectile.direction, distance))
  projectile.distance += distance
}

function resolveAbilityFlight(entity: Pilot, owner: Pilot, projectile: AttackProjectile, targets: CombatTarget[],
  hits: ReturnType<typeof projectileTargets>, reflection: ReturnType<typeof projectileMirror>,
  terrain: ReturnType<typeof projectileTerrain>, limit: number) {
  const { ability, position, direction } = projectile
  const definition = pilotAbilities[ability]
  const { stats } = entity.abilities
  for (const { target, time } of hits) {
    if (reflection && time >= reflection.time) break
    const point = plus(position, scale(direction, time))
    applyDamage(owner, { source: owner.id, target: target.id, point, amount: definition.damage,
      delivery: 'ability' })
    abilityCue(owner, ability, 'impact', point)
    if (!isDead(target.vitals)) abilityImpulse(target, scale(direction, definition.push))
    stats.hits++
    projectile.hit = true
    projectile.struck.push(target.id)
    if (target.kind === 'structure' || projectile.struck.length >= definition.maxHits) {
      stats.travel += time
      if (target.kind === 'structure') stats.terrain++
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
  projectile.near ||= !projectile.hit && targets.some(target => !isDead(target.vitals)
    && sweepTarget(entity, nearShape, position, direction, target, limit) !== undefined
    && hasClearPath(entity.world.terrain, position, strikeOrigin(target)))
  moveProjectile(projectile, limit)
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
    stressTerrain(owner.world, projectile.position, ability === 'rail' ? 95 : 24, 0.8)
    abilityCue(owner, ability, 'impact', projectile.position)
  } else if (projectile.distance < definition.range - cut) return true
  else stats.expired++
  if (!projectile.hit) {
    stats.misses++
    if (projectile.near) stats.nearMisses++
  }
  return false
}

function dodgeballSurface(entity: Pilot, ball: DodgeballProjectile, distance: number, shape: RAPIER.Ball) {
  const terrain = projectileTerrain(entity, ball, shape, distance)
  let contact = terrain && { time: terrain.time_of_impact, normal: terrain.normal1 }
  const { arenaBounds } = entity.world
  if (arenaBounds) {
    for (const axis of ['x', 'z'] as const) {
      const speed = ball.direction[axis]
      if (Math.abs(speed) < 1e-6) continue
      const side = Math.sign(speed)
      const edge = side * (arenaBounds[axis] - shape.radius)
      const time = Math.max(0, (edge - ball.position[axis]) / speed)
      if (time > (contact?.time ?? distance)) continue
      const normal = vec()
      normal[axis] = -side
      contact = { time, normal }
    }
  }
  return contact
}

function advanceDodgeball(entity: Pilot, ball: DodgeballProjectile) {
  const { stats } = entity.abilities
  if (entity.world.tick >= ball.until) {
    stats.expired++
    if (!ball.hit) stats.misses++
    return false
  }
  const { gravity, push, restitution, floorBounce } = pilotAbilities.dodgeball
  const shape = abilityShapes.get('dodgeball')!
  const next = plus(ball.velocity, vec(0, -gravity * TICK))
  const travel = scale(plus(ball.velocity, next), TICK / 2)
  ball.velocity = next
  ball.direction = unit(travel)
  const distance = length(travel)
  const surface = dodgeballSurface(entity, ball, distance, shape)
  const limit = surface?.time ?? distance
  const targets = combatTargets(entity).filter(target => target.kind !== 'structure' && canAffect(entity, target))
  // A target can be launched again only after it leaves the ball.
  ball.struck = ball.struck.filter(id => targets.some(target => target.id === id
    && sweepTarget(entity, shape, ball.position, ball.direction, target, 0) !== undefined))
  for (const { target, time } of projectileTargets(entity, ball, shape, targets, limit, ball.struck)) {
    const center = plus(ball.position, scale(ball.direction, time))
    const point = areaTargetPoint(target, center)
    if (!hasClearPath(entity.world.terrain, center, point)) continue
    const offset = flat(minus(point, center))
    const away = length(offset) > cut ? unit(offset) : unit(flat(ball.direction))
    abilityImpulse(target, scale(unit(plus(away, vec(0, 0.26))), push), true)
    abilityCue(entity, 'dodgeball', 'impact', point)
    ball.struck.push(target.id)
    ball.hit = true
    stats.hits++
  }
  moveProjectile(ball, limit)
  stats.travel += limit
  if (surface) {
    const { normal } = surface
    const incoming = dot(ball.velocity, normal)
    ball.position = plus(ball.position, scale(normal, 0.04))
    if (incoming < 0) {
      const outgoing = Math.max(-incoming * restitution, normal.y > 0.55 ? floorBounce : 0)
      ball.velocity = plus(ball.velocity, scale(normal, outgoing - incoming))
      ball.direction = unit(ball.velocity)
      stats.terrain++
      abilityCue(entity, 'dodgeball', 'bounce', minus(ball.position, scale(normal, shape.radius)))
    }
  }
  return true
}

function rocketBlast(entity: Pilot, point: Vec3, targets: readonly CombatTarget[], direct?: CombatTarget, normal?: Vec3) {
  const { radius, selfScale, impulse } = rocketTuning
  stressTerrain(entity.world, point, 75, radius)
  emitCombat(entity, { type: 'area', point, radius, authoritative: true, blast: 'launcher', ...(normal && { normal }) })
  for (const target of [...targets, entity]) {
    const center = strikeOrigin(target)
    const contact = areaContact(entity, target, point, radius, center, target === direct)
    if (!contact?.strength) continue
    const { strength, offset } = contact
    applyDamage(entity, { source: entity.id, target: target.id, point: center,
      amount: pilotWeapons.launcher.damage * strength * (target === entity ? selfScale : 1),
      delivery: 'weapon' })
    if (!isDead(target.vitals)) abilityImpulse(target, scale(plus(unit(offset), vec(0, 0.42)), impulse * strength))
  }
}
