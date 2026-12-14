/** Run with node --import tsx scripts/balance/experience.ts 4 5 6 7. CSV goes to stdout. */
import RAPIER from '@dimforge/rapier3d-compat'
import { spillable } from '../../packages/content/patches/pilot'
import { directionOf } from '../../packages/shared/combat/aim'
import { ticks } from '../../packages/shared/combat/rules'
import { operators, type Match } from '../../packages/shared/match/world'
import { dot, length, minus, plus, vec } from '../../packages/shared/movement/math'
import { hasClearPath } from '../../packages/shared/physics/stage'
import { runMatch } from './match'

const seeds = process.argv.slice(2).map(Number)
if (!seeds.length || seeds.some(s => !Number.isInteger(s) || s < 0 || s > 0xffffffff)) {
  throw new Error('Pass one or more unsigned 32-bit seeds.')
}
await RAPIER.init()
let header = true
for (const seed of seeds) {
  const rows = Array.from({ length: 8 }, (_, seat) => ({
    seed, seat, alive: 0, near: 0, clear: 0, view: 0, has: 0, gun: 0, rig: 0,
    longest: 0, peak: 0, casts: 0, first: 0, stuck: 0, hi: 0,
  }))
  const gaps = rows.map(() => 0)
  const casts = new Map<string, number>()
  const game = runMatch(seed, 'Normal', 1, 'sumo', false, observe)
  console.error('Seed', seed, 'cast cues', Object.fromEntries(casts))
  if (header) console.log([...Object.keys(rows[0]), ...game.samples.map(s => 't' + s.seconds)].join(','))
  header = false
  for (const row of rows) console.log([...Object.values(row), ...game.samples.map(s => s.totals[row.seat])].join(','))

  function observe(match: Match) {
    for (const { event, owner } of match.events) {
      if (event.type !== 'ability' || event.cue !== 'cast') continue
      const pilot = operators(match).find(p => p.id === owner)
      if (!pilot) continue
      rows[pilot.seat].casts++
      casts.set(event.ability, (casts.get(event.ability) ?? 0) + 1)
    }
    if (match.tick % ticks(0.5)) return
    const live = operators(match).filter(p => p.vitals.value > 0).map(p => ({
      pilot: p, point: plus(p.movement.position, vec(0, p.movement.height * 0.7)),
    }))
    for (const { pilot, point } of live) {
      const { seat } = pilot
      const row = rows[seat]
      const { yaw, pitch } = pilot.look.aim
      const forward = directionOf(yaw, pitch)
      // Nested opportunities, not a camera frustum or a measure of player recognition.
      let near = false, clear = false, view = false
      for (const other of live) {
        if (other.pilot === pilot) continue
        const delta = minus(other.point, point)
        const distance = length(delta)
        if (distance > 50) continue
        near = true
        if (!hasClearPath(match.terrain, point, other.point)) continue
        clear = true
        if (dot(delta, forward) > distance * Math.SQRT1_2) view = true
      }
      row.alive++
      if (near) row.near++
      if (clear) row.clear++
      if (view) row.view++
      gaps[seat] = view ? 0 : gaps[seat] + 0.5
      row.longest = Math.max(row.longest, gaps[seat])
      if (view && !row.first) row.first = match.tick / ticks(1)
      if (pilot.abilities.equipped) row.has++
      if (pilot.weaponControl.arsenal.slots.length > 1) row.gun++
      if (pilot.rig.id) row.rig++
      const total = spillable(pilot.patches)
      row.peak = Math.max(row.peak, total)
      if (total >= 20) row.hi++
      if (length(pilot.movement.velocity) < 1) row.stuck++
    }
  }
}
