import { districtPoint, neutralShops, relicSites, vesperGenerators, vesperSeats } from '../../packages/content/maps/vesper'
import { facingOf } from '../../packages/shared/combat/aim'
import type { ArenaInput, CombatArena } from '../../packages/shared/combat/arena'
import { clamp, combatTuning, ticks } from '../../packages/shared/combat/rules'
import { EQUIPMENT_SLOTS } from '../../packages/shared/items/loadout'
import type { BotDifficulty, BotReport, Pickup } from '../../packages/shared/match/protocol'
import { dot, flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import { TICK } from '../../packages/shared/movement/tuning'
import { clearWalk, findRoute, hasFloor, type RouteStep } from './bot-navigation'

const profiles = {
  Easy: { reaction: 0.48, range: 24, error: 0.048, turn: 3.4, retreat: 0.28, burst: 0.54 },
  Normal: { reaction: 0.28, range: 32, error: 0.026, turn: 5.2, retreat: 0.36, burst: 0.8 },
  Hard: { reaction: 0.16, range: 39, error: 0.014, turn: 7, retreat: 0.46, burst: 0.94 },
}

const builds = [
  { name: 'Mobility', range: 10, aggression: 0.68, items: [
    'extra-stamina', 'momentum-rounds', 'grappling-hook', 'frictionless-soles', 'meteor-drive',
    'relay-heart', 'reinforced-armor', 'capacitor-armor', 'reactive-shield',
  ] },
  { name: 'Sustain', range: 14, aggression: 0.40, items: [
    'reinforced-armor', 'reactive-shield', 'capacitor-armor', 'repair-kit', 'blink',
    'momentum-rounds', 'relay-heart', 'extra-stamina', 'frictionless-soles',
  ] },
  { name: 'Assault', range: 8, aggression: 0.78, items: [
    'reinforced-armor', 'blink', 'momentum-rounds', 'reactive-shield', 'meteor-drive',
    'relay-heart', 'extra-stamina', 'capacitor-armor', 'frictionless-soles',
  ] },
  { name: 'Siege', range: 17, aggression: 0.88, items: [
    'extra-stamina', 'momentum-rounds', 'reactive-shield', 'repair-kit', 'relay-heart',
    'reinforced-armor', 'capacitor-armor', 'blink', 'frictionless-soles',
  ] },
]

type Intent = 'Shop' | 'Collect' | 'Patrol' | 'Hunt' | 'Siege' | 'Defend' | 'Repair' | 'Heal' | 'Retreat' | 'Safe zone'
interface Goal { kind: Intent; point: Vec3; key: string; until: number; target?: number }
interface Contact { seat: number; position: Vec3; height: number; health: number; seen: number; first: number; charging: boolean }
export interface BotFrame {
  tick: number
  elapsed: number
  protected: boolean
  radius: number | null
  shop: boolean
  patronHit: number
  ownPatron: number
  pickups: readonly Pickup[]
  rivals: readonly { seat: number; arena: CombatArena; patron: number }[]
}

const distance = (a: Vec3, b: Vec3) => length(minus(a, b))
const range = (a: Vec3, b: Vec3) => length(flat(minus(a, b)))
const chest = (p: Vec3, height: number) => plus(p, vec(0, height * 0.73))
const angle = (radians: number) => Math.atan2(Math.sin(radians), Math.cos(radians))

export function seededRandom(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let bits = Math.imul(state ^ (state >>> 15), state | 1)
    bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61)
    return ((bits ^ (bits >>> 14)) >>> 0) / 4294967296
  }
}

export class MatchBot {
  private readonly random: () => number
  private readonly build: typeof builds[number]
  private readonly skill: typeof profiles[BotDifficulty]
  private readonly contacts = new Map<number, Contact>()
  private readonly blocked = new Map<number, number>()
  private readonly ignored = new Map<string, number>()
  private goal?: Goal
  private route: RouteStep[] = []
  private revision = -1
  private recoveries = 0
  private nextPlan = 0
  private observeAt = 0
  private routeAt = 0
  private dashAt = 0
  private dashJumpAt = 0
  private slideUntil = 0
  private jumpAt = 0
  private stuckSince = 0
  private unstickUntil = 0
  private progress = Infinity
  private yaw = 0
  private pitch = 0
  private error = vec()
  private shoot = false
  private strafe = 1
  private shopAt = 0
  private repairAt = 0
  private watched: number | null = null
  private zone?: Vec3
  private footing?: Vec3

  constructor(readonly seat: number, seed: number, difficulty: BotDifficulty) {
    this.random = seededRandom(seed ^ Math.imul(seat + 1, 0x9e3779b9))
    // Spread different purchase priorities around the arena for each seed.
    this.build = builds[(seat + Math.floor(seededRandom(seed)() * builds.length)) % builds.length]
    this.skill = profiles[difficulty]
  }

  report(arena: CombatArena): BotReport {
    return {
      seat: this.seat, build: this.build.name, intent: arena.player.dead ? 'Out' : this.goal?.kind ?? 'Spawn',
      target: this.watched, position: arena.movement.position, goal: this.goal?.point ?? null,
      route: this.route.map(({ position, move }) => ({ position, move })), recoveries: this.recoveries,
    }
  }

  private observe(arena: CombatArena, frame: BotFrame) {
    const origin = chest(arena.movement.position, arena.movement.height)
    const facing = facingOf(this.yaw)
    for (const { seat, arena: rival } of frame.rivals) {
      const position = rival.movement.position
      const target = chest(position, rival.movement.height)
      const delta = minus(target, origin)
      const dist = length(delta)
      const seen = !rival.player.dead && dist < this.skill.range
        && (dist < 4 || dot(unit(flat(delta)), facing) > 0.03)
        && arena.hasClearPath(origin, target)
      const previous = this.contacts.get(seat)
      if (seen) this.contacts.set(seat, { seat, position: { ...position }, height: rival.movement.height,
        health: (rival.player.value + rival.player.shield) / rival.player.max, seen: frame.tick,
        charging: rival.chargingMelee,
        first: previous && frame.tick - previous.seen < ticks(0.45) ? previous.first : frame.tick })
      else if (previous && frame.tick - previous.seen > ticks(2.2)) this.contacts.delete(seat)
    }
    this.error = vec((this.random() - 0.5) * this.skill.error * 2, (this.random() - 0.5) * this.skill.error)
    this.shoot = this.random() < this.skill.burst
    this.observeAt = frame.tick + ticks(0.10 + this.random() * 0.07)
  }

  private pickPurchase(arena: CombatArena) {
    const { owned, catalog, wallet, slots } = arena.loadout
    for (const id of this.build.items) {
      const item = catalog.get(id)!
      if (owned.includes(id) || [...catalog.values()].some(upgrade => upgrade.upgradeFrom === id && owned.includes(upgrade.id))) continue
      if (item.upgradeFrom ? !owned.includes(item.upgradeFrom) : owned.length >= EQUIPMENT_SLOTS) continue
      if (item.activeAbility && !slots.includes(null)) continue
      const price = item.price.souls - (item.upgradeFrom ? catalog.get(item.upgradeFrom)!.price.souls : 0)
      if (wallet.souls >= price && wallet.essence >= (item.price.essence ?? 0) && wallet.relics >= (item.price.relics ?? 0)) return id
      // Save for the next core item before buying other items with the same currency.
      if (!item.price.essence && !item.price.relics && owned.length > 0) {
        if (wallet.relics >= 2 && slots.includes(null) && wallet.souls >= 500 && !owned.includes('relay-heart')) return 'relay-heart'
        return
      }
    }
  }

  private choose(arena: CombatArena, frame: BotFrame, enemy: Contact | undefined, purchase: string | undefined) {
    const { tick, radius, ownPatron } = frame
    const { position } = arena.movement
    const base = vesperSeats[this.seat]
    const hp = (arena.player.value + arena.player.shield * 0.6) / arena.player.max
    const goal = (kind: Intent, point: Vec3, key = String(kind), duration = 10, target?: number): Goal =>
      ({ kind, point, key, until: tick + ticks(duration), target })
    const healing = this.goal?.kind === 'Heal' && hp < 0.9
    const danger = enemy && tick - enemy.seen < ticks(0.45)
    const underAttack = ownPatron > 0 && frame.patronHit > 0 && tick - frame.patronHit < ticks(17)
    const repair = arena.loadout.owned.includes('repair-kit') && !arena.effects.cooldown('repair-kit')
      && ownPatron > 0 && ownPatron <= 750 && tick >= this.repairAt

    if (radius !== null) {
      if (!this.zone) this.zone = districtPoint((this.seat + 1 + Math.floor(this.random() * 7)) % 8, 0, 0, 6.3)
      if (length(flat(position)) > Math.max(7, radius - 5) || !enemy) return goal('Safe zone', this.zone)
    }
    if (ownPatron > 0 && (healing || hp < this.skill.retreat + 0.08)) {
      return goal('Heal', base.heal)
    }
    if (underAttack && !danger && range(position, base.patron) > 6) return goal('Defend', base.spawn)
    if (enemy && tick - enemy.first >= ticks(this.skill.reaction)) {
      const nearBase = range(enemy.position, base.patron) < 15 && ownPatron > 0
      const flee = hp < this.skill.retreat && enemy.health > hp + 0.22 && radius === null
      if (flee) {
        const escape = this.goal?.kind === 'Retreat' && this.goal.until > tick ? this.goal.point
          : [...vesperSeats.map(base => base.spawn), ...neutralShops].reduce((best, point) =>
            distance(point, position) + distance(best, enemy.position) * 1.35
              < distance(best, position) + distance(point, enemy.position) * 1.35 ? point : best)
        return goal('Retreat', escape, 'Retreat', 3)
      }
      if (nearBase || danger || hp > 0.62) return goal(nearBase ? 'Defend' : 'Hunt', enemy.position,
        'Rival ' + enemy.seat, 2, enemy.seat)
    }
    if (repair && !underAttack) return goal('Repair', districtPoint(this.seat, 0, 0, 65))
    if (purchase && !frame.shop) {
      const shops = ownPatron ? [base.shop, ...neutralShops] : neutralShops
      const nearest = shops.reduce((best, point) => distance(position, point) + (point === base.shop ? -6 : 0)
        < distance(position, best) + (best === base.shop ? -6 : 0) ? point : best)
      return goal('Shop', nearest)
    }

    const current = this.goal
    if (current && current.until > tick && !this.ignored.has(current.key)) {
      if (current.kind === 'Siege' && frame.rivals.some(rival => rival.seat === current.target && rival.patron > 0)) return current
      if (current.kind === 'Collect' && frame.pickups.some(pickup => pickup.id === current.key)) return current
      if (current.kind === 'Patrol' && distance(position, current.point) > 2) return current
    }
    const prefer = (list: Goal[], scores: number[], candidate: Goal, score: number) => {
      if (this.ignored.has(candidate.key)) return
      list.push(candidate)
      scores.push(score + this.random() * 8)
    }
    const candidates: Goal[] = []
    const scores: number[] = []
    for (const pickup of frame.pickups) {
      const { wallet } = arena.loadout
      const priority = pickup.currency === 'souls' ? 27 : pickup.currency === 'essence'
        ? wallet.essence < 2 ? 38 : 11 : wallet.relics < 2 && !arena.loadout.owned.includes('relay-heart') ? 61 : 16
      prefer(candidates, scores, goal('Collect', pickup.position, pickup.id, 17),
        priority - distance(position, pickup.position) * 0.55)
    }
    if (!frame.protected && radius === null) {
      for (const rival of frame.rivals) {
        if (!rival.patron) continue
        const attack = vesperSeats[rival.seat].spawn
        prefer(candidates, scores, goal('Siege', attack, 'Patron ' + rival.seat, 24, rival.seat),
          26 + this.build.aggression * 19 + (1 - rival.patron / 900) * 25
            + Math.min(18, frame.elapsed * 0.024) - distance(position, attack) * 0.48)
      }
    }
    if (candidates.length && Math.max(...scores) > 5) return candidates[scores.indexOf(Math.max(...scores))]
    const patrol = [ ...vesperGenerators.filter(node => node.currency === 'souls').map(node => node.position),
      ...relicSites.filter(site => site.y === 0) ].filter(point => distance(point, position) > 9 && distance(point, position) < 43)
    const point = patrol[Math.floor(this.random() * patrol.length)] ?? districtPoint(this.seat, 0, 0, 24)
    return goal('Patrol', point, 'Patrol', 12)
  }

  step(arena: CombatArena, frame: BotFrame, buy: (item: string) => void): ArenaInput {
    const m = arena.movement
    const { position, velocity } = m
    const { tick } = frame
    if (this.revision !== arena.revision) {
      this.revision = arena.revision
      this.contacts.clear()
      this.goal = undefined
      this.route = []
      this.footing = undefined
      this.yaw = arena.spawnYaw
      this.pitch = arena.spawnPitch
      this.nextPlan = this.observeAt = this.routeAt = this.unstickUntil = this.dashJumpAt = this.slideUntil = 0
    }
    if (tick >= this.observeAt) this.observe(arena, frame)
    const contacts = [...this.contacts.values()].filter(contact => tick - contact.seen < ticks(1.8))
    const threat = (contact: Contact) => distance(position, contact.position) + contact.health * 8
      + (tick - contact.seen) * 0.23 - (frame.ownPatron && range(vesperSeats[this.seat].patron, contact.position) < 14 ? 14 : 0)
      - (contact.seat === this.watched ? 3 : 0)
    contacts.sort((a, b) => threat(a) - threat(b))
    const enemy = contacts[0]
    const visible = enemy && tick - enemy.first >= ticks(this.skill.reaction)
      && tick - enemy.seen < ticks(0.22)
    const purchase = tick >= this.nextPlan || frame.shop ? this.pickPurchase(arena) : undefined
    if (frame.shop && purchase && tick >= this.shopAt && !visible) {
      this.shopAt = tick + ticks(0.25)
      buy(purchase)
    }

    if (tick >= this.nextPlan) {
      this.nextPlan = tick + ticks(0.27 + this.random() * 0.12)
      for (const [node, until] of this.blocked) if (until <= tick) this.blocked.delete(node)
      for (const [key, until] of this.ignored) if (until <= tick) this.ignored.delete(key)
      const goal = this.choose(arena, frame, enemy, purchase)
      const reroute = !this.goal || this.goal.key !== goal.key || distance(this.goal.point, goal.point) > 3 || tick >= this.routeAt
      if (reroute && (m.grounded || !this.route.length || frame.radius !== null && goal.kind === 'Safe zone')) {
        this.route = findRoute(arena, position, goal.point, this.blocked)
        this.goal = goal
        this.routeAt = tick + ticks(4)
        this.stuckSince = tick
        this.progress = Infinity
      }
    }

    const goal = this.goal
    const next = this.route[0]
    const special = next && (next.move === 'rail' || next.move === 'launch' || next.move === 'drop')
    if (next) {
      const reached = range(position, next.position) < (special ? 0.85 : this.route.length > 1 ? 1 : 0.65)
        && Math.abs(position.y - next.position.y) < (next.move === 'ramp' ? 0.55 : 0.85)
      const estimate = distance(position, next.position)
      if (estimate < this.progress - 0.34) {
        this.progress = estimate
        this.stuckSince = tick
      }
      if (reached) {
        this.route.shift()
        this.progress = Infinity
      } else if (m.grounded && tick - this.stuckSince > ticks(2.3) && tick >= this.unstickUntil) {
        this.recoveries++
        if (next.node >= 0) this.blocked.set(next.node, tick + ticks(12))
        else if (goal?.kind === 'Collect' || goal?.kind === 'Patrol' || goal?.kind === 'Siege')
          this.ignored.set(goal.key, tick + ticks(12))
        this.unstickUntil = tick + ticks(0.55)
        this.strafe *= -1
        this.routeAt = this.nextPlan = 0
        this.stuckSince = tick
      }
    }

    const waypoint = this.route[0]
    const moving = waypoint && range(position, waypoint.position) > 0.08
    const steer = moving ? unit(flat(minus(waypoint.position, position))) : vec()
    const traversal = waypoint && waypoint.move !== 'run'
    let wish = steer

    const siege = goal?.kind === 'Siege' && goal.target !== undefined ? vesperSeats[goal.target].patron : undefined
    const siegePoint = siege && plus(siege, vec(0, 2.35))
    const origin = chest(position, m.height)
    const attackPatron = siegePoint && goal && distance(position, goal.point) < 9
      && arena.hasClearPath(origin, siegePoint)
    const engage = visible && goal?.kind !== 'Heal' && goal?.kind !== 'Retreat'
      && !(goal?.kind === 'Safe zone' && frame.radius !== null && length(flat(position)) > frame.radius - 2)
    if (engage && !traversal && enemy && Math.abs(position.y - enemy.position.y) < 1.35) {
      const forward = unit(flat(minus(enemy.position, position)))
      const dist = range(position, enemy.position)
      const side = vec(-forward.z * this.strafe, 0, forward.x * this.strafe)
      const toward = dist > this.build.range + 2 ? 0.95 : dist < this.build.range - 3 ? -0.72 : 0
      const dodge = unit(plus(scale(side, 0.65), scale(forward, toward)))
      if (clearWalk(arena, position, plus(position, scale(dodge, 1.55)))) wish = dodge
      else this.strafe *= -1
      if (dist < 2.5 && dot(flat(velocity), forward) > 3) wish = scale(forward, -1)
    } else if (attackPatron && !traversal) wish = vec()

    let dash = false
    let jump = false
    let crouch = waypoint?.move === 'rail'
    const speed = length(flat(velocity))
    const plannedJump = this.dashJumpAt === tick
    if (m.grounded) this.footing = position
    if (tick < this.unstickUntil && waypoint?.move !== 'rail') {
      const side = vec(steer.z * this.strafe, 0, -steer.x * this.strafe)
      wish = unit(plus(scale(side, 0.65), steer))
      jump = tick >= this.jumpAt && (m.grounded || velocity.y < 0)
    } else if (!traversal && m.grounded && tick >= this.dashAt && m.stamina >= 1
      && (engage || (waypoint && range(position, waypoint.position) > 12))
      && length(wish) > 0.8 && clearWalk(arena, position, plus(position, scale(wish, engage ? 6.3 : 10)))) {
      dash = true
      this.dashAt = tick + ticks(1.5 + this.random())
      if (!engage && waypoint && range(position, waypoint.position) > 19 && m.stamina >= 2
        && this.random() < 0.4 && clearWalk(arena, position, plus(position, scale(wish, 15)))) {
        this.dashJumpAt = tick + ticks(0.17)
      } else this.slideUntil = tick + ticks(0.28)
    }
    if (!traversal && this.footing && m.mode !== 'Dash' && m.mode !== 'Launch' && m.mode !== 'Grind'
      && !hasFloor(arena, plus(position, scale(m.grounded ? wish : unit(flat(velocity)), 0.5 + speed * 0.16)))) {
      // Brake at unsupported edges. If already in the air, steer back toward the last surface.
      const recovery = m.grounded ? scale(unit(flat(velocity)), -1) : unit(flat(minus(this.footing, position)))
      if (m.grounded || position.y < this.footing.y + 0.8) {
        wish = recovery
        dash = false
        if (!m.grounded && position.y > this.footing.y - 0.45 && m.stamina && speed > 4 && tick >= this.dashAt) {
          dash = true
          this.dashAt = tick + ticks(1.5)
        }
      }
    }
    if (plannedJump) jump = true
    if (jump) this.jumpAt = tick + ticks(0.27)
    if (!traversal && tick < this.slideUntil) crouch = true
    if (m.mode === 'Launch' && waypoint?.move === 'launch') {
      if (position.y < waypoint.position.y - 0.1 && velocity.y > 0) wish = vec()
      else if (range(position, waypoint.position) < 1.4) wish = unit(scale(flat(velocity), -1))
    }

    const abilities: number[] = []
    const escape = goal?.kind === 'Heal' || goal?.kind === 'Retreat'
    let target = visible && enemy ? chest(enemy.position, enemy.height) : attackPatron ? siegePoint : undefined
    if (target && escape) target = undefined
    if (!target) {
      // Look into the route, then scan during stops. Recent contacts can draw attention.
      target = enemy && !escape ? chest(enemy.position, enemy.height)
        : moving ? plus(waypoint.position, vec(0, m.height * 0.73))
          : plus(origin, scale(facingOf(this.yaw + (this.strafe * 1.8)), 10))
    }
    arena.loadout.slots.forEach((id, slot) => {
      if (!id || arena.effects.cooldown(id)) return
      const dist = enemy ? distance(position, enemy.position) : Infinity
      const canBlink = escape && !traversal && waypoint && range(position, waypoint.position) > 9
        && clearWalk(arena, position, plus(position, scale(wish, 8)))
        && dot(facingOf(this.yaw), wish) > 0.96
      if ((id === 'blink' && canBlink)
        || (id === 'meteor-drive' && visible && !m.grounded && dist < 4.4 && position.y > enemy!.position.y + 1.1)
        || (id === 'relay-heart' && visible && (arena.player.value < arena.player.max * 0.78 || m.stamina < 1))) abilities.push(slot)
      if (id === 'repair-kit' && goal?.kind === 'Repair' && distance(position, vesperSeats[this.seat].patron) < 3.65
        && !visible && tick >= this.repairAt) {
        abilities.push(slot)
        this.repairAt = tick + ticks(10)
      }
      if (id === 'grappling-hook' && waypoint?.move === 'ramp' && !visible && !m.grounded
        && waypoint.position.y > position.y + 1.5 && distance(position, waypoint.position) > 5
        && dot(facingOf(this.yaw), steer) > 0.92 && tick >= this.jumpAt) {
        // Aim at the lip of the destination and let the regular surface cast validate the grapple.
        target = plus(waypoint.position, vec(0, -0.16))
        abilities.push(slot)
        this.jumpAt = tick + ticks(0.6)
      }
    })

    const ads = Boolean((visible && !escape) || attackPatron)
    const aimFrom = ads ? arena.aimRig.pose(m, position, arena.aimInput, arena.recoil).origin : origin
    const delta = minus(target, aimFrom)
    const aimYaw = Math.atan2(-delta.x, -delta.z)
    const aimPitch = Math.atan2(delta.y, length(flat(delta))) - (ads ? arena.recoil * 0.65 : 0)
    const maxTurn = this.skill.turn * TICK
    this.yaw += clamp(angle(aimYaw + (ads ? this.error.x : 0) - this.yaw), -maxTurn, maxTurn)
    this.pitch += clamp(aimPitch + (ads ? this.error.y : 0) - this.pitch, -maxTurn, maxTurn)
    const onTarget = Math.abs(angle(aimYaw - this.yaw)) < 0.09 && Math.abs(aimPitch - this.pitch) < 0.09
    const melee = Boolean(engage && enemy && distance(position, enemy.position) < 2.15 && onTarget)
    this.watched = visible && enemy ? enemy.seat : goal?.target ?? null
    return {
      aim: { yaw: this.yaw, pitch: this.pitch, ads, shoulder: 1 },
      movement: { wish, facing: facingOf(this.yaw), jump, jumpHeld: tick < this.unstickUntil, dash, crouch: Boolean(crouch) },
      combat: {
        fire: Boolean(!escape && onTarget && (attackPatron || (visible && this.shoot))),
        reload: arena.ammo === 0 || (!visible && !attackPatron && arena.ammo < combatTuning.magazine * 0.6),
        melee: false, meleePressed: melee && tick % ticks(0.57) === this.seat,
        parry: Boolean(melee && enemy?.charging && this.shoot && tick - enemy.first > ticks(this.skill.reaction + 0.12)),
        abilities,
      },
    }
  }
}
