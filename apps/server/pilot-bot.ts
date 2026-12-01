import { sluicePatrol, sluiceContains } from '../../packages/content/maps/sluice'
import { facingOf } from '../../packages/shared/combat/aim'
import type { ArenaInput, CombatArena } from '../../packages/shared/combat/arena'
import { activeSlot } from '../../packages/shared/combat/pilot'
import { pilotWeapons, secondaryWeapons, type SecondaryWeapon } from '../../packages/content/weapons/pilot'
import type { BotDifficulty, BotReport, Loot, SupplyState } from '../../packages/shared/match/ffa'
import { flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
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
  private patrol?: Vec3
  private side = 1
  private aimError = 0
  private pitchError = 0
  private boostUntil = 0
  private plannedAt = 0
  private revision = -1
  private lastPosition?: Vec3
  private recoveries = 0
  private intent = 'Patrol'

  constructor(readonly seat: number, seed: number, difficulty: BotDifficulty) {
    this.random = seededRandom(seed ^ Math.imul(seat + 1, 0x4e5b361d))
    this.skill = profiles[difficulty]
    const order = secondaryWeapons.map(weapon => ({ weapon, weight: this.random() }))
    this.preference = order.sort((a, b) => a.weight - b.weight).map(({ weapon }) => weapon)
  }

  choosePurchase(current: SecondaryWeapon | undefined, credits: number, revision: number) {
    if (this.attemptedPurchase === revision) return
    this.attemptedPurchase = revision
    return this.preference.find(weapon => pilotWeapons[weapon].price <= credits
      && (!current || this.preference.indexOf(weapon) < this.preference.indexOf(current)))
  }

  command(arena: CombatArena, tick: number, rivals: readonly { seat: number; arena: CombatArena }[],
    pickups: readonly Loot[], supplies: readonly SupplyState[], canCollectChips: boolean): ArenaInput {
    const m = arena.movement
    const at = m.position
    const origin = torso(at, m.height)
    if (this.revision !== arena.revision) {
      this.contacts.clear()
      this.target = this.goal = this.patrol = undefined
      this.route = []
      this.supply = this.objective = undefined
      this.plannedAt = this.boostUntil = 0
      this.lastPosition = undefined
      this.revision = arena.revision
    }
    if (tick >= this.plannedAt && !arena.player.dead) {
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
      const ideal = arena.arsenal?.secondary?.weapon === 'shotgun' ? 8 : 19
      wish = unit(plus(side, scale(forward, this.intent === 'Disengage' ? -1.4 : (distance - ideal) / 11)))
      if (!arena.hasClearPath(origin, plus(origin, scale(wish, 2.2)))) wish = scale(side, -1)
    }
    if (!sluiceContains(plus(at, scale(wish, 4)))) wish = unit(scale(flat(at), -1))
    const pathBoost = step?.move === 'launch' || (step?.move === 'ramp' && step.position.y > at.y + 0.4)
    const boosting = m.rocket.fuel > this.skill.fuel && (pathBoost || tick < this.boostUntil)
    const capsule = this.supply && supplies.find(supply => supply.id === this.supply!.id)
    const capsuleCenter = capsule && plus(capsule.position, vec(0, 0.66))
    const shootSupply = capsuleCenter && range(at, capsuleCenter) < 33 && arena.hasClearPath(origin, capsuleCenter)
      && !(canFight && distance < 8)
    const fire = Boolean((shootSupply || canFight && tick - target.first >= this.skill.reaction)
      && (tick + this.seat * 13) % (this.skill.burst + 13) < this.skill.burst)
    const weapon = activeSlot(arena.arsenal!)
    const secondary = arena.arsenal?.secondary?.weapon
    const preferSecondary = secondary === 'smg' && distance < 22 || secondary === 'shotgun' && distance < 13
      || secondary === 'precision' && distance > 24 || secondary === 'launcher' && distance > 9 && distance < 34
    const aimAt = shootSupply ? capsuleCenter : canFight ? torso(target.point, target.height) : undefined
    const camera = aimAt ? arena.aimRig.pose(m, at, arena.aimInput, arena.recoil).origin : origin
    const look = aimAt ? unit(minus(aimAt, camera)) : wish
    const yaw = length(flat(look)) > 0 ? Math.atan2(-look.x, -look.z) + (canFight ? this.aimError : 0) : arena.aimInput.yaw
    const pitch = aimAt ? Math.asin(look.y) + this.pitchError - arena.recoil : pathBoost && step.move === 'launch' ? 0.3 : 0
    const melee = Boolean(canFight && distance < 1.85 && !arena.chargingMelee)
    return {
      movement: { wish, facing: facingOf(yaw), boost: boosting, jump: false, crouch: false },
      aim: { yaw, pitch, ads: Boolean(shootSupply || canFight && distance > 8), shoulder: 1 },
      combat: { fire: fire && !melee, reload: weapon.ammo === 0 || !fire && !canFight && weapon.ammo < 4,
        melee: false, meleePressed: melee,
        switchWeapon: Boolean(secondary && preferSecondary !== (arena.arsenal!.active === 'secondary')) },
    }
  }

  private think(arena: CombatArena, tick: number, rivals: readonly { seat: number; arena: CombatArena }[],
    pickups: readonly Loot[], supplies: readonly SupplyState[], canCollectChips: boolean) {
    const { position: at, height, grounded } = arena.movement
    const from = torso(at, height)
    for (const contact of this.contacts.values()) contact.visible = false
    for (const { seat, arena: enemy } of rivals) {
      if (arena === enemy) continue
      const point = enemy.movement.position
      if (enemy.player.dead || range(at, point) > 65 || !arena.hasClearPath(from, torso(point, enemy.movement.height))) continue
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
      const retreat = contact.visible && arena.player.value < arena.player.max * 0.22
      goals.push({ point: contact.point, score: retreat ? 60 : (contact.visible ? 50 : 31) - range(at, contact.point) * 0.65,
        intent: retreat ? 'Disengage' : 'Pursue', id: contact.id })
    }
    for (const loot of pickups) {
      const dist = range(at, loot.position)
      if (dist > 27 || !arena.hasClearPath(from, loot.position)) continue
      const value = loot.kind === 'weapon' ? (arena.arsenal.secondary ? 0 : 53)
        : loot.kind === 'health' ? (arena.player.value < arena.player.max * 0.75 ? 64 : 0)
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

  report(arena: CombatArena): BotReport {
    return { seat: this.seat, weapon: arena.weapon.name, intent: this.intent, target: this.target?.seat ?? null,
      position: arena.movement.position, goal: this.goal ?? null, route: this.route, recoveries: this.recoveries }
  }
}
