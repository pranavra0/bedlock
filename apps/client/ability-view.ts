import {
  BufferAttribute, BufferGeometry, DynamicDrawUsage, LineBasicMaterial, LineSegments, MathUtils,
  Mesh, ShaderMaterial, Vector3, type Camera, type PerspectiveCamera, type Object3D, type Scene, type WebGLRenderer,
} from 'three'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import type { BouncePad, GravityField, LandingPreview } from '../../packages/shared/combat/abilities'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import { chestPoint } from '../../packages/shared/combat/aim'
import type { Pilot } from '../../packages/shared/combat/combatant'
import { meteorOrigin } from '../../packages/shared/combat/meteor'
import type { PilotViewState, PlaceableView } from '../../packages/shared/combat/presentation'
import type { AbilityProjectile } from '../../packages/shared/combat/projectiles'
import { ticks } from '../../packages/shared/combat/rules'
import { distanceToTerrain, hasClearPath, stageSurface } from '../../packages/shared/physics/stage'
import { dot, length, minus, plus, scale, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import { AbilityBatch, abilityInk, effectPlane, makeAbilityMaterial, type AbilityInk } from './ability-material'
import { RailgunEffects, railgunMuzzle, railgunViewOffset } from './railgun-effects'
import { FirebirdView } from './firebird-view'
import { FrostbiteView } from './frostbite-view'
import { practiceMotor } from '../../packages/shared/combat/components'
import { chillOf } from '../../packages/shared/combat/traction'
import { GunbotForms } from './gunbot-forms'
import { palette, type Quality } from './environment/palette'
import { model } from './assets/models'

const up = vec(0, 1)
const down = vec(0, -1)
const forward = vec(0, 0, 1)
const impactColors = [0xfff6e5, 0x70eaff, 0xff63ab, 0xffcb81]
const contactAxes = [up, down, vec(1), vec(-1), forward, vec(0, 0, -1)]
const ballSpinAxis = new Vector3(0.92, 0.3, -0.25).normalize()
const color = {
  guard: 0xa7dbec, recovery: 0xf6c7a1, hang: 0xd9f3ff, exposed: 0xff6a4d, stagger: 0x8c7f86,
  dust: 0xd7b394, ink: 0x60453e, hot: 0xffe5b5,
}
const inkBudget = { low: 72, medium: 112, high: 160 }
const landingVertices = 192 * 8
type Cue = Extract<CombatEvent, { type: 'ability' }>

export class AbilityView {
  private readonly balls: Mesh[] = []
  private readonly spikeBalls: { root: Object3D; spikes: number[] }[] = []
  private readonly footprint = new LineSegments(new BufferGeometry(), new LineBasicMaterial({
    color: pilotAbilities.meteor.color, opacity: 0.9, transparent: true, depthWrite: false, toneMapped: false,
  }))
  private readonly footprintPositions = new BufferAttribute(new Float32Array(landingVertices * 3), 3).setUsage(DynamicDrawUsage)
  private readonly panels
  private readonly rings
  private readonly pulses
  private readonly ends: number[] = []
  private readonly wallMotion = new Map<string, { revision: number; warps?: number; velocity: Vec3; scrapeAt: number }>()
  private readonly railgun: RailgunEffects
  private readonly firebird: FirebirdView
  private readonly frostbite: FrostbiteView
  private readonly forms: GunbotForms
  private readonly direction = new Vector3()
  private readonly point = new Vector3()
  private readonly axis = new Vector3()
  private readonly impactTangent = new Vector3()
  private readonly impactBitangent = new Vector3()
  private readonly viewOffset = new Vector3()
  private clock = 0
  private inkCount = 0
  private ringCount = 0
  private ballCount = 0
  private spikeBallCount = 0
  private landingCount = 0

  constructor(private readonly scene: Scene, private readonly dodgeball: Mesh, private readonly tier: Quality,
    private readonly light: (point: Vec3, tint: number, energy: number, range: number) => void) {
    const material = makeAbilityMaterial(tier)
    this.panels = new AbilityBatch(160, material)
    this.rings = new AbilityBatch(56, material, tier === 'low' ? 24 : 40)
    this.pulses = new AbilityBatch(inkBudget[tier], material)
    this.railgun = new RailgunEffects(scene)
    this.forms = new GunbotForms(scene, tier)
    this.firebird = new FirebirdView(scene)
    this.frostbite = new FrostbiteView(scene, material, tier !== 'low')
    this.footprint.frustumCulled = false
    this.footprint.geometry.setAttribute('position', this.footprintPositions)
    this.clear()
    scene.add(this.pulses.mesh, this.rings.mesh, this.panels.mesh, this.footprint)
  }

  prepare(renderer: WebGLRenderer, camera: Camera) {
    return renderer.compileAsync(this.panels.mesh, camera, this.scene)
  }

  update(arena: Pilot, local: PilotViewState, peers: readonly PilotViewState[], elapsed: number, viewTick: number, camera: PerspectiveCamera | undefined,
    fieldProjectiles: readonly AbilityProjectile[] = []) {
    this.clock += elapsed
    this.panels.mesh.material.uniforms.clock.value = this.clock
    this.railgun.update(elapsed)
    this.forms.begin(elapsed)
    this.frostbite.begin(elapsed)
    this.drawActor(arena, local, arena.world.tick, camera)
    for (const actor of peers) this.drawActor(arena, actor, viewTick)
    for (const id of this.wallMotion.keys()) if (id !== local.id && !peers.some(actor => actor.id === id)) this.wallMotion.delete(id)
    for (const projectile of fieldProjectiles) this.drawProjectile(projectile, viewTick)
    for (const dummy of arena.world.entities.values(practiceMotor)) {
      if (dummy.vitals.value > 0 && chillOf(arena.world, dummy.id)?.cue === 'frostbite') {
        this.frostbite.frozen({ position: dummy.position, velocity: dummy.velocity, height: 1.75 }, ink => this.add(ink))
      }
    }
    this.frostbite.finish()
    this.forms.finish()
    this.firebird.finish()
    this.finishFrame()
    for (let i = this.ends.length - 1; i >= 0; i--) {
      if (this.ends[i] > this.clock) continue
      const last = this.ends.pop()!
      if (i < this.ends.length) {
        this.ends[i] = last
        this.pulses.move(this.ends.length, i)
      }
    }
    this.pulses.show(this.ends.length)
  }

  clear() {
    this.wallMotion.clear()
    this.ends.length = 0
    this.pulses.show(0)
    this.railgun.clear()
    this.forms.clear()
    this.frostbite.clear()
    this.firebird.finish()
    this.finishFrame()
  }

  private drawActor(arena: Pilot, actor: PilotViewState, tick: number, camera?: PerspectiveCamera) {
    for (const surface of actor.slicks ?? []) this.frostbite.surface(surface, tick)
    if (actor.health > 0 && actor.chill?.cue === 'frostbite' && actor.chill.until > tick) {
      this.frostbite.frozen(actor, ink => this.add(ink))
    }
    for (const projectile of actor.abilities ?? []) this.drawProjectile(projectile, tick)
    for (const placed of actor.placeables ?? []) this.drawPlaceable(placed, tick)
    for (const pad of actor.pads) this.drawPad(pad, tick)
    for (const field of actor.fields) if (field.cue === 'twister') this.drawTwister(arena, field, field.until - tick)
    if (actor.drone?.phase === 'deployed' && actor.drone.ability === 'magnet' && actor.health > 0) {
      this.drawMagnet(arena, chestPoint(actor))
    }
    if (actor.health > 0 && actor.drone?.phase === 'deployed' && actor.drone.ability === 'firebird') this.firebird.wings(actor, tick, this.clock)
    this.forms.actor(actor, tick, camera)
    if ((actor.recovering || actor.staggered) && length(actor.velocity) > 4) this.drawTrail(actor)
    if (actor.guarding) this.drawGuard(actor)
    if (actor.health > 0) {
      this.drawAirReads(actor)
      this.drawWallScrape(arena, actor)
    }
    if (actor.landing?.point) this.drawLanding(arena, actor.landing)
    if (actor.plunging && actor.health > 0) this.drawMeteor(actor)
    if (actor.drone && actor.drone.phase !== 'docked' && actor.health > 0) this.drawDrone(actor.drone)
  }

  private drawPlaceable(placed: PlaceableView, tick: number) {
    if (placed.cue === 'firebird' && tick < placed.until) this.firebird.trail(placed, tick, this.clock)
    if (placed.cue !== 'spike-ball' || tick >= placed.until) return
    let ball = this.spikeBalls[this.spikeBallCount]
    if (!ball) {
      const root = model('spike-ball')
      const spikes = root.getObjectByName('Retractable_spikes') as Mesh
      ball = { root, spikes: spikes.morphTargetInfluences! }
      this.spikeBalls.push(ball)
      this.scene.add(root)
    }
    this.spikeBallCount++
    const deployed = MathUtils.smoothstep(tick, placed.thrownAt, placed.armedAt)
    const retracted = MathUtils.smoothstep(tick, placed.retractAt, placed.until)
    ball.root.visible = true
    ball.root.position.copy(placed.point)
    ball.root.scale.setScalar(placed.radius * (1 - retracted))
    ball.root.quaternion.setFromAxisAngle(ballSpinAxis, deployed * Math.PI * 1.5)
    ball.spikes[0] = 1 - deployed * (1 - retracted)
    if (tick >= placed.armedAt && tick < placed.retractAt) {
      const halo = placed.radius * 1.06
      this.add({ shape: abilityInk.orbit, point: placed.point, axis: up, width: halo, height: halo,
        color: pilotAbilities[placed.cue].color, opacity: 0.36 }, true)
    }
  }

  /** A halo in the ability's color marks a gunbot that is out, so what it is doing reads at a glance. */
  private drawDrone(drone: NonNullable<PilotViewState['drone']>) {
    if (drone.phase === 'deployed' && drone.ability === 'goose') {
      this.drawGooseDraft(drone)
      return
    }
    if (drone.phase === 'deployed' && (drone.ability === 'firebird' || drone.ability === 'magnet' || drone.ability === 'railgun')) return
    const tint = drone.phase === 'rebooting' || !drone.ability ? color.ink : pilotAbilities[drone.ability].color
    const pulse = drone.phase === 'deployed' ? .62 + Math.sin(this.clock * 5) * .08 : .5
    this.add({ shape: abilityInk.orbit, point: drone.position, axis: up, width: pulse, height: pulse, color: tint,
      opacity: drone.phase === 'rebooting' ? .45 : .85 }, true)
  }

  private drawGooseDraft({ position, facing, speed }: NonNullable<PilotViewState['drone']>) {
    const { cruiseSpeed, topSpeed } = pilotAbilities.goose
    const boost = MathUtils.clamp(((speed ?? cruiseSpeed) - cruiseSpeed) / (topSpeed - cruiseSpeed), 0, 1)
    if (boost <= .05) return
    const right = unit(vec(facing.z, 0, -facing.x))
    for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
      const age = (this.clock * 4.2 + i / 3 + side * .12) % 1
      this.point.copy(position).addScaledVector(facing, 1.2 - age * 5).addScaledVector(right, side * (1.6 + age * 1.75))
      this.point.y += i * .25 - .23
      this.add({ shape: abilityInk.ribbon, point: this.point, axis: facing, width: .13, height: 1.1 + boost * 1.3,
        color: i === 2 ? palette.gooseGold : palette.gooseCream, opacity: Math.sin(age * Math.PI) * boost,
        phase: i, plane: effectPlane.ribbon })
    }
  }

  private drawProjectile(projectile: Omit<AbilityProjectile, 'struck'>, tick: number) {
    const { ability, position, direction, distance } = projectile
    const tint = pilotAbilities[ability].color
    if (ability === 'dodgeball') {
      let ball = this.balls[this.ballCount]
      if (!ball) {
        ball = this.dodgeball.clone()
        ball.onBeforeRender = (_renderer, _scene, _camera, _geometry, material) => {
          const shader = material as ShaderMaterial
          shader.uniforms.expiryFlash.value = ball.userData.expiryFlash
          shader.uniformsNeedUpdate = true
        }
        this.balls.push(ball)
        this.scene.add(ball)
      }
      this.ballCount++
      ball.visible = true
      const remaining = projectile.until === undefined ? Infinity : projectile.until - tick
      ball.userData.expiryFlash = remaining > 0 && remaining <= ticks(1.5) && Math.floor(remaining / ticks(.15)) % 2 === 0 ? .75 : 0
      ball.position.copy(position)
      ball.quaternion.setFromAxisAngle(ballSpinAxis, distance / pilotAbilities.dodgeball.radius)
      if (projectile.velocity && length(projectile.velocity) > 10) {
        const tangent = this.axis.set(direction.z, 0, -direction.x).normalize()
        if (tangent.lengthSq() < .001) tangent.set(1, 0, 0)
        for (const side of [-1, 1]) {
          const center = this.point.copy(position).addScaledVector(tangent, side * 1.08).addScaledVector(direction, -1.65)
          this.add({ shape: abilityInk.ribbon, point: center, axis: direction, width: .18, height: 2.75,
            color: tint, opacity: .64, plane: effectPlane.ribbon, phase: side * 2 })
        }
      }
    }
  }

  /** Twister's debris: streaks that spiral up the funnel, and a dust ring where it scrapes the ground. */
  private drawTwister(arena: Pilot, { point, radius, cue }: GravityField, left: number) {
    const { below, above } = pilotAbilities.twister
    const time = this.clock
    const fade = MathUtils.clamp(left / ticks(.34), 0, 1)
    const tint = pilotAbilities[cue].color
    const detail = this.tier === 'low' ? 5 : 10
    for (let i = 0; i < detail; i++) {
      const climb = (time * .9 + i / detail) % 1
      const a = i * 2.4 + time * 7 + climb * 3
      const reach = (.35 + .65 * climb) * radius * .8
      this.point.set(Math.cos(a) * reach, -below + (below + above) * climb, Math.sin(a) * reach).add(point)
      this.axis.set(-Math.sin(a), .35, Math.cos(a)).normalize()
      const opacity = Math.sin(climb * Math.PI) * fade
      this.add({ shape: abilityInk.ribbon, point: this.point, axis: this.axis, width: .14 + climb * .1,
        height: .6 + climb * .7, color: i % 3 ? tint : 0xffffff, opacity, phase: i, plane: effectPlane.ribbon })
    }
    const ground = stageSurface(arena.world.terrain, point, down, below + 1.5, false)
    if (ground) {
      this.point.set(point.x, point.y - ground.timeOfImpact + .06, point.z)
      this.add({ shape: abilityInk.orbit, point: this.point, axis: up, width: radius * .7, height: radius * .7,
        color: color.dust, opacity: .5 * fade, phase: time * 3 }, true)
    }
  }

  private drawMagnet(arena: Pilot, center: Vec3) {
    const { radius, color: tint } = pilotAbilities.magnet
    const cyan = 0x8af6ff
    const time = this.clock
    const detail = this.tier === 'low' ? 9 : 18
    for (let i = 0; i < detail; i++) {
      const travel = (time * (.65 + (i % 3) * .13) + i * .618) % 1
      const angle = i * 2.4 - travel * 2.1 + time * .7
      const reach = .55 + (1 - travel) ** 1.5 * radius * (.55 + (i % 4) * .11)
      const rise = Math.sin(travel * Math.PI) * (i % 3 - 1) * 3
      this.point.set(Math.cos(angle) * reach, rise + .15, Math.sin(angle) * reach).add(center)
      this.axis.copy(center).sub(this.point).normalize()
      const opacity = Math.sin(travel * Math.PI)
      this.add({ shape: abilityInk.ribbon, point: this.point, axis: this.axis,
        width: .11 + travel * .09, height: .52 + reach * .14, color: i % 3 ? tint : cyan,
        opacity: opacity * .88, phase: i, plane: effectPlane.ribbon })
      if (i % 3 === 0) this.add({ shape: abilityInk.flare, point: this.point, axis: up, width: .22, height: .22,
        color: 0xecfaff, opacity, plane: effectPlane.billboard, phase: i })
    }
    for (const side of [-1, 1]) {
      this.axis.set(Math.cos(time * 1.9) * .7 * side, .74, Math.sin(time * 1.9) * .7 * side).normalize()
      this.add({ shape: abilityInk.orbit, point: center, axis: this.axis, width: 1.55, height: 1.55,
        color: side === 1 ? tint : cyan, opacity: .91, phase: time * side * 8 }, true)
    }
    const ground = stageSurface(arena.world.terrain, center, down, 3, false)
    if (ground) {
      this.point.copy(center).addScaledVector(down, ground.timeOfImpact - .08)
      this.add({ shape: abilityInk.orbit, point: this.point, axis: up, width: radius, height: radius,
        color: tint, opacity: .32, phase: -time * 3 }, true)
    }
  }

  private drawMeteor(actor: PilotViewState) {
    const direction = this.direction.copy(actor.velocity).normalize()
    if (direction.lengthSq() < .01) direction.copy(down)
    const strength = MathUtils.clamp(length(actor.velocity) / 37, .3, 1)
    const point = this.point.copy(actor.position)
    point.y += actor.height * .63
    point.addScaledVector(direction, -1.2 * strength)
    this.add({ shape: abilityInk.ribbon, point, axis: direction, width: .65, height: .88 + 2.1 * strength,
      color: pilotAbilities.meteor.color, opacity: .90, plane: effectPlane.ribbon })
    this.add({ shape: abilityInk.ribbon, point: point.addScaledVector(direction, -.68), axis: direction,
      width: 1.02, height: 1.12 + strength, color: color.dust, opacity: .36, phase: 3.2, plane: effectPlane.ribbon })
  }

  private drawGuard(actor: PilotViewState) {
    const point = plus(actor.position, vec(0, actor.height * .49))
    this.add({ shape: abilityInk.orbit, point, axis: up, width: .83, height: .83, color: color.guard, opacity: .75 }, true)
    this.add({ shape: abilityInk.mirror, point, axis: up, width: .77, height: actor.height * .64,
      color: color.guard, opacity: .56, plane: effectPlane.billboard, phase: 2.4 })
  }

  /**
   * Air melee reads. A hanging pilot sits in a slow, pale ring. An open pilot wears a hot crack across the chest.
   * A staggered pilot's jets sputter out as a gray smudge at the back. A knocked-down pilot leaves a dust mark.
   */
  private drawAirReads(actor: PilotViewState) {
    const chest = plus(actor.position, vec(0, actor.height * .55))
    if (actor.hanging) {
      this.add({ shape: abilityInk.orbit, point: chest, axis: up, width: 1.15, height: 1.15, color: color.hang,
        opacity: .38 + Math.sin(this.clock * 3) * .06, phase: this.clock * .4 }, true)
    }
    if (actor.exposed) {
      const pulse = .7 + Math.sin(this.clock * 18) * .3
      this.add({ shape: abilityInk.scar, point: chest, axis: up, width: .62, height: .62, color: color.exposed,
        opacity: .85 * pulse, plane: effectPlane.billboard }, true)
    }
    if (actor.staggered) {
      this.add({ shape: abilityInk.pressure, point: plus(actor.position, vec(0, actor.height * .45)), axis: down,
        width: .42, height: .7, color: color.stagger, opacity: .5 + Math.sin(this.clock * 23) * .2,
        plane: effectPlane.billboard }, true)
    }
    if (actor.knockedDown) {
      this.add({ shape: abilityInk.ripple, point: plus(actor.position, vec(0, .04)), axis: up, width: 1.3, height: 1.3,
        color: color.dust, opacity: .55 }, true)
    }
  }

  private drawTrail(actor: PilotViewState) {
    const distance = Math.min(2.1, length(actor.velocity) * .12)
    const axis = this.direction.copy(actor.velocity).normalize()
    const point = this.point.copy(actor.position).addScaledVector(axis, -distance * .68)
    point.y += actor.height * .65
    this.add({ shape: abilityInk.ribbon, point, axis, width: .34, height: distance, color: color.recovery,
      opacity: .65, plane: effectPlane.ribbon })
  }

  private drawWallScrape(arena: Pilot, actor: PilotViewState) {
    const previous = this.wallMotion.get(actor.id)
    const continuous = previous?.revision === actor.revision && previous.warps === actor.warps
    const sample = { revision: actor.revision, warps: actor.warps, velocity: actor.velocity, scrapeAt: continuous ? previous.scrapeAt : 0 }
    this.wallMotion.set(actor.id, sample)
    const wall = actor.wall
    if (!wall || actor.wallKick || !continuous || this.clock < sample.scrapeAt) return
    const into = -dot(previous.velocity, wall.normal)
    const lost = into + Math.min(0, dot(actor.velocity, wall.normal))
    if (into < 7 || lost < 4) return
    const chest = plus(actor.position, vec(0, actor.height * 0.58))
    const direction = scale(wall.normal, -1)
    const hit = stageSurface(arena.world.terrain, chest, direction, wall.gap + actor.height * 0.35, false)
    if (!hit) return
    const point = plus(chest, scale(direction, Math.max(0, hit.timeOfImpact - 0.045)))
    const tangent = minus(previous.velocity, scale(direction, into))
    const strength = MathUtils.clamp(lost / 18, 0.25, 1)
    this.pulse({ shape: abilityInk.ribbon, point, axis: length(tangent) > 1 ? unit(tangent) : up,
      width: 0.15 + 0.18 * strength, height: 0.45 + strength, color: color.hot, opacity: 0.9, life: 0.14,
      plane: effectPlane.ribbon })
    sample.scrapeAt = this.clock + 0.15
  }

  private drawPad(pad: BouncePad, tick: number) {
    const color = pad.cue ? pilotAbilities[pad.cue].color : 0x96ef96
    const { radius } = pad
    const opacity = .55 + .45 * MathUtils.clamp((pad.until - tick) / ticks(.9), 0, 1)
    this.add({ shape: abilityInk.pad, point: pad.point, axis: pad.normal, width: radius, height: radius,
      color, opacity, phase: pad.until * .14 })
    this.point.copy(pad.point).addScaledVector(pad.direction, .62)
    this.add({ shape: abilityInk.mark, point: this.point, axis: pad.direction, width: .38, height: .58,
      color, opacity: opacity * .79, phase: -1, plane: effectPlane.ribbon })
  }

  private add(ink: AbilityInk, ring = false) {
    if (ring) {
      if (this.ringCount < this.rings.capacity) this.rings.write(this.ringCount++, ink)
    } else if (this.inkCount < this.panels.capacity) this.panels.write(this.inkCount++, ink)
  }

  private pulse(ink: AbilityInk & { life: number }) {
    if (this.ends.length === this.pulses.capacity) return
    const index = this.ends.length
    this.ends.push(this.clock + ink.life)
    this.pulses.write(index, ink, this.clock)
    this.pulses.upload(1, index)
  }

  private finishFrame() {
    this.panels.upload(this.inkCount)
    this.panels.show(this.inkCount)
    this.rings.upload(this.ringCount)
    this.rings.show(this.ringCount)
    for (let i = this.ballCount; i < this.balls.length; i++) this.balls[i].visible = false
    for (let i = this.spikeBallCount; i < this.spikeBalls.length; i++) this.spikeBalls[i].root.visible = false
    this.footprint.visible = this.landingCount > 0
    this.footprint.geometry.setDrawRange(0, this.landingCount)
    if (this.landingCount) {
      this.footprintPositions.addUpdateRange(0, this.landingCount * 3)
      this.footprintPositions.needsUpdate = true
    }
    this.inkCount = this.ringCount = this.ballCount = this.spikeBallCount = this.landingCount = 0
  }

  event(arena: Pilot, event: Cue, camera?: PerspectiveCamera) {
    const { ability, cue, point, to } = event
    const tint = pilotAbilities[ability].color
    const direction = to ? unit(minus(to, point)) : up
    switch (ability) {
      case 'frostbite':
        this.frostbite.event(arena.world, event, ink => this.pulse(ink))
        this.light(point, tint, cue === 'cast' ? 1.35 : .78, cue === 'cast' ? 18 : 9)
        break
      case 'magnet':
        if (cue === 'cast') {
          this.flash(point, 0xbafaff, 1.55)
          this.pulse({ shape: abilityInk.pressure, point, axis: up, width: 2.1, height: 2.1,
            color: tint, opacity: .9, life: .48, growth: 3.9 })
          this.light(point, tint, .48, 9)
        } else if (cue === 'collect' && to) {
          this.flash(to, 0xdafaff, .84)
          this.pulse({ shape: abilityInk.ribbon, point, axis: direction, width: .16, height: .84,
            color: tint, opacity: .95, life: .18, growth: .45, plane: effectPlane.ribbon,
            drift: scale(minus(to, point), 1 / .18) })
          this.pulse({ shape: abilityInk.ripple, point: to, axis: up, width: .58, height: .58,
            color: tint, opacity: .85, life: .28, growth: 2.6 })
        }
        break
      case 'twister':
        if (cue === 'cast') {
          this.light(point, tint, .3, 7)
          this.pulse({ shape: abilityInk.ripple, point, axis: up, width: 1.4, height: 1.4,
            color: tint, opacity: .85, life: .5, growth: 4.2 })
          this.streak(point, direction, tint, 4.5, .35)
        }
        break
      case 'firebird':
        this.flash(point, 0xffed82, cue === 'cast' ? 3 : 1.2)
        this.light(point, tint, 1.6, 15)
        this.pulse({ shape: abilityInk.pressure, point, axis: direction, width: 1.6, height: 1.6, color: tint, opacity: 1, life: .4, growth: 4 })
        if (cue === 'impact') this.streak(point, direction, 0xffcc29, 5, .4)
        break
      case 'wheel':
        if (cue === 'cast') {
          this.flash(point, tint, 1.3)
          this.pulse({ shape: abilityInk.ripple, point: plus(point, vec(0, -.8)), axis: up, width: 1.2, height: 1.2,
            color: color.dust, opacity: .8, life: .45, growth: 3.2 })
        } else if (cue === 'impact') {
          this.shockContact(arena, point, tint)
          this.streak(point, direction, color.hot, 3.4, .3)
          this.light(point, tint, .35, 6)
        }
        break
      case 'goose':
        if (cue === 'cast') {
          this.flash(point, palette.gooseCream, 1.65)
          this.streak(point, direction, palette.goosePink, 3.1, .32)
        }
        break
      case 'boombox':
        if (cue === 'cast' && to) this.shout(point, direction, length(minus(to, point)), tint)
        break
      case 'railgun':
        if (cue === 'cast') {
          this.light(point, 0x6888ff, .42, 8)
        } else if (cue === 'fire' && to) {
          const reach = length(minus(to, point))
          const muzzle = this.direction.copy(point).addScaledVector(direction, Math.min(reach * .4, railgunMuzzle))
          if (camera) muzzle.addScaledVector(railgunViewOffset(camera, point, this.axis, this.viewOffset), Math.min(1, reach / 5))
          this.railgun.fire(muzzle, to, event.radius ?? pilotAbilities.railgun.radius)
          this.flash(muzzle, 0xdaebff, 1.7)
          this.light(muzzle, 0x8baaff, 1.8, 22)
          this.light(plus(point, scale(direction, reach * .43)), 0xa18dff, .85, 16)
          if (reach < pilotAbilities.railgun.range - .1 && reach > 2.5) {
            const contact = plus(to, scale(direction, -.18))
            this.flash(contact, 0xffc5e4, 2.65)
            this.light(contact, 0xd099ff, .72, 10)
          }
        } else if (cue === 'impact') {
          this.railgunImpact(point, direction)
        }
        break
      case 'dodgeball':
        if (cue === 'bounce') this.shockContact(arena, point, tint)
        if (cue === 'impact') this.flash(point, tint, 1.11)
        break
      case 'spike-ball':
        if (cue === 'cast') {
          this.flash(point, tint, 1.2)
          this.streak(point, direction, tint, 3.1, .26)
        } else if (cue === 'impact') {
          this.flash(point, color.hot, 2.2)
          this.streak(point, direction, tint, 5.4, .38)
          this.pulse({ shape: abilityInk.pressure, point, axis: direction, width: 1.45, height: 1.45,
            color: tint, opacity: .92, life: .43, growth: 3.1 })
          this.pulse({ shape: abilityInk.ripple, point, axis: direction, width: 1.2, height: 1.2,
            color: color.hot, opacity: .9, life: .28, growth: 2.6, drift: scale(direction, 4) })
          this.light(point, tint, .58, 10)
        }
        break
      case 'meteor':
        if (cue === 'impact' && event.radius && to) this.meteorScars(arena, point, direction)
        break
    }
  }

  private railgunImpact(point: Vec3, direction: Vec3) {
    this.flash(point, 0xfff2dd, 6.2)
    this.light(point, 0xffacd1, 2.9, 20)
    this.streak(plus(point, scale(direction, -.55)), direction, 0xfff5de, 8, .33)

    for (const [size, life, tint] of [[1.4, .24, 0xfff6e8], [2.3, .37, 0x77ebff], [3.3, .55, 0xff77b4]] as const) {
      this.pulse({ shape: abilityInk.pressure, point, axis: direction, width: size, height: size,
        color: tint, opacity: .96, life, growth: 2.5, drift: scale(direction, 3.5) })
    }

    this.impactTangent.crossVectors(direction, Math.abs(direction.y) < .9 ? up : forward).normalize()
    this.impactBitangent.crossVectors(direction, this.impactTangent)
    const count = this.tier === 'low' ? 8 : 14
    for (let i = 0; i < count; i++) {
      const angle = i * 2.4
      const strength = .7 + (i % 5) * .18
      this.axis.copy(this.impactTangent).multiplyScalar(Math.cos(angle))
        .addScaledVector(this.impactBitangent, Math.sin(angle))
        .addScaledVector(direction, .25 + (i % 4) * .27).normalize()
      this.pulse({ shape: abilityInk.ribbon, point, axis: this.axis, plane: effectPlane.ribbon, width: .22 * strength,
        height: 3.1 * strength, color: impactColors[i % impactColors.length], opacity: 1,
        life: .24 + (i % 4) * .065, drift: scale(this.axis, 12 * strength), growth: .65, phase: i })
    }
  }

  /** Boombox: rings of noise roll down the aim, wider and fainter as they go. */
  private shout(point: Vec3, axis: Vec3, range: number, tint: number) {
    const { halfAngle } = pilotAbilities.boombox
    this.light(point, tint, .45, 7)
    for (let i = 0; i < 5; i++) {
      const distance = range * (.15 + i * .2)
      const width = Math.max(.4, Math.tan(halfAngle) * distance * .9)
      this.pulse({ shape: abilityInk.ripple, point: plus(point, scale(axis, distance * .35)), axis, width: width * .4, height: width * .4,
        color: i % 2 ? 0xffffff : tint, opacity: .9 - i * .12, life: .38 + i * .06, growth: 2.4, drift: scale(axis, distance * 1.4),
        phase: i * 1.7 })
    }
    this.pulse({ shape: abilityInk.pressure, point, axis, width: .9, height: .9, color: tint, opacity: .9, life: .3, growth: 2.6 })
  }

  private streak(point: Vec3, axis: Vec3, tint: number, reach: number, life: number) {
    this.pulse({ shape: abilityInk.ribbon, point: plus(point, scale(axis, reach * .31)), axis,
      width: .36, height: reach * .62, color: tint, opacity: .94, life, growth: 1.17,
      plane: effectPlane.ribbon, drift: scale(axis, reach * .37) })
  }

  private flash(point: Vec3, tint: number, size: number) {
    this.pulse({ shape: abilityInk.flare, point, axis: up, width: size, height: size, color: tint, opacity: 1,
      life: .23, growth: 1.23, plane: effectPlane.billboard })
  }

  private shockContact(arena: Pilot, point: Vec3, tint: number) {
    let surface: { normal: Vec3; point: Vec3; gap: number } | undefined
    for (const axis of contactAxes) {
      const origin = plus(point, scale(axis, .22))
      const hit = stageSurface(arena.world.terrain, origin, scale(axis, -1), .44, false)
      if (!hit || dot(hit.normal, axis) < .25) continue
      const gap = Math.abs(hit.timeOfImpact - .22)
      if (!surface || gap < surface.gap) {
        surface = { gap, normal: hit.normal, point: plus(origin, scale(axis, -hit.timeOfImpact)) }
      }
    }
    if (!surface) {
      this.flash(point, tint, 1.37)
      return
    }
    const normal = surface.normal
    const position = plus(surface.point, scale(normal, .075))
    this.pulse({ shape: abilityInk.pressure, point: position, axis: normal, width: .86, height: .86,
      color: color.dust, opacity: .86, life: .58, growth: 3.5 })
    this.pulse({ shape: abilityInk.ripple, point: position, axis: normal, width: .68, height: .68,
      color: tint, opacity: .92, life: .29, growth: 2.2, phase: 4.2 })
    this.flash(position, color.hot, 1.12)
    this.light(plus(position, scale(normal, .36)), tint, .27, 6.7)
  }

  private meteorScars(arena: Pilot, point: Vec3, direction: Vec3) {
    const { radius, waveRange, waveHalfAngle, hitHeight } = pilotAbilities.meteor
    const across = vec(-direction.z, 0, direction.x)
    const origin = meteorOrigin(point)
    const terrain = arena.world.terrain
    const surfaceAt = (at: Vec3) => {
      const start = vec(at.x, point.y + hitHeight, at.z)
      const hit = stageSurface(terrain, start, down, hitHeight * 2, false)
      if (hit && hit.normal.y >= arena.movement.physics.walkableNormal) {
        return { point: plus(start, scale(down, hit.timeOfImpact)), normal: hit.normal }
      }
      return undefined
    }
    const count = this.tier === 'low' ? 6 : 10
    for (let i = 0; i < count; i++) {
      const angle = (i % 2 ? -1 : 1) * (.12 + (Math.floor(i / 2) + .4) * waveHalfAngle / (count * .5))
      const heading = plus(scale(direction, Math.cos(angle)), scale(across, Math.sin(angle)))
      const distance = (i < 4 ? radius : waveRange) * (.44 + (i * .37 % .36))
      const center = plus(point, scale(heading, distance))
      const ground = surfaceAt(center)
      if (!ground || !hasClearPath(terrain, origin, plus(ground.point, scale(ground.normal, .41)))) continue
      const half = Math.min(1.48, distance * .38)
      const front = surfaceAt(plus(center, scale(heading, half)))
      const back = surfaceAt(plus(center, scale(heading, -half)))
      const align = (end: typeof ground | undefined) =>
        end && Math.abs(dot(minus(end.point, ground.point), ground.normal)) < .15 && dot(end.normal, ground.normal) > .89
      const extent = align(front) && align(back) ? half : .28
      const horizontal = unit(vec(ground.normal.z, 0, -ground.normal.x))
      const cross = Math.abs(ground.normal.y) > .98 ? unit(vec(ground.normal.y, -ground.normal.x)) : horizontal
      const vertical = new Vector3().crossVectors(ground.normal, cross)
      const phase = Math.atan2(-dot(heading, cross), dot(heading, vertical))
      const at = plus(ground.point, scale(ground.normal, .061))
      this.pulse({ shape: abilityInk.scar, point: at, axis: ground.normal, width: .28 + i % 3 * .105, height: extent,
        color: color.ink, opacity: .79, life: 1.46 - i * .045, phase })
      if (i < 4) this.pulse({ shape: abilityInk.ribbon, point: plus(at, scale(ground.normal, .17)), axis: heading,
        width: .20, height: extent, color: color.dust, opacity: .57, life: .56, phase: i * 3.8,
        plane: effectPlane.ribbon, drift: plus(scale(heading, .7), scale(ground.normal, .21)) })
    }
  }

  private drawLanding(arena: Pilot, landing: LandingPreview) {
    const positions = this.footprintPositions
    if (this.landingCount >= landingVertices) return
    this.landingOutline(arena, landing, (a, b) => {
      if (this.landingCount + 2 > landingVertices) return
      positions.setXYZ(this.landingCount++, a.x, a.y, a.z)
      positions.setXYZ(this.landingCount++, b.x, b.y, b.z)
    })
  }

  private landingOutline(arena: Pilot, { point, direction, radius: forecastRadius }: LandingPreview, segment: (a: Vec3, b: Vec3) => void) {
    const { radius, hitHeight, waveRange, waveHalfAngle } = pilotAbilities.meteor
    const { terrain } = arena.world
    const origin = meteorOrigin(point)
    const across = vec(-direction.z, 0, direction.x)
    const onGround = (at: Vec3) => {
      const from = vec(at.x, point.y + hitHeight, at.z)
      const hit = stageSurface(terrain, from, down, hitHeight * 2, false)
      if (hit && hit.normal.y >= arena.movement.physics.walkableNormal) return plus(from, vec(0, 0.075 - hit.timeOfImpact))
      return undefined
    }
    const edge = (angle: number, reach: number) => {
      const offset = plus(scale(direction, Math.cos(angle)), scale(across, Math.sin(angle)))
      const ground = onGround(plus(point, scale(offset, reach)))
      if (!ground) return
      const torso = plus(ground, vec(0, 0.7))
      if (Math.abs(torso.y - point.y) > hitHeight) return
      const delta = minus(torso, origin)
      const distance = length(delta)
      if (distance < 1e-6) return ground
      const clear = distanceToTerrain(terrain, origin, scale(delta, 1 / distance), distance)
      return clear >= distance - 0.04 ? ground : onGround(plus(point, scale(offset, reach * Math.max(0, clear - 0.08) / distance)))
    }
    const trace = (steps: number, sample: (progress: number) => Vec3 | undefined) => {
      let a = sample(0)
      for (let step = 1; step <= steps; step++) {
        const b = sample(step / steps)
        if (a && b && Math.abs(a.y - b.y) < 1.2) segment(a, b)
        a = b
      }
    }
    trace(48, progress => edge(progress * 2 * Math.PI, forecastRadius ?? radius))
    if (forecastRadius !== undefined) return
    trace(24, progress => edge((progress * 2 - 1) * waveHalfAngle, waveRange))
    for (const angle of [-waveHalfAngle, waveHalfAngle]) {
      trace(8, progress => edge(angle, radius + (waveRange - radius) * progress))
    }
  }
}
