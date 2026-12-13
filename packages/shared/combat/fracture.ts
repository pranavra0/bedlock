import { operatorMotor } from './components'
import type { Breakable } from '../../content/maps/failures'
import { addStageCollider, removeStageCollider, terrainQueries, upright } from '../physics/stage'
import { plus, vec, type Vec3 } from '../movement/math'
import { motorCenter, syncCollider } from '../movement/motor'
import { ticks } from './rules'
import { syncSalvage } from './salvage'
import type { CombatWorld } from './world'

// collapseAt is preserved in the wrecked state so a new viewer can age the effect.
export interface FractureState { health: number; collapseAt: number; fallen: boolean }

const failuresOf = (world: Pick<CombatWorld, 'map'>) => world.map?.failures ?? []

export function freshFractures(world: Pick<CombatWorld, 'map'>): FractureState[] {
  return failuresOf(world).map(({ health }) => ({ health, collapseAt: 0, fallen: false }))
}

export function syncFractures(world: CombatWorld, next: readonly FractureState[]) {
  if (!world.fractures) return
  let changed = false
  const added: ReturnType<typeof addStageCollider>[] = []
  for (const [index, part] of failuresOf(world).entries()) {
    const current = world.fractures[index]
    if (current.fallen !== next[index].fallen) {
      const fallen = next[index].fallen
      for (const solid of fallen ? [part.intact] : part.wreck) removeStageCollider(world.terrain, solid)
      for (const solid of fallen ? part.wreck : [part.intact]) {
        const collider = addStageCollider(world.terrain, solid)
        if (fallen) added.push(collider)
      }
      changed = true
    }
    world.fractures[index] = { ...next[index] }
  }
  if (!changed) return
  if (!next[0]?.fallen && !next[1]?.fallen) syncSalvage(world, world.tick, false)
  world.terrain.step()
  if (!world.mutableTerrain || !added.length) return
  // A pilot already in a landing footprint needs a valid exit before the next sweep.
  for (const pilot of world.entities.values(operatorMotor)) {
    const m = pilot.movement
    const shape = m.height === m.tuning.standingHeight ? m.physics.standing : m.physics.crouching
    const center = motorCenter(m)
    if (!added.some(collider => collider.intersectsShape(shape, center, upright))) continue
    for (let rise = 0.35; rise <= 6; rise += 0.35) {
      const offset = vec(0, rise)
      if (world.terrain.intersectionWithShape(plus(center, offset), upright, shape, undefined, terrainQueries)) continue
      m.position = plus(m.position, offset)
      m.grounded = false
      m.velocity = { ...m.velocity, y: Math.max(0.8, m.velocity.y) }
      syncCollider(m)
      break
    }
  }
}

export function advanceFractures(world: CombatWorld, tick: number) {
  const parts = world.fractures
  if (!parts?.some(part => !part.fallen && part.collapseAt && tick >= part.collapseAt)) return false
  syncFractures(world, parts.map(part => !part.fallen && part.collapseAt && tick >= part.collapseAt
    ? { ...part, fallen: true } : part))
  return true
}

function distanceToPart({ bounds, reach }: Breakable, point: Vec3) {
  return Math.hypot(Math.max(0, Math.abs(point.x - bounds.x) - reach.x),
    Math.max(0, Math.abs(point.y - bounds.y) - reach.y),
    Math.max(0, Math.abs(point.z - bounds.z) - reach.z))
}

export function warnedSpan(world: CombatWorld, point: Vec3) {
  return failuresOf(world).find((part, index) => {
    const state = world.fractures?.[index]
    return index < 2 && state?.collapseAt && !state.fallen && distanceToPart(part, point) < 0.35
  })
}

export function stressTerrain(world: CombatWorld, point: Vec3, damage: number, radius = 0.35, source?: string) {
  // The server and an offline range own their topology. Prediction only installs snapshots.
  if (!world.fractures || !world.mutableTerrain) return
  for (const [index, part] of failuresOf(world).entries()) {
    const state = world.fractures[index]
    if (state.collapseAt) continue
    const falloff = Math.max(0, 1 - distanceToPart(part, point) / radius)
    if (!falloff) continue
    state.health = Math.max(0, state.health - Math.ceil(damage * falloff))
    if (!state.health) {
      state.collapseAt = world.tick + ticks(part.warning)
      if (source) world.policy.destroyedTerrain?.(source)
    }
  }
}

export function fractureMask(world: CombatWorld) {
  return world.fractures?.reduce((mask, part, index) => mask | (Number(part.fallen) << index), 0) ?? 0
}
