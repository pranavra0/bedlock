import { resetMovement } from '../movement/motor'
import { isDead, resetVitals, resizeVitals } from "../combat/rules"
import { projectilesFor } from '../combat/world'
import { type Match, joinMatch, isMatch } from './world'
import { beginBoss, finishBoss, driveBossBots, resolveBossAttacks, assaultSpawn } from './boss'
import { advanceSupplies, supplyStates, collectLoot, streakPayout, distance } from './loot'
import { choosePurchase, botCommand } from './bot'
import { queuePurchase, queueInput } from './commands'
import { encodeInput } from './protocol'
import { sluiceContains, mechSpawn, sluiceSeats } from '../../content/maps/sluice'
import type { Rank } from './ffa'
import { removePilot, type CombatWorld } from '../combat/world'
import { ticks } from '../combat/rules'
import { seededRandom } from './random'
import { resetForPhase, setRole, setAim } from '../combat/combatant'
import { plus, vec } from '../movement/math'
import { hasClearPath } from '../combat/terrain'

export function setReady(match: Match, id: string, ready: boolean) {
  if (match.solo || !match.pilots.has(id) || match.status !== 'lobby' && match.status !== 'finished') return
  if (ready) match.votes.add(id)
  else match.votes.delete(id)
  checkVotes(match)
}

export function canPlay(match: Match) { return match.status === 'live' || match.status === 'boss' }

export function prepareRoundTick(match: Match, tick: number) {
  if (match.status === 'countdown' && tick >= match.endAt) beginRound(match, tick)
  if (match.status === 'transition' && tick >= match.endAt) beginBoss(match, tick)
  if (match.status === 'boss' && tick >= match.endAt) finishBoss(match, 'mech', tick)
  if (match.status !== 'live' && match.status !== 'boss') return
  if (match.status === 'boss') {
    driveBossBots(match, tick)
    return
  }
  advanceSupplies(match, tick)
  const rivals = [...match.pilots.values()]
  const pickups = [...match.loot.values()]
  const supplies = supplyStates(match)
  for (const arena of rivals) {
    const { id, brain: bot, lastSequence, lastShop } = arena
    if (!bot) continue
    if (isDead(arena.vitals)) {
      const item = choosePurchase(bot, arena, arena.progress.credits)
      if (item) queuePurchase(match, id, { id: lastShop + 1, ...item, revision: arena.life.revision })
      continue
    }
    queueInput(match, id, encodeInput(lastSequence + 1, 0, botCommand(bot, arena, tick, rivals, pickups, supplies, arena.progress.chips < match.rules.chipCap), true, arena.life.revision))
  }
}

export function finishRoundTick(match: Match) {
  if (match.status === 'boss') {
    resolveBossAttacks(match)
    if (match.status === 'boss' && match.bossHealth <= 0) finishBoss(match, 'pilots')
    return
  }
  if (match.status !== 'live') return
  for (const arena of match.pilots.values()) {
    if (!isDead(arena.vitals) && arena.movement.grounded && sluiceContains(arena.movement.position)) {
      arena.progress.lastGround = arena.movement.position
    }
  }
  collectLoot(match)
  if (match.tick >= match.endAt) select(match)
}

export function ranking(match: Match): Rank[] {
  return [...match.pilots.values()].sort((a, b) => {
    const left = a.progress
    const right = b.progress
    return right.chips - left.chips || b.life.kills - a.life.kills || a.life.deaths - b.life.deaths
      || match.tieOrder.indexOf(a.seat) - match.tieOrder.indexOf(b.seat)
  }).map(arena => {
    const { chips, streak } = arena.progress
    return { id: arena.id, chips, kills: arena.life.kills, deaths: arena.life.deaths, streak, bounty: streak >= match.rules.bountyThreshold ? streakPayout(match, streak) : 0 }
  })
}

export function checkVotes(match: Match) {
  const connected = [...match.pilots.values()].filter(pilot => pilot.connected)
  if (match.status !== 'lobby' && match.status !== 'finished' || connected.length < 2
    || match.votes.size !== connected.length) return
  if (match.status === 'finished') {
    const players = connected.map(({ id, seat }) => ({ id, seat }))
    match.round++
    match.candidate = null
    match.status = 'lobby'
    for (const id of [...match.pilots.keys()]) removePilot(match, id)
    for (const { id, seat } of players) {
      joinMatch(match, id, seat)
    }
  }
  match.status = 'countdown'
  match.endAt = match.tick + ticks(match.rules.countdown)
}

export function beginRound(match: Match, tick = match.tick) {
  match.votes.clear()
  match.loot.clear()
  match.structures.clear()
  match.deliveries.length = 0
  match.notices.length = 0
  match.nextId = 0
  match.candidate = null
  match.bossResult = undefined
  match.bossDamage = {}
  match.bossHealth = match.bossMaxHealth = match.mechKills = 0
  match.mechHeat = match.bossFireAt = match.ventUntil = match.volleyAt = match.boostAt = match.closeAt = 0
  match.bossBlasts = []
  match.random = seededRandom(match.seed ^ Math.imul(match.round, 0x9e3779b9))
  match.abilityRandom = seededRandom(match.seed ^ Math.imul(match.round, 0x27d4eb2d))
  match.abilityPool.length = match.weaponPool.length = 0
  match.status = 'live'
  match.endAt = tick + ticks(match.rules.duration)
  match.supplyAt = tick + ticks(match.rules.supplyInterval)
}

export function select(match: Match) {
  match.status = 'transition'
  match.endAt = match.tick + ticks(match.rules.transition)
  match.loot.clear()
  match.structures.clear()
  match.deliveries.length = 0
  for (const arena of match.pilots.values()) {
    resetForPhase(arena)
  }
  chooseCandidate(match)
  const candidate = match.candidate && match.pilots.get(match.candidate)
  if (candidate) {
    const arena = candidate
    if (match.status !== 'transition' || arena.role !== 'mech') arena.life.revision++
    setRole(arena, 'mech')
    resetMovement(arena.movement, mechSpawn)
    setAim(arena, { yaw: 0, pitch: 0, ads: false, shoulder: 1 })
    resetVitals(arena.vitals)
    match.bossMaxHealth = Math.max(match.rules.bossHealthFloor,
      match.rules.bossHealthPerPilot * Math.max(1, match.pilots.size - 1))
    resizeVitals(arena.vitals, match.bossMaxHealth)
    arena.vitals.value = match.bossMaxHealth
  }
}

export function allowDamage(world: CombatWorld, source: string, target: string) {
  return !isMatch(world) || world.status !== 'boss' || (source === world.candidate) !== (target === world.candidate)
}

export function chooseCandidate(match: Match) {
  match.candidate = ranking(match)[0]?.id ?? null
  if (match.candidate) match.notices.push({ event: { type: 'selection' } })
}

export function respawnSite(match: Match, id: string) {
  if (match.status === 'boss') return assaultSpawn(match, id)
  const self = match.pilots.get(id)!
  const rivals = [...match.pilots.values()].filter(player => player !== self && !isDead(player.vitals))
  let best = sluiceSeats[self.seat]
  let bestScore = -Infinity
  for (let offset = 0; offset < sluiceSeats.length; offset++) {
    const site = sluiceSeats[(self.seat + offset) % sluiceSeats.length]
    const eye = plus(site.spawn, vec(0, 1.25))
    const score = rivals.reduce((min, arena) => {
      const point = plus(arena.movement.position, vec(0, 1.25))
      const aimDistance = distance(point, eye)
      const concealed = !hasClearPath(self, point, eye)
      const rocket = projectilesFor(arena).launcher.some(projectile => distance(projectile.position, eye) < 5)
      return Math.min(min, aimDistance + (concealed && aimDistance > 5 ? 45 : 0) - (rocket ? 120 : 0))
    }, 200)
    if (score <= bestScore) continue
    best = site
    bestScore = score
  }
  return best
}
