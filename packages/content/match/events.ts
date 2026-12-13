import { supplyFlight } from '../../shared/match/ffa'
import { meteorEvent } from './meteor'

/**
 * Scramble events: each entry is one event the scheduler (`shared/match/field-events.ts`)
 * can run. Events never block each other: a meteor shower, the Prism and a cache can all be up at once.
 *
 * Each scramble the scheduler runs every `'always'` entry, then draws `eventDraws` (in `ffaRules`) of the rest by
 * `weight`, without repeats, from those the map can host. A drawn run starts at a seeded point inside `window`
 * (fractions of the scramble), or `first` seconds in. An entry with `every` runs again that many seconds after each
 * run ends; with neither `window` nor `first` its first run is `every` seconds in. All draws come from the round's seed.
 *
 * `sites` names a pool the map authors (`ArenaMap.eventSites`); each run draws one site from it, and a map without
 * that pool never runs the event. Without `sites` the effect finds its own place (a supply site).
 *
 * Effects are existing mechanics, applied in order when the run starts. A `drop` and the `meteor` shower act at the
 * warning instead: the dropship flies in and the sky turns during the lead, and the capsule or first meteor lands at
 * the start.
 * - `drop`: a dropship drops `count` capsules at the site's points (or at a supply site). `limited` waits while
 *   `supplyLimit` capsules are down, and slips the run until there's room.
 * - `patches`: patches at the site's points, for `lootLifetime`.
 * - `ball`: a neutral, sword-battable Dodgeball along the site's `direction`.
 * - `meteor`: the meteor shower (`meteor.ts`), over the map's `meteorSites`. The run lasts until the shower clears.
 * - `prism`: a Prism enters over a supply site. The run lasts until it breaks.
 * - `fog`: arena-wide visibility falls off with distance for the duration of the run.
 */
export type FieldEffect =
  | { kind: 'drop'; count?: number; limited?: boolean }
  | { kind: 'patches' }
  | { kind: 'ball' }
  | { kind: 'meteor' }
  | { kind: 'prism' }
  | { kind: 'bell' }
  | { kind: 'fog'; density: number; fade: number }

export interface FieldEventDefinition {
  /** The HUD's name for it. With a site the HUD line reads "name: site". */
  name: string
  /** Push a HUD line at the warning ("… in N seconds") and at the start. Off for events with their own presentation. */
  announce: boolean
  /** Seconds of warning before it starts. A repeating event's warning is at most half its period. */
  lead: number
  /** When its first run may start, as a fraction of the scramble; drawn uniformly inside. */
  window?: readonly [number, number]
  /** Or: its first run starts this many seconds into the scramble. */
  first?: number
  /** `'always'` runs every scramble; otherwise its weight in the scramble's draw (0 never runs). */
  weight: number | 'always'
  /** Seconds a run lasts after it starts, unless an effect holds it longer (the Prism, the meteor shower). */
  duration: number
  /** Runs again this many seconds after each run ends. */
  every?: number
  sites?: string
  effects: readonly FieldEffect[]
}

const entry = (definition: FieldEventDefinition) => definition

export const fieldEventCatalog = {
  /** The dropships: a capsule every 12 s while fewer than `supplyLimit` are down. The dropship is its own warning. */
  supplyDrop: entry({
    name: 'Supply drop', announce: false, lead: supplyFlight.approach, weight: 'always', duration: 0, every: 12,
    effects: [{ kind: 'drop', limited: true }],
  }),
  /** Bedlock's Smash Ball: a Prism enters, and a new one 50 s after each breaks. */
  prism: entry({
    name: 'Prism', announce: false, lead: 0, first: 30, weight: 'always', duration: 0, every: 50,
    effects: [{ kind: 'prism' }],
  }),
  /** A neutral Dodgeball rolls through a bowl strewn with patches. */
  dodgeballRun: entry({
    name: 'Dodgeball Run', announce: true, lead: 5, window: [0.25, 0.4], weight: 1, duration: 6, sites: 'dodgeball',
    effects: [{ kind: 'patches' }, { kind: 'ball' }],
  }),
  /** A row of patches somewhere out of the way. */
  cache: entry({
    name: 'Cache', announce: true, lead: 5, window: [0.65, 0.82], weight: 1, duration: 0, sites: 'caches',
    effects: [{ kind: 'patches' }],
  }),
  /** The meteor shower; its own timeline carries the warning, so it is dispatched `lead` early. */
  meteorShower: entry({
    name: 'Meteor shower', announce: false, lead: meteorEvent.warning, window: [0.45, 0.62], weight: 1.5, duration: 0,
    effects: [{ kind: 'meteor' }],
  }),
  /** Three dropships at once over one district: a pile worth fighting over. */
  supplyConvoy: entry({
    name: 'Supply Convoy', announce: true, lead: 5, window: [0.3, 0.75], weight: 0.8, duration: 0, sites: 'convoys',
    effects: [{ kind: 'drop', count: 3 }],
  }),
  heavensBell: entry({
    name: "Heaven's Bell", announce: false, lead: 4, first: 85, weight: 'always', duration: 0,
    effects: [{ kind: 'bell' }],
  }),
  fogBank: entry({
    name: 'Fog Bank', announce: true, lead: 5, window: [0.2, 0.78], weight: 1, duration: 15,
    effects: [{ kind: 'fog', density: 0.055, fade: 2 }],
  }),
}

export type FieldEventId = keyof typeof fieldEventCatalog
export type FieldEventCatalog = Readonly<Record<FieldEventId, FieldEventDefinition>>
export const fieldEventIds = Object.keys(fieldEventCatalog) as FieldEventId[]

/** A copy of the catalog with some entries retuned, for a mode, the harness or a test. */
export function tuneEvents(changes: Partial<Record<FieldEventId, Partial<FieldEventDefinition>>>): FieldEventCatalog {
  return Object.fromEntries(fieldEventIds.map(id => [id, { ...fieldEventCatalog[id], ...changes[id] }])) as FieldEventCatalog
}
