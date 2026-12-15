import { objective } from './objectives'
import type { SumoVenue } from '../../content/match/finals'
import { damagePercent } from '../combat/percent'
import { parryTuning } from '../../content/combat/pilot'
import { patchCap, patchIds } from '../../content/patches/pilot'
import { warnedSpan } from '../combat/fracture'
import { aimPose, facingOf } from '../combat/aim'
import { isDead, ticks } from '../combat/rules'
import { activeWeapon, chargingMelee, currentWeapon, shouldTopOff } from '../combat/weapons'
import { heavyPhase } from '../combat/action-policy'
import { groundPosition, hasClearPath } from '../physics/stage'
import { recovering, staggered } from '../combat/reaction'
import { canGetUp, exposed, hanging, knockedDown, spiked, techOpensAt } from '../combat/air-melee'
import type { ArenaInput } from '../combat/combat-input'
import type { Pilot } from '../combat/combatant'
import { arenaMap } from '../combat/world'
import { pickupCharges } from '../../content/maps/arena'
import type { NavigationNode } from '../../content/maps/navigation'
import { pilotWeapons, weaponSlots, swordTuning, swordVolume } from '../../content/weapons/pilot'
import { pilotAbilities, type PlaceableTuning } from '../../content/abilities/pilot'
import { unlimitedReserve } from '../combat/pilot'
import type { Armor } from '../combat/armor'
import { droneOf, pilotingDrone } from '../combat/drone'
import { rigTuning } from '../combat/rig'
import type { BotDifficulty, BotMeleeStyle, BotReport, Loot, SupplyState } from './ffa'
import type { FieldLoot } from './world'
import { dot, flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { TICK } from '../movement/tuning'
import { seededRandom } from './random'
import { clearWalk, findRoute, holedRoutes, type RouteStep } from './navigation'
import { barrage } from '../combat/orbital'
import { orbitalBarrage } from '../../content/match/prism'

import { botObjectives, botFieldLoot, botNavigation, botProfiles as profiles } from '../../content/match/bots'

/** Fighting tendencies. `ideal` is the preferred range, `melee` scales how often the bot reaches for the blade. */
const styles = {
  duelist: { ideal: 3.2, melee: 1, heavy: 0.5, altitude: 0, pursue: 34 },
  skirmisher: { ideal: 19, melee: 0.3, heavy: 0.15, altitude: 0, pursue: 22 },
  aerial: { ideal: 9, melee: 0.7, heavy: 0.35, altitude: 4.5, pursue: 30 },
  rocketeer: { ideal: 13, melee: 0.3, heavy: 0.2, altitude: 1.5, pursue: 26 },
}
export type BotStyle = keyof typeof styles
const styleOrder: BotStyle[] = ['duelist', 'skirmisher', 'aerial', 'rocketeer']

const range = (a: Vec3, b: Vec3) => length(minus(a, b))
const torso = (position: Vec3, height: number) => plus(position, vec(0, height * 0.79))

interface Contact { id: string; seat: number; point: Vec3; height: number; first: number; seen: number; visible: boolean }

export interface BotBrain {
  readonly seat: number
  readonly random: () => number
  readonly skill: typeof profiles[BotDifficulty]
  readonly meleeStyle: BotMeleeStyle
  readonly style: BotStyle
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
  /** The route graph the plan was made on. A new graph means the terrain changed. */
  topology?: readonly NavigationNode[]
  plannedAt: number
  revision: number
  lastPosition?: Vec3
  stalledAt?: number
  readonly blockedGoals: Map<number | string | Vec3, number>
  recoveries: number
  heavyUntil: number
  parryAt: number
  /** A heavy or lunge seen on an opponent, and when the bot will act on it. */
  seenWindup?: { id: string; at: number; tried: boolean; delay: number; parry: boolean }
  /** The aim the bot has actually turned to; it chases the desired aim at a bounded rate. */
  aim?: { yaw: number; pitch: number }
  /**
   * Air melee reads, each decided once when the bot first sees the situation: stay in a hang and keep swinging or
   * dash out, tech a launch (late, or not at all), and get up early from a knockdown. `key` names the situation.
   */
  reflex?: { key: string; at: number; dash: boolean; side: number }
  /** When the bot last sent its drone out. */
  deployedAt: number
  /** A strike the bot is lining up: when it started aiming, and when it may line up the next. */
  strikeAim?: number
  strikeReadyAt: number
  intent: string
}

export function createBot(seat: number, seed: number, difficulty: BotDifficulty, meleeStyle: BotMeleeStyle = 'mixed'): BotBrain {
  const random = seededRandom(seed ^ Math.imul(seat + 1, 0x4e5b361d))
  const style: BotStyle = meleeStyle === 'off' ? 'skirmisher' : styleOrder[seat % styleOrder.length]
  return {
    seat, random, skill: profiles[difficulty], meleeStyle, style, contacts: new Map(), blockedGoals: new Map(),
    route: [], side: 1, aimError: 0, pitchError: 0, boostUntil: 0,
    plannedAt: 0, revision: -1, recoveries: 0, heavyUntil: 0, parryAt: 0, deployedAt: 0, strikeReadyAt: 0, intent: 'Patrol',
  }
}

/** What a bot knows about its own progression when choosing loot. */
export interface BotSense {
  armor?: Armor
  fieldLoot?: boolean
  /** The Prism in the air, which every bot wants to break. */
  prism?: { position: Vec3; velocity: Vec3 }
  /** A course final's point to reach: it replaces every other goal. */
  objective?: Vec3
  /** Brake near a pickup and climb only when it is above reach. */
  collect?: boolean
  /** Fly straight at the objective with no route. */
  direct?: boolean
  /** Fall onto the objective: steer to stop over it, and burn the jets to hang when about to miss (Long Drop). */
  settle?: boolean
  /**
   * Sumo's stage: fight near the middle, prefer rivals near an edge or at high percent, and fly back to the middle
   * whenever off the platform.
   */
  stage?: SumoVenue
}

export function botCommand(bot: BotBrain, arena: Pilot, tick: number, rivals: readonly (Pilot & { seat: number })[], pickups: readonly FieldLoot[], supplies: readonly SupplyState[], sense: BotSense = {}): ArenaInput {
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
    bot.stalledAt = undefined
    bot.blockedGoals.clear()
    bot.heavyUntil = bot.parryAt = 0
    bot.seenWindup = bot.aim = bot.reflex = undefined
    bot.revision = arena.life.revision
  }
  const map = arenaMap(arena.world)
  const topology = holedRoutes(map.routes(arena.world), arena.world.holes)
  if (bot.topology !== topology) {
    bot.topology = topology
    bot.goal = bot.patrol = undefined
    bot.route = []
    bot.plannedAt = 0
    bot.stalledAt = undefined
    bot.blockedGoals.clear()
  }
  // Large matches spread initial route searches across the planning interval.
  // Movement and combat inputs still run every tick.
  if (!bot.plannedAt && rivals.length > botNavigation.staggerAbove) {
    bot.plannedAt = tick + bot.seat % botNavigation.planTicks
  }
  if (tick >= bot.plannedAt && !isDead(arena.vitals)) {
    bot.plannedAt = tick + botNavigation.planTicks
    planBot(bot, arena, tick, rivals, pickups, supplies, sense)
  }
  const node = bot.route[0]
  if (node && range(at, node.position) < 1.65) bot.route.shift()
  const step = bot.route[0]
  const target = bot.target
  const distance = target ? range(at, target.point) : Infinity
  const style = styles[bot.style]
  let wish = unit(flat(minus(step?.position ?? bot.goal ?? at, at)))
  // On a course final bots race and leave the fighting to players.
  const canFight = target?.visible && distance < 49 && !sense.objective
  const enemy = canFight ? rivals.find(arena => arena.id === target.id) : undefined
  const weapon = activeWeapon(arena)
  const ideal = weapon === 'shotgun' ? Math.min(style.ideal, 7) : weapon === 'launcher' ? Math.max(style.ideal, 10) : style.ideal
  if (canFight && (bot.intent === 'Pursue' && distance < style.pursue || bot.intent === 'Disengage')) {
    const forward = unit(flat(minus(target.point, at)))
    const side = vec(-forward.z * bot.side, 0, forward.x * bot.side)
    // Close fighters strafe less and press in; ranged ones circle.
    const circle = ideal < 6 ? 0.45 : 1
    wish = unit(plus(scale(side, circle), scale(forward, bot.intent === 'Disengage' ? -1.4 : (distance - ideal) / (ideal < 6 ? 3 : 11))))
    if (!hasClearPath(arena.world.terrain, origin, plus(origin, scale(wish, 2.2)))) wish = scale(side, -1)
  }
  if (!map.contains(plus(at, scale(wish, 4)))) wish = unit(scale(flat(at), -1))
  const stage = sense.stage
  const offStage = Boolean(stage && !overStage(stage, at, 0.5))
  if (stage && (offStage || !overStage(stage, plus(at, scale(wish, 4)), 3))) wish = unit(flat(minus(stage.center, at)))
  const pathBoost = step?.move === 'launch' || (step?.move === 'ramp' && step.position.y > at.y + 0.4)
  // A clear sightline across Paradiso's ravines is not a walkable fighting lane.
  if (canFight && m.grounded && !pathBoost && length(wish) && !sense.objective
    && !clearWalk(arena, at, plus(at, scale(wish, 2)))) wish = vec()
  const capsule = bot.supply && supplies.find(supply => supply.id === bot.supply!.id)
  const capsuleCenter = capsule && plus(capsule.position, vec(0, 0.66))
  const shootSupply = capsuleCenter && range(at, capsuleCenter) < 33 && hasClearPath(arena.world.terrain, origin, capsuleCenter)
    && !(canFight && distance < 8)
  const reactionReady = Boolean(canFight && tick - target.first >= bot.skill.reaction)
  // The Prism: get under it, climb to it and shoot, unless a rival is in the bot's face.
  const prism = sense.prism
  const prismRange = prism ? range(origin, prism.position) : Infinity
  const chasePrism = Boolean(prism && bot.intent === 'Prism' && !(canFight && distance < 9))
  const shootPrism = Boolean(prism && prismRange < 48 && !(canFight && distance < 9)
    && hasClearPath(arena.world.terrain, origin, prism.position))
  if (chasePrism && prism) {
    const across = flat(minus(prism.position, at))
    if (length(across) > 6) wish = unit(across)
  }
  // A barrage goes on whoever the bot is fighting, led by how they are moving.
  const held = arena.world.entities.get(arena.id, barrage)
  let strikeAim: Vec3 | undefined
  let strikePressed = false
  if (held && enemy && reactionReady && tick >= held.readyAt && tick >= bot.strikeReadyAt) {
    const mark = enemy.movement
    strikeAim = plus(mark.position, scale(flat(mark.velocity), (held.power === 'blackHole' ? 0.4 : orbitalBarrage.delay * 0.45) * bot.skill.lead))
    bot.strikeAim ??= tick
    if (tick - bot.strikeAim > 20) {
      strikePressed = true
      bot.strikeAim = undefined
      bot.strikeReadyAt = tick + 75 + Math.floor(bot.random() * 60)
    }
  } else bot.strikeAim = undefined
  const attackWindow = inBurst(bot, tick)
  const fire = Boolean((shootSupply || reactionReady || shootPrism) && attackWindow)
  if (recovering(arena) && !stage) {
    const landing = safeLanding(arena, wish)
    if (landing) wish = landing
  }
  const above = canFight ? target.point.y - at.y : 0
  const highPursuit = Boolean(canFight && distance < 49 && bot.intent === 'Pursue'
    && (above > 3.6 || style.altitude > 0 && above > -style.altitude && distance < 24))
  // Duelists close long gaps on jets so they can get to work.
  const closing = canFight && bot.intent === 'Pursue' && ideal < 6 && distance > 9 && distance < style.pursue
  const prismAbove = Boolean(chasePrism && prism && prism.position.y - at.y > 1.5)
  let boosting = m.rocket.fuel > bot.skill.fuel && (pathBoost || highPursuit || closing || prismAbove || tick < bot.boostUntil)
  // Course finals: Long Drop falls onto each hole; Gate Run climbs to the next gate and flies the gaps.
  const course = sense.objective && minus(sense.objective, at)
  const courseFlat = course ? length(flat(course)) : 0
  if (course && sense.collect) {
    const desired = scale(flat(course), Math.min(3, 12 / Math.max(courseFlat, 0.01)))
    wish = unit(minus(desired, flat(m.velocity)))
    boosting = course.y > 1.6 && m.rocket.fuel > 2
  } else if (course && sense.settle) {
    const desired = scale(flat(course), Math.min(1.6, 8 / Math.max(courseFlat, 0.01)))
    const correction = minus(desired, flat(m.velocity))
    wish = length(correction) < 0.6 ? vec() : unit(correction)
    boosting = m.rocket.fuel > 8 && course.y > -9 && course.y < -1.5 && courseFlat > 1.6
  } else if (course) {
    if (sense.direct || courseFlat < 16) wish = unit(flat(course))
    // Stuck under a ledge or against a wall: veer to one side while climbing.
    if (tick < bot.boostUntil && length(wish)) wish = unit(plus(wish, scale(vec(-wish.z, 0, wish.x), bot.side)))
    // Race on the jets, hopping to refuel on the track; a bot stuck against a wall climbs over it.
    boosting = m.rocket.fuel > 20 || bot.boostHeld && m.rocket.fuel > 4 || tick < bot.boostUntil && m.rocket.fuel > 4
  }
  // Off Sumo's platform: burn back toward the middle, climbing while below the deck.
  const climbBack = Boolean(stage && offStage && at.y < stage.center.y + 3)
  if (stage && offStage) boosting = m.rocket.fuel > 2
  const drone = droneOf(arena)
  const rolling = sense.fieldLoot && drone?.phase === 'deployed' && drone.ability && pilotAbilities[drone.ability].kind === 'roll'
  const rollingToGoal = rolling && !canFight
  const bail = rollingToGoal && bot.goal && range(at, bot.goal) < botFieldLoot.rollBailDistance
  const rollRoute = sense.fieldLoot && !canFight && !pathBoost && bot.goal && range(at, bot.goal) > botFieldLoot.rollRouteDistance
    ? wish : undefined
  const healing = sense.fieldLoot && bot.intent === 'Collect health'
  const deploy = chooseDeploy(bot, arena, tick, !healing && reactionReady && attackWindow && enemy || undefined, rollRoute)
  const gun = currentWeapon(arena)
  const prismAim = shootPrism && prism ? plus(prism.position, scale(prism.velocity,
    gun.hitscan ? 0 : prismRange / gun.flight.speed * bot.skill.lead)) : undefined
  const aimAt = rollingToGoal ? undefined : deploy?.point ?? strikeAim ?? (shootSupply ? capsuleCenter : prismAim && (!enemy || distance > 14) ? prismAim
    : enemy ? leadAim(bot, arena, enemy) : canFight ? torso(target.point, target.height) : prismAim)
  const camera = aimAt ? aimPose(arena.look.aimRig, m, at, arena.look.aim, arena.look.recoil).origin : origin
  // Flying a Wild Goose, the bot steers it from where the gunbot is.
  const guided = enemy && pilotingDrone(arena) ? droneOf(arena) : undefined
  const flightTarget = guided && enemy ? minus(torso(enemy.movement.position, enemy.movement.height), guided.pose.position) : undefined
  const look = flightTarget ? unit(flightTarget)
    : aimAt ? unit(minus(aimAt, camera)) : wish
  const drift = canFight ? bot.skill.drift * (Math.sin(tick * 0.031 + bot.seat * 1.7) + 0.6 * Math.sin(tick * 0.077 + bot.seat * 4.1)) / 1.6 : 0
  // A freshly (re)acquired target is aimed at loosely until the bot settles on it.
  const settle = canFight ? 1 + 2.5 * Math.max(0, 1 - (tick - target.first) / Math.max(1, bot.skill.reaction * 1.5)) : 1
  const desiredYaw = length(flat(look)) > 0
    ? Math.atan2(-look.x, -look.z) + (canFight ? bot.aimError * settle + drift : 0) : arena.look.aim.yaw
  const desiredPitch = climbBack ? 0.55 : course && !aimAt ? sense.settle ? 0 : Math.max(-0.4, Math.min(0.7, Math.atan2(course.y + 1.5, Math.max(1, courseFlat))))
    : flightTarget ? Math.asin(look.y) : highPursuit && !deploy && !strikeAim && !prismAim ? Math.max(0.35, Math.asin(look.y)) : aimAt
    ? Math.asin(look.y) + bot.pitchError * settle + drift * 0.5 - arena.look.recoil : pathBoost && step.move === 'launch' ? 0.3 : 0
  const { yaw, pitch } = trackAim(bot, arena.look.aim, desiredYaw, desiredPitch, Boolean(deploy))
  const warning = warnedSpan(arena.world, at)
  if (warning) {
    wish = vec(0, 0, at.z < warning.bounds.z ? -1 : 1)
    boosting = m.rocket.fuel > 2
  }
  const threat = readThreat(bot, arena, enemy, tick, distance)
  const parry = threat === 'parry'
  const evade = threat === 'evade'
  if (evade && enemy) wish = unit(vec(-(enemy.movement.position.z - at.z) * bot.side, 0, (enemy.movement.position.x - at.x) * bot.side))
  const meleeOn = bot.meleeStyle !== 'off'
  const ready = meleeOn && fire && reactionReady && !chargingMelee(arena) && !parry && enemy && !recovering(arena)
  // Openings a player can see: a staggered attacker with its jets out, an open pilot, a knocked-down pilot.
  const opening = Boolean(bot.skill.punish && enemy && (staggered(enemy) || exposed(enemy) || knockedDown(enemy)
    || tick < enemy.defense.attackLockUntil))
  const reflex = airReflex(bot, arena, tick)
  if (reflex?.dash && enemy) {
    const forward = unit(flat(minus(enemy.movement.position, at)))
    wish = length(forward) ? vec(-forward.z * reflex.side, 0, forward.x * reflex.side) : wish
  }
  const roll = (period: number) => (tick + bot.seat * 11) % period === 0
  // A skating rig closes ground gaps with a ground dash and lets the skate carry it in.
  const skate = Boolean(rigTuning(arena)?.skate) && m.grounded && canFight && bot.intent === 'Pursue'
    && distance > 10 && above < 3.6 && !evade && !reflex?.dash && roll(40)
  const frequency = (chance: number) => roll(Math.max(9, Math.round(40 / Math.max(0.05, chance * style.melee * bot.skill.aggression))))
  // Lights at close range, lunges from a few meters out, heavies now and then and on openings.
  // In a hang the bot that stays keeps swinging.
  const pressing = opening || hanging(arena) && !reflex?.dash
  const light = ready && distance < swordVolume.light.reach + 0.2 && (pressing ? frequency(3) || opening : frequency(1.4))
  const lunge = ready && distance > swordVolume.light.reach + 0.6 && distance < 9 && (opening || frequency(0.6))
  // In Sumo a rival at high percent is worth a launching heavy.
  const finisher = Boolean(stage && enemy && (enemy.world.entities.get(enemy.id, damagePercent)?.value ?? 0) > 90)
  if (ready && bot.meleeStyle === 'mixed' && bot.heavyUntil <= tick
    && distance > 2 && distance < 5.2 && (opening || frequency(style.heavy * (finisher ? 2 : 0.5)))) {
    bot.heavyUntil = tick + ticks(swordTuning.heavyWindup) + 1
  }
  const heavy = !parry && !evade && tick < bot.heavyUntil
  const melee = Boolean(light || lunge) && !heavy
  const rebound = m.rocket.plunge > 0 && Boolean(enemy) && m.rocket.fuel > bot.skill.fuel
  const boostPressed = boosting && !bot.boostHeld
  bot.boostHeld = boosting
  const selectSlot = preferredSlot(arena, bot.style)
  return {
    movement: { wish, facing: facingOf(yaw), boost: boosting, boostPressed, jump: false, jumpHeld: rebound, crouch: false },
    aim: { yaw, pitch, ads: Boolean(shootSupply || canFight && distance > 14 && bot.style !== 'duelist'), shoulder: 1 },
    combat: { fire: fire && !parry, reload: !fire && shouldTopOff(arena), melee: heavy, meleePressed: melee, parryPressed: parry, dashPressed: evade || Boolean(reflex?.dash) || skate,
      deployPressed: Boolean(deploy || bail), forwardHeld: Boolean(guided && flightTarget && length(flightTarget) > 14 && dot(look, guided.facing) > .94),
      strikePressed, ...(selectSlot !== undefined && { selectSlot }) },
  }
}

/**
 * Hang, launch and knockdown reflexes. Each situation gets one seeded decision and a reaction delay, so bots
 * tech some launches late, miss others, and sometimes stay in an exchange instead of dashing out.
 */
function airReflex(bot: BotBrain, arena: Pilot, tick: number) {
  const { defense } = arena
  const key = knockedDown(arena) ? `down:${defense.knockdown!.until}`
    : spiked(arena) ? `launch:${defense.spikeUntil}` : recovering(arena) ? `launch:${defense.recovery.until}`
      : hanging(arena) ? `hang:${defense.hang!.start}` : undefined
  if (!key) {
    bot.reflex = undefined
    return
  }
  if (bot.reflex?.key !== key) {
    const [low, high] = bot.skill.parryDelay
    const chance = key.startsWith('hang') ? bot.skill.dodge * 0.5 : bot.skill.dodge
    bot.reflex = { key, at: tick + low + Math.floor(bot.random() * (high - low + 1)), dash: bot.random() < chance,
      side: bot.random() < 0.5 ? -1 : 1 }
  }
  const { reflex } = bot
  const open = key.startsWith('down') ? canGetUp(arena) : key.startsWith('launch') ? tick >= techOpensAt(arena) : true
  const dash = reflex.dash && open && tick >= reflex.at
  // One press per situation.
  if (dash) reflex.dash = false
  return { dash, side: reflex.side }
}

export function inBurst(bot: BotBrain, tick: number) {
  return (tick + bot.seat * 13) % (bot.skill.burst + bot.skill.pause) < bot.skill.burst
}

/** Turns the bot's aim toward the desired aim at a bounded rate, so fast movement can outrun its tracking. */
export function trackAim(bot: BotBrain, initial: { yaw: number; pitch: number }, yaw: number, pitch: number, snap: boolean) {
  const current = bot.aim ?? initial
  const limit = bot.skill.track * TICK
  const turn = Math.atan2(Math.sin(yaw - current.yaw), Math.cos(yaw - current.yaw))
  const step = (delta: number) => Math.max(-limit, Math.min(limit, delta * 0.45))
  bot.aim = snap ? { yaw, pitch } : { yaw: current.yaw + step(turn), pitch: current.pitch + step(pitch - current.pitch) }
  return bot.aim
}

/** Where to aim at a visible enemy: the torso, led by its motion. Rockets go for the feet of grounded targets. */
function leadAim(bot: BotBrain, arena: Pilot, enemy: Pilot) {
  const m = enemy.movement
  const point = torso(m.position, m.height)
  const weapon = currentWeapon(arena)
  if (weapon.hitscan) return point
  const speed = weapon.flight.speed
  const time = range(torso(arena.movement.position, arena.movement.height), point) / speed
  const led = plus(point, scale(m.velocity, time * bot.skill.lead))
  return activeWeapon(arena) === 'launcher' && m.grounded ? vec(led.x, m.position.y + 0.15, led.z) : led
}

/**
 * Reads the same cues a player sees: a heavy's preparation or an incoming lunge. After a reaction delay
 * the bot either parries, dashes aside, or ignores it.
 */
function readThreat(bot: BotBrain, arena: Pilot, enemy: Pilot | undefined, tick: number, distance: number): 'parry' | 'evade' | undefined {
  const swing = enemy?.swordControl.swordSwing
  const lunging = Boolean(swing?.lunge && tick < swing.start && swing.lunge.target === arena.id)
  if (!enemy || bot.meleeStyle === 'off' || distance > (lunging ? 13 : 8) || !(lunging || heavyPhase(enemy) && !swing)) {
    bot.seenWindup = undefined
    return
  }
  if (bot.seenWindup?.id !== enemy.id) {
    const [low, high] = bot.skill.parryDelay
    const parries = bot.meleeStyle !== 'light'
    bot.seenWindup = { id: enemy.id, at: tick, tried: false, delay: low + Math.floor(bot.random() * (high - low + 1)),
      parry: parries && bot.random() < bot.skill.parry * (bot.style === 'duelist' ? 1.2 : 1) }
  }
  const seen = bot.seenWindup
  if (seen.tried || tick < seen.at + seen.delay) return
  const contactAt = lunging ? swing!.start : enemy.swordControl.meleeSince + ticks(swordTuning.heavyWindup)
  // Stay on the tell until the estimated contact fits inside the short guard.
  if (seen.parry && contactAt - tick >= ticks(parryTuning.active)) return
  seen.tried = true
  if (seen.parry && tick >= Math.max(bot.parryAt, arena.defense.guard.readyAt, arena.defense.attackLockUntil)) {
    bot.parryAt = tick + 30
    return 'parry'
  }
  return bot.random() < bot.skill.dodge * 0.6 && arena.movement.rocket.fuel > 30 ? 'evade' : undefined
}

/** Bots carry their pickup over the pistol until it runs dry. A rocketeer reaches for a launcher first. */
function preferredSlot(arena: Pilot, style: BotStyle) {
  const { slots, selected } = arena.weaponControl.arsenal
  const loaded = (index: number) => slots[index] && (slots[index].ammo > 0 || slots[index].reserve > 0 || unlimitedReserve(slots[index].weapon))
  const launcher = style === 'rocketeer' ? slots.findIndex((slot, index) => slot.weapon === 'launcher' && loaded(index)) : -1
  const best = launcher >= 0 ? launcher : slots.length > 1 && loaded(1) ? 1 : 0
  return best !== selected && loaded(best) ? best : undefined
}

function safeLanding(arena: Pilot, wish: Vec3) {
  const { position, velocity } = arena.movement
  const drift = plus(position, scale(flat(velocity), 0.4))
  const { contains } = arenaMap(arena.world)
  if (contains(drift) && groundPosition(arena.world.terrain, drift, 40)) return wish
  const directions = [wish, unit(scale(flat(position), -1)), vec(-wish.z, 0, wish.x), vec(wish.z, 0, -wish.x)]
  return directions.find(direction => {
    const destination = plus(position, scale(direction, 6))
    return length(direction) && contains(destination) && groundPosition(arena.world.terrain, destination, 40)
      && hasClearPath(arena.world.terrain, torso(position, arena.movement.height), torso(destination, arena.movement.height))
  })
}

/** Uses the equipped ability when it suits the moment. The point is where to aim on the deploy tick. */
function chooseDeploy(bot: BotBrain, arena: Pilot, tick: number, enemy?: Pilot, rollRoute?: Vec3): { point?: Vec3 } | undefined {
  const drone = droneOf(arena)
  const ability = arena.abilities.equipped
  const m = arena.movement
  if (!drone || !ability || drone.phase !== 'docked' || m.rocket.plunge > 0 || tick - bot.deployedAt < 180) return
  const definition = pilotAbilities[ability]
  const { kind } = definition
  const center = torso(m.position, m.height)
  if (!enemy) {
    // Spend the extra charge to reach the next goal while keeping one for the fight there.
    if (kind === 'roll' && arena.abilities.charges > 1 && m.grounded && rollRoute && length(rollRoute)) {
      const ahead = plus(m.position, scale(rollRoute, botFieldLoot.rollClearDistance))
      const floor = groundPosition(arena.world.terrain, plus(ahead, vec(0, 2)), 4)
      if (floor && clearWalk(arena, m.position, floor)) return deployed(torso(floor, m.height))
    }
    return
  }
  const target = torso(enemy.movement.position, enemy.movement.height)
  const distance = range(center, target)
  const level = Math.abs(target.y - center.y)
  if (kind === 'placeable') {
    const { speed, deployTime, radius, expansion }: PlaceableTuning = definition
    const reach = speed * deployTime / 2
    const tolerance = expansion ? expansion.radius * 0.5 : radius * 2
    if (Math.abs(distance - reach) < tolerance && level < 1.5) return deployed(target)
  }
  if (kind === 'vortex' && distance > 5 && distance < 15) return deployed(target)
  if (kind === 'projectile' && distance > 6 && distance < 25) return deployed(target)
  if (kind === 'guided' && distance > 14 && distance < 50) return deployed(target)
  if (kind === 'chill-wave' && distance < definition.range * 0.8 && level < definition.hitHeight * 0.8
    && hasClearPath(arena.world.terrain, center, target)) return deployed(target)
  if (kind === 'shout' && distance < 8) return deployed(target)
  if (kind === 'roll' && m.grounded && level < 3 && distance > 8 && distance < 30) return deployed(target)
  if (kind === 'plunge' && !m.grounded && center.y > target.y + 4 && length(flat(minus(target, center))) < 10) return deployed(target)

  function deployed(point: Vec3) {
    bot.deployedAt = tick
    return { point }
  }
  return undefined
}

function planBot(bot: BotBrain, arena: Pilot, tick: number, rivals: readonly (Pilot & { seat: number })[], pickups: readonly FieldLoot[], supplies: readonly SupplyState[], sense: BotSense) {
  const patchRoom = patchIds.some(patch => arena.patches[patch] < patchCap)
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
    - (sense.stage ? preyValue(sense.stage, rivals.find(rival => rival.id === contact.id)) : 0)
  let best: Contact | undefined
  let bestScore = Infinity
  for (const candidate of bot.contacts.values()) {
    const value = score(candidate)
    if (value < bestScore) {
      best = candidate
      bestScore = value
    }
  }
  bot.target = best
  bot.aimError = (bot.random() * 2 - 1) * bot.skill.error
  bot.pitchError = (bot.random() * 2 - 1) * bot.skill.error * 0.75
  const contact = bot.target
  if (bot.random() < 0.18) bot.side *= -1
  if (contact && grounded && tick >= bot.boostUntil && bot.random() < bot.skill.dodge * 0.16) {
    bot.boostUntil = tick + 14
  }
  for (const [key, until] of bot.blockedGoals) if (tick >= until) bot.blockedGoals.delete(key)
  if (!bot.patrol || range(at, bot.patrol) < 2.5 || bot.blockedGoals.has(bot.patrol)) {
    const venueSeats = sense.stage?.seats
    const patrol = venueSeats ? venueSeats.map(seat => seat.spawn) : arenaMap(arena.world).patrol
    const available = bot.blockedGoals.size ? patrol.filter(point => !bot.blockedGoals.has(point)) : patrol
    const choices = available.length ? available : patrol
    bot.patrol = choices[Math.floor(bot.random() * choices.length)]
  }
  const goals: { point: Vec3; score: number; intent: string; id?: number | string; supply?: SupplyState }[] = [
    { point: bot.patrol, score: 7, intent: 'Patrol' },
  ]
  if (contact) {
    const retreat = contact.visible && arena.vitals.value < arena.vitals.max * 0.22
    goals.push({ point: contact.point, score: retreat ? 60 : (contact.visible ? 50 : 31) * bot.skill.pursue - range(at, contact.point) * 0.65,
      intent: retreat ? 'Disengage' : 'Pursue', id: contact.id })
  }
  for (const loot of pickups) {
    const equipment = sense.fieldLoot && (loot.kind === 'ability' || loot.kind === 'health' || loot.kind === 'weapon')
    const sight = equipment ? botFieldLoot.equipmentSight : 27
    if (Math.abs(at.x - loot.position.x) > sight || Math.abs(at.z - loot.position.z) > sight
      || sense.fieldLoot && loot.heldFrom === arena.id) continue
    const dist = range(at, loot.position)
    if (dist > sight) continue
    const value = lootValue(arena, loot, sense)
    if (!value || !hasClearPath(arena.world.terrain, from, loot.position)) continue
    const spill = sense.fieldLoot && loot.kind === 'patch' && loot.heldFrom ? botFieldLoot.spillBonus : 0
    goals.push({ point: loot.position, score: value + spill - dist * 1.1, intent: 'Collect ' + loot.kind, id: loot.id })
  }
  for (const supply of supplies) {
    const point = minus(supply.position, vec(0, supply.height))
    const dist = range(at, point)
    // A small crate is a detour worth taking nearby; a capsule or a big crate is worth crossing the map for.
    const small = supply.crate === 'small'
    if (dist > (small ? 40 : 75)) continue
    goals.push({ point, score: small ? (patchRoom ? 34 : 12) - dist * 0.7 : (patchRoom ? 46 : 28) - dist * 0.48,
      intent: supply.crate ? 'Smash crate' : 'Contest capsule', id: supply.id, supply })
  }
  if (sense.prism) {
    const { position } = sense.prism
    const dist = range(at, position)
    if (dist < 110) goals.push({ point: vec(position.x, at.y, position.z), score: 52 - dist * 0.35, intent: 'Prism', id: 'prism' })
  }
  const sites = arenaMap(arena.world).objectives
  if (sites) for (const state of arena.world.entities.values(objective)) {
    if (state.readyAt) continue
    const { action, position, name } = sites[state.site]
    const carry = action.kind === 'carry'
    const delivering = carry && state.owner === arena.id
    const point = delivering ? action.goal : carry && state.owner
      ? rivals.find(p => p.id === state.owner)?.movement.position : state.dropped ?? position
    if (!point) continue
    const dist = range(at, point)
    if (delivering || dist < (carry ? botObjectives.flagSight : Math.min(botObjectives.holdSight, action.visibility))) {
      goals.push({ point, score: delivering ? botObjectives.deliveryScore : botObjectives.baseScore - dist * botObjectives.distanceCost, intent: name })
    }
  }
  if (sense.objective) goals.splice(0, goals.length, { point: sense.objective, score: 100, intent: 'Final course' })
  const goalKey = (goal: typeof goals[number]) => goal.id ?? goal.point
  const utility = (goal: typeof goals[number]) => goal.score
    + (goal.id !== undefined && goal.id === bot.objective ? 7 : 0)
  const bestGoal = () => goals.filter(goal => !bot.blockedGoals.has(goalKey(goal)))
    .reduce<typeof goals[number] | undefined>((best, next) => !best || utility(next) > utility(best) ? next : best, undefined)
  let goalChoice = bestGoal() ?? goals[0]
  const stuck = bot.lastPosition && range(at, bot.lastPosition) < 0.32 && range(at, goalChoice.point) > 4 && grounded
  const sameGoal = bot.objective === goalChoice.id && bot.goal && range(bot.goal, goalChoice.point) <= 3
  // A failed boost can briefly leave the ground before settling back at the same obstacle.
  if (!sameGoal || grounded && !stuck) bot.stalledAt = undefined
  if (stuck) {
    bot.stalledAt ??= tick
    if (tick - bot.stalledAt >= ticks(botNavigation.stallTime)) {
      bot.blockedGoals.set(goalKey(goalChoice), tick + ticks(botNavigation.retryDelay))
      const alternative = bestGoal()
      if (alternative) {
        goalChoice = alternative
        bot.route = []
      }
      bot.stalledAt = undefined
    }
  }
  bot.intent = goalChoice.intent
  bot.supply = goalChoice.supply
  bot.objective = goalChoice.id
  const goal = goalChoice.point
  if (stuck) {
    bot.recoveries++
    bot.side *= -1
    bot.boostUntil = tick + 24
  }
  bot.lastPosition = at
  if (sense.direct) {
    bot.route = []
    bot.goal = goal
    return
  }
  if ((stuck || !bot.goal || range(goal, bot.goal) > 3 || !bot.route.length) && range(at, goal) > 2) {
    bot.route = findRoute(arena, at, goal)
    if (bot.route[0] && range(at, bot.route[0].position) < 1.65) bot.route.shift()
  }
  bot.goal = goal
}

/** Over Sumo's main platform, `inset` in from its edges and not below its deck. */
function overStage(stage: SumoVenue, point: Vec3, inset: number) {
  return Math.abs(point.x - stage.center.x) < stage.half.x - inset && Math.abs(point.z - stage.center.z) < stage.half.z - inset
    && point.y > stage.center.y - 1
}

/** How much a Sumo bot would rather fight this rival: one near an edge, at high percent, or already off the stage. */
function preyValue(stage: SumoVenue, rival: Pilot | undefined) {
  if (!rival) return 0
  const { x, z } = rival.movement.position
  const edge = Math.max(Math.abs(x - stage.center.x) / stage.half.x, Math.abs(z - stage.center.z) / stage.half.z)
  const percent = rival.world.entities.get(rival.id, damagePercent)?.value ?? 0
  return Math.min(1.5, edge) * 14 + Math.min(150, percent) * 0.12
}

function lootValue(arena: Pilot, loot: Loot, { armor, fieldLoot }: BotSense) {
  switch (loot.kind) {
    case 'weapon': return arena.weaponControl.arsenal.slots.some(slot => slot.weapon === loot.weapon) ? 45
      : arena.weaponControl.arsenal.slots.length >= weaponSlots ? 0 : fieldLoot ? botFieldLoot.firstWeapon : 55
    case 'ability': {
      const { equipped, charges } = arena.abilities
      if (!fieldLoot) return equipped ? 10 : 50
      if (!equipped) return botFieldLoot.unarmedAbility
      if (equipped === loot.ability && charges >= pickupCharges(arenaMap(arena.world), equipped)) return 0
      return charges <= 1 ? botFieldLoot.refillAbility : 10
    }
    // Any rig beats none; a bot doesn't trade one it already flies.
    case 'relic': return 110
    case 'rig': return arena.rig.id ? 0 : 48
    case 'patch': return !loot.down && arena.patches[loot.patch] < patchCap ? 57 : 0
    case 'allPatch': return patchIds.some(patch => arena.patches[patch] < patchCap) ? 90 : 0
    case 'health': {
      const missing = arena.vitals.max - arena.vitals.value
      if (!fieldLoot) return missing > 0 ? 30 + 40 * (1 - arena.vitals.value / arena.vitals.max) : 0
      return missing >= loot.amount * botFieldLoot.healMissingShare
        ? botFieldLoot.healBase + botFieldLoot.healUrgency * missing / arena.vitals.max : 0
    }
    case 'armor': return armor && armor.value < armor.max ? 34 : 0
    case 'ammo': return arena.weaponControl.arsenal.slots.some(slot => !unlimitedReserve(slot.weapon)
      && slot.reserve < pilotWeapons[slot.weapon].magazine) ? 30 : 0
  }
}

export function botReport(bot: BotBrain, arena: Pilot): BotReport {
  return { seat: bot.seat, weapon: currentWeapon(arena).name, intent: `${bot.style} · ${bot.intent}`, target: bot.target?.seat ?? null,
    position: arena.movement.position, goal: bot.goal ?? null, route: bot.route, recoveries: bot.recoveries }
}
