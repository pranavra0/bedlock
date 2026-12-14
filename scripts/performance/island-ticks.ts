import { createHash } from 'node:crypto'
import RAPIER from '@dimforge/rapier3d-compat'
import { arenaMaps, withCapacity } from '../../packages/content/maps'
import { ffaRules } from '../../packages/content/match/ffa'
import { createBot } from '../../packages/shared/match/bot'
import { beginRound } from '../../packages/shared/match/round'
import { createMatch, disposeMatch, getOperator, joinMatch, operators, stepMatch } from '../../packages/shared/match/world'
import { distribution } from './statistics'

await RAPIER.init()
const seed = 147
const count = Number(process.argv[2] ?? 8)
const limit = Number(process.argv[3] ?? Infinity)
if (!Number.isInteger(count) || count < 2 || !(limit === Infinity || Number.isInteger(limit) && limit > 0)) {
  throw new Error('Expected a bot count and optional positive tick limit')
}
const match = createMatch(ffaRules, undefined, 1, seed, withCapacity(arenaMaps.paradiso, count))
try {
  if (count > match.map.seats.length) throw new Error('Too many bots for this map')
  for (let seat = 0; seat < count; seat++) {
    const id = 'bot-' + seat
    joinMatch(match, id, seat)
    getOperator(match, id)!.brain = createBot(seat, seed, 'Hard')
  }
  const setupStart = performance.now()
  beginRound(match)
  const setupMs = performance.now() - setupStart
  const trace = createHash('sha256')
  const pilots = operators(match)
  const phases = new Map<string, number[]>()
  while (match.status !== 'finished' && match.tick < limit) {
    const phase = match.status
    let samples = phases.get(phase)
    if (!samples) phases.set(phase, samples = [])
    const start = performance.now()
    stepMatch(match)
    samples.push(performance.now() - start)
    trace.update(JSON.stringify(pilots.map(pilot => [pilot.movement.position, pilot.vitals.value])))
  }
  console.log('Round setup (ms)', setupMs)
  console.log('Position and health trace', trace.digest('hex'))
  for (const [phase, samples] of phases) console.log(phase, distribution(samples), 'over 60 Hz budget', samples.filter(ms => ms > 1000 / 60).length)
} finally { disposeMatch(match) }
