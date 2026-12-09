/uimport RAPIER from '@dimforge/rapier3d-compat'
import { createMatch, startSolo, stepMatch, getOperator, disposeMatch } from '../packages/shared/match/world'
import { createBot } from '../packages/shared/match/bot'
import { ffaRules } from '../packages/content/match/ffa'
import { ranking } from '../packages/shared/match/round'
await RAPIER.init()
for (let seed = 1; seed <= 6; seed++) {
  const match = createMatch({ ...ffaRules, countdown: 0 }, { seed: seed * 104729, bots: 7, difficulty: 'Normal', botMelee: 'mixed' })
  startSolo(match, 'p'); getOperator(match, 'p')!.brain = createBot(0, seed, 'Normal', 'mixed')
  let last = ranking(match)
  while (match.status === 'live') { last = ranking(match); stepMatch(match); match.events.length = 0; match.notices.length = 0 }
  console.log('seed', seed, 'chips at selection:', last.map(r => r.chips).join(','), '| kills:', last.map(r => r.kills).join(','), '| titan:', match.candidate)
  disposeMatch(match)
}
