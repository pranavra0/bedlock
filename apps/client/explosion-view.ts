import {
  Color, DynamicDrawUsage, Euler, InstancedBufferAttribute, InstancedMesh, MathUtils, Matrix4, Quaternion, Vector3,
  type BufferGeometry, type Camera, type Scene,
} from 'three'
import type { Vec3 } from '../../packages/shared/movement/math'
import { seededRandom } from '../../packages/shared/match/random'
import { palette, type Quality } from './environment/palette'
import { cloudGeometry, explosionMaterial, featherGeometry, pressureGeometry, shardGeometry, trailBatch, waveGeometry } from './explosion-meshes'
import { explosionLightUniforms, setExplosionLight } from './explosion-lighting'
import { explosionPresets, explosionQuality, type ExplosionCue, type ExplosionPreset } from './explosion-presets'

const up = new Vector3(0, 1, 0)
const tau = 2 * Math.PI
const untinted = new Color(0xffffff)
const featherColors = [palette.goosePink, palette.gooseGold, palette.gooseCream, palette.gooseBlush].map(color => new Color(color))
type Kind = keyof typeof explosionQuality.high.pool
type Solid = Exclude<Kind, 'trail'>
type SeededCue = ExplosionCue & { seed: number }

interface Lifetime { starts: number; ends: number; priority: number }

class Pool<T extends Lifetime> {
  readonly items: T[]
  private cursor = 0

  constructor(capacity: number, make: () => T) {
    this.items = Array.from({ length: capacity }, make)
  }

  take(time: number, priority: number) {
    let replace = -1
    for (let i = 0; i < this.items.length; i++) {
      const index = (this.cursor + i) % this.items.length
      const item = this.items[index]
      if (item.ends <= time) { replace = index; break }
      if (item.priority <= priority && (replace < 0 || item.ends < this.items[replace].ends)) replace = index
    }
    if (replace < 0) return
    this.cursor = (replace + 1) % this.items.length
    const item = this.items[replace]
    item.priority = priority
    return item
  }

  clear() {
    this.cursor = 0
    for (const item of this.items) item.ends = 0
  }
}

function particle() {
  return {
    starts: 0, ends: 0, priority: 0,
    origin: new Vector3(), velocity: new Vector3(), spin: new Vector3(),
    phase: 0, size: 0, heat: 0, dust: 0, width: 0, length: 0, floor: -Infinity,
    tint: untinted, tintAmount: 0,
  }
}

function batch(kind: Solid, shape: BufferGeometry, capacity: number) {
  const effect = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage)
  const tint = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage)
  shape.setAttribute('effect', effect)
  shape.setAttribute('effectTint', tint)
  const mesh = new InstancedMesh(shape, explosionMaterial(kind), capacity)
  mesh.instanceMatrix.setUsage(DynamicDrawUsage)
  mesh.frustumCulled = false
  mesh.count = 0
  return { mesh, effect, tint }
}

function seedAt(point: Vec3, eventKey: string) {
  let seed = 2166136261
  for (let i = 0; i < eventKey.length; i++) seed = Math.imul(seed ^ eventKey.charCodeAt(i), 16777619)
  for (const axis of [point.x, point.y, point.z]) seed = Math.imul(seed ^ Math.round(axis * 32), 16777619)
  return seed >>> 0
}

export class ExplosionView {
  private readonly tuning
  private readonly pools
  private readonly solids
  private readonly trails
  private readonly feedback = new Pool(32, () => ({
    starts: 0, ends: 0, priority: 0, origin: new Vector3(), seed: 0, nextEcho: 0,
    preset: explosionPresets.launcher as ExplosionPreset, light: 0, lightRange: 0, tint: undefined as number | undefined, shake: 0,
  }))
  private readonly lights: { position: Vector3; level: number; range: number; heat: number; tint?: number; score: number }[]
  private readonly lightColor = new Color()
  private readonly normal = new Vector3()
  private readonly direction = new Vector3()
  private readonly emission = new Vector3()
  private readonly offset = new Vector3()
  private readonly position = new Vector3()
  private readonly size = new Vector3()
  private readonly matrix = new Matrix4()
  private readonly rotation = new Quaternion()
  private readonly alignment = new Quaternion()
  private readonly angles = new Euler()
  private time = 0

  constructor(scene: Scene, tier: Quality, private readonly sound: (cue: SeededCue) => void) {
    this.tuning = explosionQuality[tier]
    const { pool, smokeDetail, trailSegments, lights } = this.tuning
    this.pools = {
      smoke: new Pool(pool.smoke, particle), fire: new Pool(pool.fire, particle), trail: new Pool(pool.trail, particle),
      debris: new Pool(pool.debris, particle), spark: new Pool(pool.spark, particle), wave: new Pool(pool.wave, particle),
      pressure: new Pool(pool.pressure, particle), feather: new Pool(pool.feather, particle),
    }
    this.solids = {
      smoke: batch('smoke', cloudGeometry(smokeDetail), pool.smoke), fire: batch('fire', cloudGeometry(2, true), pool.fire),
      debris: batch('debris', shardGeometry(), pool.debris), spark: batch('spark', shardGeometry(), pool.spark),
      wave: batch('wave', waveGeometry(trailSegments * 4), pool.wave),
      pressure: batch('pressure', pressureGeometry(), pool.pressure), feather: batch('feather', featherGeometry(), pool.feather),
    }
    this.trails = trailBatch(trailSegments, pool.trail)
    for (const item of [this.trails.head, this.trails.velocity, this.trails.curve, this.trails.shape]) item.setUsage(DynamicDrawUsage)
    this.lights = Array.from({ length: lights }, () => ({ position: new Vector3(), level: 0, range: 0, heat: 0, score: 0 }))
    scene.add(...Object.values(this.solids).map(({ mesh }) => mesh), this.trails.mesh)
  }

  emit(cue: ExplosionCue, view: Vec3, eventKey: string) {
    this.spawn(cue, view, seedAt(cue.point, eventKey + '/' + cue.kind), this.time)
  }

  flash(point: Vec3, tint: number, energy: number, range: number) {
    const feedback = this.feedback.take(this.time, 1)
    if (!feedback) return
    feedback.starts = this.time
    feedback.ends = this.time + .38
    feedback.origin.copy(point)
    feedback.seed = 0
    feedback.preset = explosionPresets.ballistic
    feedback.nextEcho = 0
    feedback.light = energy
    feedback.lightRange = range
    feedback.tint = tint
    feedback.shake = 0
  }

  private spawn(cue: ExplosionCue, view: Vec3, seed: number, time: number) {
    const { kind, point, radius, normal, direction } = cue
    const preset: ExplosionPreset = explosionPresets[kind]
    const distance = this.position.copy(point).distanceTo(view)
    this.sound({ ...cue, seed })
    if (distance > 170 + preset.size * 15) return
    const scale = radius ? MathUtils.clamp(radius / preset.referenceRadius, 0.6, 1.75) : 1
    const size = preset.size * Math.sqrt(scale)
    const density = this.tuning.density * (1 - MathUtils.smoothstep(distance, this.tuning.distant, this.tuning.distant * 2.5) * 0.65)
    this.normal.copy(normal ?? up).normalize()
    if (this.normal.lengthSq() < 0.01) this.normal.copy(up)
    this.alignment.setFromUnitVectors(up, this.normal)
    this.direction.copy(direction ?? up).normalize()
    const hasSurface = Boolean(normal || preset.surface)
    this.emission.copy(point).addScaledVector(this.normal, hasSurface ? size * 0.21 : 0)
    const floor = hasSurface && this.normal.y > 0.65 ? point.y : -Infinity
    const counts: Record<Kind, number> = {
      smoke: preset.smoke, fire: preset.fire, trail: preset.trails, debris: preset.debris, spark: preset.sparks, wave: preset.waves,
      pressure: preset.pressure ?? 0, feather: preset.feathers ?? 0,
    }
    const tint = preset.tint === undefined ? untinted : new Color(preset.tint)
    let layer = 0
    for (const kind of Object.keys(counts) as Kind[]) {
      const random = seededRandom(seed ^ Math.imul(++layer, 0x9e3779b9))
      const count = Math.ceil(counts[kind] * (kind === 'pressure' ? 1 : kind === 'wave' ? Math.max(density, 0.52) : density))
      const heading = random() * tau
      for (let i = 0; i < count; i++) {
        const p = this.pools[kind].take(this.time, preset.priority)
        if (!p) break
        const angle = heading + i * 2.39996 + random() * 0.44
        const y = hasSurface ? 0.12 + random() * 0.81 : (random() - 0.43) * 1.62
        this.offset.set(Math.cos(angle), y * preset.lift, Math.sin(angle)).applyQuaternion(this.alignment)
        if (direction) this.offset.addScaledVector(this.direction, 0.87)
        p.phase = random() * tau
        p.heat = preset.heat
        p.dust = preset.dust
        p.tint = tint
        p.tintAmount = preset.tint === undefined ? 0 : .66
        p.floor = floor
        p.starts = time
        p.origin.copy(this.emission)
        p.spin.set(random() - 0.5, random() - 0.5, random() - 0.5)
        switch (kind) {
          case 'smoke':
            p.starts += (preset.smokeDelay ?? 0) + (i < 3 ? i * 0.011 : 0.03 + random() * 0.145)
            p.ends = p.starts + preset.smokeTime * (0.67 + random() * 0.49)
            p.size = size * (i < 3 ? 0.79 + random() * 0.24 : 0.39 + random() * 0.48)
            p.width = 0.78 + random() * 0.45
            p.origin.addScaledVector(this.offset, i < 3 ? size * 0.13 : size * (0.22 + random() * 0.42))
            p.velocity.copy(this.offset).multiplyScalar(size * (i < 3 ? 3.8 : 5.3 + random() * 4.6) * preset.spread)
            break
          case 'fire':
            p.starts += i < 2 ? 0 : 0.015 + random() * 0.115
            p.ends = p.starts + preset.fireTime * (0.71 + random() * 0.36)
            p.size = size * (i < 2 ? 1.05 : 0.39 + random() * 0.46)
            p.origin.addScaledVector(this.offset, size * (i < 2 ? 0.09 : 0.48 + random() * 0.44))
            p.velocity.copy(this.offset).multiplyScalar(size * (4.1 + random() * 4.6) * preset.spread)
            break
          case 'trail':
            p.starts += random() * 0.095
            p.ends = p.starts + (0.44 + random() * 0.49) * Math.pow(size, 0.22)
            p.size = size * (0.047 + random() * 0.063)
            p.length = preset.trailLength * (0.28 + random() * 0.31)
            p.width = size * (5 + random() * 4)
            p.origin.addScaledVector(this.offset, size * 0.16)
            p.velocity.copy(this.offset).multiplyScalar(size * (8 + random() * 11) * preset.spread)
            p.velocity.y += size * (1.6 + random() * 2.1) * preset.lift
            p.spin.set(-Math.sin(angle), (random() - 0.36) * 1.1, Math.cos(angle))
              .multiplyScalar(size * (4 + random() * 10) * (i % 2 === 0 ? 1 : -1))
            break
          case 'debris':
          case 'spark': {
            const spark = kind === 'spark'
            p.starts += random() * 0.12
            p.ends = p.starts + (spark ? 0.19 + random() * 0.58 : 0.47 + random() * 0.78) * Math.pow(size, 0.23)
            p.size = size * (spark ? 0.016 + random() * 0.033 : 0.04 + random() * 0.115)
            p.width = (spark ? 2.8 : 0.38) + random() * (spark ? 4 : 0.78)
            p.velocity.copy(this.offset).multiplyScalar(size * (spark ? 10 + random() * 13 : 4 + random() * 9) * preset.spread)
            p.velocity.y += size * (1.9 + random() * 2.7) * preset.lift
            p.heat = spark ? 0.6 + random() * 0.4 : preset.heat * random() * 0.62
            break
          }
          case 'wave':
            p.starts += i * preset.waveTime * 0.20
            p.ends = p.starts + preset.waveTime * (1 - i * 0.07)
            p.origin.copy(point).addScaledVector(this.normal, 0.06 + i * (hasSurface ? 0.10 : size * 0.3))
            p.size = preset.waveRadius * scale * (1 - i * 0.16)
            p.velocity.copy(this.normal)
            if (!hasSurface && i) p.velocity.set(Math.cos(angle) * .74, .68, Math.sin(angle) * .74).normalize()
            break
          case 'pressure':
            p.starts += i * .115
            p.ends = p.starts + preset.waveTime * (1 + i * .22)
            p.origin.copy(point)
            p.size = preset.waveRadius * scale * (1 + i * .13)
            p.width = 1 - i * .34
            break
          case 'feather':
            p.starts += .04 + random() * .14
            p.ends = p.starts + 1 + random() * .95
            p.tint = featherColors[i % featherColors.length]
            p.size = .25 + random() * .44
            p.width = random() * tau
            p.origin.addScaledVector(this.offset, .4 + random() * .9)
            p.velocity.copy(this.offset).multiplyScalar(8 + random() * 12)
            p.velocity.y += 3.5 + random() * 5.5
            break
        }
      }
    }
    if (preset.light || preset.shake || preset.echoes?.length) {
      const feedback = this.feedback.take(this.time, preset.priority)
      if (!feedback) return
      feedback.starts = time
      feedback.ends = time + Math.max(0.65, preset.fireTime * 1.45, preset.echoes?.at(-1)?.delay ?? 0)
      feedback.origin.copy(this.emission)
      feedback.seed = seed
      feedback.preset = preset
      feedback.nextEcho = 0
      feedback.light = preset.light * Math.sqrt(scale)
      feedback.lightRange = preset.lightRange
      feedback.tint = preset.tint
      feedback.shake = preset.shake * Math.sqrt(scale)
    }
  }

  update(elapsed: number, camera: Camera) {
    this.time += elapsed
    this.updateFeedback(camera.position)
    for (const kind of Object.keys(this.solids) as Solid[]) {
      const { mesh, effect, tint } = this.solids[kind]
      let count = 0
      for (const p of this.pools[kind].items) {
        const age = this.time - p.starts
        if (age < 0 || this.time >= p.ends) continue
        const progress = age / (p.ends - p.starts)
        const fade = 1 - MathUtils.smoothstep(progress, 0.58, 1)
        const { position, size, rotation, angles } = this
        position.copy(p.origin)
        let alpha = fade
        let heat = p.heat
        switch (kind) {
          case 'smoke': {
            const growth = 0.30 + (1 - Math.exp(-age * 19)) * 0.77 + progress * 0.26
            const dissipate = 1 - MathUtils.smoothstep(progress, 0.60, 1) * 0.57
            size.set(growth, growth * p.width, growth * (1.14 - p.width * 0.14)).multiplyScalar(p.size * dissipate)
            position.addScaledVector(p.velocity, (1 - Math.exp(-age * 6.7)) * 0.149 + age * 0.035)
            position.y = Math.max(position.y + age * p.size * 0.62, p.floor + size.y * 0.15)
            rotation.setFromEuler(angles.set(p.phase * 1.8 + age * p.spin.x, p.phase + age * p.spin.y * 2.1, p.phase * 0.74))
            heat *= 1 - MathUtils.smoothstep(age, 0.11, 0.44)
            alpha = 1 - MathUtils.smoothstep(progress, 0.69, 1) * 0.99
            if (p.tintAmount) alpha *= MathUtils.smoothstep(age, 0, .16) * .83
            break
          }
          case 'fire': {
            const growth = (0.60 + MathUtils.smoothstep(progress, 0, 0.24) * 0.67) * (1 - progress * 0.64)
            size.set(growth, growth * 1.07, growth).multiplyScalar(p.size)
            position.addScaledVector(p.velocity, (1 - Math.exp(-age * 8)) / 8)
            rotation.setFromEuler(angles.set(p.phase + age * 6, p.phase * 2, age * p.spin.z))
            alpha = 1 - MathUtils.smoothstep(progress, 0.65, 1)
            heat *= 1 - progress * 0.56
            break
          }
          case 'wave': {
            const radius = p.size * (0.21 + 0.79 * (1 - Math.pow(1 - progress, 2.1)))
            size.set(radius, radius * (0.91 - progress * 0.54), radius)
            rotation.setFromUnitVectors(up, p.velocity).multiply(this.alignment.setFromAxisAngle(up, p.phase))
            alpha = (1 - progress) * (1 - progress) * 0.78
            break
          }
          case 'pressure': {
            size.setScalar(p.size * (.12 + .88 * (1 - (1 - progress) ** 2.7)))
            rotation.identity()
            heat = progress
            alpha = p.width * (1 - progress) ** 1.65
            break
          }
          case 'feather': {
            const flutter = Math.sin(age * 13 + p.phase)
            const glide = age / (1 + age * 1.6)
            position.addScaledVector(p.velocity, glide)
            position.x += Math.sin(p.phase + age * 7) * age * .65
            position.y -= age * age * 2.1 - flutter * age * .24
            if (position.y < p.floor) alpha *= Math.exp((position.y - p.floor) * 3.2)
            size.setScalar(p.size)
            rotation.setFromEuler(angles.set(age * p.spin.x * 9 + flutter * .65,
              p.width + age * p.spin.y * 8, p.phase + Math.sin(age * 8 + p.width) * 1.2))
            heat = Math.max(0, 1 - age * 2.8)
            break
          }
          default: {
            const spark = kind === 'spark'
            const gravity = spark ? 10 : 18
            position.addScaledVector(p.velocity, age / (1 + age * 0.7))
            position.y -= gravity * age * age * 0.5
            if (position.y < p.floor) {
              if (spark) continue
              const penetration = p.floor - position.y
              position.y = p.floor + p.size + penetration * Math.exp(-penetration * 2.5) * 0.63
            }
            size.set(1, p.width, spark ? 0.76 : 0.64).multiplyScalar(p.size * (0.43 + fade * 0.57))
            if (spark) {
              this.offset.copy(p.velocity)
              this.offset.y -= gravity * age * (1 + age * 0.7) ** 2
              rotation.setFromUnitVectors(up, this.offset.normalize()).multiply(this.alignment.setFromAxisAngle(up, p.phase))
            } else rotation.setFromEuler(angles.set(p.phase + p.spin.x * age * 19, p.phase * 2 + p.spin.y * age * 21, p.spin.z * age * 18))
            heat *= 1 - progress
            break
          }
        }
        mesh.setMatrixAt(count, this.matrix.compose(position, rotation, size))
        effect.setXYZW(count, alpha, heat, p.dust, p.phase)
        tint.setXYZW(count++, p.tint.r, p.tint.g, p.tint.b, p.tintAmount)
      }
      mesh.count = count
      if (count > 0) {
        mesh.instanceMatrix.addUpdateRange(0, count * 16)
        effect.addUpdateRange(0, count * 4)
        tint.addUpdateRange(0, count * 4)
        mesh.instanceMatrix.needsUpdate = effect.needsUpdate = tint.needsUpdate = true
      }
    }
    const { mesh, head, velocity, curve, shape } = this.trails
    let count = 0
    for (const p of this.pools.trail.items) {
      if (this.time < p.starts || this.time >= p.ends) continue
      head.setXYZW(count, p.origin.x, p.origin.y, p.origin.z, this.time - p.starts)
      velocity.setXYZW(count, p.velocity.x, p.velocity.y, p.velocity.z, p.ends - p.starts)
      curve.setXYZW(count, p.spin.x, p.spin.y, p.spin.z, p.width)
      shape.setXYZW(count++, p.size, p.length, p.phase, p.heat)
    }
    mesh.geometry.instanceCount = count
    mesh.visible = count > 0
    if (count) {
      for (const attribute of [head, velocity, curve, shape]) {
        attribute.addUpdateRange(0, count * attribute.itemSize)
        attribute.needsUpdate = true
      }
    }
  }

  private updateFeedback(view: Vec3) {
    // Emit delayed secondary detonations even when the presentation frame skips their exact time.
    for (const item of this.feedback.items) {
      if (!item.ends || !item.preset.echoes) continue
      const echoes = item.preset.echoes
      while (item.nextEcho < echoes.length) {
        const echo = echoes[item.nextEcho]
        const at = item.starts + echo.delay
        if (at > this.time) break
        const point = { x: item.origin.x + echo.offset.x, y: item.origin.y + echo.offset.y, z: item.origin.z + echo.offset.z }
        this.spawn({ kind: echo.kind, point }, view, item.seed ^ Math.imul(++item.nextEcho, 0x85ebca6b), at)
      }
    }
    for (const light of this.lights) light.score = 0
    for (const item of this.feedback.items) {
      const age = this.time - item.starts
      if (age < 0 || this.time >= item.ends || !item.light) continue
      const level = item.light * Math.exp(-age * 10) * (0.84 + Math.sin(age * 80 + item.seed) * 0.16)
      const score = level / (1 + item.origin.distanceTo(view) / 12)
      if (score < 0.013) continue
      const weakest = this.lights.reduce((a, b) => a.score < b.score ? a : b)
      if (score <= weakest.score) continue
      weakest.position.copy(item.origin)
      weakest.level = level
      weakest.range = item.lightRange * (0.8 + MathUtils.smoothstep(age, 0, 0.2) * 0.2)
      weakest.heat = 1 - MathUtils.smoothstep(age, 0, 0.25)
      weakest.tint = item.tint
      weakest.score = score
    }
    let count = 0
    for (const { position, level, range, heat, tint, score } of this.lights) {
      if (score) setExplosionLight(count++, position, range, level, heat, tint === undefined ? undefined : this.lightColor.setHex(tint))
    }
    explosionLightUniforms.uExplosionCount.value = count
  }

  shake(camera: Camera, strength: number) {
    if (!strength) return
    let pitch = 0, yaw = 0, roll = 0
    for (const item of this.feedback.items) {
      const age = this.time - item.starts
      if (age < 0 || age > 0.55 || this.time >= item.ends || !item.shake) continue
      const distance = item.origin.distanceTo(camera.position)
      const falloff = 1 - MathUtils.smoothstep(distance, 1.5, 11 + item.preset.waveRadius * 1.7)
      const amplitude = item.shake * falloff * Math.exp(-age * 9)
      const phase = (item.seed % 997) * 0.01
      pitch += (Math.sin(age * 58 + phase) * 0.45 + Math.sin(age * 31 + 1) * 0.55) * amplitude
      yaw += Math.sin(age * 66 + phase * 2) * amplitude
      roll += Math.sin(age * 45 + phase * 3) * amplitude
    }
    camera.rotateX(MathUtils.clamp(pitch, -1, 1) * strength * 0.013)
    camera.rotateY(MathUtils.clamp(yaw, -1, 1) * strength * 0.009)
    camera.rotateZ(MathUtils.clamp(roll, -1, 1) * strength * 0.008)
  }

  clear() {
    for (const pool of Object.values(this.pools)) pool.clear()
    this.feedback.clear()
    for (const { mesh } of Object.values(this.solids)) mesh.count = 0
    this.trails.mesh.visible = false
    this.trails.mesh.geometry.instanceCount = 0
    this.time = 0
    explosionLightUniforms.uExplosionCount.value = 0
  }
}
