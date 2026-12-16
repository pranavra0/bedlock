import { infiltrator } from './infiltration-bot'
import type { BotDifficulty } from './ffa'
import { applyDamage } from '../combat/damage'
import type { Pilot } from '../combat/combatant'
import { defaultInfiltrationMap, rules as r, type InfiltrationMap } from '../../content/match/spies'
import { directionOf, facingOf, validateAim } from '../combat/aim'
import { traceShot } from '../combat/hitboxes'
import { createCombatWorld, practicePolicy, spawnPilot } from '../combat/world'
import { health, ownership, transform } from '../combat/components'
import { resetVitals, ticks } from '../combat/rules'
import { component, type Entity } from '../ecs/world'
import { dot, flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { cameraDistance, type MovementMotor, resetMovement, slideAgainstTerrain } from '../movement/motor'
import { driveOnGround, updateCrouch } from '../movement/locomotion'
import { TICK } from '../movement/tuning'
import { addStageCollider, distanceToTerrain, hasClearPath, removeStageCollider } from '../physics/stage'

import { equipmentRules as g, gear, mercWeapons, readLoadout, throwable, type Gear, type Loadout } from '../../content/match/infiltration-gear'
import { advanceFlights, spawnFlight } from '../combat/projectiles'

export const idle = {
  seq: 0,
  yaw: 0,
  pitch: 0,
  x: 0,
  z: 0,
  sprint: false,
  crouch: false,
  jump: false,
  use: false,
  fire: false,
  light: false,
  vision: 0,
  gadget: 0,
  reload: false,
  walk: false,
  alternate: 0,
  exit: false,
  zoom: false,
  melee: false,
  signal: false,
}
export type Command = typeof idle
export function readCommand(raw: unknown): Command | undefined {
  if (!raw || typeof raw !== 'object') return
  const c = raw as Command
  if (!Number.isSafeInteger(c.seq) || c.seq <= 0) return
  const { yaw, pitch } = validateAim({ ...c, ads: false, shoulder: 1 })
  const axis = (n: number) => Number.isFinite(n) ? Math.max(-1, Math.min(1, n)) : 0
  return {
    seq: c.seq,
    yaw,
    pitch,
    x: axis(c.x),
    z: axis(c.z),
    sprint: !!c.sprint,
    crouch: !!c.crouch,
    jump: !!c.jump,
    use: !!c.use,
    fire: !!c.fire,
    light: !!c.light,
    vision: c.vision === 1 || c.vision === 2 ? c.vision : 0,
    gadget: [1, 2, 3, 4].includes(c.gadget) ? c.gadget : 0,
    reload: !!c.reload,
    walk: !!c.walk,
    alternate: c.alternate === 1 || c.alternate === 2 ? c.alternate : 0,
    exit: !!c.exit,
    zoom: !!c.zoom,
    melee: !!c.melee,
    signal: !!c.signal,
  }
}
export function eye(m: { position: Vec3; height: number }) {
  return plus(m.position, vec(0, m.height - .19))
}
export function move(m: MovementMotor, c: Command, spy: boolean, slowed = false, map = defaultInfiltrationMap) {
  updateCrouch(m, spy && c.crouch)
  const low = m.height < m.tuning.standingHeight
  const run = !low && c.sprint && !slowed && !c.walk && !c.zoom
  const speed = (low ? r.crawl : (spy ? r.spySpeed : r.mercSpeed) * (run ? r.sprint : c.walk || c.zoom ? r.walk : 1)) * (slowed ? .45 : 1)
  const wish = plus(scale(facingOf(c.yaw), c.z), scale(facingOf(c.yaw - Math.PI / 2), c.x))
  const heading = scale(wish, 1 / Math.max(1, length(wish)))
  const before = m.position
  const forward = facingOf(c.yaw)
  const wall = (y: number) => distanceToTerrain(m.physics.world, plus(before, vec(0, y)), forward, 1) < .62
  const grip = spy && c.jump && !low && !slowed
  const rail = grip && map.grips.find(p => Math.abs(before.x - p.x) < p.half &&
    Math.abs(before.z - p.z) < p.depth && before.y < p.maxY && before.y > p.minY)
  const climb = grip && !rail && (wall(.01) || wall(.75) || wall(1.25))
  const jump = m.grounded && c.jump && !low && !m.jumpBuffer
  m.jumpBuffer = Number(c.jump)
  if (rail) {
    m.velocity = vec(heading.x * r.crawl, (rail.y - .53 - m.height - before.y) * r.gripSpeed, (rail.z - before.z) * 10)
  } else if (climb) {
    // Release forward at the lip to hang. Letting go of Space drops the grip.
    const hanging = !wall(1.55) && !m.grounded && c.z <= 0
    m.velocity = plus(scale(forward, wall(.26) ? .4 : 2), vec(0, hanging ? 0 : r.climb))
    if (hanging) m.velocity = scale(facingOf(c.yaw - Math.PI / 2), c.x * r.ledgeShimmy)
  } else if (m.grounded && !jump) {
    driveOnGround(m, heading, speed * length(heading), 1, (spy ? r.acceleration : r.mercAcceleration) / m.tuning.groundAcceleration)
  } else {
    const vy = jump ? (spy ? r.jump : r.jump * .62) : m.velocity.y - r.gravity * TICK
    m.velocity = plus(scale(heading, speed), vec(0, low ? Math.max(-r.dropSpeed, vy) : vy))
  }
  slideAgainstTerrain(m, scale(m.velocity, TICK), m.grounded && !jump && !climb && !rail)
  m.mode = rail || climb ? 'Mantle' : !m.grounded ? 'Airborne' : low ? 'Crouch' : run ? 'Run' : 'Idle'
  return run && m.grounded && length(flat(minus(m.position, before))) > .03
}
export function behind(from: Vec3, to: Vec3, yaw: number) {
  const delta = minus(to, from)
  return length(delta) <= r.rearRange && dot(unit(flat(delta)), facingOf(yaw)) > r.rearDot
}
type Feed = { point: Vec3; yaw: number; pitch: number }
type SoundKind = 'step' | 'shot' | 'alarm' | 'blast'
type Evidence = { bearing: number; distance: number; elevation: number; tick: number; kind: SoundKind; muffled: boolean }
type Contact = { bearing: number; range: number; elevation: number; kind: 'heart' | 'tag' | 'alarm' }
type Hit = { source: Entity; target: Entity; damage?: number; stun?: number }

function agent(slot: number, pilot: Pilot, spy: boolean, loadout = readLoadout(undefined)) {
  const weapon = loadout.weapon
  const kit = loadout[spy ? 'spy' : 'merc']
  return {
    slot, pilot, spy, loadout, kit, weapon, motor: pilot.movement,
    bot: false, life: 0, cmd: idle, queue: [] as Command[], last: 0,
    ammo: Number(mercWeapons[weapon].magazine), reserve: Number(mercWeapons[weapon].reserve),
    charges: kit.map((item) => Number(gear[item].charges)),
    recoil: 0, reload: 0, ready: 0, gadgetReady: 0, stun: 0, blind: 0, gas: 0, gasSlow: false, gasSafe: 0,
    cloak: 0, pulse: 0, tagged: 0, poisoned: 0, poisonSource: '' as Entity,
    callout: { room: '', until: 0, intercepted: false },
    grabbedBy: '' as Entity, grabStart: 0, takedown: 0,
    shot: 0, footstep: 0, hurt: 0, hit: 0, killed: false, alarm: 0,
    peak: 0, silent: false, recovering: -1, recovery: 0, assisting: 0, assistTarget: '' as Entity, bash: 0, adapted: 0, cam: '' as Entity, cameraYaw: 0, cameraPitch: 0,
  }
}
type Agent = ReturnType<typeof agent>
export const operative = component<Agent>('operative')
const disk = component<{ index: number; carrier: Entity; banked: boolean; dropped?: Vec3; resetAt: number }>('data disk')
type DeviceKind = 'smoke' | 'chaff' | 'flash' | 'snare' | 'tag' | 'camera' | 'gas' | 'flare' | 'mine' | 'finder' | 'pack' | 'frag'
type Device = {
  kind: DeviceKind; until: number; armed: number; radius: number; yaw: number; pitch: number
  mode: number; pulse: number; spent: boolean
}
const device = component<Device>('infiltration device')
const thrown = component<{ kind: DeviceKind; at: number }>('infiltration throwable')
const installedCamera = component<Feed>('facility camera')
const laser = component<{ from: Vec3; to: Vec3; ready: number }>('facility tripwire')

export function setGate(world: MovementMotor['physics']['world'], door: InfiltrationMap['doors'][number], open: boolean) {
  if (open) removeStageCollider(world, door.solid)
  else addStageCollider(world, door.solid)
  world.step()
}
function lineDistance(from: Vec3, to: Vec3, center: Vec3) {
  const ray = minus(to, from)
  const t = Math.max(0, Math.min(1, dot(minus(center, from), ray) / Math.max(.001, dot(ray, ray))))
  return length(minus(plus(from, scale(ray, t)), center))
}
const wrap = (value: number) => Math.atan2(Math.sin(value), Math.cos(value))
const roundBearing = (yaw: number, divisions: number) => Math.round(yaw * divisions / Math.PI) * Math.PI / divisions
const scatter = [[0, 0], [-.045, .012], [.045, -.012], [.023, .039], [-.023, -.039], [0, -.028]]

export class Infiltration {
  readonly world: ReturnType<typeof createCombatWorld>
  private get roster() { return this.world.entities.query(operative, health) }
  private get disks() { return this.world.entities.query(disk).map(([, item]) => item).sort((a, b) => a.index - b.index) }
  private get devices() { return this.world.entities.query(device, transform, ownership) }
  private brains = new Map<number, ReturnType<typeof infiltrator>>()
  private serial = 0
  private noises: { point: Vec3; tick: number; kind: SoundKind; owner?: Entity; guardOnly?: boolean }[] = []
  lives = r.lives
  private powerUntil = 0
  private relayReady = 0
  private breaches = new Map<number, number>()
  opened: boolean[]
  round = 1
  remaining = ticks(r.round)
  winner = ''
  matchWinner = ''
  legs: { count: number; time: number }[] = []
  pause = 0

  constructor(readonly difficulty: BotDifficulty = 'Normal', readonly map = defaultInfiltrationMap) {
    this.world = createCombatWorld(map.solids, {
      authoritative: true,
      policy: { ...practicePolicy, respawnTime: () => r.respawn },
    })
    this.opened = map.doors.map(() => false)
    const { sites, cameras, security } = map
    const entities = this.world.entities
    sites.forEach((site, index) => entities.set(entities.create('disk-' + site.id), disk, { index, carrier: '', banked: false, resetAt: 0 }))
    cameras.forEach(feed => entities.set(entities.create('feed-' + feed.id), installedCamera, feed))
    security.forEach(beam => entities.set(entities.create('laser-' + beam.id), laser, { from: beam.point, to: beam.end, ready: 0 }))
  }

  join(id: string, spy?: boolean, rawLoadout?: unknown) {
    const seats = this.map.entries.map((_, slot) => this.roster.find(([, a]) => a.slot === slot))
    const available = (i: number) => seats[i]?.[1].bot ?? true
    const preferred = seats.findIndex((_, i) => available(i) && this.isSpy(i) === spy)
    const slot = preferred >= 0 ? preferred : seats.findIndex((_, i) => available(i))
    if (slot < 0) throw Error('Full room')
    const old = seats[slot]
    if (old) this.remove(old[0])
    this.add(id, slot, false, readLoadout(rawLoadout))
    seats.forEach((seat, i) => {
      if (!seat && slot !== i) this.add('bot-' + i, i, true)
    })
  }

  private add(id: string, slot: number, bot: boolean, kit?: Loadout) {
    const pilot = spawnPilot(this.world, this.map.entries[slot], { id, baseHealth: r.health })
    const loadout = kit ?? readLoadout(slot % 2
      ? { spy: ['chaff', 'cloak', 'pulse', 'smoke'], merc: ['mine', 'taser', 'mask', 'flare'], weapon: 'smg' }
      : undefined)
    const a = agent(slot, pilot, this.isSpy(slot), loadout)
    this.world.entities.set(id, operative, a)
    this.spawn(a, bot)
  }

  loadout(id: string, raw: unknown) {
    const a = this.world.entities.get(id, operative)
    if (!a || a.bot) return
    a.loadout = readLoadout(raw)
    // Insertion is the only live refit point. Used gear or missing ammo requires the next life.
    if (this.remaining !== ticks(r.round)) return
    a.kit = a.loadout[a.spy ? 'spy' : 'merc']
    a.charges = a.kit.map((item) => Number(gear[item].charges))
    a.weapon = a.loadout.weapon
    a.ammo = mercWeapons[a.weapon].magazine
    a.reserve = mercWeapons[a.weapon].reserve
  }

  private remove(id: Entity) {
    const a = this.world.entities.get(id, operative)
    if (!a) return
    this.dropDisk(id, a)
    const e = this.world.entities
    for (const [key, owner] of e.query(ownership)) if (owner.lifecycle === id) e.destroy(key)
    this.noises = this.noises.filter((sound) => sound.owner !== id)
    e.destroy(id)
  }

  leave(id: string) {
    const a = this.world.entities.get(id, operative)
    if (!a) return
    this.remove(id)
    this.add('bot-' + a.slot, a.slot, true)
  }

  private isSpy(slot: number) { return (slot < 2) === (this.round % 2 === 1) }

  private spawn(a: Agent, bot = a.bot) {
    const spy = this.isSpy(a.slot)
    const entry = a.slot % 2 + (spy ? 0 : 2)
    resetMovement(a.motor, this.map.entries[entry])
    Object.assign(a, agent(a.slot, a.pilot, spy, a.loadout), {
      life: a.life + 1, bot, cmd: { ...idle, yaw: this.map.spawnYaw[entry] },
    })
    a.pilot.look.aim = { yaw: a.cmd.yaw, pitch: a.cmd.pitch, ads: true, shoulder: 1 }
    a.pilot.look.stride = 0
    a.pilot.life.revision = a.life
    if (bot) this.brains.set(a.slot, infiltrator(a.slot, this.difficulty, a.life))
    else this.brains.delete(a.slot)
  }

  private reset() {
    this.lives = r.lives
    this.opened.forEach((open, i) => { if (open) setGate(this.world.terrain, this.map.doors[i], false) })
    this.opened.fill(false)
    this.powerUntil = this.relayReady = 0
    this.breaches.clear()
    const entities = this.world.entities
    for (const [id] of this.devices) entities.destroy(id)
    for (const [id] of entities.query(thrown)) entities.destroy(id)
    for (const [, beam] of entities.query(laser)) beam.ready = 0
    this.noises = []
    this.remaining = ticks(r.round)
    this.pause = 0
    this.winner = ''
    this.matchWinner = ''
    if (this.round % 2 === 1) this.legs = []
    for (const [, a, v] of this.roster) {
      this.spawn(a)
      resetVitals(v)
    }
    for (const item of this.disks) Object.assign(item, { carrier: '', banked: false, dropped: undefined, resetAt: 0 })
  }

  input(id: string, life: number, raw: unknown) {
    const a = this.world.entities.get(id, operative)
    const c = readCommand(raw)
    if (!a || !c || life !== a.life || c.seq <= (a.queue.at(-1) ?? a.cmd).seq) return
    if (a.queue.length >= 8) a.queue.shift()
    a.queue.push(c)
  }

  private place(owner: Entity, kind: DeviceKind, point: Vec3, mode = 0, yaw = 0, pitch = 0) {
    const e = this.world.entities
    const id = e.create('device-' + ++this.serial)
    const now = this.world.tick
    const spec = kind === 'gas' ? { duration: g.cameraGas, radius: gear.camera.radius } : gear[kind]
    e.set(id, transform, { position: point })
    e.set(id, ownership, { origin: owner, credit: owner, lifecycle: owner })
    e.set(id, device, {
      kind, until: now + ticks(spec.duration), radius: spec.radius, yaw, pitch,
      mode, armed: now + ticks(g.arming), pulse: now, spent: false,
    })
    return id
  }

  private toss(owner: Entity, kind: DeviceKind, origin: Vec3, direction: Vec3) {
    const id = 'throw-' + ++this.serial
    const e = this.world.entities
    spawnFlight(this.world, id, origin, direction, throwable, { kind: 'launcher' }, { origin: owner, credit: owner, lifecycle: owner })
    e.set(id, thrown, { kind, at: this.world.tick + ticks(g.fuse) })
  }

  radioState(id: string, checkElectronics: boolean) {
    const agent = this.world.entities.get(id, operative)
    if (!agent || agent.bot || !agent.pilot.vitals.value || this.pause || this.winner) return
    return {
      life: agent.life, spy: agent.spy, tagged: agent.tagged > this.world.tick,
      jammed: checkElectronics && this.jammed(eye(agent.motor)),
    }
  }

  private jammed(point: Vec3, alarmOnly = false) {
    return this.devices.some(([, a, p]) =>
      (a.kind === 'chaff' || alarmOnly && a.kind === 'snare') && this.inside(point, p.position, a.radius))
  }

  private inside(point: Vec3, source: Vec3, radius: number) {
    return length(minus(point, source)) <= radius && hasClearPath(this.world.terrain, point, source)
  }

  private feed(a: Agent): Feed | undefined {
    const e = this.world.entities
    if (!a.cam || !a.pilot.vitals.value || a.stun > this.world.tick || a.grabbedBy || this.jammed(eye(a.motor))) return
    const fixed = e.get(a.cam, installedCamera)
    const mobile = e.get(a.cam, device)
    const point = fixed?.point ?? e.get(a.cam, transform)?.position
    if (!point || this.jammed(point) || !fixed && mobile?.kind !== 'camera') return
    return { point, yaw: fixed?.yaw ?? mobile!.yaw, pitch: fixed?.pitch ?? mobile!.pitch }
  }

  private view(a: Agent) {
    const feed = this.feed(a)
    if (!feed) return
    return {
      point: feed.point,
      yaw: feed.yaw + Math.max(-1.25, Math.min(1.25, wrap(a.cmd.yaw - a.cameraYaw))),
      pitch: Math.max(-1.1, Math.min(.85, feed.pitch + a.cmd.pitch - a.cameraPitch)),
      mobile: !this.world.entities.get(a.cam, installedCamera),
    }
  }

  private grilleReach(point: Vec3, range: number) {
    const center = this.map.doors[1].solid.center
    const face = plus(center, scale(unit(minus(point, center)), .15))
    return this.inside(point, face, range)
  }

  private alarm(point: Vec3, owner?: Entity) {
    this.noises.push({ point, owner, kind: 'alarm', tick: this.world.tick, guardOnly: true })
  }

  private activate(id: Entity, a: Agent, origin: Vec3, hits: Hit[]) {
    const c = a.cmd, now = this.world.tick, terrain = this.world.terrain
    if (a.last !== now || !c.gadget || a.grabbedBy) return
    const slot = c.gadget - 1
    const kind: Gear | undefined = a.kit[slot]
    if (!kind) return
    const entities = this.world.entities
    const direction = directionOf(c.yaw, c.pitch)
    const surface = (range: number) => {
      const distance = distanceToTerrain(terrain, origin, direction, range)
      return distance < range && distance > .13 ? plus(origin, scale(direction, distance - .08)) : undefined
    }
    const trace = (range: number) => traceShot(a.pilot, origin, direction, range,
      this.roster.filter(([, b, v]) => b.spy !== a.spy && v.value).map(([, b]) => b.pilot))
    const feeds = kind === 'camnet' ? entities.query(installedCamera).map(([key]) => key)
      : kind === 'camera' ? this.devices.filter(([, d, , o]) => d.kind === 'camera' && o.origin === id).map(([key]) => key) : []
    if (kind === 'camnet' || kind === 'camera' && feeds.length && c.alternate === 0) {
      if (this.jammed(origin)) return
      a.cam = feeds[(feeds.indexOf(a.cam) + 1) % feeds.length]
      a.cameraYaw = c.yaw
      a.cameraPitch = c.pitch
      a.gadgetReady = now + ticks(.25)
      return
    }
    if (a.gadgetReady > now || !a.charges[slot] || a.cam || (kind === 'tag' || kind === 'camera' || kind === 'pulse' || kind === 'cloak') && this.jammed(origin)) return
    switch (kind) {
      case 'smoke': case 'chaff': case 'flash': case 'frag': case 'snare':
        this.toss(id, kind, origin, direction)
        break
      case 'flare': {
        if (!c.alternate) this.toss(id, kind, origin, direction)
        else {
          const point = surface(g.deployReach)
          if (!point) return
          this.place(id, kind, point)
        }
        break
      }
      case 'cloak': a.cloak = now + ticks(gear.cloak.duration); break
      case 'pulse': a.pulse = now + ticks(gear.pulse.duration); break
      case 'mask': a.gasSafe = now + ticks(gear.mask.duration); a.gas = 0; a.gasSlow = false; break
      case 'tag': {
        const hit = trace(g.tagRange)
        if (hit.target) entities.get(hit.target.id, operative)!.tagged = now + ticks(gear.tag.duration)
        else if (hit.surface) this.place(id, kind, plus(hit.point, scale(direction, -.08)))
        break
      }
      case 'taser': {
        const hit = trace(gear.taser.radius)
        if (hit.target) hits.push({ source: id, target: hit.target.id, stun: gear.taser.duration })
        a.shot = now
        break
      }
      case 'camera': case 'mine': case 'finder': {
        const point = surface(kind === 'camera' ? g.cameraRange : g.deployReach)
        if (!point) return
        this.place(id, kind, point, c.alternate, c.yaw + Math.PI, -.12)
        break
      }
      case 'pack':
        if (!a.motor.grounded) return
        this.place(id, kind, plus(a.motor.position, vec(0, .3)))
        break
    }
    a.charges[slot]--
    a.gadgetReady = now + ticks(r.gadgetDelay)
  }

  private detonate(id: Entity, kind: DeviceKind, point: Vec3, hits: Hit[]) {
    const now = this.world.tick
    this.noises.push({ point, tick: now, kind: 'blast', owner: id })
    const radius = kind === 'frag' ? gear.frag.radius : kind === 'mine' ? gear.mine.radius : 0
    if (radius) {
      this.place(id, 'flash', point)
      for (const [key, a, v] of this.roster) {
        const p = plus(a.motor.position, vec(0, Math.min(a.motor.height * .55, 1)))
        if (v.value && this.inside(p, point, radius)) {
          const damage = (kind === 'mine' ? g.mineDamage : g.fragDamage) * (1 - .72 * length(minus(point, p)) / radius)
          hits.push({ source: id, target: key, damage })
        }
      }
      return this.grilleReach(point, radius)
    }
    this.place(id, kind, point)
    if (kind === 'flash') {
      for (const [, a, v] of this.roster) {
        const p = eye(a.motor), d = minus(point, p)
        if (!v.value || !this.inside(p, point, gear.flash.radius)) continue
        const facing = dot(unit(d), directionOf(a.cmd.yaw, a.cmd.pitch))
        const exposure = (facing > .25 ? 1 : .28) * (1 - .65 * length(d) / gear.flash.radius)
        a.blind = Math.max(a.blind, now + ticks(gear.flash.duration * exposure))
      }
    }
    return false
  }

  private updateDevices(hits: Hit[]) {
    const now = this.world.tick, e = this.world.entities, rows = this.roster
    let grille = false
    for (const [id, nade, pose, owner] of e.query(thrown, transform, ownership)) {
      if (nade.at > now) continue
      grille = this.detonate(owner.origin ?? id, nade.kind, pose.position, hits) || grille
      e.destroy(id)
    }
    advanceFlights(this.world)
    for (const [id, d, t, owner] of this.devices) {
      const p = t.position, source = owner.origin ?? id
      if (now >= d.until) { e.destroy(id); continue }
      if (d.armed > now) continue
      if (d.kind === 'snare' && d.pulse <= now) {
        d.pulse = now + ticks(g.decoyInterval)
        this.alarm(p)
      }
      if (d.kind !== 'finder' && d.kind !== 'mine' && d.kind !== 'tag' && d.kind !== 'pack') continue
      if (d.kind !== 'pack' && this.jammed(p, d.kind === 'finder')) continue
      const triggerRadius = d.kind === 'mine' ? 1.7 : d.radius
      const found = rows.find(([key, a, v]) => {
        if (!v.value) return false
        const point = plus(a.motor.position, vec(0, a.motor.height * .5))
        const beam = d.kind === 'mine' ? d.mode !== 1 : d.kind === 'finder' && d.mode === 0
        if (d.kind === 'pack') return key !== source && !a.spy && a.cmd.use && this.inside(point, p, triggerRadius)
        if (a.spy !== (d.kind !== 'tag') || !this.inside(point, p, beam ? 4.2 : triggerRadius)) return false
        const dir = directionOf(d.yaw, d.pitch + .12)
        const end = plus(p, scale(dir, 4.2))
        return beam ? lineDistance(p, end, point) < .53 : d.kind !== 'mine' || length(a.motor.velocity) > 1.1
      })
      if (!found) continue
      const [key, a] = found
      switch (d.kind) {
        case 'mine':
          if (d.mode === 2) {
            a.poisoned = now + ticks(g.poisonTime)
            a.poisonSource = source
            this.place(source, 'gas', p, 1)
            this.alarm(p, key)
          } else grille = this.detonate(source, 'mine', p, hits) || grille
          e.destroy(id)
          break
        case 'finder':
          if (d.pulse > now) break
          d.pulse = now + ticks(r.securityCooldown)
          this.alarm(eye(a.motor), key)
          if (d.mode === 0) a.alarm = now + ticks(g.detectionDuration)
          break
        case 'tag': a.tagged = now + ticks(gear.tag.duration); e.destroy(id); break
        case 'pack':
          a.charges = a.charges.map((count, i) => Math.min(count + g.resupply, gear[a.kit[i]].charges))
          a.reserve = Math.min(a.reserve + mercWeapons[a.weapon].magazine, mercWeapons[a.weapon].reserve)
          e.destroy(id)
          break
      }
    }
    for (const [, beam] of e.query(laser)) {
      if (this.powerUntil > now || beam.ready > now || this.jammed(beam.from, true) || this.jammed(beam.to, true)) continue
      const found = rows.find(([, a, v]) => a.spy && v.value &&
        lineDistance(beam.from, beam.to, plus(a.motor.position, vec(0, a.motor.height * .8))) < .38 &&
        hasClearPath(this.world.terrain, beam.from, eye(a.motor)))
      if (!found) continue
      beam.ready = now + ticks(r.securityCooldown)
      this.alarm(eye(found[1].motor), found[0])
    }
    return grille
  }

  private dropDisk(id: Entity, a: Agent) {
    for (const item of this.disks) {
      if (item.carrier !== id) continue
      item.carrier = ''
      item.dropped = plus(a.motor.position, vec(0, .26))
      item.resetAt = this.world.tick + ticks(r.diskReturn)
    }
  }

  private resolve(hits: Hit[]) {
    const now = this.world.tick, e = this.world.entities
    for (const hit of hits) {
      const a = e.get(hit.target, operative), v = e.get(hit.target, health)
      if (!a || !v?.value) continue
      const source = e.get(hit.source, operative)
      if (source && source !== a && a.spy !== source.spy) source.hit = now
      a.hurt = now
      if (hit.stun) a.stun = Math.max(a.stun, now + ticks(hit.stun))
      if (hit.damage) applyDamage(this.world, { source: hit.source, target: hit.target, amount: hit.damage, delivery: hit.source === hit.target ? 'environment' : 'weapon' })
      if (source && source !== a && a.spy !== source.spy) source.killed = !v.value
      if (!v.value) {
        if (a.spy) this.lives--
        this.dropDisk(hit.target, a)
      }
    }
  }

  step() {
    this.world.events.length = 0
    const now = ++this.world.tick, rows = this.roster
    if (rows.length !== 4) return
    if (this.pause) {
      if (!--this.pause) { this.round++; this.reset() }
      return
    }
    const e = this.world.entities, terrain = this.world.terrain
    this.noises = this.noises.filter((sound) => now - sound.tick <= ticks(sound.kind === 'alarm' ? r.securityPulse : .23))
    for (const [, a] of rows) {
      if (!a.grabbedBy) continue
      const holder = e.get(a.grabbedBy, operative)
      if (!holder?.pilot.vitals.value || !holder.cmd.use || holder.stun > now ||
        !behind(eye(holder.motor), eye(a.motor), a.cmd.yaw)) a.grabbedBy = ''
    }
    // Sense all bots against the same pre-motion state.
    for (const [id, a, v] of rows) {
      if (a.bot && v.value && now >= a.stun) this.input(id, a.life, this.brains.get(a.slot)!(this, this.snapshot(id), id))
    }
    const hits: Hit[] = []
    const starts = new Map<Entity, Vec3>()
    for (const [id, a, v] of rows) {
      if (!v.value) {
        if (now < v.respawnAt || a.spy && this.lives <= 0) continue
        this.spawn(a)
        resetVitals(v)
      }
      const weapon = mercWeapons[a.weapon]
      if (a.reload && a.reload <= now) {
        const count = Math.min(weapon.magazine - a.ammo, a.reserve)
        a.ammo += count
        a.reserve -= count
        a.reload = 0
      }
      a.recoil = Math.max(0, a.recoil - weapon.kick * r.recoilRecovery)
      const next = a.queue.shift()
      if (next) {
        a.cmd = a.grabbedBy || a.stun > now ? { ...idle, seq: next.seq, yaw: a.cmd.yaw, pitch: a.cmd.pitch } : next
        a.last = now
      }
      if (now - a.last > ticks(r.inputTimeout)) a.cmd = { ...idle, seq: a.cmd.seq, yaw: a.cmd.yaw, pitch: a.cmd.pitch }
      if (a.cam && (a.cmd.exit || !this.feed(a))) {
        a.cam = ''
        const { yaw, pitch } = a.pilot.look.aim
        a.cmd = { ...idle, seq: a.cmd.seq, yaw, pitch, vision: a.cmd.vision, light: a.cmd.light }
      }
      if (!a.cam) a.pilot.look.aim = { yaw: a.cmd.yaw, pitch: a.cmd.pitch, ads: true, shoulder: 1 }
      const before = a.motor.position, grounded = a.motor.grounded
      starts.set(id, before)
      const locked = a.grabbedBy || a.stun > now || a.cam
      const loud = move(a.motor, locked ? idle : a.cmd, a.spy, a.gasSlow, this.map)
      if (a.motor.grounded) {
        if (!grounded && a.peak - a.motor.position.y > r.dropHeight) {
          hits.push({ source: id, target: id, damage: (a.peak - a.motor.position.y - r.dropHeight) * r.fallDamage })
        }
        const landed = !grounded && a.peak - a.motor.position.y > r.landingNoise && !a.cmd.crouch
        a.peak = a.motor.position.y
        a.pilot.look.stride += length(flat(minus(a.motor.position, before)))
        if (landed || a.pilot.look.stride >= r.stepLength) {
          a.pilot.look.stride %= r.stepLength
          a.footstep = now
          if (loud || landed || !a.cmd.walk && a.motor.height === a.motor.tuning.standingHeight) {
            this.noises.push({ point: before, tick: now, kind: 'step', owner: id })
          }
        }
      } else a.peak = Math.max(a.peak, a.motor.position.y)
      a.adapted = a.cmd.light || a.cmd.vision || a.blind > now || a.shot > now - ticks(.18) ||
        length(flat(a.motor.velocity)) > .19 ? 0 : Math.min(ticks(r.darkAdaptation), a.adapted + 1)
      if (loud || a.cmd.fire || a.cmd.use || this.jammed(eye(a.motor))) a.cloak = 0
    }
    let blackout = false, grille = false
    const grabs: { source: Entity; target: Agent }[] = []
    const destroyed = new Set<Entity>()
    for (const [id, a, v] of rows) {
      const c = a.cmd, weapon = mercWeapons[a.weapon]
      if (!v.value || a.stun > now || a.grabbedBy) continue
      const origin = eye(a.motor)
      if (c.signal && a.last === now && a.callout.until <= now && !this.jammed(origin)) {
        a.callout = { room: this.map.roomName(a.motor.position), until: now + ticks(g.signalDuration), intercepted: a.tagged > now }
      }
      this.activate(id, a, origin, hits)
      if (a.cam) {
        const d = e.get(a.cam, device), pt = e.get(a.cam, transform)
        if (d?.kind === 'camera' && pt) {
          if (c.melee && d.pulse <= now) {
            d.pulse = now + ticks(g.decoyInterval)
            this.alarm(pt.position)
          }
          if (c.use && !d.spent) {
            d.spent = true
            this.place(id, 'gas', pt.position)
          }
        }
        continue
      }
      const foes = rows.filter(([, b, h]) => h.value && a.spy !== b.spy)
      if (a.spy && c.use && a.motor.velocity.y < -r.dropStrikeSpeed) {
        const start = starts.get(id)
        const victim = start && foes.find(([key, b]) => {
          const before = starts.get(key), feet = a.motor.position
          const head = eye(b.motor)
          return before && start.y >= before.y + b.motor.height - .19 && feet.y <= head.y &&
            length(flat(minus(feet, head))) < r.dropStrikeRadius && hasClearPath(terrain, eye(a.motor), head)
        })
        if (victim) {
          a.takedown = now
          hits.push({ source: id, target: victim[0], damage: r.health })
          continue
        }
      }
      if (!a.spy && !a.reload && a.reserve && a.ammo < weapon.magazine && (c.reload || !a.ammo)) a.reload = now + ticks(weapon.reload)
      if (a.spy && c.use) {
        blackout ||= now >= this.relayReady && this.inside(origin, this.map.breaker, r.reach)
        grille ||= this.grilleReach(origin, r.reach)
        const rear = foes.find(([, b]) => behind(origin, eye(b.motor), b.pilot.look.aim.yaw) &&
          hasClearPath(terrain, origin, eye(b.motor)))
        if (rear) {
          const guard = rear[1]
          if (guard.stun <= now && (guard.grabbedBy !== id || now - guard.grabStart < ticks(r.grab))) {
            grabs.push({ source: id, target: guard })
          } else {
            a.takedown = now
            hits.push({ source: id, target: rear[0], damage: r.health })
          }
          continue
        }
        const trap = this.devices.find(([, d, p]) => (d.kind === 'mine' || d.kind === 'finder') &&
          this.jammed(p.position) && this.inside(origin, p.position, r.reach))
        if (trap) destroyed.add(trap[0])
      }
      if (!a.spy && c.melee && a.bash <= now && !a.reload) {
        const dir = directionOf(c.yaw, c.pitch)
        const foe = foes.find(([, b]) => {
          const p = plus(b.motor.position, vec(0, b.motor.height * .72))
          return this.inside(origin, p, r.bashRange) && dot(unit(minus(p, origin)), dir) > .48
        })
        a.bash = now + ticks(r.bashDelay)
        a.takedown = now
        if (foe) hits.push({ source: id, target: foe[0], damage: r.bashDamage, stun: r.bashStun })
        continue
      }
      if (!c.fire || a.ready > now || a.reload || (!a.spy && !a.ammo)) continue
      a.shot = now
      a.ready = now + ticks(a.spy ? r.zapDelay : weapon.delay)
      if (!a.spy) a.ammo--
      this.noises.push({ point: origin, tick: now, kind: 'shot', owner: id })
      const pellets = !a.spy && a.weapon === 'shotgun' ? scatter : scatter.slice(0, 1)
      for (const [yaw, pitch] of pellets) {
        const dir = directionOf(c.yaw + yaw, c.pitch + pitch + a.recoil)
        const range = a.spy ? r.zapRange : weapon.range
        const hit = traceShot(a.pilot, origin, dir, range, foes.map(([, b]) => b.pilot))
        const deviceHit = this.devices.find(([, d, p]) => d.armed <= now &&
          (d.kind === 'camera' || d.kind === 'mine' || d.kind === 'finder') &&
          dot(dir, unit(minus(p.position, origin))) > .98 && lineDistance(origin, hit.point, p.position) < .23 &&
          this.inside(origin, p.position, range))
        if (deviceHit) destroyed.add(deviceHit[0])
        else if (hit.target) hits.push({
          source: id, target: hit.target.id,
          ...(a.spy ? { stun: r.stun } : { damage: weapon.damage * (hit.headshot ? 1.48 : 1) }),
        })
      }
      if (!a.spy) a.recoil += weapon.kick
    }
    for (const { source, target } of grabs) {
      if (target.grabbedBy) continue
      target.grabbedBy = source
      target.grabStart = now
    }
    for (const id of destroyed) e.destroy(id)
    grille = this.updateDevices(hits) || grille
    const volumes = this.devices.filter(([, d]) => d.kind === 'gas' || d.kind === 'smoke')
    for (const [id, a, v] of rows) {
      if (!v.value) continue
      const gas = volumes.find(([, d, p]) => (!a.spy || d.kind === 'gas' && d.mode === 1) && this.inside(eye(a.motor), p.position, d.radius))
      a.gasSlow = !!gas && a.gasSafe <= now
      a.gas = a.gasSlow ? a.gas + 1 : Math.max(0, a.gas - 2)
      if (a.gas === ticks(r.gasExposure)) hits.push({ source: gas?.[3].origin ?? id, target: id, stun: r.stun })
      if (now % ticks(1) === 0) {
        if (a.gas >= ticks(r.gasExposure)) hits.push({ source: gas?.[3].origin ?? id, target: id, damage: r.gasDamage })
        if (a.poisoned > now) hits.push({ source: a.poisonSource, target: id, damage: g.poisonDamage })
      }
    }
    this.resolve(hits)
    if (blackout) {
      this.powerUntil = now + ticks(r.outage)
      this.relayReady = this.powerUntil + ticks(r.relayCooldown)
    }
    this.recoverDisks(hits)
    this.assist(hits)
    for (const [i, open] of [blackout, grille].entries()) {
      if (open && !this.opened[i]) { this.opened[i] = true; setGate(terrain, this.map.doors[i], true) }
    }
    this.remaining--
    const count = this.disks.filter((d) => d.banked).length
    if (count >= r.required) this.winner = 'Spies'
    else if (!this.remaining || this.lives <= 0) this.winner = 'Mercs'
    if (!this.winner) return
    this.legs.push({ count, time: r.round * 60 - this.remaining })
    if (this.legs.length === 2) {
      const [a, b] = this.legs
      const result = a.count - b.count || (a.count === r.required ? b.time - a.time : 0)
      this.matchWinner = result === 0 ? 'Draw' : result > 0 ? 'Team 1' : 'Team 2'
    }
    this.pause = ticks(r.intermission)
  }

  private recoverDisks(hits: Hit[]) {
    const now = this.world.tick, items = this.disks
    for (const d of items) if (d.dropped && d.resetAt <= now) d.dropped = undefined
    for (const [id, a, v] of this.roster) {
      const point = eye(a.motor), c = a.cmd
      const carried = items.find((d) => d.carrier === id)
      if (carried && v.value && this.inside(point, this.map.drop, r.reach)) {
        carried.carrier = ''
        carried.banked = true
      }
      const index = a.spy && v.value && a.stun <= now && !a.cam && !carried && c.use && !c.fire &&
        !c.x && !c.z && !c.jump && !hits.some((h) => h.target === id) && a.motor.grounded
        ? items.findIndex((d) => !d.banked && !d.carrier && this.inside(point, d.dropped ?? this.map.sites[d.index].point, r.vaultReach))
        : -1
      if (index >= 0 && index !== a.recovering) a.silent = c.walk
      a.recovery = index < 0 ? 0 : index === a.recovering ? a.recovery + 1 : 1
      a.recovering = index
      if (index >= 0 && a.recovery >= ticks(a.silent ? r.silentRecover : r.recover)) {
        const rack = this.map.sites[index].point
        if (!items[index].dropped && !a.silent && this.powerUntil <= now && !this.jammed(rack, true)) {
          this.breaches.set(index, now + ticks(r.breachNotice))
          this.alarm(rack)
        }
        items[index].carrier = id
        items[index].dropped = undefined
        a.recovery = 0
      }
    }
  }

  private assist(hits: Hit[]) {
    const now = this.world.tick, rows = this.roster
    for (const [id, a, v] of rows) {
      const canHelp = v.value && a.cmd.use && !a.cmd.fire && !a.recovery && !a.cam && !a.grabbedBy && a.stun <= now &&
        length(a.motor.velocity) < .12 && !hits.some((h) => h.target === id)
      const buddy = canHelp ? rows.find(([key, b, h]) => key !== id && a.spy === b.spy && h.value &&
        (h.value < r.health || b.poisoned > now) && length(b.motor.velocity) < .12 &&
        this.inside(eye(a.motor), eye(b.motor), r.buddyRange)) : undefined
      a.assisting = !buddy ? 0 : a.assistTarget === buddy[0] ? a.assisting + 1 : 1
      a.assistTarget = buddy?.[0] ?? ''
      if (buddy && a.assisting >= ticks(r.buddyTime)) {
        const [, b, health] = buddy
        health.value = Math.min(r.health, health.value + r.buddyHeal)
        b.poisoned = 0
        a.assisting = 0
      }
    }
  }

  snapshot(id: string) {
    const me = this.world.entities.get(id, operative)!
    const now = this.world.tick, rows = this.roster, terrain = this.world.terrain
    const view = this.view(me), body = eye(me.motor)
    const yaw = view?.yaw ?? me.cmd.yaw, pitch = view?.pitch ?? me.cmd.pitch
    const forward = directionOf(yaw, pitch)
    const back = unit(plus(scale(forward, -1), scale(facingOf(yaw - Math.PI / 2), .24)))
    const anchor = me.motor.mode === 'Mantle' ? plus(body, vec(0, -.28)) : body
    const from = view?.point ?? (me.spy
      ? plus(anchor, scale(back, Math.max(0, cameraDistance(me.motor, anchor, back, 2.22) - .08)))
      : body)
    const alive = me.pilot.vitals.value > 0
    const blind = !view && me.blind > now
    const vision = blind || this.jammed(view ? from : body) ? 0 : view ? (view.mobile ? 1 : 0) : me.cmd.vision
    const adapted = !me.spy && !vision && !view ? me.adapted / ticks(r.darkAdaptation) : 0
    const darkReach = r.darkSight + (r.darkAdaptedSight - r.darkSight) * adapted
    const devices = this.devices
    const lights = this.map.fixtures.filter(fixture => this.powerUntil <= now || fixture.emergency).map(fixture => fixture.point)
    const flares = devices.filter(([, d]) => d.kind === 'flare')
    const inLight = (point: Vec3) => lights.some(q => this.inside(point, q, r.fixtureRadius)) ||
      flares.some(([, flare, pose]) => this.inside(point, pose.position, flare.radius))
    const swept = (point: Vec3) => rows.some(([, b, h]) => !b.spy && h.value && b.cmd.light && !b.cam && b.stun <= now &&
      this.inside(point, eye(b.motor), r.beam) &&
      dot(directionOf(b.cmd.yaw, b.cmd.pitch), unit(minus(point, eye(b.motor)))) > Math.cos(r.beamAngle))
    const clouds = devices.filter(([, d]) => d.kind === 'smoke' || d.kind === 'gas')
    const contacts: Contact[] = []
    const contact = (kind: Contact['kind'], point: Vec3) => {
      const d = minus(point, from)
      contacts.push({
        kind, bearing: roundBearing(Math.atan2(-d.x, -d.z), 12),
        range: Math.max(2, Math.round(length(flat(d)) / 4) * 4),
        elevation: Math.abs(d.y) > 1.65 ? Math.sign(d.y) : 0,
      })
    }
    const players = rows.flatMap(([key, a, v]) => {
      const m = a.motor, p = eye(m), d = minus(p, from), distance = length(d)
      let signature = false
      if (key !== id && !v.value && now - a.hurt > ticks(1.5)) return []
      if (a.spy !== me.spy) {
        if (!alive) return []
        if (v.value && me.spy && a.tagged > now && !this.jammed(p)) contact('tag', p)
        if (v.value && me.spy && me.pulse > now && distance < gear.pulse.radius && !this.jammed(from)) contact('heart', p)
        if (v.value && !me.spy && a.alarm > now && !this.jammed(p)) contact('alarm', p)
        if (blind || !hasClearPath(terrain, from, p) ||
          ((distance > 1.5 || Math.abs(d.y) > 1.35) &&
            dot(forward, unit(d)) < (view ? .68 : me.spy ? r.spyViewThreshold : me.cmd.zoom ? .79 : r.viewThreshold))) return []
        const lit = inLight(p)
        const beam = swept(p)
        const thermal = me.spy && vision === 2 && distance < r.thermal
        const electronics = a.cmd.vision || a.cmd.use || a.cam || a.ready > now || a.cloak > now
        const sensed = !me.spy && !this.jammed(p) && (vision === 1 && length(m.velocity) > r.motion || vision === 2 && electronics)
        signature = !!(thermal || sensed)
        if (!thermal && !(sensed && vision === 2) && clouds.some(([, c, t]) => lineDistance(from, p, t.position) < c.radius)) return []
        if (a.cloak > now && !signature && distance > 1.9) return []
        const exposed = lit || beam || signature || (!a.spy && a.cmd.light) || a.shot > now - ticks(.11) && a.shot > 0
        if (!thermal && distance > (me.spy && vision === 1 ? r.spySight : exposed ? r.rifleRange : darkReach)) return []
      }
      return [{
        id: key, slot: a.slot, revision: a.life, climbing: m.mode === 'Mantle', grounded: m.grounded,
        working: !!a.recovery || !!a.assisting, courier: a.spy === me.spy && this.disks.some(d => d.carrier === key),
        velocity: m.velocity, hurt: a.hurt, staggered: !!a.grabbedBy || a.stun > now, spy: a.spy,
        position: m.position, height: m.height, yaw: a.pilot.look.aim.yaw, pitch: a.pilot.look.aim.pitch,
        light: !!v.value && !a.spy && a.cmd.light && !a.cam && a.stun <= now, shot: a.shot,
        footstep: a.spy === me.spy ? a.footstep : 0, takedown: a.takedown, health: v.value,
        signature, weapon: a.spy ? 'pistol' as const : mercWeapons[a.weapon].model,
      }]
    })
    const evidence: Evidence[] = []
    for (const s of alive ? this.noises : []) {
      const owner = s.owner ? this.world.entities.get(s.owner, operative) : undefined
      if (s.guardOnly && me.spy || s.owner === id && s.kind !== 'alarm' ||
        s.kind !== 'alarm' && owner?.spy === me.spy && (s.kind === 'step' || s.kind === 'shot')) continue
      const d = minus(s.point, body)
      const muffled = !hasClearPath(terrain, body, s.point)
      const range = r.hearing * (s.kind === 'step' ? .7 : s.kind === 'blast' ? 1.6 : 1) * (muffled ? r.hearingOccluded : 1)
      if (length(d) > range) continue
      evidence.push({
        bearing: roundBearing(Math.atan2(-d.x, -d.z), muffled ? 4 : 10), kind: s.kind, tick: s.tick, muffled,
        distance: Math.max(2, Math.round(length(flat(d)) / 4) * 4), elevation: Math.abs(d.y) > 1.65 ? Math.sign(d.y) : 0,
      })
    }
    const diskState = this.disks.map((d) => ({
      banked: d.banked,
      carried: !!d.carrier && (me.spy || alive && this.inside(from, this.map.sites[d.index].point, 12)),
      dropped: d.dropped && (me.spy || alive && this.inside(from, d.dropped, 9)) ? d.dropped : undefined,
    }))
    const effects: { id: Entity; point: Vec3; kind: DeviceKind; radius: number }[] = devices.flatMap(([key, a, p, owner]) => {
      const ally = owner.origin && this.world.entities.get(owner.origin, operative)?.spy === me.spy
      const publicEffect = a.kind === 'smoke' || a.kind === 'gas' || a.kind === 'flare' || a.kind === 'flash'
      if (!ally) {
        if (!alive) return []
        const radius = publicEffect ? r.rifleRange : me.spy && vision === 2 ? 7 : 3
        const center = this.inside(from, p.position, radius)
        const rim = (a.kind === 'smoke' || a.kind === 'gas') &&
          this.inside(from, plus(p.position, scale(unit(minus(from, p.position)), a.radius * .72)), radius)
        if (!center && !rim) return []
      }
      if (a.kind === 'tag') return []
      return [{ id: key, point: p.position, kind: a.kind, radius: a.radius }]
    })
    for (const [key, a, p] of this.world.entities.query(thrown, transform)) {
      if (alive && this.inside(from, p.position, r.spySight)) effects.push({ id: key, point: p.position, kind: a.kind, radius: .13 })
    }
    const callouts = rows.flatMap(([key, a]) => {
      if (key === id || a.callout.until <= now || !alive) return []
      if (a.spy === me.spy) return [{ room: a.callout.room, intercepted: false }]
      return me.spy && a.callout.intercepted && !this.jammed(body) ? [{ room: a.callout.room, intercepted: true }] : []
    })
    return {
      players, vision, adapted, inLight: me.spy && alive && (inLight(body) || swept(body)), blind: view ? 0 : me.blind - now,
      ammo: me.ammo, reserve: me.reserve, weapon: me.weapon, kit: [...me.kit],
      reload: me.reload - now, recoil: me.recoil, charges: [...me.charges], gadgetReady: me.gadgetReady - now,
      outage: Math.max(0, this.powerUntil - now), relayCooldown: Math.max(0, this.relayReady - now),
      breaches: [...this.breaches].filter(([, until]) => until > now).map(([index]) => index),
      opened: [...this.opened], openDoors: this.map.doors.filter((_, i) => this.opened[i]).map(door => door.id), lives: this.lives, carrying: this.disks.some((d) => d.carrier === id),
      disks: diskState, silent: me.silent, recovery: me.recovery / ticks(me.silent ? r.silentRecover : r.recover), secured: diskState.filter((d) => d.banked).length,
      effects, sounds: evidence.map((s) => s.bearing), evidence, contacts, callouts, view,
      alarmed: evidence.some((sound) => sound.kind === 'alarm'), masked: me.gasSafe > now, cloaked: me.cloak > now,
      gassed: me.gasSlow, poisoned: me.poisoned > now, assisting: me.assisting / ticks(r.buddyTime),
      round: this.round, matchWinner: this.matchWinner, legs: this.legs.slice(),
      count: rows.length, seats: rows.map(([key, a]) => ({ id: key, slot: a.slot, spy: a.spy, bot: a.bot })),
      difficulty: this.difficulty, remaining: this.remaining, winner: this.winner, pause: this.pause,
      tick: now, life: me.life, ack: me.cmd.seq, velocity: me.motor.velocity, grounded: me.motor.grounded,
      jumpHeld: me.motor.jumpBuffer, surfaceNormal: me.motor.surfaceNormal,
      hit: me.hit, killed: me.killed, hurt: me.hurt, respawn: this.world.entities.get(id, health)!.respawnAt - now,
      grabbing: rows.some(([, a, h]) => h.value && a.grabbedBy === id), held: !!me.grabbedBy,
      stun: me.stun - now, ready: me.ready - now,
    }
  }
}
export type SpyFrame = ReturnType<Infiltration['snapshot']>
