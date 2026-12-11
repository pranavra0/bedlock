import {
  AdditiveBlending, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Float32BufferAttribute, Mesh,
  ShaderMaterial, Vector4, type Scene,
} from 'three'
import type { Vec3 } from '../../packages/shared/movement/math'

/**
 * Magical-girl glitter: big four-pointed flare stars with long cross streaks, and neon confetti shaped like rings,
 * crescents, hearts, stars, swirls and zigzag bolts in candy colors. Sized in world units, animated on the GPU from
 * their launch state like `Sparkles`, so each piece costs one write when it is born.
 */
export const glitterKinds = { flare: 0, ring: 1, crescent: 2, heart: 3, star: 4, swirl: 5, bolt: 6 } as const
export type GlitterKind = keyof typeof glitterKinds

/** The glitz palette: cyan, mint, lime, gold, magenta, pink, violet, in turns of hue. */
export const glitzHues = [0.5, 0.45, 0.3, 0.14, 0.86, 0.93, 0.76] as const

export interface GlitterStyle {
  kind?: GlitterKind | 'confetti'
  /** Hue in turns; omitted picks from `glitzHues`. */
  hue?: number
  size?: readonly [number, number]
  life?: readonly [number, number]
  gravity?: number
  drag?: number
  /** Turns per second the piece spins on screen. */
  spin?: number
}

const confetti: readonly GlitterKind[] = ['ring', 'crescent', 'heart', 'star', 'swirl', 'bolt']

const vertexShader = /* glsl */ `
  attribute vec3 origin;
  attribute vec3 velocity;
  attribute vec4 timing;
  attribute vec4 look;
  uniform float uTime;
  varying vec2 vCorner, vScreen;
  varying float vFade, vHue, vKind, vFlash;

  void main() {
    float age = uTime - timing.x;
    float life = timing.y;
    if (age < 0.0 || age > life) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float drag = timing.z;
    float travel = drag > 0.001 ? (1.0 - exp(-drag * age)) / drag : age;
    vec3 world = origin + velocity * travel + vec3(0.0, -0.5 * timing.w * age * age, 0.0);
    float progress = age / life;
    // Pop in past full size, twinkle, then wink out.
    float pop = smoothstep(0.0, 0.05, age) * (1.0 + 0.6 * exp(-age * 14.0));
    float fade = 1.0 - smoothstep(0.6, 1.0, progress);
    float twinkle = 0.75 + 0.25 * sin(age * 21.0 + origin.x * 3.1 + origin.z * 1.7);
    float spin = look.w * age * 6.2832 + origin.y * 5.0;
    vec2 corner = position.xy;
    vec2 turned = vec2(corner.x * cos(spin) - corner.y * sin(spin), corner.x * sin(spin) + corner.y * cos(spin));
    // Flares keep their cross upright; only confetti tumbles.
    if (look.z < 0.5) turned = corner;
    vec4 view = viewMatrix * vec4(world, 1.0);
    view.xy += turned * look.x * pop * mix(1.0, twinkle, 0.6);
    gl_Position = projectionMatrix * view;
    vScreen = gl_Position.xy / gl_Position.w;
    vCorner = corner;
    vFade = fade;
    vHue = look.y;
    vKind = look.z;
    vFlash = exp(-age * 9.0);
  }
`

const fragmentShader = /* glsl */ `
  varying vec2 vCorner, vScreen;
  varying float vFade, vHue, vKind, vFlash;
  uniform vec4 uSilhouettes[4];
  vec3 hue(float h) { return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
  float band(float x, float at, float width) { return 1.0 - smoothstep(0.0, width, abs(x - at)); }

  void main() {
    vec2 p = vCorner;
    float r = length(p);
    float a = atan(p.y, p.x);
    int kind = int(vKind + 0.5);
    float shape = 0.0;
    float core = 0.0;
    if (kind == 0) {
      // Flare: a hot core and long, thin cross streaks with shorter diagonals.
      core = exp(-r * r * 60.0);
      float streaks = exp(-abs(p.y) * 70.0) * pow(1.0 - min(1.0, abs(p.x)), 2.0)
        + exp(-abs(p.x) * 70.0) * pow(1.0 - min(1.0, abs(p.y)), 2.0);
      vec2 d = vec2(p.x + p.y, p.x - p.y) * 0.7071;
      float diagonal = (exp(-abs(d.y) * 90.0) * pow(max(0.0, 1.0 - abs(d.x) * 2.2), 2.0)
        + exp(-abs(d.x) * 90.0) * pow(max(0.0, 1.0 - abs(d.y) * 2.2), 2.0)) * 0.5;
      shape = streaks + diagonal + exp(-r * 9.0) * 0.35 + core;
    } else if (kind == 1) {
      shape = band(r, 0.55, 0.09) + band(r, 0.3, 0.06) * 0.6;
    } else if (kind == 2) {
      shape = band(r, 0.55, 0.1) * smoothstep(0.42, 0.5, length(p - vec2(0.28, 0.16)));
    } else if (kind == 3) {
      vec2 h = p * 1.35 + vec2(0.0, 0.15);
      float lobe = h.x * h.x + h.y * h.y - 0.5;
      float f = lobe * lobe * lobe - h.x * h.x * h.y * h.y * h.y * 0.9;
      shape = 1.0 - smoothstep(0.0, 0.012, abs(f));
    } else if (kind == 4) {
      float edge = 0.3 + 0.32 * pow(abs(cos(a * 2.5 + 1.5708)), 4.0);
      shape = band(r, edge, 0.08);
    } else if (kind == 5) {
      shape = band(fract(r * 2.6 - a / 6.2832), 0.5, 0.16) * (1.0 - smoothstep(0.55, 0.75, r));
    } else {
      float zig = (abs(fract(p.y * 1.6 + 0.25) - 0.5) - 0.25) * 0.7;
      shape = band(p.x, zig, 0.09) * (1.0 - smoothstep(0.8, 0.95, abs(p.y)));
    }
    if (shape < 0.003) discard;
    vec3 tint = hue(vHue) * 1.15 + 0.08;
    vec3 color = mix(tint, vec3(1.0), clamp(core * 1.5 + vFlash * 0.5, 0.0, 1.0));
    float visibility = 1.0;
    for (int i = 0; i < 4; i++) {
      vec4 silhouette = uSilhouettes[i];
      float radius = length((vScreen - silhouette.xy) / silhouette.zw);
      visibility = min(visibility, mix(0.14, 1.0, smoothstep(0.65, 1.25, radius)));
    }
    gl_FragColor = vec4(color * shape * vFade * visibility * 1.6, 1.0);
  }
`

export class Glitter {
  private readonly geometry = new InstancedBufferGeometry()
  private readonly material: ShaderMaterial
  readonly silhouettes = Array.from({ length: 4 }, () => new Vector4(9, 9, 1, 1))
  private readonly origin: InstancedBufferAttribute
  private readonly velocity: InstancedBufferAttribute
  private readonly timing: InstancedBufferAttribute
  private readonly look: InstancedBufferAttribute
  private cursor = 0
  private time = 0
  private dirtyFrom = Infinity
  private dirtyTo = -1
  readonly mesh: Mesh

  constructor(scene: Scene, private readonly capacity = 6000) {
    const make = (size: number) => new InstancedBufferAttribute(new Float32Array(capacity * size), size).setUsage(DynamicDrawUsage)
    this.origin = make(3)
    this.velocity = make(3)
    this.timing = make(4)
    this.look = make(4)
    for (let index = 0; index < capacity; index++) this.timing.setXY(index, -1e6, 0)
    this.geometry.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
    this.geometry.setIndex([0, 1, 2, 0, 2, 3])
    this.geometry.setAttribute('origin', this.origin)
    this.geometry.setAttribute('velocity', this.velocity)
    this.geometry.setAttribute('timing', this.timing)
    this.geometry.setAttribute('look', this.look)
    this.geometry.instanceCount = capacity
    this.material = new ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uSilhouettes: { value: this.silhouettes } }, vertexShader, fragmentShader, transparent: true, depthWrite: false,
      blending: AdditiveBlending, toneMapped: false,
    })
    this.mesh = new Mesh(this.geometry, this.material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 120
    scene.add(this.mesh)
  }

  emit(point: Vec3, velocity: Vec3, style: GlitterStyle = {}) {
    const index = this.cursor
    this.cursor = (this.cursor + 1) % this.capacity
    const pick = (range: readonly [number, number] | undefined, fallback: number) =>
      range ? range[0] + Math.random() * (range[1] - range[0]) : fallback
    const kind = style.kind === 'confetti' ? confetti[Math.floor(Math.random() * confetti.length)] : style.kind ?? 'flare'
    const hue = style.hue ?? glitzHues[Math.floor(Math.random() * glitzHues.length)]
    const spin = (style.spin ?? 0.4) * (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random())
    this.origin.setXYZ(index, point.x, point.y, point.z)
    this.velocity.setXYZ(index, velocity.x, velocity.y, velocity.z)
    this.timing.setXYZW(index, this.time, pick(style.life, 1), style.drag ?? 1.5, style.gravity ?? 0)
    this.look.setXYZW(index, pick(style.size, 1), hue, glitterKinds[kind], spin)
    this.dirtyFrom = Math.min(this.dirtyFrom, index)
    this.dirtyTo = Math.max(this.dirtyTo, index)
  }

  update(elapsed: number) {
    this.time += elapsed
    this.material.uniforms.uTime.value = this.time
    if (this.dirtyTo < 0) return
    for (const attribute of [this.origin, this.velocity, this.timing, this.look]) {
      attribute.clearUpdateRanges()
      attribute.addUpdateRange(this.dirtyFrom * attribute.itemSize, (this.dirtyTo - this.dirtyFrom + 1) * attribute.itemSize)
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
