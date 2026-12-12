import { capMoments, patchCap } from '../../content/patches/pilot'
import { compareEntities, component, type Entity } from '../ecs/world'
import { dot, flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { cut } from '../physics/stage'
import type { Pilot } from './combatant'
import { operatorMotor } from './components'
import { droneId } from './drone'
import { contactCandidates, sphereShape, sweepHitboxes } from './hitboxes'
import { isDead, ticks } from './rules'
import { queueImpulse } from './spatial'
import type { CombatWorld } from './world'

/**
 * Cap moments (`capMoments`): Weight's body check and Thrust's wake. Like Big Wheel's rams they're collected from the
 * completed movement pass and resolved after, server-side. Each is keyed by the kind being at the pilot's rig cap, so
 * any rig gets it for free.
 */
export interface CapShove { pilot: Pilot; target: Entity; vector: Vec3 }

/** When a pilot may next shove each body. */
const shoved = component<Record<Entity, number>>('cap shoved')

export const atCap = (pilot: Pilot, kind: 'weight' | 'thrust') => {
  const cap = patchCap(pilot.rig.id, kind)
  return cap > 0 && pilot.patches[kind] >= cap
}

export function collectCapShoves(world: CombatWorld, pilots: readonly Pilot[], starts: ReadonlyMap<Entity, Vec3> | undefined): CapShove[] {
  if (!starts || world.prediction) return []
  const shoves: CapShove[] = []
  for (const pilot of pilots) {
    if (isDead(pilot.vitals)) continue
    const weight = atCap(pilot, 'weight'), thrust = atCap(pilot, 'thrust')
    if (!weight && !thrust) continue
    const m = pilot.movement
    const speed = length(m.velocity)
    const heading = length(flat(m.velocity)) > cut ? unit(flat(m.velocity)) : vec(0, 0, 1)
    const lift = vec(0, m.height * 0.5)
    const from = plus(starts.get(pilot.id) ?? m.position, lift)
    const travel = minus(plus(m.position, lift), from)
    const distance = Math.max(length(travel), 0.05)
    const direction = length(travel) > cut ? unit(travel) : heading
    const ready = world.entities.get(pilot.id, shoved) ?? {}
    const taken = new Set<Entity>()
    const body = capMoments.weight
    if (weight && speed >= body.minimumSpeed) {
      const force = Math.min(body.maximum, body.impulse + (speed - body.minimumSpeed) * body.perSpeed)
      for (const candidate of contactCandidates(world, pilot.id)) {
        if (!candidate.pushable || candidate.id === droneId(pilot.id) || (ready[candidate.id] ?? 0) > world.tick) continue
        if (!sweepHitboxes(sphereShape(body.radius), from, direction, candidate.position, candidate.parts, distance)) continue
        taken.add(candidate.id)
        shoves.push({ pilot, target: candidate.id, vector: scale(unit(plus(heading, vec(0, body.lift))), force) })
      }
    }
    const wake = capMoments.thrust
    if (thrust && speed >= m.tuning.rocket.softSpeed * wake.topShare) {
      for (const other of pilots) {
        if (other === pilot || taken.has(other.id) || isDead(other.vitals) || (ready[other.id] ?? 0) > world.tick) continue
        if (!world.entities.get(other.id, operatorMotor)) continue
        // Distance from the other pilot's middle to this tick's line of travel.
        const middle = plus(other.movement.position, vec(0, other.movement.height * 0.5))
        const along = Math.max(0, Math.min(distance, dot(minus(middle, from), direction)))
        const off = minus(middle, plus(from, scale(direction, along)))
        if (length(off) > wake.radius) continue
        const side = length(flat(off)) > cut ? unit(flat(off)) : vec(heading.z, 0, -heading.x)
        shoves.push({ pilot, target: other.id, vector: scale(unit(plus(side, vec(0, wake.lift))), wake.impulse) })
      }
    }
  }
  return shoves.sort((a, b) => compareEntities(a.pilot.id, b.pilot.id) || compareEntities(a.target, b.target))
}

export function resolveCapShoves(world: CombatWorld, shoves: readonly CapShove[]) {
  for (const { pilot, target, vector } of shoves) {
    const ready = Object.fromEntries(Object.entries(world.entities.get(pilot.id, shoved) ?? {}).filter(([, until]) => until > world.tick))
    const rehit = atCap(pilot, 'weight') ? capMoments.weight.rehit : capMoments.thrust.rehit
    world.entities.set(pilot.id, shoved, { ...ready, [target]: world.tick + ticks(rehit) })
    queueImpulse(world, target, { vector, strong: false, cause: { kind: 'actor', source: pilot.id } })
    if (world.entities.get(target, operatorMotor)) world.policy.pushed?.(pilot.id, target)
  }
}
