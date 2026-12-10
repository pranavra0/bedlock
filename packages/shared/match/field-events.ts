import { pilotAbilities } from '../../content/abilities/pilot'
import { spawnFlight } from '../combat/projectiles'
import { seconds, ticks } from '../combat/rules'
import { placeFieldPatches } from './loot'
import { seededRandom } from './random'
import type { Match } from './world'

export function advanceFieldEvents(match: Match, tick: number) {
  if (match.status !== 'live' || !match.map.fieldEvents) return
  const duration = ticks(match.rules.duration)
  for (const [index, beat] of match.map.fieldEvents.entries()) {
    const start = match.endAt - Math.floor(duration * (1 - beat.at))
    const warning = start - ticks(5)
    if ((tick !== start && tick !== warning) || !beat.sites.length) continue
    const draw = seededRandom(match.seed ^ Math.imul(match.round, 0x9e3779b9) ^ Math.imul(index + 1, 0x27d4eb2d))
    const site = beat.sites[Math.floor(draw() * beat.sites.length)]
    match.notices.push({ event: { type: 'fieldEvent', name: site.name, position: site.position, warning: tick === warning } })
    if (tick !== start) continue
    placeFieldPatches(match, site.patches, Math.min(match.endAt, tick + ticks(match.rules.lootLifetime)))
    if (site.dodgeball) {
      const ball = pilotAbilities.dodgeball
      spawnFlight(match, 'field-ball-' + index, site.position, site.dodgeball.direction,
        { ...ball, duration: Math.min(ball.duration, seconds(match.endAt - tick)) },
        { kind: 'ability', ability: 'dodgeball' })
    }
  }
}
