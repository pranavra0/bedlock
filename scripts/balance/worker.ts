import RAPIER from '@dimforge/rapier3d-compat'
import type { BotDifficulty } from '../../packages/shared/match/ffa'
import { runMatch } from './match'
import type { FinalId } from '../../packages/content/match/finals'

export interface MatchRequest { seed: number; round: number; difficulty: BotDifficulty; final: FinalId; deal: boolean }

await RAPIER.init()
process.on('message', ({ seed, round, difficulty, final, deal }: MatchRequest) => {
  const result = runMatch(seed, difficulty, round, final, deal)
  process.send!(result)
})
