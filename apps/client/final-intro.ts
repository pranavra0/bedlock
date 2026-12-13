import { courseVenues } from '../../packages/content/maps/courses'
import { finals } from '../../packages/content/match/finals'
import { patchIds, pilotPatches } from '../../packages/content/patches/pilot'
import { pilotRigs } from '../../packages/content/rigs/pilot'
import { pilotWeapons } from '../../packages/content/weapons/pilot'
import type { FfaState } from '../../packages/shared/match/ffa'
import type { OperatorState } from '../../packages/shared/match/protocol'
import { pilotName } from './pilots'

export function renderFinalIntro(state: FfaState, pilots: OperatorState[], self: string) {
  const panel = document.getElementById('final-intro')!
  if (state.status !== 'finalIntro' || !state.final) {
    panel.hidden = true
    return
  }
  const list = panel.querySelector('ol')!
  const lineup = state.remaining > 3
  const title = panel.querySelector('h2')!
  const rules = panel.querySelector('p')!
  const count = panel.querySelector('strong')!
  const rebuild = panel.hidden || list.children.length !== pilots.length
  panel.hidden = false
  list.hidden = !lineup
  rules.hidden = count.hidden = lineup
  if (!lineup) {
    const { id } = state.final
    title.textContent = finals[id].name + ' · ' + courseVenues[id].name
    rules.textContent = finals[id].rules
    count.textContent = String(Math.ceil(state.remaining))
    return
  }
  if (!rebuild) return
  title.textContent = 'Final lineup'
  list.replaceChildren(...state.ranking.map(({ id, seat, patches }, index) => {
    const pilot = pilots.find(player => player.id === id)!
    const best = patchIds.reduce((a, b) => pilot.patches[b] > pilot.patches[a] ? b : a)
    const row = document.createElement('li')
    row.style.animationDelay = index * 45 + 'ms'
    row.classList.toggle('personal', id === self)
    const name = document.createElement('b')
    name.textContent = pilotName(seat, id, self)
    const kit = document.createElement('span')
    kit.textContent = (pilot.rig ? pilotRigs[pilot.rig].name : 'Standard') + ' · ' + pilotWeapons[pilot.weapon].name
    const stat = document.createElement('b')
    stat.textContent = patches + ' patches' + (pilot.patches[best] > 0 ? ' · ' + pilotPatches[best].name + ' +' + pilot.patches[best] : '')
    row.append(name, kit, stat)
    return row
  }))
}
