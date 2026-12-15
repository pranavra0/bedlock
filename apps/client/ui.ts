import { powers, type PowerId } from '../../packages/content/match/prism'
import { finals, lastStand, salvage } from '../../packages/content/match/finals'
import { damagePercent } from '../../packages/shared/combat/percent'
import { courseVenues } from '../../packages/content/maps/courses'
import { droneTuning } from '../../packages/content/drone/gunbot'
import { patchBadgeUrl } from './patch-badges'
import { droneOf } from '../../packages/shared/combat/drone'
import { ffaRules } from '../../packages/content/match/ffa'
import { isDead, seconds, ticks } from '../../packages/shared/combat/rules'
import { currentWeapon, hasSlideAmmo, reloadRemaining, canShoot, muzzleObstruction, showingHeavyWindup, weaponSpread } from '../../packages/shared/combat/weapons'
import { chillOf } from '../../packages/shared/combat/traction'
import { formedWeapon } from '../../packages/shared/combat/patches'
import { guarding, recovering, staggered } from '../../packages/shared/combat/reaction'
import { canGetUp, exposed, hanging, knockedDown } from '../../packages/shared/combat/air-melee'
import { hasClearPath } from '../../packages/shared/physics/stage'
import { respawnRemaining, type Pilot } from '../../packages/shared/combat/combatant'
import { unlimitedReserve } from '../../packages/shared/combat/pilot'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import { pilotWeapons, weaponSlots } from '../../packages/content/weapons/pilot'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import { pilotRigs } from '../../packages/content/rigs/pilot'
import { capMoments, milestones, milestoneCount, patchCap, patchIds, patchSummary, pilotPatches } from '../../packages/content/patches/pilot'
import { burstCharge } from '../../packages/shared/combat/rig'
import type { BotReport, FfaState, FinalRank, Loot, Rank } from '../../packages/shared/match/ffa'
import { dot, flat, length, minus, plus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import type { OperatorState } from '../../packages/shared/match/protocol'
import { pilotName, pilots } from './pilots'
import { confirmationKind, impactFeedback, type ConfirmationKind } from './impact-feedback'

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

export const lifeCount = (lives: number) => lives === 1 ? '1 life' : `${lives} lives`

export function renderHealth(value: number, max: number, percent?: { value: number }) {
  const health = value / max
  const current = element('health-current')
  const panel = element('player-hud')
  element('health-fill').style.scale = health + ' 1'
  panel.classList.toggle('critical', health <= .25)
  panel.classList.toggle('percent', Boolean(percent))
  current.style.color = percent ? `hsl(${Math.max(0, 55 - percent.value * 0.4)} 100% ${Math.max(55, 92 - percent.value * 0.25)}%)` : ''
  bounce(current, percent ? Math.round(percent.value) + '%' : String(Math.ceil(value)))
}

export class Hud {
  grappleKey = 'V'
  private readonly reticle = element('reticle')
  private readonly frameCounter = element('frame-counter')
  private readonly scope = element('sniper-scope')
  private readonly aimHud = element('aim-hud')
  private readonly gooseHud = element('goose-hud')
  private readonly gooseTime = element('goose-time')
  private readonly gooseBoost = element('goose-boost')
  private readonly cues = element('combat-cues')
  private readonly warning = element('pilot-warning')
  private readonly fuel = element('fuel')
  private readonly fuelMeter = element<HTMLMeterElement>('fuel-fill')
  private readonly playerHud = element('player-hud')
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
  private streak = 0
  private active = false
  private flying = false
  private frameSampleAt = 0
  private frameCount = 0

  constructor(private arena: Pilot) {}

  visible(active: boolean, flying = false, aftermath = false) {
    this.active = active
    this.flying = flying
    this.reticle.hidden = !active || aftermath
    this.reticle.classList.toggle('goose', flying)
    this.scope.hidden = !active
    this.aimHud.hidden = !active || flying || aftermath
    this.cues.hidden = !active
    this.fuel.hidden = !active || flying || aftermath
    this.playerHud.hidden = !active
    this.abilityHud.hidden = !active || flying || aftermath
    this.gooseHud.hidden = !active || !flying
    element('pilot-combat-hud').hidden = flying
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
  private patchSignature = ''

  /** One colored entry per patch kind carried: its name and count, marked when it is at the cap. */
  private showPatches(a: Pilot) {
    const signature = a.rig.id + '/' + patchIds.map(id => a.patches[id]).join('/')
    if (signature === this.patchSignature) return
    this.patchSignature = signature
    const carried = patchIds.filter(id => a.patches[id] !== 0)
    element('patch-card').hidden = !carried.length
    element('patch-list').replaceChildren(...carried.map(id => {
      const { name, color } = pilotPatches[id]
      const count = a.patches[id]
      const entry = document.createElement('span')
      // Down-patches show red, below zero.
      entry.style.color = count < 0 ? '#ff5a5a' : '#' + color.toString(16).padStart(6, '0')
      const badge = document.createElement('img')
      badge.className = 'patch-badge'
      badge.src = patchBadgeUrl(id, count < 0)
      badge.alt = ''
      const bonus = id !== 'drone' && count >= milestoneCount ? ' ★ ' + milestones[id].name : ''
      const extra = count >= capMoments.threshold ? (id === 'weight' ? ' + Body check' : id === 'thrust' ? ' + Wake' : '') : ''
      entry.append(badge, name + ' ' + (count < 0 ? '−' + -count : count + '/' + patchCap) + (count >= patchCap ? ' max' : '') + bonus + extra)
      entry.title = patchSummary(id, count < 0, a.rig.id)
      return entry
    }))
  }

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
      text(this.pickup, (nearby.form ? `Form ${nearby.form} ` : '') + pilotWeapons[nearby.weapon].name + (carried ? ' +ammo · +Drone' : full ? ' · G swap' : ''))
    } else if (nearby.kind === 'ability') {
      const ability = pilotAbilities[nearby.ability]
      const docked = droneOf(arena)?.phase === 'docked'
      const same = arena.abilities.equipped === nearby.ability
      text(this.pickup, ability.name + ' ' + '•'.repeat(nearby.charges) + (same ? ' +charges' : docked ? '' : ' · recall gunbot'))
    }
  }

  setArena(arena: Pilot, match: boolean) {
    this.arena = arena
    element('legendary-banner').hidden = true
    this.noticeUntil = this.hitUntil = this.hurtUntil = this.hitTime = this.hitTotal = this.streak = 0
    this.hitAnimation?.cancel()
    element('range-score').hidden = match
    element('match-score').hidden = !match
    text(element('scoreboard-title'), match ? 'Match scoreboard' : 'Practice results')
    this.showScore(false)
    this.update()
  }

  score(ranking: (Rank | FinalRank)[], self: string, lives = false) {
    text(element<HTMLTableElement>('match-score').tHead!.rows[0].cells[5], lives ? 'Lives' : 'Final score')
    element<HTMLTableElement>('match-score').tHead!.rows[0].cells[5].hidden = !ranking.some(rank => 'score' in rank)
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
      row.style.setProperty('--operator', '#' + pilots[rank.seat].color.toString(16))
      const values = [pilotName(rank.seat, rank.id, self) + (rank.bounty && !('score' in rank) ? ' · Wanted' : ''), rank.patches, rank.streak,
        rank.kills, rank.deaths, 'score' in rank ? rank.score : 0]
      values.forEach((value, column) => text(row.cells[column], String(value)))
      row.cells[5].hidden = !('score' in rank)
    }
  }

  match(state: FfaState, players: readonly OperatorState[]) {
    const remaining = Math.ceil(state.remaining)
    text(element('pilot-time'), `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`)
    const final = state.status === 'final'
    const ranked = final ? state.final?.ranking ?? [] : state.ranking
    const index = ranked.findIndex(player => player.id === this.arena.id)
    const rank = ranked[index]
    const drawn = state.final && finals[state.final.id]
    const kinds = drawn ? drawn.patches.map(patch => patch[0].toUpperCase() + patch.slice(1)).join(', ') : ''
    const favored = drawn ? drawn.favors.map(rig => pilotRigs[rig].name).join(', ') : ''
    text(element('pilot-phase'), final && drawn ? drawn.name : '')
    const cargo = final && rank && 'carried' in rank ? rank as FinalRank : undefined
    const lost = cargo?.lostUntil && this.arena.world.tick < cargo.lostUntil
    const warning = final && state.final?.collapse?.warning
    text(element('final-rules'), warning ? `Move inward · orange floor drops in ${warning}s` : lost ? 'Out of bounds · cargo lost' : cargo
      ? `Cargo ${cargo.carried}/${salvage.capacity} · ${cargo.cargoValue} pts · Gold +${salvage.points.high} · Bank at either depot`
      : final && drawn ? drawn.rules : '')
    text(element('final-reveal'), state.status === 'live' && drawn ? drawn === salvage || drawn === lastStand ? `Final: ${drawn.name} · ${drawn.rules}` : `Final: ${drawn.name} · ${kinds} · favors ${favored}` : '')
    if (!rank) return
    const armor = players.find(player => player.id === this.arena.id)?.armor ?? 0
    const progress = !('score' in rank) ? String(rank.patches) : drawn === lastStand ? lifeCount((rank as FinalRank).score) : cargo ? `${cargo.score} banked` : state.final?.id !== 'drop' ? `${rank.score} pts`
      : (rank as FinalRank).done ? 'down!' : `${rank.score} / ${courseVenues.drop.layers.length} plates`
    text(element('pilot-rank'), `${index + 1} / ${ranked.length} · ${progress}`)
    if (!final && rank.streak > this.streak && rank.streak >= 2) this.showNotice(streakCallouts[Math.min(rank.streak, 6)] + ' ×' + rank.streak, performance.now())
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

  private barrageShown = ''

  /** Show the held Prism power with one pip per charge. */
  barrage(charges: number, power: PowerId = 'orbital') {
    const key = power + charges
    if (key === this.barrageShown) return
    this.barrageShown = key
    const card = element('barrage-card')
    card.hidden = charges <= 0
    card.querySelector('strong')!.textContent = powers[power].card
    card.style.setProperty('--power', powers[power].color)
    const pips = card.querySelector('.charge-pips')!
    pips.replaceChildren(...Array.from({ length: powers[power].charges }, (_, i) => {
      const pip = document.createElement('i')
      pip.dataset.full = String(i < charges)
      return pip
    }))
  }

  announceLegendary(pilot: string, local: boolean) {
    const banner = element('legendary-banner')
    text(banner, '✦ ' + pilot + ' awakened Seraph ✦ ' + (local ? 'Dash to fire Sun Choir' : 'Dodge the golden volleys'))
    banner.hidden = false
    banner.getAnimations().forEach(animation => animation.cancel())
    const intro = banner.animate([{ scale: '1.5', opacity: 0 }, { scale: '1', opacity: 1, offset: 0.08 },
      { opacity: 1, offset: 0.87 }, { opacity: 0 }], { duration: 4200 })
    intro.onfinish = () => { banner.hidden = true }
  }

  showNotice(value: string, now: number) {
    text(this.notice, value)
    this.noticeUntil = now + 1100
    this.notice.getAnimations().forEach(animation => animation.cancel())
    this.notice.animate([{ scale: '1.9', opacity: 0 }, { scale: '0.92', opacity: 1, offset: 0.35 }, { scale: '1' }], { duration: 300, easing: 'ease-out' })
  }

  animate(now: number, fov: number, height: number, zoom: number, weapon: string) {
    const ads = zoom > 0.5 && !this.flying && !this.reticle.hidden
    const offset = weaponSpread(this.arena) * height * 0.5 / Math.tan(fov * Math.PI / 360)
    this.reticle.style.setProperty('--spread', this.flying ? '8px' : Math.max(4, offset).toFixed(1) + 'px')
    this.reticle.classList.toggle('ads', ads)
    const scope = this.active && ads && weapon === 'sniper'
    const irons = this.active && ads && !scope
    this.scope.hidden = !scope
    if (scope) this.scope.style.opacity = String(Math.min(1, (zoom - 0.5) * 2.5))
    this.reticle.classList.toggle('iron', irons)
    this.reticle.classList.toggle('scoped', scope)
    // The gunbot fires from the shoulder: when cover sits between it and the crosshair, the reticle says so.
    this.reticle.classList.toggle('blocked', this.active && !isDead(this.arena.vitals) && canShoot(this.arena)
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
    const weapon = currentWeapon(a)
    const drone = droneOf(a)
    if (drone?.phase === 'deployed' && drone.ability === 'goose') {
      const remaining = Math.max(0, seconds(drone.recallAt - a.world.tick))
      text(this.gooseTime, remaining.toFixed(1) + 's')
      this.gooseTime.classList.toggle('low', remaining < 1.5)
      this.gooseBoost.classList.toggle('boosting', length(drone.motion.velocity) > pilotAbilities.goose.cruiseSpeed + 2)
    }
    const railgunState = drone?.phase === 'deployed' && drone.ability === 'railgun'
      ? a.world.tick < (drone.castAt ?? a.world.tick) + ticks(pilotAbilities.railgun.charge) ? 'Charging' : 'Cycling'
      : undefined
    this.reticle.classList.toggle('railgun', railgunState !== undefined || drone?.phase === 'recalling' && drone.ability === 'railgun')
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
    // Sumo: the percent damage model replaces health with a big percent that reddens as it climbs.
    const percent = a.world.entities.get(a.id, damagePercent)
    renderHealth(a.vitals.value, a.vitals.max, percent)
    const slideFire = hasSlideAmmo(a)
    bounce(this.ammo, slot ? slideFire ? '∞' : String(slot.ammo).padStart(2, '0') : '', 1.14)
    this.ammo.classList.toggle('low', Boolean(slot && !slideFire && slot.ammo <= Math.ceil(weapon.magazine / 4)))
    const parry = a.defense.guard.readyAt - a.world.tick
    const chill = chillOf(a.world, a.id)
    text(this.warning, chill && health > 0 ? `❄ Frozen · ${seconds(chill.until - a.world.tick).toFixed(1)}s` : '')
    text(this.state, guarding(a) ? 'Parrying' : staggered(a) ? 'Staggered · jets out'
      : knockedDown(a) ? canGetUp(a) ? 'Down · dash to get up' : 'Down' : exposed(a) ? 'Open'
      : hanging(a) ? 'Hanging' : a.world.tick < a.defense.guard.attackAt ? 'Parry recovery'
      : recovering(a) ? 'Recovering' : a.world.tick < a.defense.attackLockUntil ? 'Attack recovery'
      : reboot ? 'Gunbot rebooting · ' + reboot.toFixed(1) + ' s'
      : a.swordControl.fuelCharge ? 'Heavy melee · release to strike'
      : showingHeavyWindup(a) ? a.swordControl.airCharge ? 'Heavy melee charge · hold to bank speed' : 'Heavy melee charge · hold to spend thrust fuel'
        : railgunState ? 'Railgun ' + railgunState.toLowerCase()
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
      text(name, formedWeapon(a, held).name)
      text(key, String(index + 1))
    }
    // The last charge unequips the ability, but the card stays while the gunbot is still out performing it.
    const equipped = a.abilities.equipped ?? (drone?.phase === 'deployed' ? drone.ability : undefined)
    const ability = equipped && pilotAbilities[equipped]
    this.droneCard.hidden = !ability
    this.droneCard.classList.toggle('away', Boolean(drone && !docked && (!ability || ability.kind !== 'placeable')))
    this.droneCard.style.setProperty('--ability-color', ability ? '#' + ability.color.toString(16).padStart(6, '0') : '')
    // Charges read as pips after the name.
    text(element('drone-ability'), ability ? ability.name + ' ' + '•'.repeat(a.abilities.charges) : 'No ability')
    const performing = drone?.phase === 'deployed' ? drone.ability : undefined
    text(element('drone-action'), !ability ? 'No ability' : ability.kind === 'placeable' ? 'Throw' : docked ? 'Deploy'
      : drone?.phase === 'rebooting' ? 'Rebooting' : drone?.phase === 'recalling' ? 'Returning'
        : performing === 'goose' ? 'Detonate' : performing === 'wheel' ? 'Bail out' : performing === 'boombox' ? 'Blasting' : railgunState ?? 'Recall')
    const rig = a.rig.id && pilotRigs[a.rig.id]
    const rigCard = element('rig-card')
    const pieces = a.rig.relics
    const hunt = pieces?.length
    rigCard.hidden = !rig && !hunt
    if (hunt && !rig) {
      rigCard.style.setProperty('--ability-color', '#ffcb42')
      text(element('rig-name'), '✦ Seraph ' + hunt + '/3')
      element('rig-state').hidden = false
      text(element('rig-state'), pieces.join(' + '))
    }
    if (rig) {
      rigCard.style.setProperty('--ability-color', '#' + rig.color.toString(16).padStart(6, '0'))
      text(element('rig-name'), rig.symbol + ' ' + rig.name + (hunt ? ' · ✦ ' + hunt + '/3' : ''))
      const charge = rig.burst ? burstCharge(a) : undefined
      const state = element('rig-state')
      state.hidden = charge === undefined && !rig.tether
      text(state, rig.tether ? a.rig.tether ? 'Release ' + this.grappleKey + ' to swing out'
        : a.world.tick < (a.rig.tetherReadyAt ?? 0) ? 'Rewinding line' : 'Hold ' + this.grappleKey + ' to grapple'
        : charge === undefined ? '' : charge >= 1 ? 'Burst ready' : 'Burst ' + Math.round(charge * 100) + '%')
    }
    this.showPatches(a)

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

export async function copyInvite(url: URL, invite: HTMLElement) {
  try {
    await navigator.clipboard.writeText(url.href)
    invite.textContent = 'Invite copied'
  } catch {
    const field = element<HTMLInputElement>('invite-link')
    element('invite-field').hidden = false
    field.value = url.href
    field.select()
  }
}
