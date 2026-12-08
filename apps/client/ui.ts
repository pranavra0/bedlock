import { droneModules, droneTuning } from '../../packages/content/drone/modules'
import { droneOf } from '../../packages/shared/combat/drone'
import { salvageRules } from '../../packages/content/match/salvage'
import { onLiftDeck } from '../../packages/content/maps/lift'
import { liftSiteName } from '../../packages/content/maps/sluice'
import { pinnedOf, tetherOf } from '../../packages/shared/combat/effects'
import { isDead, seconds } from '../../packages/shared/combat/rules'
import { grappleRemaining } from '../../packages/shared/combat/grapple'
import { currentWeapon, showingHeavyWindup, weaponSpread } from '../../packages/shared/combat/weapons'
import { guarding, recovering, staggered } from '../../packages/shared/combat/reaction'
import { hasClearPath } from '../../packages/shared/physics/stage'
import { respawnRemaining, type Pilot } from '../../packages/shared/combat/combatant'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import { Vector3, type PerspectiveCamera } from 'three'
import { pilotWeapons } from '../../packages/content/weapons/pilot'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import type { BotReport, FfaState, Loot, Rank } from '../../packages/shared/match/ffa'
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
  private readonly pickup = element('ability-pickup')
  private readonly droneCard = element('drone-card')
  private readonly rows = element<HTMLTableElement>('match-score').tBodies[0]
  private noticeUntil = 0
  private hitUntil = 0
  private hurtUntil = 0
  private hitTime = 0
  private hitTotal = 0
  private hitKind: ConfirmationKind = 'hit'
  private hitAnimation?: Animation
  private mech = false
  private readonly revealPoint = new Vector3()
  private active = false
  private frameSampleAt = 0
  private frameCount = 0

  constructor(private arena: Pilot) {
    this.grapple.style.setProperty('--ability-color', '#' + pilotAbilities.grapple.color.toString(16))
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

  nearbyPickup(pickups: readonly Loot[]) {
    const arena = this.arena
    const nearby = !this.abilityHud.hidden && pickups.find(pickup => pickup.kind === 'module'
      && length(minus(pickup.position, arena.movement.position)) <= salvageRules.pickupRadius * 2
      && hasClearPath(arena.world.terrain, plus(arena.movement.position, vec(0, 0.5)), pickup.position))
    this.pickup.hidden = !nearby
    if (nearby && nearby.kind === 'module') {
      const module = droneModules[nearby.module]
      const docked = droneOf(arena)?.phase === 'docked'
      text(this.pickup, module.symbol + ' ' + module.name + ' module · ' + pilotWeapons[module.weapon].name + ' / ' + module.deployed.kind
        + (docked ? '' : ' · dock the drone to mount'))
    }
  }

  setArena(arena: Pilot, match: boolean) {
    this.arena = arena
    this.noticeUntil = this.hitUntil = this.hurtUntil = this.hitTime = this.hitTotal = 0
    this.hitAnimation?.cancel()
    element('range-score').hidden = match
    element('match-score').hidden = !match
    text(element('scoreboard-title'), match ? 'Match scoreboard' : 'Practice results')
    this.showScore(false)
    this.update()
  }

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
      const values = [pilotName(seat, rank.id, self), rank.banked, rank.carried, rank.kills, rank.deaths, Math.round(damage?.[rank.id] ?? 0)]
      values.forEach((value, column) => text(row.cells[column], String(value)))
      row.cells[5].hidden = !damage
    }
  }

  match(state: FfaState) {
    const remaining = Math.ceil(state.remaining)
    text(element('pilot-time'), `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`)
    text(element('pilot-phase'), state.status === 'boss' ? 'Titan battle' : 'Free-for-all')
    const index = state.ranking.findIndex(player => player.id === this.arena.id)
    const rank = state.ranking[index]
    this.lift(state)
    if (!rank) return
    text(element('pilot-rank'), `${index + 1} / ${state.ranking.length} · ${rank.banked} banked chips`)
    text(element('plating-count'), String(rank.carried))
    text(element('plating-cap'), ' / ' + salvageRules.chipCap)
    element('plating-fill').style.scale = rank.carried / salvageRules.chipCap + ' 1'
  }

  /** Lift beacon, landing and banking status. */
  private lift(state: FfaState) {
    const readout = element('pilot-lift')
    const lift = state.status === 'live' ? state.lift : undefined
    const tick = this.arena.world.tick
    const clock = (ticks: number) => {
      const total = Math.max(0, Math.ceil(seconds(ticks)))
      return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
    }
    const site = lift && liftSiteName(lift.pad)
    const landed = Boolean(lift && tick >= lift.landAt && tick < lift.departAt)
    const label = !lift || tick < lift.beaconAt || tick >= lift.departAt ? ''
      : landed ? `${lift.last ? 'Last Lift' : 'Lift'} landed · ${site} · leaves ${clock(lift.departAt - tick)}`
        : `${lift.last ? 'Last Lift' : 'Lift'} · ${site} · lands ${clock(lift.landAt - tick)}`
    readout.hidden = !label
    readout.classList.toggle('landed', landed)
    text(readout, label)
    this.playerHud.classList.toggle('banking', landed && Boolean(lift && onLiftDeck(lift.pad, this.arena.movement.position)
      && this.arena.movement.grounded))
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
    const { movement: m } = a
    const rocket = m.rocket
    const weapon = currentWeapon(a)
    const drone = droneOf(a)
    const module = drone && droneModules[drone.module]
    const unlimited = !module?.shotCost && !module?.deployDrain
    const charge = drone ? Math.ceil(drone.charge) : 0
    const reboot = drone?.phase === 'rebooting' ? Math.max(0, seconds(drone.rebootAt - a.world.tick)) : 0
    const lowFuel = rocket.fuel < this.fuelMeter.low
    const health = a.vitals.value / a.vitals.max
    this.fuelMeter.max = m.tuning.rocket.capacity
    this.fuelMeter.value = rocket.fuel
    this.fuel.classList.toggle('low', lowFuel)
    this.fuel.classList.toggle('boosting', rocket.boosting)
    text(this.fuelLabel, (lowFuel ? 'Low fuel' : 'Fuel') + ' ' + Math.ceil(rocket.fuel) + '/' + m.tuning.rocket.capacity)
    text(element('pilot-weapon'), drone?.phase === 'docked' ? weapon.name : 'Drone ' + drone?.phase)
    text(element('ammo-capacity'), unlimited ? '' : ' / ' + droneTuning.charge)
    this.health.style.scale = health + ' 1'
    this.playerHud.classList.toggle('critical', health <= 0.25)
    text(this.healthCurrent, String(Math.ceil(a.vitals.value)))
    text(this.healthMax, ' / ' + a.vitals.max)
    text(this.ammo, unlimited ? '∞' : String(charge).padStart(2, '0'))
    this.ammo.classList.toggle('low', !unlimited && charge <= 20)
    const parry = a.defense.guard.readyAt - a.world.tick
    const pin = pinnedOf(a)
    text(this.warning, pin ? `Pinned · ${seconds(pin.until - a.world.tick).toFixed(1)}s` : '')
    text(this.state, guarding(a) ? 'Parrying' : staggered(a) ? 'Staggered' : a.world.tick < a.defense.guard.attackAt ? 'Parry recovery'
      : recovering(a) ? 'Recovering' : a.world.tick < a.defense.attackLockUntil ? 'Attack recovery'
      : reboot ? 'Drone rebooting · ' + reboot.toFixed(1) + ' s'
      : showingHeavyWindup(a) ? 'Heavy melee charge'
        : drone && drone.phase !== 'docked' ? 'E · Recall the drone to shoot'
        : parry > 0 ? `${this.parryKey} Parry · ${seconds(parry).toFixed(1)}s` : '')
    this.reload.hidden = !reboot
    this.reload.style.scale = (1 - reboot / droneTuning.reboot) + ' 1'
    text(element('stats-kills'), String(a.life.kills))
    text(element('stats-deaths'), String(a.life.deaths))
    const grappleCooldown = grappleRemaining(a)
    this.grapple.classList.toggle('attached', grappleAttached)
    this.grapple.classList.toggle('cooling', !grappleAttached && grappleCooldown > 0)
    text(this.grappleStatus, grappleAttached ? 'Latched' : grappleCooldown > 0 ? (Math.ceil(grappleCooldown * 10) / 10).toFixed(1) + 's' : '')
    if (module && drone) {
      this.droneCard.dataset.weapon = module.weapon
      this.droneCard.dataset.phase = drone.phase
      this.droneCard.style.setProperty('--card-accent', '#' + module.color.toString(16).padStart(6, '0'))
      text(element('drone-module'), module.symbol + ' ' + module.name)
      text(element('drone-charge'), unlimited ? pilotWeapons[module.weapon].name : pilotWeapons[module.weapon].name + ' · ' + charge + '%')
      text(element('drone-form'), 'Deploys as ' + module.deployed.kind)
      text(element('drone-action'), drone.phase === 'docked' ? 'Deploy' : drone.phase === 'rebooting' ? 'Rebooting'
        : drone.phase === 'recalling' ? 'Returning' : 'Recall')
      const cargo = [drone.chips ? drone.chips + '/' + droneTuning.holdChips + ' chips' : '',
        drone.carried ? droneModules[drone.carried.module].name + ' aboard' : ''].filter(Boolean).join(' · ')
      text(element('drone-cargo'), cargo)
    }
    this.droneCard.hidden = !module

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
