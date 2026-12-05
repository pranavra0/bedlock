import { markOf } from '../../packages/shared/combat/effects'
import { practiceMotor } from '../../packages/shared/combat/components'
import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, IcosahedronGeometry, LineBasicMaterial, LineSegments, MathUtils,
  Mesh, MeshBasicMaterial, ShaderMaterial, Vector3, type Camera, type Scene, type WebGLRenderer,
} from 'three'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import type { BouncePad, CastSolution, GravityField, LandingPreview, MirrorBarrier, RailCharge } from '../../packages/shared/combat/abilities'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import type { Pilot } from '../../packages/shared/combat/combatant'
import { chargeEndpoint } from '../../packages/shared/combat/casting'
import { meteorOrigin } from '../../packages/shared/combat/meteor'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import type { AbilityProjectile } from '../../packages/shared/combat/projectiles'
import { isDead, ticks } from '../../packages/shared/combat/rules'
import { distanceToTerrain, hasClearPath, stageSurface } from '../../packages/shared/physics/stage'
import { dot, length, minus, plus, scale, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import { AbilityBatch, abilityInk, effectPlane, makeAbilityMaterial, type AbilityInk } from './ability-material'
import { GrappleView, type GrappleOrigin } from './grapple-view'
import type { Quality } from './environment/palette'

const up = vec(0, 1)
const down = vec(0, -1)
const forward = vec(0, 0, 1)
const contactAxes = [up, down, vec(1), vec(-1), forward, vec(0, 0, -1)]
const ballSpinAxis = new Vector3(0.92, 0.3, -0.25).normalize()
const gem = new IcosahedronGeometry(1)
const color = {
  guard: 0xa7dbec, recovery: 0xf6c7a1,
  dust: 0xd7b394, ink: 0x60453e, hot: 0xffe5b5,
}
const inkBudget = { low: 72, medium: 112, high: 160 }
const landingVertices = 192 * 8
const arcPreview = new Color(0x8988cd)
const arcAssist = new Color(0xe3d2ff)
type Cue = Extract<CombatEvent, { type: 'ability' }>

export class AbilityView {
  private readonly guide = new LineSegments(new BufferGeometry(),
    new LineBasicMaterial({ vertexColors: true, opacity: 0.82, transparent: true, depthWrite: false, toneMapped: false }))
  private readonly guideColor = new Color()
  private readonly endpoint = new Mesh(gem, new MeshBasicMaterial({
    color: 0xffffff, opacity: 0.65, transparent: true, depthWrite: false, toneMapped: false,
  }))
  private readonly balls: Mesh[] = []
  private readonly footprint = new LineSegments(new BufferGeometry(), new LineBasicMaterial({
    color: pilotAbilities.meteor.color, opacity: 0.9, transparent: true, depthWrite: false, toneMapped: false,
  }))
  private readonly footprintPositions = new BufferAttribute(new Float32Array(landingVertices * 3), 3).setUsage(DynamicDrawUsage)
  private readonly panels
  private readonly rings
  private readonly pulses
  private readonly grapple
  private readonly ends: number[] = []
  private readonly direction = new Vector3()
  private readonly point = new Vector3()
  private readonly axis = new Vector3()
  private clock = 0
  private inkCount = 0
  private ringCount = 0
  private ballCount = 0
  private landingCount = 0
  private guideCount = 0

  constructor(private readonly scene: Scene, private readonly dodgeball: Mesh, private readonly tier: Quality,
    private readonly light: (point: Vec3, tint: number, energy: number, range: number) => void, grappleOrigin: GrappleOrigin) {
    const material = makeAbilityMaterial(tier)
    this.grapple = new GrappleView(scene, grappleOrigin)
    this.panels = new AbilityBatch(160, material)
    this.rings = new AbilityBatch(56, material, tier === 'low' ? 24 : 40)
    this.pulses = new AbilityBatch(inkBudget[tier], material)
    this.guide.geometry.setAttribute('position', new BufferAttribute(new Float32Array(1024 * 3), 3).setUsage(DynamicDrawUsage))
    this.guide.geometry.setAttribute('color', new BufferAttribute(new Float32Array(1024 * 3), 3).setUsage(DynamicDrawUsage))
    this.guide.frustumCulled = this.footprint.frustumCulled = false
    this.footprint.geometry.setAttribute('position', this.footprintPositions)
    this.clear()
    scene.add(this.pulses.mesh, this.rings.mesh, this.panels.mesh, this.guide, this.endpoint, this.footprint)
  }

  prepare(renderer: WebGLRenderer, camera: Camera) {
    return Promise.all([renderer.compileAsync(this.panels.mesh, camera, this.scene),
      renderer.compileAsync(this.grapple.mesh, camera, this.scene)])
  }

  update(arena: Pilot, local: PilotViewState, peers: readonly PilotViewState[], elapsed: number, viewTick: number) {
    this.clock += elapsed
    this.panels.mesh.material.uniforms.clock.value = this.clock
    let priorityRail: RailCharge | undefined
    let shortest = Infinity
    for (const actor of peers) {
      if (!actor.rail || viewTick < actor.rail.lockAt) continue
      const distance = this.point.copy(actor.position).distanceToSquared(local.position)
      if (distance < shortest) {
        priorityRail = actor.rail
        shortest = distance
      }
    }
    this.drawActor(arena, local, arena.world.tick, local.rail)
    for (const actor of peers) this.drawActor(arena, actor, viewTick, priorityRail)
    for (const target of arena.world.entities.values(practiceMotor)) {
      const mark = markOf(target)
      if (!isDead(target.vitals) && mark) this.drawAnchor(target.position, 1.72, mark.at - arena.world.tick)
    }
    this.finishFrame()
    this.grapple.finishFrame()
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
    this.ends.length = 0
    this.pulses.show(0)
    this.finishFrame()
    this.grapple.finishFrame()
    this.guide.visible = this.endpoint.visible = false
  }

  private drawActor(arena: Pilot, actor: PilotViewState, tick: number, priorityRail?: RailCharge) {
    this.grapple.draw(actor, tick)
    for (const projectile of actor.abilities ?? []) this.drawProjectile(projectile, tick)
    for (const pad of actor.pads) this.drawPad(pad, tick)
    for (const field of actor.fields) this.drawWell(field, field.until - tick)
    if (actor.mirror) this.drawMirror(actor.mirror, tick)
    if (actor.mark) this.drawAnchor(actor.position, actor.height, actor.mark.at - tick)
    if (actor.recovering && length(actor.velocity) > 5) this.drawTrail(actor)
    if (actor.guarding) this.drawGuard(actor)
    if (actor.landing?.point) this.drawLanding(arena, actor.landing)
    if (actor.plunging && actor.health > 0) this.drawMeteor(actor)
    if (actor.rail) this.drawRail(arena, actor.rail, tick, actor.rail === priorityRail)
  }

  private drawProjectile(projectile: Omit<AbilityProjectile, 'struck'>, tick: number) {
    const { ability, position, direction, distance } = projectile
    if (ability === 'arcShot') return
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
      if (projectile.velocity && length(projectile.velocity) > 17) {
        const tangent = this.axis.set(direction.z, 0, -direction.x).normalize()
        if (tangent.lengthSq() < .001) tangent.set(1, 0, 0)
        for (const side of [-1, 1]) {
          const center = this.point.copy(position).addScaledVector(tangent, side * 3.75).addScaledVector(direction, -3.2)
          this.add({ shape: abilityInk.ribbon, point: center, axis: direction, width: .28, height: 2.75,
            color: tint, opacity: .38, plane: effectPlane.ribbon, phase: side * 2 })
        }
      }
      return
    }
    const rail = ability === 'rail'
    const tail = Math.min(distance, rail ? 5.2 : 1.7)
    if (tail > .08) this.add({ shape: abilityInk.ribbon, point: plus(position, scale(direction, -tail * .48)), axis: direction,
      width: rail ? .27 : .21, height: tail * .55, color: tint, opacity: .96, plane: effectPlane.ribbon, phase: distance })
    this.add({ shape: abilityInk.flare, point: position, axis: up, width: rail ? .52 : .44, height: rail ? .45 : .41,
      color: tint, opacity: 1, plane: effectPlane.billboard })
  }

  private drawWell({ point, radius, cue }: GravityField, left: number) {
    const { color } = pilotAbilities[cue]
    const time = this.clock
    const fade = MathUtils.clamp(left / ticks(.34), 0, 1)
    const direction = this.direction.set(Math.cos(time * .8), .24, Math.sin(time * .8)).normalize()
    const boundary = .52 + fade * .48
    this.add({ shape: abilityInk.orbit, point, axis: up, width: radius, height: radius, color, opacity: .72 * boundary }, true)
    this.add({ shape: abilityInk.orbit, point, axis: direction, width: radius, height: radius,
      color, opacity: .67 * boundary, phase: 2 }, true)
    const detail = this.tier === 'low' ? 3 : 6
    for (let i = 0; i < detail; i++) {
      const pull = (time * .78 + i / detail) % 1
      const a = i * 2.4 + time * 2.9 + pull * 1.4
      const reach = (.86 - .80 * pull) * radius
      this.point.set(Math.cos(a) * reach, Math.sin(a * 1.7 + i) * reach * .54, Math.sin(a) * reach).add(point)
      this.axis.copy(point).sub(this.point).normalize()
      const opacity = Math.sin(pull * Math.PI) * fade
      this.add({ shape: abilityInk.ribbon, point: this.point, axis: this.axis, width: .13 + pull * .12,
        height: .54 + pull * .57, color, opacity, phase: i, plane: effectPlane.ribbon })
    }
    this.add({ shape: abilityInk.flare, point, axis: up, width: .61 + Math.sin(time * 11) * .12, height: .77,
      color, opacity: .96 * fade, plane: effectPlane.billboard })
  }

  private drawMirror(mirror: MirrorBarrier, tick: number) {
    const { color, radius, duration } = pilotAbilities.mirror
    const left = (mirror.until - tick) / ticks(duration)
    this.add({ shape: abilityInk.mirror, point: mirror.point, axis: mirror.direction, width: radius, height: radius,
      color, opacity: .54 + .46 * MathUtils.smoothstep(left, 0, .24), phase: mirror.until * .1 })
  }

  private drawAnchor(position: Vec3, height: number, remaining: number) {
    const { color, delay } = pilotAbilities.knockdown
    const progress = 1 - MathUtils.clamp(remaining / ticks(delay), 0, 1)
    const radius = height * (.62 - progress * .28)
    this.add({ shape: abilityInk.orbit, point: plus(position, vec(0, height * (.46 - progress * .22))),
      axis: up, width: radius, height: radius, color, opacity: .87, phase: progress * 7 }, true)
    this.add({ shape: abilityInk.mark, point: plus(position, vec(0, height + .58 - progress * .37)), axis: up,
      width: .48, height: .40, color, opacity: .78 + progress * .22, plane: effectPlane.billboard })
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

  private drawRail(arena: Pilot, charge: RailCharge, tick: number, priority: boolean) {
    const { color, radius, windup } = pilotAbilities.rail
    const locked = tick >= charge.lockAt
    const progress = MathUtils.clamp(1 - (charge.at - tick) / ticks(windup), 0, 1)
    const distance = length(minus(chargeEndpoint(arena, charge).to, charge.from))
    if (distance < .001) return
    const center = plus(charge.from, scale(charge.direction, distance * .5))
    this.add({ shape: abilityInk.lane, point: center, axis: charge.direction, width: locked && priority ? radius : .078,
      height: distance * .5, color, opacity: locked ? .96 : .67, phase: locked && priority ? 1 : -1,
      plane: effectPlane.ribbon })
    this.add({ shape: abilityInk.flare, point: plus(charge.from, scale(charge.direction, .25)), axis: charge.direction,
      width: .29 + progress * .33, height: .29 + progress * .33, color, opacity: .96, plane: effectPlane.billboard })
    if (locked && priority) this.add({ shape: abilityInk.orbit, point: plus(charge.from, scale(charge.direction, distance)),
      axis: charge.direction, width: radius, height: radius, color, opacity: .9 }, true)
  }

  private drawGuard(actor: PilotViewState) {
    const point = plus(actor.position, vec(0, actor.height * .49))
    this.add({ shape: abilityInk.orbit, point, axis: up, width: .83, height: .83, color: color.guard, opacity: .75 }, true)
    this.add({ shape: abilityInk.mirror, point, axis: up, width: .77, height: actor.height * .64,
      color: color.guard, opacity: .56, plane: effectPlane.billboard, phase: 2.4 })
  }

  private drawTrail(actor: PilotViewState) {
    const distance = Math.min(2.1, length(actor.velocity) * .12)
    const axis = this.direction.copy(actor.velocity).normalize()
    const point = this.point.copy(actor.position).addScaledVector(axis, -distance * .68)
    point.y += actor.height * .65
    this.add({ shape: abilityInk.ribbon, point, axis, width: .34, height: distance, color: color.recovery,
      opacity: .65, plane: effectPlane.ribbon })
  }

  private drawPad(pad: BouncePad, tick: number) {
    const { color } = pilotAbilities[pad.cue]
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
    this.footprint.visible = this.landingCount > 0
    this.footprint.geometry.setDrawRange(0, this.landingCount)
    if (this.landingCount) {
      this.footprintPositions.addUpdateRange(0, this.landingCount * 3)
      this.footprintPositions.needsUpdate = true
    }
    this.inkCount = this.ringCount = this.ballCount = this.landingCount = 0
  }

  event(arena: Pilot, event: Cue) {
    const { ability, cue, point, to } = event
    const tint = pilotAbilities[ability].color
    const direction = to ? unit(minus(to, point)) : up
    switch (ability) {
      case 'kickback':
        if (cue === 'cast') {
          for (let i = 0; i < 3; i++) {
            const reach = .7 + i * 1.1
            const open = distanceToTerrain(arena.world.terrain, point, direction, reach)
            if (open < reach - .06) break
            const radius = .52 + reach * .41
            this.pulse({ shape: abilityInk.pressure, point: plus(point, scale(direction, reach)), axis: direction,
              width: radius, height: radius, color: i === 2 ? color.dust : tint, opacity: .88 - i * .18,
              life: .22 + i * .07, growth: 1.48, phase: i * 1.6, drift: scale(direction, .62) })
          }
          this.flash(point, tint, .74)
        } else if (cue === 'impact') this.flash(point, tint, .74)
        break
      case 'rail':
        if (cue === 'cast' || cue === 'bounce') {
          this.flash(point, tint, cue === 'bounce' ? .78 : .52)
          this.streak(point, direction, tint, cue === 'bounce' ? 1.6 : .87, .23)
        }
        break
      case 'mirror':
        if (cue === 'reflect') {
          this.light(point, tint, .28, 4.4)
          this.flash(point, tint, 1.04)
          this.streak(point, direction, tint, 2.1, .27)
          this.pulse({ shape: abilityInk.ripple, point, axis: direction, width: .42, height: .42,
            color: tint, opacity: .91, life: .32, growth: 2.8 })
        }
        break
      case 'gravity':
        if (cue === 'cast') {
          this.light(point, tint, .31, 8.6)
          this.pulse({ shape: abilityInk.ripple, point, axis: up, width: 1.52, height: 1.52,
            color: tint, opacity: .85, life: .56, growth: 5.7 })
        }
        break
      case 'knockdown':
        if (cue === 'knockdown') {
          this.flash(point, tint, .68)
          this.streak(plus(point, up), down, tint, 1.55, .3)
          this.pulse({ shape: abilityInk.ripple, point, axis: up, width: .42, height: .42, color: tint,
            opacity: .92, life: .35, growth: 2.9, drift: scale(down, .85) })
        }
        break
      case 'rift':
        if (cue === 'cast' && to) {
          const distance = length(minus(to, point))
          this.pulse({ shape: abilityInk.rift, point: plus(point, scale(direction, distance * .5)), axis: direction,
            width: .57, height: distance * .5, color: tint, opacity: .91, plane: effectPlane.ribbon,
            life: .43, growth: .92, phase: 3.8 })
          this.pulse({ shape: abilityInk.ribbon, point: plus(point, scale(direction, distance * .34)), axis: direction,
            width: .94, height: distance * .34, color: color.recovery, opacity: .41, plane: effectPlane.ribbon,
            life: .61, growth: .93, phase: 7.2 })
          this.flash(point, tint, .76)
        }
        break
      case 'bouncePad':
        if (cue === 'bounce') {
          this.light(plus(point, scale(direction, .57)), tint, .30, 5.3)
          this.streak(point, direction, tint, 2.95, .46)
          this.pulse({ shape: abilityInk.pressure, point, axis: direction, width: .71, height: .71, color: tint,
            opacity: .88, life: .44, growth: 1.84, drift: scale(direction, 1.65) })
        }
        break
      case 'dodgeball':
        if (cue === 'bounce') this.shockContact(arena, point, tint)
        if (cue === 'impact') this.flash(point, tint, 1.11)
        break
      case 'grapple':
        if (cue === 'cast' && to) {
          this.flash(point, tint, .31)
          this.pulse({ shape: abilityInk.ripple, point: to, axis: scale(direction, -1), width: .39, height: .39,
            color: tint, opacity: .85, life: .33, growth: 2.7 })
          this.light(to, tint, .16, 3.5)
        } else if (cue === 'release') {
          this.streak(point, direction, tint, .92, .18)
        }
        break
      case 'meteor':
        if (cue === 'impact' && event.radius && to) this.meteorScars(arena, point, direction)
        break
    }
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

  preview(arena: Pilot, solution?: CastSolution) {
    this.guide.visible = Boolean(solution)
    if (!solution) {
      this.endpoint.visible = false
      return
    }
    const { from, to, direction, ability, radius, blocked, reason } = solution
    const color = reason ? 0xffa197 : pilotAbilities[ability].color
    this.guideColor.setHex(color)
    this.endpoint.material.color.setHex(color)
    this.endpoint.position.copy(to)
    this.endpoint.scale.setScalar(blocked || reason ? 0.2 : 0.13)
    this.endpoint.rotation.z = blocked || reason ? Math.PI / 4 : 0
    this.endpoint.visible = ability !== 'knockdown' && (ability !== 'meteor' || Boolean(solution.landing))
      && (ability !== 'grapple' || Boolean(solution.normal))
    this.guideCount = 0

    const axis = new Vector3().copy(direction)
    const side = new Vector3(-axis.z, 0, axis.x).normalize()
    const up = new Vector3().crossVectors(axis, side)
    if (ability === 'kickback') {
      const { halfAngle, radius: reach, recoil } = pilotAbilities.kickback
      const tip = (angle: number, arc: number) => {
        const ray = axis.clone().multiplyScalar(Math.cos(arc))
          .addScaledVector(side, Math.sin(arc) * Math.cos(angle))
          .addScaledVector(up, Math.sin(arc) * Math.sin(angle))
        return plus(from, scale(ray, distanceToTerrain(arena.world.terrain, from, ray, reach)))
      }
      for (let i = 0; i < 24; i++) {
        const angle = i * Math.PI / 12
        const edge = tip(angle, halfAngle)
        this.segment(edge, tip(angle + Math.PI / 12, halfAngle))
        if (i % 4 === 0) {
          this.arrow(from, edge, 0.22)
          this.segment(edge, tip(angle, halfAngle * 0.65))
        }
      }
      this.arrow(from, plus(from, scale(direction, -recoil * 0.18)), 0.35)
    } else if (ability === 'rail') {
      this.circle(from, side, up, radius!)
      this.circle(to, side, up, radius!)
      this.dotted(from, to)
      for (const offset of [scale(side, radius!), scale(up, radius!), scale(side, -radius!), scale(up, -radius!)]) {
        this.segment(plus(from, offset), plus(to, offset))
      }
    } else if (ability === 'dodgeball') {
      if (to !== from) {
        this.circle(to, vec(1), vec(0, 0, 1), radius!)
        this.circle(to, vec(1), vec(0, 1), radius!)
        this.circle(to, vec(0, 0, 1), vec(0, 1), radius!)
        this.arrow(to, plus(to, scale(direction, radius! + 2.2)), 0.65)
      }
    } else if (ability === 'arcShot') {
      const path = solution.path ?? []
      let distance = 0
      for (let index = 1; index < path.length; index++) {
        const start = path[index - 1]
        const segment = minus(path[index], start)
        distance += length(segment)
        const assist = distance > (solution.assistFrom ?? Infinity)
        this.segment(start, plus(start, scale(segment, assist ? 0.8 : 0.44)),
          reason ? this.guideColor : assist ? arcAssist : arcPreview)
      }
      this.endpoint.visible = Boolean(solution.normal)
      if (solution.normal) this.endpoint.position.addScaledVector(solution.normal, 0.08)
      this.endpoint.scale.setScalar(0.12)
    } else if (ability === 'grapple' && solution.normal) {
      const normal = new Vector3().copy(solution.normal)
      const tangent = Math.abs(normal.y) > 0.8 ? new Vector3(1, 0, 0) : new Vector3(-normal.z, 0, normal.x).normalize()
      const binormal = new Vector3().crossVectors(normal, tangent)
      const reach = Math.min(.64, .26 + length(minus(to, from)) * .008)
      this.circle(to, tangent, binormal, reach)
      for (const arm of [tangent, binormal, scale(tangent, -1), scale(binormal, -1)]) {
        this.segment(plus(to, scale(arm, reach)), plus(to, scale(arm, reach * 1.36)))
      }
    } else if (ability === 'bouncePad') {
      this.dotted(from, to)
      if (solution.normal && solution.exit) {
        const normal = new Vector3().copy(solution.normal)
        const tangent = Math.abs(normal.y) > 0.8 ? new Vector3(1, 0, 0) : new Vector3(-normal.z, 0, normal.x).normalize()
        this.circle(to, tangent, new Vector3().crossVectors(normal, tangent), radius!)
        this.arrow(to, plus(to, scale(solution.exit, 1.5)), 0.3)
      }
    } else if (ability === 'gravity') {
      this.circle(to, vec(1), vec(0, 0, 1), radius!)
      this.circle(to, vec(1), vec(0, 1), radius!)
      this.circle(to, vec(0, 0, 1), vec(0, 1), radius!)
      this.dotted(from, to)
    } else if (ability === 'mirror') {
      this.circle(to, side, up, radius!)
      this.arrow(to, plus(to, direction), 0.23)
    } else if (ability === 'meteor') {
      if (solution.landing) {
        this.landingOutline(arena, solution.landing, (a, b) => this.segment(a, b))
        this.dotted(from, to)
        this.arrow(to, plus(to, vec(0, 1.25)), 0.29)
      }
    } else if (ability === 'rift') {
      this.dotted(from, to)
      this.arrow(to, plus(to, scale(direction, 0.85)), 0.28)
    }
    if (ability !== 'arcShot' && this.endpoint.visible && (blocked || reason)) {
      this.segment(plus(to, vec(-0.24, -0.24, 0)), plus(to, vec(0.24, 0.24, 0)))
      this.segment(plus(to, vec(-0.24, 0.24, 0)), plus(to, vec(0.24, -0.24, 0)))
    }
    this.guide.geometry.setDrawRange(0, this.guideCount)
    if (this.guideCount) {
      for (const name of ['position', 'color']) {
        const attribute = this.guide.geometry.attributes[name] as BufferAttribute
        attribute.clearUpdateRanges()
        attribute.addUpdateRange(0, this.guideCount * 3)
        attribute.needsUpdate = true
      }
    }
  }

  private segment(from: Vec3, to: Vec3, tint = this.guideColor) {
    const { position, color } = this.guide.geometry.attributes
    position.setXYZ(this.guideCount, from.x, from.y, from.z)
    color.setXYZ(this.guideCount++, tint.r, tint.g, tint.b)
    position.setXYZ(this.guideCount, to.x, to.y, to.z)
    color.setXYZ(this.guideCount++, tint.r, tint.g, tint.b)
  }

  private circle(center: Vec3, a: Vec3, b: Vec3, radius: number) {
    const point = (angle: number) => plus(center, plus(scale(a, radius * Math.cos(angle)), scale(b, radius * Math.sin(angle))))
    for (let i = 0; i < 32; i++) this.segment(point(i * Math.PI / 16), point((i + 1) * Math.PI / 16))
  }

  private dotted(from: Vec3, to: Vec3) {
    const offset = minus(to, from)
    const count = Math.min(48, Math.max(1, Math.ceil(length(offset) * 2.5)))
    for (let i = 0; i < count; i++) this.segment(plus(from, scale(offset, i / count)), plus(from, scale(offset, (i + 0.58) / count)))
  }

  private arrow(from: Vec3, to: Vec3, size: number) {
    const axis = new Vector3().copy(minus(to, from)).normalize()
    const side = new Vector3(-axis.z, 0, axis.x).normalize()
    if (side.lengthSq() === 0) side.set(1, 0, 0)
    const base = plus(to, scale(axis, -size))
    this.segment(from, to)
    this.segment(to, plus(base, scale(side, size * 0.5)))
    this.segment(to, plus(base, scale(side, -size * 0.5)))
  }

}
