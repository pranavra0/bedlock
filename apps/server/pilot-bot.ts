import { abilityRemaining } from '../../packages/shared/combat/casting'
import { chargingMelee, currentWeapon } from '../../packages/shared/combat/weapons'
import { groundPosition, hasClearPath } from '../../packages/shared/combat/terrain'
import { knockdownAvailableAt, recovering } from '../../packages/shared/combat/status'
import type { ArenaInput } from '../../packages/shared/combat/combat-input'
import type { Pilot } from '../../packages/shared/combat/combatant'
import { sluicePatrol, sluiceContains } from '../../packages/content/maps/sluice'
import { directionOf, facingOf } from '../../packages/shared/combat/aim'
import { easyCastPoint } from '../../packages/shared/combat/abilities'
import { activeSlot } from '../../packages/shared/combat/pilot'
import { pilotWeapons, secondaryWeapons, type SecondaryWeapon } from '../../packages/content/weapons/pilot'
import { abilityIds, coreAbilityIds, pilotAbilities, type Ability } from '../../packages/content/abilities/pilot'
import type { BotDifficulty, BotMeleeStyle, BotReport, Loot, SupplyState } from '../../packages/shared/match/ffa'
import type { ShopItem } from '../../packages/shared/match/protocol'
import { dot, flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import { seededRandom } from '../../packages/shared/match/random'
import { findRoute, type RouteStep } from './bot-navigation'

const profiles = {
  Easy: { error: 0.052, reaction: 27, burst: 21, dodge: 0.25, fuel: 24 },
  Normal: { error: 0.024, reaction: 15, burst: 32, dodge: 0.45, fuel: 13 },
  Hard: { error: 0.009, reaction: 9, burst: 48, dodge: 0.65, fuel: 8 },
}

const range = (a: Vec3, b: Vec3) => length(minus(a, b))
const torso = (position: Vec3, height: number) => plus(position, vec(0, height * 0.79))

interface Contact { id: string; seat: number; point: Vec3; height: number; first: number; seen: number; visible: boolean }

export class PilotBot {
  private readonly random: () => number
  private readonly skill: typeof profiles[BotDifficulty]
  private readonly contacts = new Map<string, Contact>()
  private route: RouteStep[] = []
  private target?: Contact
  private goal?: Vec3
  private supply?: SupplyState
  private objective?: number | string
  private attemptedPurchase = -1
  private readonly preference: readonly SecondaryWeapon[]
  private readonly abilityPreference: readonly Ability[]
  private patrol?: Vec3
  private side = 1
  private aimError = 0
  private pitchError = 0
  private boostUntil = 0
  private plannedAt = 0
  private revision = -1
  private lastPosition?: Vec3
  private recoveries = 0
  private heavyUntil = 0
  private parryAt = 0
  private seenWindup?: { id: string; at: number; tried: boolean }
  private intent = 'Patrol'

  constructor(readonly seat: number, seed: number, difficulty: BotDifficulty, private readonly meleeStyle: BotMeleeStyle = 'mixed', experimentalAbilities = false) {
    this.random = seededRandom(seed ^ Math.imul(seat + 1, 0x4e5b361d))
    this.skill = profiles[difficulty]
    const order = secondaryWeapons.map(weapon => ({ weapon, weight: this.random() }))
    this.preference = order.sort((a, b) => a.weight - b.weight).map(({ weapon }) => weapon)
    const abilities = seededRandom(seed ^ Math.imul(seat + 1, 0x27d4eb2d))
    this.abilityPreference = (experimentalAbilities ? abilityIds : coreAbilityIds).map(ability => ({ ability, weight: abilities() }))
      .sort((a, b) => a.weight - b.weight).map(({ ability }) => ability)
  }

  choosePurchase(arena: Pilot, credits: number): ShopItem | undefined {
    if (this.attemptedPurchase === arena.life.revision) return
    this.attemptedPurchase = arena.life.revision
    const current = arena.weapon.arsenal.secondary?.weapon
    const weapon = this.preference.find(weapon => pilotWeapons[weapon].price <= credits
      && (!current || this.preference.indexOf(weapon) < this.preference.indexOf(current)))
    if (weapon && !current) return { weapon }
    for (const ability of this.abilityPreference) {
      if (pilotAbilities[ability].price > credits) continue
      const slot = this.equipSlot(arena, ability)
      if (slot !== undefined) return { ability, slot }
    }
    if (weapon) return { weapon }
  }

  private equipSlot(arena: Pilot, ability: Ability) {
    const { slots } = arena.abilities
    if (slots.includes(ability)) return
    const empty = slots.indexOf(null)
    if (empty >= 0) return empty
    const scores = slots.map(item => this.abilityPreference.indexOf(item!))
    const worst = Math.max(...scores)
    if (this.abilityPreference.indexOf(ability) < worst) return scores.indexOf(worst)
  }

  command(arena: Pilot, tick: number, rivals: readonly { seat: number; arena: Pilot }[],
    pickups: readonly Loot[], supplies: readonly SupplyState[], canCollectChips: boolean): ArenaInput {
    const m = arena.movement
    const at = m.position
    const origin = torso(at, m.height)
    if (this.revision !== arena.life.revision) {
      this.contacts.clear()
      this.target = this.goal = this.patrol = undefined
      this.route = []
      this.supply = this.objective = undefined
      this.plannedAt = this.boostUntil = 0
      this.lastPosition = undefined
      this.heavyUntil = this.parryAt = 0
      this.seenWindup = undefined
      this.revision = arena.life.revision
    }
    if (tick >= this.plannedAt && !arena.vitals.dead) {
      this.plannedAt = tick + 9
      this.think(arena, tick, rivals, pickups, supplies, canCollectChips)
    }
    const node = this.route[0]
    if (node && range(at, node.position) < 1.65) this.route.shift()
    const step = this.route[0]
    const target = this.target
    const distance = target ? range(at, target.point) : Infinity
    let wish = unit(flat(minus(step?.position ?? this.goal ?? at, at)))
    const canFight = target?.visible && distance < 49
    if (canFight && (this.intent === 'Pursue' && distance < 22 || this.intent === 'Disengage')) {
      const forward = unit(flat(minus(target.point, at)))
      const side = vec(-forward.z * this.side, 0, forward.x * this.side)
      const ideal = arena.weapon.arsenal?.secondary?.weapon === 'shotgun' ? 8 : 19
      wish = unit(plus(side, scale(forward, this.intent === 'Disengage' ? -1.4 : (distance - ideal) / 11)))
      if (!hasClearPath(arena, origin, plus(origin, scale(wish, 2.2)))) wish = scale(side, -1)
    }
    if (!sluiceContains(plus(at, scale(wish, 4)))) wish = unit(scale(flat(at), -1))
    const pathBoost = step?.move === 'launch' || (step?.move === 'ramp' && step.position.y > at.y + 0.4)
    const capsule = this.supply && supplies.find(supply => supply.id === this.supply!.id)
    const capsuleCenter = capsule && plus(capsule.position, vec(0, 0.66))
    const shootSupply = capsuleCenter && range(at, capsuleCenter) < 33 && hasClearPath(arena, origin, capsuleCenter)
      && !(canFight && distance < 8)
    const fire = Boolean((shootSupply || canFight && tick - target.first >= this.skill.reaction)
      && (tick + this.seat * 13) % (this.skill.burst + 13) < this.skill.burst)
    const weapon = activeSlot(arena.weapon.arsenal!)
    const secondary = arena.weapon.arsenal?.secondary?.weapon
    const preferSecondary = secondary === 'smg' && distance < 22 || secondary === 'shotgun' && distance < 13
      || secondary === 'precision' && distance > 24 || secondary === 'launcher' && distance > 9 && distance < 34
    const enemy = canFight && rivals.find(({ arena }) => arena.id === target.id)?.arena
    const reactionReady = canFight && tick - target.first >= this.skill.reaction
    if (reactionReady && m.grounded && distance < 6 && arena.abilities.slots.includes('meteor')
      && !abilityRemaining(arena, 'meteor') && m.rocket.fuel > this.skill.fuel) {
      this.boostUntil = Math.max(this.boostUntil, tick + 26)
    }
    if (arena.abilities.mark || recovering(arena)) {
      const landing = this.safeLanding(arena, wish)
      if (landing) wish = landing
    }
    const boosting = m.rocket.fuel > this.skill.fuel && (pathBoost || tick < this.boostUntil || Boolean(arena.abilities.mark))
    const nearbyLoot = pickups.find(loot => loot.id === this.objective && loot.kind === 'ability'
      && arena.abilities.slots.every(Boolean) && range(at, loot.position) < 1.25)
    const replace = nearbyLoot?.kind === 'ability' ? this.equipSlot(arena, nearbyLoot.ability) : undefined
    const cautions = rivals.filter(({ arena: rival }) => rival !== arena && !rival.vitals.dead
      && (chargingMelee(rival) || rival.abilities.rail) && range(origin, torso(rival.movement.position, rival.movement.height)) < 24)
    for (const { arena: rival } of cautions) {
      const lane = rival.abilities.rail
      if (!lane || !hasClearPath(arena, origin, lane.from)) continue
      const offset = minus(origin, lane.from)
      const ahead = dot(offset, lane.direction)
      const side = minus(offset, scale(lane.direction, ahead))
      if (tick < lane.lockAt || tick - lane.lockAt < this.skill.reaction * 0.25
        || ahead < 0 || length(side) > 2.2) continue
      const dodge = unit(flat(side))
      wish = length(dodge) ? dodge : unit(vec(lane.direction.z, 0, -lane.direction.x))
      break
    }
    const move = replace === undefined && this.chooseAbility(arena, rivals, wish,
      reactionReady && enemy || undefined, shootSupply ? capsuleCenter : undefined)
    const railTarget = arena.abilities.rail && enemy && tick <= arena.abilities.rail.lockAt
      ? plus(torso(enemy.movement.position, enemy.movement.height),
          scale(enemy.movement.velocity, distance / pilotAbilities.rail.speed + pilotAbilities.rail.lockTime)) : undefined
    const aimAt = move && move.point ? move.point : railTarget ?? (shootSupply ? capsuleCenter
      : canFight ? torso(target.point, target.height) : undefined)
    const camera = aimAt ? arena.aim.rig.pose(m, at, arena.aim.input, arena.aim.recoil).origin : origin
    const look = aimAt ? unit(minus(aimAt, camera)) : wish
    const diveAim = move ? move.aim : undefined
    const yaw = diveAim?.yaw ?? (length(flat(look)) > 0
      ? Math.atan2(-look.x, -look.z) + (canFight ? this.aimError : 0) : arena.aim.input.yaw)
    const pitch = diveAim?.pitch ?? (aimAt
      ? Math.asin(look.y) + this.pitchError - arena.aim.recoil : pathBoost && step.move === 'launch' ? 0.3 : 0)
    if (m.rocket.plunge > 0 && enemy) {
      const adjustment = flat(minus(enemy.movement.position, arena.abilities.landing ?? m.position))
      wish = length(adjustment) > 2.5 ? unit(adjustment) : vec()
    }
    const parry = this.shouldParry(arena, enemy || undefined, tick, distance)
    const melee = this.meleeStyle !== 'off' && Boolean(reactionReady && distance < 2.1 && !chargingMelee(arena) && !parry)
    if (this.meleeStyle === 'mixed' && this.heavyUntil <= tick && !chargingMelee(arena) && !recovering(arena)
      && reactionReady && distance > 2.5 && distance < 6 && (tick + this.seat * 17) % 83 === 0) {
      this.heavyUntil = tick + 21
    }
    const heavy = !parry && tick < this.heavyUntil
    const rebound = m.rocket.plunge > 0 && Boolean(enemy) && m.rocket.fuel > this.skill.fuel
    return {
      movement: { wish, facing: facingOf(yaw), boost: boosting, jump: false, jumpHeld: rebound, crouch: false },
      aim: { yaw, pitch, ads: Boolean(shootSupply || canFight && distance > 8), shoulder: 1 },
      combat: { fire: fire && !melee && !parry && !(move && move.ability === 'rift'), reload: weapon.ammo === 0 || !fire && !canFight && weapon.ammo < 4,
        melee: heavy, meleePressed: melee, parryPressed: parry,
        abilitySlot: replace ?? (move ? arena.abilities.slots.indexOf(move.ability) : undefined),
        abilityTarget: move ? move.targetId : undefined, replaceAbility: replace !== undefined,
        switchWeapon: Boolean(secondary && preferSecondary !== (arena.weapon.arsenal!.active === 'secondary')) },
    }
  }

  private safeLanding(arena: Pilot, wish: Vec3) {
    const { position, velocity } = arena.movement
    const drift = plus(position, scale(flat(velocity), 0.4))
    if (!arena.abilities.mark && sluiceContains(drift) && groundPosition(arena, drift, 40)) return wish
    const directions = [wish, unit(scale(flat(position), -1)), vec(-wish.z, 0, wish.x), vec(wish.z, 0, -wish.x)]
    return directions.find(direction => {
      const destination = plus(position, scale(direction, 6))
      return length(direction) && sluiceContains(destination) && groundPosition(arena, destination, 40)
        && hasClearPath(arena, torso(position, arena.movement.height), torso(destination, arena.movement.height))
    })
  }

  private shouldParry(arena: Pilot, enemy: Pilot | undefined, tick: number, distance: number) {
    if (this.meleeStyle === 'off' || this.meleeStyle === 'light' || !(enemy && chargingMelee(enemy)) || distance > 8) {
      this.seenWindup = undefined
      return false
    }
    if (this.seenWindup?.id !== enemy.id) this.seenWindup = { id: enemy.id, at: tick, tried: false }
    const windup = this.seenWindup
    if (windup.tried || distance > 5.6 || tick < Math.max(this.parryAt, arena.defense.guard.readyAt, windup.at + Math.min(14, this.skill.reaction))) return false
    windup.tried = true
    this.parryAt = tick + 30
    return this.random() < this.skill.dodge
  }

  private chooseAbility(arena: Pilot, rivals: readonly { arena: Pilot }[], wish: Vec3,
    enemy?: Pilot, supply?: Vec3): { ability: Ability; point?: Vec3; targetId?: string; aim?: { yaw: number; pitch: number } } | undefined {
    const { movement: m } = arena
    if (m.rocket.plunge > 0) return
    const ready = (ability: Ability) => arena.abilities.slots.includes(ability) && !abilityRemaining(arena, ability)
    const center = torso(m.position, m.height)
    if (ready('mirror')) {
      for (const { arena: rival } of rivals) {
        if (arena === rival) continue
        for (const projectile of [...rival.abilities.projectiles, ...rival.weapon.arsenal.projectiles, ...rival.mechRockets]) {
          if (projectile.owner === arena.id) continue
          const offset = minus(center, projectile.position)
          const distance = length(offset)
          if (distance < 10 && dot(unit(offset), projectile.direction) > 0.94
            && hasClearPath(arena, center, projectile.position)) return { ability: 'mirror', point: projectile.position }
        }
      }
    }
    const target = enemy?.movement
    const targetPoint = target && torso(target.position, target.height)
    if (enemy && target && targetPoint) {
      const distance = range(center, targetPoint)
      if (ready('meteor') && !m.grounded && !m.rocket.recovery && !recovering(arena)) {
        const aim = this.meteorAim(arena, target.position)
        if (aim) return { ability: 'meteor', aim }
      }
      if (ready('kickback') && distance < 4.8) return { ability: 'kickback', point: targetPoint }
      if (ready('rift') && !m.grounded && distance < 15 && arena.vitals.value < arena.vitals.max * 0.34 && length(wish)
        && sluiceContains(plus(m.position, scale(wish, 10))) && hasClearPath(arena, center, plus(center, scale(wish, 4)))) {
        return { ability: 'rift', point: plus(center, scale(wish, 28)) }
      }
      const knockdownPoint = easyCastPoint(target.position, target.height)
      if (ready('knockdown') && range(center, knockdownPoint) < pilotAbilities.knockdown.range && arena.world.tick >= knockdownAvailableAt(enemy)
        && (target.rocket.boosting || !target.grounded || distance < 11)) {
        return { ability: 'knockdown', point: knockdownPoint, targetId: enemy.id }
      }
      if (ready('gravity') && distance < 21 && distance > 5) {
        return { ability: 'gravity', point: plus(target.position, scale(flat(target.velocity), 0.23)) }
      }
      if (ready('rail') && distance > 9) return { ability: 'rail', point: plus(targetPoint, scale(target.velocity, distance / pilotAbilities.rail.speed + pilotAbilities.rail.lockTime)) }
    }
    if (targetPoint && ready('bankShot') && range(center, targetPoint) < 18) {
      const lead = plus(scale(target!.velocity, 0.35), vec(0, range(center, targetPoint) * 0.14))
      return { ability: 'bankShot', point: plus(targetPoint, lead) }
    }
    if (!m.grounded && m.velocity.y < -3 && m.rocket.fuel < this.skill.fuel && ready('bouncePad')) {
      const ground = groundPosition(arena, m.position, 9)
      if (ground) return { ability: 'bouncePad', point: ground }
    }
    if (supply && ready('rail') && range(center, supply) < 36) return { ability: 'rail', point: supply }
  }

  private meteorAim(arena: Pilot, target: Vec3) {
    const movement = arena.movement
    const offset = minus(target, movement.position)
    const distance = length(flat(offset))
    const drop = -offset.y
    const tuning = movement.tuning.rocket
    const radius = pilotAbilities.meteor.radius
    if (drop < 1.9 || distance > drop * tuning.plungeForwardSpeed / tuning.plungeGlideDescent + radius) return
    const yaw = distance > 0.1 ? Math.atan2(-offset.x, -offset.z) : arena.aim.input.yaw
    let bestPitch: number | undefined
    let nearest = radius * 0.7
    for (const pitch of [0, -0.14, -0.29, -0.43, -0.6, -0.79, -1.15]) {
      const landing = movement.plungeLanding(directionOf(yaw, pitch))
      if (!landing) continue
      const distance = range(landing, target)
      if (distance < nearest) {
        nearest = distance
        bestPitch = pitch
      }
    }
    if (bestPitch !== undefined) return { yaw, pitch: bestPitch }
  }

  private think(arena: Pilot, tick: number, rivals: readonly { seat: number; arena: Pilot }[],
    pickups: readonly Loot[], supplies: readonly SupplyState[], canCollectChips: boolean) {
    const { position: at, height, grounded } = arena.movement
    const from = torso(at, height)
    for (const contact of this.contacts.values()) contact.visible = false
    for (const { seat, arena: enemy } of rivals) {
      if (arena === enemy) continue
      const point = enemy.movement.position
      if (enemy.vitals.dead || range(at, point) > 65 || !hasClearPath(arena, from, torso(point, enemy.movement.height))) continue
      const recent = this.contacts.get(enemy.id)
      this.contacts.set(enemy.id, { id: enemy.id, seat, point, height: enemy.movement.height, seen: tick,
        first: recent && tick - recent.seen <= 18 ? recent.first : tick, visible: true })
    }
    for (const [id, contact] of this.contacts) if (tick - contact.seen > 105) this.contacts.delete(id)
    const score = (contact: Contact) => range(at, contact.point) + (contact.visible ? 0 : 22) + (contact.id === this.target?.id ? -10 : 0)
    this.target = [...this.contacts.values()].sort((a, b) => score(a) - score(b))[0]
    this.aimError = (this.random() * 2 - 1) * this.skill.error
    this.pitchError = (this.random() * 2 - 1) * this.skill.error * 0.75
    const contact = this.target
    if (this.random() < 0.18) this.side *= -1
    if (contact && grounded && tick >= this.boostUntil && this.random() < this.skill.dodge * 0.16) {
      this.boostUntil = tick + 14
    }
    if (!this.patrol || range(at, this.patrol) < 2.5) this.patrol = sluicePatrol[Math.floor(this.random() * sluicePatrol.length)]
    const goals: { point: Vec3; score: number; intent: string; id?: number | string; supply?: SupplyState }[] = [
      { point: this.patrol, score: 7, intent: 'Patrol' },
    ]
    if (contact) {
      const retreat = contact.visible && arena.vitals.value < arena.vitals.max * 0.22
      goals.push({ point: contact.point, score: retreat ? 60 : (contact.visible ? 50 : 31) - range(at, contact.point) * 0.65,
        intent: retreat ? 'Disengage' : 'Pursue', id: contact.id })
    }
    for (const loot of pickups) {
      const dist = range(at, loot.position)
      if (dist > 27 || !hasClearPath(arena, from, loot.position)) continue
      const value = loot.kind === 'weapon' ? (arena.weapon.arsenal.secondary ? 0 : 53)
        : loot.kind === 'ability' ? (this.equipSlot(arena, loot.ability) !== undefined ? 55 : 0)
        : loot.kind === 'health' ? (arena.vitals.value < arena.vitals.max * 0.75 ? 64 : 0)
          : loot.kind === 'chip' ? (canCollectChips ? 57 : 0) : 38
      if (value) goals.push({ point: loot.position, score: value - dist * 1.1, intent: 'Collect ' + loot.kind, id: loot.id })
    }
    for (const supply of supplies) {
      const point = minus(supply.position, vec(0, supply.height))
      const dist = range(at, point)
      if (dist > 61) continue
      goals.push({ point, score: (canCollectChips ? 46 : 28) - dist * 0.48,
        intent: 'Contest capsule', id: supply.id, supply })
    }
    const utility = (goal: typeof goals[number]) => goal.score
      + (goal.id !== undefined && goal.id === this.objective ? 7 : 0)
    const goalChoice = goals.reduce((best, next) => utility(next) > utility(best) ? next : best)
    this.intent = goalChoice.intent
    this.supply = goalChoice.supply
    this.objective = goalChoice.id
    const goal = goalChoice.point
    const stuck = this.lastPosition && range(at, this.lastPosition) < 0.32 && range(at, goal) > 4 && grounded
    if (stuck) {
      this.recoveries++
      this.side *= -1
      this.boostUntil = tick + 24
    }
    this.lastPosition = at
    if ((stuck || !this.goal || range(goal, this.goal) > 3 || !this.route.length) && range(at, goal) > 2) {
      this.route = findRoute(arena, at, goal)
      if (this.route[0] && range(at, this.route[0].position) < 1.65) this.route.shift()
    }
    this.goal = goal
  }

  report(arena: Pilot): BotReport {
    return { seat: this.seat, weapon: currentWeapon(arena).name, intent: this.intent, target: this.target?.seat ?? null,
      position: arena.movement.position, goal: this.goal ?? null, route: this.route, recoveries: this.recoveries }
  }
}
