import { advanceHospital, postBill } from './hospital'
import { patchService, visitService } from './services'
import { pilotPatches } from '../../content/patches/pilot'
import { objective } from './objectives'
import { advanceBell } from './bell'
import { freshStats, pushed, recordDeath, type Award, type FeedRow, type RivalStats } from './rivalries'
import type { PickupCue } from './ffa'
import type { MeteorSequence } from './meteor-event'
import type { FieldEventSchedule } from './field-events'
import { ffaRules, type FfaRules } from '../../content/match/ffa'
import { syncSalvage } from '../combat/salvage'
import { advanceFractures } from '../combat/fracture'
import { ticks } from '../combat/rules'
import { type Pilot } from '../combat/combatant'
import { type BotBrain, createBot } from './bot'
import { type InputCommand, SPAWN_PITCH, idleInput, MAX_REWIND_TICKS } from './protocol'
import { type HistoryPose, applyCommands, recordHistory, rewindPose } from './commands'
import type { CrateSize, Loot, ProgressEvent, SoloOptions, RoundStatus, FfaState, FinalState, FinalRank } from './ffa'
import type { FieldLootState } from './field-loot'
import type { StructureTarget } from '../combat/hitboxes'
import type { Vec3 } from '../movement/math'
import { type CombatWorld, createCombatWorld, spawnPilot, removePilot, disposeCombatWorld, stepCombat } from '../combat/world'
import { arenaMaps, withCapacity, type ArenaMap, type MapId } from '../../content/maps'
import { seededRandom } from './random'
import { beginRound, checkVotes, prepareRoundTick, canPlay, finishRoundTick, respawnSite } from './round'
import { releaseRelics, breakSupply, died, dropWeapon, knockPatches, lootCatchStarts, pullPatches, settleFieldLoot, spillOnHit, stealPatch, type SpillVerb } from './loot'
import { armor, type Armor } from '../combat/armor'
import { beginFinal, countFinalDamage, finalRespawn, finishFinal, markFinalHit, scoreFinalDeath } from './final'
import { sumo } from '../../content/match/finals'
import type { FinalId } from '../../content/match/finals'
import { component } from '../ecs/world'
import { claimPrize, dropIntoHoles } from './prism'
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
  stats: RivalStats
  /** Hostile damage taken toward the next patch spill. */
  spill: number
  streak: number
  lastGround?: Vec3
  lastHitter?: string
  /** The tick `lastHitter` last hit or pushed this pilot. */
  lastHitAt?: number
  stolen: number
  spilled: number
  peakPatches: number
}

export interface Match extends CombatWorld {
  feed: FeedRow[]
  feedSerial: number
  awards: Award[]
  readonly map: ArenaMap
  readonly votes: Set<string>
  readonly notices: { owner?: string; event: ProgressEvent; pickup?: PickupCue }[]
  readonly tieOrder: number[]
  /** The tick each equipment site restocks, or Infinity while its item is out. */
  readonly rules: FfaRules
  readonly seed: number
  readonly solo?: SoloOptions
  /** Counts one positive patch removed from a build for match analytics. */
  readonly onPatchSpill?: (verb: SpillVerb) => void
  round: number
  status: RoundStatus
  debugBots: boolean
  random: () => number
  nextId: number
  endAt: number
  revealAt: number
  /** The round's final, drawn as the round begins and revealed at `revealAt`. */
  finalId: FinalId
  /** The last final this room played, which the next draw avoids. */
  lastFinal?: FinalId
  collapse?: FinalState['collapse']
  finalStart: number
  finalRanks?: FinalRank[]
  /** Map loot spawner state for the round (`field-loot.ts`), on maps with a loot layout. */
  meteor?: MeteorSequence
  /** The scramble's events: what's scheduled and what's up (`field-events.ts`). */
  schedule?: FieldEventSchedule
  field?: FieldLootState
  result?: FfaState['result']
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
  for (const type of [pickup, supply, delivery, objective]) {
    for (const [id] of match.entities.query(type)) match.entities.destroy(id)
  }
}

export function createMatch(rules: FfaRules = ffaRules, solo?: SoloOptions, round = 1,
  seed = solo?.seed ?? Math.floor(Math.random() * 0x100000000), source: MapId | ArenaMap = 'sluice',
  onPatchSpill?: Match['onPatchSpill']): Match {
  const base = typeof source === 'string' ? arenaMaps[source] : source
  const map = solo ? withCapacity(base, solo.bots + 1) : base
  const combat = createCombatWorld(map, {
    authoritative: true, breakable: 'owned',
    policy: {
      allowsDamage: () => true,
      respawn: id => {
        const site = respawnSite(match, id)
        return { ...site, spawn: solidGround(match, site.spawn) }
      }, respawnTime: () => match.status === 'final' ? finalRespawn(match) : rules.respawn,
      spawnProtection: () => match.status === 'final' && match.finalId === 'sumo' ? sumo.protection : 0.8,
      latency: source => {
        const viewTick = getOperator(match, source)?.lastInput.viewTick ?? 0
        return viewTick ? Math.max(0, Math.min(MAX_REWIND_TICKS, match.tick - viewTick)) : 0
      },
      dropWeapon: (owner, slot) => dropWeapon(match, owner, slot),
      rewind: (source, target) => rewindPose(match, source, target),
      damaged: (damage, amount) => {
        markFinalHit(match, damage.source, damage.target)
        countFinalDamage(match, damage, amount)
        spillOnHit(match, damage, amount)
      },
      pushed(source, target, launched) {
        markFinalHit(match, source, target)
        pushed(match, source, target, launched)
      },
      destroyedTerrain(source) {
        const pilot = getOperator(match, source)
        if (pilot) pilot.progress.stats.destruction++
      },
      knocked: (_source, target, kind, direction) => knockPatches(match, target, kind, direction),
      parried: (defender, attacker) => {
        stealPatch(match, defender, attacker)
        pullPatches(match, defender)
      },
      killed(target, damage) {
        if (match.entities.get(target.id, patchService)) {
          postBill(match, target.id, damage.source)
        } else if (match.entities.get(target.id, supply)) breakSupply(match, target.id, damage.source)
        else if (match.entities.get(target.id, prize)) claimPrize(match, target.id, damage.source)
        else if (getOperator(match, target.id)) {
          if (match.status === 'final') scoreFinalDeath(match, damage)
          if (canPlay(match)) {
            const actor = recordDeath(match, getOperator(match, target.id)!, damage)
            if (match.status === 'live') died(match, target.id, actor)
          }
        }
      },
    },
  })
  const random = seededRandom(seed)
  const ties = map.seats.map(() => random())
  const match: Match = {
    ...combat, map, rules, solo, seed, round, onPatchSpill, status: 'lobby', debugBots: false,
    votes: new Set(), notices: [], feed: [], feedSerial: 0, awards: [],
    random,
    tieOrder: map.seats.map((_, index) => index).sort((a, b) => ties[a] - ties[b] || a - b),
    nextId: 0, endAt: 0, revealAt: Infinity, finalId: 'sumo', finalStart: 0,
  }
  return match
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
    seat, connected: true, progress: { stats: freshStats(), spill: 0, streak: 0, stolen: 0, spilled: 0, peakPatches: 0 }, armor: plate,
    queue: [], lastInput: initial, lastInputAt: match.tick, lastSequence: 0,
    ack: 0, history: new Map(),
  }))
  pilot.life.revision = match.round * 65536
  if (match.status === 'live') pilot.life.spawnProtectedUntil = match.tick + ticks(1.5)
  return true
}

export function leaveMatch(match: Match, id: string) {
  match.votes.delete(id)
  const pilot = getOperator(match, id)
  if (pilot && match.status === 'live') releaseRelics(match, pilot)
  removePilot(match, id)
  if (match.status === 'countdown' && operators(match).length < 2) match.status = 'lobby'
  if (operators(match).length < 2) {
    if (match.status === 'live' || match.status === 'finalIntro') beginFinal(match)
    if (match.status === 'final') finishFinal(match)
  }
  checkVotes(match)
}

export function disposeMatch(match: Match) {
  disposeCombatWorld(match)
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
  const catchStarts = match.status === 'live' ? lootCatchStarts(match) : undefined
  const holes = match.holes.length
  const commands = applyCommands(match, tick)
  stepCombat(match, commands, active)
  if (match.status === 'live') for (const { pilot, input } of commands) {
    if (!input.combat.interactPressed || !pilot.connected) continue
    const service = visitService(pilot)
    if (service) match.notices.push({ owner: pilot.id, event: { type: 'objective',
      message: 'Surgeon · ' + service.amount + ' ' + pilotPatches[service.patch].name } })
  }
  if (match.status === 'live') advanceHospital(match)
  if (active) advanceBell(match)
  if (match.holes.length !== holes) dropIntoHoles(match)
  if (active) recordHistory(match)
  finishRoundTick(match, catchStarts)
}
