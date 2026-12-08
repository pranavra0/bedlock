import { flightViews } from '../combat/projectiles'
import { warnedSpan } from '../combat/fracture'
import { aimPose, facingOf } from '../combat/aim'
import { isDead, ticks } from '../combat/rules'
import { chargingMelee, currentWeapon, showingHeavyWindup } from '../combat/weapons'
import { parryTuning } from '../../content/combat/pilot'
import { groundPosition, hasClearPath } from '../physics/stage'
import { recovering } from '../combat/reaction'
import type { ArenaInput } from '../combat/combat-input'
import type { Pilot } from '../combat/combatant'
import { sluicePatrol, sluiceContains } from '../../content/maps/sluice'
import { swordTuning } from '../../content/weapons/pilot'
import { baseModule, droneModules } from '../../content/drone/modules'
import { droneOf } from '../combat/drone'
import type { BotDifficulty, BotMeleeStyle, BotReport, Loot, SupplyState } from './ffa'
import { dot, flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { seededRandom } from './random'
import { liftDeck } from '../../content/maps/lift'
import { findRoute, routeTopology, type RouteStep } from './navigation'

const profiles = {
  Easy: { error: 0.052, reaction: 27, burst: 21, dodge: 0.25, fuel: 24 },
  Normal: { error: 0.024, reaction: 15, burst: 32, dodge: 0.45, fuel: 13 },
  Hard: { error: 0.009, reaction: 9, burst: 48, dodge: 0.65, fuel: 8 },
}

const range = (a: Vec3, b: Vec3) => length(minus(a, b))
const torso = (position: Vec3, height: number) => plus(position, vec(0, height * 0.79))

interface Contact { id: string; seat: number; point: Vec3; height: number; first: number; seen: number; visible: boolean }

export interface BotBrain {
  readonly seat: number
  readonly random: () => number
  readonly skill: typeof profiles[BotDifficulty]
  readonly meleeStyle: BotMeleeStyle
  readonly contacts: Map<string, Contact>
  route: RouteStep[]
  target?: Contact
  goal?: Vec3
  supply?: SupplyState
  objective?: number | string
  patrol?: Vec3
  side: number
  aimError: number
  pitchError: number
  boostUntil: number
  boostHeld?: boolean
  topology?: number
  plannedAt: number
  revision: number
  lastPosition?: Vec3
  recoveries: number
  heavyUntil: number
  parryAt: number
  seenWindup?: { id: string; at: number; tried: boolean }
  /** When the bot last sent its drone out. */
  deployedAt: number
  intent: string
}

export function createBot(seat: number, seed: number, difficulty: BotDifficulty, meleeStyle: BotMeleeStyle = 'mixed'): BotBrain {
  const random = seededRandom(seed ^ Math.imul(seat + 1, 0x4e5b361d))
  return {
    seat, random, skill: profiles[difficulty], meleeStyle, contacts: new Map(),
    route: [], side: 1, aimError: 0, pitchError: 0, boostUntil: 0,
    plannedAt: 0, revision: -1, recoveries: 0, heavyUntil: 0, parryAt: 0, deployedAt: 0, intent: 'Patrol',
  }
}

/** Chip and Lift context for a bot's goals. */
export interface SalvageSense {
  carried: number
  cap: number
  carriedBy(id: string): number
  /** The announced or landed Lift. */
  lift?: { pad: Vec3; landed: boolean; closesIn: number }
}

const noSalvage: SalvageSense = { carried: 0, cap: 0, carriedBy: () => 0 }

export function botCommand(bot: BotBrain, arena: Pilot, tick: number, rivals: readonly (Pilot & { seat: number })[], pickups: readonly Loot[], supplies: readonly SupplyState[], salvage: SalvageSense = noSalvage): ArenaInput {
  const m = arena.movement
  const at = m.position
  const origin = torso(at, m.height)
  const drone = droneOf(arena)
  const module = drone?.module ?? baseModule
  if (bot.revision !== arena.life.revision) {
    bot.contacts.clear()
    bot.target = bot.goal = bot.patrol = undefined
    bot.route = []
    bot.supply = bot.objective = undefined
    bot.plannedAt = bot.boostUntil = 0
    bot.boostHeld = false
    bot.lastPosition = undefined
    bot.heavyUntil = bot.parryAt = 0
    bot.seenWindup = undefined
    bot.revision = arena.life.revision
  }
  const topology = routeTopology(arena)
  if (bot.topology !== topology) {
    bot.topology = topology
    bot.goal = bot.patrol = undefined
    bot.route = []
    bot.plannedAt = 0
  }
  if (tick >= bot.plannedAt && !isDead(arena.vitals)) {
    bot.plannedAt = tick + 9
    planBot(bot, arena, tick, rivals, pickups, supplies, salvage)
  }
  const node = bot.route[0]
  if (node && range(at, node.position) < 1.65) bot.route.shift()
  const step = bot.route[0]
  const target = bot.target
  const distance = target ? range(at, target.point) : Infinity
  let wish = unit(flat(minus(step?.position ?? bot.goal ?? at, at)))
  const canFight = target?.visible && distance < 49
  if (canFight && (bot.intent === 'Pursue' && distance < 22 || bot.intent === 'Disengage')) {
    const forward = unit(flat(minus(target.point, at)))
    const side = vec(-forward.z * bot.side, 0, forward.x * bot.side)
    const ideal = module === 'scatter' ? 8 : 19
    wish = unit(plus(side, scale(forward, bot.intent === 'Disengage' ? -1.4 : (distance - ideal) / 11)))
    if (!hasClearPath(arena.world.terrain, origin, plus(origin, scale(wish, 2.2)))) wish = scale(side, -1)
  }
  if (!sluiceContains(plus(at, scale(wish, 4)))) wish = unit(scale(flat(at), -1))
  const pathBoost = step?.move === 'launch' || (step?.move === 'ramp' && step.position.y > at.y + 0.4)
  const capsule = bot.supply && supplies.find(supply => supply.id === bot.supply!.id)
  const capsuleCenter = capsule && plus(capsule.position, vec(0, 0.66))
  const shootSupply = capsuleCenter && range(at, capsuleCenter) < 33 && hasClearPath(arena.world.terrain, origin, capsuleCenter)
    && !(canFight && distance < 8)
  const fire = Boolean((shootSupply || canFight && tick - target.first >= bot.skill.reaction)
    && (tick + bot.seat * 13) % (bot.skill.burst + 13) < bot.skill.burst)
  const enemy = canFight && rivals.find(arena => arena.id === target.id)
  const reactionReady = canFight && tick - target.first >= bot.skill.reaction
  if (recovering(arena)) {
    const landing = safeLanding(arena, wish)
    if (landing) wish = landing
  }
  const highPursuit = Boolean(canFight && target.point.y > at.y + 3.6 && distance < 49 && bot.intent === 'Pursue')
  let boosting = m.rocket.fuel > bot.skill.fuel && (pathBoost || highPursuit || tick < bot.boostUntil)
  const deploy = chooseDeploy(bot, arena, tick, rivals, reactionReady && enemy || undefined)
  const aimAt = deploy?.point ?? (shootSupply ? capsuleCenter : canFight ? torso(target.point, target.height) : undefined)
  const camera = aimAt ? aimPose(arena.look.aimRig, m, at, arena.look.aim, arena.look.recoil).origin : origin
  const look = aimAt ? unit(minus(aimAt, camera)) : wish
  const yaw = length(flat(look)) > 0
    ? Math.atan2(-look.x, -look.z) + (canFight ? bot.aimError : 0) : arena.look.aim.yaw
  const pitch = highPursuit && !deploy ? Math.max(0.35, Math.asin(look.y)) : aimAt
    ? Math.asin(look.y) + bot.pitchError - arena.look.recoil : pathBoost && step.move === 'launch' ? 0.3 : 0
  const warning = warnedSpan(arena.world, at)
  if (warning) {
    wish = vec(0, 0, at.z < warning.bounds.z ? -1 : 1)
    boosting = m.rocket.fuel > 2
  }
  const parry = shouldParry(bot, arena, enemy || undefined, tick, distance)
  // Close targets get a light. Now and then a bot lunges a target a few meters out.
  const lunge = distance > 3.6 && distance < 6.5 && (tick + bot.seat * 11) % 41 === 0
  const melee = bot.meleeStyle !== 'off' && Boolean(reactionReady && (distance < 2.6 || lunge) && !chargingMelee(arena) && !parry)
  if (bot.meleeStyle === 'mixed' && bot.heavyUntil <= tick && !chargingMelee(arena) && !recovering(arena)
    && reactionReady && distance > 2.5 && distance < 6 && (tick + bot.seat * 17) % 83 === 0) {
    bot.heavyUntil = tick + ticks(swordTuning.heavyWindup) + 1
  }
  const heavy = !parry && tick < bot.heavyUntil
  const rebound = m.rocket.plunge > 0 && Boolean(enemy) && m.rocket.fuel > bot.skill.fuel
  const boostPressed = boosting && !bot.boostHeld
  bot.boostHeld = boosting
  return {
    movement: { wish, facing: facingOf(yaw), boost: boosting, boostPressed, jump: false, jumpHeld: rebound, crouch: false },
    aim: { yaw, pitch, ads: Boolean(shootSupply || canFight && distance > 8), shoulder: 1 },
    combat: { fire: fire && !melee && !parry, melee: heavy, meleePressed: melee, parryPressed: parry,
      deployPressed: Boolean(deploy) },
  }
}

function safeLanding(arena: Pilot, wish: Vec3) {
  const { position, velocity } = arena.movement
  const drift = plus(position, scale(flat(velocity), 0.4))
  if (sluiceContains(drift) && groundPosition(arena.world.terrain, drift, 40)) return wish
  const directions = [wish, unit(scale(flat(position), -1)), vec(-wish.z, 0, wish.x), vec(wish.z, 0, -wish.x)]
  return directions.find(direction => {
    const destination = plus(position, scale(direction, 6))
    return length(direction) && sluiceContains(destination) && groundPosition(arena.world.terrain, destination, 40)
      && hasClearPath(arena.world.terrain, torso(position, arena.movement.height), torso(destination, arena.movement.height))
  })
}

function shouldParry(bot: BotBrain, arena: Pilot, enemy: Pilot | undefined, tick: number, distance: number) {
  if (bot.meleeStyle === 'off' || bot.meleeStyle === 'light' || !(enemy && showingHeavyWindup(enemy)) || distance > 8) {
    bot.seenWindup = undefined
    return false
  }
  if (bot.seenWindup?.id !== enemy.id) bot.seenWindup = { id: enemy.id, at: tick, tried: false }
  const windup = bot.seenWindup
  const parryWindow = enemy.swordControl.meleeSince + ticks(swordTuning.heavyWindup - parryTuning.active * 0.55)
  if (windup.tried || distance > 5.6 || tick < Math.max(bot.parryAt, arena.defense.guard.readyAt, arena.defense.attackLockUntil,
    windup.at + Math.min(14, bot.skill.reaction), parryWindow)) return false
  windup.tried = true
  bot.parryAt = tick + 30
  return bot.random() < bot.skill.dodge
}

/**
 * Sends the drone out when its deployed form suits the moment, and recalls it after a while.
 * The point is where to aim on the deploy tick.
 */
function chooseDeploy(bot: BotBrain, arena: Pilot, tick: number, rivals: readonly Pilot[], enemy?: Pilot): { point?: Vec3 } | undefined {
  const drone = droneOf(arena)
  const m = arena.movement
  if (!drone || m.rocket.plunge > 0) return
  if (drone.phase === 'deploying' || drone.phase === 'deployed') {
    const away = range(drone.pose.position, m.position)
    return tick - bot.deployedAt > 60 * (5 + bot.seat % 3) || away > 26 ? {} : undefined
  }
  if (drone.phase !== 'docked' || tick - bot.deployedAt < 240) return
  const center = torso(m.position, m.height)
  const form = droneModules[drone.module].deployed.kind
  if (form === 'mirror') {
    for (const projectile of flightViews(arena.world)) {
      if (projectile.owner === arena.id || !rivals.some(rival => rival.id === projectile.origin)) continue
      const offset = minus(center, projectile.position)
      if (length(offset) < 14 && dot(unit(offset), projectile.direction) > 0.9
        && hasClearPath(arena.world.terrain, center, projectile.position)) return deployed(projectile.position)
    }
    return
  }
  if (form === 'pad' && !m.grounded && m.velocity.y < -3 && m.rocket.fuel < bot.skill.fuel) {
    const ground = groundPosition(arena.world.terrain, m.position, 9)
    return ground ? deployed(ground) : undefined
  }
  if (!enemy) return
  const target = torso(enemy.movement.position, enemy.movement.height)
  const distance = range(center, target)
  if (form === 'field' && distance > 5 && distance < 21) return deployed(plus(target, vec(0, 1.5)))
  if (form === 'ball' && distance > 6 && distance < 25) return deployed(target)
  if (form === 'tripwire' && distance > 9 && distance < 30) return deployed(plus(center, scale(unit(minus(target, center)), 4)))
  if (form === 'mine' && distance < 9) return deployed(plus(center, scale(unit(minus(target, center)), 2.5)))
  if (form === 'sentry' && distance > 8 && distance < 22 && (tick + bot.seat * 29) % 300 === 0) return deployed(plus(center, vec(0, 2.5)))

  function deployed(point: Vec3) {
    bot.deployedAt = tick
    return { point }
  }
}

function planBot(bot: BotBrain, arena: Pilot, tick: number, rivals: readonly (Pilot & { seat: number })[], pickups: readonly Loot[], supplies: readonly SupplyState[], salvage: SalvageSense) {
  const canCollectChips = salvage.carried < salvage.cap
  const { position: at, height, grounded } = arena.movement
  const from = torso(at, height)
  for (const contact of bot.contacts.values()) contact.visible = false
  for (const enemy of rivals) {
    if (arena === enemy) continue
    const point = enemy.movement.position
    if (isDead(enemy.vitals) || range(at, point) > 65 || !hasClearPath(arena.world.terrain, from, torso(point, enemy.movement.height))) continue
    const recent = bot.contacts.get(enemy.id)
    bot.contacts.set(enemy.id, { id: enemy.id, seat: enemy.seat, point, height: enemy.movement.height, seen: tick,
      first: recent && tick - recent.seen <= 18 ? recent.first : tick, visible: true })
  }
  for (const [id, contact] of bot.contacts) if (tick - contact.seen > 105) bot.contacts.delete(id)
  // Big carriers draw fire from further away.
  const score = (contact: Contact) => range(at, contact.point) + (contact.visible ? 0 : 22) + (contact.id === bot.target?.id ? -10 : 0)
    - Math.min(20, salvage.carriedBy(contact.id) * 0.8)
  bot.target = [...bot.contacts.values()].sort((a, b) => score(a) - score(b))[0]
  bot.aimError = (bot.random() * 2 - 1) * bot.skill.error
  bot.pitchError = (bot.random() * 2 - 1) * bot.skill.error * 0.75
  const contact = bot.target
  if (bot.random() < 0.18) bot.side *= -1
  if (contact && grounded && tick >= bot.boostUntil && bot.random() < bot.skill.dodge * 0.16) {
    bot.boostUntil = tick + 14
  }
  if (!bot.patrol || range(at, bot.patrol) < 2.5) bot.patrol = sluicePatrol[Math.floor(bot.random() * sluicePatrol.length)]
  const goals: { point: Vec3; score: number; intent: string; id?: number | string; supply?: SupplyState }[] = [
    { point: bot.patrol, score: 7, intent: 'Patrol' },
  ]
  if (contact) {
    const retreat = contact.visible && arena.vitals.value < arena.vitals.max * 0.22
    goals.push({ point: contact.point, score: retreat ? 60 : (contact.visible ? 50 : 31) - range(at, contact.point) * 0.65,
      intent: retreat ? 'Disengage' : 'Pursue', id: contact.id })
  }
  for (const loot of pickups) {
    const dist = range(at, loot.position)
    if (dist > 27 || !hasClearPath(arena.world.terrain, from, loot.position)) continue
    const value = loot.kind === 'module' ? (droneOf(arena)?.module === baseModule ? 55 : 20) : canCollectChips ? 57 : 0
    if (value) goals.push({ point: loot.position, score: value - dist * 1.1, intent: 'Collect ' + loot.kind, id: loot.id })
  }
  for (const supply of supplies) {
    const point = minus(supply.position, vec(0, supply.height))
    const dist = range(at, point)
    if (dist > 75) continue
    goals.push({ point, score: (canCollectChips ? 46 : 28) - dist * 0.48,
      intent: 'Contest capsule', id: supply.id, supply })
  }
  const lift = salvage.lift
  if (lift && salvage.carried) {
    // Head for the pad once the beacon lights, and stay on the deck while there is time to bank.
    const deck = vec(lift.pad.x, lift.pad.y + liftDeck.height, lift.pad.z)
    const dist = range(at, deck)
    const greed = 4 + bot.seat % 3 * 4
    const worth = lift.landed ? 34 + salvage.carried * 2.2 : salvage.carried >= greed ? 18 + salvage.carried * 1.4 : 0
    const reachable = lift.landed ? lift.closesIn > dist * 3 : true
    if (worth && reachable) goals.push({ point: deck, score: worth - dist * (lift.landed ? 0.3 : 0.4),
      intent: lift.landed ? 'Bank' : 'Approach lift', id: 'lift' })
  }
  const utility = (goal: typeof goals[number]) => goal.score
    + (goal.id !== undefined && goal.id === bot.objective ? 7 : 0)
  const goalChoice = goals.reduce((best, next) => utility(next) > utility(best) ? next : best)
  bot.intent = goalChoice.intent
  bot.supply = goalChoice.supply
  bot.objective = goalChoice.id
  const goal = goalChoice.point
  const stuck = bot.lastPosition && range(at, bot.lastPosition) < 0.32 && range(at, goal) > 4 && grounded
  if (stuck) {
    bot.recoveries++
    bot.side *= -1
    bot.boostUntil = tick + 24
  }
  bot.lastPosition = at
  if ((stuck || !bot.goal || range(goal, bot.goal) > 3 || !bot.route.length) && range(at, goal) > 2) {
    bot.route = findRoute(arena, at, goal)
    if (bot.route[0] && range(at, bot.route[0].position) < 1.65) bot.route.shift()
  }
  bot.goal = goal
}

export function botReport(bot: BotBrain, arena: Pilot): BotReport {
  return { seat: bot.seat, weapon: currentWeapon(arena).name, intent: bot.intent, target: bot.target?.seat ?? null,
    position: arena.movement.position, goal: bot.goal ?? null, route: bot.route, recoveries: bot.recoveries }
}
