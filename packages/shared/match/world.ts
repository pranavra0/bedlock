import type { ModuleId } from '../../content/drone/modules'
import { salvageRules, type SalvageRules } from '../../content/match/salvage'
import { syncSalvage } from '../combat/salvage'
import { advanceFractures } from '../combat/fracture'
import { isDead, ticks } from '../combat/rules'
import { clearAbilityEffects, type Pilot } from '../combat/combatant'
import { BotBrain, createBot } from './bot'
import { type InputCommand, SPAWN_PITCH, idleInput, encodeInput, MAX_REWIND_TICKS } from './protocol'
import { type HistoryPose, idleFor, applyCommands, recordHistory, rewindPose } from './commands'
import type { Loot, ProgressEvent, SoloOptions, RoundStatus, FfaState } from './ffa'
import type { StructureTarget } from '../combat/hitboxes'
import type { Vec3 } from '../movement/math'
import { type CombatWorld, createCombatWorld, spawnPilot, removePilot, disposeCombatWorld, stepCombat } from '../combat/world'
import { sluiceBounds, createSluiceStage, sluiceSeats } from '../../content/maps/sluice'
import { seededRandom } from './random'
import { beginRound, checkVotes, prepareRoundTick, canPlay, finishRoundTick, finishSalvage, respawnSite } from './round'
import { breakSupply, burstChips, deliverDroneChips, died, knockChips, settleFieldLoot, spillDrone } from './loot'
import { createPlating, plating, type Plating } from '../combat/plating'
import { syncLift, type LiftState } from '../combat/lift'
import { beginBoss, recordDamage, resolveBossResult } from './boss'
import { installTitanActions } from '../combat/operator-actions'
import { component } from '../ecs/world'

export type Operator = Pilot & {
  readonly seat: number
  readonly progress: Progress
  readonly plating: Plating
  connected: boolean
  brain?: BotBrain
  queue: InputCommand[]
  lastInput: InputCommand
  lastInputAt: number
  lastSequence: number
  ack: number
  history: Map<number, HistoryPose>
}

/** `heldFrom` can't collect the loot until `heldUntil`, so a pilot can't vacuum chips knocked off itself. */
export type FieldLoot = Loot & { site?: number; heldFrom?: string; heldUntil?: number }

export type Supply = StructureTarget & {
  ground: Vec3
  landAt: number
  dropHeight?: number
  dropDuration?: number
}

export interface Delivery {
  id: string
  ground: Vec3
  release: Vec3
  releaseAt: number
  approach: number
  released: boolean
}

interface Progress {
  /** Chips banked on the Lift. They are the score and can't be lost. */
  banked: number
  /** Fractional chips toward the next bank while standing on the deck. */
  banking: number
  lastGround?: Vec3
}

export interface Match extends CombatWorld {
  readonly votes: Set<string>
  readonly notices: { owner?: string; event: ProgressEvent }[]
  readonly tieOrder: number[]
  readonly modulePool: ModuleId[]
  /** The tick each module site restocks, or Infinity while its module is out. */
  readonly moduleSites: number[]
  readonly rules: SalvageRules
  readonly seed: number
  readonly solo?: SoloOptions
  round: number
  status: RoundStatus
  debugBots: boolean
  random: () => number
  nextId: number
  supplyAt: number
  endAt: number
  /** The current or next Lift visit, and the landing ticks still to come this round. */
  liftVisit?: LiftState
  liftLandings: number[]
  candidate: string | null
  bossHealth: number
  bossMaxHealth: number
  bossDamage: Record<string, number>
  result?: FfaState['result']
  mechKills: number
  revealAt?: number
  revealUntil?: number
  survivorReveal?: FfaState['survivorReveal']
}

export const operator = component<Operator>('match operator')
export const pickup = component<FieldLoot>('pickup trigger')
export const supply = component<Supply>('supply capsule')
export const delivery = component<Delivery>('supply delivery')

export function operators(match: Match) {
  return match.entities.values(operator).sort((a, b) => a.seat - b.seat)
}

export function getOperator(match: Match, id: string) {
  return match.entities.get(id, operator)
}

export function pickups(match: Match) {
  return match.entities.values(pickup).sort((a, b) => a.id - b.id)
}

export function deliveries(match: Match) {
  return match.entities.values(delivery).sort((a, b) => a.releaseAt - b.releaseAt)
}

export function clearPickupsAndSupplies(match: Match) {
  for (const type of [pickup, supply, delivery]) {
    for (const [id] of match.entities.query(type)) match.entities.destroy(id)
  }
}

export function createMatch(rules: SalvageRules = salvageRules, solo?: SoloOptions, round = 1,
  seed = solo?.seed ?? Math.floor(Math.random() * 0x100000000)): Match {
  const combat = createCombatWorld(createSluiceStage, {
    authoritative: true, breakable: 'owned', arenaBounds: sluiceBounds,
    policy: {
      allowsDamage: isOpponent, allowsInfluence: isOpponent,
      respawn: id => respawnSite(match, id), respawnTime: () => match.status === 'boss' ? rules.bossRespawn : rules.respawn,
      latency: source => {
        const viewTick = getOperator(match, source)?.lastInput.viewTick ?? 0
        return viewTick ? Math.max(0, Math.min(MAX_REWIND_TICKS, match.tick - viewTick)) : 0
      },
      droneSpill: (owner, at, chips, modules) => spillDrone(match, owner, at, chips, modules),
      droneDocked: (owner, chips) => deliverDroneChips(match, owner, chips),
      canRespawn: () => match.status !== 'boss' || rules.bossMode === 'respawn',
      rewind: (source, target) => rewindPose(match, source, target),
      damaged: (damage, amount) => recordDamage(match, damage, amount),
      plated: (damage, knocked, direction) => knockChips(match, damage, knocked, direction),
      killed(target, damage) {
        if (match.entities.get(target.id, supply)) breakSupply(match, target.id, damage.source)
        else if (getOperator(match, target.id)) died(match, target.id, damage)
      },
    },
  })
  const random = seededRandom(seed)
  const ties = sluiceSeats.map(() => random())
  const match: Match = {
    ...combat, rules, solo, seed, round, status: 'lobby', debugBots: false,
    votes: new Set(), notices: [],
    modulePool: [], moduleSites: [], random,
    tieOrder: sluiceSeats.map((_, index) => index).sort((a, b) => ties[a] - ties[b] || a - b),
    nextId: 0, supplyAt: 0, endAt: 0, liftLandings: [], candidate: null,
    bossHealth: 0, bossMaxHealth: 0, bossDamage: {}, mechKills: 0,
  }
  return match

  function isOpponent(source: string, target: string) {
    return match.status !== 'boss' || (source === match.candidate) !== (target === match.candidate)
  }
}

export function startSolo(match: Match, id: string) {
  if (!match.solo || !joinMatch(match, id, 0)) throw new Error('Solo match could not start.')
  const { bots, difficulty, seed } = match.solo
  for (let index = 0; index < bots; index++) {
    const seat = Math.round((index + 1) * sluiceSeats.length / (bots + 1))
    const id = 'bot-' + seat
    joinMatch(match, id, seat)
    const pilot = getOperator(match, id)
    if (pilot) pilot.brain = createBot(seat, seed, difficulty, match.solo.botMelee)
  }
  beginRound(match)
}

export function startPracticeBattle(match: Match, id: string, side: 'pilot' | 'mech') {
  if (!match.solo || !joinMatch(match, id, 0)) throw new Error('Practice battle could not start.')
  const count = Math.max(1, Math.min(sluiceSeats.length - 1, match.solo.bots))
  let firstBot = ''
  for (let index = 1; index <= count; index++) {
    const seat = Math.round(index * (sluiceSeats.length - 1) / count)
    const botId = 'bot-' + seat
    firstBot ||= botId
    joinMatch(match, botId, seat)
    getOperator(match, botId)!.brain = createBot(seat, match.seed, match.solo.difficulty)
  }
  match.candidate = side === 'mech' ? id : firstBot
  match.result = undefined
  beginBoss(match)
}

export function joinMatch(match: Match, id: string, assignedSeat?: number) {
  if (match.status !== 'lobby' && match.status !== 'live') return false
  const seat = assignedSeat ?? sluiceSeats.findIndex((_, index) =>
    !operators(match).some(player => player.seat === index))
  if (!sluiceSeats[seat] || Boolean(getOperator(match, id)) || operators(match).some(player => player.seat === seat)) return false
  const { spawn, yaw } = sluiceSeats[seat]
  const pilot = spawnPilot(match, spawn, {
    seed: match.seed ^ Math.imul(seat + 1, 0x4e5b361d),
    id, spawnYaw: yaw, spawnPitch: SPAWN_PITCH, baseHealth: match.rules.baseHealth,
  })
  const initial = idleInput(pilot.look.aim, pilot.life.revision)
  const plate = match.entities.set(id, plating, createPlating(match.rules.plating, match.rules.chipCap))
  match.entities.set(id, operator, Object.assign(pilot, {
    seat, connected: true, progress: { banked: 0, banking: 0 }, plating: plate,
    queue: [], lastInput: initial, lastInputAt: match.tick, lastSequence: 0,
    ack: 0, history: new Map(),
  }))
  pilot.life.revision = match.round * 65536
  if (match.status === 'live') {
    pilot.life.spawnProtectedUntil = match.tick + ticks(1.5)
  }
  return true
}

export function leaveMatch(match: Match, id: string) {
  if (match.status === 'boss' && match.candidate === id) {
    const pilot = getOperator(match, id)
    if (!pilot) return
    pilot.connected = false
    clearAbilityEffects(pilot)
    if (!isDead(pilot.vitals)) installTitanActions(pilot)
    pilot.brain = createBot(pilot.seat, match.seed ^ match.round, 'Normal')
    pilot.queue.length = 0
    pilot.lastInput = encodeInput(1, 0, idleFor(pilot), true, pilot.life.revision)
    return
  }
  match.votes.delete(id)
  const leaving = getOperator(match, id)
  if (leaving && match.status === 'live' && !isDead(leaving.vitals)) burstChips(match, leaving)
  removePilot(match, id)
  if (match.status === 'countdown' && operators(match).length < 2) match.status = 'lobby'
  if (match.status === 'live' && operators(match).length < 2) finishSalvage(match)
  if (match.status === 'boss') resolveBossResult(match)
  checkVotes(match)
}

export function disposeMatch(match: Match) {
  disposeCombatWorld(match)
}

export function stepMatch(match: Match) {
  const tick = match.tick + 1
  if (match.status === 'boss' && tick >= match.endAt) resolveBossResult(match, tick)
  if (canPlay(match)) {
    const collapsed = advanceFractures(match, tick)
    syncSalvage(match, tick, true)
    if (collapsed) settleFieldLoot(match, tick)
  }
  prepareRoundTick(match, tick)
  syncLift(match, tick, canPlay(match) ? match.liftVisit : undefined)
  const active = canPlay(match)
  stepCombat(match, applyCommands(match, tick), active)
  if (active) recordHistory(match)
  finishRoundTick(match)
}
