import { fork } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { botDifficulties, type BotDifficulty } from '../../packages/shared/match/ffa'
import type { BalanceMatch } from './match'
import { balanceReport } from './report'
import { finalIds, type FinalId } from '../../packages/content/match/finals'
import type { MatchRequest } from './worker'

const { values } = parseArgs({ options: {
  seeds: { type: 'string', default: '1,2,3,4,5,6,7,8' },
  matches: { type: 'string', default: '1' },
  difficulty: { type: 'string', default: 'Normal' },
  jobs: { type: 'string', default: '4' },
  out: { type: 'string' },
  finals: { type: 'string', default: finalIds.join(',') },
  /** Deal every pilot a rig in rotation before the final, so the rig matrix compares rigs on equal samples. */
  deal: { type: 'boolean', default: false },
} })

const seeds = values.seeds!.split(',').map(seed => /^\d+$/.test(seed) ? Number(seed) : NaN)
const count = Number(values.matches)
const jobs = Number(values.jobs)
const difficulty = values.difficulty as BotDifficulty
if (seeds.some(seed => !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
  || new Set(seeds).size !== seeds.length || !Number.isSafeInteger(count) || count < 1
  || !Number.isSafeInteger(jobs) || jobs < 1 || !botDifficulties.includes(difficulty)) {
  throw new Error('Use unique comma-separated uint32 seeds, positive match and job counts, and Easy, Normal or Hard difficulty.')
}

const forced = values.finals!.split(',') as FinalId[]
if (forced.some(final => !finalIds.includes(final))) throw new Error(`Finals are ${finalIds.join(', ')}.`)
const requests = forced.flatMap(final => seeds.flatMap(seed => Array.from({ length: count }, (_, index) => ({ seed, round: index + 1, difficulty, final, deal: values.deal! }))))
const results: BalanceMatch[] = []
const workers = Array.from({ length: Math.min(jobs, requests.length) }, () =>
  fork(new URL('./worker.ts', import.meta.url), [], { serialization: 'advanced' }))
let next = 0
try {
  await Promise.all(workers.map(async worker => {
    while (next < requests.length) {
      const index = next++
      const request = requests[index]
      results[index] = await new Promise<BalanceMatch>((resolve, reject) => {
        const onExit = (code: number | null, signal: string | null) =>
          reject(new Error(`Seed ${request.seed}, round ${request.round} worker exited (${code ?? signal}).`))
        worker.once('exit', onExit)
        worker.once('message', (result: BalanceMatch) => {
          worker.off('exit', onExit)
          resolve(result)
        })
        worker.send(request satisfies MatchRequest, error => { if (error) reject(error) })
      })
      process.stderr.write(`Finished ${request.final}, seed ${request.seed}, round ${request.round}.\n`)
    }
  }))
} finally {
  for (const worker of workers) worker.kill()
}

const report = balanceReport(results, difficulty, values.deal)
if (values.out) {
  await mkdir(dirname(values.out), { recursive: true })
  await writeFile(values.out, report)
} else process.stdout.write(report)
