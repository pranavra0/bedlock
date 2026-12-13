import { spawnBell } from './bell'
import { gravityShift } from '../combat/gravity'
import { pilotAbilities } from '../../content/abilities/pilot'
import { fieldEventIds, type FieldEffect, type FieldEventDefinition, type FieldEventId } from '../../content/match/events'
import type { FieldEventSite } from '../../content/maps/arena'
import { prize } from '../combat/orbital'
import { spawnFlight } from '../combat/projectiles'
import { seconds, ticks } from '../combat/rules'
import { dispatchSupply, placeFieldPatches } from './loot'
import { clearMeteorEvent, startMeteorEvent } from './meteor-event'
import { spawnPrismAtSupply } from './prism'
import { seededRandom } from './random'
import { vec } from '../movement/math'
import { supply, type Match } from './world'

/**
 * The scramble's event scheduler. Events are content entries (`content/match/events.ts`);
 * this file only knows how to time them and how to apply each effect kind. Every run is independent, so any number
 * can be up at once and none blocks another.
 */
export interface FieldEventRun {
  id: string
  event: FieldEventId
  /** The tick the warning goes out, and the tick it starts. A run that can't start yet slips both. */
  warnAt: number
  startAt: number
  /** The tick its duration runs out; an effect may hold it longer. */
  endAt?: number
  site?: FieldEventSite
  phase: 'scheduled' | 'warned' | 'running' | 'done'
  /** The meteor sequence or Prism this run put up, which holds it until gone. */
  holding?: string
}

export interface FieldEventSchedule {
  random: () => number
  runs: FieldEventRun[]
  next: number
}

export interface FieldFog {
  start: number
  end: number
  fadeTicks: number
  density: number
}

/** What the scheduler needs from each effect kind. Adding an event never touches this; adding an effect kind does. */
interface EffectRunner<K extends FieldEffect['kind']> {
  /** Whether the map can host it. */
  available?(match: Match): boolean
  /** Whether it can start now; a run waits, slipping, until it can. */
  ready?(match: Match, effect: Extract<FieldEffect, { kind: K }>): boolean
  /** At the warning. */
  warn?(match: Match, run: FieldEventRun, effect: Extract<FieldEffect, { kind: K }>, tick: number): void
  /** At the start. */
  start?(match: Match, run: FieldEventRun, effect: Extract<FieldEffect, { kind: K }>, tick: number): void
  /** Keeps the run going past its duration. */
  holds?(match: Match, run: FieldEventRun): boolean
}

const effects: { [K in FieldEffect['kind']]: EffectRunner<K> } = {
  drop: {
    available: match => match.map.supplies.length > 0,
    ready: (match, effect) => !effect.limited
      || match.entities.values(supply).filter(capsule => !capsule.crate).length < match.rules.supplyLimit,
    warn(match, run, effect, tick) {
      for (let index = 0; index < (effect.count ?? 1); index++) dispatchSupply(match, run.startAt, tick, run.site?.points)
    },
  },
  patches: {
    start(match, run, _effect, tick) {
      if (run.site?.points) placeFieldPatches(match, run.site.points, Math.min(match.endAt, tick + ticks(match.rules.lootLifetime)))
    },
  },
  ball: {
    start(match, run, _effect, tick) {
      if (!run.site?.direction) return
      const ball = pilotAbilities.dodgeball
      spawnFlight(match, 'field-ball-' + run.id, run.site.position, run.site.direction,
        { ...ball, duration: Math.min(ball.duration, seconds(match.endAt - tick)) },
        { kind: 'ability', ability: 'dodgeball' })
    },
  },
  meteor: {
    available: match => Boolean(match.map.meteorSites?.length),
    warn(match, run, _effect, tick) {
      startMeteorEvent(match, tick)
      run.holding = match.meteor?.id
    },
    holds: (match, run) => Boolean(run.holding && match.meteor?.id === run.holding),
  },
  prism: {
    available: match => match.map.supplies.length > 0,
    start(match, run, _effect, tick) { run.holding = spawnPrismAtSupply(match, tick) },
    holds: (match, run) => Boolean(run.holding && match.entities.get(run.holding, prize)),
  },
  bell: {
    available: match => match.map.supplies.length > 0,
    start(match) {
      const sites = match.map.supplies
      spawnBell(match, sites[Math.floor(match.schedule!.random() * sites.length)])
    },
  },
  fog: {},
}

const runner = (effect: FieldEffect) => effects[effect.kind] as EffectRunner<FieldEffect['kind']>

const catalog = (match: Match) => match.rules.fieldEvents

/** Fog is derived from the active run, so late joiners see the same weather. */
export function fieldFog(match: Match): FieldFog | undefined {
  if (match.status !== 'live') return undefined
  for (const run of match.schedule?.runs ?? []) {
    if (run.phase !== 'running' || run.endAt === undefined) continue
    const fog = catalog(match)[run.event].effects.find(effect => effect.kind === 'fog')
    if (fog) return { start: run.startAt, end: Math.min(run.endAt, match.endAt), fadeTicks: ticks(fog.fade), density: fog.density }
  }
  return undefined
}

/** Whether the map can host the event: its site pool, and what its effects need. */
export function canHost(match: Match, definition: FieldEventDefinition) {
  if (definition.sites && !match.map.eventSites?.[definition.sites]?.length) return false
  return definition.effects.every(effect => runner(effect).available?.(match) ?? true)
}

/** A repeating event's warning is at most half its period, so a dropship never outruns the next one. */
function leadTicks(definition: FieldEventDefinition) {
  const lead = ticks(definition.lead)
  return definition.every ? Math.min(lead, Math.floor(Math.max(1, ticks(definition.every)) / 2)) : lead
}

function addRun(match: Match, event: FieldEventId, startAt: number) {
  const schedule = match.schedule!
  const definition = catalog(match)[event]
  const pool = definition.sites ? match.map.eventSites?.[definition.sites] : undefined
  const site = pool?.length ? pool[Math.floor(schedule.random() * pool.length)] : undefined
  const run: FieldEventRun = { id: `${event}-${schedule.next++}`, event, warnAt: startAt - leadTicks(definition), startAt,
    phase: 'scheduled', ...(site && { site }) }
  schedule.runs.push(run)
  return run
}

/**
 * Plans the scramble's events as the round begins: every `'always'` entry, then `eventDraws` of the rest drawn by
 * weight without repeats, each at a seeded point in its window. From the round's own seeded stream.
 */
export function scheduleFieldEvents(match: Match, tick: number) {
  const random = seededRandom(match.seed ^ Math.imul(match.round, 0x2c1b3c6d) ^ 0x297a2d39)
  match.schedule = { random, runs: [], next: 0 }
  const events = catalog(match)
  const duration = ticks(match.rules.duration)
  const firstStart = (id: FieldEventId) => {
    const { window, first, every } = events[id]
    if (window) return tick + Math.floor(duration * (window[0] + random() * (window[1] - window[0])))
    return tick + ticks(first ?? every ?? 0)
  }
  const hosted = fieldEventIds.filter(id => events[id].weight !== 0 && canHost(match, events[id]))
  const drawn = hosted.filter(id => events[id].weight === 'always')
  const pool = hosted.filter(id => events[id].weight !== 'always')
  for (let draw = 0; draw < match.rules.eventDraws && pool.length; draw++) {
    const weights = pool.map(id => events[id].weight as number)
    let roll = random() * weights.reduce((a, b) => a + b, 0)
    const found = weights.findIndex(weight => (roll -= weight) < 0)
    drawn.push(...pool.splice(found < 0 ? pool.length - 1 : found, 1))
  }
  for (const id of drawn) addRun(match, id, firstStart(id))
}

/** Puts an event up now, outside the draw: the practice menu's meteor shower, or a test. */
export function triggerFieldEvent(match: Match, event: FieldEventId, tick = match.tick) {
  match.schedule ??= { random: seededRandom(match.seed ^ tick), runs: [], next: 0 }
  const run = addRun(match, event, tick)
  run.startAt = tick + leadTicks(catalog(match)[event])
  run.warnAt = tick
  return run
}

function announce(match: Match, run: FieldEventRun, definition: FieldEventDefinition, warning: boolean) {
  if (!definition.announce) return
  const name = run.site ? `${definition.name}: ${run.site.name}` : definition.name
  match.notices.push({ event: { type: 'fieldEvent', name, position: run.site?.position ?? vec(),
    warning, ...(warning && { seconds: seconds(run.startAt - run.warnAt) }) } })
}

/** Each live tick: warn, start, hold and end runs, and queue each repeating event's next run as one ends. */
export function advanceFieldEvents(match: Match, tick: number) {
  const schedule = match.schedule
  if (match.status !== 'live' || !schedule) return
  for (const run of [...schedule.runs]) {
    const definition = catalog(match)[run.event]
    if (run.phase === 'scheduled' && tick >= run.warnAt) {
      if (!definition.effects.every(effect => runner(effect).ready?.(match, effect) ?? true)) continue
      const lead = run.startAt - run.warnAt
      run.startAt = Math.max(run.startAt, tick + lead)
      run.warnAt = tick
      if (run.startAt >= match.endAt) {
        run.phase = 'done'
        continue
      }
      run.phase = 'warned'
      if (run.startAt > tick) announce(match, run, definition, true)
      for (const effect of definition.effects) runner(effect).warn?.(match, run, effect, tick)
    }
    if (run.phase === 'warned' && tick >= run.startAt) {
      run.phase = 'running'
      run.endAt = run.startAt + ticks(definition.duration)
      announce(match, run, definition, false)
      for (const effect of definition.effects) runner(effect).start?.(match, run, effect, tick)
    }
    if (run.phase === 'running' && tick >= run.endAt!
      && !definition.effects.some(effect => runner(effect).holds?.(match, run))) {
      run.phase = 'done'
      if (definition.every) addRun(match, run.event, tick + ticks(definition.every))
    }
  }
  schedule.runs = schedule.runs.filter(run => run.phase !== 'done')
}

/** Ends every run: a final or a new round. The meteor shower and Prism clear with their own resets. */
export function clearFieldEvents(match: Match) {
  for (const [id] of match.entities.query(gravityShift)) match.entities.destroy(id)
  match.schedule = undefined
  clearMeteorEvent(match)
}
