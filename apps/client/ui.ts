import type { CombatArena, CombatEvent } from '../../packages/shared/combat/arena'
import { combatTuning, ticks } from '../../packages/shared/combat/rules'
import { ACTIVE_SLOTS } from '../../packages/shared/items/loadout'
import { dot, flat, minus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import { scrimSeats, type OperatorState } from '../../packages/shared/scrim/protocol'
import { activeSlot } from '../../packages/shared/combat/pilot'
import { pilotWeapons } from '../../packages/content/weapons/pilot'
import { factions } from './environment/vesper'

export function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}

export function icon(name: string) {
  const namespace = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(namespace, 'svg')
  const use = document.createElementNS(namespace, 'use')
  svg.classList.add('icon')
  svg.setAttribute('aria-hidden', 'true')
  use.setAttribute('href', '#icon-' + name)
  svg.append(use)
  return svg
}

const text = (node: HTMLElement, value: string) => {
  if (node.textContent !== value) node.textContent = value
}

export class Hud {
  private readonly reticle = element('reticle')
  private readonly aimHud = element('aim-hud')
  private readonly health = element('health-fill')
  private readonly shield = element('shield-fill')
  private readonly healthText = element('health-number')
  private readonly shieldText = element('shield-number')
  private readonly ammo = element('ammo')
  private readonly state = element('weapon-state')
  private readonly reload = element('reload-progress')
  private readonly notice = element('combat-notice')
  private readonly threat = element('melee-threat')
  private readonly threatLabel = this.threat.querySelector('strong')!
  private readonly threatMeter = this.threat.querySelector('i')!
  private readonly hit = element('hit-marker')
  private readonly damage = element('hit-damage')
  private readonly hurt = element('hurt')
  private readonly hurtDir = element('hurt-dir')
  private readonly chargeList = element('charges')
  private readonly stamina = element('stamina-count')
  private readonly parry = element('parry-state')
  private readonly death = element('respawn')
  private readonly scoreboard = element('scoreboard')
  private readonly slots: { root: HTMLElement; name: HTMLElement; cooldown: HTMLElement; emblem: SVGUseElement }[]
  private charges: HTMLElement[] = []
  private noticeUntil = 0
  private deniedNotice = false
  private hitUntil = 0
  private hurtUntil = 0
  private hitTime = 0
  private hitTotal = 0
  private match = false

  constructor(private arena: CombatArena) {
    const bar = element('ability-bar')
    this.slots = Array.from({ length: ACTIVE_SLOTS }, (_, index) => {
      const root = document.createElement('div')
      root.className = 'ability'
      const key = document.createElement('kbd')
      key.textContent = String(index + 1)
      const glyph = icon('lock')
      const name = document.createElement('span')
      const cooldown = document.createElement('i')
      root.append(glyph, key, cooldown, name)
      bar.append(root)
      return { root, name, cooldown, emblem: glyph.querySelector('use')! }
    })
  }

  visible(active: boolean) {
    this.reticle.hidden = !active
    this.aimHud.hidden = !active
    if (!active) this.scoreboard.hidden = true
  }

  showScore(active: boolean) { this.scoreboard.hidden = !active }

  setArena(arena: CombatArena, online: boolean, match = false) {
    this.arena = arena
    this.match = match
    this.noticeUntil = this.hitUntil = this.hurtUntil = this.hitTime = this.hitTotal = 0
    this.deniedNotice = false
    element('ability-bar').hidden = Boolean(arena.arsenal)
    element('range-score').hidden = online
    element('scrim-score').hidden = !online || match
    element('relay-score').hidden = !match
    text(element('scoreboard-title'), match || online && arena.arsenal ? 'Match scoreboard' : online ? 'Scrim results' : 'Range results')
    this.update()
  }

  updateScrimScore(operators: readonly OperatorState[], id: string) {
    const body = element<HTMLTableElement>('scrim-score').tBodies[0]
    if (body.rows.length !== operators.length) {
      body.replaceChildren(...operators.map(() => {
        const row = document.createElement('tr')
        const label = document.createElement('th')
        label.scope = 'row'
        row.append(label, document.createElement('td'), document.createElement('td'))
        return row
      }))
    }
    for (const [index, operator] of operators.entries()) {
      const row = body.rows[index]
      const { marker, name, color } = (this.arena.arsenal ? factions : scrimSeats)[operator.seat]
      row.style.setProperty('--operator', '#' + color.toString(16))
      text(row.cells[0], marker + ' ' + name + (operator.id === id ? ' · You' : operator.id.startsWith('bot-') ? ' · Bot' : ''))
      text(row.cells[1], String(operator.kills))
      text(row.cells[2], String(operator.deaths))
    }
  }

  event(event: CombatEvent, facing: Vec3, now: number) {
    if (event.type === 'hit') {
      const close = now - this.hitTime < 230
      this.hitTotal = (close ? this.hitTotal : 0) + event.amount
      this.hitTime = now
      text(this.damage, String(Math.round(this.hitTotal)))
      this.hit.className = event.killed ? 'kill' : event.headshot ? 'critical' : ''
      this.hitUntil = now + (event.killed ? 480 : 230)
      if (event.killed) this.showNotice(event.target.startsWith('patron-') ? 'Patron destroyed' : this.arena.id === 'player' ? 'Target down' : 'Opponent down', now, 900)
    } else if (event.type === 'hurt') {
      this.hurtUntil = now + 365
      this.hurt.classList.toggle('shield-hit', event.shield)
      const from = unit(flat(minus(event.from, this.arena.movement.position)))
      const right = vec(-facing.z, 0, facing.x)
      this.hurtDir.style.rotate = Math.atan2(dot(from, right), dot(from, facing)) + 'rad'
    } else if (event.type === 'abilityDenied') {
      this.showNotice(event.message, now, 1350)
      this.deniedNotice = true
    } else if (event.type === 'ability' && this.deniedNotice) {
      this.noticeUntil = 0
      this.deniedNotice = false
    } else if (event.type === 'parried') {
      this.showNotice('Parry · staggered', now, 850)
    } else if (event.type === 'shield') {
      this.showNotice('Shield active', now, 1000)
    } else if (event.type === 'respawn') {
      this.noticeUntil = this.hitUntil = this.hurtUntil = 0
      this.deniedNotice = false
      this.hitTotal = 0
    }
  }

  private showNotice(value: string, now: number, duration: number) {
    text(this.notice, value)
    this.noticeUntil = now + duration
    this.deniedNotice = false
  }

  animate(now: number, fov: number, height: number, yaw: number, ads: boolean) {
    const offset = this.arena.spread * height * 0.5 / Math.tan(fov * Math.PI / 360)
    this.reticle.style.setProperty('--spread', Math.max(4, offset).toFixed(1) + 'px')
    this.reticle.classList.toggle('ads', ads)
    this.hit.hidden = this.hitUntil <= now
    this.hurt.style.opacity = String(Math.max(0, (this.hurtUntil - now) / 365))
    this.notice.hidden = this.noticeUntil <= now
    const heading = Math.round(((-yaw * 180 / Math.PI) % 360 + 360) % 360) % 360
    text(element('compass'), ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(heading / 45) % 8] + '  ' + String(heading).padStart(3, '0') + '°')
  }

  update() {
    const a = this.arena
    const m = a.movement
    const rocket = m.rocket
    const arsenal = a.arsenal
    const fuel = element('fuel')
    fuel.hidden = !rocket
    this.chargeList.hidden = Boolean(rocket)
    const weapon = element('pilot-weapon')
    weapon.hidden = !arsenal
    if (rocket) element<HTMLMeterElement>('fuel-fill').value = rocket.fuel
    if (arsenal) {
      text(weapon, pilotWeapons[activeSlot(arsenal).weapon].name + (arsenal.secondary
        ? arsenal.active === 'secondary' ? ' · E Rifle' : ' · E ' + pilotWeapons[arsenal.secondary.weapon].name : ''))
    }
    text(element('ammo-capacity'), ' / ' + (a.weapon?.magazine ?? combatTuning.magazine))
    this.health.style.scale = (a.player.value / a.player.max) + ' 1'
    this.shield.style.scale = Math.min(1, a.player.shield / a.player.max) + ' 1'
    text(this.healthText, `${Math.ceil(a.player.value)} / ${a.player.max}`)
    text(this.shieldText, a.player.shield > 0 ? '+' + Math.ceil(a.player.shield) : '')
    text(this.ammo, String(a.ammo).padStart(2, '0'))
    this.ammo.classList.toggle('low', a.ammo <= 5)
    text(this.state, a.reloadRemaining ? 'Reloading · ' + a.reloadRemaining.toFixed(1) + ' s'
      : a.chargingMelee ? arsenal ? 'Plunge windup' : 'Charging heavy melee'
        : a.ammo === 0 ? 'R  Reload' : '')
    this.reload.hidden = !a.reloadRemaining
    this.reload.style.scale = (1 - a.reloadRemaining / (a.weapon?.reload ?? combatTuning.reloadTime)) + ' 1'
    text(this.parry, a.parrying ? 'Parrying' : a.parryRemaining ? 'Parry · ' + a.parryRemaining.toFixed(1) + ' s' : '')
    const attack = a.incomingMelee
    this.threat.hidden = !attack || a.player.dead
    if (attack) {
      const open = attack.facing && attack.remaining < ticks(combatTuning.parryWindow) && !a.parryRemaining
      this.threat.classList.toggle('parry-window', open)
      text(this.threatLabel, open ? 'F  Parry' : attack.facing ? 'Incoming melee' : 'Turn to parry')
      this.threatMeter.style.scale = (1 - attack.remaining / attack.window) + ' 1'
    }
    a.loadout.slots.forEach((id, index) => {
      const slot = this.slots[index]
      const item = id ? a.loadout.catalog.get(id) : undefined
      const remaining = id ? a.effects.cooldown(id) : 0
      text(slot.name, item?.name ?? 'Empty')
      slot.root.classList.toggle('empty', !item)
      slot.root.classList.toggle('cooling', remaining > 0)
      const kind = item?.activeAbility?.presentation ?? ''
      if (slot.root.dataset.kind !== kind) {
        slot.root.dataset.kind = kind
        slot.emblem.setAttribute('href', '#icon-' + (kind || 'lock'))
      }
      text(slot.cooldown, remaining ? remaining.toFixed(1) + 's' : '')
    })
    if (this.charges.length !== m.staminaCapacity) {
      this.charges = Array.from({ length: m.staminaCapacity }, () => {
        const bar = document.createElement('span')
        bar.className = 'charge'
        const fill = document.createElement('i')
        bar.append(fill)
        return fill
      })
      this.chargeList.replaceChildren(...this.charges.map(fill => fill.parentElement!))
    }
    const stamina = `${m.stamina} / ${m.staminaCapacity}`
    text(this.stamina, 'Stamina ' + stamina)
    for (const [index, fill] of this.charges.entries()) {
      const fraction = index < m.stamina ? 1 : index === m.stamina ? m.recharge / m.tuning.staminaRecharge : 0
      fill.style.scale = fraction + ' 1'
    }
    this.death.hidden = !a.player.dead || (this.match && !a.player.respawnAt)
    if (a.player.dead) text(element('respawn-time'), a.respawnRemaining.toFixed(1) + ' s'
      + (a.killer === 'fall' ? ' · Fall' : a.killer === a.id ? ' · Self damage' : ''))
    text(element('stats-kills'), String(a.kills))
    text(element('stats-deaths'), String(a.deaths))

    const telemetry = element('telemetry')
    if (telemetry.hidden) return
    const { x, y, z } = m.velocity
    const format = (value: number) => (Math.abs(value) < 0.05 ? 0 : value).toFixed(1)
    text(element('speed'), Math.hypot(x, z).toFixed(1))
    text(element('velocity'), [x, y, z].map(format).join(' / '))
    text(element('grounded'), m.grounded ? 'Yes' : 'No')
    text(element('mode'), a.effects.diving ? 'Slam' : a.effects.tether ? 'Grapple' : m.mode)
    text(element('debug-resource'), rocket ? 'Fuel' : 'Stamina')
    text(element('debug-stamina'), rocket ? Math.round(rocket.fuel) + ' / 100' : stamina)
  }
}
