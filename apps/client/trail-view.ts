import {
  BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, ShaderMaterial, Vector3,
  type PerspectiveCamera, type Scene,
} from 'three'
import type { Vec3 } from '../../packages/shared/movement/math'
import type { Quality } from './environment/palette'
import { celestial } from './sparkle-presets'
import { SparkleBatch } from './sparkle-view'

export interface TrailPreset {
  coreWidth: number
  mainWidth: number
  outerWidth: number
  headSize: number
  headWidth: number
  age: number
  length: number
  glintSpacing: Record<Quality, number>
}

export interface TrailPose {
  id: string
  position: Vec3
  direction: Vec3
  distance: number
  discontinuity?: { index: number; point: Vec3; distance: number }
  turnAt?: number
  turnHeading?: Vec3
}

const stripCounts = { low: 24, medium: 32, high: 40 }
const headCounts = { low: 24, medium: 32, high: 40 }
const sampleCount = 44
const correctionTolerance = 0.42
const expiryDuration = 0.092
const turnStretch = 0.052
const turnDuration = 0.14

interface Sample { point: Vector3; time: number; distance: number }
const sample = (): Sample => ({ point: new Vector3(), time: 0, distance: 0 })

class Strip {
  id?: string
  live = false
  seen = false
  continuity = 0
  first = 0
  count = 0
  nextGlint = 0
  turnAt = -Infinity
  readonly head = sample()
  readonly direction = new Vector3()
  readonly samples = Array.from({ length: sampleCount }, sample)

  at(index: number) { return this.samples[(this.first + index) % this.samples.length] }

  add(point: Vec3, time: number, distance: number) {
    if (this.count === this.samples.length) this.shift()
    const next = this.at(this.count++)
    next.point.copy(point)
    next.time = time
    next.distance = distance
  }

  shift() {
    this.first = (this.first + 1) % this.samples.length
    this.count--
  }
}

class Expiry {
  readonly point = new Vector3()
  readonly direction = new Vector3()
  start = -Infinity
}

const ribbonShader = {
  vertexShader: `
    attribute vec4 bands;
    varying vec4 strip;
    void main() {
      strip = bands;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform vec3 uCore, uInner, uMain, uEdge, uWake;
    uniform float uCoreFraction, uMainFraction;
    varying vec4 strip;
    void main() {
      float across = abs(strip.x);
      float aa = clamp(fwidth(strip.x) * 0.64, 0.012, 0.30);
      float body = 1.0 - smoothstep(uMainFraction - aa, uMainFraction + aa, across);
      float paint = 1.0 - smoothstep(uMainFraction * 0.79 - aa, uMainFraction * 0.79 + aa, across);
      float coreWidth = uCoreFraction * mix(0.27, 1.0, smoothstep(0.18, 0.77, strip.z));
      float inner = 1.0 - smoothstep(coreWidth * 1.65 - aa, coreWidth * 1.65 + aa, across);
      float white = (1.0 - smoothstep(coreWidth - aa, coreWidth + aa, across)) * smoothstep(0.43, 0.84, strip.z);
      float veil = (1.0 - smoothstep(uMainFraction * 0.83, 1.0, across)) * 0.29;
      vec3 vivid = mix(uMain, uInner, clamp(strip.w * 0.55, 0.0, 1.0));
      vec3 brush = mix(mix(uEdge, vivid, paint), mix(uInner, uCore, white), inner * 0.94);
      float thread = 1.0 - smoothstep(0.49 - aa, 0.77 + aa, across);
      if (strip.w < 0.0) {
        gl_FragColor = vec4(mix(uMain, uWake, thread), strip.y * thread);
      } else {
        gl_FragColor = vec4(mix(uWake, brush, body), strip.y * max(veil, body));
      }
      #include <colorspace_fragment>
    }
  `,
}

export class TrailView {
  private readonly strips: Strip[]
  private readonly expiries: Expiry[]
  private readonly heads: SparkleBatch
  private readonly geometry = new BufferGeometry()
  private readonly positions
  private readonly attributes
  private readonly buffers
  private readonly mesh
  private readonly offset = new Vector3()
  private readonly tangent = new Vector3()
  private readonly view = new Vector3()
  private readonly left = new Vector3()
  private readonly oldLeft = new Vector3()
  private readonly clipped = sample()
  private readonly glint = new Vector3()
  private readonly companion = new Vector3()
  private vertices = 0

  constructor(scene: Scene, private readonly tier: Quality, private readonly preset: TrailPreset) {
    const capacity = stripCounts[tier]
    this.strips = Array.from({ length: capacity }, () => new Strip())
    this.expiries = Array.from({ length: headCounts[tier] }, () => new Expiry())
    this.heads = new SparkleBatch(scene, headCounts[tier] * 2, 10, tier === 'high')
    const filaments = tier === 'high' ? 2 : tier === 'medium' ? 1 : 0
    const vertexCount = capacity * sampleCount * 6 * (1 + filaments)
    const attribute = (size: number) => new BufferAttribute(new Float32Array(vertexCount * size), size).setUsage(DynamicDrawUsage)
    this.positions = attribute(3)
    this.attributes = attribute(4)
    this.buffers = [this.positions, this.attributes]
    this.geometry.setAttribute('position', this.positions)
    this.geometry.setAttribute('bands', this.attributes)
    this.mesh = new Mesh(this.geometry, new ShaderMaterial({
      ...ribbonShader,
      uniforms: {
        uCore: { value: celestial.core }, uInner: { value: celestial.inner }, uMain: { value: celestial.ribbon },
        uEdge: { value: celestial.boundary }, uWake: { value: celestial.sparkle },
        uCoreFraction: { value: 0 }, uMainFraction: { value: 0 },
      },
      transparent: true, depthWrite: false, depthTest: true, side: DoubleSide, forceSinglePass: true, toneMapped: false,
    }))
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 7
    this.geometry.setDrawRange(0, 0)
    scene.add(this.mesh)
  }

  cut(id: string) {
    const strip = this.findLive(id)
    if (strip) this.freeze(strip)
  }

  finish(id: string, point: Vec3, now: number, direction: Vec3, segment: number, expired: boolean) {
    const strip = this.findLive(id)
    if (strip) {
      const offset = this.offset.copy(point).sub(strip.head.point)
      if (segment === strip.continuity && offset.length() <= 1.05 && offset.dot(direction) >= -0.02
        && this.tangent.copy(direction).cross(offset).length() <= correctionTolerance) {
        this.extendTo(strip, point, now)
      }
      this.freeze(strip)
    }
    if (!expired) return
    let oldest = this.expiries[0]
    for (const expiry of this.expiries) {
      if (expiry.start < oldest.start) oldest = expiry
    }
    oldest.point.copy(point)
    oldest.direction.copy(direction)
    oldest.start = now
  }

  update(rows: readonly TrailPose[], now: number, camera: PerspectiveCamera, height: number, reduced: boolean,
    accent: (row: TrailPose, point: Vec3, index: number, dominant: boolean) => void) {
    for (const strip of this.strips) strip.seen = false
    for (const row of rows) this.record(row, now, reduced, accent)
    for (const strip of this.strips) {
      if (strip.live && !strip.seen) this.freeze(strip)
    }
    this.heads.begin(camera, height)
    // Preserve heads ahead of optional embellishment when many flights cross.
    for (const row of rows) this.drawHead(row.position, row.direction, now, reduced, 0, row.turnAt, row.turnHeading)
    for (const expiry of this.expiries) {
      const progress = Math.max(0, (now - expiry.start) / expiryDuration)
      if (progress < 1) this.drawHead(expiry.point, expiry.direction, now, reduced, progress)
    }
    if (!reduced && this.tier !== 'low') {
      for (const row of rows) this.drawCompanion(row, now, camera)
    }
    this.heads.finish()
    this.vertices = 0
    for (const strip of this.strips) {
      if (strip.id !== undefined) this.drawStrip(strip, now, camera, reduced)
    }
    const uniforms = this.mesh.material.uniforms
    uniforms.uCoreFraction.value = this.preset.coreWidth / this.preset.outerWidth
    uniforms.uMainFraction.value = this.preset.mainWidth / this.preset.outerWidth
    this.geometry.setDrawRange(0, this.vertices)
    for (const attribute of this.buffers) {
      attribute.clearUpdateRanges()
      if (!this.vertices) continue
      attribute.addUpdateRange(0, this.vertices * attribute.itemSize)
      attribute.needsUpdate = true
    }
  }

  private findLive(id: string) {
    for (const strip of this.strips) if (strip.live && strip.id === id) return strip
  }

  private available() {
    let oldest: Strip | undefined
    for (const strip of this.strips) {
      if (strip.id === undefined) return strip
      if (!strip.live && (!oldest || strip.head.time < oldest.head.time)) oldest = strip
    }
    return oldest
  }

  private extendTo(strip: Strip, point: Vec3, now: number) {
    const head = strip.head
    head.distance += head.point.distanceTo(point)
    head.point.copy(point)
    head.time = now
  }

  private freeze(strip: Strip) {
    const { head } = strip
    if (strip.at(strip.count - 1).point.distanceToSquared(head.point) > 1e-6) strip.add(head.point, head.time, head.distance)
    strip.live = false
  }

  private record(row: TrailPose, now: number, reduced: boolean,
    accent: (row: TrailPose, point: Vec3, index: number, dominant: boolean) => void) {
    let strip = this.findLive(row.id)
    const step = this.preset.glintSpacing[this.tier] * 0.5
    const continuity = row.discontinuity?.index ?? 0
    const contact = row.discontinuity
    // A discontinuity point is usable only when this frame actually crossed that boundary.
    let startAtContact = false
    if (strip) {
      const travelled = row.distance - strip.head.distance
      const offset = this.offset.copy(row.position).sub(strip.head.point)
      const expected = this.tangent.copy(row.direction).add(strip.direction).normalize()
      const deviated = travelled < -0.10 || travelled > 4
        || offset.addScaledVector(expected, -travelled).lengthSq() > correctionTolerance ** 2
      if (strip.continuity !== continuity || deviated) {
        startAtContact = continuity === strip.continuity + 1 && contact !== undefined
        if (startAtContact && contact
          && this.canJoin(contact.point, strip.head.point, contact.distance - strip.head.distance, strip.direction)) {
          this.extendTo(strip, contact.point, now)
        }
        this.freeze(strip)
        strip = undefined
      }
    }
    if (!strip) {
      strip = this.available()
      if (!strip) return
      strip.id = row.id
      strip.live = true
      strip.first = strip.count = 0
      strip.continuity = continuity
      strip.nextGlint = Math.floor(row.distance / step) + 1
      if (startAtContact && contact && this.canJoin(row.position, contact.point, row.distance - contact.distance, row.direction)) {
        strip.add(contact.point, now, contact.distance)
      } else strip.add(row.position, now, row.distance)
      strip.head.time = now
    } else {
      const { head } = strip
      const last = strip.at(strip.count - 1)
      const span = row.distance - head.distance
      if (span > 0 && Number.isFinite(step)) {
        for (; strip.nextGlint * step <= row.distance; strip.nextGlint++) {
          if (reduced) continue
          const t = Math.max(0, (strip.nextGlint * step - head.distance) / span)
          this.glint.copy(head.point).lerp(row.position, t).addScaledVector(row.direction, -0.19)
          this.left.set(0, 1, 0).cross(row.direction).normalize()
          const sign = strip.nextGlint % 4 < 2 ? -1 : 1
          const dominant = strip.nextGlint % 2 === 0
          const phase = row.id.charCodeAt(row.id.length - 1) * 0.413 + strip.nextGlint * 2.39
          const offset = (dominant ? 0.45 : 0.27) + 0.18 * Math.sin(phase)
          this.glint.addScaledVector(this.left, sign * offset)
          this.glint.y += (dominant ? 0.54 : -0.31) + 0.12 * sign
          accent(row, this.glint, strip.nextGlint, dominant)
        }
      }
      if (last.point.distanceToSquared(row.position) >= 0.32 ** 2
        || now - last.time >= 1 / 90 && last.point.distanceToSquared(row.position) > 1e-5) {
        strip.add(row.position, now, row.distance)
      }
      if (head.point.distanceToSquared(row.position) > 1e-8) head.time = now
    }
    strip.seen = true
    strip.head.point.copy(row.position)
    strip.head.distance = row.distance
    strip.direction.copy(row.direction)
    strip.turnAt = row.turnAt ?? -Infinity
  }

  private canJoin(point: Vec3, previous: Vec3, travel: number, direction: Vec3) {
    return travel >= 0 && travel <= 3 && this.offset.copy(previous).addScaledVector(direction, travel).distanceTo(point) <= correctionTolerance
  }

  private drawHead(point: Vec3, direction: Vec3, now: number, reduced: boolean, expiry: number, turnAt?: number, turnHeading?: Vec3) {
    const { headSize, headWidth } = this.preset
    const sinceTurn = now - (turnAt ?? -Infinity)
    const stretch = reduced ? 0 : Math.max(0, 1 - sinceTurn / turnStretch)
    const size = headSize * (1 + 0.66 * stretch) * (1 - expiry ** 0.67)
    const width = headWidth * (1 - 0.15 * stretch) * (1 - expiry)
    this.heads.draw(point, size, width, 0.66, 0, stretch > 0 ? turnHeading ?? direction : direction, (reduced ? 0.78 : 1) * (1 - expiry),
      celestial.core, stretch > 0 ? celestial.cyan : celestial.inner, celestial.boundary, 0.075,
      expiry ? 0 : 8.5, reduced ? 0 : 0.09, 0.10 + 0.055 * Math.sin(now * 24 + point.x))
  }

  private drawCompanion(row: TrailPose, now: number, camera: PerspectiveCamera) {
    if (this.view.copy(camera.position).distanceToSquared(row.position) > (this.tier === 'high' ? 43 ** 2 : 23 ** 2)) return
    this.companion.copy(row.position).addScaledVector(row.direction, -0.23)
    this.companion.y += 0.16
    this.heads.draw(this.companion, this.preset.headSize * 0.44, this.preset.headWidth * 0.42, 0.62, 0.82,
      row.direction, 0.66 + 0.08 * Math.sin(now * 15), celestial.core, celestial.cyan, celestial.ribbon, 0.028)
  }

  private drawStrip(strip: Strip, now: number, camera: PerspectiveCamera, reduced: boolean) {
    const { head } = strip
    const age = this.preset.age * (reduced ? 0.57 : 1)
    const length = this.preset.length * (reduced ? 0.64 : 1)
    const minTime = now - age
    const minDistance = head.distance - length
    while (strip.count > 1 && this.old(strip.at(1), minTime, minDistance)) strip.shift()
    if (!strip.live && this.old(strip.at(strip.count - 1), minTime, minDistance)) {
      strip.id = undefined
      return
    }
    let from = strip.at(0)
    const count = strip.count + Number(strip.live && strip.at(strip.count - 1).point.distanceToSquared(head.point) > 1e-6)
    if (count < 2) return
    const second = strip.count > 1 ? strip.at(1) : head
    if (this.old(from, minTime, minDistance)) {
      const time = second.time === from.time ? 0 : (minTime - from.time) / (second.time - from.time)
      const distance = second.distance === from.distance ? 0 : (minDistance - from.distance) / (second.distance - from.distance)
      const t = Math.min(1, Math.max(0, time, distance))
      this.clipped.point.copy(from.point).lerp(second.point, t)
      this.clipped.time = from.time + (second.time - from.time) * t
      this.clipped.distance = from.distance + (second.distance - from.distance) * t
      from = this.clipped
    }
    const tail = from.distance
    const span = Math.max(0.01, head.distance - tail)
    const light = reduced ? 0 : Math.max(0, 1 - (now - strip.turnAt) / turnDuration)
    const filaments = reduced ? 0 : this.tier === 'high' ? 2 : this.tier === 'medium' ? 1 : 0
    let previous = from
    let lead = this.life(from, now, age)
    this.side(from.point, second.point, from.point, camera, this.oldLeft)
    for (let i = 1; i < count; i++) {
      const to = i < strip.count ? strip.at(i) : head
      const a = (from.distance - tail) / span, b = (to.distance - tail) / span
      const next = i + 1 < strip.count ? strip.at(i + 1) : to
      const tip = this.life(to, now, age)
      this.side(previous.point, next.point, to.point, camera, this.left)
      if (this.oldLeft.dot(this.left) < 0) this.left.negate()
      for (let layer = filaments; layer >= 0; layer--) {
        this.vertex(from, this.oldLeft, -1, a, head.distance - from.distance, lead, layer, light, reduced)
        this.vertex(from, this.oldLeft, 1, a, head.distance - from.distance, lead, layer, light, reduced)
        this.vertex(to, this.left, 1, b, head.distance - to.distance, tip, layer, light, reduced)
        this.vertex(from, this.oldLeft, -1, a, head.distance - from.distance, lead, layer, light, reduced)
        this.vertex(to, this.left, 1, b, head.distance - to.distance, tip, layer, light, reduced)
        this.vertex(to, this.left, -1, b, head.distance - to.distance, tip, layer, light, reduced)
      }
      this.oldLeft.copy(this.left)
      previous = from
      from = to
      lead = tip
    }
  }

  private old(s: Sample, minTime: number, minDistance: number) {
    return s.time <= minTime || s.distance <= minDistance
  }

  private life(s: Sample, now: number, age: number) {
    return Math.max(0, Math.min(1, 1 - (now - s.time) / age))
  }

  private side(a: Vector3, b: Vector3, point: Vector3, camera: PerspectiveCamera, left: Vector3) {
    this.tangent.subVectors(b, a).normalize()
    this.view.subVectors(camera.position, point).normalize()
    left.crossVectors(this.tangent, this.view)
    if (left.lengthSq() < 1e-6) left.set(1, 0, 0).applyQuaternion(camera.quaternion)
    else left.normalize()
  }

  private vertex(s: Sample, left: Vector3, side: number, length: number, behind: number, life: number,
    layer: number, light: number, reduced: boolean) {
    const taper = length ** 0.82 * (1 + 0.39 * Math.sin(length * Math.PI))
    const wave = Math.sin(s.distance * 0.84) * 0.09 + Math.sin(s.distance * 0.31 + 0.9) * 0.082
    const join = Math.min(1, behind / 1.85)
    const neck = 0.35 + 0.65 * join * join * (3 - 2 * join)
    const radius = this.preset.outerWidth * 0.5 * taper * neck * life ** 0.24
    const presence = Math.min(1, life * 2.2) * (reduced ? 0.72 : 1)
    const thread = layer === 0 ? 0 : Math.sin(Math.PI * length) ** 2 * Math.max(0, (life - 0.22) / 0.78)
    const separation = (layer === 1 ? -1 : 1) * (1.13 + 0.56 * thread + wave)
    const across = layer === 0 ? side * (1 + side * wave) : separation + side * (0.06 + 0.09 * thread)
    const point = this.offset.copy(s.point).addScaledVector(left, radius * across)
    const i = this.vertices++
    this.positions.setXYZ(i, point.x, point.y, point.z)
    this.attributes.setXYZW(i, side, layer === 0 ? presence : thread * 0.77, length * life ** 0.38,
      layer === 0 ? light * Math.max(0, length * 2 - 1) : -1)
  }

  clear() {
    for (const strip of this.strips) {
      strip.id = undefined
      strip.live = false
    }
    for (const expiry of this.expiries) expiry.start = -Infinity
    this.heads.clear()
    this.geometry.setDrawRange(0, 0)
  }
}
