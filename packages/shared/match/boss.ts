import { impulseMovement, resetMovement, setMovementProfile } from '../movement/motor'
import { aimPose } from "../combat/aim"
import { isDead, resetVitals, resizeVitals } from "../combat/rules"
import { projectilesFor } from '../combat/world'
import type { Match } from './world'
import { type Damage, ticks } from '../combat/rules'
import { chooseCandidate } from './round'
import { resetForPhase, setRole, setAim, clearBufferedInput } from '../combat/combatant'
import { mechMovement } from '../movement/mech'
import { mechSpawn, sluiceSeats, assaultSpawns } from '../../content/maps/sluice'
import { pilotMovement } from '../movement/pilot'
import { encodeInput } from './protocol'
import { idleFor, queueInput } from './commands'
import { groundPosition } from '../combat/terrain'
import { minus, unit, plus, vec, scale } from '../movement/math'
import { distance } from './loot'
import { chargingMelee } from '../combat/weapons'
import { botCommand } from './bot'
import { mechFire, mechRocket, mechTelegraph, mechShockwave, mechSwing } from '../combat/mech'
import { propulsionScale } from '../combat/status'

export function recordDamage(match: Match, damage: Damage, amount: number) {
  if (damage.target === match.candidate && match.status === 'boss' && damage.source !== match.candidate) {
    match.bossDamage[damage.source] = (match.bossDamage[damage.source] ?? 0) + amount
    match.bossHealth = match.pilots.get(damage.target)?.vitals.value ?? 0
  }
}

export function beginBoss(match: Match, tick = match.tick) {
  const mech = match.candidate && match.pilots.get(match.candidate)
  if (!mech) { chooseCandidate(match); if (!match.candidate) { finishBoss(match, 'draw', tick); return }; return }
  const opponents = Math.max(1, match.pilots.size - 1)
  match.bossMaxHealth = Math.max(match.rules.bossHealthFloor, match.rules.bossHealthPerPilot * opponents)
  match.bossHealth = match.bossMaxHealth
  match.bossDamage = {}
  match.endAt = tick + ticks(match.rules.bossDuration)
  match.status = 'boss'
  for (const [id, player] of match.pilots) {
    const arena = player
    arena.life.revision++
    resetForPhase(arena)
    setRole(arena, id === match.candidate ? 'mech' : 'pilot')
    if (id === match.candidate) {
      setMovementProfile(arena.movement, mechMovement)
      resetMovement(arena.movement, mechSpawn)
      setAim(arena, { yaw: 0, pitch: 0, ads: false, shoulder: 1 })
      resetVitals(arena.vitals)
      resizeVitals(arena.vitals, match.bossMaxHealth)
      arena.vitals.value = match.bossMaxHealth
    } else {
      setMovementProfile(arena.movement, pilotMovement)
      const { spawn: assault, yaw } = assaultSpawn(match, id)
      resetMovement(arena.movement, assault)
      setAim(arena, { yaw, pitch: 0, ads: false, shoulder: 1 })
      resizeVitals(arena.vitals, match.rules.baseHealth + arena.progress.chips * match.rules.chipHealth)
      arena.vitals.value = arena.vitals.max
      arena.vitals.respawnAt = 0
      arena.life.protectedUntil = tick + ticks(1.2)
    }
    player.queue.length = 0
    player.lastInput = encodeInput(player.lastSequence + 1, 0, idleFor(arena), true, arena.life.revision)
    player.lastInputAt = tick
    player.history.clear()
  }
  match.volleyAt = match.boostAt = match.closeAt = 0
  match.bossBlasts = []
  match.mechHeat = 0
  match.ventUntil = 0
}

export function assaultSpawn(match: Match, id: string) {
  const player = match.pilots.get(id)
  if (!player) return sluiceSeats[0]
  const spawn = groundPosition(player, assaultSpawns[player.seat], 4) ?? assaultSpawns[player.seat]
  const towardMech = minus(mechSpawn, spawn)
  return { spawn, yaw: Math.atan2(-towardMech.x, -towardMech.z) }
}

export function finishBoss(match: Match, winner: 'pilots' | 'mech' | 'draw', tick = match.tick) {
  if (match.status === 'finished') return
  match.status = 'finished'
  match.endAt = tick + ticks(match.rules.resultDuration)
  match.bossResult = { winner, mech: match.candidate, mechKills: match.mechKills, damage: { ...match.bossDamage } }
  for (const player of match.pilots.values()) {
    clearBufferedInput(player)
    player.queue.length = 0
    projectilesFor(player).launcher = []
    player.life.revision++
  }
}

export function driveBossBots(match: Match, tick: number) {
  const mech = match.candidate && match.pilots.get(match.candidate)
  if (!mech) return
  const rivals = [...match.pilots.values()].filter(player => player !== mech)
  for (const arena of match.pilots.values()) {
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
      command = { movement: { wish: unit(minus(target.movement.position, arena.movement.position)), facing: vec(-Math.sin(yaw), 0, -Math.cos(yaw)), boost: distance(arena.movement.position, target.movement.position) > 17 && tick >= match.boostAt, jump: false, crouch: false },
        aim: { yaw, pitch, ads: distance(arena.movement.position, target.movement.position) < 18, shoulder: 1 },
        combat: { fire: tick % 14 < 11, reload: distance(arena.movement.position, target.movement.position) < 6 && !chargingMelee(arena), melee: false, meleePressed: distance(arena.movement.position, target.movement.position) < 6 } }
    } else {
      command = botCommand(bot, arena, tick, [mech], [], [], false)
    }
    queueInput(match, id, encodeInput(lastSequence + 1, 0, command, true, arena.life.revision))
  }
}

export function resolveBossAttacks(match: Match) {
  const mech = match.candidate && match.pilots.get(match.candidate)
  if (!mech) return
  const arena = mech
  const action = mech.currentInput
  match.mechHeat = Math.max(0, match.mechHeat - 0.4)
  if (match.mechHeat >= 100) match.ventUntil = Math.max(match.ventUntil, match.tick + ticks(1.4))
  if (action.combat.fire && match.tick >= match.bossFireAt && match.tick >= match.ventUntil) {
    match.bossFireAt = match.tick + ticks(0.18)
    mechFire(arena, 18)
    match.mechHeat = Math.min(100, match.mechHeat + 8)
  }
  if (action.aim.ads && match.tick >= match.volleyAt) {
    match.volleyAt = match.tick + ticks(8)
    const pose = aimPose(arena.aim.rig, arena.movement, arena.movement.position, arena.aim.input, arena.aim.recoil)
    const volleyPoint = plus(pose.origin, scale(pose.direction, 24))
    const side = unit(vec(-pose.direction.z, 0, pose.direction.x))
    for (const index of [-1, 0, 1]) {
      const point = plus(volleyPoint, scale(side, index * 2.6))
      const duration = 0.72 + (index + 1) * 0.16
      const from = plus(plus(arena.movement.position, vec(0, arena.movement.height * 0.74)), scale(side, 2.5))
      mechRocket(arena, from, point, duration, 4.8, 55)
      mechTelegraph(arena, point, 4.8)
    }
  }
  for (const blast of match.bossBlasts.filter(item => item.at <= match.tick)) {
    mechShockwave(arena, blast.point, blast.radius, blast.damage)
    match.bossBlasts.splice(match.bossBlasts.indexOf(blast), 1)
  }
  if (action.combat.meleePressed && match.tick >= match.closeAt) {
    match.closeAt = match.tick + ticks(10)
    const direction = aimPose(arena.aim.rig, arena.movement, arena.movement.position, arena.aim.input, arena.aim.recoil).direction
    const offset = plus(arena.movement.position, scale(unit(vec(direction.x, 0, direction.z)), 5))
    const point = groundPosition(arena, offset, 8) ?? offset
    mechSwing(arena, direction, 9)
    mechTelegraph(arena, point, 9)
    match.bossBlasts.push({ at: match.tick + ticks(0.72), radius: 9, damage: 78, point })
  }
  if (action.movement.boost && match.tick >= match.boostAt) {
    match.boostAt = match.tick + ticks(6)
    const direction = unit(plus(action.movement.wish, vec(0, 0.25)))
    impulseMovement(arena.movement, scale(direction, 9 * propulsionScale(arena)))
  }
  if (isDead(arena.vitals)) finishBoss(match, 'pilots')
}
