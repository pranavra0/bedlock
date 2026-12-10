import {
  AdditiveBlending, BufferGeometry, DynamicDrawUsage, Float32BufferAttribute, Points, ShaderMaterial, type Scene,
} from 'three'
import type { Vec3 } from '../../packages/shared/movement/math'

/**
 * Generic sparkles: four-pointed glints with a hot core, animated entirely on the GPU from their launch
 * state. Bursts, trails and embers for any effect. Each sparkle costs one write when it is born and nothing after.
 */
export interface SparkleStyle {
  /** Base hue in turns (0 red, 0.33 green, 0.66 blue), or 'rainbow' to cycle through every hue over its life. */
  hue?: number | 'rainbow'
  /** Random spread of the hue around `hue`. */
  hueJitter?: number
  saturation?: number
  size?: readonly [number, number]
  life?: readonly [number, number]
  speed?: readonly [number, number]
  /** Downward acceleration; negative floats upward. */
  gravity?: number
  /** Exponential speed loss per second. */
  drag?: number
  /** How fast it twinkles; zero holds steady. */
  twinkle?: number
}

export interface SparkleBurst extends SparkleStyle {
  count: number
  /** Sparkles start anywhere inside this sphere around the point. */
  radius?: number
  /** 'sphere' flies out every way, 'up' favors the sky, 'ring' spreads flat. */
  shape?: 'sphere' | 'up' | 'ring'
  /** Added to every sparkle's velocity. */
  carry?: Vec3
}

const vertexShader = /* glsl */ `
  attribute vec3 velocity;
  attribute vec4 timing;
  attribute vec4 look;
  uniform float uTime, uScale;
  varying vec4 vLook;
  varying float vFade;

  void main() {
    float age = uTime - timing.x;
    float life = timing.y;
    if (age < 0.0 || age > life) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }
    float drag = timing.z;
    float travel = drag > 0.001 ? (1.0 - exp(-drag * age)) / drag : age;
    vec3 world = position + velocity * travel + vec3(0.0, -0.5 * timing.w * age * age, 0.0);
    vec4 view = viewMatrix * vec4(world, 1.0);
    float progress = age / life;
    float twinkle = look.w > 0.0 ? 0.65 + 0.35 * sin(age * look.w + position.x * 7.0 + position.z * 3.0) : 1.0;
    float grow = smoothstep(0.0, 0.08, progress) * (1.0 - smoothstep(0.55, 1.0, progress));
    gl_PointSize = look.x * grow * twinkle * uScale / max(0.1, -view.z);
    vFade = grow;
    vLook = vec4(look.y < 0.0 ? fract(-look.y + progress * 1.2 + position.y * .05) : look.y, look.z, progress, twinkle);
    // Embers cool: they redden and dim as they age.
    vLook.z = 1.0 - progress * 0.35;
    gl_Position = projectionMatrix * view;
  }
`

const fragmentShader = /* glsl */ `
  varying vec4 vLook;
  varying float vFade;

  vec3 hue(float h, float s) {
    vec3 rgb = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
    return mix(vec3(1.0), rgb, s);
  }

  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float core = exp(-r * r * 18.0);
    float glow = exp(-r * r * 3.5) * 0.35;
    float rays = max(0.0, 1.0 - abs(p.x) * 9.0) * (1.0 - abs(p.y)) + max(0.0, 1.0 - abs(p.y) * 9.0) * (1.0 - abs(p.x));
    vec2 q = vec2(p.x + p.y, p.x - p.y) * 0.7071;
    rays += 0.45 * (max(0.0, 1.0 - abs(q.x) * 12.0) * (1.0 - abs(q.y) * 1.4) + max(0.0, 1.0 - abs(q.y) * 12.0) * (1.0 - abs(q.x) * 1.4));
    float shape = core + glow + max(0.0, rays) * 0.8;
    vec3 tint = hue(vLook.x, vLook.y);
    vec3 color = mix(tint, vec3(1.0), core * 0.85) * vLook.z;
    gl_FragColor = vec4(color * shape * vFade, 1.0);
  }
`

export class Sparkles {
  private readonly geometry = new BufferGeometry()
  private readonly material: ShaderMaterial
  private readonly origin: Float32BufferAttribute
  private readonly velocity: Float32BufferAttribute
  private readonly timing: Float32BufferAttribute
  private readonly look: Float32BufferAttribute
  private cursor = 0
  private time = 0
  private dirtyFrom = Infinity
  private dirtyTo = -1
  readonly points: Points

  constructor(scene: Scene, private readonly capacity = 6000) {
    const make = (size: number) => new Float32BufferAttribute(new Float32Array(capacity * size), size).setUsage(DynamicDrawUsage)
    this.origin = make(3)
    this.velocity = make(3)
    this.timing = make(4)
    this.look = make(4)
    for (let index = 0; index < capacity; index++) this.timing.setXY(index, -1e6, 0)
    this.geometry.setAttribute('position', this.origin)
    this.geometry.setAttribute('velocity', this.velocity)
    this.geometry.setAttribute('timing', this.timing)
    this.geometry.setAttribute('look', this.look)
    this.material = new ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uScale: { value: 600 } },
      vertexShader, fragmentShader, transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false,
    })
    this.points = new Points(this.geometry, this.material)
    this.points.frustumCulled = false
    this.points.renderOrder = 20
    scene.add(this.points)
  }

  /** Projected size scale: half the viewport height over the tangent of half the field of view. */
  resize(height: number, fov: number) {
    this.material.uniforms.uScale.value = height * 0.5 / Math.tan(fov * Math.PI / 360)
  }

  /** One sparkle with an exact launch. */
  emit(point: Vec3, velocity: Vec3, style: SparkleStyle = {}) {
    const index = this.cursor
    this.cursor = (this.cursor + 1) % this.capacity
    const pick = (range: readonly [number, number] | undefined, fallback: number) =>
      range ? range[0] + Math.random() * (range[1] - range[0]) : fallback
    const jitter = (style.hueJitter ?? 0) * (Math.random() * 2 - 1)
    const hue = style.hue === 'rainbow' ? -Math.random() : ((style.hue ?? 0.13) + jitter + 1) % 1
    this.origin.setXYZ(index, point.x, point.y, point.z)
    this.velocity.setXYZ(index, velocity.x, velocity.y, velocity.z)
    this.timing.setXYZW(index, this.time, pick(style.life, 0.8), style.drag ?? 1.5, style.gravity ?? 2)
    this.look.setXYZW(index, pick(style.size, 0.35), hue, style.saturation ?? 0.75, style.twinkle ?? 18)
    this.dirtyFrom = Math.min(this.dirtyFrom, index)
    this.dirtyTo = Math.max(this.dirtyTo, index)
  }

  burst(point: Vec3, options: SparkleBurst) {
    const count = Math.round(options.count)
    for (let n = 0; n < count; n++) {
      const radius = (options.radius ?? 0) * Math.cbrt(Math.random())
      const theta = Math.random() * Math.PI * 2
      const shape = options.shape ?? 'sphere'
      const y = shape === 'ring' ? (Math.random() - 0.5) * 0.25 : shape === 'up' ? 0.25 + Math.random() * 0.75 : Math.random() * 2 - 1
      const across = Math.sqrt(Math.max(0, 1 - y * y))
      const direction = { x: Math.cos(theta) * across, y, z: Math.sin(theta) * across }
      const speed = options.speed ? options.speed[0] + Math.random() * (options.speed[1] - options.speed[0]) : 4
      const carry = options.carry ?? { x: 0, y: 0, z: 0 }
      this.emit({ x: point.x + direction.x * radius, y: point.y + direction.y * radius, z: point.z + direction.z * radius },
        { x: direction.x * speed + carry.x, y: direction.y * speed + carry.y, z: direction.z * speed + carry.z }, options)
    }
  }

  update(elapsed: number) {
    this.time += elapsed
    this.material.uniforms.uTime.value = this.time
    if (this.dirtyTo < 0) return
    for (const attribute of [this.origin, this.velocity, this.timing, this.look]) {
      attribute.clearUpdateRanges()
      if (this.dirtyFrom <= this.dirtyTo) attribute.addUpdateRange(this.dirtyFrom * attribute.itemSize, (this.dirtyTo - this.dirtyFrom + 1) * attribute.itemSize)
      attribute.needsUpdate = true
    }
    this.dirtyFrom = Infinity
    this.dirtyTo = -1
  }

  clear() {
    for (let index = 0; index < this.capacity; index++) this.timing.setXY(index, -1e6, 0)
    this.timing.clearUpdateRanges()
    this.timing.needsUpdate = true
  }
}
