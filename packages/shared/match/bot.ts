import { chargeOf, markOf } from '../combat/effects'
import { flightViews } from '../combat/projectiles'
import { warnedSpan } from '../combat/fracture'
import { meteorContains, meteorOrigin, meteorPlan } from '../combat/meteor'
import { aimPose, chestPoint, directionOf, facingOf, validateAim } from '../combat/aim'
import { isDead, ticks } from '../combat/rules'
import { abilityRemaining, solveCast } from '../combat/casting'
import { chargingMelee, currentWeapon, showingHeavyWindup } from '../combat/weapons'
import { parryTuning } from '../combat/recovery'
import { groundPosition, hasClearPath } from '../physics/stage'
import { knockdownAvailableAt, recovering } from '../combat/reaction'
import type { ArenaInput } from '../combat/combat-input'
import type { Pilot } from '../combat/combatant'
import { sluicePatrol, sluiceContains } from '../../content/maps/sluice'
import { easyCastPoint } from '../combat/abilities'
import { activeSlot } from '../combat/pilot'
import { pilotWeapons, secondaryWeapons, swordTuning, type SecondaryWeapon } from '../../content/weapons/pilot'
import { abilityIds, coreAbilityIds, pilotAbilities, type EquippableAbility } from '../../content/abilities/pilot'
import type { BotDifficulty, BotMeleeStyle, BotReport, Loot, SupplyState } from './ffa'
import type { ShopItem } from './protocol'
import { dot, flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { seededRandom } from './random'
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
  readonly preference: readonly SecondaryWeapon[]
  readonly abilityPreference: readonly EquippableAbility[]
  route: RouteStep[]
  target?: Contact
  goal?: Vec3
  supply?: SupplyState
  objective?: number | string
  attemptedPurchase: number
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
  intent: string
}

export function createBot(seat: number, seed: number, difficulty: BotDifficulty, meleeStyle: BotMeleeStyle = 'mixed', experimental = false): BotBrain {
  const random = seededRandom(seed ^ Math.imul(seat + 1, 0x4e5b361d))
  const abilities = seededRandom(seed ^ Math.imul(seat + 1, 0x27d4eb2d))
  return {
    seat, random, skill: profiles[difficulty], meleeStyle, contacts: new Map(),
    preference: secondaryWeapons.map(weapon => ({ weapon, weight: random() })).sort((a, b) => a.weight - b.weight).map(({ weapon }) => weapon),
    abilityPreference: (experimental ? abilityIds : coreAbilityIds).map(ability => ({ ability, weight: abilities() }))
      .sort((a, b) => a.weight - b.weight).map(({ ability }) => ability),
    route: [], attemptedPurchase: -1, side: 1, aimError: 0, pitchError: 0, boostUntil: 0,
    plannedAt: 0, revision: -1, recoveries: 0, heavyUntil: 0, parryAt: 0, intent: 'Patrol',
  }
}

export function choosePurchase(bot: BotBrain, arena: Pilot, credits: number): ShopItem | undefined {
  if (bot.attemptedPurchase === arena.life.revision) return
  bot.attemptedPurchase = arena.life.revision
  const current = arena.weaponControl.arsenal.secondary?.weapon
  const weapon = bot.preference.find(weapon => pilotWeapons[weapon].price <= credits
    && (!current || bot.preference.indexOf(weapon) < bot.preference.indexOf(current)))
  if (weapon && !current) return { weapon }
  for (const ability of bot.abilityPreference) {
    if (pilotAbilities[ability].price > credits) continue
    const slot = equipSlot(bot, arena, ability)
    if (slot !== undefined) return { ability, slot }
  }
  if (weapon) return { weapon }
}

function equipSlot(bot: BotBrain, arena: Pilot, ability: EquippableAbility) {
  const { slots } = arena.abilities
  if (slots.includes(ability)) return
  const empty = slots.indexOf(null)
  if (empty >= 0) return empty
  const scores = slots.map(item => bot.abilityPreference.indexOf(item!))
  const worst = Math.max(...scores)
  if (bot.abilityPreference.indexOf(ability) < worst) return scores.indexOf(worst)
}

export function botCommand(bot: BotBrain, arena: Pilot, tick: number, rivals: readonly (Pilot & { seat: number })[], pickups: readonly Loot[], supplies: readonly SupplyState[], canCollectChips: boolean): ArenaInput {
  const m = arena.movement
  const at = m.position
  const origin = torso(at, m.height)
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
    planBot(bot, arena, tick, rivals, pickups, supplies, canCollectChips)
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
    const ideal = arena.weaponControl.arsenal?.secondary?.weapon === 'shotgun' ? 8 : 19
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
  const weapon = activeSlot(arena.weaponControl.arsenal!)
  const secondary = arena.weaponControl.arsenal?.secondary?.weapon
  const preferSecondary = secondary === 'smg' && distance < 22 || secondary === 'shotgun' && distance < 13
    || secondary === 'precision' && distance > 24 || secondary === 'launcher' && distance > 9 && distance < 34
  const enemy = canFight && rivals.find(arena => arena.id === target.id)
  const reactionReady = canFight && tick - target.first >= bot.skill.reaction
  if (reactionReady && m.grounded && distance < 6 && arena.abilities.slots.includes('meteor')
    && !abilityRemaining(arena, 'meteor') && m.rocket.fuel > bot.skill.fuel) {
    bot.boostUntil = Math.max(bot.boostUntil, tick + 26)
  }
  if (markOf(arena) || recovering(arena)) {
    const landing = safeLanding(arena, wish)
    if (landing) wish = landing
  }
  const highPursuit = Boolean(canFight && target.point.y > at.y + 3.6 && distance < 49 && bot.intent === 'Pursue')
  let boosting = m.rocket.fuel > bot.skill.fuel && (pathBoost || highPursuit || tick < bot.boostUntil || Boolean(markOf(arena)))
  const nearbyLoot = pickups.find(loot => loot.id === bot.objective && loot.kind === 'ability'
    && arena.abilities.slots.every(Boolean) && range(at, loot.position) < 1.25)
  const replace = nearbyLoot?.kind === 'ability' ? equipSlot(bot, arena, nearbyLoot.ability) : undefined
  const cautions = rivals.filter(rival => rival !== arena && !isDead(rival.vitals)
    && (chargingMelee(rival) || chargeOf(rival)) && range(origin, torso(rival.movement.position, rival.movement.height)) < 24)
  for (const rival of cautions) {
    const lane = chargeOf(rival)
    if (!lane || !hasClearPath(arena.world.terrain, origin, lane.from)) continue
    const offset = minus(origin, lane.from)
    const ahead = dot(offset, lane.direction)
    const side = minus(offset, scale(lane.direction, ahead))
    if (tick < lane.lockAt || tick - lane.lockAt < bot.skill.reaction * 0.25
      || ahead < 0 || length(side) > 2.2) continue
    const dodge = unit(flat(side))
    wish = length(dodge) ? dodge : unit(vec(lane.direction.z, 0, -lane.direction.x))
    break
  }
  const move = replace === undefined && chooseAbility(bot, arena, rivals, wish, reactionReady && enemy || undefined, shootSupply ? capsuleCenter : undefined)
  const charged = chargeOf(arena)
  const railTarget = charged && enemy && tick <= charged.lockAt
    ? plus(torso(enemy.movement.position, enemy.movement.height),
        scale(enemy.movement.velocity, distance / pilotAbilities.rail.speed + pilotAbilities.rail.lockTime)) : undefined
  const aimAt = move && move.point ? move.point : railTarget ?? (shootSupply ? capsuleCenter
    : canFight ? torso(target.point, target.height) : undefined)
  const camera = aimAt ? aimPose(arena.look.aimRig, m, at, arena.look.aim, arena.look.recoil).origin : origin
  const look = aimAt ? unit(minus(aimAt, camera)) : wish
  const castAim = m.rocket.plunge > 0 && enemy ? meteorLook(arena, enemy.movement.position, arena.look.aim.ads)
    : move ? move.aim : undefined
  const yaw = castAim?.yaw ?? (length(flat(look)) > 0
    ? Math.atan2(-look.x, -look.z) + (canFight ? bot.aimError : 0) : arena.look.aim.yaw)
  const pitch = castAim?.pitch ?? (highPursuit && !move ? Math.max(0.35, Math.asin(look.y)) : aimAt
    ? Math.asin(look.y) + bot.pitchError - arena.look.recoil : pathBoost && step.move === 'launch' ? 0.3 : 0)
  const warning = warnedSpan(arena.world, at)
  if (warning) {
    wish = vec(0, 0, at.z < warning.bounds.z ? -1 : 1)
    boosting = m.rocket.fuel > 2
  }
  const parry = shouldParry(bot, arena, enemy || undefined, tick, distance)
  const melee = bot.meleeStyle !== 'off' && Boolean(reactionReady && distance < 2.1 && !chargingMelee(arena) && !parry)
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
    combat: { fire: fire && !melee && !parry && !(move && move.ability === 'rift'), reload: weapon.ammo === 0 || !fire && !canFight && weapon.ammo < 4,
      melee: heavy, meleePressed: melee, parryPressed: parry,
      abilitySlot: replace ?? (move ? arena.abilities.slots.indexOf(move.ability) : undefined),
      abilityTarget: move ? move.targetId : undefined, replaceAbility: replace !== undefined,
      switchWeapon: Boolean(secondary && preferSecondary !== (arena.weaponControl.arsenal!.active === 'secondary')) },
  }
}

function safeLanding(arena: Pilot, wish: Vec3) {
  const { position, velocity } = arena.movement
  const drift = plus(position, scale(flat(velocity), 0.4))
  if (!markOf(arena) && sluiceContains(drift) && groundPosition(arena.world.terrain, drift, 40)) return wish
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

function chooseAbility(bot: BotBrain, arena: Pilot, rivals: readonly Pilot[], wish: Vec3, enemy?: Pilot, supply?: Vec3): { ability: EquippableAbility; point?: Vec3; targetId?: string; aim?: { yaw: number; pitch: number } } | undefined {
  const { movement: m } = arena
  if (m.rocket.plunge > 0) return
  const ready = (ability: EquippableAbility) => arena.abilities.slots.includes(ability) && !abilityRemaining(arena, ability)
  const center = torso(m.position, m.height)
  if (ready('mirror')) {
    const flights = flightViews(arena.world)
    for (const rival of rivals) {
      if (arena === rival) continue
      for (const kind of ['ability', 'launcher'] as const) for (const projectile of flights) {
        if (projectile.kind !== kind || projectile.origin !== rival.id || projectile.owner === arena.id) continue
        const offset = minus(center, projectile.position)
        const distance = length(offset)
        if (distance < 10 && dot(unit(offset), projectile.direction) > 0.94
          && hasClearPath(arena.world.terrain, center, projectile.position)) return { ability: 'mirror', point: projectile.position }
      }
    }
  }
  const target = enemy?.movement
  const targetPoint = target && torso(target.position, target.height)
  if (enemy && target && targetPoint) {
    const distance = range(center, targetPoint)
    if (ready('meteor') && !m.grounded && !m.rocket.recovery && !recovering(arena)) {
      const aim = meteorAim(arena, target.position)
      if (aim) return { ability: 'meteor', aim }
    }
    if (ready('kickback') && distance < 4.8) return { ability: 'kickback', point: targetPoint }
    if (ready('dodgeball') && distance > 6 && distance < 25
      && hasClearPath(arena.world.terrain, center, targetPoint)) {
      const lead = minus(plus(targetPoint, scale(target.velocity, distance / pilotAbilities.dodgeball.speed)), center)
      const aim = { ...arena.look.aim, yaw: Math.atan2(-lead.x, -lead.z) + bot.aimError,
        pitch: Math.atan2(lead.y, length(flat(lead))) + bot.pitchError }
      if (!solveCast(arena, 'dodgeball', aim).reason) return { ability: 'dodgeball', aim }
    }
    if (ready('rift') && !m.grounded && distance < 15 && arena.vitals.value < arena.vitals.max * 0.34 && length(wish)
      && sluiceContains(plus(m.position, scale(wish, 10))) && hasClearPath(arena.world.terrain, center, plus(center, scale(wish, 4)))) {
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
    if (ready('arcShot') && distance >= 24 && distance <= 60) {
      const aim = arcShotAim(arena, targetPoint, target.velocity)
      if (aim) return { ability: 'arcShot', aim }
    }
    if (ready('rail') && distance > 9) return { ability: 'rail', point: plus(targetPoint, scale(target.velocity, distance / pilotAbilities.rail.speed + pilotAbilities.rail.lockTime)) }
  }
  if (!m.grounded && m.velocity.y < -3 && m.rocket.fuel < bot.skill.fuel && ready('bouncePad')) {
    const ground = groundPosition(arena.world.terrain, m.position, 9)
    if (ground) return { ability: 'bouncePad', point: ground }
  }
  if (supply && ready('rail') && range(center, supply) < 36) return { ability: 'rail', point: supply }
}

function arcShotAim(arena: Pilot, point: Vec3, velocity: Vec3) {
  const from = chestPoint(arena.movement)
  const { speed, gravity, loft, range, duration } = pilotAbilities.arcShot
  const speedSquared = speed * speed
  let time = length(minus(point, from)) / speed
  let yaw = 0, pitch = 0
  for (let i = 0; i < 3; i++) {
    const offset = minus(plus(point, scale(velocity, time)), from)
    const horizontal = length(flat(offset))
    const discriminant = speedSquared ** 2 - gravity * (gravity * horizontal ** 2 + 2 * offset.y * speedSquared)
    if (horizontal < 1 || discriminant < 0) return
    pitch = Math.atan((speedSquared - Math.sqrt(discriminant)) / (gravity * horizontal))
    yaw = Math.atan2(-offset.x, -offset.z)
    time = horizontal / (speed * Math.cos(pitch))
  }
  if (time > duration || time * speed > range + 1) return
  const aim = meteorLook(arena, plus(from, scale(directionOf(yaw, pitch - loft), range)), false, 0)
  const preview = solveCast(arena, 'arcShot', aim)
  if (!preview.reason && length(minus(preview.to, from)) + 1.5 >= length(minus(point, from))) return aim
}

function meteorLook(arena: Pilot, target: Vec3, ads: boolean, recoil = arena.look.recoil) {
  const m = arena.movement
  let aim = { ...arena.look.aim, shoulder: 1, ads }
  for (let index = 0; index < 3; index++) {
    const camera = aimPose(arena.look.aimRig, m, m.position, aim, recoil)
    const toward = unit(minus(target, camera.origin))
    aim = validateAim({ ...aim, yaw: Math.atan2(-toward.x, -toward.z), pitch: Math.asin(toward.y) - recoil })
  }
  return aim
}

function meteorAim(arena: Pilot, target: Vec3) {
  const offset = minus(target, arena.movement.position)
  const { range, waveRange } = pilotAbilities.meteor
  if (offset.y > -1.9 || length(flat(offset)) > range + waveRange) return
  const aim = meteorLook(arena, target, length(offset) > 8)
  const landing = meteorPlan(arena, aim)?.landing
  const center = plus(target, vec(0, 0.8))
  if (landing && meteorContains(landing, center)
    && hasClearPath(arena.world.terrain, meteorOrigin(landing.point), center)) return aim
}

function planBot(bot: BotBrain, arena: Pilot, tick: number, rivals: readonly (Pilot & { seat: number })[], pickups: readonly Loot[], supplies: readonly SupplyState[], canCollectChips: boolean) {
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
  const score = (contact: Contact) => range(at, contact.point) + (contact.visible ? 0 : 22) + (contact.id === bot.target?.id ? -10 : 0)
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
    const value = loot.kind === 'weapon' ? (arena.weaponControl.arsenal.secondary ? 0 : 53)
      : loot.kind === 'ability' ? (equipSlot(bot, arena, loot.ability) !== undefined ? 55 : 0)
      : loot.kind === 'health' ? (arena.vitals.value < arena.vitals.max * 0.75 ? 64 : 0)
        : loot.kind === 'chip' ? (canCollectChips ? 57 : 0) : 38
    if (value) goals.push({ point: loot.position, score: value - dist * 1.1, intent: 'Collect ' + loot.kind, id: loot.id })
  }
  for (const supply of supplies) {
    const point = minus(supply.position, vec(0, supply.height))
    const dist = range(at, point)
    if (dist > 75) continue
    goals.push({ point, score: (canCollectChips ? 46 : 28) - dist * 0.48,
      intent: 'Contest capsule', id: supply.id, supply })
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
