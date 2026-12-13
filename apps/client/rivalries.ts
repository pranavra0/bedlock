import type { Award, FeedRow } from '../../packages/shared/match/rivalries'
import { pilotRigs } from '../../packages/content/rigs/pilot'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import { pilotPatches } from '../../packages/content/patches/pilot'
import { abilityGlyphs } from './ability-glyphs'
import { weaponShapes } from './silhouettes'

function silhouette(row: FeedRow) {
  if (row.kind !== 'ko' || row.finish && row.finish !== 'self') return
  const path = row.weapon ? 'M' + weaponShapes[row.weapon].map(point => point.join(' ')).join('L') + 'Z'
    : row.ability ? abilityGlyphs[row.ability]
    : row.delivery === 'melee' ? 'M2 23L15 17 11 11 15 10 19 15 57 1Q52 11 21 20L23 26 19 26 17 21 5 27Z' : undefined
  if (!path) return
  const ns = 'http://www.w3.org/2000/svg'
  const icon = document.createElementNS(ns, 'svg')
  icon.setAttribute('viewBox', row.weapon ? '0 0 100 40' : row.ability ? '0 0 512 512' : '0 0 60 28')
  icon.setAttribute('role', 'img')
  icon.setAttribute('aria-label', row.ability ? pilotAbilities[row.ability].name : row.weapon ?? 'Melee')
  const shape = document.createElementNS(ns, 'path')
  shape.setAttribute('d', path)
  icon.append(shape)
  return icon
}

function caption(row: FeedRow) {
  if (row.kind === 'theft') {
    const loot = row.item === 'rig' ? row.rig && pilotRigs[row.rig].name
      : row.item === 'relic' ? row.relic : pilotPatches[row.item].name
    return 'Stole ' + (loot ?? row.item) + ' from'
  }
  const cause = row.finish ?? row.hazard ?? (row.weapon || row.ability || row.delivery === 'melee' ? '' : 'KO')
  return [cause, row.reflected && 'reflected', row.headshot && 'headshot', row.revenge && 'revenge',
    row.claimed && 'bounty', row.bonus && '+' + row.bonus].filter(Boolean).join(' · ')
}

export function renderFeed(rows: FeedRow[], self: string, name: (id: string) => string | undefined) {
  const feed = document.getElementById('rival-feed')!
  const label = (id: string) => id === self ? 'You' : name(id)?.replace(/ · Bot$/, '') ?? 'Departed pilot'
  const active = new Set(rows.map(row => 'frag-' + row.serial))
  for (const child of Array.from(feed.children)) if (!active.has(child.id)) child.remove()
  for (const row of rows) {
    if (feed.children.namedItem('frag-' + row.serial)) continue
    const line = document.createElement('li')
    line.id = 'frag-' + row.serial
    if (row.actor === self || row.target === self) line.className = 'personal'
    if (row.actor) {
      if (row.kind === 'ko' && row.wanted) line.append('Wanted')
      const actor = document.createElement('b')
      actor.textContent = label(row.actor)
      line.append(actor)
    }
    const icon = silhouette(row)
    if (icon) line.append(icon)
    const tag = caption(row)
    if (tag) line.append(tag)
    const target = document.createElement('b')
    target.textContent = label(row.target)
    line.append(target)
    feed.append(line)
  }
}

const titles = {
  destruction: ['Most destruction', 'objects broken'], launch: ['Longest launch', 'm'],
  comeback: ['Biggest comeback', 'places gained'], revenge: ['Grudge match', 'paybacks'],
}

export function renderAwards(awards: Award[], name: (id: string) => string | undefined) {
  const list = document.getElementById('match-awards')!
  list.replaceChildren(...awards.map(({ title, value, id }) => {
    const row = document.createElement('li')
    const medal = document.createElement('strong')
    const [caption, unit] = titles[title]
    medal.textContent = caption
    row.append(medal, name(id) ?? 'Pilot', ' · ' + value + ' ' + (value === 1 ? unit.replace('s ', ' ').replace(/s$/, '') : unit))
    return row
  }))
}
