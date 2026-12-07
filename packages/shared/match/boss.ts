import { getOperator, operators, pickups } from './world'
import { clearFlights } from '../combat/flight-components'
import { resetMovement } from '../movement/motor'
import { facingOf } from '../combat/aim'
import { isDead, resetVitals, resizeVitals, type Damage, ticks } from '../combat/rules'
import type { Match, Operator } from './world'
import { chooseCandidate } from './round'
import { resetForPhase, setRole, setAim, clearBufferedInput, clearAbilityEffects } from '../combat/combatant'
import { mechSpawn, sluiceSeats, assaultSpawns } from '../../content/maps/sluice'
import { refillPilotEquipment } from './loot'
import { applyPilotBuild } from '../combat/modifications'
import { encodeInput } from './protocol'
import { idleFor, queueInput } from './commands'
import { groundPosition } from '../physics/stage'
import { flat, length, minus, unit, plus, vec } from '../movement/math'
import { actionState, installTitanActions } from '../combat/operator-actions'
import { hasClearPath } from '../physics/stage'
import { botCommand } from './bot'

export function recordDamage(match: Match, damage: Damage, amount: number) {
  if (damage.target === match.candidate && match.status === 'boss' && damage.source !== match.candidate) {
    match.bossDamage[damage.source] = (match.bossDamage[damage.source] ?? 0) + amount
    match.bossHealth = getOperator(match, damage.target)?.vitals.value ?? 0
  }
}

export function deployMech(match: Match, pilot: Operator, tick = match.tick) {
  match.bossMaxHealth = Math.max(match.rules.bossHealthFloor,
    match.rules.bossHealthPerPilot * Math.max(1, operators(match).length - 1))
  setRole(pilot, 'mech')
  installTitanActions(pilot, tick)
  pilot.life.spawnProtectedUntil = 0
  pilot.life.killer = undefined
  resetMovement(pilot.movement, mechSpawn)
  setAim(pilot, { yaw: 0, pitch: 0, ads: false, shoulder: 1 })
  resetVitals(pilot.vitals)
  resizeVitals(pilot.vitals, match.bossMaxHealth)
  pilot.vitals.value = match.bossMaxHealth
}

export function beginBoss(match: Match, tick = match.tick) {
  const mech = match.candidate && getOperator(match, match.candidate)
  if (!mech) {
    chooseCandidate(match)
    if (!match.candidate) finishBoss(match, 'draw', tick)
    else beginBoss(match, tick)
    return
  }
  match.bossDamage = {}
  if (operators(match).length < 2) {
    finishBoss(match, 'draw', tick)
    return
  }
  const { bossMode, bossDuration, bossRespawnDuration } = match.rules
  match.endAt = tick + ticks(bossMode === 'elimination' ? bossDuration : bossRespawnDuration)
  match.revealAt = tick + ticks(8)
  match.survivorReveal = undefined
  match.status = 'boss'
  for (const arena of operators(match)) {
    arena.life.revision++
    resetForPhase(arena)
    if (arena === mech) deployMech(match, arena, tick)
    else {
      setRole(arena, 'pilot')
      applyPilotBuild(arena)
      const { spawn, yaw } = assaultSpawn(match, arena.id)
      arena.progress.lastGround = spawn
      resetMovement(arena.movement, spawn)
      setAim(arena, { yaw, pitch: 0, ads: false, shoulder: 1 })
      resizeVitals(arena.vitals, match.rules.baseHealth + arena.progress.chips * match.rules.chipHealth)
      refillPilotEquipment(match, arena)
      arena.vitals.value = arena.vitals.max
      arena.movement.rocket.fuel = arena.movement.tuning.rocket.capacity
      arena.vitals.respawnAt = 0
      arena.life.killer = undefined
      arena.life.spawnProtectedUntil = tick + ticks(1.2)
    }
    arena.queue.length = 0
    arena.lastInput = encodeInput(arena.lastSequence + 1, 0, idleFor(arena), true, arena.life.revision)
    arena.lastInputAt = tick
    arena.history.clear()
  }
  match.bossHealth = match.bossMaxHealth

}

export function assaultSpawn(match: Match, id: string) {
  const player = getOperator(match, id)
  if (!player) return sluiceSeats[0]
  const spawn = groundPosition(player.world.terrain, assaultSpawns[player.seat], 4) ?? assaultSpawns[player.seat]
  const towardMech = minus(mechSpawn, spawn)
  return { spawn, yaw: Math.atan2(-towardMech.x, -towardMech.z) }
}

export function finishBoss(match: Match, winner: 'pilots' | 'mech' | 'draw', tick = match.tick) {
  if (match.status === 'finished') return
  match.status = 'finished'
  match.survivorReveal = undefined
  match.endAt = tick + ticks(match.rules.resultDuration)
  match.bossResult = { winner, mech: match.candidate, mechKills: match.mechKills, damage: { ...match.bossDamage } }
  for (const player of operators(match)) {
    clearBufferedInput(player)
    clearAbilityEffects(player)
    player.queue.length = 0
    clearFlights(match, player.id)
    player.life.revision++
  }
}

export function livingOpponents(match: Match) {
  return operators(match).filter(pilot => pilot.id !== match.candidate && !isDead(pilot.vitals))
}

export function resolveBossResult(match: Match, tick = match.tick) {
  if (match.status !== 'boss') return
  const alive = livingOpponents(match)
  const titan = match.candidate ? getOperator(match, match.candidate) : undefined
  const defeated = !titan || isDead(titan.vitals) || match.bossHealth <= 0
  const elimination = match.rules.bossMode === 'elimination'
  if (defeated) finishBoss(match, elimination && alive.length === 0 ? 'draw' : 'pilots', tick)
  else if ((elimination && !alive.length) || operators(match).length < 2) finishBoss(match, 'mech', tick)
  else if (tick >= match.endAt) finishBoss(match, elimination ? 'pilots' : 'mech', tick)
  else if (elimination) {
    if (tick >= (match.revealUntil ?? 0)) match.survivorReveal = undefined
    if (match.revealAt !== undefined && tick >= match.revealAt) {
      match.revealAt = tick + ticks(8)
      if (alive.length <= 2 || match.endAt - tick <= ticks(45)) {
        match.revealUntil = tick + ticks(1.5)
        match.survivorReveal = alive.map(pilot => ({ id: pilot.id, position: pilot.movement.position }))
      }
    }
  }
}

export function driveBossBots(match: Match, tick: number) {
  const titan = match.candidate && getOperator(match, match.candidate)
  if (!titan) return
  const rivals = livingOpponents(match)
  const loot = pickups(match)
  for (const arena of operators(match)) {
    const { id, brain: bot, lastSequence, movement: m } = arena
    if (!bot || isDead(arena.vitals)) continue
    let command
    if (arena === titan) {
      const candidates = rivals.map(pilot => {
        const offset = minus(pilot.movement.position, m.position)
        const clear = hasClearPath(match.terrain, plus(m.position, vec(0, m.height / 2)),
          plus(pilot.movement.position, vec(0, pilot.movement.height / 2)))
        return { offset, clear, cost: length(offset) + (clear ? 0 : 10) + Math.max(0, offset.y) * 0.3 }
      }).sort((a, b) => a.cost - b.cost)
      const target = candidates[0]
      if (!target) continue
      const { offset, clear } = target
      const separation = length(flat(offset))
      const close = separation < 5.7 && offset.y > -4 && offset.y < m.height + 1
      const heading = unit(plus(offset, vec(0, offset.y > 3 ? 1.5 : 0.4)))
      const yaw = Math.atan2(-heading.x, -heading.z)
      const pitch = Math.asin(heading.y)
      const state = actionState(arena)
      command = {
        movement: { wish: unit(flat(offset)), facing: facingOf(yaw),
          jump: tick % 16 === 0 && (m.grounded ? separation > 7 || !clear : m.velocity.y < 3 && offset.y > 2), crouch: false },
        aim: { yaw, pitch, ads: false, shoulder: 1 },
        combat: { fire: close && clear, reload: false, melee: false, meleePressed: false,
          chargePressed: clear && (separation > 11 || offset.y > 6) && state?.charge?.cooldown === 0,
          slamPressed: !m.grounded && offset.y < -3 && separation < 6
            && (rivals.length > 1 || offset.y < -7) && state?.slam?.cooldown === 0,
          overdrivePressed: state?.energy?.value === 100 && separation < 18 },
      }
    } else {
      command = botCommand(bot, arena, tick, [titan], loot, [], false)
      const away = flat(minus(m.position, titan.movement.position))
      if (length(away) < 7) command.movement.wish = unit(away)
    }
    queueInput(match, id, encodeInput(lastSequence + 1, 0, command, true, arena.life.revision))
  }
}
