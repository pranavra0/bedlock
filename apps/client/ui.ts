import { droneTuning } from '../../packages/content/drone/gunbot'
import { droneOf } from '../../packages/shared/combat/drone'
import { ffaRules } from '../../packages/content/match/ffa'
import { isDead, seconds } from '../../packages/shared/combat/rules'
import { activeWeapon, hasSlideAmmo, reloadRemaining, canShoot, muzzleObstruction, showingHeavyWindup, weaponSpread } from '../../packages/shared/combat/weapons'
import { guarding, recovering, staggered } from '../../packages/shared/combat/reaction'
import { canGetUp, exposed, hanging, knockedDown } from '../../packages/shared/combat/air-melee'
import { hasClearPath } from '../../packages/shared/physics/stage'
import { respawnRemaining, type Pilot } from '../../packages/shared/combat/combatant'
import { unlimitedReserve } from '../../packages/shared/combat/pilot'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import { fieldWeapons, pilotWeapons, weaponSlots } from '../../packages/content/weapons/pilot'
import { abilityIds, pilotAbilities } from '../../packages/content/abilities/pilot'
import { pilotRigs } from '../../packages/content/rigs/pilot'
import { burstCharge } from '../../packages/shared/combat/rig'
import type { BotReport, FfaState, Loot, Rank } from '../../packages/shared/match/ffa'
import type { DeathStoreState } from './connection'
import { dot, flat, length, minus, plus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import type { OperatorState, ShopFailure, ShopItem, ShopReply } from '../../packages/shared/match/protocol'
import { pilotName, pilots } from './pilots'
import { clipPath, symbolShapes, weaponShapes } from './silhouettes'
import { confirmationKind, impactFeedback, type ConfirmationKind } from './impact-feedback'

/** The Titan's four actions: Smash, Pounce with its charge pips, Throw while holding someone, and the Roar meter. */
export function updateTitanHud(titan: NonNullable<PilotViewState['titan']>) {
  const row = (id: string, ready: boolean, label: string) => {
    const node = element(id)
    node.dataset.ready = String(ready)
    text(node.querySelector('strong')!, label)
    return node
  }
  const time = (ticks: number) => `${(ticks / 60).toFixed(1)}s`
  row('titan-smash', titan.strike <= 0, titan.strike > 0 ? time(titan.strike) : 'Ready')
  const pounce = titan.pounce
  const pounceRow = row('titan-pounce', pounce.charges > 0, pounce.charges < pounce.max ? time(pounce.recharge) : 'Ready')
  pounceRow.querySelectorAll('i').forEach((pip, index) => {
    pip.hidden = index >= pounce.max
    pip.dataset.full = String(index < pounce.charges)
  })
  const grip = element('titan-grip')
  grip.hidden = !titan.grip
  if (titan.grip) row('titan-grip', true, time(titan.grip.remaining))
  const roar = row('titan-roar', titan.energy >= 100 && !titan.roar && !titan.roarWindup,
    titan.roar ? `${time(titan.roar)} surge` : titan.energy >= 100 ? 'READY' : `${Math.floor(titan.energy)}%`)
  roar.querySelector('meter')!.value = titan.roar ? 100 : titan.energy
}

export function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}
export const text = (node: HTMLElement, value: string) => {
  if (node.textContent !== value) node.textContent = value
}
/** Sets text and gives the numeral a springy pop when it changes. */
const bounce = (node: HTMLElement, value: string, strength = 1.28) => {
  if (node.textContent === value) return
  node.textContent = value
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  node.animate([{ scale: String(strength), rotate: '-4deg' }, { scale: '0.94', offset: 0.5 }, { scale: '1', rotate: '0deg' }],
    { duration: 240, easing: 'ease-out' })
}

const streakCallouts: Record<number, string> = { 2: 'DOUBLE', 3: 'TRIPLE', 4: 'RAMPAGE', 5: 'UNSTOPPABLE', 6: 'LEGENDARY' }

export class Hud {
  private readonly reticle = element('reticle')
  private readonly frameCounter = element('frame-counter')
  private readonly scope = element('sniper-scope')
  private readonly aimHud = element('aim-hud')
  private readonly cues = element('combat-cues')
  private readonly warning = element('pilot-warning')
  private readonly fuel = element('fuel')
  private readonly fuelMeter = element<HTMLMeterElement>('fuel-fill')
  private readonly playerHud = element('player-hud')
  private readonly health = element('health-fill')
  private readonly healthCurrent = element('health-current')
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
  private readonly pickup = element('ability-pickup')
  private readonly droneCard = element('drone-card')
  private readonly weaponCards = [...document.querySelectorAll<HTMLElement>('.weapon-card')].map(card => ({
    card, name: card.querySelector('strong')!, key: card.querySelector('kbd')!,
  }))
  private readonly rows = element<HTMLTableElement>('match-score').tBodies[0]
  private noticeUntil = 0
  private hitUntil = 0
  private hurtUntil = 0
  private hitTime = 0
  private hitTotal = 0
  private hitKind: ConfirmationKind = 'hit'
  private hitAnimation?: Animation
  private mech = false
  private streak = 0
  private active = false
  private frameSampleAt = 0
  private frameCount = 0

  constructor(private arena: Pilot) {}

  visible(active: boolean, mech = false) {
    this.active = active
    this.mech = mech
    this.reticle.hidden = !active
    this.reticle.classList.toggle('titan', mech)
    this.scope.hidden = !active
    this.aimHud.hidden = !active
    this.cues.hidden = !active
    this.fuel.hidden = !active
    this.playerHud.hidden = !active
    this.abilityHud.hidden = !active || mech
    element('pilot-combat-hud').hidden = mech
    element('titan-combat-hud').hidden = !mech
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

  /** Names the weapon or ability underfoot, and how to take it. */
  nearbyPickup(pickups: readonly Loot[]) {
    const arena = this.arena
    const nearby = !this.abilityHud.hidden && pickups.find(pickup => (pickup.kind === 'weapon' || pickup.kind === 'ability')
      && length(minus(pickup.position, arena.movement.position)) <= ffaRules.pickupRadius * 2
      && hasClearPath(arena.world.terrain, plus(arena.movement.position, vec(0, 0.5)), pickup.position))
    this.pickup.hidden = !nearby
    if (!nearby) return
    const { slots } = arena.weaponControl.arsenal
    if (nearby.kind === 'weapon') {
      const carried = slots.some(slot => slot.weapon === nearby.weapon)
      const full = slots.length >= weaponSlots
      text(this.pickup, pilotWeapons[nearby.weapon].name + (carried ? ' +ammo' : full ? ' · G swap' : ''))
    } else if (nearby.kind === 'ability') {
      const ability = pilotAbilities[nearby.ability]
      const docked = droneOf(arena)?.phase === 'docked'
      text(this.pickup, ability.name + (docked ? '' : ' · recall gunbot'))
    }
  }

  setArena(arena: Pilot, match: boolean) {
    this.arena = arena
    this.noticeUntil = this.hitUntil = this.hurtUntil = this.hitTime = this.hitTotal = this.streak = 0
    this.hitAnimation?.cancel()
    element('range-score').hidden = match
    element('match-score').hidden = !match
    text(element('scoreboard-title'), match ? 'Match scoreboard' : 'Practice results')
    this.showScore(false)
    this.update()
  }

  /** Columns: pilot, chips, streak, kills, deaths, and boss damage in the showdown. */
  score(ranking: Rank[], players: OperatorState[], self: string, damage?: Record<string, number>) {
    element<HTMLTableElement>('match-score').tHead!.rows[0].cells[5].hidden = !damage
    while (this.rows.rows.length > ranking.length) this.rows.deleteRow(-1)
    while (this.rows.rows.length < ranking.length) {
      const row = this.rows.insertRow()
      const label = document.createElement('th')
      label.scope = 'row'
      row.append(label)
      for (let index = 0; index < 5; index++) row.insertCell()
    }
    for (const [index, rank] of ranking.entries()) {
      const row = this.rows.rows[index]
      const seat = players.find(player => player.id === rank.id)!.seat
      row.style.setProperty('--operator', '#' + pilots[seat].color.toString(16))
      const values = [pilotName(seat, rank.id, self), rank.chips, rank.streak, rank.kills, rank.deaths, Math.round(damage?.[rank.id] ?? 0)]
      values.forEach((value, column) => text(row.cells[column], String(value)))
      row.cells[5].hidden = !damage
    }
  }

  match(state: FfaState, players: readonly OperatorState[]) {
    const remaining = Math.ceil(state.remaining)
    text(element('pilot-time'), `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`)
    text(element('pilot-phase'), state.status === 'boss' ? 'Titan' : state.status === 'transition' ? 'Titan next' : '')
    const index = state.ranking.findIndex(player => player.id === this.arena.id)
    const rank = state.ranking[index]
    const selection = element('selection')
    selection.hidden = state.status !== 'transition'
    const chosen = players.find(player => player.id === state.candidate)
    const candidate = state.candidate === this.arena.id ? 'You' : chosen && pilotName(chosen.seat, chosen.id, this.arena.id)
    text(element('selection-name'), candidate ? `${candidate} ${candidate === 'You' ? 'become' : 'becomes'} the Titan` : '')
    if (!rank) return
    const armor = players.find(player => player.id === this.arena.id)?.armor ?? 0
    text(element('pilot-rank'), `${index + 1} / ${state.ranking.length} · ${rank.chips}`)
    if (rank.streak > this.streak && rank.streak >= 2) this.showNotice(streakCallouts[Math.min(rank.streak, 6)] + ' ×' + rank.streak, performance.now())
    this.streak = rank.streak
    element('armor-count').hidden = armor <= 0
    element('armor-fill').style.scale = armor / ffaRules.armor.cap + ' 1'
  }

  event(event: CombatEvent, facing: Vec3, now: number, reduced: boolean) {
    if (event.type === 'hit') {
      const close = now - this.hitTime < impactFeedback.damageStackMs
      const sameFrame = this.hitTime === now
      this.hitTotal = (close ? this.hitTotal : 0) + event.amount
      this.hitTime = now
      text(this.damage, String(Math.round(this.hitTotal)))
      const kind = confirmationKind(event)
      const preset = impactFeedback.confirmation[kind]
      if (now >= this.hitUntil || preset.priority >= impactFeedback.confirmation[this.hitKind].priority) {
        if (!sameFrame || kind !== this.hitKind) {
          this.hitAnimation?.cancel()
          if (!reduced) this.hitAnimation = this.hit.animate(
            [{ scale: String(preset.scale) }, { scale: '1' }], { duration: preset.animationMs, easing: 'ease-out' })
        }
        this.hitKind = kind
        this.hit.className = kind
        this.hitUntil = now + preset.visibleMs
      }
      if (event.killed) this.showNotice(event.target.startsWith('capsule-') ? 'Capsule opened'
        : this.arena.id === 'player' ? 'Target down' : 'Opponent down', now)
    } else if (event.type === 'hurt') {
      this.hurtUntil = now + 365
      const from = unit(flat(minus(event.from, this.arena.movement.position)))
      const right = vec(-facing.z, 0, facing.x)
      this.hurtDir.style.rotate = Math.atan2(dot(from, right), dot(from, facing)) + 'rad'
    } else if (event.type === 'respawn' || event.type === 'death') {
      this.noticeUntil = this.hitUntil = this.hurtUntil = this.hitTotal = 0
      this.hitAnimation?.cancel()
    }
  }

  private barrageShown = -1

  /** The orbital strikes left, as pips on their own equipment card. Hidden without a barrage. */
  barrage(charges: number) {
    if (charges === this.barrageShown) return
    this.barrageShown = charges
    const card = element('barrage-card')
    card.hidden = charges <= 0
    card.querySelectorAll('i').forEach((pip, index) => { pip.dataset.full = String(index < charges) })
  }

  showNotice(value: string, now: number) {
    text(this.notice, value)
    this.noticeUntil = now + 1100
    this.notice.getAnimations().forEach(animation => animation.cancel())
    this.notice.animate([{ scale: '1.9', opacity: 0 }, { scale: '0.92', opacity: 1, offset: 0.35 }, { scale: '1' }], { duration: 300, easing: 'ease-out' })
  }

  animate(now: number, fov: number, height: number, ads: boolean, weapon: string) {
    const offset = weaponSpread(this.arena) * height * 0.5 / Math.tan(fov * Math.PI / 360)
    this.reticle.style.setProperty('--spread', Math.max(4, offset).toFixed(1) + 'px')
    this.reticle.classList.toggle('ads', ads && !this.mech)
    const scope = this.active && !this.mech && ads && weapon === 'sniper'
    const irons = this.active && !this.mech && ads && !scope
    this.scope.hidden = !scope
    this.reticle.classList.toggle('iron', irons)
    this.reticle.classList.toggle('scoped', scope)
    // The gunbot fires from the shoulder: when cover sits between it and the crosshair, the reticle says so.
    this.reticle.classList.toggle('blocked', this.active && !this.mech && !isDead(this.arena.vitals) && canShoot(this.arena)
      && Boolean(muzzleObstruction(this.arena)))
    this.hit.hidden = this.hitUntil <= now
    this.hurt.style.opacity = String(Math.max(0, (this.hurtUntil - now) / 365))
    this.notice.hidden = this.noticeUntil <= now
  }

  update() {
    const a = this.arena
    const { movement: m } = a
    const rocket = m.rocket
    const { arsenal } = a.weaponControl
    const slot = arsenal.slots[arsenal.selected]
    const weapon = pilotWeapons[activeWeapon(a)]
    const drone = droneOf(a)
    const docked = drone?.phase === 'docked'
    const reloading = reloadRemaining(a)
    const reboot = drone?.phase === 'rebooting' ? Math.max(0, seconds(drone.rebootAt - a.world.tick)) : 0
    const lowFuel = rocket.fuel < this.fuelMeter.low
    const health = a.vitals.value / a.vitals.max
    this.fuelMeter.max = m.tuning.rocket.capacity
    this.fuelMeter.value = rocket.fuel
    this.fuel.classList.toggle('low', lowFuel)
    this.fuel.classList.toggle('boosting', rocket.boosting)
    this.fuel.classList.toggle('spent', rocket.fuel < m.tuning.rocket.capacity)
    text(element('pilot-weapon'), docked ? weapon.name : 'Gunbot ' + drone?.phase)
    text(element('ammo-capacity'), slot ? ' / ' + (unlimitedReserve(slot.weapon) ? '∞' : slot.reserve) : '')
    this.health.style.scale = health + ' 1'
    this.playerHud.classList.toggle('critical', health <= 0.25)
    bounce(this.healthCurrent, String(Math.ceil(a.vitals.value)))
    const slideFire = hasSlideAmmo(a)
    bounce(this.ammo, slot ? slideFire ? '∞' : String(slot.ammo).padStart(2, '0') : '', 1.14)
    this.ammo.classList.toggle('low', Boolean(slot && !slideFire && slot.ammo <= Math.ceil(weapon.magazine / 4)))
    const parry = a.defense.guard.readyAt - a.world.tick
    text(this.warning, '')
    text(this.state, guarding(a) ? 'Parrying' : staggered(a) ? 'Staggered · jets out'
      : knockedDown(a) ? canGetUp(a) ? 'Down · dash to get up' : 'Down' : exposed(a) ? 'Open'
      : hanging(a) ? 'Hanging' : a.world.tick < a.defense.guard.attackAt ? 'Parry recovery'
      : recovering(a) ? 'Recovering' : a.world.tick < a.defense.attackLockUntil ? 'Attack recovery'
      : reboot ? 'Gunbot rebooting · ' + reboot.toFixed(1) + ' s'
      : showingHeavyWindup(a) ? 'Heavy melee charge'
        : drone && !docked ? 'E · Recall the gunbot to shoot'
        : reloading > 0 ? 'Reloading · ' + reloading.toFixed(1) + ' s'
        : slot && slot.ammo === 0 ? 'R · Reload'
        : parry > 0 ? `${this.parryKey} Parry · ${seconds(parry).toFixed(1)}s` : '')
    this.reload.hidden = !reboot && !(reloading > 0)
    this.reload.style.scale = (reboot ? 1 - reboot / droneTuning.reboot : 1 - reloading / weapon.reload) + ' 1'
    text(element('stats-kills'), String(a.life.kills))
    text(element('stats-deaths'), String(a.life.deaths))
    for (const [index, { card, name, key }] of this.weaponCards.entries()) {
      const held = arsenal.slots[index]
      card.hidden = !held
      if (!held) continue
      card.classList.toggle('selected', index === arsenal.selected)
      card.classList.toggle('empty', held.ammo === 0 && held.reserve === 0 && !unlimitedReserve(held.weapon))
      text(name, pilotWeapons[held.weapon].name)
      text(key, String(index + 1))
    }
    const equipped = a.abilities.equipped
    const ability = equipped && pilotAbilities[equipped]
    this.droneCard.hidden = !ability
    this.droneCard.classList.toggle('away', Boolean(drone && !docked))
    this.droneCard.style.setProperty('--ability-color', ability ? '#' + ability.color.toString(16).padStart(6, '0') : '')
    text(element('drone-ability'), ability ? ability.name : 'No ability')
    text(element('drone-action'), !ability ? 'No ability' : docked ? 'Deploy'
      : drone?.phase === 'rebooting' ? 'Rebooting' : drone?.phase === 'recalling' ? 'Returning' : 'Recall')
    const rig = a.rig.id && pilotRigs[a.rig.id]
    const rigCard = element('rig-card')
    rigCard.hidden = !rig
    if (rig) {
      rigCard.style.setProperty('--ability-color', '#' + rig.color.toString(16).padStart(6, '0'))
      text(element('rig-name'), rig.symbol + ' ' + rig.name)
      const charge = rig.burst ? burstCharge(a) : undefined
      const state = element('rig-state')
      state.hidden = charge === undefined && !a.rig.tether
      text(state, a.rig.tether ? 'Line out · dash to slingshot' : charge === undefined ? '' : charge >= 1 ? 'Burst ready' : 'Burst ' + Math.round(charge * 100) + '%')
    }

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
    text(element('debug-cast-redirects'), String(stats.nearMisses))
    text(element('debug-cast-travel'), `${stats.travel.toFixed(1)} m`)
    text(element('debug-fuel'), Math.round(rocket.fuel) + ' / ' + m.tuning.rocket.capacity)
  }
}

const shopFeedback: Record<ShopFailure, string> = {
  invalid: 'That item is unavailable.', closed: 'The store has closed.', stale: 'The order is out of date.',
  late: 'The purchase window has ended.', funds: 'You need more credits.',
  timeout: 'No reply received.', disconnected: 'Connection lost.',
}

const itemName = (item: ShopItem) => item.kind === 'weapon' ? pilotWeapons[item.weapon].name : pilotAbilities[item.ability].name
const itemPrice = (item: ShopItem) => item.kind === 'weapon' ? pilotWeapons[item.weapon].price : pilotAbilities[item.ability].price

/** The between-life store: weapons and gunbot abilities, handed over on respawn. */
export class DeathShop {
  private readonly overlay = element('respawn')
  private readonly panel = element('death-store')
  private readonly catalog = element('shop-catalog')
  private readonly feedback = element('shop-feedback')
  private readonly inventory = element('shop-inventory')
  private readonly items: { item: ShopItem; button: HTMLButtonElement }[] = []
  private state?: DeathStoreState
  private pending = false

  constructor(private readonly buy: (item: ShopItem) => Promise<ShopReply | undefined>) {
    const catalog: ShopItem[] = [
      ...fieldWeapons.map(weapon => ({ kind: 'weapon' as const, weapon })),
      ...abilityIds.map(ability => ({ kind: 'ability' as const, ability })),
    ]
    for (const item of catalog) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'shop-card'
      button.innerHTML = '<strong></strong><small></small><span class="shop-price"></span>'
      if (item.kind === 'weapon') {
        const { magazine, reserve } = pilotWeapons[item.weapon]
        button.style.setProperty('--shape', clipPath(weaponShapes[item.weapon]))
        text(button.querySelector('small')!, `Weapon · ${magazine} rounds + ${reserve} spare magazines`)
      } else {
        const { color, symbol, description } = pilotAbilities[item.ability]
        button.style.setProperty('--card-accent', '#' + color.toString(16).padStart(6, '0'))
        button.style.setProperty('--shape', clipPath(symbolShapes.ability))
        button.style.setProperty('--shape-w', '1.68rem')
        text(button.querySelector('small')!, symbol + ' Gunbot ability · ' + description)
      }
      text(button.querySelector('strong')!, itemName(item))
      text(button.querySelector('.shop-price')!, itemPrice(item) + ' cr')
      button.onclick = () => { void this.purchase(item, button) }
      this.catalog.append(button)
      this.items.push({ item, button })
    }
  }

  update(state?: DeathStoreState, killer?: string) {
    const previous = this.state
    this.state = state
    this.panel.hidden = !state
    this.overlay.classList.toggle('armory-open', Boolean(state))
    text(element('death-credits'), state ? state.credits + ' cr' : '')
    if (!state || previous?.revision !== state.revision) {
      this.pending = false
      text(this.feedback, state && state.closesAt === undefined ? 'The round ends before your next respawn.' : '')
    }
    if (!state) return
    this.overlay.hidden = false
    text(element('death-title'), 'Store')
    const remaining = seconds((state.closesAt ?? state.roundEndsAt) - state.tick).toFixed(1)
    const countdown = (state.closesAt === undefined ? 'Titan selection in ' : 'Respawn in ') + remaining + ' s'
    text(element('respawn-time'), countdown + (killer ? ' · ' + killer : ''))
    if (previous?.revision !== state.revision || previous.nextLife.length !== state.nextLife.length) {
      this.inventory.replaceChildren(...state.nextLife.map(item => {
        const entry = document.createElement('li')
        entry.textContent = itemName(item)
        return entry
      }))
    }
    this.refreshButtons()
    if (previous?.revision !== state.revision) this.focusOrder()
  }

  private focusOrder(preferred?: HTMLButtonElement) {
    const first = this.catalog.querySelector<HTMLButtonElement>('button:enabled')
    const target = preferred && !preferred.disabled ? preferred : first ?? this.overlay
    target.focus()
  }

  private refreshButtons() {
    if (!this.state) return
    const { credits, tick, closesAt } = this.state
    const closed = this.pending || tick + 1 >= (closesAt ?? 0)
    for (const { item, button } of this.items) {
      const affordable = credits >= itemPrice(item)
      button.dataset.affordable = String(affordable)
      button.disabled = !affordable || closed
    }
  }

  private async purchase(item: ShopItem, button: HTMLButtonElement) {
    const revision = this.state?.revision
    if (revision === undefined || this.pending || button.disabled) return
    const keyboardFocus = document.activeElement === button
    this.pending = true
    text(this.feedback, 'Placing order…')
    this.refreshButtons()
    const reply = await this.buy(item)
    if (this.state?.revision !== revision) return
    this.pending = false
    text(this.feedback, reply?.ok ? itemName(item) + ' ready for your next life.' : shopFeedback[reply?.reason ?? 'closed'])
    this.refreshButtons()
    if (keyboardFocus && (document.activeElement === document.body || document.activeElement === button)) this.focusOrder(button)
  }
}

export function showDeathStatus(arena: Pilot, live: boolean, killer?: string) {
  const panel = element('respawn')
  panel.hidden = !live || !isDead(arena.vitals)
  if (panel.hidden) return
  const respawning = arena.vitals.respawnAt > 0
  text(element('death-title'), respawning ? 'Respawn' : 'Eliminated')
  const status = respawning ? respawnRemaining(arena).toFixed(1) + ' s' : 'Spectating until round ends · [ / ] to cycle'
  text(element('respawn-time'), status + (killer ? ' · ' + killer : ''))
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
