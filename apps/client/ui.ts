import { equipment, equipmentAmmo, fieldEquipment, isEquipment, type EquipmentId } from '../../packages/content/combat/equipment'
import { firmware, firmwareIds, hardware, hardwareIds, isFirmware, isHardware, type Firmware } from '../../packages/content/combat/modifications'
import { freshBuild, modificationIncumbent, modificationPrice, modificationSocket, type Modification, type PilotBuild, type Socket } from '../../packages/shared/combat/modifications'
import type { ShopItem, ShopReply, ShopFailure } from '../../packages/shared/match/protocol'
import type { DeathStoreState } from './connection'
import { chargeOf, markOf, tetherOf } from '../../packages/shared/combat/effects'
import { isDead, seconds } from '../../packages/shared/combat/rules'
import { cardAbility, cardWeapon } from '../../packages/shared/combat/pilot'
import { grappleRemaining } from '../../packages/shared/combat/grapple'
import { dashState } from '../../packages/shared/combat/recovery'
import { ammoRemaining, currentWeapon, hasSlideAmmo, reloadRemaining, showingHeavyWindup, weaponSpread } from '../../packages/shared/combat/weapons'
import { guarding, recovering } from '../../packages/shared/combat/reaction'
import { hasClearPath } from '../../packages/shared/physics/stage'
import { respawnRemaining, type Pilot } from '../../packages/shared/combat/combatant'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import type { EasyCastTarget } from '../../packages/shared/combat/abilities'
import { Vector3, type PerspectiveCamera } from 'three'
import { pilotWeapons } from '../../packages/content/weapons/pilot'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import { ffaRules, type BotReport, type FfaState, type Loot, type Rank } from '../../packages/shared/match/ffa'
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

export function cardChoices(id: string, choices: readonly (readonly [string, string])[], change: (slot: number, value: string) => void) {
  const container = element(id)
  return Array.from({ length: 2 }, (_, slot) => {
    const label = document.createElement('label')
    label.textContent = 'Card ' + (slot + 1)
    const select = document.createElement('select')
    for (const [name, value] of choices) select.add(new Option(name, value))
    const detail = document.createElement('small')
    const showDetails = () => {
      const choice = select.value
      text(detail, isEquipment(choice) ? pilotAbilities[equipment[choice].sacrifice].description : '')
    }
    select.addEventListener('change', showDetails)
    select.onchange = () => change(slot, select.value)
    label.append(select, detail)
    container.append(label)
    return select
  })
}

const sockets = [0, 1] as const
const modKinds = ['hardware', 'firmware'] as const
const levels = ['I', 'II'] as const

function socketInfo(build: PilotBuild, kind: Modification['kind'], socket: Socket) {
  if (kind === 'hardware') {
    const slot = build.hardware[socket]
    if (!slot) return
    const spec = hardware[slot.id]
    return { label: spec.name + ' ' + levels[slot.level - 1], short: spec.short + ' ' + '•'.repeat(slot.level),
      description: spec.description[slot.level - 1] }
  }
  const perk = build.firmware[socket]
  if (perk) return { label: firmware[perk].name, short: firmware[perk].name, description: firmware[perk].description }
}

export function showPauseBuild(arena: Pilot, active: boolean) {
  const entries = modKinds.flatMap(kind => sockets.flatMap(socket => {
    const info = socketInfo(arena.build, kind, socket)
    if (!info) return []
    const row = document.createElement('li')
    row.dataset.mod = kind
    row.textContent = info.label + ' · ' + info.description
    return [row]
  }))
  element('pause-build').hidden = !active || arena.role === 'mech' || !entries.length
  element('pause-build-list').replaceChildren(...entries)
}

export function practiceBuildControls(change: (build: PilotBuild) => void) {
  const panel = element('practice-build')
  const controls = modKinds.map(kind => sockets.map(socket => {
    const label = document.createElement('label')
    label.dataset.mod = kind
    label.textContent = (kind === 'hardware' ? 'Hardware ' : 'Firmware ') + (socket + 1)
    const select = document.createElement('select')
    select.add(new Option('None', ''))
    if (kind === 'hardware') {
      for (const id of hardwareIds) {
        for (const level of levels) select.add(new Option(hardware[id].name + ' ' + level, id + '/' + level))
      }
    } else {
      for (const id of firmwareIds) select.add(new Option(firmware[id].name, id))
    }
    const detail = document.createElement('small')
    label.append(select, detail)
    panel.insertBefore(label, element('reset-build'))
    return { select, detail }
  }))
  const [hardwareControls, firmwareControls] = controls

  function update() {
    const build = freshBuild()
    for (const socket of sockets) {
      const [id, level] = hardwareControls[socket].select.value.split('/')
      if (isHardware(id)) build.hardware[socket] = { id, level: level === 'II' ? 2 : 1 }
      const perk = firmwareControls[socket].select.value
      if (isFirmware(perk)) build.firmware[socket] = perk
      text(hardwareControls[socket].detail, socketInfo(build, 'hardware', socket)?.description ?? '')
      text(firmwareControls[socket].detail, socketInfo(build, 'firmware', socket)?.description ?? '')
    }
    change(build)
  }

  for (const group of controls) {
    for (const socket of sockets) {
      const { select } = group[socket]
      const other = group[socket === 0 ? 1 : 0].select
      select.onchange = () => {
        if (select.value && select.value.split('/')[0] === other.value.split('/')[0]) other.value = ''
        update()
      }
    }
  }
  element('reset-build').onclick = () => {
    for (const { select } of controls.flat()) select.value = ''
    update()
  }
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
  private readonly slots = ['previous', 'selected', 'next'].map(position => {
    const slot = document.createElement('div')
    slot.className = 'hud-card ' + position
    slot.innerHTML = '<i class="weapon-silhouette" aria-hidden="true"></i><strong></strong><span></span><small></small>'
    element('equipment-stack').append(slot)
    return { slot, label: slot.querySelector('strong')!, ammo: slot.querySelector('span')!, sacrifice: slot.querySelector('small')! }
  })
  private readonly rows = element<HTMLTableElement>('match-score').tBodies[0]
  private readonly buildHud = element('build-hud')
  private readonly buildSlots = modKinds.flatMap(kind => sockets.map(socket => {
    const label = document.createElement('span')
    label.dataset.mod = kind
    this.buildHud.append(label)
    return { kind, socket, label }
  }))
  private readonly perkCues = new Map<Firmware, { until: number; suffix: string }>()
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
    this.buildHud.hidden = !active || mech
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

  casting(aiming: boolean, reason?: string) {
    const rejection = this.arena.abilities.rejection
    const rejected = rejection && this.arena.world.tick - rejection.at < 90 ? rejection : undefined
    this.slots[1].slot.classList.toggle('aiming', aiming)
    this.slots[1].slot.classList.toggle('rejected', Boolean(rejected))
    const message = element('ability-message')
    const hint = aiming ? reason : rejected?.reason
    message.hidden = !hint
    if (hint) text(message, hint)
  }

  abilityTarget(target: EasyCastTarget | undefined, camera: PerspectiveCamera, reason?: string) {
    if (target) {
      camera.updateMatrixWorld()
      this.screenPoint.copy(target.point).project(camera)
    }
    const { x, y, z } = this.screenPoint
    const visible = Boolean(target && z >= -1 && z <= 1 && Math.abs(x) <= 0.97 && Math.abs(y) <= 0.97)
    this.easyCast.hidden = !visible
    this.easyCast.classList.toggle('invalid', Boolean(reason))
    if (!visible || !target) return
    text(this.easyCastKey, 'G')
    this.easyCast.style.left = (50 + x * 50) + '%'
    this.easyCast.style.top = (50 - y * 50) + '%'
    this.easyCast.classList.toggle('left', x > 0.8)
    this.easyCast.hidden = false
    return target.id
  }

  nearbyPickup(pickups: readonly Loot[]) {
    const arena = this.arena
    const nearby = !this.abilityHud.hidden && pickups.find(pickup => pickup.kind === 'card'
      && length(minus(pickup.position, arena.movement.position)) <= ffaRules.pickupRadius * 2
      && hasClearPath(arena.world.terrain, plus(arena.movement.position, vec(0, 0.5)), pickup.position))
    this.pickup.hidden = !nearby
    if (nearby && nearby.kind === 'card') {
      text(this.pickup, pilotWeapons[cardWeapon(nearby)].name + ' · ' + pilotAbilities[cardAbility(nearby)].name)
    }
  }

  setArena(arena: Pilot, match: boolean) {
    this.arena = arena
    this.perkCues.clear()
    this.noticeUntil = this.hitUntil = this.hurtUntil = this.hitTime = this.hitTotal = 0
    this.hitAnimation?.cancel()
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
    text(element('pilot-bounty'), rank.streak >= ffaRules.bountyThreshold ? `Bounty ${rank.bounty} cr · ${rank.streak} streak` : '')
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
    } else if (event.type === 'firmware') {
      const suffix = event.perk === 'reclaimer' ? ' +' + Number(event.fuel.toFixed(1)) + ' fuel'
        : event.perk === 'overclock' && !event.armed ? ' · Fast reload'
        : event.perk === 'ricochet' ? ' · Bounce' : ''
      this.perkCues.set(event.perk, { until: now + 1150, suffix })
    } else if (event.type === 'respawn' || event.type === 'death') {
      this.perkCues.clear()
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
    for (const [perk, cue] of this.perkCues) if (cue.until <= now) this.perkCues.delete(perk)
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
    this.fuelMeter.max = m.tuning.rocket.capacity
    this.fuelMeter.value = rocket.fuel
    this.fuel.classList.toggle('low', lowFuel)
    this.fuel.classList.toggle('boosting', rocket.boosting)
    text(this.fuelLabel, (lowFuel ? 'Low fuel' : 'Fuel') + ' ' + Math.ceil(rocket.fuel) + '/' + m.tuning.rocket.capacity)
    for (const { kind, socket, label } of this.buildSlots) {
      const info = socketInfo(a.build, kind, socket)
      const perk = kind === 'firmware' ? a.build.firmware[socket] : null
      const cue = perk && this.perkCues.get(perk)
      const armed = perk === 'overclock' && a.build.overclockArmed
      label.hidden = !info
      label.classList.toggle('triggered', Boolean(cue || armed))
      text(label, info ? info.short + (armed ? ' · Armed' : cue ? cue.suffix : '') : '')
    }
    text(element('pilot-weapon'), weapon.name)
    const selected = arsenal.cards.findIndex(card => card.id === arsenal.selected)
    const count = arsenal.cards.length
    element('pilot-weapon').hidden = selected >= 0
    this.ammo.parentElement!.hidden = selected >= 0
    text(element('ammo-capacity'), slideAmmo ? '' : ' / ' + weapon.magazine)
    this.health.style.scale = health + ' 1'
    this.playerHud.classList.toggle('critical', health <= 0.25)
    text(this.healthCurrent, String(Math.ceil(a.vitals.value)))
    text(this.healthMax, ' / ' + a.vitals.max)
    text(this.ammo, slideAmmo ? '∞' : String(ammo).padStart(2, '0'))
    this.ammo.classList.toggle('low', !slideAmmo && ammo <= Math.max(1, Math.min(5, Math.floor(weapon.magazine / 4))))
    const charge = chargeOf(a)
    const mark = markOf(a)
    const parry = a.defense.guard.readyAt - a.world.tick
    text(this.warning, mark ? `Knockdown · ${seconds(mark.at - a.world.tick).toFixed(1)}s · Break line of sight` : '')
    text(this.state, guarding(a) ? 'Parrying' : a.world.tick < a.defense.guard.attackAt ? 'Parry recovery'
      : recovering(a) ? 'Recovering' : a.world.tick < a.defense.attackLockUntil ? 'Attack recovery'
      : charge ? pilotAbilities[charge.ability].name + ' charging' : reload ? 'Reloading · ' + reload.toFixed(1) + ' s'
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
    const preview = selected < 0 ? [undefined, undefined, arsenal.cards[0]] : [
      count > 2 ? arsenal.cards[(selected + count - 1) % count] : undefined,
      arsenal.cards[selected], count > 1 ? arsenal.cards[(selected + 1) % count] : undefined,
    ]
    this.slots.forEach(({ slot, label, ammo: rounds, sacrifice }, index) => {
      const card = preview[index]
      slot.hidden = !card
      if (!card) {
        delete slot.dataset.instance
        return
      }
      const definition = pilotAbilities[cardAbility(card)]
      const gun = cardWeapon(card)
      slot.dataset.weapon = gun
      slot.style.setProperty('--card-accent', '#' + definition.color.toString(16).padStart(6, '0'))
      text(label, pilotWeapons[gun].name)
      text(rounds, (index === 1 && slideAmmo ? '∞' : card.ammo) + ' / ' + card.reserve)
      text(sacrifice, (index === 1 ? 'G · ' : '') + definition.symbol + ' ' + definition.name)
      slot.classList.toggle('reloading', card.reloadAt > a.world.tick)
      slot.classList.toggle('empty', card.ammo === 0)
      if (slot.dataset.instance !== String(card.id)) {
        slot.dataset.instance = String(card.id)
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          slot.getAnimations().forEach(animation => animation.cancel())
          slot.animate([{ opacity: .45, translate: '0 .35rem' }, { opacity: 1, translate: '0 0' }], { duration: 110 })
        }
      }
    })
    const hidden = count - preview.filter(Boolean).length
    text(element('equipment-count'), count ? (selected < 0 ? String(count) : (selected + 1) + ' / ' + count)
      + (hidden > 0 ? ' · +' + hidden : '') : '')
    text(element('equipment-cycle'), count ? 'E / Wheel' : '')
    text(element('equipment-pistol-ammo'), String(arsenal.primary.ammo))
    element('equipment-pistol').classList.toggle('active', !arsenal.selected)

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

const shopFeedback: Record<ShopFailure, string> = {
  invalid: 'That order is unavailable.', closed: 'The store has closed.',
  stale: 'The order is out of date. Check your sockets and credits.',
  late: 'The purchase window has ended.', funds: 'You need more credits.',
  timeout: 'No reply received. Check your sockets and next-life cards.', disconnected: 'Connection lost.',
}

export class DeathShop {
  private readonly overlay = element('respawn')
  private readonly panel = element('death-store')
  private readonly catalog = element('shop-catalog')
  private readonly feedback = element('shop-feedback')
  private readonly inventory = element('shop-inventory')
  private readonly confirm = element<HTMLButtonElement>('shop-confirm')
  private readonly tabs = [...element('shop-tabs').querySelectorAll<HTMLButtonElement>('button')]
  private readonly slots = modKinds.flatMap(kind => sockets.map(socket => {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.mod = kind
    element('shop-build').append(button)
    button.onclick = () => {
      this.replaceSocket = socket
      this.refreshButtons()
      this.confirm.focus()
    }
    return { kind, socket, button }
  }))
  private readonly cards: { item: ShopItem & { equipment: EquipmentId }; button: HTMLButtonElement }[] = []
  private readonly mods: { item: Modification; button: HTMLButtonElement; detail: HTMLElement; action: HTMLElement }[] = []
  private state?: DeathStoreState
  private pending = false
  private tab: 'card' | Modification['kind'] = 'card'
  private replacement?: Modification
  private replaceSocket?: Socket

  constructor(private readonly buy: (item: ShopItem) => Promise<ShopReply | undefined>) {
    for (const equipmentId of fieldEquipment) {
      const { weapon, sacrifice, price } = equipment[equipmentId]
      const ability = pilotAbilities[sacrifice]
      const { ammo, reserve } = equipmentAmmo(equipmentId)
      const button = this.tile()
      button.dataset.equipment = equipmentId
      button.dataset.weapon = weapon
      button.style.setProperty('--card-accent', '#' + ability.color.toString(16).padStart(6, '0'))
      button.innerHTML = '<i class="weapon-silhouette" aria-hidden="true"></i><strong></strong><span></span><small></small><span class="shop-price"></span>'
      text(button.querySelector('strong')!, pilotWeapons[weapon].name)
      text(button.querySelector('span')!, ability.symbol + ' ' + ability.name + ' · ' + ammo + ' / ' + reserve)
      text(button.querySelector('small')!, ability.description)
      text(button.querySelector('.shop-price')!, price + ' cr')
      const item = { kind: 'card', equipment: equipmentId } as const
      button.onclick = () => { void this.purchase(item, button) }
      this.cards.push({ item, button })
    }
    const modifications: Modification[] = [
      ...hardwareIds.map(modification => ({ kind: 'hardware' as const, modification })),
      ...firmwareIds.map(modification => ({ kind: 'firmware' as const, modification })),
    ]
    for (const item of modifications) {
      const button = this.tile()
      button.dataset.mod = item.kind
      button.dataset.modification = item.modification
      button.innerHTML = '<strong></strong><small></small><span class="shop-price"></span>'
      text(button.querySelector('strong')!, this.name(item))
      this.mods.push({ item, button, detail: button.querySelector('small')!, action: button.querySelector('.shop-price')! })
      button.onclick = () => {
        if (!this.state) return
        const socket = modificationSocket(this.state.build, item)
        if (socket !== undefined) {
          this.clearReplacement()
          this.orderModification(item, socket, button)
        } else {
          this.replacement = item
          this.replaceSocket = undefined
          text(this.feedback, 'Choose a socket to replace with ' + this.name(item) + '.')
          this.refreshButtons()
          this.slots.find(slot => !slot.button.disabled)?.button.focus()
        }
      }
    }
    this.tabs.forEach((button, index) => {
      button.onclick = () => {
        this.tab = (['card', ...modKinds] as const)[index]
        this.clearReplacement()
        this.refreshButtons()
      }
    })
    this.confirm.onclick = () => {
      if (!this.replacement || this.replaceSocket === undefined) return
      const { replacement, replaceSocket } = this
      this.clearReplacement()
      this.orderModification(replacement, replaceSocket, this.confirm)
    }
  }

  private tile() {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'shop-card'
    this.catalog.append(button)
    return button
  }

  private name(item: Modification) {
    return item.kind === 'hardware' ? hardware[item.modification].name : firmware[item.modification].name
  }

  private clearReplacement() {
    if (this.replacement) text(this.feedback, '')
    this.replacement = undefined
    this.replaceSocket = undefined
  }

  update(state?: DeathStoreState, killer?: string) {
    const previous = this.state
    this.state = state
    this.panel.hidden = !state
    this.overlay.classList.toggle('armory-open', Boolean(state))
    text(element('death-credits'), state ? state.credits + ' cr' : '')
    if (!state || previous?.revision !== state.revision) {
      this.pending = false
      this.tab = 'card'
      this.clearReplacement()
      text(this.feedback, state && state.closesAt === undefined ? 'The round ends before your next respawn.' : '')
    }
    if (!state) return
    this.overlay.hidden = false
    text(element('death-title'), 'Round armory')
    const remaining = seconds((state.closesAt ?? state.roundEndsAt) - state.tick).toFixed(1)
    const countdown = (state.closesAt === undefined ? 'Titan selection in ' : 'Respawn in ') + remaining + ' s'
    text(element('respawn-time'), countdown + (killer ? ' · ' + killer : ''))
    if (previous?.revision !== state.revision || previous.nextLife.length !== state.nextLife.length) {
      this.inventory.replaceChildren(...state.nextLife.map(id => {
        const item = document.createElement('li')
        item.textContent = pilotWeapons[equipment[id].weapon].name + ' / ' + pilotAbilities[equipment[id].sacrifice].name
        return item
      }))
    }
    this.refreshButtons()
    if (previous?.revision !== state.revision) this.focusOrder()
  }

  private focusOrder(preferred?: HTMLButtonElement) {
    const first = this.catalog.querySelector<HTMLButtonElement>('button:enabled:not([hidden])')
    const target = preferred && !preferred.disabled && !preferred.hidden ? preferred : first ?? this.overlay
    target.focus()
  }

  private refreshButtons() {
    if (!this.state) return
    const { build, credits, tick, closesAt } = this.state
    const closed = this.pending || tick + 1 >= (closesAt ?? 0)
    for (const button of this.tabs) button.setAttribute('aria-pressed', String(button.dataset.tab === this.tab))
    for (const { item, button } of this.cards) {
      const affordable = credits >= equipment[item.equipment].price
      button.dataset.affordable = String(affordable)
      button.hidden = this.tab !== 'card'
      button.disabled = !affordable || closed
    }
    for (const { item, button, detail, action } of this.mods) {
      const cost = modificationPrice(build, item)
      const affordable = credits >= cost
      const upgrade = item.kind === 'hardware' && build.hardware.find(slot => slot?.id === item.modification)
      const installed = item.kind === 'firmware' && build.firmware.includes(item.modification)
      const unavailable = installed || upgrade && upgrade.level === 2
      const socket = modificationSocket(build, item)
      const label = installed ? 'Installed' : unavailable ? 'Max level'
        : upgrade ? 'Upgrade to II' : socket === undefined ? 'Replace' : 'Install'
      text(action, unavailable ? label : label + ' · ' + cost + ' cr')
      text(detail, item.kind === 'hardware' ? hardware[item.modification].description[upgrade ? 1 : 0] : firmware[item.modification].description)
      button.dataset.affordable = String(affordable || Boolean(unavailable))
      button.hidden = this.tab !== item.kind
      button.disabled = Boolean(unavailable) || !affordable || closed
    }
    const replacement = this.replacement
    const replaceCost = replacement && modificationPrice(build, replacement)
    for (const { kind, socket, button } of this.slots) {
      const info = socketInfo(build, kind, socket)
      const slotLabel = (kind === 'hardware' ? 'Hardware ' : 'Firmware ') + (socket + 1)
      text(button, slotLabel + ' · ' + (info?.label ?? 'Empty'))
      button.title = info?.description ?? ''
      button.disabled = closed || replacement?.kind !== kind || replaceCost === undefined || credits < replaceCost
        || modificationSocket(build, replacement, socket) !== socket
      button.setAttribute('aria-pressed', String(!button.disabled && this.replaceSocket === socket))
    }
    const selected = this.slots.find(slot => replacement?.kind === slot.kind && this.replaceSocket === slot.socket)
    this.confirm.hidden = !replacement || !selected
    this.confirm.disabled = !selected || selected.button.disabled
    if (replacement && selected) {
      const incumbent = socketInfo(build, selected.kind, selected.socket)
      text(this.confirm, 'Confirm ' + this.name(replacement) + ' for ' + incumbent?.label + ' · ' + replaceCost + ' cr')
    }
  }

  private orderModification(item: Modification, socket: Socket, button: HTMLButtonElement) {
    if (!this.state) return
    const { build } = this.state
    void this.purchase({ ...item, socket, price: modificationPrice(build, item),
      incumbent: modificationIncumbent(build, item.kind, socket) }, button)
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
    const success = reply?.ok && reply.installed ? this.name(reply.installed) + ' equipped.' : 'Card ordered for next life.'
    text(this.feedback, reply?.ok ? success : shopFeedback[reply?.reason ?? 'closed'])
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
