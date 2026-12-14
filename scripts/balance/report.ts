import { ffaRules } from '../../packages/content/match/ffa'
import { finalIds, finals } from '../../packages/content/match/finals'
import { patchIds } from '../../packages/content/patches/pilot'
import { rigIds } from '../../packages/content/rigs/pilot'
import { ticks } from '../../packages/shared/combat/rules'
import type { BotDifficulty } from '../../packages/shared/match/ffa'
import type { BalanceMatch } from './match'

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const mean = (values: number[]) => values.length ? (sum(values) / values.length).toFixed(1) : '—'
const rate = (part: number, total: number) => total ? `${(100 * part / total).toFixed(0)}%` : '—'
const table = (columns: string[], rows: (string | number)[][]) =>
  [columns, columns.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n')
const rigs = ['standard', ...rigIds] as const

export function balanceReport(matches: BalanceMatch[], difficulty: BotDifficulty, dealt = false) {
  const played = finalIds.filter(final => matches.some(match => match.final === final))
  const builds = matches.flatMap(match => match.builds)
  const winnerOf = (match: BalanceMatch) => match.builds.find(build => build.id === match.result.winner)
  const revealWins = matches.filter(match => match.result.winner === match.reveal[0].id)
  const targetBuilds = builds.filter(build => build.positive >= 25 && build.positive <= 35)

  // Rig matrix: each rig's win rate per final, as wins over the builds that flew it at the scramble's end.
  const matrix = rigs.map(rig => played.map(final => {
    const games = matches.filter(match => match.final === final)
    const flown = games.flatMap(match => match.builds).filter(build => build.rig === rig).length
    const wins = games.filter(match => winnerOf(match)?.rig === rig).length
    return { flown, wins, share: flown ? wins / flown : NaN }
  }))
  const best = played.map((_, column) => rigs.filter((_, row) => matrix[row][column].flown)
    .sort((a, b) => matrix[rigs.indexOf(b)][column].share - matrix[rigs.indexOf(a)][column].share))
  const bestIn = (rig: typeof rigs[number]) => played.filter((_, column) => best[column][0] === rig)
  const worstIn = (rig: typeof rigs[number]) => played.filter((_, column) => best[column].at(-1) === rig)

  const firstGun = matches.flatMap(match => match.firstGun)
  const formsAt = (form: number) => builds.filter(build => build.form >= form).length
  const gunWinners = matches.filter(match => (winnerOf(match)?.form ?? 1) >= 2).length
  const damage = (kind: string) => sum(matches.map(match => match.damage[kind] ?? 0))

  return [
    '# Finals balance',
    `${matches.length} seeded matches on Paradiso with eight ${difficulty} bots, ${ffaRules.duration} s scrambles, each final forced in turn. Bots choose loot with their usual priorities and use the course strategy for each final.${dealt ? ' Rigs were dealt in rotation the tick before each final, with patches clamped to the dealt rig\'s caps.' : ''}`,
    '## Scramble progression',
    'Each row counts pilots who have found a field gun at least once and the positive patches they still hold.',
    table(['Seconds', 'Found gun', 'Mean patches', 'Under 5 patches'], matches[0].samples.map(({ seconds }, i) => {
      const totals = matches.flatMap(match => match.samples[i].totals)
      return [seconds, rate(firstGun.filter(t => t > 0 && t <= ticks(seconds)).length, firstGun.length),
        mean(totals), rate(totals.filter(total => total < 5).length, totals.length)]
    })),
    '## Rig matrix',
    'Win rate: final wins over scramble-end builds flying the rig (no rig is `standard`). Every rig should be best in at least one final and worst in at least one.',
    table(['Rig', ...played.map(final => finals[final].name), 'Best in', 'Worst in'], rigs.map((rig, row) => [
      rig, ...matrix[row].map(cell => cell.flown ? `${rate(cell.wins, cell.flown)} (${cell.wins}/${cell.flown})` : '—'),
      bestIn(rig).map(final => finals[final].name).join(', ') || '**none**', worstIn(rig).map(final => finals[final].name).join(', ') || '—',
    ])),
    '## Finals',
    table(['Final', 'Matches', 'Mean winning score', 'T−60 leader won', 'Winners by rig'], played.map(final => {
      const games = matches.filter(match => match.final === final)
      const counts = rigs.map(rig => [rig, games.filter(match => winnerOf(match)?.rig === rig).length] as const).filter(([, n]) => n)
      return [finals[final].name, games.length, mean(games.map(match => match.result.placement[0]?.score ?? 0)),
        rate(games.filter(match => match.result.winner === match.reveal[0].id).length, games.length),
        counts.map(([rig, n]) => `${rig} ${n}`).join(', ')]
    })),
    `- The T−60 leader won **${revealWins.length}/${matches.length}** (${rate(revealWins.length, matches.length)}; target under 40%).`,
    `- Scramble-end builds averaged **${mean(builds.map(build => build.positive))} positive patches**; **${targetBuilds.length}/${builds.length}** reached 25–35, **${builds.filter(build => build.capped.length).length}/${builds.length}** capped a kind.`,
    '## Guns',
    `- Damage between pilots in the scramble: blade **${Math.round(damage('melee'))}**, guns **${Math.round(damage('weapon'))}**, abilities **${Math.round(damage('ability'))}** (${rate(damage('weapon'), damage('melee') + damage('weapon') + damage('ability'))} from guns).`,
    `- Builds at Form 2 or better: **${formsAt(2)}/${builds.length}**; at Form 3: **${formsAt(3)}/${builds.length}**. Winners at Form 2+: **${gunWinners}/${matches.length}**.`,
    table(['Weapon carried at scramble end', 'Builds', 'Final wins'], ['pistol', 'smg', 'shotgun', 'sniper', 'launcher'].map(weapon => [
      weapon, builds.filter(build => build.weapons.includes(weapon as never)).length,
      matches.filter(match => winnerOf(match)?.weapons.includes(weapon as never)).length,
    ])),
    '## Patches',
    table(['Kind', 'Positive pickups', 'Stacks at scramble end', 'Capped builds'], patchIds.map(kind => [
      kind, sum(matches.map(match => match.pickCounts[kind])), sum(builds.map(build => Math.max(0, build.patches[kind]))),
      builds.filter(build => build.capped.includes(kind)).length,
    ])),
    table(['Spill verb', 'Patches'], Object.keys(matches[0]?.spills ?? {}).map(verb =>
      [verb, sum(matches.map(match => match.spills[verb as keyof BalanceMatch['spills']]))])),
    '## Matches',
    table(['Final', 'Seed', 'Winner', 'Rig', 'Score', 'T−60 leader', 'Leader still first (s)'], matches.map(match => [
      finals[match.final].name, match.seed, match.result.winner ?? '—', winnerOf(match)?.rig ?? '—', match.result.placement[0]?.score ?? 0,
      match.reveal[0].id, (match.leaderTicks / ticks(1)).toFixed(0),
    ])),
  ].join('\n\n') + '\n'
}
