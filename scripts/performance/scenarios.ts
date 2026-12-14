import type { CaptureFrame, CaptureSetup } from '../../apps/client/environment/capture'
import { sluiceRangeSpawn, sluiceSeats } from '../../packages/content/maps/sluice'
import { facingOf } from '../../packages/shared/combat/aim'
import { vec } from '../../packages/shared/movement/math'

const apron = [vec(-5.8, 0.018, 21), vec(-3.5, 0.018, 22.5), vec(-1.7, 0.018, 24),
  vec(0.9, 0.018, 22.4), vec(2.9, 0.018, 23.6), vec(5.1, 0.018, 22.5), vec(7.1, 0.018, 21)]
const base: CaptureSetup = { seed: 147, bots: 0, spawn: sluiceRangeSpawn, yaw: 0,
  loadout: { ability: 'twister' } }
const battle = { ...base, bots: sluiceSeats.length - 1, spawn: vec(0, 0.018, 29), seats: apron }
const fixtureAt = 36
const castFrames = new Set([8, 25])

export interface Scenario {
  name: string
  setup: CaptureSetup
  frame(index: number): CaptureFrame
  rematchEvery?: number
}

function input(index: number, options: { move?: boolean; boost?: boolean; fire?: boolean; cast?: boolean; turn?: boolean } = {}): CaptureFrame {
  const phase = index % 180
  const yaw = options.turn ? Math.sin(index / 42) * 0.7 : 0
  const facing = facingOf(yaw)
  return {
    input: {
      aim: { yaw, pitch: options.cast ? -0.2 : -0.05, ads: Boolean(options.fire), shoulder: 1 },
      movement: { facing, wish: options.move ? facing : vec(), boost: Boolean(options.boost),
        jump: Boolean(options.move && phase === 28), jumpHeld: Boolean(options.move && phase >= 28 && phase < 37), crouch: false },
      combat: { fire: Boolean(options.fire), melee: false, meleePressed: false, 
        deployPressed: Boolean(options.cast && castFrames.has(phase)) },
    },
  }
}

function wide(index: number, high = true) {
  return {
    eye: high ? vec(38 + Math.sin(index / 105) * 12, 34, 63 - index % 180 / 20)
      : vec(32 + Math.sin(index / 105) * 10, 12, 41),
    focus: vec(4, 5, -18),
  }
}

export const scenarios: Scenario[] = [
  { name: 'menu', setup: { ...base, mode: 'menu' }, frame: () => ({}) },
  { name: 'practice', setup: { ...base, mode: 'practice' }, frame: index => input(index) },
  { name: 'empty-arena', setup: base, frame: index => input(index) },
  { name: 'traversal', setup: base, frame: index => input(index, { move: true, turn: true }) },
  { name: 'max-speed', setup: { ...base, spawn: vec(26, 24, 49) },
    frame: index => input(index, { move: true, boost: true }) },
  { name: 'sustained-fire', setup: base, frame: index => input(index, { fire: true }) },
  { name: 'dense-combat', setup: battle, frame: index => input(index, { fire: true, cast: true, turn: true }) },
  { name: 'simultaneous-abilities', setup: { ...base, spawn: vec(4, 0.018, 38) },
    frame: index => input(index, { cast: true, fire: true }) },
  { name: 'destruction', setup: battle, frame: index => ({ ...wide(index),
    ...input(index, { fire: true, cast: true }), fixture: index === fixtureAt ? 'collapse' : undefined }) },
  { name: 'ragdolls', setup: battle, frame: index => ({ ...wide(index, false), ...input(index),
    fixture: index === fixtureAt + 60 ? 'deaths' : undefined }) },
  { name: 'max-bots', setup: { ...battle, seats: undefined }, frame: index => input(index, { move: true, boost: true, fire: true }) },
  { name: 'visibility', setup: base, frame: index => ({ ...wide(index), ...input(index) }) },
  { name: 'rematches', setup: battle, rematchEvery: 180, frame: index => input(index, { move: true, fire: true }) },
]

export function islandScenarios(seats: readonly { spawn: typeof base.spawn }[]): Scenario[] {
  const setup = { ...base, bots: seats.length - 1, spawn: seats[0].spawn }
  return [
    { name: 'island-battle', setup: { ...setup, seats: apron.map(p => vec(p.x, setup.spawn.y, p.z)) },
      frame: index => input(index, { fire: true, cast: true, turn: true }) },
    { name: 'island-overlook', setup, frame: index => ({ ...input(index), eye: vec(90, 85, 140 - index % 180 / 4), focus: vec(0, 10, 0) }) },
  ]
}
