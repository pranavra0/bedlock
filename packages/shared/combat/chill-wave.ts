import type { Ability, ChillWaveTuning } from '../../content/abilities/pilot'
import { component, type Entity } from '../ecs/world'
import { dot, flat, length, minus, plus, scale, vec, type Vec3 } from '../movement/math'
import { hasClearPath, stageSurface } from '../physics/stage'
import { facingOf } from './aim'
import type { Pilot } from './combatant'
import { body, health, hurtbox, lifetime, loadout, operatorMotor, ownership, transform } from './components'
import { applyDamage } from './damage'
import { abilityCue } from './events'
import { canDamage, strikeOrigin } from './hitboxes'
import { clamp, isDead, ticks } from './rules'
import { effectSlot } from './spatial'
import { chilled, chillTarget, spawnSlickSurface } from './traction'
import type { CombatWorld } from './world'

interface ChillWave {
  cue: Ability
  direction: Vec3
  started: number
  tuning: ChillWaveTuning
  struck: Entity[]
}

export const chillWave = component<ChillWave>('expanding chill wave')
const down = vec(0, -1)

export function castChillWave(pilot: Pilot, cue: Ability, origin: Vec3, tuning: ChillWaveTuning) {
  const { world, id: source } = pilot
  const direction = facingOf(pilot.look.aim.yaw)
  const id = world.entities.create(JSON.stringify(['chill-wave', source, world.tick]))
  world.entities.set(id, chillWave, { cue, direction, started: world.tick, tuning, struck: [] })
  world.entities.set(id, transform, { position: origin })
  world.entities.set(id, lifetime, { until: world.tick + Math.max(1, ticks(tuning.travel)) + 1 })
  world.entities.set(id, ownership, { origin: source, credit: source, lifecycle: source })
  world.entities.set(id, effectSlot, { key: id })
  abilityCue(pilot, cue, 'cast', origin, { to: plus(origin, scale(direction, tuning.range)), duration: tuning.travel })
}

export function captureChillTargets(world: CombatWorld) {
  if (world.prediction || !world.entities.query(chillWave).length) return undefined
  return new Map(world.entities.query(chillTarget, hurtbox).map(([id, , { target }]) => [id, strikeOrigin(target)]))
}

export function advanceChillWaves(world: CombatWorld, starts: ReadonlyMap<Entity, Vec3> | undefined) {
  const { entities, tick } = world
  const waves = entities.query(chillWave, transform, ownership, lifetime)
  if (!waves.length) return
  const targets = world.prediction ? [] : entities.query(chillTarget, hurtbox)
  for (const [id, wave, { position: origin }, { credit: source }, life] of waves) {
    if (source === undefined || tick >= life.until) continue
    const { tuning, direction, cue, started, struck } = wave
    const travelTicks = life.until - started - 1
    const end = tuning.range * clamp((tick - started) / travelTicks, 0, 1)
    const start = tick === started ? -tuning.frontWidth : tuning.range * clamp((tick - started - 1) / travelTicks, 0, 1)
    layIce(world, id, source, origin, wave, start, end)
    for (const [targetId, , { target }] of targets) {
      if (targetId === source || struck.includes(targetId) || isDead(target.vitals)
        || !canDamage(world, source, target) || entities.get(targetId, body)?.available?.(source) === false) continue
      const current = strikeOrigin(target)
      const previous = starts?.get(targetId) ?? current
      const from = length(flat(minus(previous, origin))) - start
      const to = length(flat(minus(current, origin))) - end
      if (Math.min(from, to) > tuning.frontWidth || Math.max(from, to) < -tuning.frontWidth) continue
      const progress = from === to ? 1 : clamp(from / (from - to), 0, 1)
      const point = plus(previous, scale(minus(current, previous), progress))
      const offset = minus(point, origin)
      const planar = flat(offset)
      const distance = length(planar)
      if (Math.abs(offset.y) > tuning.hitHeight || distance > tuning.range + tuning.frontWidth
        || (distance > tuning.frontWidth && dot(planar, direction) < distance * Math.cos(tuning.halfAngle))
        || !hasClearPath(world.terrain, origin, point)) continue
      struck.push(targetId)
      const load = entities.get(source, loadout)
      if (load) load.stats.hits++
      applyDamage(world, { source, target: targetId, point, amount: tuning.damage, ability: cue, delivery: 'ability' })
      if (isDead(target.vitals)) continue
      const previousChill = entities.get(targetId, chilled)
      const until = tick + ticks(tuning.chill.duration)
      if (!previousChill || previousChill.until <= until) {
        entities.set(targetId, chilled, { steering: tuning.chill.steering, drag: tuning.chill.drag, until, cue, source })
      }
      const caster = entities.get(source, operatorMotor)
      if (caster) abilityCue(caster, cue, 'impact', point, { target: targetId })
    }
    if (!world.prediction && tick === life.until - 1 && !struck.length) {
      const load = entities.get(source, loadout)
      if (load) load.stats.misses++
    }
  }
}

function layIce(world: CombatWorld, id: Entity, source: Entity, origin: Vec3, wave: ChillWave, start: number, end: number) {
  const { direction, tuning: { ice, range, halfAngle }, cue } = wave
  const across = vec(-direction.z, 0, direction.x)
  const spacing = ice.radius * 1.46
  const rings = Math.ceil(range / spacing)
  for (let ring = 0; ring < rings; ring++) {
    const reach = range * (ring + 0.52) / rings
    if (reach <= start || reach > end) continue
    const samples = Math.max(1, Math.ceil(2 * reach * halfAngle / spacing))
    for (let sample = 0; sample < samples; sample++) {
      const angle = halfAngle * (2 * (sample + 0.5) / samples - 1)
      const heading = plus(scale(direction, Math.cos(angle)), scale(across, Math.sin(angle)))
      const probe = plus(plus(origin, scale(heading, reach)), vec(0, 1.5))
      const floor = stageSurface(world.terrain, probe, down, ice.groundReach + 1.5, false)
      if (!floor || floor.normal.y < 0.57) continue
      const point = plus(probe, scale(down, floor.timeOfImpact))
      if (!hasClearPath(world.terrain, origin, plus(point, scale(floor.normal, 0.5)))) continue
      spawnSlickSurface(world, JSON.stringify(['ice', id, ring, sample]), source, point, {
        normal: floor.normal, radius: ice.radius, from: world.tick, cue, steering: ice.steering, drag: ice.drag,
      }, world.tick + ticks(ice.duration))
    }
  }
}

export function expireChill(world: CombatWorld) {
  for (const [id, state] of world.entities.query(chilled)) {
    const vitals = world.entities.get(id, health)
    if (!vitals || isDead(vitals)) {
      world.entities.remove(id, chilled)
    } else if (world.tick >= state.until) {
      world.entities.remove(id, chilled)
      const target = world.entities.get(id, hurtbox)?.target
      const emitter = world.entities.get(id, operatorMotor) ?? world.entities.get(state.source, operatorMotor)
      if (!world.prediction && emitter && target) {
        abilityCue(emitter, state.cue, 'recover', strikeOrigin(target), { target: id })
      }
    }
  }
}
