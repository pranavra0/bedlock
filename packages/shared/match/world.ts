import { syncSalvage } from '../combat/salvage'
import { advanceFractures } from '../combat/fracture'
import { resizeVitals, ticks } from '../combat/rules'
import { type Pilot, createPilot } from '../combat/combatant'
import { BotBrain, createBot } from './bot'
import { type InputCommand, type ShopRequest, type ShopReply, decodeInput, SPAWN_PITCH, idleInput, encodeInput } from './protocol'
import { type HistoryPose, idleFor, applyCommands, recordHistory, rewindPose } from './commands'
import { type Loot, type ProgressEvent, ffaRules, type SoloOptions, type RoundStatus, type FfaState } from './ffa'
import type { StructureTarget } from '../combat/hitboxes'
import type { Vec3 } from '../movement/math'
import { type CombatWorld, createCombatWorld, removePilot, disposeCombatWorld, stepCombat } from '../combat/world'
import type { Ability } from '../../content/abilities/pilot'
import type { SecondaryWeapon } from '../../content/weapons/pilot'
import { sluiceBounds, sluiceSolids, sluiceSeats } from '../../content/maps/sluice'
import { seededRandom } from './random'
import { beginRound, select, chooseCandidate, checkVotes, prepareRoundTick, canPlay, finishRoundTick, respawnSite } from './round'
import { freshMechAttacks } from '../combat/weapons'
import { breakSupply, died, settleFieldLoot, scatter } from './loot'
import { beginBoss, finishBoss, recordDamage } from './boss'

export interface Operator extends Pilot {
  readonly seat: number
  readonly progress: Progress
  connected: boolean
  brain?: BotBrain
  queue: InputCommand[]
  lastInput: InputCommand
  lastInputAt: number
  lastSequence: number
  ack: number
  shops: ShopRequest[]
  lastShop: number
  replies: ShopReply[]
  history: Map<number, HistoryPose>
  currentInput: ReturnType<typeof decodeInput>
}

type FieldLoot = Loot & { expires: number; owner?: string; lockedUntil: number }

interface Supply extends StructureTarget {
  ground: Vec3
  landAt: number
  dropHeight?: number
  dropDuration?: number
}

interface Delivery {
  id: string
  ground: Vec3
  release: Vec3
  releaseAt: number
  approach: number
  released: boolean
}

interface Progress {
  credits: number
  chips: number
  streak: number
  lastGround?: Vec3
}

export interface Match extends CombatWorld {
  readonly pilots: Map<string, Operator>
  readonly votes: Set<string>
  readonly loot: Map<number, FieldLoot>
  readonly structures: Map<string, Supply>
  readonly deliveries: Delivery[]
  readonly notices: { owner?: string; event: ProgressEvent }[]
  readonly tieOrder: number[]
  readonly abilityPool: Ability[]
  readonly weaponPool: SecondaryWeapon[]
  readonly rules: typeof ffaRules
  readonly seed: number
  readonly solo?: SoloOptions
  round: number
  status: RoundStatus
  debugBots: boolean
  random: () => number
  abilityRandom: () => number
  nextId: number
  supplyAt: number
  endAt: number
  candidate: string | null
  bossHealth: number
  bossMaxHealth: number
  bossDamage: Record<string, number>
  bossResult?: FfaState['result']
  mechAttacks: ReturnType<typeof freshMechAttacks>
  mechKills: number
}

export function createMatch(rules = ffaRules, solo?: SoloOptions, round = 1,
  seed = solo?.seed ?? Math.floor(Math.random() * 0x100000000)): Match {
  const combat = createCombatWorld(sluiceSolids, {
    authoritative: true, breakable: 'owned', arenaBounds: sluiceBounds,
    policy: {
      allowsDamage: (source, target) => match.status !== 'boss' || (source === match.candidate) !== (target === match.candidate),
      respawn: id => respawnSite(match, id), respawnTime: rules.respawn,
      rewind: (source, target) => rewindPose(match, source, target),
      damaged: (damage, amount) => recordDamage(match, damage, amount),
      killed(target, damage) {
        if (target.kind === 'structure') breakSupply(match, target.id, damage.source)
        else died(match, target.id, damage)
      },
      dropWeapon: (pilot, weapon) => scatter(match, match.pilots.get(pilot.id)!, pilot.movement.position, { kind: 'weapon', weapon }, pilot.id),
    },
  })
  const random = seededRandom(seed)
  const ties = sluiceSeats.map(() => random())
  const match: Match = {
    ...combat, rules, solo, seed, round, status: 'lobby', debugBots: false,
    pilots: new Map(), votes: new Set(),
    loot: new Map(), structures: new Map(), deliveries: [], notices: [],
    abilityPool: [], weaponPool: [], random, abilityRandom: seededRandom(seed ^ 0x27d4eb2d),
    tieOrder: sluiceSeats.map((_, index) => index).sort((a, b) => ties[a] - ties[b] || a - b),
    nextId: 0, supplyAt: 0, endAt: 0, candidate: null,
    bossHealth: 0, bossMaxHealth: 0, bossDamage: {}, mechKills: 0, mechAttacks: freshMechAttacks(),
  }
  return match
}

export function startSolo(match: Match, id: string) {
  if (!match.solo || !joinMatch(match, id, 0)) throw new Error('Solo match could not start.')
  const { bots, difficulty, seed } = match.solo
  for (let index = 0; index < bots; index++) {
    const seat = Math.round((index + 1) * sluiceSeats.length / (bots + 1))
    const id = 'bot-' + seat
    joinMatch(match, id, seat)
    const pilot = match.pilots.get(id)
    if (pilot) pilot.brain = createBot(seat, seed, difficulty, match.solo.botMelee, match.solo.experimentalAbilities)
  }
  beginRound(match)
}

export function startPracticeBattle(match: Match, id: string, side: 'pilot' | 'mech') {
  if (!match.solo || !joinMatch(match, id, 0)) throw new Error('Practice battle could not start.')
  const botId = 'bot-7'
  joinMatch(match, botId, 7)
  match.pilots.get(botId)!.brain = createBot(7, match.seed, 'Normal')
  match.status = 'transition'
  match.candidate = side === 'mech' ? id : botId
  match.bossResult = undefined
  beginBoss(match)
}

export function joinMatch(match: Match, id: string, assignedSeat?: number) {
  if (match.status !== 'lobby' && match.status !== 'live') return false
  const seat = assignedSeat ?? sluiceSeats.findIndex((_, index) =>
    ![...match.pilots.values()].some(player => player.seat === index))
  if (!sluiceSeats[seat] || match.pilots.has(id) || [...match.pilots.values()].some(player => player.seat === seat)) return false
  const { spawn, yaw } = sluiceSeats[seat]
  const pilot = createPilot(match, spawn, {
    seed: match.seed ^ Math.imul(seat + 1, 0x4e5b361d),
    id, spawnYaw: yaw, spawnPitch: SPAWN_PITCH, experimentalCombat: match.solo?.experimentalAbilities, defensiveStarter: match.solo?.defensiveStarter,
  })
  const initial = idleInput(pilot.state.aim, pilot.state.revision)
  match.pilots.set(id, {
    ...pilot, seat, connected: true, progress: { credits: match.rules.startingCredits, chips: 0, streak: 0 },
    queue: [], lastInput: initial, lastInputAt: match.tick, lastSequence: 0,
    ack: 0, shops: [], lastShop: 0, replies: [], history: new Map(), currentInput: decodeInput(initial),
  })
  pilot.state.revision = match.round * 65536
  resizeVitals(pilot.vitals, match.rules.baseHealth)
  if (match.status === 'live') pilot.state.spawnProtectedUntil = match.tick + ticks(1.5)
  return true
}

export function leaveMatch(match: Match, id: string) {
  if (match.status === 'boss' && match.candidate === id) {
    const pilot = match.pilots.get(id)!
    pilot.connected = false
    pilot.brain = createBot(pilot.seat, match.seed ^ match.round, 'Normal')
    pilot.queue.length = 0
    pilot.lastInput = encodeInput(1, 0, idleFor(pilot), true, pilot.state.revision)
    return
  }
  match.votes.delete(id)
  removePilot(match, id)
  if (match.status === 'countdown' && match.pilots.size < 2) match.status = 'lobby'
  if (match.status === 'live' && match.pilots.size < 2) select(match)
  if (match.status === 'transition' && match.candidate === id) chooseCandidate(match)
  if (match.status === 'boss' && match.pilots.size <= 1) finishBoss(match, 'mech')
  checkVotes(match)
}

export function disposeMatch(match: Match) {
  disposeCombatWorld(match)
  match.loot.clear()
  match.structures.clear()
  match.deliveries.length = 0
}

export function stepMatch(match: Match) {
  const tick = match.tick + 1
  if (canPlay(match)) {
    const collapsed = advanceFractures(match, tick)
    syncSalvage(match, tick, true)
    if (collapsed) settleFieldLoot(match, tick)
  }
  prepareRoundTick(match, tick)
  const active = canPlay(match)
  stepCombat(match, applyCommands(match, tick, active), active)
  if (active) recordHistory(match)
  finishRoundTick(match)
}
