import RAPIER from '@dimforge/rapier3d-compat'
import type { BotDifficulty } from '../../packages/shared/match/ffa'
import { runMatch } from './match'

export interface MatchRequest { seed: number; round: number; difficulty: BotDifficulty }

await RAPIER.init()
process.on('message', ({ seed, round, difficulty }: MatchRequest) => {
  const result = runMatch(seed, difficulty, round)
  process.send!(result)
})
