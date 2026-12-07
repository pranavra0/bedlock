import { chargeOf, markOf, tetherOf } from '../../packages/shared/combat/effects'
import { isDead, seconds } from '../../packages/shared/combat/rules'
import { abilityRemaining } from '../../packages/shared/combat/casting'
import { grappleRemaining } from '../../packages/shared/combat/grapple'
import { dashState } from '../../packages/shared/combat/recovery'
import { ammoRemaining, currentWeapon, hasSlideAmmo, reloadRemaining, showingHeavyWindup, weaponSpread } from '../../packages/shared/combat/weapons'
import { guarding, recovering } from '../../packages/shared/combat/reaction'
import { hasClearPath } from '../../packages/shared/physics/stage'
import { respawnRemaining, type Pilot } from '../../packages/shared/combat/combatant'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import type { EasyCastTarget } from '../../packages/shared/combat/abilities'
import { Vector3, type PerspectiveCamera } from 'three'
import { pilotWeapons, secondaryWeapons, type SecondaryWeapon } from '../../packages/content/weapons/pilot'
import { abilityIds, coreAbilityIds, abilitySlotCount, pilotAbilities } from '../../packages/content/abilities/pilot'
import { ffaRules, type BotReport, type FfaState, type Loot, type Rank } from '../../packages/shared/match/ffa'
import { dot, flat, length, minus, plus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import type { OperatorState, ShopItem } from '../../packages/shared/match/protocol'
import { pilotName, pilots } from './pilots'

export function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}
export const text = (node: HTMLElement, value: string) => {
  if (node.textContent !== value) node.textContent = value
}

export function slotChoices(id: string, choices: readonly (readonly [string, string])[], change: (slot: number, value: string) => void) {
  const container = element(id)
  return Array.from({ length: abilitySlotCount }, (_, slot) => {
    const label = document.createElement('label')
    label.textContent = `Slot ${slot + 1}`
    const select = document.createElement('select')
    for (const [name, value] of choices) select.add(new Option(name, value))
    select.onchange = () => change(slot, select.value)
    label.append(select)
    container.append(label)
    return select
  })
}

export class Hud {
  private readonly reticle = element('reticle')
  private readonly frameCounter = element('frame-counter')
  private readonly scope = element('sniper-scope')
  private readonly aimHud = element('aim-hud')
  private readonly cues = element('combat-cues')
  private readonly warning = element('pilot-warning')
  private readonly fuel = element('fuel')
  private readonly fuelLabel = element('fuel-label')
  private readonly fuelMeter = element<HTMLMeterElement>('fuel-fill')
  private readonly playerHud = element('player-hud')
  private readonly health = element('health-fill')
  private readonly healthCurrent = element('health-current')
  private readonly healthMax = element('health-max')
  private readonly ammo = element('ammo')
  private readonly state = element('weapon-state')
  private readonly reload = element('reload-progress')
  private readonly notice = element('combat-notice')
  private readonly hit = element('hit-marker')
  private readonly damage = element('hit-damage')
  private readonly hurt = element('hurt')
  private readonly hurtDir = element('hurt-dir')
  private readonly scoreboard = element('scoreboard')
  private readonly abilityHud = element('ability-hud')
  private readonly grapple = element('grapple-action')
  private readonly grappleStatus = element('grapple-status')
  private readonly dash = element('dash-action')
  private readonly dashStatus = element('dash-status')
  private readonly pickup = element('ability-pickup')
  private readonly easyCast = element('easy-cast-prompt')
  private readonly easyCastKey = element('easy-cast-key')
  private readonly screenPoint = new Vector3()
  private readonly slots = Array.from({ length: abilitySlotCount }, (_, index) => {
    const slot = document.createElement('div')
    const key = document.createElement('kbd')
    const icon = document.createElement('b')
    const label = document.createElement('span')
    const cooldown = document.createElement('small')
    text(key, String(index + 1))
    icon.setAttribute('aria-hidden', 'true')
    slot.append(key, icon, label, cooldown)
    element('ability-slots').append(slot)
    return { slot, icon, label, cooldown }
  })
  private readonly rows = element<HTMLTableElement>('match-score').tBodies[0]
  private noticeUntil = 0
  private hitUntil = 0
  private hurtUntil = 0
  private hitTime = 0
  private hitTotal = 0
  private mech = false
  private readonly revealPoint = new Vector3()
  private active = false
  private frameSampleAt = 0
  private frameCount = 0

  constructor(private arena: Pilot) {
    this.grapple.style.setProperty('--ability-color', '#' + pilotAbilities.grapple.color.toString(16))
    text(element('easy-cast-icon'), pilotAbilities.knockdown.symbol)
  }

  visible(active: boolean, mech = false) {
    this.active = active
    this.mech = mech
    this.reticle.hidden = !active
    this.reticle.classList.toggle('titan', mech)
    this.scope.hidden = !active
    this.aimHud.hidden = !active
    this.cues.hidden = !active
    this.fuel.hidden = !active || mech
    this.playerHud.hidden = !active
    this.abilityHud.hidden = !active || mech
    element('pilot-combat-hud').hidden = mech
    element('titan-combat-hud').hidden = !mech
  }

  survivorReveal(markers: FfaState['survivorReveal'], camera: PerspectiveCamera) {
    const panel = element('survivor-reveal')
    panel.hidden = !markers?.length
    if (!markers?.length) return
    camera.updateMatrixWorld()
    while (panel.children.length < markers.length) {
      const tag = document.createElement('span')
      tag.textContent = '◇ Last seen'
      panel.append(tag)
    }
    for (const [index, child] of Array.from(panel.children).entries()) {
      const tag = child as HTMLElement
      const marker = markers[index]
      if (marker) {
        const point = this.revealPoint.copy(marker.position)
        point.y += 1.2
        point.project(camera)
        tag.hidden = point.z < -1 || point.z > 1 || Math.abs(point.x) > 1 || Math.abs(point.y) > 1
        tag.style.left = `${50 + point.x * 50}%`
        tag.style.top = `${50 - point.y * 50}%`
      } else tag.hidden = true
    }
  }

  showScore(active: boolean) { this.scoreboard.hidden = !active }

  frame(now: number) {
    this.frameCount++
    const elapsed = now - this.frameSampleAt
    if (elapsed < 500) return
    text(this.frameCounter, `${Math.round(this.frameCount * 1000 / elapsed)} FPS`)
    this.frameSampleAt = now
    this.frameCount = 0
  }

  parryKey = 'F'

  casting(aimingSlot?: number, reason?: string) {
    const rejection = this.arena.abilities.rejection
    const rejected = rejection && this.arena.world.tick - rejection.at < 90 ? rejection : undefined
    this.slots.forEach(({ slot }, index) => {
      slot.classList.toggle('aiming', index === aimingSlot)
      slot.classList.toggle('rejected', index === rejected?.slot)
    })
    const message = element('ability-message')
    const hint = aimingSlot === undefined ? rejected?.reason : reason
    message.hidden = !hint
    if (hint) text(message, hint)
  }

  abilityTarget(slot: number, target: EasyCastTarget | undefined, camera: PerspectiveCamera, reason?: string) {
    if (target) {
      camera.updateMatrixWorld()
      this.screenPoint.copy(target.point).project(camera)
    }
    const { x, y, z } = this.screenPoint
    const visible = Boolean(target && z >= -1 && z <= 1 && Math.abs(x) <= 0.97 && Math.abs(y) <= 0.97)
    this.easyCast.hidden = !visible
    this.easyCast.classList.toggle('invalid', Boolean(reason))
    this.slots.forEach(({ slot: indicator }, index) => indicator.classList.toggle('target-ready', visible && index === slot))
    if (!visible || !target) return
    text(this.easyCastKey, String(slot + 1))
    this.easyCast.style.left = (50 + x * 50) + '%'
    this.easyCast.style.top = (50 - y * 50) + '%'
    this.easyCast.classList.toggle('left', x > 0.8)
    this.easyCast.hidden = false
    return { slot, id: target.id }
  }

  abilityPickup(pickups: readonly Loot[]) {
    const arena = this.arena
    const { slots } = arena.abilities
    if (this.abilityHud.hidden) {
      this.pickup.hidden = true
      return
    }
    const nearby = pickups.find(pickup => pickup.kind === 'ability' && !slots.includes(pickup.ability)
      && length(minus(pickup.position, arena.movement.position)) <= ffaRules.pickupRadius
      && hasClearPath(arena.world.terrain, plus(arena.movement.position, vec(0, 0.5)), pickup.position))
    this.pickup.hidden = !nearby
    if (nearby?.kind === 'ability') {
      const { name, description } = pilotAbilities[nearby.ability]
      text(this.pickup, `${name} · ${description} · ${slots.every(Boolean) ? 'V + 1–4 to equip' : 'Move closer to equip'}`)
    }
  }

  setArena(arena: Pilot, match: boolean) {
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
    text(element('pilot-phase'), state.status === 'transition' ? 'Transformation' : state.status === 'boss' ? 'Titan battle' : 'Free-for-all')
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

  animate(now: number, fov: number, height: number, ads: boolean, weapon: string) {
    const offset = weaponSpread(this.arena) * height * 0.5 / Math.tan(fov * Math.PI / 360)
    this.reticle.style.setProperty('--spread', Math.max(4, offset).toFixed(1) + 'px')
    this.reticle.classList.toggle('ads', ads && !this.mech)
    const scope = this.active && !this.mech && ads && weapon === 'precision'
    const irons = this.active && !this.mech && ads && !scope
    this.scope.hidden = !scope
    this.reticle.classList.toggle('iron', irons)
    this.reticle.classList.toggle('scoped', scope)
    this.hit.hidden = this.hitUntil <= now
    this.hurt.style.opacity = String(Math.max(0, (this.hurtUntil - now) / 365))
    this.notice.hidden = this.noticeUntil <= now
  }

  update(grappleAttached = Boolean(tetherOf(this.arena))) {
    const a = this.arena
    const { movement: m, weaponControl: { arsenal } } = a
    const rocket = m.rocket
    const ammo = ammoRemaining(a)
    const weapon = currentWeapon(a)
    const slideAmmo = hasSlideAmmo(a)
    const reload = reloadRemaining(a)
    const lowFuel = rocket.fuel < this.fuelMeter.low
    const health = a.vitals.value / a.vitals.max
    this.fuelMeter.value = rocket.fuel
    this.fuel.classList.toggle('low', lowFuel)
    this.fuel.classList.toggle('boosting', rocket.boosting)
    text(this.fuelLabel, lowFuel ? 'Low fuel' : 'Fuel')
    text(element('pilot-weapon'), weapon.name)
    const stowed = arsenal.active === 'secondary' ? arsenal.primary : arsenal.secondary
    text(element('stowed-weapon'), stowed ? 'E · ' + pilotWeapons[stowed.weapon].name : '')
    text(element('ammo-capacity'), slideAmmo ? '' : ' / ' + weapon.magazine)
    this.health.style.scale = health + ' 1'
    this.playerHud.classList.toggle('critical', health <= 0.25)
    text(this.healthCurrent, String(Math.ceil(a.vitals.value)))
    text(this.healthMax, ' / ' + a.vitals.max)
    text(this.ammo, slideAmmo ? '∞' : String(ammo).padStart(2, '0'))
    this.ammo.classList.toggle('low', !slideAmmo && ammo <= Math.max(1, Math.min(5, Math.floor(weapon.magazine / 4))))
    const mark = markOf(a)
    const parry = a.defense.guard.readyAt - a.world.tick
    text(this.warning, mark ? `Knockdown · ${seconds(mark.at - a.world.tick).toFixed(1)}s · Break line of sight` : '')
    text(this.state, guarding(a) ? 'Parrying' : a.world.tick < a.defense.guard.attackAt ? 'Parry recovery'
      : recovering(a) ? 'Recovering' : a.world.tick < a.defense.attackLockUntil ? 'Attack recovery'
      : reload ? 'Reloading · ' + reload.toFixed(1) + ' s'
      : showingHeavyWindup(a) ? 'Heavy melee charge' : !slideAmmo && ammo === 0 ? 'R · Reload'
        : parry > 0 ? `${this.parryKey} Parry · ${seconds(parry).toFixed(1)}s` : '')
    this.reload.hidden = !reload
    this.reload.style.scale = (1 - reload / weapon.reload) + ' 1'
    text(element('stats-kills'), String(a.life.kills))
    text(element('stats-deaths'), String(a.life.deaths))
    const grappleCooldown = grappleRemaining(a)
    const pursuit = dashState(a)?.pursuit
    const pursuitRemaining = pursuit ? seconds(pursuit.expiresAt - a.world.tick - 1) : 0
    this.dash.classList.toggle('empowered', pursuitRemaining > 0)
    text(this.dashStatus, pursuitRemaining > 0 ? `Pursuit · ${(Math.ceil(pursuitRemaining * 10) / 10).toFixed(1)}s` : '')
    this.grapple.classList.toggle('attached', grappleAttached)
    this.grapple.classList.toggle('cooling', !grappleAttached && grappleCooldown > 0)
    text(this.grappleStatus, grappleAttached ? 'Latched' : grappleCooldown > 0 ? (Math.ceil(grappleCooldown * 10) / 10).toFixed(1) + 's' : '')
    this.slots.forEach(({ slot, icon, label, cooldown }, index) => {
      const ability = a.abilities.slots[index]
      const definition = ability && pilotAbilities[ability]
      const remaining = ability ? abilityRemaining(a, ability) : 0
      const charging = ability === chargeOf(a)?.ability
      const cooling = Boolean(remaining) && !charging
      slot.classList.toggle('empty', !ability)
      slot.classList.toggle('charging', charging)
      slot.classList.toggle('cooling', cooling)
      if (definition) slot.style.setProperty('--ability-color', '#' + definition.color.toString(16))
      slot.style.setProperty('--cooldown', String(cooling && definition ? 1 - remaining / definition.cooldown : 0))
      text(icon, definition ? definition.symbol : '·')
      text(label, definition?.name ?? 'Empty')
      const state = charging ? 'Charging' : cooling ? (Math.ceil(remaining * 10) / 10).toFixed(1) + 's' : ''
      cooldown.hidden = !state
      text(cooldown, state)
    })

    if (element('telemetry').hidden) return
    const { x, y, z } = m.velocity
    const format = (value: number) => (Math.abs(value) < 0.05 ? 0 : value).toFixed(1)
    text(element('speed'), Math.hypot(x, z).toFixed(1))
    text(element('velocity'), [x, y, z].map(format).join(' / '))
    const position = m.position
    text(element('debug-position'), [position.x, position.y, position.z].map(format).join(' / '))
    text(element('grounded'), m.grounded ? 'Yes' : 'No')
    text(element('mode'), m.mode)
    const stats = a.abilities.stats
    text(element('debug-casts'), `${stats.attempts} / ${stats.rejected}`)
    text(element('debug-cast-hits'), `${stats.hits} / ${stats.misses}`)
    text(element('debug-cast-terrain'), `${stats.terrain} / ${stats.expired}`)
    text(element('debug-cast-redirects'), `${stats.reflected} / ${stats.nearMisses}`)
    text(element('debug-cast-travel'), `${stats.travel.toFixed(1)} m`)
    element('debug-fuel').parentElement!.hidden = a.role === 'mech'
    text(element('debug-fuel'), Math.round(rocket.fuel) + ' / 100')
  }
}

export class DeathShop {
  readonly panel = element('respawn')
  private readonly list = element('death-weapons')
  private readonly feedback = element('shop-feedback')
  private readonly abilities = element('death-abilities')
  private readonly replacement = element<HTMLSelectElement>('death-ability-slot')
  private readonly buttons: HTMLButtonElement[]
  private readonly abilityButtons: HTMLButtonElement[]
  private pending = false

  constructor(private readonly buy: (item: ShopItem) => Promise<boolean>) {
    this.buttons = secondaryWeapons.map((weapon, index) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'subtle'
      button.textContent = `${index + 1}  ${pilotWeapons[weapon].name} · ${pilotWeapons[weapon].price} cr`
      button.onclick = () => this.choose(index)
      this.list.append(button)
      return button
    })
    for (let index = 0; index < abilitySlotCount; index++) this.replacement.add(new Option(String(index + 1), String(index)))
    this.abilityButtons = abilityIds.map(ability => {
      const definition = pilotAbilities[ability]
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'subtle'
      button.textContent = `${definition.symbol}  ${definition.name} · ${definition.price} cr`
      const description = document.createElement('small')
      description.textContent = definition.description
      button.append(description)
      button.title = definition.description
      button.onclick = () => this.purchase({ ability, slot: Number(this.replacement.value) }, button)
      element('death-ability-items').append(button)
      return button
    })
  }

  update(arena: Pilot, live: boolean, credits?: number, killer?: string, experimental = false) {
    const visible = live && isDead(arena.vitals)
    if (!visible || this.panel.hidden) this.feedback.textContent = ''
    this.panel.hidden = !visible
    this.list.hidden = credits === undefined
    this.abilities.hidden = credits === undefined
    if (!visible) return
    const respawning = arena.vitals.respawnAt > 0
    text(element('death-title'), respawning ? 'Respawn' : 'Eliminated')
    const status = respawning ? respawnRemaining(arena).toFixed(1) + ' s' : 'Spectating until round ends · [ / ] to cycle'
    text(element('respawn-time'), status + (killer ? ' · ' + killer : ''))
    text(element('death-credits'), credits === undefined ? '' : `${credits} cr`)
    this.buttons.forEach((button, index) => {
      const weapon = secondaryWeapons[index]
      button.disabled = this.pending || credits === undefined || credits < pilotWeapons[weapon].price
        || weapon === arena.weaponControl.arsenal.secondary?.weapon
    })
    const { slots } = arena.abilities
    const empty = slots.indexOf(null)
    if (empty >= 0) this.replacement.value = String(empty)
    this.replacement.disabled = empty >= 0
    for (const [index, option] of [...this.replacement.options].entries()) {
      const ability = slots[index]
      text(option, `${index + 1} · ${ability ? pilotAbilities[ability].name : 'Empty'}`)
    }
    this.abilityButtons.forEach((button, index) => {
      const ability = abilityIds[index]
      button.hidden = !experimental && !coreAbilityIds.includes(ability)
      button.disabled = this.pending || credits === undefined || credits < pilotAbilities[ability].price || slots.includes(ability)
    })
  }

  choose(index: number) {
    const weapon: SecondaryWeapon | undefined = secondaryWeapons[index]
    if (weapon) this.purchase({ weapon }, this.buttons[index])
  }

  private purchase(item: ShopItem, button: HTMLButtonElement) {
    if (this.panel.hidden || !button || button.disabled || this.pending) return
    this.pending = true
    for (const choice of [...this.buttons, ...this.abilityButtons]) choice.disabled = true
    void this.buy(item).then(ok => {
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
