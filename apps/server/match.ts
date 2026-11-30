import RAPIER from '@dimforge/rapier3d-compat'
import { vesperItems } from '../../packages/content/items/vesper'
import {
  neutralShops, patronHitbox, relicSites, vesperBoxes, vesperGenerators, vesperSeats, vesperTraversal,
} from '../../packages/content/maps/vesper'
import type { ArenaOptions, StructureTarget } from '../../packages/shared/combat/arena'
import { clamp, seconds, ticks, Vitals, type Damage } from '../../packages/shared/combat/rules'
import type { LoadoutCommand, ShopResult } from '../../packages/shared/items/loadout'
import {
  matchRules, PATRON_HEALTH, type ContestantStatus, type MatchEvent, type MatchPhase, type MatchRules,
  type MatchState, type Pickup, type RoundStatus, type SoloOptions,
} from '../../packages/shared/match/protocol'
import { flat, length, minus, plus, vec, type Vec3 } from '../../packages/shared/movement/math'
import { TICK } from '../../packages/shared/movement/tuning'
import { ArenaSession, type Operator } from './scrim'
import { encodeInput } from '../../packages/shared/scrim/protocol'
import { MatchBot, seededRandom } from './bot'

interface Contestant {
  id: string
  seat: number
  ready: boolean
  status: ContestantStatus
  patron: StructureTarget
  repaired: number
  lastSafe: Vec3
  lastKill: Map<string, number>
  retained?: Pick<Operator['arena'], 'kills' | 'deaths'> & { equipment: readonly string[] }
}

const shape = new RAPIER.Cylinder(patronHitbox.half.y, patronHitbox.half.x)
const inReach = (from: Vec3, to: Vec3, horizontal: number, vertical = 1.25) =>
  Math.abs(from.y - to.y) <= vertical && length(flat(minus(from, to))) <= horizontal

export class RelayMatch extends ArenaSession {
  status: RoundStatus = 'lobby'
  private round: number
  private startAt = 0
  private countdownUntil = 0
  private elapsed = 0
  private phase: MatchPhase = 'Awakening'
  private radius: number | null = null
  private winner: number | null = null
  private result: MatchState['result'] = null
  private readonly contestants = new Map<string, Contestant>()
  private readonly pickups = new Map<string, Pickup>()
  private notices: { to?: string; event: MatchEvent }[] = []
  private drop = 0
  private nextRelic = 0
  private relicWave = 0
  private readonly valueOf = new Map(vesperItems.map(item => [item.id, item.price.souls]))
  private readonly bots = new Map<string, MatchBot>()
  private readonly relicOffset: number
  debugBots = false

  constructor(private readonly rules: MatchRules = matchRules, private readonly solo?: SoloOptions, round = 1) {
    super({ seats: vesperSeats, boxes: vesperBoxes, items: vesperItems, sandbox: false })
    this.round = round
    this.relicOffset = solo ? Math.floor(seededRandom(solo.seed ^ 0x1ec1c)() * 4) : 0
  }

  startSolo(id: string) {
    if (!this.solo || !this.join(id, 0)) throw new Error('Solo match could not start.')
    const { bots, difficulty, seed } = this.solo
    for (let index = 0; index < bots; index++) {
      const seat = Math.round((index + 1) * vesperSeats.length / (bots + 1))
      const botId = 'bot-' + seat
      this.join(botId, seat)
      this.bots.set(botId, new MatchBot(seat, seed, difficulty))
    }
    this.beginRound()
  }

  override join(id: string, assignedSeat?: number) {
    if (this.status !== 'lobby' || this.contestants.has(id)) return false
    const seat = assignedSeat ?? vesperSeats.findIndex((_, index) =>
      ![...this.contestants.values()].some(player => player.seat === index))
    if (seat === -1 || !super.join(id, seat)) return false
    const patron: StructureTarget = {
      id: 'patron-' + seat, position: vesperSeats[seat].patron, center: patronHitbox.center, shape,
      health: new Vitals(PATRON_HEALTH),
      damageAllowed: attacker => this.status === 'live' && this.elapsed >= ticks(this.rules.protection) && attacker !== id,
      damaged: damage => {
        if (patron.health.dead) this.losePatron(player, this.contestants.get(damage.source))
        else this.notices.push({ to: id, event: { type: 'patronHit', seat } })
      },
    }
    const player: Contestant = {
      id, seat, ready: false, status: 'alive', patron, repaired: 0, lastSafe: vesperSeats[seat].spawn, lastKill: new Map(),
    }
    this.contestants.set(id, player)
    return true
  }

  override leave(id: string) {
    const player = this.contestants.get(id)
    const arena = this.operators.get(id)?.arena
    if (!player || !arena) return
    if (this.status === 'lobby' || this.status === 'countdown') {
      this.status = 'lobby'
      this.contestants.delete(id)
      for (const other of this.contestants.values()) other.ready = false
    } else {
      if (this.status === 'live') {
        this.dropRelics(player, arena.loadout.wallet)
        player.status = 'disconnected'
        this.losePatron(player)
        this.notices.push({ event: { type: 'eliminated', seat: player.seat } })
      }
      player.ready = false
      player.retained = { kills: arena.kills, deaths: arena.deaths, equipment: arena.loadout.owned }
    }
    super.leave(id)
    this.startRematchIfReady()
  }

  override dispose() {
    for (const id of this.operators.keys()) super.leave(id)
    this.contestants.clear()
    this.bots.clear()
  }

  ready(id: string, ready: boolean) {
    const player = this.contestants.get(id)
    if (this.solo || !player || !this.operators.has(id) || (this.status !== 'lobby' && this.status !== 'finished')) return
    player.ready = ready
    if (this.status === 'lobby' && this.operators.size === vesperSeats.length
      && [...this.contestants.values()].every(other => other.ready)) {
      this.status = 'countdown'
      this.countdownUntil = this.tick + ticks(this.rules.countdown)
    }
    this.startRematchIfReady()
  }

  protected override arenaOptions(id: string, seat: number): ArenaOptions {
    return {
      traversal: vesperTraversal, respawnTicks: ticks(this.rules.respawn),
      structures: () => [...this.contestants.values()].map(player => player.patron),
      onDeath: damage => this.died(id, damage),
      repairPatron: (amount, commit) => this.repair(id, seat, amount, commit),
    }
  }

  protected override canPlay() { return this.status === 'live' }

  protected override transact(player: Operator, command: LoadoutCommand): ShopResult {
    if (!this.shopAt(player)) return { ok: false, reason: 'Visit your active base shop or a neutral shop.' }
    return super.transact(player, command)
  }

  protected override beforeStep() {
    if (this.status === 'countdown' && this.tick >= this.countdownUntil) {
      this.beginRound()
    }
    if (this.status !== 'live') return
    this.elapsed = this.tick - this.startAt
    if (this.elapsed >= ticks(this.rules.suddenDeath) && this.phase !== 'Sudden death') {
      this.phaseChanged('Sudden death')
      for (const player of this.contestants.values()) this.losePatron(player)
    } else if (this.phase === 'Escalation' && this.elapsed >= ticks(this.rules.collapse)) this.phaseChanged('Collapse')
    else if (this.phase === 'Awakening' && this.elapsed >= ticks(this.rules.awakening)) this.phaseChanged('Escalation')

    if (this.phase === 'Sudden death') {
      const progress = clamp((this.elapsed - ticks(this.rules.suddenDeath)) / ticks(this.rules.contraction), 0, 1)
      this.radius = this.rules.initialRadius + (this.rules.finalRadius - this.rules.initialRadius) * progress
    }
    if (this.bots.size) this.driveBots()
  }

  private beginRound() {
    this.status = 'live'
    this.startAt = this.tick
    this.nextRelic = ticks(this.rules.relicStart)
  }

  private driveBots() {
    const players = [...this.operators.values()].map(({ seat, arena }) => ({
      seat, arena, patron: this.contestants.get(arena.id)!.patron.health.value,
    }))
    const pickups = [...this.pickups.values()]
    for (const [id, bot] of this.bots) {
      const operator = this.operators.get(id)
      if (!operator || operator.arena.player.dead) continue
      const patron = this.contestants.get(id)!.patron.health
      const input = bot.step(operator.arena, {
        tick: this.tick, elapsed: seconds(this.elapsed), protected: this.elapsed < ticks(this.rules.protection),
        radius: this.radius, shop: Boolean(this.shopAt(operator)), patronHit: patron.lastDamageAt,
        ownPatron: patron.value, pickups, rivals: players.filter(player => player.seat !== bot.seat),
      }, item => this.shop(id, { id: this.tick, command: { type: 'buy', item } }))
      this.input(id, encodeInput(this.tick, 0, input, true))
    }
  }

  protected override receivesSnapshots(id: string) { return !this.bots.has(id) }

  protected override afterStep() {
    if (this.status !== 'live') return
    this.advanceGenerators()
    for (const [id, operator] of this.operators) {
      const player = this.contestants.get(id)!
      const { arena } = operator
      if (arena.player.dead) continue
      player.status = 'alive'
      const position = arena.movement.position
      if (arena.movement.grounded && position.y >= -4.2) player.lastSafe = position
      if (this.radius !== null && length(flat(position)) > this.radius && this.elapsed % ticks(0.5) === 0) {
        arena.environmentDamage('storm', this.rules.stormDamage / 2)
        if (arena.player.dead) continue
      }
      if (this.healingAt(operator)) arena.player.heal(this.rules.healPerSecond * TICK)
      for (const [key, pickup] of this.pickups) {
        if (!this.stationNearby(operator, pickup.position, 1.45)) continue
        arena.loadout.wallet[pickup.currency] += pickup.amount
        this.pickups.delete(key)
        this.notices.push({ to: id, event: { type: 'resource', currency: pickup.currency, amount: pickup.amount } })
      }
    }
    const survivors = [...this.contestants.values()].filter(player =>
      player.status === 'alive' || player.status === 'respawning')
    if (survivors.length <= 1) this.finish(survivors[0]?.seat ?? null, survivors.length ? 'survival' : 'draw')
    else if (this.elapsed >= ticks(this.rules.hardLimit)) {
      // Resolve equal vitals by kills, then faction order.
      const score = (player: Contestant) => {
        const vitals = this.operators.get(player.id)!.arena.player
        return vitals.value + vitals.shield
      }
      survivors.sort((a, b) => score(b) - score(a)
        || this.operators.get(b.id)!.arena.kills - this.operators.get(a.id)!.arena.kills || a.seat - b.seat)
      this.finish(survivors[0].seat, 'limit')
    }
  }

  override snapshots() {
    const snapshots = super.snapshots()
    const seats: MatchState['seats'] = [...this.contestants.values()].sort((a, b) => a.seat - b.seat).map(player => {
      const arena = this.operators.get(player.id)?.arena
      const equipment = arena?.loadout.owned ?? player.retained?.equipment ?? []
      return {
        id: player.id, seat: player.seat, connected: Boolean(arena), status: player.status,
        patron: Math.ceil(player.patron.health.value), kills: arena?.kills ?? player.retained?.kills ?? 0,
        deaths: arena?.deaths ?? player.retained?.deaths ?? 0, equipment: [...equipment],
        value: equipment.reduce((sum, item) => sum + (this.valueOf.get(item) ?? 0), 0), ready: player.ready,
        bot: this.bots.has(player.id) || undefined,
      }
    })
    for (const [id, snapshot] of snapshots) {
      const operator = this.operators.get(id)!
      snapshot.match = {
        round: this.round, status: this.status, phase: this.phase, elapsed: seconds(this.elapsed),
        countdown: this.status === 'countdown' ? seconds(this.countdownUntil - this.tick) : 0,
        protectedFor: seconds(ticks(this.rules.protection) - this.elapsed),
        radius: this.radius, winner: this.winner, result: this.result, seats, pickups: [...this.pickups.values()],
        shop: this.shopAt(operator), healing: this.healingAt(operator),
        events: this.notices.filter(notice => !notice.to || notice.to === id).map(notice => notice.event),
        bots: this.debugBots ? [...this.bots].map(([id, bot]) => bot.report(this.operators.get(id)!.arena)) : undefined,
      }
    }
    this.notices = []
    return snapshots
  }

  private phaseChanged(phase: MatchPhase) {
    this.phase = phase
    this.notices.push({ event: { type: 'phase', phase } })
  }

  private advanceGenerators() {
    if (this.elapsed > 0 && this.elapsed % ticks(1) === 0) {
      for (const [id, { arena }] of this.operators) {
        if (!this.contestants.get(id)!.patron.health.dead) arena.loadout.wallet.souls += this.rules.patronSouls
      }
    }
    for (const { id, interval, ...pickup } of vesperGenerators) {
      if (this.elapsed >= ticks(interval) && this.elapsed % ticks(interval) === 0 && !this.pickups.has(id)) {
        this.pickups.set(id, { id, ...pickup })
      }
    }
    if (this.elapsed >= this.nextRelic) {
      // Each wave replaces missed deposits and opens a pair of diametrically opposite sites.
      for (const key of this.pickups.keys()) if (key.startsWith('relic-')) this.pickups.delete(key)
      const first = ((this.solo ? this.relicOffset : this.round - 1) + this.relicWave++) % 4
      for (const index of [first, first + 4]) {
        const id = 'relic-' + index
        this.pickups.set(id, { id, currency: 'relics', amount: 1, position: relicSites[index] })
      }
      this.nextRelic += ticks(this.rules.relicInterval)
    }
  }

  private stationNearby({ arena }: Operator, position: Vec3, radius = 2.6) {
    const from = arena.movement.position
    return inReach(from, position, radius)
      && arena.hasClearPath(plus(from, vec(0, 0.62)), plus(position, vec(0, 0.62)))
  }

  private shopAt(operator: Operator): MatchState['shop'] {
    const { seat, arena } = operator
    if (this.status !== 'live' || arena.player.dead) return null
    const patron = this.contestants.get(arena.id)!.patron
    if (!patron.health.dead && this.stationNearby(operator, vesperSeats[seat].shop)) return 'base'
    return neutralShops.some(position => this.stationNearby(operator, position)) ? 'neutral' : null
  }

  private healingAt(operator: Operator) {
    const { arena, seat } = operator
    return this.status === 'live' && !arena.player.dead && !this.contestants.get(arena.id)!.patron.health.dead
      && this.tick - arena.player.lastDamageAt >= ticks(this.rules.healDelay)
      && this.stationNearby(operator, vesperSeats[seat].heal)
  }

  private repair(id: string, seat: number, amount: number, commit: boolean) {
    const operator = this.operators.get(id)!
    const player = this.contestants.get(id)!
    const { health } = player.patron
    if (health.dead || !this.stationNearby(operator, vesperSeats[seat].patron, 4)) return 'Move beside your surviving Patron.'
    if (health.value >= health.max) return 'Patron already at full health.'
    if (player.repaired >= this.rules.repairLimit) return 'Patron repair limit reached.'
    const lastDamage = Math.max(health.lastDamageAt, operator.arena.player.lastDamageAt)
    if (this.tick - lastDamage < ticks(this.rules.repairDelay) || [...this.operators.values()].some(other =>
      other !== operator && !other.arena.player.dead && inReach(other.arena.movement.position, player.patron.position, 11, 7))) {
      return 'Clear the court and wait until combat subsides.'
    }
    if (commit) {
      const restored = Math.min(amount, this.rules.repairLimit - player.repaired, health.max - health.value)
      health.heal(restored)
      player.repaired += restored
    }
  }

  private died(id: string, damage: Damage) {
    const player = this.contestants.get(id)!
    const victim = this.operators.get(id)!.arena
    const killer = this.contestants.get(damage.source)
    if (killer && killer !== player) {
      const wallet = this.operators.get(killer.id)?.arena.loadout.wallet
      if (wallet) {
        const last = killer.lastKill.get(id) ?? -Infinity
        wallet.souls += this.tick - last < ticks(this.rules.repeatKillWindow) ? this.rules.killSouls / 3 : this.rules.killSouls
        killer.lastKill.set(id, this.tick)
      }
    }
    this.dropRelics(player, victim.loadout.wallet)
    if (player.patron.health.dead) this.eliminate(player)
    else player.status = 'respawning'
  }

  private dropRelics(player: Contestant, wallet: { relics: number }) {
    if (!wallet.relics) return
    const id = 'drop-' + ++this.drop
    this.pickups.set(id, { id, position: player.lastSafe, currency: 'relics', amount: wallet.relics })
    wallet.relics = 0
  }

  private losePatron(player: Contestant, attacker?: Contestant) {
    if (player.patron.health.dead && player.patron.health.respawnAt === 0) return
    player.patron.health.value = player.patron.health.respawnAt = 0
    const winner = attacker && this.operators.get(attacker.id)?.arena
    if (winner) winner.loadout.wallet.souls += this.rules.patronBounty
    this.notices.push({ event: { type: 'patronLost', seat: player.seat, attacker: attacker?.seat } })
    if (player.status === 'respawning' && this.operators.get(player.id)?.arena.player.dead) this.eliminate(player)
  }

  private eliminate(player: Contestant) {
    const arena = this.operators.get(player.id)?.arena
    if (arena) arena.player.respawnAt = 0
    player.status = 'eliminated'
    this.notices.push({ event: { type: 'eliminated', seat: player.seat } })
  }

  private finish(winner: number | null, result: MatchState['result']) {
    this.status = 'finished'
    this.winner = winner
    this.result = result
    for (const player of this.contestants.values()) player.ready = false
  }

  private startRematchIfReady() {
    if (this.solo || this.status !== 'finished' || !this.operators.size) return
    const returning = [...this.contestants.values()].filter(player => this.operators.has(player.id))
    if (!returning.every(player => player.ready)) return
    for (const { id } of returning) super.leave(id)
    this.round++
    this.status = 'lobby'
    this.phase = 'Awakening'
    this.elapsed = this.relicWave = this.drop = 0
    this.winner = this.radius = this.result = null
    this.contestants.clear()
    this.pickups.clear()
    this.notices = []
    for (const { id, seat } of returning) this.join(id, seat)
    if (returning.length === vesperSeats.length) {
      for (const { id } of returning) this.ready(id, true)
    }
  }
}
