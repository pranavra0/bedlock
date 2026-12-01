import { canPlace, groundPosition, hasClearPath, hasClearSweep } from '../../packages/shared/combat/terrain'
import { chargingMelee, equipSecondary, setSecondary } from '../../packages/shared/combat/weapons'
import { clearBufferedInput, resetForPhase, setAim, setRole, type ArenaOptions } from '../../packages/shared/combat/combatant'
import { equipAbility } from '../../packages/shared/combat/casting'
import { mechFire, mechRocket, mechShockwave, mechSwing, mechTelegraph } from '../../packages/shared/combat/mech'
import { propulsionScale } from '../../packages/shared/combat/status'
import type { StructureTarget } from '../../packages/shared/combat/hitboxes'
import RAPIER from '@dimforge/rapier3d-compat'
import { assaultSpawns, mechSpawn, sluiceContains, sluiceSeats, sluiceSupplies } from '../../packages/content/maps/sluice'
import { pilotWeapons, secondaryWeapons, type SecondaryWeapon } from '../../packages/content/weapons/pilot'
import { abilityIds, coreAbilityIds, pilotAbilities, type Ability } from '../../packages/content/abilities/pilot'
import { seconds, ticks, Vitals, type Damage } from '../../packages/shared/combat/rules'
import { ffaRules, supplyFlight, type FfaState, type Loot, type LootContents, type ProgressEvent, type Rank, type RoundStatus, type SoloOptions } from '../../packages/shared/match/ffa'
import { seededRandom } from '../../packages/shared/match/random'
import { pilotMovement } from '../../packages/shared/movement/pilot'
import { mechMovement } from '../../packages/shared/movement/mech'
import { length, minus, plus, scale, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import { TICK } from '../../packages/shared/movement/tuning'
import { encodeInput, type ShopRequest } from '../../packages/shared/match/protocol'
import { PilotBot } from './pilot-bot'
import { ArenaSession, type Operator } from './session'

type FieldLoot = Loot & { expires: number; owner?: string; lockedUntil: number }
interface Supply {
  target: StructureTarget
  ground: Vec3
  landAt: number
}
interface Delivery {
  id: string
  ground: Vec3
  release: Vec3
  releaseAt: number
  approach: number
  released: boolean
}
interface Progress {
  credits: number
  chips: number
  streak: number
  lastGround?: Vec3
}

const capsuleShape = new RAPIER.Ball(0.66)
const capsuleCenter = vec(0, 0.66)
const distance = (a: Vec3, b: Vec3) => length(minus(a, b))
const groundDistance = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z)

export class PilotFfa extends ArenaSession {
  status: RoundStatus = 'lobby'
  debugBots = false
  private readonly bots = new Map<string, PilotBot>()
  private readonly votes = new Set<string>()
  private readonly progress = new Map<string, Progress>()
  private readonly loot = new Map<number, FieldLoot>()
  private readonly supplies = new Map<string, Supply>()
  private readonly deliveries: Delivery[] = []
  private readonly notices: { owner?: string; event: ProgressEvent }[] = []
  private readonly disconnected = new Set<string>()
  private readonly tieOrder: number[]
  private random: () => number
  private abilityRandom: () => number
  private readonly abilityPool: Ability[] = []
  private readonly weaponPool: SecondaryWeapon[] = []
  private nextId = 0
  private supplyAt = 0
  private endAt = 0
  private candidate: string | null = null
  private round: number
  private snapshotState?: FfaState
  private bossHealth = 0
  private bossMaxHealth = 0
  private bossDamage: Record<string, number> = {}
  private bossResult?: FfaState['result']
  private bossFireAt = 0
  private mechHeat = 0
  private ventUntil = 0
  private volleyAt = 0
  private bossBlasts: { at: number; radius: number; damage: number; point: Vec3 }[] = []
  private boostAt = 0
  private closeAt = 0
  private mechKills = 0

  constructor(private readonly rules = ffaRules, private readonly solo?: SoloOptions, round = 1,
    private readonly seed = solo?.seed ?? Math.floor(Math.random() * 0x100000000)) {
    super(seed)
    this.round = round
    this.random = seededRandom(seed)
    this.abilityRandom = seededRandom(seed ^ 0x27d4eb2d)
    const ties = sluiceSeats.map(() => this.random())
    this.tieOrder = sluiceSeats.map((_, index) => index).sort((a, b) => ties[a] - ties[b] || a - b)
  }

  startSolo(id: string) {
    if (!this.solo || !this.join(id, 0)) throw new Error('Solo match could not start.')
    const { bots, difficulty, seed } = this.solo
    for (let index = 0; index < bots; index++) {
      const seat = Math.round((index + 1) * sluiceSeats.length / (bots + 1))
      const id = 'bot-' + seat
      this.join(id, seat)
      this.bots.set(id, new PilotBot(seat, seed, difficulty, this.solo.botMelee, this.solo.experimentalAbilities))
    }
    this.beginRound()
  }

  startPractice(id: string, side: 'pilot' | 'mech') {
    if (!this.solo || !this.join(id, 0)) throw new Error('Practice battle could not start.')
    const botId = 'bot-7'
    this.join(botId, 7)
    this.bots.set(botId, new PilotBot(7, this.seed, 'Normal'))
    this.status = 'transition'
    this.candidate = side === 'mech' ? id : botId
    this.bossResult = undefined
    this.beginBoss()
  }

  override join(id: string, seat?: number) {
    if (this.status !== 'lobby' || !super.join(id, seat)) return false
    this.operators.get(id)!.arena.life.revision = this.round * 65536
    this.progress.set(id, { credits: this.rules.startingCredits, chips: 0, streak: 0 })
    this.operators.get(id)!.arena.vitals.resize(this.rules.baseHealth)
    return true
  }

  override leave(id: string) {
    if (this.status === 'boss' && this.candidate === id) {
      this.disconnected.add(id)
      this.bots.set(id, new PilotBot(this.operators.get(id)!.seat, this.seed ^ this.round, 'Normal'))
      this.operators.get(id)!.queue.length = 0
      this.operators.get(id)!.lastInput = encodeInput(1, 0, this.idleFor(id), true, this.operators.get(id)!.arena.life.revision)
      return
    }
    this.votes.delete(id)
    this.bots.delete(id)
    this.progress.delete(id)
    super.leave(id)
    if (this.status === 'countdown' && this.operators.size < 2) this.status = 'lobby'
    if (this.status === 'live' && this.operators.size < 2) this.select()
    if (this.status === 'transition' && this.candidate === id) this.chooseCandidate()
    if (this.status === 'boss' && this.operators.size <= 1) this.finishBoss('mech')
    this.checkVotes()
  }

  override dispose() {
    super.dispose()
    this.bots.clear()
    this.progress.clear()
    this.loot.clear()
    this.supplies.clear()
    this.combat.structures.clear()
    this.deliveries.length = 0
  }

  ready(id: string, ready: boolean) {
    if (this.solo || !this.operators.has(id) || this.status !== 'lobby' && this.status !== 'finished') return
    if (ready) this.votes.add(id)
    else this.votes.delete(id)
    this.checkVotes()
  }

  protected override arenaOptions(id: string): ArenaOptions {
    return {
      experimentalCombat: this.solo?.experimentalAbilities,
      defensiveStarter: this.solo?.defensiveStarter,
      respawnTicks: ticks(this.rules.respawn), respawnSite: () => this.status === 'boss' ? this.assaultSpawn(id) : this.spawnSite(id),
      dropWeapon: (weapon, position) => this.scatter(this.operators.get(id)!, position, { kind: 'weapon', weapon }, id),
      onDeath: damage => this.died(id, damage),
      canDamage: (source, target) => this.canDamage(source, target),
      onDamaged: (damage, amount) => {
        if (damage.target === this.candidate && this.status === 'boss' && damage.source !== this.candidate) {
          this.bossDamage[damage.source] = (this.bossDamage[damage.source] ?? 0) + amount
          this.bossHealth = this.operators.get(this.candidate!)?.arena.vitals.value ?? 0
        }
      },
    }
  }

  protected override transact({ arena }: Operator, request: ShopRequest) {
    if (this.status !== 'live' || !arena.vitals.dead || arena.life.revision !== request.revision) return false
    const state = this.progress.get(arena.id)!
    if (request.ability && !this.solo?.experimentalAbilities && !coreAbilityIds.includes(request.ability)) return false
    const cost = request.weapon ? pilotWeapons[request.weapon].price : pilotAbilities[request.ability].price
    if (state.credits < cost) return false
    if (request.weapon) {
      if (arena.weapon.arsenal.secondary?.weapon === request.weapon) return false
      setSecondary(arena, request.weapon)
    } else if (!equipAbility(arena, request.ability, request.slot)) return false
    state.credits -= cost
    return true
  }

  protected override canPlay() { return this.status === 'live' || this.status === 'boss' }
  protected override receivesSnapshots(id: string) { return !this.bots.has(id) }

  protected override beforeStep() {
    if (this.status === 'countdown' && this.tick >= this.endAt) this.beginRound()
    if (this.status === 'transition' && this.tick >= this.endAt) this.beginBoss()
    if (this.status === 'boss' && this.tick >= this.endAt) this.finishBoss('mech')
    if (this.status !== 'live' && this.status !== 'boss') return
    if (this.status === 'boss') {
      this.driveBossBots()
      return
    }
    this.advanceSupplies()
    const rivals = [...this.operators.values()]
    const pickups = [...this.loot.values()]
    const supplies = this.supplyStates()
    for (const [id, bot] of this.bots) {
      const player = this.operators.get(id)!
      const { arena, lastSequence, lastShop } = player
      if (arena.vitals.dead) {
        const item = bot.choosePurchase(arena, this.progress.get(id)!.credits)
        if (item) this.shop(id, { id: lastShop + 1, ...item, revision: arena.life.revision })
        continue
      }
      this.input(id, encodeInput(lastSequence + 1, 0, bot.command(arena, this.tick, rivals, pickups, supplies,
        this.progress.get(id)!.chips < this.rules.chipCap), true, arena.life.revision))
    }
  }

  protected override afterStep() {
    if (this.status === 'boss') {
      this.resolveBossAttacks()
      if (this.status === 'boss' && this.bossHealth <= 0) this.finishBoss('pilots')
      return
    }
    if (this.status !== 'live') return
    for (const [id, { arena }] of this.operators) {
      if (!arena.vitals.dead && arena.movement.grounded && sluiceContains(arena.movement.position)) {
        this.progress.get(id)!.lastGround = arena.movement.position
      }
    }
    this.collectLoot()
    if (this.tick >= this.endAt) this.select()
  }

  override snapshots() {
    this.snapshotState = {
      round: this.round, status: this.status,
      remaining: this.status === 'lobby' ? 0 : seconds(this.endAt - this.tick),
      ready: [...this.votes], candidate: this.candidate, ranking: this.ranking(),
      bossHealth: this.bossHealth, bossMaxHealth: this.bossMaxHealth, bossDamage: { ...this.bossDamage },
      mechHeat: this.mechHeat,
      mechVolleyReady: Math.max(0, (this.volleyAt - this.tick) / 60),
      mechBoostReady: Math.max(0, (this.boostAt - this.tick) / 60),
      mechCloseReady: Math.max(0, (this.closeAt - this.tick) / 60),
      ...(this.bossResult && { result: this.bossResult }),
      experimentalAbilities: this.solo?.experimentalAbilities,
      pickups: [...this.loot.values()].map(({ expires: _expires, owner: _owner, lockedUntil: _lock, ...pickup }) => pickup),
      supplies: this.supplyStates(),
      deliveries: this.deliveries.map(({ id, release, releaseAt, approach, released }) => ({
        id, release, approach, time: (this.tick - releaseAt) * TICK, released,
      })),
      ...(this.debugBots && { bots: [...this.bots].map(([id, bot]) => bot.report(this.operators.get(id)!.arena)) }),
    }
    const snapshots = super.snapshots()
    this.notices.length = 0
    return snapshots
  }

  protected override progressFor(id: string) {
    return {
      ffa: this.snapshotState!,
      credits: this.progress.get(id)!.credits,
      progression: this.notices.filter(notice => !notice.owner || notice.owner === id).map(notice => notice.event),
    }
  }

  private ranking(): Rank[] {
    return [...this.operators.values()].sort((a, b) => {
      const left = this.progress.get(a.arena.id)!
      const right = this.progress.get(b.arena.id)!
      return right.chips - left.chips || b.arena.life.kills - a.arena.life.kills || a.arena.life.deaths - b.arena.life.deaths
        || this.tieOrder.indexOf(a.seat) - this.tieOrder.indexOf(b.seat)
    }).map(({ arena }) => {
      const { chips, streak } = this.progress.get(arena.id)!
      return { id: arena.id, chips, kills: arena.life.kills, deaths: arena.life.deaths, streak, bounty: streak >= this.rules.bountyThreshold ? this.streakPayout(streak) : 0 }
    })
  }

  private checkVotes() {
    const connected = this.operators.size - this.disconnected.size
    if (this.status !== 'lobby' && this.status !== 'finished' || connected < 2
      || this.votes.size !== connected) return
    if (this.status === 'finished') {
      const players = [...this.operators].filter(([id]) => !this.disconnected.has(id))
        .map(([id, player]) => ({ id, seat: player.seat }))
      this.round++
      this.candidate = null
      this.status = 'lobby'
      for (const id of [...this.operators.keys()]) super.leave(id)
      this.bots.clear()
      this.progress.clear()
      this.disconnected.clear()
      for (const { id, seat } of players) {
        this.join(id, seat)
      }
    }
    this.status = 'countdown'
    this.endAt = this.tick + ticks(this.rules.countdown)
  }

  private beginRound() {
    this.votes.clear()
    this.loot.clear()
    this.supplies.clear()
    this.combat.structures.clear()
    this.deliveries.length = 0
    this.notices.length = 0
    this.nextId = 0
    this.candidate = null
    this.bossResult = undefined
    this.bossDamage = {}
    this.bossHealth = this.bossMaxHealth = this.mechKills = 0
    this.mechHeat = this.bossFireAt = this.ventUntil = this.volleyAt = this.boostAt = this.closeAt = 0
    this.bossBlasts = []
    this.random = seededRandom(this.seed ^ Math.imul(this.round, 0x9e3779b9))
    this.abilityRandom = seededRandom(this.seed ^ Math.imul(this.round, 0x27d4eb2d))
    this.abilityPool.length = this.weaponPool.length = 0
    this.status = 'live'
    this.endAt = this.tick + ticks(this.rules.duration)
    this.supplyAt = this.tick + ticks(this.rules.supplyInterval)
  }

  private select() {
    this.status = 'transition'
    this.endAt = this.tick + ticks(this.rules.transition)
    this.loot.clear()
    this.supplies.clear()
    this.combat.structures.clear()
    this.deliveries.length = 0
    for (const { arena } of this.operators.values()) {
      resetForPhase(arena)
    }
    this.chooseCandidate()
    const candidate = this.candidate && this.operators.get(this.candidate)
    if (candidate) {
      const arena = candidate.arena
      if (this.status !== 'transition' || arena.role !== 'mech') arena.life.revision++
      setRole(arena, 'mech')
      arena.movement.reset(mechSpawn)
      setAim(arena, { yaw: 0, pitch: 0, ads: false, shoulder: 1 })
      arena.vitals.reset()
      this.bossMaxHealth = Math.max(this.rules.bossHealthFloor,
        this.rules.bossHealthPerPilot * Math.max(1, this.operators.size - 1))
      arena.vitals.resize(this.bossMaxHealth)
      arena.vitals.value = this.bossMaxHealth
    }
  }

  private beginBoss() {
    const mech = this.candidate && this.operators.get(this.candidate)
    if (!mech) { this.chooseCandidate(); if (!this.candidate) { this.finishBoss('draw'); return }; return }
    const opponents = Math.max(1, this.operators.size - 1)
    this.bossMaxHealth = Math.max(this.rules.bossHealthFloor, this.rules.bossHealthPerPilot * opponents)
    this.bossHealth = this.bossMaxHealth
    this.bossDamage = {}
    this.endAt = this.tick + ticks(this.rules.bossDuration)
    this.status = 'boss'
    for (const [id, player] of this.operators) {
      const arena = player.arena
      arena.life.revision++
      resetForPhase(arena)
      setRole(arena, id === this.candidate ? 'mech' : 'pilot')
      if (id === this.candidate) {
        arena.movement.setProfile(mechMovement)
        arena.movement.reset(mechSpawn)
        setAim(arena, { yaw: 0, pitch: 0, ads: false, shoulder: 1 })
        arena.vitals.reset()
        arena.vitals.resize(this.bossMaxHealth)
        arena.vitals.value = this.bossMaxHealth
      } else {
        arena.movement.setProfile(pilotMovement)
        const { spawn: assault, yaw } = this.assaultSpawn(id)
        arena.movement.reset(assault)
        setAim(arena, { yaw, pitch: 0, ads: false, shoulder: 1 })
        arena.vitals.resize(this.rules.baseHealth + this.progress.get(id)!.chips * this.rules.chipHealth)
        arena.vitals.value = arena.vitals.max
        arena.vitals.respawnAt = 0
        arena.life.protectedUntil = this.tick + ticks(1.2)
      }
      player.queue.length = 0
      player.lastInput = encodeInput(player.lastSequence + 1, 0, this.idleFor(id), true, arena.life.revision)
      player.lastInputAt = this.tick
      player.history.clear()
    }
    this.volleyAt = this.boostAt = this.closeAt = 0
    this.bossBlasts = []
    this.mechHeat = 0
    this.ventUntil = 0
  }

  private idleFor(id: string) {
    const arena = this.operators.get(id)!.arena
    return { movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, crouch: false },
      combat: { fire: false, reload: false, melee: false, meleePressed: false }, aim: arena.aim.input }
  }

  private canDamage(source: string, target: string) {
    if (this.status !== 'boss') return true
    return (source === this.candidate) !== (target === this.candidate)
  }

  private assaultSpawn(id: string) {
    const player = this.operators.get(id)
    if (!player) return sluiceSeats[0]
    const spawn = groundPosition(player.arena, assaultSpawns[player.seat], 4) ?? assaultSpawns[player.seat]
    const towardMech = minus(mechSpawn, spawn)
    return { spawn, yaw: Math.atan2(-towardMech.x, -towardMech.z) }
  }

  private finishBoss(winner: 'pilots' | 'mech' | 'draw') {
    if (this.status === 'finished') return
    this.status = 'finished'
    this.endAt = this.tick + ticks(this.rules.resultDuration)
    this.bossResult = { winner, mech: this.candidate, mechKills: this.mechKills, damage: { ...this.bossDamage } }
    for (const player of this.operators.values()) {
      clearBufferedInput(player.arena)
      player.queue.length = 0
      player.arena.weapon.arsenal.projectiles = []
      player.arena.life.revision++
    }
  }

  private driveBossBots() {
    const mech = this.candidate && this.operators.get(this.candidate)
    if (!mech) return
    const rivals = [...this.operators.values()].filter(player => player !== mech)
    for (const [id, bot] of this.bots) {
      const player = this.operators.get(id)
      if (!player || player.arena.vitals.dead) continue
      const { arena, lastSequence } = player
      let command
      if (id === this.candidate) {
        const target = [...rivals].filter(p => !p.arena.vitals.dead)
          .sort((a, b) => distance(arena.movement.position, a.arena.movement.position) - distance(arena.movement.position, b.arena.movement.position))[0]
        if (!target) continue
        const aim = unit(minus(plus(target.arena.movement.position, vec(0, 0.9)), plus(arena.movement.position, vec(0, 4.8))))
        const yaw = Math.atan2(-aim.x, -aim.z)
        const pitch = Math.asin(Math.max(-1, Math.min(1, aim.y)))
        command = { movement: { wish: unit(minus(target.arena.movement.position, arena.movement.position)), facing: vec(-Math.sin(yaw), 0, -Math.cos(yaw)), boost: distance(arena.movement.position, target.arena.movement.position) > 17 && this.tick >= this.boostAt, jump: false, crouch: false },
          aim: { yaw, pitch, ads: distance(arena.movement.position, target.arena.movement.position) < 18, shoulder: 1 },
          combat: { fire: this.tick % 14 < 11, reload: distance(arena.movement.position, target.arena.movement.position) < 6 && !chargingMelee(arena), melee: false, meleePressed: distance(arena.movement.position, target.arena.movement.position) < 6 } }
      } else {
        command = bot.command(arena, this.tick, [{ seat: mech.seat, arena: mech.arena }], [], [], false)
      }
      this.input(id, encodeInput(lastSequence + 1, 0, command, true, arena.life.revision))
    }
  }

  private resolveBossAttacks() {
    const mech = this.candidate && this.operators.get(this.candidate)
    if (!mech) return
    const arena = mech.arena
    const action = mech.currentInput
    this.mechHeat = Math.max(0, this.mechHeat - 0.4)
    if (this.mechHeat >= 100) this.ventUntil = Math.max(this.ventUntil, this.tick + ticks(1.4))
    if (action.combat.fire && this.tick >= this.bossFireAt && this.tick >= this.ventUntil) {
      this.bossFireAt = this.tick + ticks(0.18)
      mechFire(arena, 18)
      this.mechHeat = Math.min(100, this.mechHeat + 8)
    }
    if (action.aim.ads && this.tick >= this.volleyAt) {
      this.volleyAt = this.tick + ticks(8)
      const pose = arena.aim.rig.pose(arena.movement, arena.movement.position, arena.aim.input, arena.aim.recoil)
      const volleyPoint = plus(pose.origin, scale(pose.direction, 24))
      const side = unit(vec(-pose.direction.z, 0, pose.direction.x))
      for (const index of [-1, 0, 1]) {
        const point = plus(volleyPoint, scale(side, index * 2.6))
        const duration = 0.72 + (index + 1) * 0.16
        const from = plus(plus(arena.movement.position, vec(0, arena.movement.height * 0.74)), scale(side, 2.5))
        mechRocket(arena, from, point, duration, 4.8, 55)
        mechTelegraph(arena, point, 4.8)
      }
    }
    for (const blast of this.bossBlasts.filter(item => item.at <= this.tick)) {
      mechShockwave(arena, blast.point, blast.radius, blast.damage)
      this.bossBlasts.splice(this.bossBlasts.indexOf(blast), 1)
    }
    if (action.combat.meleePressed && this.tick >= this.closeAt) {
      this.closeAt = this.tick + ticks(10)
      const direction = arena.aim.rig.pose(arena.movement, arena.movement.position, arena.aim.input, arena.aim.recoil).direction
      const offset = plus(arena.movement.position, scale(unit(vec(direction.x, 0, direction.z)), 5))
      const point = groundPosition(arena, offset, 8) ?? offset
      mechSwing(arena, direction, 9)
      mechTelegraph(arena, point, 9)
      this.bossBlasts.push({ at: this.tick + ticks(0.72), radius: 9, damage: 78, point })
    }
    if (action.movement.boost && this.tick >= this.boostAt) {
      this.boostAt = this.tick + ticks(6)
      const direction = unit(plus(action.movement.wish, vec(0, 0.25)))
      arena.movement.impulse(scale(direction, 9 * propulsionScale(arena)))
    }
    if (arena.vitals.dead) this.finishBoss('pilots')
  }

  private chooseCandidate() {
    this.candidate = this.ranking()[0]?.id ?? null
    if (this.candidate) this.notices.push({ event: { type: 'selection' } })
  }

  private streakPayout(streak: number) {
    return Math.min(this.rules.bountyCap, streak * this.rules.bountyCredits)
  }

  private died(id: string, damage: Damage) {
    if (this.status === 'boss') {
      if (id === this.candidate) this.finishBoss('pilots')
      else if (damage.source === this.candidate) this.mechKills++
      return
    }
    const victim = this.operators.get(id)!
    const state = this.progress.get(id)!
    const killer = damage.source !== id ? this.progress.get(damage.source) : undefined
    if (killer) {
      killer.streak++
      killer.credits += this.rules.killCredits + Math.min(this.rules.streakCap, killer.streak * this.rules.streakCredits)
        + this.streakPayout(state.streak)
      if (killer.streak === this.rules.bountyThreshold) {
        this.notices.push({ event: { type: 'bounty', position: this.operators.get(damage.source)!.arena.movement.position } })
      }
    }
    state.streak = 0
    state.credits += this.rules.deathCredits
    const drop = Math.ceil(state.chips / 3)
    state.chips -= drop
    victim.arena.vitals.resize(this.rules.baseHealth + state.chips * this.rules.chipHealth)
    const at = victim.arena.movement.position
    for (let index = 0; index < drop; index++) this.scatter(victim, at, { kind: 'chip', amount: 1 })
  }

  private scatter({ arena, seat }: Operator, at: Vec3, contents: LootContents, owner?: string) {
    const random = contents.kind === 'ability' ? this.abilityRandom : this.random
    const angle = random() * Math.PI * 2
    const radius = contents.kind === 'ability' ? 1.85 + random() * 0.55 : 0.65 + random() * 1.03
    const offset = vec(Math.cos(angle) * radius, 0, Math.sin(angle) * radius)
    const lastGround = this.progress.get(arena.id)?.lastGround
    const attempts = [plus(at, offset), at]
    if (!owner && contents.kind === 'chip') {
      if (lastGround) attempts.push(plus(lastGround, offset), lastGround)
      attempts.push(sluiceSeats[seat].spawn)
    }
    for (const probe of attempts) {
      if (!sluiceContains(probe)) continue
      const position = groundPosition(arena, probe, 44)
      if (!position || !canPlace(arena, position, 0.1)) continue
      const id = ++this.nextId
      this.loot.set(id, { id, position, ...contents, owner, expires: this.tick + ticks(this.rules.lootLifetime),
        lockedUntil: this.tick + ticks(this.rules.pickupGrace) })
      return
    }
  }

  private collectLoot() {
    const players = [...this.operators.values()]
    const swapped = new Set<string>()
    for (const [id, pickup] of this.loot) {
      if (this.tick >= pickup.expires) {
        this.loot.delete(id)
        continue
      }
      for (let index = 0; index < players.length; index++) {
        const { arena, currentInput } = players[(this.tick + index) % players.length]
        const at = arena.movement.position
        if (arena.vitals.dead || pickup.owner === arena.id && this.tick < pickup.lockedUntil
          || distance(at, pickup.position) > this.rules.pickupRadius
          || !hasClearPath(arena, plus(at, vec(0, 0.5)), pickup.position)) continue
        const state = this.progress.get(arena.id)!
        if (pickup.kind === 'weapon') {
          if (!equipSecondary(arena, pickup.weapon)) continue
        } else if (pickup.kind === 'ability') {
          const replace = currentInput.combat.replaceAbility && !swapped.has(arena.id) ? currentInput.combat.abilitySlot : undefined
          if (!equipAbility(arena, pickup.ability, replace)) continue
          if (replace !== undefined) swapped.add(arena.id)
        } else if (pickup.kind === 'chip') {
          if (state.chips >= this.rules.chipCap) continue
          state.chips = Math.min(this.rules.chipCap, state.chips + pickup.amount)
          arena.vitals.resize(this.rules.baseHealth + state.chips * this.rules.chipHealth)
        } else if (pickup.kind === 'credits') state.credits += pickup.amount
        else {
          if (arena.vitals.value >= arena.vitals.max) continue
          arena.vitals.heal(pickup.amount)
        }
        this.loot.delete(id)
        const event: ProgressEvent = pickup.kind === 'ability'
          ? { type: 'pickup', kind: 'ability', ability: pickup.ability, position: pickup.position }
          : { type: 'pickup', kind: pickup.kind, position: pickup.position }
        this.notices.push({ owner: arena.id, event })
        break
      }
    }
  }

  private supplyStates() {
    return [...this.supplies.values()].map(({ target, ground }) => ({
      id: target.id, position: target.position, height: target.position.y - ground.y,
      health: target.health.value, maxHealth: target.health.max,
    }))
  }

  private advanceSupplies() {
    for (const supply of this.supplies.values()) {
      if (this.tick > supply.landAt) continue
      const height = this.rules.supplyHeight * (supply.landAt - this.tick) / ticks(this.rules.supplyDescent)
      supply.target.position = plus(supply.ground, vec(0, height))
      if (this.tick === supply.landAt) this.notices.push({ event: { type: 'supplyArrival', position: supply.ground } })
    }
    while (this.deliveries.length && this.tick >= this.deliveries[0].releaseAt + ticks(supplyFlight.departure)) {
      this.deliveries.shift()
    }
    const interval = Math.max(1, ticks(this.rules.supplyInterval))
    const lead = Math.min(ticks(supplyFlight.approach), Math.floor(interval / 2))
    const releaseAt = Math.max(this.supplyAt, this.tick + lead)
    if (this.tick >= this.supplyAt - lead && releaseAt < this.endAt && this.supplies.size < this.rules.supplyLimit) {
      this.supplyAt = releaseAt + interval
      this.dispatchSupply(releaseAt)
    }

    for (const delivery of this.deliveries) {
      if (delivery.releaseAt !== this.tick || this.supplyOverlapsPilot(delivery.release, 1.35, 2.2, 1.35)) continue
      const { id, ground, release } = delivery
      const target: StructureTarget = {
        id, shape: capsuleShape, center: capsuleCenter,
        position: release, health: new Vitals(this.rules.supplyHealth),
        damaged: damage => { if (target.health.dead) this.breakSupply(id, damage.source) },
      }
      this.supplies.set(id, { target, ground, landAt: this.tick + ticks(this.rules.supplyDescent) })
      this.combat.structures.set(id, target)
      delivery.released = true
    }
  }

  private supplyOverlapsPilot(point: Vec3, radius: number, below: number, above: number) {
    for (const { arena } of this.operators.values()) {
      const position = arena.movement.position
      if (!arena.vitals.dead && groundDistance(position, point) < radius
        && position.y >= point.y - below && position.y <= point.y + above) return true
    }
    return false
  }

  private dispatchSupply(releaseAt: number) {
    const arena = this.operators.values().next().value?.arena
    if (!arena) return
    const offset = Math.floor(this.random() * sluiceSupplies.length)
    for (let index = 0; index < sluiceSupplies.length; index++) {
      const site = sluiceSupplies[(offset + index) % sluiceSupplies.length]
      const ground = groundPosition(arena, site, 1)
      if (!ground || this.supplyOverlapsPilot(ground, 4, 1, this.rules.supplyHeight + 2)
        || [...this.supplies.values()].some(supply => distance(supply.ground, ground) < 6)) continue
      const center = plus(ground, capsuleCenter)
      if (!hasClearSweep(arena, center, vec(0, 1), this.rules.supplyHeight, capsuleShape)) continue
      this.deliveries.push({ id: 'capsule-' + ++this.nextId, ground,
        release: plus(ground, vec(0, this.rules.supplyHeight)), releaseAt, approach: seconds(releaseAt - this.tick),
        released: false })
      return
    }
  }

  private breakSupply(id: string, attacker: string) {
    const supply = this.supplies.get(id)
    const player = this.operators.get(attacker)
    if (!supply || !player) return
    this.supplies.delete(id)
    this.combat.structures.delete(id)
    const { ground, target } = supply
    const { supplyChipsMin, supplyChipsMax, supplyWeaponChance, supplyHealChance, supplyHeal,
      supplyCreditsMin, supplyCreditsMax } = this.rules
    const roll = (min: number, max: number) => min + Math.floor(this.random() * (max - min + 1))
    this.notices.push({ event: { type: 'supplyBreak', position: target.position } })
    for (let index = roll(supplyChipsMin, supplyChipsMax); index > 0; index--) this.scatter(player, ground, { kind: 'chip', amount: 1 })
    if (this.random() < supplyWeaponChance) {
      if (!this.weaponPool.length) this.weaponPool.push(...secondaryWeapons)
      const weapon = this.weaponPool.splice(roll(0, this.weaponPool.length - 1), 1)[0]
      this.scatter(player, ground, { kind: 'weapon', weapon })
    }
    this.scatter(player, ground, this.random() < supplyHealChance ? { kind: 'health', amount: supplyHeal }
      : { kind: 'credits', amount: roll(supplyCreditsMin, supplyCreditsMax) })
    if (!this.abilityPool.length) this.abilityPool.push(...(this.solo?.experimentalAbilities ? abilityIds : coreAbilityIds))
    const ability = this.abilityPool.splice(Math.floor(this.abilityRandom() * this.abilityPool.length), 1)[0]
    this.scatter(player, ground, { kind: 'ability', ability })
  }

  private spawnSite(id: string) {
    const self = this.operators.get(id)!
    const rivals = [...this.operators.values()].filter(player => player !== self && !player.arena.vitals.dead)
    let best = sluiceSeats[self.seat]
    let bestScore = -Infinity
    for (let offset = 0; offset < sluiceSeats.length; offset++) {
      const site = sluiceSeats[(self.seat + offset) % sluiceSeats.length]
      const eye = plus(site.spawn, vec(0, 1.25))
      const score = rivals.reduce((min, { arena }) => {
        const point = plus(arena.movement.position, vec(0, 1.25))
        const aimDistance = distance(point, eye)
        const concealed = !hasClearPath(self.arena, point, eye)
        const rocket = arena.weapon.arsenal.projectiles.some(projectile => distance(projectile.position, eye) < 5)
        return Math.min(min, aimDistance + (concealed && aimDistance > 5 ? 45 : 0) - (rocket ? 120 : 0))
      }, 200)
      if (score <= bestScore) continue
      best = site
      bestScore = score
    }
    return best
  }
}
