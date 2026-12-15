import { infiltrator } from './infiltration-bot'
import type { BotDifficulty } from './ffa'
import { applyDamage } from '../combat/damage'
import type { Pilot } from '../combat/combatant'
import { drop, entries, gates, pipe, pools, rules as r, sites, solids } from '../../content/match/spies'
import { directionOf, facingOf, validateAim } from '../combat/aim'
import { takeStep } from '../combat/motion'
import { traceShot } from '../combat/hitboxes'
import { createCombatWorld, practicePolicy, spawnPilot } from '../combat/world'
import { health } from '../combat/components'
import { resetVitals, ticks } from '../combat/rules'
import { component, type Entity } from '../ecs/world'
import { dot, flat, length, minus, plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { type MovementMotor, resetMovement, slideAgainstTerrain } from '../movement/motor'
import { driveOnGround, updateCrouch } from '../movement/locomotion'
import { TICK } from '../movement/tuning'
import { addStageCollider, distanceToTerrain, hasClearPath, removeStageCollider } from '../physics/stage'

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
}
export type Command = typeof idle
export function readCommand(raw: unknown): Command | undefined {
  if (!raw || typeof raw !== 'object') return
  const c = raw as Command
  if (!Number.isSafeInteger(c.seq) || c.seq <= 0) return
  const { yaw, pitch } = validateAim({ ...c, ads: false, shoulder: 1 })
  const axis = (n: number) => n === 1 || n === -1 ? n : 0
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
    gadget: [1, 2, 3].includes(c.gadget) ? c.gadget : 0,
    reload: !!c.reload,
  }
}
export function eye(m: { position: Vec3; height: number }) {
  return plus(m.position, vec(0, m.height - .19))
}
export function move(m: MovementMotor, c: Command, spy: boolean) {
  updateCrouch(m, spy && c.crouch)
  const low = m.height < m.tuning.standingHeight
  const run = !low && c.sprint
  const speed = low ? r.crawl : (spy ? r.spySpeed : r.mercSpeed) * (run ? r.sprint : 1)
  const heading = unit(plus(scale(facingOf(c.yaw), c.z), scale(facingOf(c.yaw - Math.PI / 2), c.x)))
  const before = m.position
  const forward = facingOf(c.yaw)
  const wall = (y: number) => distanceToTerrain(m.physics.world, plus(before, vec(0, y)), forward, 1) < .62
  const grip = spy && c.jump && !low
  const under = grip && Math.abs(before.x - pipe.x) < pipe.half && Math.abs(before.z - pipe.z) < .52 &&
    before.y < 2.3 && before.y > .96
  const climb = grip && !under && (wall(.01) || wall(.75) || wall(1.25))
  const jump = m.grounded && c.jump && !low && !m.jumpBuffer
  m.jumpBuffer = Number(c.jump)
  if (under) {
    m.velocity = vec(heading.x * r.crawl, (pipe.y - .53 - m.height - before.y) * r.gripSpeed, (pipe.z - before.z) * 10)
  } else if (climb) {
    // Release forward at the lip to hang. Letting go of Space drops the grip.
    const hanging = !wall(1.55) && !m.grounded && c.z <= 0
    m.velocity = plus(scale(forward, wall(.26) ? .4 : 2), vec(0, hanging ? 0 : r.climb))
    if (hanging) m.velocity = vec()
  } else if (m.grounded && !jump) {
    driveOnGround(m, heading, speed, 1, (spy ? r.acceleration : r.mercAcceleration) / m.tuning.groundAcceleration)
  } else {
    const vy = jump ? (spy ? r.jump : r.jump * .62) : m.velocity.y - r.gravity * TICK
    m.velocity = plus(scale(heading, speed), vec(0, low ? Math.max(-r.dropSpeed, vy) : vy))
  }
  slideAgainstTerrain(m, scale(m.velocity, TICK), m.grounded && !jump && !climb && !under)
  m.mode = under || climb ? 'Mantle' : !m.grounded ? 'Airborne' : low ? 'Crouch' : run ? 'Run' : 'Idle'
  return run && m.grounded && length(flat(minus(m.position, before))) > .03
}
export function behind(from: Vec3, to: Vec3, yaw: number) {
  const delta = minus(to, from)
  return length(delta) <= r.rearRange && dot(unit(flat(delta)), facingOf(yaw)) > r.rearDot
}
function agent(slot: number, pilot: Pilot) {
  return {
    slot,
    bot: false,
    pilot,
    motor: pilot.movement,
    spy: slot < 2,
    cmd: idle,
    queue: [] as Command[],
    last: 0,
    stun: 0,
    ammo: r.magazine,
    reload: 0,
    recoil: 0,
    charges: [r.charges, r.charges, r.charges],
    gadgetReady: 0,
    blind: 0,
    ready: 0,
    noise: false,
    life: 0,
    hit: 0,
    killed: false,
    grabbedBy: '' as Entity,
    grabStart: 0,
    takedown: 0,
    shot: 0,
    footstep: 0,
    hurt: 0,
    attacker: '',
  }
}
type Agent = ReturnType<typeof agent>
export const operative = component<Agent>('operative')
const duration = (i: number) => ticks(i === 2 ? r.prime + r.purge : i === 1 ? r.steal : r.hack)
const terminal = component<{ index: number; owner: Entity; progress: number }>('terminal')
type Effect = { kind: 'smoke' | 'chaff' | 'trap' | 'flash'; point: Vec3; until: number; owner: Entity }
const area = component<Effect>('museumEffect')
export function setGate(world: MovementMotor['physics']['world'], index: number, open: boolean) {
  if (open) removeStageCollider(world, gates[index])
  else addStageCollider(world, gates[index])
  world.step()
}
function obscures(from: Vec3, to: Vec3, center: Vec3) {
  const ray = minus(to, from)
  const t = Math.max(0, Math.min(1, dot(minus(center, from), ray) / Math.max(.001, dot(ray, ray))))
  return length(minus(plus(from, scale(ray, t)), center)) < r.radius
}
export class Infiltration {
  readonly world = createCombatWorld(solids, {
    authoritative: true,
    policy: { ...practicePolicy, respawnTime: () => r.respawn },
  })
  private get roster() {
    return this.world.entities.query(operative, health)
  }
  private get consoles() {
    return this.world.entities.query(terminal).map(([, t]) => t)
  }
  private brains = new Map<number, ReturnType<typeof infiltrator>>()
  lives = r.lives
  opened = [false, false]
  carrier: Entity = ''
  private serial = 0
  private emit(owner: Entity, kind: Effect['kind'], point: Vec3, seconds = r[kind]) {
    const e = this.world.entities
    e.set(e.create('effect-' + ++this.serial), area, { kind, owner, point, until: this.world.tick + ticks(seconds) })
  }
  private get effects() {
    return this.world.entities.query(area).map(([, a]) => a)
  }
  private jammed(p: Vec3) {
    return this.effects.some((a) => a.kind === 'chaff' && length(minus(a.point, p)) < r.radius)
  }
  round = 1
  remaining = ticks(r.round)
  winner = ''
  pause = 0
  constructor(readonly difficulty: BotDifficulty = 'Normal') {
    const e = this.world.entities
    sites.forEach((_, index) => e.set(e.create('site-' + index), terminal, { index, owner: '', progress: 0 }))
  }
  join(id: string, spy?: boolean) {
    const seats = entries.map((_, slot) => this.roster.find(([, a]) => a.slot === slot))
    const available = (i: number) => seats[i]?.[1].bot ?? true
    const preferred = seats.findIndex((_, i) => available(i) && this.isSpy(i) === spy)
    const slot = preferred >= 0 ? preferred : seats.findIndex((_, i) => available(i))
    if (slot < 0) throw Error('Full room')
    const old = seats[slot]
    if (old) this.remove(old[0])
    this.add(id, slot, false)
    seats.forEach((seat, i) => {
      if (!seat && slot !== i) this.add('bot-' + i, i, true)
    })
  }
  private add(id: string, slot: number, bot: boolean) {
    const e = this.world.entities
    const pilot = spawnPilot(this.world, entries[slot], { id, baseHealth: r.health })
    const a = agent(slot, pilot)
    e.set(id, operative, a)
    this.spawn(a, bot)
  }
  private remove(id: string) {
    if (this.carrier === id) this.carrier = ''
    for (const t of this.consoles) {
      if (t.owner === id && t.progress < duration(t.index) && !(t.index === 2 && t.progress >= ticks(r.prime))) {
        t.owner = ''
        t.progress = 0
      }
    }
    this.world.entities.destroy(id)
  }
  leave(id: string) {
    const a = this.world.entities.get(id, operative)
    if (!a) return
    this.remove(id)
    this.add('bot-' + a.slot, a.slot, true)
  }
  private isSpy(slot: number) {
    return (slot < 2) === (this.round % 2 === 1)
  }
  private spawn(a: Agent, bot = a.bot) {
    const spy = this.isSpy(a.slot)
    const index = a.slot % 2 + (spy ? 0 : 2)
    resetMovement(a.motor, entries[index])
    Object.assign(a, agent(a.slot, a.pilot), { spy, life: a.life + 1, cmd: { ...idle, yaw: spy ? 0 : Math.PI } })
    a.pilot.look.stride = 0
    a.pilot.life.revision = a.life
    a.bot = bot
    if (bot) this.brains.set(a.slot, infiltrator(a.slot, this.difficulty, a.life))
    else this.brains.delete(a.slot)
  }
  private reset() {
    this.lives = r.lives
    this.carrier = ''
    this.opened.forEach((open, i) => {
      if (open) setGate(this.world.terrain, i, false)
    })
    this.opened = [false, false]
    for (const [id] of this.world.entities.query(area)) this.world.entities.destroy(id)
    this.remaining = ticks(r.round)
    this.pause = 0
    this.winner = ''
    for (const [, a, v] of this.roster) {
      this.spawn(a)
      resetVitals(v)
    }
    for (const t of this.consoles) {
      t.owner = ''
      t.progress = 0
    }
  }
  input(id: string, life: number, raw: unknown) {
    const a = this.world.entities.get(id, operative)
    const c = readCommand(raw)
    if (!a || !c || life !== a.life || c.seq <= (a.queue.at(-1) ?? a.cmd).seq) return
    if (a.queue.length >= 8) a.queue.shift()
    a.queue.push(c)
  }
  step() {
    this.world.events.length = 0
    const now = ++this.world.tick
    const rows = this.roster
    if (rows.length !== 4) return
    if (this.pause) {
      if (!--this.pause) {
        this.round++
        this.reset()
      }
      return
    }
    const terrain = this.world.terrain
    for (const [id, a] of this.world.entities.query(area)) if (a.until <= now) this.world.entities.destroy(id)
    for (const [, a] of rows) {
      if (!a.grabbedBy) continue
      const holder = this.world.entities.get(a.grabbedBy, operative)
      if (
        !holder || !holder.pilot.vitals.value || !holder.cmd.use || holder.stun > now ||
        !behind(eye(holder.motor), eye(a.motor), a.cmd.yaw)
      ) a.grabbedBy = ''
    }
    // All bots sense the same pre-motion tick through the player visibility filter.
    for (const [id, a, v] of rows) {
      if (a.bot && v.value && now >= a.stun) {
        this.input(id, a.life, this.brains.get(a.slot)!(this, this.snapshot(id), id))
      }
    }
    for (const [, a, v] of rows) {
      if (!v.value) {
        if (now < v.respawnAt) continue
        this.spawn(a)
        resetVitals(v)
      }
      if (a.reload && a.reload <= now) {
        a.ammo = r.magazine
        a.reload = 0
      }
      a.recoil = Math.max(0, a.recoil - r.kick * r.recoilRecovery)
      const next = a.queue.shift()
      if (next) {
        a.cmd = a.grabbedBy || a.stun > now ? { ...idle, seq: next.seq, yaw: a.cmd.yaw, pitch: a.cmd.pitch } : next
        a.last = now
      }
      if (now - a.last > ticks(r.inputTimeout)) a.cmd = { ...idle, seq: a.cmd.seq, yaw: a.cmd.yaw, pitch: a.cmd.pitch }
      a.pilot.look.aim = { yaw: a.cmd.yaw, pitch: a.cmd.pitch, ads: true, shoulder: 1 }
      const before = a.motor.position
      a.noise = move(a.motor, a.grabbedBy || a.stun > now ? idle : a.cmd, a.spy)
      if (a.motor.grounded && a.motor.height === a.motor.tuning.standingHeight && takeStep(a.pilot, before)) {
        a.footstep = now
      }
    }
    // Resolve all contacts against the same post-motion poses.
    const grabs: { source: Entity; target: Agent }[] = []
    let broken = false
    const hits: { source: Entity; target: Entity; stun: boolean }[] = []
    for (const [id, a, v] of rows) {
      const c = a.cmd
      if (!v.value || a.stun > now) continue
      const origin = eye(a.motor)
      const foes = rows.filter(([, b, h]) => h.value && a.spy !== b.spy)
      if (!a.spy && !a.reload && a.ammo < r.magazine && (c.reload || !a.ammo)) a.reload = now + ticks(r.reload)
      const kinds: Effect['kind'][] = a.spy ? ['smoke', 'flash', 'chaff'] : ['trap', 'flash']
      const kind = kinds[c.gadget - 1]
      if (a.last === now && kind && a.gadgetReady <= now && a.charges[c.gadget - 1]) {
        a.charges[c.gadget - 1]--
        a.gadgetReady = now + ticks(r.gadgetDelay)
        const dir = directionOf(c.yaw, c.pitch)
        const range = Math.max(0, distanceToTerrain(terrain, origin, dir, r.toss) - .2)
        const point = kind === 'trap' ? plus(a.motor.position, vec(0, .22)) : plus(origin, scale(dir, range))
        this.emit(id, kind, point)
        if (kind === 'flash') {
          for (const [, b, h] of rows) {
            const p = eye(b.motor)
            if (h.value && length(minus(point, p)) < r.radius && hasClearPath(terrain, p, point)) {
              b.blind = now + ticks(r.flash)
            }
          }
        }
      }
      if (a.spy && c.use) {
        if (length(minus(origin, gates[1].center)) < r.reach) broken = true
        const rear = foes.find(([, b]) => {
          const p = eye(b.motor)
          return behind(origin, p, b.cmd.yaw) && hasClearPath(terrain, origin, p)
        })
        if (rear) {
          const guard = rear[1]
          if (guard.stun <= now && (guard.grabbedBy !== id || now - guard.grabStart < ticks(r.grab))) {
            grabs.push({ source: id, target: guard })
            continue
          }
          a.takedown = now
          hits.push({ source: id, target: rear[0], stun: false })
          continue
        }
      }
      if (!c.fire || a.ready > now || a.reload || (!a.spy && !a.ammo)) continue
      a.shot = now
      a.ready = now + ticks(a.spy ? r.zapDelay : r.rifleDelay)
      const dir = directionOf(c.yaw, c.pitch + a.recoil)
      if (!a.spy) {
        a.ammo--
        a.recoil += r.kick
      }
      const { target } = traceShot(
        a.pilot,
        origin,
        dir,
        a.spy ? r.zapRange : r.rifleRange,
        foes.map(([, b]) => b.pilot),
      )
      if (target) hits.push({ source: id, target: target.id, stun: a.spy })
    }
    for (const { source, target } of grabs) {
      if (target.grabbedBy) continue
      target.grabbedBy = source
      target.grabStart = now
    }
    for (const hit of hits) {
      const e = this.world.entities, b = e.get(hit.target, operative)!, v = e.get(hit.target, health)!
      if (!v.value) continue
      const source = e.get(hit.source, operative)!
      source.hit = now
      b.attacker = hit.source
      b.hurt = now
      if (hit.stun) b.stun = now + ticks(r.stun)
      else {
        applyDamage(this.world, {
          source: hit.source,
          target: hit.target,
          amount: b.spy ? r.rifleDamage : r.health,
          delivery: b.spy ? 'weapon' : 'melee',
          weapon: b.spy ? 'smg' : undefined,
        })
      }
      source.killed = !v.value
      if (!v.value && b.spy) {
        this.lives--
        if (this.carrier === hit.target) this.carrier = ''
      }
    }
    const consoles = this.consoles
    for (const t of consoles) {
      if (t.progress === duration(t.index)) continue
      // Once primed the pressure release runs unattended, even if the spy dies.
      if (t.index === 2 && t.progress >= ticks(r.prime)) {
        if (++t.progress === duration(t.index)) {
          this.emit(t.owner, 'smoke', vec(6, 1, 4), r.coolantSmoke)
          this.emit(t.owner, 'smoke', vec(10, 1, 0), r.coolantSmoke)
        }
        continue
      }
      if (t.index === 1 && this.carrier) {
        const a = this.world.entities.get(this.carrier, operative)!
        if (length(minus(eye(a.motor), drop)) < r.reach && hasClearPath(terrain, eye(a.motor), drop)) {
          t.progress = duration(t.index)
          this.carrier = ''
        }
        continue
      }
      const p = sites[t.index].point
      const eligible = rows.filter(([id, a, v]) =>
        a.spy && v.value && a.cmd.use && !a.cmd.fire && !a.cmd.jump && !a.cmd.x && !a.cmd.z && a.motor.grounded &&
        length(flat(a.motor.velocity)) < .01 &&
        !hits.some((h) => h.target === id || h.source === id) && length(minus(eye(a.motor), p)) <= r.reach &&
        hasClearPath(terrain, eye(a.motor), p)
      )
      const owner = eligible.find(([id]) => id === t.owner)?.[0] ?? eligible[0]?.[0] ?? ''
      t.progress = owner ? owner === t.owner ? t.progress + 1 : 1 : 0
      t.owner = owner
      if (t.index === 1 && t.progress === duration(t.index)) {
        this.carrier = owner
        t.progress = 0
      }
    }
    for (const [i, open] of [consoles[0].progress === duration(0), broken].entries()) {
      if (open && !this.opened[i]) {
        this.opened[i] = true
        setGate(terrain, i, true)
      }
    }
    this.remaining--
    if (consoles.filter((t) => t.progress === duration(t.index)).length >= r.required) this.winner = 'Spies'
    else if (!this.remaining || this.lives <= 0) this.winner = 'Mercs'
    if (this.winner) this.pause = ticks(r.intermission)
  }
  snapshot(id: string) {
    const me = this.world.entities.get(id, operative)!
    const now = this.world.tick, rows = this.roster, terrain = this.world.terrain
    const progress = this.consoles.map((t) => t.progress / duration(t.index))
    const sounds: number[] = []
    let alarmed = false
    const audibleSteps: { bearing: number; tick: number }[] = []
    const from = eye(me.motor)
    const vision = me.blind > now || this.jammed(from) ? 0 : me.cmd.vision
    const effects = this.effects
    const players = rows.flatMap(([key, a, v]) => {
      const m = a.motor, p = eye(m), d = minus(p, from), distance = length(d)
      if (key !== id && !v.value && now - a.hurt > ticks(1.5)) return []
      if (a.spy !== me.spy) {
        const alarm = !me.spy && effects.some((e) =>
          e.kind === 'trap' && !this.jammed(e.point) &&
          length(minus(p, e.point)) < r.radius && hasClearPath(terrain, e.point, p)
        )
        if (alarm && v.value) alarmed = true
        if (v.value && (alarm || a.noise && distance < r.hearing)) {
          const bearing = Math.round(Math.atan2(-d.x, -d.z) * 4 / Math.PI) * Math.PI / 4
          sounds.push(bearing)
          if (a.footstep) audibleSteps.push({ bearing, tick: a.footstep })
        }
        const lit = (progress[0] < 1 && pools.some((q) =>
          length(minus(q, p)) < r.fixtureRadius && hasClearPath(terrain, q, p)
        )) ||
          sites.some((s, i) =>
            progress[i] < 1 && !(i === 1 && this.carrier) && length(minus(p, s.point)) < r.lightRadius &&
            hasClearPath(terrain, s.point, p)
          )
        const beam = !me.spy && !lit && rows.some(([, b, h]) =>
          !b.spy && h.value && b.cmd.light && b.stun <= now &&
          length(minus(p, eye(b.motor))) < r.beam &&
          dot(directionOf(b.cmd.yaw, b.cmd.pitch), unit(minus(p, eye(b.motor)))) > Math.cos(r.beamAngle) &&
          hasClearPath(terrain, eye(b.motor), p)
        )
        const thermal = me.spy && vision === 2 && distance < r.thermal
        const sensed = !me.spy && !this.jammed(p) && (vision === 1 && length(m.velocity) > r.motion ||
          vision === 2 && (a.cmd.vision || a.cmd.use || a.ready > now))
        const exposed = lit || beam || sensed || (!a.spy && a.cmd.light)
        if (
          me.blind > now || !hasClearPath(terrain, from, p) ||
          (!thermal && effects.some((e) => e.kind === 'smoke' && obscures(from, p, e.point))) ||
          (!thermal && distance > (me.spy && vision === 1 ? r.spySight : exposed ? r.rifleRange : r.darkSight)) ||
          ((distance > 2 || Math.abs(d.y) > 1.35) &&
            dot(directionOf(me.cmd.yaw, me.cmd.pitch), unit(d)) < (me.spy ? r.spyViewThreshold : r.viewThreshold))
        ) return []
      }
      return [{
        id: key,
        slot: a.slot,
        revision: a.life,
        climbing: m.mode === 'Mantle',
        grounded: m.grounded,
        velocity: m.velocity,
        hurt: a.hurt,
        staggered: !!a.grabbedBy || a.stun > now,
        spy: a.spy,
        position: m.position,
        height: m.height,
        yaw: a.cmd.yaw,
        pitch: a.cmd.pitch,
        light: !!v.value && !a.spy && a.cmd.light && a.stun <= now,
        shot: a.shot,
        footstep: a.spy === me.spy ? a.footstep : 0,
        takedown: a.takedown,
        health: v.value,
      }]
    })
    return {
      players,
      vision,
      blind: me.blind - now,
      ammo: me.ammo,
      reload: me.reload - now,
      recoil: me.recoil,
      charges: [...me.charges],
      gadgetReady: me.gadgetReady - now,
      opened: [...this.opened],
      lives: this.lives,
      carrying: this.carrier === id,
      stolen: !!this.carrier,
      effects: effects.filter((e) =>
        e.kind !== 'trap' || !me.spy || length(minus(e.point, from)) < 3 && hasClearPath(terrain, from, e.point)
      )
        .map(({ point, kind }) => ({ point, kind })),
      sounds,
      alarmed,
      audibleSteps,
      purging: progress[2] >= ticks(r.prime) / duration(2) && progress[2] < 1,
      progress,
      round: this.round,
      count: rows.length,
      seats: rows.map(([key, a]) => ({ id: key, slot: a.slot, spy: a.spy, bot: a.bot })),
      difficulty: this.difficulty,
      remaining: this.remaining,
      winner: this.winner,
      pause: this.pause,
      tick: now,
      life: me.life,
      ack: me.cmd.seq,
      velocity: me.motor.velocity,
      grounded: me.motor.grounded,
      jumpHeld: me.motor.jumpBuffer,
      surfaceNormal: me.motor.surfaceNormal,
      hit: me.hit,
      killed: me.killed,
      hurt: me.hurt,
      respawn: this.world.entities.get(id, health)!.respawnAt - now,
      grabbing: rows.some(([, a, h]) => h.value && a.grabbedBy === id),
      held: !!me.grabbedBy,
      stun: me.stun - now,
      ready: me.ready - now,
    }
  }
}
export type SpyFrame = ReturnType<Infiltration['snapshot']>
