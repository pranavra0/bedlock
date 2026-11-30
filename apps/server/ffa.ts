import { weaponSites, yardBoxes, yardContains, yardSeats } from '../../packages/content/maps/yard'
import type { SecondaryWeapon } from '../../packages/content/weapons/pilot'
import type { ArenaOptions } from '../../packages/shared/combat/arena'
import { seconds, ticks } from '../../packages/shared/combat/rules'
import type { LoadoutCommand } from '../../packages/shared/items/loadout'
import { ffaRules, type FfaState, type WeaponPickup } from '../../packages/shared/match/ffa'
import type { RoundStatus, SoloOptions } from '../../packages/shared/match/protocol'
import { length, minus, plus, vec, type Vec3 } from '../../packages/shared/movement/math'
import { encodeInput } from '../../packages/shared/scrim/protocol'
import { PilotBot } from './pilot-bot'
import { ArenaSession, type Operator } from './scrim'

interface FieldWeapon extends WeaponPickup {
  site?: number
  expires?: number
  owner?: string
  lockedUntil?: number
}

export class PilotFfa extends ArenaSession {
  status: RoundStatus = 'lobby'
  debugBots = false
  private readonly bots = new Map<string, PilotBot>()
  private readonly votes = new Set<string>()
  private readonly pickups = new Map<number, FieldWeapon>()
  private readonly siteReady = weaponSites.map(() => 0)
  private nextPickup = 0
  private endAt = 0
  private startsAt = 0
  private winner: string | null = null
  private round: number

  constructor(private readonly rules = ffaRules, private readonly solo?: SoloOptions, round = 1) {
    super({ seats: yardSeats, boxes: yardBoxes, items: [], sandbox: false, seed: solo?.seed })
    this.round = round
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

  override join(id: string, assignedSeat?: number) {
    if (this.status !== 'lobby' || !super.join(id, assignedSeat)) return false
    this.operators.get(id)!.arena.revision = this.round * 65536
    return true
  }

  override leave(id: string) {
    this.votes.delete(id)
    this.bots.delete(id)
    super.leave(id)
    if (this.status === 'countdown' && this.operators.size < 2) this.status = 'lobby'
    if (this.status === 'live' && this.operators.size < 2) this.finish(true)
    this.checkVotes()
  }

  override dispose() {
    for (const id of this.operators.keys()) super.leave(id)
    this.bots.clear()
    this.pickups.clear()
  }

  ready(id: string, ready: boolean) {
    if (this.solo || !this.operators.has(id) || this.status !== 'lobby' && this.status !== 'finished') return
    if (ready) this.votes.add(id)
    else this.votes.delete(id)
    this.checkVotes()
  }

  override shop(_id: string, _message: unknown) { return false }

  protected override transact(_player: Operator, _command: LoadoutCommand) {
    return { ok: false as const, reason: 'No shop in pilot free-for-all.' }
  }

  protected override arenaOptions(id: string): ArenaOptions {
    return { pilot: true, respawnTicks: ticks(this.rules.respawn), respawnSite: () => this.spawnSite(id),
      dropWeapon: (weapon, position) => this.drop(id, weapon, position) }
  }

  protected override canPlay() { return this.status === 'live' }

  protected override beforeStep() {
    if (this.status === 'countdown' && this.tick >= this.startsAt) this.beginRound()
    if (this.status !== 'live') return
    const rivals = [...this.operators.values()]
    const pickups = [...this.pickups.values()]
    for (const [id, bot] of this.bots) {
      const player = this.operators.get(id)!
      if (player.arena.player.dead) continue
      const command = encodeInput(player.lastSequence + 1, 0, bot.command(player.arena, this.tick, rivals, pickups), true)
      this.input(id, { ...command, revision: player.arena.revision })
    }
  }

  protected override afterStep() {
    if (this.status !== 'live') return
    this.collectWeapons()
    if (this.tick >= this.endAt) this.finish(false)
  }

  override snapshots() {
    const snapshots = super.snapshots()
    const state: FfaState = {
      round: this.round, status: this.status, remaining: this.status === 'live' ? seconds(this.endAt - this.tick) : 0,
      countdown: this.status === 'countdown' ? seconds(this.startsAt - this.tick) : 0,
      ready: [...this.votes], winner: this.winner, pickups: [...this.pickups.values()].map(({ id, position, weapon }) => ({ id, position, weapon })),
      ...(this.debugBots && { bots: [...this.bots].map(([id, bot]) => bot.report(this.operators.get(id)!.arena)) }),
    }
    for (const snapshot of snapshots.values()) snapshot.ffa = state
    return snapshots
  }

  private checkVotes() {
    if (this.operators.size < 2 || this.votes.size !== this.operators.size) return
    if (this.status === 'finished') {
      const players = [...this.operators].map(([id, player]) => ({ id, seat: player.seat }))
      this.round++
      this.status = 'lobby'
      for (const { id, seat } of players) {
        super.leave(id)
        this.join(id, seat)
      }
      this.winner = null
      this.pickups.clear()
    }
    if (this.status === 'lobby') {
      this.status = 'countdown'
      this.startsAt = this.tick + ticks(this.rules.countdown)
    }
  }

  private beginRound() {
    this.votes.clear()
    this.pickups.clear()
    this.siteReady.fill(this.tick)
    this.nextPickup = 0
    this.status = 'live'
    this.endAt = this.tick + ticks(this.rules.duration)
    this.populateSites()
  }

  private finish(disconnect: boolean) {
    const ordered = [...this.operators.values()].map(player => player.arena)
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)
    const [first, second] = ordered
    this.status = 'finished'
    this.winner = first && (disconnect || first.kills > (second?.kills ?? 0)
      || first.kills === second?.kills && first.deaths < second.deaths) ? first.id : null
  }

  private drop(owner: string, weapon: SecondaryWeapon, origin: Vec3) {
    if (!yardContains(origin)) return
    const position = this.operators.get(owner)?.arena.groundPosition(origin, 48)
    if (!position) return
    const id = ++this.nextPickup
    this.pickups.set(id, { id, position, weapon, owner, expires: this.tick + ticks(this.rules.droppedWeaponLifetime),
      lockedUntil: this.tick + ticks(this.rules.pickupGrace) })
  }

  private populateSites() {
    for (const [site, ready] of this.siteReady.entries()) {
      if (ready > this.tick) continue
      this.siteReady[site] = Infinity
      const id = ++this.nextPickup
      this.pickups.set(id, { id, site, ...weaponSites[site] })
    }
  }

  private collectWeapons() {
    this.populateSites()
    const contenders = [...this.operators.values()]
    for (const [id, pickup] of this.pickups) {
      if (pickup.expires && this.tick >= pickup.expires) {
        this.pickups.delete(id)
        continue
      }
      for (let offset = 0; offset < contenders.length; offset++) {
        const { arena } = contenders[(this.tick + offset) % contenders.length]
        const at = arena.movement.position
        if (pickup.owner === arena.id && this.tick < (pickup.lockedUntil ?? 0) || length(minus(at, pickup.position)) > this.rules.pickupRadius
          || !arena.hasClearPath(plus(at, vec(0, 0.32)), pickup.position) || !arena.equipSecondary(pickup.weapon)) continue
        this.pickups.delete(id)
        if (pickup.site !== undefined) this.siteReady[pickup.site] = this.tick + ticks(this.rules.weaponReturn)
        break
      }
    }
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
        const distance = length(minus(point, eye))
        const concealed = !self.arena.hasClearPath(point, eye)
        const rocket = arena.arsenal?.projectiles.some(projectile => length(minus(projectile.position, eye)) < 5)
        return Math.min(min, distance + (concealed && distance > 5 ? 45 : 0) - (rocket ? 120 : 0))
      }, 200)
      if (score <= bestScore) continue
      best = site
      bestScore = score
    }
    return best
  }
}
