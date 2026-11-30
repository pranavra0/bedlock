import { Vector3, type Camera } from 'three'
import {
  districtPoint, neutralShops, vesperGenerators, vesperSeats, vesperTraversal,
  type Resource,
} from '../../packages/content/maps/vesper'
import type { CombatArena } from '../../packages/shared/combat/arena'
import {
  PATRON_HEALTH, type MatchEvent, type MatchSeatState, type MatchState,
} from '../../packages/shared/match/protocol'
import { flat, length, minus, plus, vec, type Vec3 } from '../../packages/shared/movement/math'
import { factions } from './environment/vesper'
import { element, icon } from './ui'

const cssColor = (color: number) => '#' + color.toString(16).padStart(6, '0')
const period = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const text = (node: HTMLElement, value: string) => { if (node.textContent !== value) node.textContent = value }
const resourceNames: Record<Resource, string> = { souls: 'Souls', essence: 'Essence', relics: 'Relics' }
const resourceColors: Record<Resource, string> = { souls: '#efb362', essence: '#92e6ca', relics: '#f6a7db' }
const descriptions = { alive: 'Alive', respawning: 'Respawning', eliminated: 'Eliminated', disconnected: 'Left match' }
const phases = { Awakening: 'Opening', Escalation: 'Midgame', Collapse: 'Late game', 'Sudden death': 'Sudden death' }

interface Label { position: Vec3; node: HTMLElement; title: string; seat?: number; kind?: 'heal' | 'base' | 'pickup' }

export class MatchHud {
  private readonly root = element('relay-hud')
  private readonly scoreboard = element<HTMLTableElement>('relay-score')
  private readonly roster = element('lobby-roster')
  private readonly debugRows = element('bot-debug').querySelector('tbody')!
  private debugAt = 0
  private readonly feed = element('relay-feed')
  private readonly prompt = element('relay-prompt')
  private readonly map = element('relay-map')
  private readonly context = element<HTMLCanvasElement>('district-map').getContext('2d')!
  private readonly compass = element('faction-compass')
  private readonly world = element('world-labels')
  private readonly mapBase = document.createElement('canvas')
  private readonly labels: Label[] = []
  private readonly pickups = new Map<string, Label>()
  private readonly bearings: HTMLElement[] = []
  private readonly projected = new Vector3()
  private readonly messages: { label: HTMLElement; expires: number }[] = []
  private lastScore = ''
  private lastEquipment = ''
  private showMap = false

  constructor() {
    for (const [seat, faction] of factions.entries()) {
      const marker = document.createElement('span')
      marker.textContent = faction.marker
      marker.title = faction.name + ' Patron'
      marker.style.color = cssColor(faction.color)
      this.compass.append(marker)
      this.bearings.push(marker)
      this.labels.push(this.makeLabel(plus(faction.patron, vec(0, 6.9)), faction.marker + ' ' + faction.name + ' Patron', seat))
      this.labels.push(this.makeLabel(plus(faction.shop, vec(0, 1.55)), 'Shop', seat, 'base'))
      this.labels.push(this.makeLabel(plus(faction.heal, vec(0, 1.55)), 'Heal', seat, 'heal'))
      this.labels.push(this.makeLabel(plus(neutralShops[seat], vec(0, 1.5)), 'Neutral shop', undefined, 'base'))
    }
    for (const { position, velocity } of vesperTraversal.pads) {
      this.labels.push(this.makeLabel(plus(position, vec(0, velocity.y > 18 ? 0.65 : 0.7)), 'Launch pad'))
    }
    this.buildMap()
  }

  toggleMap() {
    this.showMap = !this.showMap
    this.map.classList.toggle('expanded', this.showMap)
  }

  reset() {
    this.root.hidden = this.compass.hidden = true
    this.lastScore = this.lastEquipment = ''
    this.feed.replaceChildren()
    this.messages.length = 0
    this.debugAt = 0
    this.debugRows.replaceChildren()
    if (this.showMap) this.toggleMap()
  }

  score(state: MatchState, id: string, arena: CombatArena) {
    const signature = JSON.stringify(state.seats)
    if (this.lastScore === signature) return
    this.lastScore = signature
    const row = (player: MatchSeatState) => {
      const faction = factions[player.seat]
      const tr = document.createElement('tr')
      const th = document.createElement('th')
      th.scope = 'row'
      th.style.color = cssColor(faction.color)
      th.textContent = faction.marker + ' ' + faction.name + (player.id === id ? ' · You' : player.bot ? ' · Bot' : '')
      tr.append(th)
      const gear = player.equipment.map(item => arena.loadout.catalog.get(item)?.name ?? item)
      for (const cell of [
        descriptions[player.status], player.patron ? String(player.patron) : 'Fallen',
        `${player.kills} / ${player.deaths}`, gear.length ? `${player.value} Souls · ${gear.join(', ')}` : '—',
      ]) {
        const td = document.createElement('td')
        td.textContent = cell
        tr.append(td)
      }
      return tr
    }
    this.scoreboard.tBodies[0].replaceChildren(...state.seats.map(row))
    if (this.roster.hidden) return
    this.roster.replaceChildren(...factions.map((faction, seat) => {
      const player = state.seats.find(player => player.seat === seat)
      const item = document.createElement('li')
      const name = document.createElement('strong')
      const status = document.createElement('span')
      name.textContent = faction.marker + ' ' + faction.name
      name.style.color = cssColor(faction.color)
      status.textContent = player ? (player.id === id ? 'You · ' : '') + (player.connected
        ? (player.ready ? 'Ready' : 'Joined') : 'Left') : 'Open'
      item.append(name, status)
      return item
    }))
  }

  debug(state: Pick<MatchState, 'bots'>) {
    const now = performance.now()
    if (!state.bots || now < this.debugAt) return
    this.debugAt = now + 200
    this.debugRows.replaceChildren(...state.bots.map(bot => {
      const row = document.createElement('tr')
      const faction = factions[bot.seat]
      const target = bot.target === null ? null : factions[bot.target]
      const values = [
        faction.name + ' / ' + bot.build, bot.intent, target?.name ?? '—',
        (bot.route[0]?.move ?? '—') + ' / ' + bot.position.y.toFixed(1), String(bot.recoveries),
      ]
      for (const [index, value] of values.entries()) {
        const cell = document.createElement('td')
        cell.textContent = value
        if (index === 0) cell.style.color = cssColor(faction.color)
        if (index === 2 && target) cell.style.color = cssColor(target.color)
        row.append(cell)
      }
      return row
    }))
  }

  messagesFor(events: MatchEvent[], now: number) {
    for (const event of events) {
      let title: string
      if (event.type === 'patronHit') {
        if (this.messages.some(entry => entry.label.dataset.type === 'patronHit')) continue
        title = 'Your Patron is under attack'
      } else if (event.type === 'patronLost') {
        title = factions[event.seat].name + ' Patron destroyed'
        if (event.attacker !== undefined) title += ' · ' + factions[event.attacker].name
      } else if (event.type === 'eliminated') title = factions[event.seat].name + ' eliminated'
      else if (event.type === 'phase') title = phases[event.phase]
      else title = '+' + event.amount + ' ' + resourceNames[event.currency]
      this.notice(title, now, event.type, event.type === 'patronHit' ? 2000 : 4700)
    }
  }

  notice(title: string, now: number, type = 'local', duration = 2400) {
    if (type === 'local' && this.messages.some(entry => entry.label.textContent === title)) return
    const label = document.createElement('p')
    label.className = 'panel'
    label.dataset.type = type
    label.textContent = title
    this.feed.prepend(label)
    this.messages.push({ label, expires: now + duration })
    if (this.messages.length > 5) this.messages.shift()?.label.remove()
  }

  update(state: MatchState, id: string, arena: CombatArena, visible: boolean, now: number, spectating?: number) {
    this.root.hidden = this.compass.hidden = !visible
    if (!visible) return
    const seat = state.seats.find(player => player.id === id)!.seat
    const faction = factions[seat]
    const own = state.seats.find(player => player.seat === seat)!
    const survivors = state.seats.filter(player => player.status === 'alive' || player.status === 'respawning').length
    const { souls, essence, relics } = arena.loadout.wallet
    text(element('relay-phase'), state.status === 'countdown' ? 'Round begins in ' + Math.ceil(state.countdown) : phases[state.phase])
    text(element('relay-clock'), period(state.elapsed))
    text(element('relay-survivors'), survivors + ' remaining')
    text(element('patron-label'), faction.marker + ' ' + faction.name + ' Patron')
    element('patron-label').style.color = cssColor(faction.color)
    text(element('patron-vitals'), own.patron ? own.patron + ' / ' + PATRON_HEALTH : 'Destroyed')
    element('patron-fill').style.scale = (own.patron / PATRON_HEALTH) + ' 1'
    element('patron-fill').style.backgroundColor = cssColor(faction.color)
    text(element('relay-protection'), state.protectedFor > 0 ? 'Patrons protected · ' + period(Math.ceil(state.protectedFor))
      : state.radius !== null ? 'Safe zone · ' + Math.ceil(state.radius) + ' m' : '')
    text(element('relay-wallet'), `${souls} Souls · ${essence} Essence · ${relics} Relics`)
    const equipment = arena.loadout.owned.join(',')
    if (this.lastEquipment !== equipment || !element('relay-equipment').children.length) {
      this.lastEquipment = equipment
      element('relay-equipment').replaceChildren(...Array.from({ length: 8 }, (_, index) => {
        const item = arena.loadout.catalog.get(arena.loadout.owned[index])
        const slot = document.createElement('span')
        slot.title = item?.name ?? 'Empty equipment slot'
        if (item) slot.append(icon(item.activeAbility?.presentation ?? 'gear'))
        return slot
      }))
    }
    const outside = state.radius !== null && length(flat(arena.movement.position)) > state.radius
    const prompt = spectating !== undefined ? `Spectating ${factions[spectating].marker} ${factions[spectating].name} · [ / ] Cycle`
      : own.status === 'eliminated' ? 'Eliminated'
        : outside ? 'Outside the safe zone'
          : state.shop ? 'B / E · ' + (state.shop === 'base' ? 'Base shop' : 'Neutral shop')
            : state.healing ? 'Healing station active' : ''
    this.prompt.hidden = !prompt
    this.prompt.classList.toggle('warning', outside && spectating === undefined)
    text(this.prompt, prompt)
    for (let index = this.messages.length - 1; index >= 0; index--) {
      if (this.messages[index].expires > now) continue
      this.messages[index].label.remove()
      this.messages.splice(index, 1)
    }
  }

  draw(state: MatchState, seat: number, camera: Camera, arena: CombatArena, position: Vec3, yaw: number) {
    if (this.root.hidden) return
    for (const [id, label] of this.pickups) {
      if (state.pickups.some(pickup => pickup.id === id)) continue
      label.node.remove()
      this.pickups.delete(id)
    }
    for (const { id, amount, position, currency } of state.pickups) {
      if (this.pickups.has(id)) continue
      const label = this.makeLabel(plus(position, vec(0, 1.36)), amount + ' ' + resourceNames[currency], undefined, 'pickup')
      label.node.style.color = resourceColors[currency]
      this.pickups.set(id, label)
    }
    for (const label of [...this.labels, ...this.pickups.values()]) {
      const { node, title, position: anchor, seat: faction, kind } = label
      const distance = length(minus(anchor, position))
      const patron = faction === undefined ? undefined : state.seats.find(player => player.seat === faction)?.patron
      const patronLabel = faction !== undefined && !kind
      const maxRange = patronLabel ? 77 : kind === 'pickup' ? 16 : 10
      node.hidden = distance > maxRange || (faction !== undefined && (!patron || (!patronLabel && faction !== seat)))
      if (node.hidden) continue
      const clip = this.projected.copy(anchor).project(camera)
      node.hidden = clip.z < 0 || clip.z > 1 || Math.abs(clip.x) > 0.91 || Math.abs(clip.y) > 0.8
        || !arena.hasClearPath(camera.position, anchor)
      if (node.hidden) continue
      node.style.left = (clip.x * 50 + 50) + '%'
      node.style.top = (50 - clip.y * 50) + '%'
      text(node, title + (patronLabel ? ' · ' + Math.round(distance) + ' m' : ''))
    }
    for (const [index, marker] of this.bearings.entries()) {
      const delta = minus(factions[index].patron, position)
      const angle = Math.atan2(-delta.x, -delta.z) - yaw
      const turn = Math.atan2(Math.sin(angle), Math.cos(angle))
      const alive = state.seats.some(player => player.seat === index && player.patron)
      marker.hidden = !alive || Math.abs(turn) > 1.14
      marker.style.left = (50 - turn * 41) + '%'
    }
    this.drawMap(state, seat, position, yaw)
  }

  private makeLabel(position: Vec3, title: string, seat?: number, kind?: Label['kind']): Label {
    const node = document.createElement('span')
    node.hidden = true
    if (kind === 'heal') node.style.color = '#a5efd9'
    else if (seat !== undefined && !kind) node.style.color = cssColor(factions[seat].color)
    this.world.append(node)
    return { position, node, title, seat, kind }
  }

  private buildMap() {
    const size = this.mapBase.width = this.mapBase.height = 480
    const c = this.mapBase.getContext('2d')!
    const zoom = size / 168
    c.translate(size / 2, size / 2)
    c.scale(zoom, zoom)
    const ring = (radius: number, stroke: string, width: number) => {
      c.beginPath()
      for (const seat of factions.keys()) {
        const { x, z } = districtPoint(seat, 0, 0, radius)
        c.lineTo(x, z)
      }
      c.closePath()
      c.strokeStyle = stroke
      c.lineWidth = width
      c.stroke()
    }
    ring(64, '#777e80', 6.5)
    ring(35, '#92989a', 6.5)
    ring(10, '#b2baba', 3.2)
    c.strokeStyle = '#797f80'
    c.lineWidth = 8.5
    for (const faction of factions) {
      c.beginPath()
      c.moveTo(faction.spawn.x, faction.spawn.z)
      const { x, z } = districtPoint(factions.indexOf(faction), 0, 0, 9.5)
      c.lineTo(x, z)
      c.stroke()
    }
    c.setLineDash([1.25, 1.4])
    ring(40, '#aeb5b579', 0.6)
    c.setLineDash([])
    c.strokeStyle = '#d1dadb'
    c.lineWidth = 0.7
    for (const rail of vesperTraversal.rails) {
      c.beginPath()
      c.moveTo(rail.from.x, rail.from.z)
      c.lineTo(rail.to.x, rail.to.z)
      c.stroke()
    }
    for (const shop of neutralShops) {
      c.fillStyle = '#dce5e6'
      c.fillRect(shop.x - 0.8, shop.z - 0.8, 1.6, 1.6)
    }
    for (const { position, currency } of vesperGenerators) {
      c.strokeStyle = resourceColors[currency]
      c.lineWidth = 0.35
      c.strokeRect(position.x - 0.7, position.z - 0.7, 1.4, 1.4)
    }
  }

  private drawMap(state: MatchState, seat: number, position: Vec3, yaw: number) {
    const c = this.context
    const size = c.canvas.width
    const zoom = size / 168
    c.clearRect(0, 0, size, size)
    c.drawImage(this.mapBase, 0, 0)
    c.save()
    c.translate(size / 2, size / 2)
    c.scale(zoom, zoom)
    if (state.radius !== null) {
      c.beginPath()
      c.arc(0, 0, state.radius, 0, Math.PI * 2)
      c.rect(84, -84, -168, 168)
      c.fillStyle = '#a5425044'
      c.fill('evenodd')
      c.beginPath()
      c.arc(0, 0, state.radius, 0, Math.PI * 2)
      c.strokeStyle = '#efa29f'
      c.lineWidth = 0.75
      c.stroke()
    }
    for (const player of state.seats) {
      const faction = factions[player.seat]
      c.font = 'bold 6px monospace'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.fillStyle = player.patron ? cssColor(faction.color) : '#929899'
      c.fillText(player.patron ? faction.marker : '×', faction.patron.x, faction.patron.z)
      if (player.seat === seat) {
        c.beginPath()
        c.arc(faction.patron.x, faction.patron.z, 4, 0, Math.PI * 2)
        c.lineWidth = 0.5
        c.strokeStyle = c.fillStyle
        c.stroke()
      }
    }
    for (const { position: p, currency } of state.pickups) {
      c.fillStyle = resourceColors[currency]
      c.beginPath()
      c.arc(p.x, p.z, currency === 'relics' ? 1.65 : 1.1, 0, Math.PI * 2)
      c.fill()
    }
    if (state.bots && this.showMap) {
      for (const bot of state.bots) {
        if (bot.intent === 'Out') continue
        c.strokeStyle = c.fillStyle = cssColor(factions[bot.seat].color)
        c.fillRect(bot.position.x - 0.7, bot.position.z - 0.7, 1.4, 1.4)
        c.beginPath()
        c.moveTo(bot.position.x, bot.position.z)
        for (const { position } of bot.route) c.lineTo(position.x, position.z)
        c.lineWidth = 0.48
        c.stroke()
        if (bot.goal) c.strokeRect(bot.goal.x - 1.1, bot.goal.z - 1.1, 2.2, 2.2)
      }
    }
    c.translate(position.x, position.z)
    c.rotate(-yaw)
    c.beginPath()
    c.moveTo(0, -3.1)
    c.lineTo(1.8, 2.1)
    c.lineTo(0, 1.1)
    c.lineTo(-1.8, 2.1)
    c.closePath()
    c.fillStyle = '#ffffff'
    c.fill()
    c.restore()
  }
}
