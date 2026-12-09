import { getOperator, operators, pickups } from './world'
import { resetMovement } from '../movement/motor'
import { titanClearance } from '../movement/titan-motor'
import { facingOf, titanView } from '../combat/aim'
import { clamp, isDead, resetVitals, resizeVitals, type Damage, ticks } from '../combat/rules'
import type { Match, Operator } from './world'
import { chooseCandidate, closeRound } from './round'
import { refillPilotEquipment, supplyStates } from './loot'
import { resetForPhase, setRole } from '../combat/combatant'
import { topUpAmmo } from '../combat/pilot'
import { encodeInput } from './protocol'
import { idleFor, queueInput } from './commands'
import { groundPosition } from '../physics/stage'
import { flat, length, minus, unit, plus, scale, vec } from '../movement/math'
import { actionState, installTitanActions, transformation } from '../combat/operator-actions'
import { detonate } from '../combat/impacts'
import { queueImpulse } from '../combat/spatial'
import { hasClearPath } from '../physics/stage'
import { botCommand } from './bot'

export function recordDamage(match: Match, damage: Damage, amount: number) {
  if (damage.target === match.candidate && match.status === 'boss' && damage.source !== match.candidate) {
    match.bossDamage[damage.source] = (match.bossDamage[damage.source] ?? 0) + amount
    match.bossHealth = getOperator(match, damage.target)?.vitals.value ?? 0
  }
}

/** Titan health scales with the number of pilots it has to outlast. */
export function bossHealthFor(match: Match) {
  return Math.max(match.rules.bossHealthFloor, match.rules.bossHealthPerPilot * Math.max(1, operators(match).length - 1))
}

/**
 * Turns the pilot into the Titan where it stands. A Titan-sized body may not fit there, so the Titan
 * motor adapter finds the nearest spot that does, and only if nothing fits does it fall back to the
 * mech spawn. Until `until` it grows in place: rooted and protected.
 */
export function deployMech(match: Match, pilot: Operator, tick = match.tick, until = tick) {
  match.bossHealth = match.bossMaxHealth = bossHealthFor(match)
  const dead = isDead(pilot.vitals)
  const origin = dead ? pilot.progress.lastGround ?? match.map.mechSpawn : pilot.movement.position
  const grounded = dead || pilot.movement.grounded
  const site = titanClearance(match.terrain, origin, grounded, match.map.contains)
    ?? groundPosition(match.terrain, match.map.mechSpawn, 4) ?? match.map.mechSpawn
  setRole(pilot, 'mech')
  installTitanActions(pilot, tick)
  resetMovement(pilot.movement, site)
  pilot.life.killer = undefined
  pilot.life.spawnProtectedUntil = until
  resetVitals(pilot.vitals)
  resizeVitals(pilot.vitals, match.bossMaxHealth)
  pilot.vitals.value = match.bossMaxHealth
  if (until > tick) match.entities.set(pilot.id, transformation, { start: tick, until })
}

/**
 * The transformation ends and the survival clock starts. Nobody moves: the Titan stands where it grew,
 * and every living pilot is healed and has its ammunition topped up where it is. Pilots caught inside
 * the Titan are pushed out, and a shockwave clears the space around it without damage.
 */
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
    finishBoss(match, 'mech', tick)
    return
  }
  match.endAt = tick + ticks(match.rules.bossDuration)
  match.status = 'boss'
  if (mech.role !== 'mech') {
    resetForPhase(mech)
    mech.life.revision++
    deployMech(match, mech, tick)
    mech.queue.length = 0
    mech.lastInput = encodeInput(mech.lastSequence + 1, 0, idleFor(mech), true, mech.life.revision)
    mech.lastInputAt = tick
    mech.history.clear()
  }
  match.entities.remove(mech.id, transformation)
  mech.life.spawnProtectedUntil = 0
  resizeVitals(mech.vitals, match.bossMaxHealth = bossHealthFor(match))
  mech.vitals.value = match.bossHealth = match.bossMaxHealth
  for (const arena of operators(match)) {
    if (arena === mech || isDead(arena.vitals)) continue
    refillPilotEquipment(arena)
    topUpAmmo(arena.weaponControl.arsenal)
    arena.vitals.value = arena.vitals.max
    arena.movement.rocket.fuel = arena.movement.tuning.rocket.capacity
    pushOutOfTitan(match, mech, arena)
  }
  const shockwave = match.rules.transformShockwave
  detonate(match, mech.id, { kind: 'actor', source: mech.id }, plus(mech.movement.position, vec(0, 0.25)), {
    cue: 'seismic', radius: shockwave.radius, damage: 0, impulse: shockwave.impulse, terrainStress: 0, lift: shockwave.lift,
    impulseFalloff: true, normalizeImpulse: true,
  }, undefined, undefined, { closest: true })
}

/** A pilot inside the Titan's capsule is pushed clear, unharmed. */
function pushOutOfTitan(match: Match, mech: Operator, pilot: Operator) {
  const titan = mech.movement
  const offset = flat(minus(pilot.movement.position, titan.position))
  const reach = titan.tuning.radius + pilot.movement.tuning.radius + 0.25
  const above = pilot.movement.position.y - titan.position.y
  if (length(offset) >= reach || above > titan.height || above < -pilot.movement.height) return
  const away = length(offset) > 0.05 ? unit(offset) : facingOf(pilot.look.aim.yaw + Math.PI)
  queueImpulse(match, pilot.id, { vector: scale(unit(plus(away, vec(0, 0.4))), match.rules.overlapImpulse),
    strong: true, cause: { kind: 'actor', source: mech.id } })
}

export function finishBoss(match: Match, winner: 'pilots' | 'mech' | 'draw', tick = match.tick) {
  closeRound(match, { winner, mech: match.candidate, mechKills: match.mechKills, damage: { ...match.bossDamage } }, tick)
}

export function livingOpponents(match: Match) {
  return operators(match).filter(pilot => pilot.id !== match.candidate && !isDead(pilot.vitals))
}

/** Pilots win by killing the Titan. The Titan wins by outlasting the clock, or when it has nobody left to fight. */
export function resolveBossResult(match: Match, tick = match.tick) {
  if (match.status !== 'boss') return
  const titan = match.candidate ? getOperator(match, match.candidate) : undefined
  if (!titan || isDead(titan.vitals) || match.bossHealth <= 0) finishBoss(match, 'pilots', tick)
  else if (operators(match).length < 2 || tick >= match.endAt) finishBoss(match, 'mech', tick)
}

export function driveBossBots(match: Match, tick: number) {
  const titan = match.candidate && getOperator(match, match.candidate)
  if (!titan) return
  const rivals = livingOpponents(match)
  const loot = pickups(match)
  const supplies = supplyStates(match)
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
      const close = separation < 6 && offset.y > -4 && offset.y < m.height + 1
      const state = actionState(arena)
      const pounce = state?.pounce
      const goal = plus(m.position, offset)
      // Aim the camera ray, which steers the pounce, at the target's feet.
      const flatYaw = Math.atan2(-offset.x, -offset.z)
      const view = titanView(m, m.position, { yaw: flatYaw, pitch: 0 })
      const look = unit(minus(plus(goal, vec(0, 0.6)), view.origin))
      const aiming = pounce?.holdSince !== undefined
      const wantsPounce = clear && Boolean(pounce?.charges) && !state?.grip && (separation > 10 || offset.y > 4)
      const holdFor = Math.min(ticks(pounce?.profile.fullHold ?? 0.5), Math.round(separation * 1.2))
      const pounceHeld = aiming ? tick - pounce!.holdSince! < holdFor : wantsPounce && tick % 9 === arena.seat % 9
      const airborneRivals = rivals.filter(pilot => !pilot.movement.grounded
        && length(minus(pilot.movement.position, m.position)) < (state?.energy?.profile.radius ?? 0))
      command = {
        movement: { wish: unit(flat(offset)), facing: facingOf(flatYaw),
          jump: tick % 16 === 0 && m.grounded && !clear, crouch: false },
        aim: { yaw: flatYaw, pitch: Math.asin(clamp(look.y, -1, 1)), ads: false, shoulder: 1 },
        combat: { fire: close && clear || Boolean(state?.grip && tick - state.grip.start > 24), melee: false, meleePressed: false,
          pounceHeld, roarPressed: state?.energy?.value === 100 && airborneRivals.length > 0 },
      }
    } else {
      // Pilots re-arm from loot and supply drops, and fight the Titan from range.
      command = botCommand(bot, arena, tick, [titan], loot, supplies,
        { canCollectChips: arena.progress.chips < match.rules.chipCap, armor: arena.armor })
      const away = flat(minus(m.position, titan.movement.position))
      if (length(away) < 10) command.movement.wish = unit(away)
    }
    queueInput(match, id, encodeInput(lastSequence + 1, 0, command, true, arena.life.revision))
  }
}
