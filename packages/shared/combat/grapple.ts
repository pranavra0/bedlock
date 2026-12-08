import { emitCombat } from './events'
import { dot, length, minus, plus, scale, unit, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import { cut, hasClearPath, stageSurface } from '../physics/stage'
import type { CastSolution } from './abilities'
import { chestPoint, aimPose, directionOf, validateAim, type AimInput } from './aim'
import { type Pilot } from './combatant'
import { clamp, isDead, seconds, ticks } from './rules'
import { grappleControl, transform } from './components'
import { grappleAnchor } from './drone'
import { pilotAbilities } from '../../content/abilities/pilot'
import { dashOf, downUntil, tether, tetherOf } from './effects'

const tuning = pilotAbilities.grapple

export function grappleRemaining(entity: Pilot) {
  const { entities, tick, grappleCooldown } = entity.world
  return grappleCooldown ? seconds((entities.get(entity.id, grappleControl)?.readyAt ?? 0) - tick) : 0
}

export function solveGrapple(entity: Pilot, aim: AimInput = entity.look.aim): CastSolution {
  aim = validateAim(aim)
  const { terrain, entities, tick } = entity.world
  const from = chestPoint(entity.movement)
  const solution: CastSolution = { ability: 'grapple', from, to: from, direction: directionOf(aim.yaw, aim.pitch) }
  const { rocket } = entity.movement
  if (!entities.get(entity.id, grappleControl) || isDead(entity.vitals) || tetherOf(entity)
    || rocket.plunge > 0 || rocket.recovery > 0 || entity.movement.mantle || dashOf(entity)) solution.reason = 'Action in progress'
  else if (grappleRemaining(entity)) solution.reason = 'Cooldown'
  else if (tick < downUntil(entity)) solution.reason = 'Attack recovery'
  if (solution.reason) return solution

  const { origin, direction } = aimPose(entity.look.aimRig, entity.movement, entity.movement.position, aim, entity.look.recoil)
  const reach = tuning.range + length(minus(origin, from))
  const hit = stageSurface(terrain, origin, direction, reach)
  const body = bodyAnchor(entity, origin, direction, hit?.timeOfImpact ?? reach)
  if (body) {
    solution.anchor = body.id
    solution.normal = scale(direction, -1)
    solution.to = body.point
  } else if (!hit) {
    solution.reason = 'No anchor in range'
    return solution
  } else {
    solution.normal = hit.normal
    solution.to = plus(plus(origin, scale(direction, hit.timeOfImpact)), scale(hit.normal, 0.07))
  }
  const offset = minus(solution.to, from)
  const distance = length(offset)
  solution.direction = unit(offset)
  if (distance > tuning.range) solution.reason = 'No anchor in range'
  else if (distance < tuning.minimum || dot(offset, direction) <= cut) solution.reason = 'Anchor too close'
  else if (!hasClearPath(terrain, from, solution.to)) solution.reason = 'Blocked by cover'
  return solution
}

/** The nearest anchorable body, such as a deployed drone, that the aim ray crosses before `limit`. */
function bodyAnchor(entity: Pilot, origin: Vec3, direction: Vec3, limit: number) {
  let best: { id: string; point: Vec3; time: number } | undefined
  for (const [id, anchor, pose] of entity.world.entities.query(grappleAnchor, transform)) {
    if (!anchor.active()) continue
    const offset = minus(pose.position, origin)
    const along = dot(offset, direction)
    if (along <= 0 || along >= (best?.time ?? limit)) continue
    const miss = length(minus(offset, scale(direction, along)))
    if (miss > anchor.radius + 0.35) continue
    best = { id, point: { ...pose.position }, time: along }
  }
  return best
}

export function attachGrapple(entity: Pilot, solution: CastSolution) {
  const { entities, tick, grappleCooldown } = entity.world
  const control = entities.get(entity.id, grappleControl)
  if (!control) return
  const { from, to, normal, reason } = solution
  if (reason || !normal) return
  const distance = length(minus(to, from))
  const { minimum, preload, reelSpeed, stiffness, damping, maxPull, cooldown } = tuning
  entities.set(entity.id, tether, {
    minimum, reelSpeed, stiffness, damping, maxPull, cue: 'grapple',
    point: to, normal, startedAt: tick, ...(solution.anchor !== undefined && { anchor: solution.anchor }),
    restLength: Math.max(minimum, distance - Math.min(distance * 0.24, preload)),
  })
  if (grappleCooldown) control.readyAt = tick + ticks(cooldown)
  const { casts } = entity.abilities.stats
  casts.grapple = (casts.grapple ?? 0) + 1
  emitCombat(entity, { type: 'ability', ability: 'grapple', source: entity.id, cue: 'cast', point: from, to })
}

export function releaseGrapple(entity: Pilot) {
  const grapple = tetherOf(entity)
  if (!grapple) return
  entity.world.entities.remove(entity.id, tether)
  emitCombat(entity, { type: 'ability', ability: grapple.cue, source: entity.id, cue: 'release', point: chestPoint(entity.movement), to: grapple.point })
}

export function grappleImpulse(entity: Pilot) {
  const grapple = tetherOf(entity)
  if (!grapple) return
  const { terrain, tick } = entity.world
  const from = chestPoint(entity.movement)
  if (grapple.anchor !== undefined) {
    // A body anchor follows the body and lets go when it leaves the world or stops being anchorable.
    const body = entity.world.entities.get(grapple.anchor, grappleAnchor)
    const pose = entity.world.entities.get(grapple.anchor, transform)
    if (!body?.active() || !pose) {
      releaseGrapple(entity)
      return
    }
    grapple.point = { ...pose.position }
  }
  const { point, normal } = grapple
  // Check the captured surface too, since fractured terrain can disappear without crossing the cable.
  const anchor = grapple.anchor !== undefined || stageSurface(terrain, plus(point, scale(normal, 0.05)), scale(normal, -1), 0.19, false)
  if (!entity.world.entities.get(entity.id, grappleControl) || downUntil(entity) > tick
    || !anchor || anchor !== true && dot(anchor.normal, normal) < 0.5
    || !hasClearPath(terrain, from, point)) {
    releaseGrapple(entity)
    return
  }
  grapple.restLength = Math.max(grapple.minimum, grapple.restLength - grapple.reelSpeed * TICK)
  const offset = minus(point, from)
  const distance = length(offset)
  const stretch = distance - grapple.restLength
  if (stretch <= 0) return

  // Hooke's law with damping along the cable. A slack cable carries no load.
  const axis = scale(offset, 1 / distance)
  const closingSpeed = dot(entity.movement.velocity, axis)
  const pull = clamp(grapple.stiffness * stretch - grapple.damping * closingSpeed, 0, grapple.maxPull)
  return scale(axis, pull * TICK / entity.movement.tuning.mass)
}
