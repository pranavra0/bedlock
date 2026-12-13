import { patchIds } from '../../content/patches/pilot'
import { addPatches } from '../combat/patches'
import { isDead, ticks } from '../combat/rules'
import { component, type Entity } from '../ecs/world'
import type { Vec3 } from '../movement/math'
import { distance } from './loot'
import { getOperator, operators, type Match } from './world'

export interface ObjectiveState {
  site: number
  owner?: Entity
  dropped?: Vec3
  resetAt?: number
  readyAt?: number
  progress: number
  contested?: boolean
}

export const objective = component<ObjectiveState>('scramble objective')

export function spawnObjectives(match: Match) {
  match.map.objectives?.forEach((_, site) => {
    const id = match.entities.create('objective-' + site)
    match.entities.set(id, objective, { site, progress: 0 })
  })
}

export function advanceObjectives(match: Match) {
  const sites = match.map.objectives
  if (!sites) return
  const pilots = operators(match).filter(p => p.connected && !isDead(p.vitals))
  for (const state of match.entities.values(objective)) {
    const site = sites[state.site]
    const { action, radius } = site
    const announce = (message: string, owner?: Entity) => {
      match.notices.push({ event: { type: 'objective', message, owner } })
    }
    if (state.readyAt && match.tick < state.readyAt) continue
    state.readyAt = undefined
    if (state.resetAt && match.tick >= state.resetAt) {
      state.dropped = undefined
      state.resetAt = undefined
      announce(site.name + ' returned')
    }
    const nearby = pilots.filter(p => distance(p.movement.position, state.dropped ?? site.position) <= radius)
    let winner
    if (action.kind === 'carry') {
      if (!state.owner) {
        const first = nearby[0]
        if (!first) continue
        state.owner = first.id
        state.dropped = undefined
        state.resetAt = undefined
        announce('took the flag · ' + action.destination, first.id)
        continue
      }
      const carrier = pilots.find(p => p.id === state.owner)
      if (!carrier) {
        const ground = getOperator(match, state.owner)?.progress.lastGround
        state.owner = undefined
        if (ground) {
          state.dropped = { ...ground }
          state.resetAt = match.tick + ticks(action.returnAfter)
        }
        announce(site.name + (ground ? ' dropped' : ' returned'))
        continue
      }
      if (distance(carrier.movement.position, action.goal) > radius) continue
      winner = carrier
    } else {
      state.contested = nearby.length > 1
      if (!nearby.some(p => p.id === state.owner)) {
        state.progress = 0
        state.owner = undefined
      }
      if (nearby.length !== 1) continue
      state.owner = nearby[0].id
      if (++state.progress < ticks(action.seconds)) continue
      winner = nearby[0]
    }
    for (const patch of patchIds) addPatches(winner, patch, site.reward)
    announce('claimed the ' + site.name + ' · ' + site.reward + '× All Patch', winner.id)
    state.owner = undefined
    state.progress = 0
    state.readyAt = match.tick + ticks(site.rest)
  }
}
