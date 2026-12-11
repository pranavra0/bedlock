import type { MeteorSequence } from './meteor-event'
import { ffaRules, type FfaRules } from '../../content/match/ffa'
import { syncSalvage } from '../combat/salvage'
import { advanceFractures } from '../combat/fracture'
import { isDead, ticks } from '../combat/rules'
import { clearAbilityEffects, type Pilot } from '../combat/combatant'
import { type BotBrain, createBot } from './bot'
import { type InputCommand, SPAWN_PITCH, idleInput, encodeInput, MAX_REWIND_TICKS } from './protocol'
import { type HistoryPose, idleFor, applyCommands, recordHistory, rewindPose } from './commands'
import type { CrateSize, Loot, ProgressEvent, SoloOptions, RoundStatus, FfaState } from './ffa'
import type { FieldLootState } from './field-loot'
import type { StructureTarget } from '../combat/hitboxes'
import type { Vec3 } from '../movement/math'
import { type CombatWorld, createCombatWorld, spawnPilot, removePilot, disposeCombatWorld, stepCombat } from '../combat/world'
import { arenaMaps, type ArenaMap, type MapId } from '../../content/maps'
import { seededRandom } from './random'
import { beginRound, checkVotes, prepareRoundTick, canPlay, finishRoundTick, respawnSite, select, transformCandidate } from './round'
import { breakSupply, died, dropWeapon, knockPatches, lootCatchStarts, pullPatches, settleFieldLoot, spillOnHit, stealPatch } from './loot'
import { armor, type Armor } from '../combat/armor'
import { beginBoss, recordDamage, resolveBossResult } from './boss'
import { installTitanActions } from '../combat/operator-actions'
import { component } from '../ecs/world'
import { advancePrism, claimPrize, dropIntoHoles } from './prism'
import { prize, solidGround } from '../combat/orbital'

export type Operator = Pilot & {
  readonly seat: number
  readonly progress: Progress
  readonly armor: Armor
  connected: boolean
  brain?: BotBrain
  queue: InputCommand[]
  lastInput: InputCommand
  lastInputAt: number
  lastSequence: number
  ack: number
  history: Map<number, HistoryPose>
}

/** `heldFrom` can't collect its own drop until `heldUntil` has passed and it has stepped away, so a swap isn't collected straight back. */
export type FieldLoot = Loot & { heldFrom?: string; heldUntil?: number
  /** Loose loot still flying, until it lands (`flyLoot`). */
  velocity?: Vec3
  /** A batted patch: only `battedBy` can collect it before `batUntil`. */
  battedBy?: string; batUntil?: number
  /** Burst out of a crate: nobody collects it before this tick, so it flies out first. */
  looseUntil?: number }

export type Supply = StructureTarget & {
  /** A map crate rather than a dropped capsule: already standing, and burst by flying through it (`smashCrates`). */
  crate?: CrateSize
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
  /** Hostile damage taken toward the next patch spill. */
  spill: number
  streak: number
  lastGround?: Vec3
}

export interface Match extends CombatWorld {
  readonly map: ArenaMap
  readonly votes: Set<string>
  readonly notices: { owner?: string; event: ProgressEvent }[]
  readonly tieOrder: number[]
  /** The tick each equipment site restocks, or Infinity while its item is out. */
  readonly rules: FfaRules
  readonly seed: number
  readonly solo?: SoloOptions
  round: number
  status: RoundStatus
  debugBots: boolean
  random: () => number
  nextId: number
  supplyAt: number
  /** The tick the next Prism may enter. */
  prismAt: number
  endAt: number
  candidate: string | null
  bossHealth: number
  bossMaxHealth: number
  bossDamage: Record<string, number>
  /** Map loot spawner state for the round (`field-loot.ts`), on maps with a loot layout. */
  meteor?: MeteorSequence
  meteorStarted?: boolean
  field?: FieldLootState
  result?: FfaState['result']
  mechKills: number
}

export const operator = component<Operator>('match operator')
export const pickup = component<FieldLoot>('pickup trigger')
export const supply = component<Supply>('supply capsule')
export const delivery = component<Delivery>('supply delivery')

/** The Titan's transformation and the survival round that follows it. */
export function showdown(match: Match) { return match.status === 'transition' || match.status === 'boss' }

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

export function createMatch(rules: FfaRules = ffaRules, solo?: SoloOptions, round = 1,
  seed = solo?.seed ?? Math.floor(Math.random() * 0x100000000), mapId: MapId = 'sluice'): Match {
  const map = arenaMaps[mapId]
  const combat = createCombatWorld(map, {
    authoritative: true, breakable: 'owned',
    policy: {
      allowsDamage: isOpponent, allowsInfluence: isOpponent,
      respawn: id => {
        const site = respawnSite(match, id)
        return { ...site, spawn: solidGround(match, site.spawn) }
      }, respawnTime: () => showdown(match) ? rules.bossRespawn : rules.respawn,
      spawnProtection: () => showdown(match) ? rules.bossSpawnProtection : 0.8,
      latency: source => {
        const viewTick = getOperator(match, source)?.lastInput.viewTick ?? 0
        return viewTick ? Math.max(0, Math.min(MAX_REWIND_TICKS, match.tick - viewTick)) : 0
      },
      dropWeapon: (owner, slot) => dropWeapon(match, owner, slot),
      rewind: (source, target) => rewindPose(match, source, target),
      damaged: (damage, amount) => {
        recordDamage(match, damage, amount)
        spillOnHit(match, damage, amount)
      },
      knocked: (_source, target, kind, direction) => knockPatches(match, target, kind, direction),
      parried: (defender, attacker) => {
        stealPatch(match, defender, attacker)
        pullPatches(match, defender)
      },
      killed(target, damage) {
        if (match.entities.get(target.id, supply)) breakSupply(match, target.id, damage.source)
        else if (match.entities.get(target.id, prize)) claimPrize(match, target.id, damage.source)
        else if (getOperator(match, target.id)) died(match, target.id, damage)
      },
    },
  })
  const random = seededRandom(seed)
  const ties = map.seats.map(() => random())
  const match: Match = {
    ...combat, map, rules, solo, seed, round, status: 'lobby', debugBots: false,
    votes: new Set(), notices: [],
    random,
    tieOrder: map.seats.map((_, index) => index).sort((a, b) => ties[a] - ties[b] || a - b),
    nextId: 0, supplyAt: 0, prismAt: Infinity, endAt: 0, candidate: null,
    bossHealth: 0, bossMaxHealth: 0, bossDamage: {}, mechKills: 0,
  }
  return match

  /**
   * Pilot-on-pilot damage stops as soon as the Titan starts to grow. The team rule covers operators only:
   * supply drops and other structures stay breakable by everyone.
   */
  function isOpponent(source: string, target: string) {
    if (!showdown(match) || !getOperator(match, target)) return true
    return (source === match.candidate) !== (target === match.candidate)
  }
}

export function startSolo(match: Match, id: string) {
  if (!match.solo || !joinMatch(match, id, 0)) throw new Error('Solo match could not start.')
  const { bots, difficulty, seed } = match.solo
  for (let index = 0; index < bots; index++) {
    const seat = Math.round((index + 1) * match.map.seats.length / (bots + 1))
    const id = 'bot-' + seat
    joinMatch(match, id, seat)
    const pilot = getOperator(match, id)
    if (pilot) pilot.brain = createBot(seat, seed, difficulty, match.solo.botMelee)
  }
  beginRound(match)
}

export function startPracticeBattle(match: Match, id: string, side: 'pilot' | 'mech') {
  if (!match.solo || !joinMatch(match, id, 0)) throw new Error('Practice battle could not start.')
  const { seats } = match.map
  const count = Math.max(1, Math.min(seats.length - 1, match.solo.bots))
  let firstBot = ''
  for (let index = 1; index <= count; index++) {
    const seat = Math.round(index * (seats.length - 1) / count)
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
  const { seats } = match.map
  const seat = assignedSeat ?? seats.findIndex((_, index) =>
    !operators(match).some(player => player.seat === index))
  if (!seats[seat] || Boolean(getOperator(match, id)) || operators(match).some(player => player.seat === seat)) return false
  const { spawn, yaw } = seats[seat]
  const pilot = spawnPilot(match, spawn, {
    seed: match.seed ^ Math.imul(seat + 1, 0x4e5b361d),
    id, spawnYaw: yaw, spawnPitch: SPAWN_PITCH, baseHealth: match.rules.baseHealth,
  })
  const initial = idleInput(pilot.look.aim, pilot.life.revision)
  const plate = match.entities.set(id, armor, { value: 0, max: match.rules.armor.cap, share: match.rules.armor.share })
  match.entities.set(id, operator, Object.assign(pilot, {
    seat, connected: true, progress: { spill: 0, streak: 0 }, armor: plate,
    queue: [], lastInput: initial, lastInputAt: match.tick, lastSequence: 0,
    ack: 0, history: new Map(),
  }))
  pilot.life.revision = match.round * 65536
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
  if (match.status === 'transition' && match.candidate === id) transformCandidate(match)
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
  if (canPlay(match)) advancePrism(match, tick)
  const active = canPlay(match)
  const catchStarts = active ? lootCatchStarts(match) : undefined
  const holes = match.holes.length
  stepCombat(match, applyCommands(match, tick), active)
  if (match.holes.length !== holes) dropIntoHoles(match)
  if (active) recordHistory(match)
  finishRoundTick(match, catchStarts)
}
