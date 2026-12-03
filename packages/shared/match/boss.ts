import { getOperator, operators } from './world'
import { clearFlights } from '../combat/flight-components'
import { resetMovement, setMovementProfile } from '../movement/motor'
import { facingOf } from '../combat/aim'
import { isDead, resetVitals, resizeVitals, type Damage, ticks } from '../combat/rules'
import type { Match, Operator } from './world'
import { chooseCandidate } from './round'
import { resetForPhase, setRole, setAim, clearBufferedInput } from '../combat/combatant'
import { mechMovement } from '../movement/mech'
import { mechSpawn, sluiceSeats, assaultSpawns } from '../../content/maps/sluice'
import { pilotMovement } from '../movement/pilot'
import { encodeInput } from './protocol'
import { idleFor, queueInput } from './commands'
import { groundPosition } from '../physics/stage'
import { minus, unit, plus, vec } from '../movement/math'
import { distance } from './loot'
import { chargingMelee, freshMechAttacks, mechArmament } from '../combat/weapons'
import { botCommand } from './bot'

export function recordDamage(match: Match, damage: Damage, amount: number) {
  if (damage.target === match.candidate && match.status === 'boss' && damage.source !== match.candidate) {
    match.bossDamage[damage.source] = (match.bossDamage[damage.source] ?? 0) + amount
    match.bossHealth = getOperator(match, damage.target)?.vitals.value ?? 0
  }
}

export function deployMech(match: Match, pilot: Operator) {
  match.bossMaxHealth = Math.max(match.rules.bossHealthFloor,
    match.rules.bossHealthPerPilot * Math.max(1, operators(match).length - 1))
  setRole(pilot, 'mech')
  setMovementProfile(pilot.movement, mechMovement)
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
    return
  }
  match.bossDamage = {}
  match.endAt = tick + ticks(match.rules.bossDuration)
  match.status = 'boss'
  for (const arena of operators(match)) {
    arena.life.revision++
    resetForPhase(arena)
    if (arena === mech) deployMech(match, arena)
    else {
      setRole(arena, 'pilot')
      setMovementProfile(arena.movement, pilotMovement)
      const { spawn, yaw } = assaultSpawn(match, arena.id)
      resetMovement(arena.movement, spawn)
      setAim(arena, { yaw, pitch: 0, ads: false, shoulder: 1 })
      resizeVitals(arena.vitals, match.rules.baseHealth + arena.progress.chips * match.rules.chipHealth)
      arena.vitals.value = arena.vitals.max
      arena.vitals.respawnAt = 0
      arena.life.spawnProtectedUntil = tick + ticks(1.2)
    }
    arena.queue.length = 0
    arena.lastInput = encodeInput(arena.lastSequence + 1, 0, idleFor(arena), true, arena.life.revision)
    arena.lastInputAt = tick
    arena.history.clear()
  }
  match.bossHealth = match.bossMaxHealth
  match.entities.set(mech.id, mechArmament, freshMechAttacks())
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
  match.endAt = tick + ticks(match.rules.resultDuration)
  match.bossResult = { winner, mech: match.candidate, mechKills: match.mechKills, damage: { ...match.bossDamage } }
  for (const player of operators(match)) {
    clearBufferedInput(player)
    player.queue.length = 0
    clearFlights(match, player.id, 'launcher')
    player.life.revision++
  }
}

export function driveBossBots(match: Match, tick: number) {
  const mech = match.candidate && getOperator(match, match.candidate)
  if (!mech) return
  const rivals = operators(match).filter(player => player !== mech)
  for (const arena of operators(match)) {
    const { id, brain: bot, lastSequence } = arena
    if (!bot || isDead(arena.vitals)) continue
    let command
    if (id === match.candidate) {
      const target = [...rivals].filter(p => !isDead(p.vitals))
        .sort((a, b) => distance(arena.movement.position, a.movement.position) - distance(arena.movement.position, b.movement.position))[0]
      if (!target) continue
      const aim = unit(minus(plus(target.movement.position, vec(0, 0.9)), plus(arena.movement.position, vec(0, 4.8))))
      const yaw = Math.atan2(-aim.x, -aim.z)
      const pitch = Math.asin(Math.max(-1, Math.min(1, aim.y)))
      const offset = minus(target.movement.position, arena.movement.position)
      const separation = distance(arena.movement.position, target.movement.position)
      const close = separation < 6
      command = {
        movement: { wish: unit(offset), facing: facingOf(yaw), boost: separation > 17 && tick >= (match.entities.get(id, mechArmament)?.boostAt ?? 0), jump: false, crouch: false },
        aim: { yaw, pitch, ads: separation < 18, shoulder: 1 },
        combat: { fire: tick % 14 < 11, reload: close && !chargingMelee(arena), melee: false, meleePressed: close },
      }
    } else {
      command = botCommand(bot, arena, tick, [mech], [], [], false)
    }
    queueInput(match, id, encodeInput(lastSequence + 1, 0, command, true, arena.life.revision))
  }
}
