import type { CombatArena, CombatEvent } from '../../packages/shared/combat/arena'
import { activeSlot } from '../../packages/shared/combat/pilot'
import { pilotWeapons, secondaryWeapons, type SecondaryWeapon } from '../../packages/content/weapons/pilot'
import type { BotReport, FfaState, Rank } from '../../packages/shared/match/ffa'
import { dot, flat, minus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import type { OperatorState } from '../../packages/shared/match/protocol'
import { pilotName, pilots } from './pilots'

export function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}
export const text = (node: HTMLElement, value: string) => {
  if (node.textContent !== value) node.textContent = value
}

export class Hud {
  private readonly reticle = element('reticle')
  private readonly scope = element('sniper-scope')
  private readonly aimHud = element('aim-hud')
  private readonly health = element('health-fill')
  private readonly healthText = element('health-number')
  private readonly ammo = element('ammo')
  private readonly state = element('weapon-state')
  private readonly reload = element('reload-progress')
  private readonly notice = element('combat-notice')
  private readonly hit = element('hit-marker')
  private readonly damage = element('hit-damage')
  private readonly hurt = element('hurt')
  private readonly hurtDir = element('hurt-dir')
  private readonly scoreboard = element('scoreboard')
  private readonly rows = element<HTMLTableElement>('match-score').tBodies[0]
  private noticeUntil = 0
  private hitUntil = 0
  private hurtUntil = 0
  private hitTime = 0
  private hitTotal = 0
  private mech = false
  private active = false

  constructor(private arena: CombatArena) {}

  visible(active: boolean, mech = false) {
    this.active = active
    this.mech = mech
    this.reticle.hidden = !active
    this.scope.hidden = !active
    this.aimHud.hidden = !active
    element('pilot-combat-hud').hidden = mech
    element('mech-combat-hud').hidden = !mech
  }

  showScore(active: boolean) { this.scoreboard.hidden = !active }

  setArena(arena: CombatArena, match: boolean) {
    this.arena = arena
    this.noticeUntil = this.hitUntil = this.hurtUntil = this.hitTime = this.hitTotal = 0
    element('range-score').hidden = match
    element('match-score').hidden = !match
    text(element('scoreboard-title'), match ? 'Match scoreboard' : 'Practice results')
    this.showScore(false)
    this.update()
  }

  score(ranking: Rank[], players: OperatorState[], self: string, damage?: Record<string, number>) {
    text(element<HTMLTableElement>('match-score').tHead!.rows[0].cells[4], damage ? 'Boss damage' : 'Bounty')
    while (this.rows.rows.length > ranking.length) this.rows.deleteRow(-1)
    while (this.rows.rows.length < ranking.length) {
      const row = this.rows.insertRow()
      const label = document.createElement('th')
      label.scope = 'row'
      row.append(label)
      for (let index = 0; index < 4; index++) row.insertCell()
    }
    for (const [index, rank] of ranking.entries()) {
      const row = this.rows.rows[index]
      const seat = players.find(player => player.id === rank.id)!.seat
      row.style.setProperty('--operator', '#' + pilots[seat].color.toString(16))
      const values = [pilotName(seat, rank.id, self), rank.chips, rank.kills, rank.deaths,
        damage ? Math.round(damage[rank.id] ?? 0) : rank.bounty || '—']
      values.forEach((value, column) => text(row.cells[column], String(value)))
    }
  }

  match(state: FfaState, credits: number) {
    const remaining = Math.ceil(state.remaining)
    text(element('pilot-time'), `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`)
    text(element('pilot-phase'), state.status === 'transition' ? 'Transformation' : state.status === 'boss' ? 'Mech battle' : 'Free-for-all')
    const index = state.ranking.findIndex(player => player.id === this.arena.id)
    const rank = state.ranking[index]
    if (!rank) return
    text(element('pilot-rank'), `${index + 1} / ${state.ranking.length} · ${rank.chips} chips · ${credits} cr`)
    text(element('pilot-bounty'), rank.bounty ? `Bounty ${rank.bounty} cr · ${rank.streak} streak` : '')
  }

  event(event: CombatEvent, facing: Vec3, now: number) {
    if (event.type === 'hit') {
      const close = now - this.hitTime < 230
      this.hitTotal = (close ? this.hitTotal : 0) + event.amount
      this.hitTime = now
      text(this.damage, String(Math.round(this.hitTotal)))
      this.hit.className = event.killed ? 'kill' : event.headshot ? 'critical' : ''
      this.hitUntil = now + (event.killed ? 480 : 230)
      if (event.killed) this.showNotice(event.target.startsWith('capsule-') ? 'Capsule opened'
        : this.arena.id === 'player' ? 'Target down' : 'Opponent down', now)
    } else if (event.type === 'hurt') {
      this.hurtUntil = now + 365
      const from = unit(flat(minus(event.from, this.arena.movement.position)))
      const right = vec(-facing.z, 0, facing.x)
      this.hurtDir.style.rotate = Math.atan2(dot(from, right), dot(from, facing)) + 'rad'
    } else if (event.type === 'respawn') {
      this.noticeUntil = this.hitUntil = this.hurtUntil = this.hitTotal = 0
    }
  }

  showNotice(value: string, now: number) {
    text(this.notice, value)
    this.noticeUntil = now + 1100
  }

  animate(now: number, fov: number, height: number, yaw: number, ads: boolean, weapon: string) {
    const offset = this.arena.spread * height * 0.5 / Math.tan(fov * Math.PI / 360)
    this.reticle.style.setProperty('--spread', Math.max(4, offset).toFixed(1) + 'px')
    this.reticle.classList.toggle('ads', ads)
    const scope = this.active && !this.mech && ads && weapon === 'precision'
    const irons = this.active && !this.mech && ads && !scope
    this.scope.hidden = !scope
    this.reticle.classList.toggle('iron', irons)
    this.reticle.classList.toggle('scoped', scope)
    this.hit.hidden = this.hitUntil <= now
    this.hurt.style.opacity = String(Math.max(0, (this.hurtUntil - now) / 365))
    this.notice.hidden = this.noticeUntil <= now
    const heading = Math.round(((-yaw * 180 / Math.PI) % 360 + 360) % 360) % 360
    text(element('compass'), ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(heading / 45) % 8] + '  ' + String(heading).padStart(3, '0') + '°')
  }

  update() {
    const a = this.arena
    const { movement: m, arsenal } = a
    const rocket = m.rocket
    element<HTMLMeterElement>('fuel-fill').value = rocket.fuel
    text(element('pilot-weapon'), pilotWeapons[activeSlot(arsenal).weapon].name + (arsenal.secondary
      ? arsenal.active === 'secondary' ? ' · E Rifle' : ' · E ' + pilotWeapons[arsenal.secondary.weapon].name : ''))
    text(element('ammo-capacity'), ' / ' + a.weapon.magazine)
    this.health.style.scale = (a.player.value / a.player.max) + ' 1'
    text(this.healthText, `${Math.ceil(a.player.value)} / ${a.player.max}`)
    text(this.ammo, String(a.ammo).padStart(2, '0'))
    this.ammo.classList.toggle('low', a.ammo <= 5)
    text(this.state, a.reloadRemaining ? 'Reloading · ' + a.reloadRemaining.toFixed(1) + ' s'
      : a.chargingMelee ? 'Heavy melee charge' : a.ammo === 0 ? 'R  Reload' : rocket.fuel < 10 ? 'Low fuel' : '')
    this.reload.hidden = !a.reloadRemaining
    this.reload.style.scale = (1 - a.reloadRemaining / a.weapon.reload) + ' 1'
    text(element('stats-kills'), String(a.kills))
    text(element('stats-deaths'), String(a.deaths))

    if (element('telemetry').hidden) return
    const { x, y, z } = m.velocity
    const format = (value: number) => (Math.abs(value) < 0.05 ? 0 : value).toFixed(1)
    text(element('speed'), Math.hypot(x, z).toFixed(1))
    text(element('velocity'), [x, y, z].map(format).join(' / '))
    text(element('grounded'), m.grounded ? 'Yes' : 'No')
    text(element('mode'), m.mode)
    text(element('debug-fuel'), Math.round(rocket.fuel) + ' / 100')
  }
}

export class DeathShop {
  readonly panel = element('respawn')
  private readonly list = element('death-weapons')
  private readonly feedback = element('shop-feedback')
  private readonly buttons: HTMLButtonElement[]
  private pending = false

  constructor(private readonly buy: (weapon: SecondaryWeapon) => Promise<boolean>) {
    this.buttons = secondaryWeapons.map((weapon, index) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'subtle'
      button.textContent = `${index + 1}  ${pilotWeapons[weapon].name} · ${pilotWeapons[weapon].price} cr`
      button.onclick = () => this.choose(index)
      this.list.append(button)
      return button
    })
  }

  update(arena: CombatArena, live: boolean, credits?: number, killer?: string) {
    const visible = live && arena.player.dead
    if (!visible || this.panel.hidden) this.feedback.textContent = ''
    this.panel.hidden = !visible
    this.list.hidden = credits === undefined
    if (!visible) return
    text(element('respawn-time'), arena.respawnRemaining.toFixed(1) + ' s' + (killer ? ' · ' + killer : ''))
    text(element('death-credits'), credits === undefined ? '' : `${credits} cr`)
    this.buttons.forEach((button, index) => {
      const weapon = secondaryWeapons[index]
      button.disabled = this.pending || credits === undefined || credits < pilotWeapons[weapon].price
        || weapon === arena.arsenal.secondary?.weapon
    })
  }

  choose(index: number) {
    const button = this.buttons[index]
    if (this.panel.hidden || !button || button.disabled || this.pending) return
    this.pending = true
    this.buttons.forEach(button => { button.disabled = true })
    void this.buy(secondaryWeapons[index]).then(ok => {
      this.pending = false
      if (!this.panel.hidden) text(this.feedback, ok ? 'Equipped for next life' : 'Purchase unavailable')
    })
  }
}

export function botTable(bots: readonly BotReport[]) {
  const table = element('bot-debug').querySelector('tbody')!
  table.replaceChildren(...bots.map(bot => {
    const row = document.createElement('tr')
    const goal = bot.goal ? `${bot.goal.x.toFixed(0)}, ${bot.goal.z.toFixed(0)} / ${bot.goal.y.toFixed(0)}` : '—'
    for (const value of [pilots[bot.seat].name + ' / ' + bot.weapon, bot.intent,
      bot.target === null ? '—' : pilots[bot.target].name, goal, String(bot.recoveries)]) {
      row.insertCell().textContent = value
    }
    return row
  }))
}
