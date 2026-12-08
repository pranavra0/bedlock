import type { Pilot } from './combatant'
import { activeModifiers, sweepingStrike } from './operator-actions'
import { clamp, ticks } from './rules'
import { chestPoint } from './aim'
import { emitCombat } from './events'
import { canParry, deflectMelee, parrySuccess } from './weapons'
import { contactCandidates, sphereShape, sweepHitboxes } from './hitboxes'
import { distanceToTerrain, hasClearPath, sweepStage } from '../physics/stage'
import { dot, flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { applyDamage } from './damage'
import { queueImpulse } from './spatial'
import { detonate } from './impacts'

export function strikeLunge(entity: Pilot) {
  const strike = entity.world.entities.get(entity.id, sweepingStrike)
  if (!strike?.swing || entity.world.tick < strike.swing.start) return
  return scale(unit(flat(strike.swing.direction)), strike.profile.lunge / ticks(strike.profile.active))
}

export function collectSweepingStrike(entity: Pilot, before: Vec3, starts?: ReadonlyMap<string, Vec3>) {
  const { world, movement, id } = entity
  const strike = world.entities.get(id, sweepingStrike)
  if (!strike?.swing || world.tick < strike.swing.start) return
  const { profile, swing } = strike
  const origin = chestPoint(movement)
  const facing = unit(flat(swing.direction))
  if (world.tick === swing.start) {
    emitCombat(entity, { type: 'melee', from: origin, source: id, heavy: swing.empowered, actionId: swing.actionId,
      to: plus(origin, scale(swing.direction, distanceToTerrain(world.terrain, origin, swing.direction, profile.reach))) })
  }
  if (world.prediction) return

  const shape = sphereShape(profile.sweepRadius)
  const travel = minus(movement.position, before)
  const contacts = contactCandidates(world, id).flatMap(candidate => {
    if (swing.struck.includes(candidate.id)) return []
    const { position, parts, target } = candidate
    const targetStart = starts?.get(candidate.id) ?? position
    const targetTravel = minus(position, targetStart)
    const samples = Math.max(1, Math.ceil(length(minus(travel, targetTravel)) / profile.sweepRadius))
    for (let index = samples; index >= 0; index--) {
      const time = index / samples
      const feet = plus(before, scale(travel, time))
      const targetFeet = plus(targetStart, scale(targetTravel, time))
      if (length(flat(minus(targetFeet, feet))) > profile.reach + profile.sweepRadius + movement.tuning.radius) continue
      for (const part of parts) {
        const center = plus(targetFeet, part.center)
        const start = vec(feet.x, clamp(center.y, feet.y + profile.sweepRadius, feet.y + movement.height), feet.z)
        // A low target can overlap the blade volume even when the sweep must
        // stay tangent to the floor to clear the character's collision skin.
        const sample = movement.grounded && center.y < start.y ? vec(center.x, start.y, center.z) : center
        const offset = minus(sample, start)
        const distance = length(offset)
        const direction = distance > 1e-6 ? unit(offset) : facing
        if (distance > profile.reach + profile.sweepRadius + movement.tuning.radius
          || dot(facing, unit(flat(offset))) < Math.cos(profile.halfAngle) && length(flat(offset)) > profile.sweepRadius) continue
        const limit = Math.min(profile.reach, distance)
        const hit = sweepHitboxes(shape, start, direction, targetFeet, parts, limit)
        if (!hit || !hasClearPath(world.terrain, start, center)) continue
        const wall = sweepStage(world.terrain, start, direction, shape, limit)
        if (wall && wall.time_of_impact <= hit.time_of_impact) continue
        return [{ ...candidate, point: plus(start, scale(direction, hit.time_of_impact)),
          guarding: target?.kind === 'pilot' && canParry(target) ? target : undefined }]
      }
    }
    return []
  })
  return { entity, origin, swing, profile, contacts, bonus: activeModifiers(entity)?.outgoingImpulse ?? 1 }
}

export function resolveSweepingStrike({ entity, origin, swing, profile, contacts, bonus }: NonNullable<ReturnType<typeof collectSweepingStrike>>) {
  const { world, id } = entity
  const empowered = swing.empowered ? profile.empowered : undefined
  let first: Vec3 | undefined
  let countered = false
  for (const contact of contacts) {
    const { guarding, target, point } = contact
    swing.struck.push(contact.id)
    if (guarding) {
      if (!countered) deflectMelee(entity, guarding, origin, point, true, profile.parryLock)
      else parrySuccess(guarding)
      countered = true
      continue
    }
    // A target already caught by this swing's shockwave takes one damage payload.
    if (target && !swing.splashed.includes(contact.id)) {
      applyDamage(world, { source: id, target: contact.id, point, amount: empowered?.damage ?? profile.damage,
        delivery: 'melee', heavy: swing.empowered, direction: swing.direction })
    }
    const away = unit(flat(minus(contact.position, origin)))
    if (contact.pushable) queueImpulse(world, contact.id, {
      vector: scale(unit(plus(away, vec(0, 0.35))), profile.impulse * bonus),
      strong: true, cause: { kind: 'actor', source: id },
    })
    first ??= point
  }
  if (first && empowered && !swing.blasted) {
    swing.blasted = true
    detonate(world, id, { kind: 'actor', source: id }, first, { ...empowered.blast, impulse: empowered.blast.impulse * bonus },
      undefined, undefined, { exclude: swing.struck, damaged: swing.splashed, closest: true })
  }
}
