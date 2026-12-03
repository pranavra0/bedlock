import type { Entity } from '../ecs/world'
import { dot, length, minus, plus, scale, unit, type Vec3 } from '../movement/math'
import { hasClearPath } from '../physics/stage'
import { guidanceTarget, health, hurtbox } from './components'
import type { Collider, TerminalGuidance } from './flight-components'
import { isDead, clamp } from './rules'
import { forecastBallistic } from './trajectory'
import type { CombatWorld } from './world'

export function addGuidanceTarget(world: CombatWorld, id: Entity, point: () => Vec3) {
  world.entities.set(id, guidanceTarget, {
    point,
    eligible(tick) {
      const vitals = world.entities.get(id, health)
      return Boolean(vitals && !isDead(vitals) && (world.entities.get(id, hurtbox)?.protectedUntil?.() ?? 0) <= tick)
    },
  })
}

export function captureGuidanceTargets(world: CombatWorld) {
  return world.entities.query(guidanceTarget).map(([id, aim]) => ({ id, point: { ...aim.point() } }))
}

type Targets = ReturnType<typeof captureGuidanceTargets>
type Forecast = ReturnType<typeof forecastBallistic>

function closestOnCorridor(point: Vec3, forecast: Forecast, corridorLength: number) {
  const { distances, path, distance } = forecast
  const start = Math.max(0, distance - corridorLength)
  let bestDistance = Infinity
  let bestTime = Infinity
  for (let i = 1; i < path.length; i++) {
    const span = distances[i] - distances[i - 1]
    if (span <= 0 || distances[i] < start) continue
    const direction = scale(minus(path[i], path[i - 1]), 1 / span)
    const offset = clamp(dot(minus(point, path[i - 1]), direction), Math.max(0, start - distances[i - 1]), span)
    const gap = length(minus(point, plus(path[i - 1], scale(direction, offset))))
    const time = distances[i - 1] + offset
    if (gap < bestDistance || gap === bestDistance && time < bestTime) {
      bestDistance = gap
      bestTime = time
    }
  }
  return { gap: bestDistance, time: bestTime }
}

export function guideFlight(world: CombatWorld, source: Entity, guidance: TerminalGuidance, targets: Targets,
  collider: Collider, position: Vec3, velocity: Vec3, gravity: number, remaining: number, life: number) {
  const { config } = guidance
  const tick = world.tick
  if (guidance.stopped || !guidance.target && !guidance.acquisitionAvailable) return
  if (guidance.deadline !== undefined && tick >= guidance.deadline) {
    guidance.acquisitionAvailable = false
    return
  }
  if (guidance.deadline === undefined && (tick - guidance.launchTick < config.minimumAge || velocity.y >= 0)) return

  const forecast = forecastBallistic(world, collider, position, velocity, gravity, remaining, config.lookahead, life)
  if (guidance.deadline === undefined) {
    if (!forecast.ended) return
    guidance.deadline = tick + config.lookahead
  }
  const heading = unit(velocity)
  let chosen: Targets[number] | undefined
  let bestGap = Infinity
  let bestTime = Infinity
  for (const candidate of targets) {
    const { id, point } = candidate
    if (guidance.target !== undefined && guidance.target !== id) continue
    if (id === source || !world.entities.get(id, guidanceTarget)?.eligible(tick)
      || !world.policy.allowsDamage(source, id) || dot(minus(point, position), heading) <= 0) continue
    const { gap, time } = closestOnCorridor(point, forecast, config.corridorLength)
    if (gap > config.corridorRadius || gap > bestGap || gap === bestGap && time >= bestTime
      || !hasClearPath(world.terrain, position, point)) continue
    chosen = candidate
    bestGap = gap
    bestTime = time
  }
  if (!chosen) {
    guidance.target = undefined
    return
  }
  guidance.target = chosen.id
  guidance.acquisitionAvailable = false
  const desired = unit(minus(chosen.point, position))
  const forward = dot(heading, desired)
  const side = minus(desired, scale(heading, forward))
  const turn = Math.min(Math.atan2(length(side), forward), config.turnPerTick, config.turnBudget - guidance.turnSpent)
  if (turn <= 1e-8) return
  guidance.turnSpent += turn
  return scale(plus(scale(heading, Math.cos(turn)), scale(unit(side), Math.sin(turn))), length(velocity))
}

export function stopGuidance(guidance?: TerminalGuidance) {
  if (!guidance) return
  guidance.target = undefined
  guidance.acquisitionAvailable = false
  guidance.stopped = true
}
