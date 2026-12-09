import {
  Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, MathUtils, Matrix4, Quaternion, ShaderMaterial, Vector3,
  type Scene,
} from 'three'
import type { Vec3 } from '../../packages/shared/movement/math'
import { cloudGeometry } from './explosion-meshes'
import { palette, style, type Quality } from './environment/palette'

/**
 * The rocket's world-space smoke wake. Puffs are laid down by distance travelled, not per frame, so the wake
 * reads the same at any frame rate. Each puff starts as a hot, stretched streak along the flight and opens
 * into a lumpy illustrated cloud with bright tops and cool blue-gray shadows, shearing and breaking up as it fades.
 * A batted rocket kinks its wake and lays the rest in the batter's color. The old wake stays where it was.
 */
const tiers = {
  low: { capacity: 220, spacing: 1.05 },
  medium: { capacity: 360, spacing: 0.8 },
  high: { capacity: 520, spacing: 0.62 },
} satisfies Record<Quality, { capacity: number; spacing: number }>

interface Puff {
  born: number
  life: number
  origin: Vector3
  drift: Vector3
  axis: Vector3
  size: number
  stretch: number
  phase: number
  tint: number
}

interface Trail { last: Vector3; seen: boolean; reflections: number; tint: number; count: number }

const up = new Vector3(0, 1, 0)
const xAxis = new Vector3(1, 0, 0)

function wakeMaterial() {
  return new ShaderMaterial({
    name: 'Rocket wake',
    uniforms: {
      lit: { value: new Color(palette.wakeLit) }, shade: { value: new Color(palette.wakeShade) },
      deep: { value: new Color(palette.wakeDeep) }, hot: { value: new Color(palette.rocketExhaust) },
      deflected: { value: new Color(palette.deflected) }, sky: { value: new Color(palette.skyHorizon) },
      key: { value: new Vector3(...style.sun.direction).normalize() },
    },
    vertexShader: /* glsl */ `
      attribute vec4 wake;
      varying vec4 vWake;
      varying vec3 vNormal, vWorld, vShape;
      void main() {
        mat4 transform = modelMatrix * instanceMatrix;
        vWorld = (transform * vec4(position, 1.)).xyz;
        mat3 basis = mat3(transform);
        vec3 lengths = vec3(dot(basis[0], basis[0]), dot(basis[1], basis[1]), dot(basis[2], basis[2]));
        vNormal = basis * (normal / max(lengths, .00001));
        vShape = position;
        vWake = wake;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 lit, shade, deep, hot, deflected, sky, key;
      varying vec4 vWake;
      varying vec3 vNormal, vWorld, vShape;
      void main() {
        float coverage = vWake.x;
        float heat = vWake.y;
        float tint = vWake.z;
        float seed = vWake.w;
        // Turbulent breakup: the dissolve threshold follows lumpy folds, so edges erode in clumps.
        float folds = sin(vShape.x * 6. + vShape.z * 4. + seed) * .5 + cos(vShape.y * 7. - vShape.x * 3. + seed * 1.7) * .5;
        vec2 pixel = floor(gl_FragCoord.xy);
        float dither = fract(52.9829189 * fract(dot(pixel, vec2(.06711056, .00583715))));
        if (coverage + folds * .22 * (1. - coverage) < dither) discard;
        vec3 normal = normalize(vNormal);
        float light = dot(normal, key);
        float edge = clamp(fwidth(light) * .42, .009, .047);
        float band = smoothstep(.12 - edge, .12 + edge, light + folds * .08);
        float core = smoothstep(-.42 - edge, -.42 + edge, light);
        vec3 body = mix(lit, deflected, tint * .55);
        vec3 paint = mix(mix(deep, shade, core), body, band);
        paint = mix(paint, hot * 1.15, heat * smoothstep(-.2, .5, light + folds * .3));
        float air = smoothstep(42., 205., distance(cameraPosition, vWorld));
        gl_FragColor = vec4(mix(paint, sky, air * .5), 1.);
        #include <colorspace_fragment>
      }
    `,
  })
}

export class RocketWake {
  private readonly puffs: Puff[]
  private readonly mesh: InstancedMesh
  private readonly attribute: InstancedBufferAttribute
  private readonly trails = new Map<string, Trail>()
  private readonly spacing: number
  private cursor = 0
  private time = 0
  private readonly matrix = new Matrix4()
  private readonly rotation = new Quaternion()
  private readonly roll = new Quaternion()
  private readonly scale = new Vector3()
  private readonly position = new Vector3()
  private readonly step = new Vector3()
  private readonly side = new Vector3()
  private readonly heading = new Vector3()

  constructor(scene: Scene, tier: Quality = 'high') {
    const { capacity, spacing } = tiers[tier]
    this.spacing = spacing
    this.puffs = Array.from({ length: capacity }, () => ({ born: -Infinity, life: 0, origin: new Vector3(), drift: new Vector3(),
      axis: new Vector3(1, 0, 0), size: 0, stretch: 1, phase: 0, tint: 0 }))
    const geometry = cloudGeometry(1)
    this.attribute = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage)
    geometry.setAttribute('wake', this.attribute)
    this.mesh = new InstancedMesh(geometry, wakeMaterial(), capacity)
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.mesh.count = 0
    scene.add(this.mesh)
  }

  /** Called once per frame for each rocket on screen, at its drawn position. Returns true when it was just batted. */
  trace(id: string, point: Vec3, direction: Vec3, reflections: number) {
    let trail = this.trails.get(id)
    const head = this.position.set(point.x, point.y, point.z)
    if (!trail) {
      trail = { last: head.clone(), seen: true, reflections, tint: reflections > 0 ? 1 : 0, count: 0 }
      this.trails.set(id, trail)
      return false
    }
    trail.seen = true
    const batted = reflections > trail.reflections
    if (batted) {
      // The kink: finish the old line at the contact, then start the new color from there.
      trail.reflections = reflections
      trail.tint = 1
    }
    const gap = trail.last.distanceTo(head)
    // A jump far beyond a frame's flight is a reset or a correction, not travel to fill with smoke.
    if (gap > 20) {
      trail.last.copy(head)
      return batted
    }
    this.step.subVectors(head, trail.last)
    const axis = this.heading.set(direction.x, direction.y, direction.z)
    if (axis.lengthSq() < 1e-6) axis.copy(this.step)
    axis.normalize()
    let travelled = this.spacing
    while (travelled <= gap) {
      this.lay(this.position.copy(trail.last).addScaledVector(this.step, travelled / gap), axis, trail)
      travelled += this.spacing
    }
    if (gap >= this.spacing) trail.last.addScaledVector(this.step, (travelled - this.spacing) / gap)
    return batted
  }

  /** Drops trails that are no longer drawn. Their puffs stay and fade on their own. */
  endFrame() {
    for (const [id, trail] of this.trails) {
      if (!trail.seen) this.trails.delete(id)
      else trail.seen = false
    }
  }

  private lay(point: Vector3, axis: Vector3, trail: Trail) {
    const puff = this.puffs[this.cursor]
    this.cursor = (this.cursor + 1) % this.puffs.length
    const seed = (trail.count++ * 0.6180339 + point.x * 0.37 + point.z * 0.21) % 1
    const random = (n: number) => {
      const value = Math.sin((seed + n) * 12.9898) * 43758.5453
      return value - Math.floor(value)
    }
    puff.born = this.time
    puff.life = 1.6 + random(1) * 1.1
    puff.origin.copy(point)
    // Shear: each puff drifts sideways and up a little, so the wake bends and spreads as it ages.
    this.side.crossVectors(axis, up)
    if (this.side.lengthSq() < 1e-4) this.side.set(1, 0, 0)
    this.side.normalize()
    puff.drift.copy(this.side).multiplyScalar((random(2) - 0.5) * 1.1).addScaledVector(up, 0.35 + random(3) * 0.4)
      .addScaledVector(axis, -1.4)
    puff.origin.addScaledVector(this.side, (random(4) - 0.5) * 0.18)
    puff.axis.copy(axis)
    puff.size = 0.32 + random(5) * 0.22
    puff.stretch = 2.2 + random(6) * 1.2
    puff.phase = random(7) * 6.283
    puff.tint = trail.tint
  }

  update(elapsed: number) {
    this.time += elapsed
    let count = 0
    for (const puff of this.puffs) {
      const age = this.time - puff.born
      if (age < 0 || age >= puff.life) continue
      const progress = age / puff.life
      const open = 1 - Math.exp(-age * 5)
      const growth = puff.size * (0.45 + open * 1.15 + progress * 0.55)
      // Born as a stretched streak along the flight, relaxing into a rounder cloud.
      const stretch = MathUtils.lerp(puff.stretch, 1.15, MathUtils.smoothstep(age, 0, 0.45))
      this.position.copy(puff.origin).addScaledVector(puff.drift, age * (1 - progress * 0.4))
      // Each puff rolls slowly about the flight line, so neighbouring clusters never line up.
      this.rotation.setFromUnitVectors(xAxis, puff.axis).multiply(this.roll.setFromAxisAngle(xAxis, puff.phase + age * 0.6))
      this.scale.set(growth * stretch, growth * (0.8 + Math.sin(puff.phase) * 0.15), growth)
      this.mesh.setMatrixAt(count, this.matrix.compose(this.position, this.rotation, this.scale))
      const heat = 1 - MathUtils.smoothstep(age, 0.02, 0.16)
      const coverage = 1 - MathUtils.smoothstep(progress, 0.35, 1)
      this.attribute.setXYZW(count++, coverage, heat, puff.tint, puff.phase)
    }
    this.mesh.count = count
    if (count) {
      this.mesh.instanceMatrix.addUpdateRange(0, count * 16)
      this.attribute.addUpdateRange(0, count * 4)
      this.mesh.instanceMatrix.needsUpdate = this.attribute.needsUpdate = true
    }
  }

  clear() {
    for (const puff of this.puffs) puff.born = -Infinity
    this.trails.clear()
    this.mesh.count = 0
    this.cursor = 0
  }
}
