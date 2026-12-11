import { ffaRules } from '../../packages/content/match/ffa'
import { patchIds } from '../../packages/content/patches/pilot'
import { rigIds } from '../../packages/content/rigs/pilot'
import { ticks } from '../../packages/shared/combat/rules'
import type { BotDifficulty } from '../../packages/shared/match/ffa'
import type { BalanceMatch } from './match'

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const mean = (values: number[]) => (sum(values) / values.length).toFixed(1)
const rate = (part: number, total: number) => total ? `${(100 * part / total).toFixed(1)}%` : '—'
const table = (columns: string[], rows: (string | number)[][]) =>
  [columns, columns.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n')

export function balanceReport(matches: BalanceMatch[], difficulty: BotDifficulty) {
  const builds = matches.flatMap(match => match.builds)
  const revealWins = matches.filter(match => match.result.winner === match.reveal[0].id)
  const gaps = matches.map(match => match.reveal[0].patches - match.reveal[1].patches)
  const targetBuilds = builds.filter(build => build.positive >= 25 && build.positive <= 35)
  const winningBuilds = matches.flatMap(match => match.builds.filter(build => build.id === match.result.winner))
  const topCaps = (build: typeof builds[number]) => {
    const top = Math.max(...build.capped.map(kind => build.patches[kind]))
    return build.capped.filter(kind => build.patches[kind] === top)
  }
  const paragraphs = [
    '# Colosseum Rumble balance',
    `${matches.length} seeded matches on the checked-in Paradiso map with eight ${difficulty} bots and mixed melee. Each used the stock ${ffaRules.duration} s scramble, ${ffaRules.finalDuration} s Colosseum Rumble. The final is revealed ${ffaRules.finalReveal} s before the scramble ends.`,
    '## Scramble lead and match outcome',
    `- The T−60 leader won in **${revealWins.length}/${matches.length}** matches (${rate(revealWins.length, matches.length)}). Its mean lead over second place was **${mean(gaps)} net patches** (range ${Math.min(...gaps)}–${Math.max(...gaps)}). On average it held first place for **${mean(matches.map(match => match.leaderTicks / ticks(1)))} of the final 60 seconds**.`,
    `- Scramble-end builds averaged **${mean(builds.map(build => build.positive))} positive patches** (range ${Math.min(...builds.map(build => build.positive))}–${Math.max(...builds.map(build => build.positive))}). **${targetBuilds.length}/${builds.length}** reached 25–35 patches, and **${builds.filter(build => build.capped.length).length}/${builds.length}** capped at least one kind.`,
    table(['Seed', 'Round', 'T−60 leader', 'Net first / second', 'Seconds still first', 'Winner', 'Final score'], matches.map((match, i) => [
      match.seed, match.round, match.reveal[0].id, `${match.reveal[0].patches} / ${match.reveal[0].patches - gaps[i]}`,
      (match.leaderTicks / ticks(1)).toFixed(1), match.result.winner ?? '—', match.result.placement[0]?.score ?? 0,
    ])),
    '## Patch flow and bot activity',
    'Spills count patches removed from a build, including direct parry transfers. Expiry counts uncollected loot whose lifetime ended during the scramble. Combat damage counts resolved operator-on-operator damage, including armor.',
    table(['Seed', 'Round', 'Pilot damage', 'Kills', 'Route recoveries', 'Damage spill', 'Launch', 'Spike', 'Parry', 'Death', 'Bounty death', 'Rig overflow', 'Direct steals', 'Expired +', 'Expired down', 'Expired other'], matches.map(match => [
      match.seed, match.round, Math.round(match.liveDamage), sum(match.builds.map(build => build.kills)), sum(match.builds.map(build => build.recoveries)),
      ...Object.values(match.spills), match.stolen, match.expired.positive, match.expired.down, match.expired.other,
    ])),
    table(['Kind', 'Positive pickups', 'Positive stacks at the scramble end', 'Capped builds', 'Winners with this top capped kind'], patchIds.map<(string | number)[]>(kind => [
      kind, sum(matches.map(match => match.pickCounts[kind])), sum(builds.map(build => Math.max(0, build.patches[kind]))),
      builds.filter(build => build.capped.includes(kind)).length, winningBuilds.filter(build => topCaps(build).includes(kind)).length,
    ]).concat([['No capped kind', '—', '—', '—', winningBuilds.filter(build => !build.capped.length).length]])),
    'A winner’s top capped kind is its largest capped stack at the scramble end. Tied kinds each receive credit.',
    '## Rigs at the scramble end',
    table(['Rig', 'Pickups', 'Scramble-end builds', 'Build share', 'Final wins'], (['standard', ...rigIds] as const).map(rig => {
      const withRig = builds.filter(build => build.rig === rig).length
      return [rig, rig === 'standard' ? '—' : sum(matches.map(match => match.rigPicks[rig])), withRig, rate(withRig, builds.length),
        winningBuilds.filter(build => build.rig === rig).length]
    })),
    '## Positive patches by pilot over time',
    'The tables use seat order and count positive stacks. Final placement uses score, then net scramble stacks.',
    ...matches.map(match => [
      `### Seed ${match.seed}, round ${match.round}`,
      table(['Scramble seconds', ...match.builds.map(build => build.id)], match.samples.map(sample => [sample.seconds, ...sample.totals])),
    ].join('\n\n')),
  ]
  return paragraphs.join('\n\n') + '\n'
}
