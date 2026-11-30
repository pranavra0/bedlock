import RAPIER from '@dimforge/rapier3d-compat'
import { supplySites, yardContains, yardSeats } from '../../packages/content/maps/yard'
import { pilotWeapons, secondaryWeapons, type SecondaryWeapon } from '../../packages/content/weapons/pilot'
import type { ArenaOptions, StructureTarget } from '../../packages/shared/combat/arena'
import { seconds, ticks, Vitals, type Damage } from '../../packages/shared/combat/rules'
import { ffaRules, type FfaState, type Loot, type ProgressEvent, type Rank, type RoundStatus, type SoloOptions } from '../../packages/shared/match/ffa'
import { seededRandom } from '../../packages/shared/match/random'
import { length, minus, plus, vec, type Vec3 } from '../../packages/shared/movement/math'
import { encodeInput, type ShopRequest } from '../../packages/shared/match/protocol'
import { PilotBot } from './pilot-bot'
import { ArenaSession, type Operator } from './session'

type LootContents = { kind: 'weapon'; weapon: SecondaryWeapon } | { kind: 'chip' | 'credits' | 'health'; amount: number }
type FieldLoot = Loot & { expires: number; owner?: string; lockedUntil: number }
interface Supply {
  target: StructureTarget
  ground: Vec3
  landAt: number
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
  private readonly notices: { owner?: string; event: ProgressEvent }[] = []
  private readonly tieOrder: number[]
  private random: () => number
  private nextId = 0
  private supplyAt = 0
  private endAt = 0
  private candidate: string | null = null
  private round: number
  private snapshotState?: FfaState

  constructor(private readonly rules = ffaRules, private readonly solo?: SoloOptions, round = 1,
    private readonly seed = solo?.seed ?? Math.floor(Math.random() * 0x100000000)) {
    super(seed)
    this.round = round
    this.random = seededRandom(seed)
    const ties = yardSeats.map(() => this.random())
    this.tieOrder = yardSeats.map((_, index) => index).sort((a, b) => ties[a] - ties[b] || a - b)
  }

  startSolo(id: string) {
    if (!this.solo || !this.join(id, 0)) throw new Error('Solo match could not start.')
    const { bots, difficulty, seed } = this.solo
    for (let index = 0; index < bots; index++) {
      const seat = Math.round((index + 1) * yardSeats.length / (bots + 1))
      const id = 'bot-' + seat
      this.join(id, seat)
      this.bots.set(id, new PilotBot(seat, seed, difficulty))
    }
    this.beginRound()
  }

  override join(id: string, seat?: number) {
    if (this.status !== 'lobby' || !super.join(id, seat)) return false
    this.operators.get(id)!.arena.revision = this.round * 65536
    this.progress.set(id, { credits: this.rules.startingCredits, chips: 0, streak: 0 })
    this.operators.get(id)!.arena.player.resize(this.rules.baseHealth)
    return true
  }

  override leave(id: string) {
    this.votes.delete(id)
    this.bots.delete(id)
    this.progress.delete(id)
    super.leave(id)
    if (this.status === 'countdown' && this.operators.size < 2) this.status = 'lobby'
    if (this.status === 'live' && this.operators.size < 2) this.select()
    if (this.status === 'transition' && this.candidate === id) this.chooseCandidate()
    this.checkVotes()
  }

  override dispose() {
    for (const id of this.operators.keys()) super.leave(id)
    this.bots.clear()
    this.progress.clear()
    this.loot.clear()
    this.supplies.clear()
  }

  ready(id: string, ready: boolean) {
    if (this.solo || !this.operators.has(id) || this.status !== 'lobby' && this.status !== 'finished') return
    if (ready) this.votes.add(id)
    else this.votes.delete(id)
    this.checkVotes()
  }

  protected override arenaOptions(id: string): ArenaOptions {
    return {
      respawnTicks: ticks(this.rules.respawn), respawnSite: () => this.spawnSite(id),
      dropWeapon: (weapon, position) => this.scatter(this.operators.get(id)!, position, { kind: 'weapon', weapon }, id),
      structures: () => [...this.supplies.values()].map(supply => supply.target),
      onDeath: damage => this.died(id, damage),
    }
  }

  protected override transact({ arena }: Operator, request: ShopRequest) {
    const state = this.progress.get(arena.id)!
    const cost = pilotWeapons[request.weapon].price
    if (!arena.player.dead || arena.revision !== request.revision || arena.arsenal.secondary?.weapon === request.weapon
      || state.credits < cost) return false
    state.credits -= cost
    arena.setSecondary(request.weapon)
    return true
  }

  protected override canPlay() { return this.status === 'live' }
  protected override receivesSnapshots(id: string) { return !this.bots.has(id) }

  protected override beforeStep() {
    if (this.status === 'countdown' && this.tick >= this.endAt) this.beginRound()
    if (this.status === 'transition' && this.tick >= this.endAt) this.status = 'finished'
    if (this.status !== 'live') return
    this.advanceSupplies()
    const rivals = [...this.operators.values()]
    const pickups = [...this.loot.values()]
    const supplies = this.supplyStates()
    for (const [id, bot] of this.bots) {
      const player = this.operators.get(id)!
      const { arena, lastSequence, lastShop } = player
      if (arena.player.dead) {
        const weapon = bot.choosePurchase(arena.arsenal.secondary?.weapon, this.progress.get(id)!.credits, arena.revision)
        if (weapon) this.shop(id, { id: lastShop + 1, weapon, revision: arena.revision })
        continue
      }
      this.input(id, encodeInput(lastSequence + 1, 0, bot.command(arena, this.tick, rivals, pickups, supplies,
        this.progress.get(id)!.chips < this.rules.chipCap), true, arena.revision))
    }
  }

  protected override afterStep() {
    if (this.status !== 'live') return
    for (const [id, { arena }] of this.operators) {
      if (!arena.player.dead && arena.movement.grounded && yardContains(arena.movement.position)) {
        this.progress.get(id)!.lastGround = arena.movement.position
      }
    }
    this.collectLoot()
    if (this.tick >= this.endAt) this.select()
  }

  override snapshots() {
    this.snapshotState = {
      round: this.round, status: this.status,
      remaining: this.status === 'lobby' || this.status === 'finished' ? 0 : seconds(this.endAt - this.tick),
      ready: [...this.votes], candidate: this.candidate, ranking: this.ranking(),
      pickups: [...this.loot.values()].map(({ expires: _expires, owner: _owner, lockedUntil: _lock, ...pickup }) => pickup),
      supplies: this.supplyStates(),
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
      return right.chips - left.chips || b.arena.kills - a.arena.kills || a.arena.deaths - b.arena.deaths
        || this.tieOrder.indexOf(a.seat) - this.tieOrder.indexOf(b.seat)
    }).map(({ arena }) => {
      const { chips, streak } = this.progress.get(arena.id)!
      return { id: arena.id, chips, kills: arena.kills, deaths: arena.deaths, streak, bounty: streak >= this.rules.bountyThreshold ? this.streakPayout(streak) : 0 }
    })
  }

  private checkVotes() {
    if (this.status !== 'lobby' && this.status !== 'finished' || this.operators.size < 2
      || this.votes.size !== this.operators.size) return
    if (this.status === 'finished') {
      const players = [...this.operators].map(([id, player]) => ({ id, seat: player.seat }))
      this.round++
      this.candidate = null
      this.status = 'lobby'
      for (const { id, seat } of players) {
        super.leave(id)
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
    this.notices.length = 0
    this.nextId = 0
    this.candidate = null
    this.random = seededRandom(this.seed ^ Math.imul(this.round, 0x9e3779b9))
    this.status = 'live'
    this.endAt = this.tick + ticks(this.rules.duration)
    this.supplyAt = this.tick + ticks(this.rules.supplyInterval)
  }

  private select() {
    this.status = 'transition'
    this.endAt = this.tick + ticks(this.rules.transition)
    this.loot.clear()
    this.supplies.clear()
    for (const { arena } of this.operators.values()) {
      arena.arsenal.projectiles = []
      arena.clearBufferedInput()
    }
    this.chooseCandidate()
  }

  private chooseCandidate() {
    this.candidate = this.ranking()[0]?.id ?? null
    if (this.candidate) this.notices.push({ event: { type: 'selection' } })
  }

  private streakPayout(streak: number) {
    return Math.min(this.rules.bountyCap, streak * this.rules.bountyCredits)
  }

  private died(id: string, damage: Damage) {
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
    victim.arena.player.resize(this.rules.baseHealth + state.chips * this.rules.chipHealth)
    const at = victim.arena.movement.position
    for (let index = 0; index < drop; index++) this.scatter(victim, at, { kind: 'chip', amount: 1 })
  }

  private scatter({ arena, seat }: Operator, at: Vec3, contents: LootContents, owner?: string) {
    const angle = this.random() * Math.PI * 2
    const radius = 0.65 + this.random() * 1.03
    const offset = vec(Math.cos(angle) * radius, 0, Math.sin(angle) * radius)
    const lastGround = this.progress.get(arena.id)?.lastGround
    const attempts = [plus(at, offset), at]
    if (!owner && contents.kind === 'chip') {
      if (lastGround) attempts.push(plus(lastGround, offset), lastGround)
      attempts.push(yardSeats[seat].spawn)
    }
    for (const probe of attempts) {
      if (!yardContains(probe)) continue
      const position = arena.groundPosition(probe, 44)
      if (!position || !arena.canPlace(position, 0.1)) continue
      const id = ++this.nextId
      this.loot.set(id, { id, position, ...contents, owner, expires: this.tick + ticks(this.rules.lootLifetime),
        lockedUntil: this.tick + ticks(this.rules.pickupGrace) })
      return
    }
  }

  private collectLoot() {
    const players = [...this.operators.values()]
    for (const [id, pickup] of this.loot) {
      if (this.tick >= pickup.expires) {
        this.loot.delete(id)
        continue
      }
      for (let index = 0; index < players.length; index++) {
        const { arena } = players[(this.tick + index) % players.length]
        const at = arena.movement.position
        if (arena.player.dead || pickup.owner === arena.id && this.tick < pickup.lockedUntil
          || distance(at, pickup.position) > this.rules.pickupRadius
          || !arena.hasClearPath(plus(at, vec(0, 0.5)), pickup.position)) continue
        const state = this.progress.get(arena.id)!
        if (pickup.kind === 'weapon') {
          if (!arena.equipSecondary(pickup.weapon)) continue
        } else if (pickup.kind === 'chip') {
          if (state.chips >= this.rules.chipCap) continue
          state.chips = Math.min(this.rules.chipCap, state.chips + pickup.amount)
          arena.player.resize(this.rules.baseHealth + state.chips * this.rules.chipHealth)
        } else if (pickup.kind === 'credits') state.credits += pickup.amount
        else {
          if (arena.player.value >= arena.player.max) continue
          arena.player.heal(pickup.amount)
        }
        this.loot.delete(id)
        this.notices.push({ owner: arena.id, event: { type: 'pickup', kind: pickup.kind, position: pickup.position } })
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
    if (this.tick < this.supplyAt || this.supplies.size >= this.rules.supplyLimit) return
    this.supplyAt = this.tick + ticks(this.rules.supplyInterval)
    const players = [...this.operators.values()]
    const arena = players[0]?.arena
    if (!arena) return
    const offset = Math.floor(this.random() * supplySites.length)
    for (let index = 0; index < supplySites.length; index++) {
      const site = supplySites[(offset + index) % supplySites.length]
      const ground = arena.groundPosition(site, 1)
      if (!ground || players.some(({ arena }) => {
        const position = arena.movement.position
        return !arena.player.dead && groundDistance(position, ground) < 4
          && position.y >= ground.y - 1 && position.y <= ground.y + this.rules.supplyHeight + 2
      })
        || [...this.supplies.values()].some(supply => distance(supply.ground, ground) < 6)) continue
      const center = plus(ground, capsuleCenter)
      if (!arena.hasClearSweep(center, vec(0, 1), this.rules.supplyHeight, capsuleShape)) continue
      const id = 'capsule-' + ++this.nextId
      const target: StructureTarget = {
        id, shape: capsuleShape, center: capsuleCenter,
        position: plus(ground, vec(0, this.rules.supplyHeight)), health: new Vitals(this.rules.supplyHealth),
        damaged: damage => { if (target.health.dead) this.breakSupply(id, damage.source) },
      }
      this.supplies.set(id, { target, ground, landAt: this.tick + ticks(this.rules.supplyDescent) })
      return
    }
  }

  private breakSupply(id: string, attacker: string) {
    const supply = this.supplies.get(id)
    const player = this.operators.get(attacker)
    if (!supply || !player) return
    this.supplies.delete(id)
    const { ground, target } = supply
    const { supplyChipsMin, supplyChipsMax, supplyWeaponChance, supplyHealChance, supplyHeal,
      supplyCreditsMin, supplyCreditsMax } = this.rules
    const roll = (min: number, max: number) => min + Math.floor(this.random() * (max - min + 1))
    this.notices.push({ event: { type: 'supplyBreak', position: target.position } })
    for (let index = roll(supplyChipsMin, supplyChipsMax); index > 0; index--) this.scatter(player, ground, { kind: 'chip', amount: 1 })
    if (this.random() < supplyWeaponChance) {
      const weapon = secondaryWeapons[roll(0, secondaryWeapons.length - 1)]
      this.scatter(player, ground, { kind: 'weapon', weapon })
    }
    this.scatter(player, ground, this.random() < supplyHealChance ? { kind: 'health', amount: supplyHeal }
      : { kind: 'credits', amount: roll(supplyCreditsMin, supplyCreditsMax) })
  }

  private spawnSite(id: string) {
    const self = this.operators.get(id)!
    const rivals = [...this.operators.values()].filter(player => player !== self && !player.arena.player.dead)
    let best = yardSeats[self.seat]
    let bestScore = -Infinity
    for (let offset = 0; offset < yardSeats.length; offset++) {
      const site = yardSeats[(self.seat + offset) % yardSeats.length]
      const eye = plus(site.spawn, vec(0, 1.25))
      const score = rivals.reduce((min, { arena }) => {
        const point = plus(arena.movement.position, vec(0, 1.25))
        const aimDistance = distance(point, eye)
        const concealed = !self.arena.hasClearPath(point, eye)
        const rocket = arena.arsenal.projectiles.some(projectile => distance(projectile.position, eye) < 5)
        return Math.min(min, aimDistance + (concealed && aimDistance > 5 ? 45 : 0) - (rocket ? 120 : 0))
      }, 200)
      if (score <= bestScore) continue
      best = site
      bestScore = score
    }
    return best
  }
}
