import {
  AdditiveBlending, BufferAttribute, Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh,
  ShaderMaterial, Vector3, type PerspectiveCamera, type Scene,
} from 'three'
import { seededRandom } from '../../packages/shared/match/random'
import type { Vec3 } from '../../packages/shared/movement/math'
import type { Quality } from './environment/palette'
import { celestial, type SparkleCue, type SparklePreset, type SparklePresets } from './sparkle-presets'

const capacities = { low: 64, medium: 104, high: 160 }
const vertices = new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3)
const indices = new BufferAttribute(new Uint16Array([0, 1, 2, 2, 1, 3]), 1)

const material = new ShaderMaterial({
  transparent: true, depthTest: true, depthWrite: false, toneMapped: false,
  vertexShader: `
    attribute vec3 center;
    attribute vec4 shape;
    attribute vec3 detail;
    attribute vec3 core;
    attribute vec3 inner;
    attribute vec3 edge;
    varying vec2 local;
    varying vec3 hot, band, rim, style;
    varying float opacity;
    void main() {
      local = position.xy * 1.38;
      hot = core;
      band = inner;
      rim = edge;
      style = detail;
      opacity = shape.w;
      vec2 p = local * shape.xy;
      float c = cos(shape.z), s = sin(shape.z);
      vec4 origin = modelViewMatrix * vec4(center, 1.0);
      origin.xy += vec2(c * p.x - s * p.y, s * p.x + c * p.y);
      gl_Position = projectionMatrix * origin;
    }
  `,
  fragmentShader: `
    varying vec2 local;
    varying vec3 hot, band, rim, style;
    varying float opacity;
    void main() {
      vec2 p = abs(local / (1.0 + sign(local) * vec2(-0.6, 1.0) * style.y));
      float distance = pow(p.x, style.x) + pow(p.y, style.x);
    #ifdef STAR_HALO
      float halo = exp(-5.5 * dot(local, local)) * smoothstep(0.38, 0.95, distance);
      gl_FragColor = vec4(band, halo * opacity * style.z);
    #else
      float aa = clamp(fwidth(distance) * 0.64, 0.007, 0.24);
      float silhouette = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, distance);
      float lining = 1.0 - smoothstep(0.85 - aa, 0.85 + aa, distance);
      float white = 1.0 - smoothstep(0.69 - aa, 0.69 + aa, distance);
      gl_FragColor = vec4(mix(mix(rim, band, lining), hot, white), silhouette * opacity);
    #endif
      #include <colorspace_fragment>
    }
  `,
})
const haloMaterial = material.clone()
haloMaterial.defines.STAR_HALO = 1
haloMaterial.blending = AdditiveBlending

// The primary axis is local +Y. Sizes are full tip-to-tip lengths in world units.
export class SparkleBatch {
  private readonly center
  private readonly shape
  private readonly detail
  private readonly core
  private readonly inner
  private readonly edge
  private readonly attributes
  private readonly geometry = new InstancedBufferGeometry()
  private count = 0
  private readonly origin = new Vector3()
  private readonly heading = new Vector3()
  private camera!: PerspectiveCamera
  private pixelScale = 0

  constructor(scene: Scene, private readonly capacity: number, order: number, halo: boolean) {
    const attribute = (size: number) => new InstancedBufferAttribute(new Float32Array(capacity * size), size).setUsage(DynamicDrawUsage)
    this.center = attribute(3)
    this.shape = attribute(4)
    this.detail = attribute(3)
    this.core = attribute(3)
    this.inner = attribute(3)
    this.edge = attribute(3)
    this.attributes = [this.center, this.shape, this.detail, this.core, this.inner, this.edge]
    this.geometry.setAttribute('position', vertices)
    this.geometry.setIndex(indices)
    this.geometry.setAttribute('center', this.center)
    this.geometry.setAttribute('shape', this.shape)
    this.geometry.setAttribute('detail', this.detail)
    this.geometry.setAttribute('core', this.core)
    this.geometry.setAttribute('inner', this.inner)
    this.geometry.setAttribute('edge', this.edge)
    this.geometry.instanceCount = 0
    if (halo) this.addMesh(scene, haloMaterial, order - 1)
    this.addMesh(scene, material, order)
  }

  private addMesh(scene: Scene, shader: ShaderMaterial, order: number) {
    const mesh = new Mesh(this.geometry, shader)
    mesh.frustumCulled = false
    mesh.renderOrder = order
    scene.add(mesh)
  }

  begin(camera: PerspectiveCamera, height: number) {
    this.camera = camera
    camera.updateMatrixWorld()
    this.pixelScale = 2 / (camera.projectionMatrix.elements[5] * Math.max(1, height))
    this.count = 0
  }

  draw(point: Vec3, primary: number, secondary: number, waist: number, rotation: number, direction: Vec3 | undefined,
    opacity: number, core: Color, inner: Color, edge: Color, maxScreen: number, minimumPixels = 0, halo = 0, asymmetry = 0) {
    if (this.count >= this.capacity || opacity <= 0 || primary <= 0 || secondary <= 0) return
    const view = this.origin.copy(point).applyMatrix4(this.camera.matrixWorldInverse)
    const depth = -view.z
    if (depth <= this.camera.near) return
    if (direction) {
      const heading = this.heading.copy(direction).transformDirection(this.camera.matrixWorldInverse)
      const x = heading.x + view.x * heading.z / depth
      const y = heading.y + view.y * heading.z / depth
      const strength = Math.hypot(x, y)
      if (strength > 0.10) {
        const flip = y < 0 ? -1 : 1
        const weight = Math.min(1, (strength - 0.10) / 0.13)
        rotation += Math.atan2(-x * flip, y * flip) * weight
        asymmetry *= flip * weight + (1 - weight)
      }
    }
    const maxSize = 2 * depth * maxScreen / this.camera.projectionMatrix.elements[5]
    const size = Math.min(maxSize, Math.max(primary, minimumPixels * depth * this.pixelScale))
    const i = this.count++
    this.center.setXYZ(i, point.x, point.y, point.z)
    this.shape.setXYZW(i, size * secondary / primary * 0.5, size * 0.5, rotation, opacity)
    this.detail.setXYZ(i, waist, asymmetry, halo)
    this.core.setXYZ(i, core.r, core.g, core.b)
    this.inner.setXYZ(i, inner.r, inner.g, inner.b)
    this.edge.setXYZ(i, edge.r, edge.g, edge.b)
  }

  finish() {
    this.geometry.instanceCount = this.count
    for (const attribute of this.attributes) {
      attribute.clearUpdateRanges()
      if (!this.count) continue
      attribute.addUpdateRange(0, this.count * attribute.itemSize)
      attribute.needsUpdate = true
    }
  }

  clear() { this.geometry.instanceCount = 0 }
}

class Glint {
  readonly point = new Vector3()
  readonly drift = new Vector3()
  readonly heading = new Vector3()
  preset!: SparklePreset
  edge!: Color
  born = -Infinity
  duration = 0
  hold?: number
  pending = false
  size = 0
  aspect = 0
  rotation = 0
  priority = 0
  directed = false
  secondary = false
}

function hashKey(key: string) {
  let seed = 2166136261
  for (let i = 0; i < key.length; i++) seed = Math.imul(seed ^ key.charCodeAt(i), 16777619)
  return seed
}

export class SparkleView {
  private readonly pool: Glint[]
  private readonly batch: SparkleBatch
  private readonly point = new Vector3()
  private readonly origin = new Vector3()
  private readonly tangent = new Vector3()
  private readonly lateral = new Vector3()
  private readonly up = new Vector3()
  private readonly direction = new Vector3()
  private readonly drift = new Vector3()
  private cueTime = 0

  constructor(scene: Scene, private readonly tier: Quality, private readonly presets: SparklePresets) {
    this.pool = Array.from({ length: capacities[tier] }, () => new Glint())
    this.batch = new SparkleBatch(scene, capacities[tier], 12, tier !== 'low')
  }

  cue(cue: SparkleCue, now: number, reduced: boolean, eye: Vec3) {
    this.cueTime = now
    const preset = this.presets[cue.preset]
    const wake = cue.preset === 'arcWake' || cue.preset === 'arcWakeSmall'
    if (reduced && (wake || cue.preset === 'arcTurn')) return
    this.origin.copy(cue.point)
    const distance = this.origin.distanceToSquared(eye)
    if (wake && distance > (this.tier === 'high' ? 66 ** 2 : 47 ** 2)) return
    if (cue.normal) this.origin.addScaledVector(cue.normal, preset.contactBias ?? 0)
    const random = seededRandom(hashKey(cue.key))
    const size = preset.size * (cue.sizeScale ?? 1) * (wake ? 0.84 + 0.32 * random() : 1)
    const duration = preset.duration * (wake ? 0.86 + 0.28 * random() : 1)
    const rotation = (wake ? 0.31 : 0.095) * (random() * 2 - 1) + (preset.orientation === 'transverse' ? Math.PI / 2 : 0)
    const glintHeading = preset.orientation === 'upright' ? undefined : cue.direction
    this.add(preset, this.origin, eye, now, duration, size, preset.aspect, rotation, preset.priority, false, preset.edge, glintHeading, undefined, cue.hold)
    if (reduced || wake) return

    this.tangent.copy(cue.direction ?? { x: 1, y: 0, z: 0 }).normalize()
    this.lateral.set(0, 1, 0).cross(this.tangent)
    if (this.lateral.lengthSq() < 0.03) this.lateral.set(1, 0, 0)
    else this.lateral.normalize()
    this.up.crossVectors(this.tangent, this.lateral).normalize()
    const near = distance <= 48 ** 2
    if (preset.contact && this.tier !== 'low' && near) {
      this.add(preset, this.origin, eye, now + 0.046, 0.132, size * 0.61, 0.44, -0.79, 4, true, celestial.ribbon, cue.direction)
    }
    for (let i = 0; i < (near ? Math.min(preset.companions, this.tier === 'high' ? 3 : this.tier === 'medium' ? 2 : 0) : 0); i++) {
      const side = i === 1 ? -1 : 1
      this.drift.copy(this.tangent).multiplyScalar(i === 2 ? -0.57 : (i === 1 ? 0.28 : -0.31))
        .addScaledVector(this.up, side * (i === 2 ? 0.19 : 0.36 + random() * 0.13))
        .addScaledVector(this.lateral, (random() - 0.5) * 0.3)
      this.point.copy(this.origin).addScaledVector(this.drift, size)
      this.add(preset, this.point, eye, now + 0.046 + i * 0.008, 0.158 + random() * 0.024, size * (0.20 + random() * 0.09),
        0.51, side * (0.23 + random() * 0.55), 3, true, i === 1 ? celestial.cyan : celestial.sparkle, undefined, this.drift)
    }

    if (!cue.direction || !preset.streaks) return
    if (preset.surfaceStreaks && cue.normal) {
      this.tangent.addScaledVector(cue.normal, -this.tangent.dot(cue.normal))
      if (this.tangent.lengthSq() < 0.015) {
        this.tangent.copy(cue.normal).cross(this.up)
        if (this.tangent.lengthSq() < 0.015) this.tangent.copy(cue.normal).cross(this.lateral)
      }
      this.tangent.normalize().negate()
      this.up.crossVectors(cue.normal, this.tangent).normalize()
    } else if (cue.correction) {
      this.tangent.copy(cue.correction).normalize().negate()
      this.up.copy(cue.direction).addScaledVector(this.tangent, -this.tangent.dot(cue.direction)).normalize()
    } else this.tangent.negate()
    const count = preset.surfaceStreaks ? 2 : (near && this.tier === 'high' ? preset.streaks : Math.min(2, preset.streaks))
    for (let i = 0; i < count; i++) {
      const fan = i === 0 ? 0.36 : i === 1 ? -0.51 : 0.13
      this.direction.copy(this.tangent).addScaledVector(this.up, fan).normalize()
      const length = preset.streakLength * (i === 1 ? 0.69 : 0.88 + random() * 0.21)
      this.point.copy(this.origin).addScaledVector(this.direction, length * (preset.contact ? 0.46 : 0.44))
      this.drift.copy(this.direction).multiplyScalar(length * 1.6)
      this.add(preset, this.point, eye, now + (preset.contact ? 0.054 + i * 0.008 : 0.006),
        preset.contact ? 0.155 + i * 0.009 : duration * 0.83, length, preset.contact ? 0.069 : 0.09,
        0, 3, true, i === 1 ? celestial.ribbon : celestial.boundary, this.direction, this.drift)
    }
  }

  private add(preset: SparklePreset, point: Vector3, eye: Vec3, born: number, duration: number, size: number,
    aspect: number, rotation: number, priority: number, secondary: boolean, edge: Color, direction?: Vec3, drift?: Vec3, hold?: number) {
    let weakest = Infinity
    let slot = this.pool[0]
    for (const item of this.pool) {
      if (item.born + item.duration <= this.cueTime) {
        slot = item
        weakest = -Infinity
        break
      }
      const score = item.priority * 100 - Math.min(99, item.point.distanceTo(eye))
      if (score < weakest) {
        weakest = score
        slot = item
      }
    }
    if (priority * 100 - Math.min(99, point.distanceTo(eye)) < weakest) return
    slot.point.copy(point)
    if (drift) slot.drift.copy(drift)
    else slot.drift.set(0, 0, 0)
    if (direction) slot.heading.copy(direction)
    slot.directed = Boolean(direction)
    slot.preset = preset
    slot.edge = edge
    slot.born = born
    slot.duration = duration
    slot.hold = hold
    slot.pending = Boolean(preset.instant && !secondary)
    slot.size = size
    slot.aspect = aspect
    slot.rotation = rotation
    slot.priority = priority
    slot.secondary = secondary
  }

  update(now: number, camera: PerspectiveCamera, height: number, reduced: boolean) {
    this.batch.begin(camera, height)
    for (const glint of this.pool) {
      if (glint.pending) {
        glint.born = now
        glint.pending = false
      }
      const age = now - glint.born
      if (age < 0 || age >= glint.duration || reduced && glint.secondary) continue
      const { preset, secondary } = glint
      const opening = secondary ? 0.018 : preset.opening
      const hold = secondary ? 0.042 : glint.hold ?? preset.hold
      const close = Math.max(0, (age - hold) / (glint.duration - hold))
      const contact = preset.contact && !secondary
      const compact = contact && age < 0.02
      const ramp = Math.min(1, Math.max(0, (age - (contact ? 0.02 : 0)) / (opening - (contact ? 0.02 : 0))))
      const snap = preset.instant && !secondary ? 1 : (contact ? 0.16 : 0.28) + (contact ? 0.84 : 0.72) * (1 - (1 - ramp) ** 2)
      const opacity = (reduced ? 0.71 : 1) * (1 - close ** 1.8)
      const primary = glint.size * snap * (1 - close * (secondary ? 0.62 : 0.40))
      const width = (compact ? 0.85 : glint.aspect) * (1 - close ** 0.73 * 0.96)
      this.point.copy(glint.point).addScaledVector(glint.drift, age)
      this.batch.draw(this.point, primary, glint.size * snap * width, preset.waist, glint.rotation,
        glint.directed ? glint.heading : undefined, opacity, preset.core, compact ? preset.core : preset.inner,
        compact ? preset.inner : glint.edge, preset.maxScreen, secondary || compact ? 0 : (preset.minimumPixels ?? 0) * snap,
        reduced ? 0 : preset.halo, secondary ? 0.11 : 0.055)
    }
    this.batch.finish()
  }

  clear() {
    for (const glint of this.pool) {
      glint.born = -Infinity
      glint.pending = false
    }
    this.batch.clear()
  }
}
