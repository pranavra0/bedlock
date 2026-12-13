import { heavensBell as bell } from '../../content/match/bell'
import { patchIds } from '../../content/patches/pilot'
import { lifetime, sphere, transform } from '../combat/components'
import { gravityShift, heavyTrigger } from '../combat/gravity'
import { swordResponse } from '../combat/spatial'
import { isDead, ticks } from '../combat/rules'
import { plus, vec, type Vec3 } from '../movement/math'
import { leaveRail } from '../movement/traversal'
import { spawnPickup } from './loot'
import { operators, pickups, type Match } from './world'

export function spawnBell(match: Match, ground: Vec3) {
  const { entities } = match
  if (entities.values(gravityShift).length) return
  const id = entities.create('bell-' + ++match.nextId)
  entities.set(id, transform, { position: plus(ground, vec(0, bell.radius)) })
  entities.set(id, sphere, { radius: bell.radius })
  entities.set(id, swordResponse, {})
  const state = entities.set(id, gravityShift, {
    returnSpeed: bell.returnSpeed, scale: bell.gravity, fuel: bell.fuelPerSecond, melee: bell.melee, limit: bell.limit,
  })
  entities.set(id, lifetime, { until: match.endAt - ticks(bell.seconds) })
  entities.set(id, heavyTrigger, () => {
    if (state.start !== undefined || match.tick + ticks(bell.seconds) >= match.endAt) return
    state.start = match.tick
    state.end = match.tick + ticks(bell.seconds)
    entities.set(id, lifetime, { until: state.end + ticks(bell.afterglow) })
  })
}

// Apply both pulses after the entire combat pass, including simultaneous sword contacts.
export function advanceBell(match: Match) {
  for (const [, state, pose] of match.entities.query(gravityShift, transform)) {
    if (match.tick === state.end) {
      for (const loot of pickups(match)) {
        if (!loot.velocity || (loot.kind !== 'patch' && loot.kind !== 'allPatch')) continue
        const angle = loot.id * Math.PI * (3 - Math.sqrt(5))
        const speed = bell.rainSpread * (0.5 + (loot.id % 7) / 12)
        loot.velocity = plus(loot.velocity, vec(speed * Math.cos(angle), 0, speed * Math.sin(angle)))
      }
    }
    if (match.tick !== state.start) continue
    for (const pilot of operators(match)) {
      if (isDead(pilot.vitals)) continue
      const m = pilot.movement
      leaveRail(m)
      m.mantle = null
      m.grounded = false
      m.velocity.y = Math.max(bell.launch, m.velocity.y)
    }
    for (let i = 0; i < bell.patches; i++) {
      const angle = i * Math.PI * (3 - Math.sqrt(5))
      const radius = bell.cloudRadius * Math.sqrt(i / bell.patches)
      const point = plus(pose.position, vec(radius * Math.cos(angle), bell.cloudHeight + bell.cloudDepth * Math.sin(i), radius * Math.sin(angle)))
      if (!match.map.contains(point)) {
        point.x = pose.position.x
        point.z = pose.position.z
      }
      spawnPickup(match, point, i % bell.jackpotEvery === 0 ? { kind: 'allPatch' }
        : { kind: 'patch', patch: patchIds[i % patchIds.length] }, undefined, vec(), match.endAt)
    }
  }
}
