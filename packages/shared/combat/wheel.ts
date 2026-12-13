import { compareEntities, type Entity } from '../ecs/world'
import { flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { cut } from '../physics/stage'
import type { Pilot } from './combatant'
import { operatorMotor } from './components'
import { applyDamage } from './damage'
import { droneId, droneOf, overdrive, rollingWith } from './drone'
import { abilityCue } from './events'
import { contactCandidates, sphereShape, sweepHitboxes } from './hitboxes'
import { isDead, ticks } from './rules'
import { queueImpulse } from './spatial'
import type { CombatWorld } from './world'

/**
 * Big Wheel runs over what it meets. A rolling pilot faster than `ram.minimumSpeed` sweeps a sphere along this
 * tick's travel; every body it touches is launched along the roll and hurt by its speed, and the wheel keeps `keep`
 * of its own speed. The same target can't be rammed again for `rehit`. The server owns rams.
 */
export interface Ram { pilot: Pilot; target: Entity; hurt: boolean; pushable: boolean; point: Vec3; direction: Vec3; speed: number }

/** Every ram this tick, from the completed movement pass, before any resolves. */
export function collectRams(world: CombatWorld, pilots: readonly Pilot[], starts: ReadonlyMap<Entity, Vec3> | undefined): Ram[] {
  if (!starts || world.prediction) return []
  const rams: Ram[] = []
  for (const pilot of pilots) {
    const wheel = rollingWith(pilot) ?? overdrive(pilot)
    const state = droneOf(pilot)
    if (!wheel || !state || isDead(pilot.vitals)) continue
    const m = pilot.movement
    const speed = length(m.velocity)
    if (speed < wheel.ram.minimumSpeed) continue
    const lift = vec(0, m.height * 0.5)
    const from = plus(starts.get(pilot.id) ?? m.position, lift)
    const travel = minus(plus(m.position, lift), from)
    const distance = Math.max(length(travel), 0.05)
    const direction = length(travel) > cut ? unit(travel) : unit(m.velocity)
    const heading = unit(flat(m.velocity))
    const shape = sphereShape(wheel.ram.radius)
    for (const candidate of contactCandidates(world, pilot.id)) {
      if (candidate.id === droneId(pilot.id) || (state.struck?.[candidate.id] ?? 0) > world.tick) continue
      const hit = sweepHitboxes(shape, from, direction, candidate.position, candidate.parts, distance)
      if (!hit) continue
      rams.push({ pilot, target: candidate.id, hurt: Boolean(candidate.target), pushable: candidate.pushable,
        point: plus(from, scale(direction, hit.time_of_impact)), direction: length(heading) > cut ? heading : direction, speed })
    }
  }
  return rams.sort((a, b) => compareEntities(a.pilot.id, b.pilot.id) || compareEntities(a.target, b.target))
}

export function resolveRams(world: CombatWorld, rams: readonly Ram[]) {
  for (const { pilot, target, hurt, pushable, point, direction, speed } of rams) {
    const wheel = rollingWith(pilot) ?? overdrive(pilot)
    const state = droneOf(pilot)
    if (!wheel || !state) continue
    const { ram } = wheel
    state.struck = { ...state.struck, [target]: world.tick + ticks(ram.rehit) }
    const cause = { kind: 'actor', source: pilot.id } as const
    if (hurt) applyDamage(world, { source: pilot.id, target, point, direction,
      amount: Math.round(ram.damage + Math.max(0, speed - ram.minimumSpeed) * ram.damagePerSpeed), ability: state.ability, delivery: 'ability' })
    const force = ram.impulse * Math.max(0.6, Math.min(1.4, speed / ('roll' in wheel ? wheel.roll.topSpeed : wheel.topSpeed)))
    if (pushable) queueImpulse(world, target, { vector: scale(unit(plus(direction, vec(0, ram.lift))), force), strong: true, cause })
    // Running a pilot over knocks patches out along the roll, like a launch.
    if (hurt && world.entities.get(target, operatorMotor)) world.policy.knocked?.(pilot.id, target, 'launch', direction)
    pilot.movement.velocity = scale(pilot.movement.velocity, ram.keep)
    abilityCue(pilot, state.ability ?? 'wheel', 'impact', point, { to: plus(point, direction) })
  }
}
