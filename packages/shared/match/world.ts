import { syncSalvage } from '../combat/salvage'
import { advanceFractures } from '../combat/fracture'
import { isDead, resizeVitals, ticks } from '../combat/rules'
import { clearAbilityEffects, type Pilot } from '../combat/combatant'
import { BotBrain, createBot } from './bot'
import { type InputCommand, type ShopRequest, type ShopReply, decodeInput, SPAWN_PITCH, idleInput, encodeInput } from './protocol'
import { type HistoryPose, idleFor, applyCommands, recordHistory, rewindPose } from './commands'
import { type Loot, type ProgressEvent, ffaRules, type SoloOptions, type RoundStatus, type FfaState } from './ffa'
import type { StructureTarget } from '../combat/hitboxes'
import type { Vec3 } from '../movement/math'
import { type CombatWorld, createCombatWorld, spawnPilot, removePilot, disposeCombatWorld, stepCombat } from '../combat/world'
import type { EquippableAbility } from '../../content/abilities/pilot'
import type { SecondaryWeapon } from '../../content/weapons/pilot'
import { sluiceBounds, createSluiceStage, sluiceSeats } from '../../content/maps/sluice'
import { seededRandom } from './random'
import { beginRound, select, chooseCandidate, checkVotes, prepareRoundTick, canPlay, finishRoundTick, respawnSite } from './round'
import { breakSupply, died, settleFieldLoot, scatter } from './loot'
import { beginBoss, recordDamage, resolveBossResult } from './boss'
import { installTitanActions } from '../combat/operator-actions'
import { component } from '../ecs/world'

export type Operator = Pilot & {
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

export type FieldLoot = Loot & { owner?: string; lockedUntil: number }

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
  credits: number
  chips: number
  streak: number
  lastGround?: Vec3
}

export interface Match extends CombatWorld {
  readonly votes: Set<string>
  readonly notices: { owner?: string; event: ProgressEvent }[]
  readonly tieOrder: number[]
  readonly abilityPool: EquippableAbility[]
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

export function createMatch(rules = ffaRules, solo?: SoloOptions, round = 1,
  seed = solo?.seed ?? Math.floor(Math.random() * 0x100000000)): Match {
  const combat = createCombatWorld(createSluiceStage, {
    authoritative: true, breakable: 'owned', arenaBounds: sluiceBounds,
    policy: {
      allowsDamage: isOpponent, allowsInfluence: isOpponent,
      respawn: id => respawnSite(match, id), respawnTime: rules.respawn,
      canRespawn: () => match.status !== 'boss' || rules.bossMode === 'respawn',
      rewind: (source, target) => rewindPose(match, source, target),
      damaged: (damage, amount) => recordDamage(match, damage, amount),
      killed(target, damage) {
        if (match.entities.get(target.id, supply)) breakSupply(match, target.id, damage.source)
        else if (getOperator(match, target.id)) died(match, target.id, damage)
      },
      dropWeapon: (pilot, weapon) => scatter(match, getOperator(match, pilot.id)!, pilot.movement.position, { kind: 'weapon', weapon }, pilot.id),
    },
  })
  const random = seededRandom(seed)
  const ties = sluiceSeats.map(() => random())
  const match: Match = {
    ...combat, rules, solo, seed, round, status: 'lobby', debugBots: false,
    votes: new Set(), notices: [],
    abilityPool: [], weaponPool: [], random, abilityRandom: seededRandom(seed ^ 0x27d4eb2d),
    tieOrder: sluiceSeats.map((_, index) => index).sort((a, b) => ties[a] - ties[b] || a - b),
    nextId: 0, supplyAt: 0, endAt: 0, candidate: null,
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
    if (pilot) pilot.brain = createBot(seat, seed, difficulty, match.solo.botMelee, match.solo.experimentalAbilities)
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
  match.status = 'transition'
  match.candidate = side === 'mech' ? id : firstBot
  match.bossResult = undefined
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
    id, spawnYaw: yaw, spawnPitch: SPAWN_PITCH, experimentalCombat: match.solo?.experimentalAbilities, defensiveStarter: match.solo?.defensiveStarter,
  })
  const initial = idleInput(pilot.look.aim, pilot.life.revision)
  match.entities.set(id, operator, Object.assign(pilot, {
    seat, connected: true, progress: { credits: match.rules.startingCredits, chips: 0, streak: 0 },
    queue: [], lastInput: initial, lastInputAt: match.tick, lastSequence: 0,
    ack: 0, shops: [], lastShop: 0, replies: [], history: new Map(), currentInput: decodeInput(initial),
  }))
  pilot.life.revision = match.round * 65536
  resizeVitals(pilot.vitals, match.rules.baseHealth)
  if (match.status === 'live') pilot.life.spawnProtectedUntil = match.tick + ticks(1.5)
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
  removePilot(match, id)
  if (match.status === 'countdown' && operators(match).length < 2) match.status = 'lobby'
  if (match.status === 'live' && operators(match).length < 2) select(match)
  if (match.status === 'transition' && match.candidate === id) chooseCandidate(match)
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
  const active = canPlay(match)
  stepCombat(match, applyCommands(match, tick, active), active)
  if (active) recordHistory(match)
  finishRoundTick(match)
}
