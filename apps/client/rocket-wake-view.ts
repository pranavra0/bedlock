import {
  Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, MathUtils, Matrix4, Quaternion, ShaderMaterial, Vector3,
  type Scene,
} from 'three'
import type { Vec3 } from '../../packages/shared/movement/math'
import { cloudGeometry } from './explosion-meshes'
import { palette, style, type Quality } from './environment/palette'

/**
 * A world-space smoke wake, first made for the rocket and now also laid by the jetpack. Puffs are laid down by distance travelled, not per frame, so the wake
 * reads the same at any frame rate. Each puff starts as a hot, stretched streak along the flight and opens
 * into a lumpy illustrated cloud with bright tops and cool blue-gray shadows, shearing and breaking up as it fades.
 * A batted rocket kinks its wake and lays the rest in the batter's color. The old wake stays where it was.
 * A style can add wind shear: puffs accelerate sideways along one slowly turning direction per trail and lean
 * into it, so a long ribbon combs over into thin wisps instead of hanging as a row of clouds.
 */
const tiers = {
  low: { capacity: 220, spacing: 1.05 },
  medium: { capacity: 360, spacing: 0.8 },
  high: { capacity: 520, spacing: 0.62 },
} satisfies Record<Quality, { capacity: number; spacing: number }>

export interface WakeStyle {
  /** Scales the quality tier's puff budget and the distance between puffs. */
  capacity: number
  spacing: number
  /** Lays a puff at least this often while traced, even when barely moving. */
  interval: number
  life: [number, number]
  size: [number, number]
  stretch: [number, number]
  /** The length-to-width a puff relaxes to once it opens. */
  relax: number
  /** Cross-section against length: below 1 makes thin wisps. */
  girth: number
  drift: { side: number; rise: number; back: number }
  /** Sideways acceleration of the wind shear, and how far a puff leans into it. */
  shear: number
  lean: number
  /** Seconds a puff stays exhaust-hot. */
  heat: number
  /** How deeply the edges erode in clumps as it fades. */
  erosion: number
  /** Where along its life coverage starts to fall. */
  fade: number
  /** Crisp torn gaps through the body even at full coverage, widening as it fades: wisps without losing volume. */
  tatter: number
  /** Replaces the house smoke colors, for soot or other non-exhaust trails. */
  colors?: { lit: number; shade: number; deep: number; hot: number }
}

export const rocketWake: WakeStyle = {
  capacity: 1, spacing: 1, interval: Infinity, life: [1.6, 2.7], size: [0.32, 0.54], stretch: [2.2, 3.4], relax: 1.15,
  girth: 1, drift: { side: 1.1, rise: 0.35, back: 1.4 }, shear: 0, lean: 0, heat: 0.16, erosion: 0.22, fade: 0.35,
  tatter: 0,
}

/** The jetpack: full round puffs that billow up, drift off with the shear and tear into wisps. */
export const boostWake: WakeStyle = {
  capacity: 0.45, spacing: 0.6, interval: 0.05, life: [1.1, 1.8], size: [0.3, 0.48], stretch: [1.5, 2.2], relax: 1.1,
  girth: 1, drift: { side: 0.7, rise: 0.6, back: 1.8 }, shear: 1.3, lean: 0, heat: 0.12, erosion: 0.4, fade: 0.3,
  tatter: 0.42,
}

interface Puff {
  born: number
  life: number
  origin: Vector3
  drift: Vector3
  axis: Vector3
  shear: Vector3
  floor: number
  size: number
  stretch: number
  phase: number
  tint: number
}

interface Trail { last: Vector3; seen: boolean; reflections: number; tint: number; count: number; laid: number; wind: number }

const up = new Vector3(0, 1, 0)
const xAxis = new Vector3(1, 0, 0)

function wakeMaterial(wake: WakeStyle) {
  return new ShaderMaterial({
    name: 'Rocket wake',
    uniforms: {
      lit: { value: new Color(wake.colors?.lit ?? palette.wakeLit) }, shade: { value: new Color(wake.colors?.shade ?? palette.wakeShade) },
      deep: { value: new Color(wake.colors?.deep ?? palette.wakeDeep) }, hot: { value: new Color(wake.colors?.hot ?? palette.rocketExhaust) },
      deflected: { value: new Color(palette.deflected) }, sky: { value: new Color(palette.skyHorizon) },
      key: { value: new Vector3(...style.sun.direction).normalize() },
      erosion: { value: wake.erosion }, tatter: { value: wake.tatter },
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
      uniform float erosion, tatter;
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
        if (coverage + folds * erosion * (1. - coverage) < dither) discard;
        // Tearing: hard-edged streaks cut through the body, so it reads wispy while keeping its volume.
        float tear = sin(vShape.y * 9. + vShape.z * 6. + sin(vShape.x * 3.2 + seed * 2.3) * 2.2 + seed * 3.1) * .5 + .5;
        tear = mix(tear, folds * .5 + .5, .35);
        if (tear < tatter * (.45 + (1. - coverage) * .75)) discard;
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

export class SmokeWake {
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
  private readonly leaning = new Vector3()

  constructor(scene: Scene, tier: Quality = 'high', private readonly style: WakeStyle = rocketWake) {
    const capacity = Math.round(tiers[tier].capacity * style.capacity)
    this.spacing = tiers[tier].spacing * style.spacing
    this.puffs = Array.from({ length: capacity }, () => ({ born: -Infinity, life: 0, origin: new Vector3(), drift: new Vector3(),
      axis: new Vector3(1, 0, 0), shear: new Vector3(), floor: -Infinity, size: 0, stretch: 1, phase: 0, tint: 0 }))
    const geometry = cloudGeometry(1)
    this.attribute = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage)
    geometry.setAttribute('wake', this.attribute)
    this.mesh = new InstancedMesh(geometry, wakeMaterial(style), capacity)
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.mesh.count = 0
    scene.add(this.mesh)
  }

  /**
   * Called once per frame for each emitter on screen, at its drawn position, with the direction it is flying or
   * thrusting. Puffs never sink below the floor height. Returns true when a rocket was just batted.
   */
  trace(id: string, point: Vec3, direction: Vec3, reflections = 0, floor = -Infinity) {
    let trail = this.trails.get(id)
    const head = this.position.set(point.x, point.y, point.z)
    if (!trail) {
      trail = { last: head.clone(), seen: true, reflections, tint: reflections > 0 ? 1 : 0, count: 0, laid: this.time,
        wind: (id.length * 1.37 + this.time * 2.11) % 6.283 }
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
      this.lay(this.position.copy(trail.last).addScaledVector(this.step, travelled / gap), axis, trail, floor)
      travelled += this.spacing
    }
    if (gap >= this.spacing) trail.last.addScaledVector(this.step, (travelled - this.spacing) / gap)
    else if (this.time - trail.laid >= this.style.interval) {
      // Hovering or starting up: keep the stream going even without the distance to space it by.
      this.lay(head, axis, trail, floor)
      trail.last.copy(head)
    }
    return batted
  }

  /** Drops trails that are no longer drawn. Their puffs stay and fade on their own. */
  endFrame() {
    for (const [id, trail] of this.trails) {
      if (!trail.seen) this.trails.delete(id)
      else trail.seen = false
    }
  }

  private lay(point: Vector3, axis: Vector3, trail: Trail, floor: number) {
    const { style } = this
    trail.laid = this.time
    const puff = this.puffs[this.cursor]
    this.cursor = (this.cursor + 1) % this.puffs.length
    const seed = (trail.count++ * 0.6180339 + point.x * 0.37 + point.z * 0.21) % 1
    const random = (n: number) => {
      const value = Math.sin((seed + n) * 12.9898) * 43758.5453
      return value - Math.floor(value)
    }
    puff.born = this.time
    puff.life = MathUtils.lerp(style.life[0], style.life[1], random(1))
    puff.origin.copy(point)
    // Shear: each puff drifts sideways and up a little, so the wake bends and spreads as it ages.
    this.side.crossVectors(axis, up)
    if (this.side.lengthSq() < 1e-4) this.side.set(1, 0, 0)
    this.side.normalize()
    puff.drift.copy(this.side).multiplyScalar((random(2) - 0.5) * style.drift.side)
      .addScaledVector(up, style.drift.rise * (1 + random(3) * 1.15)).addScaledVector(axis, -style.drift.back)
    // Wind shear: one direction per trail, turning slowly, so the whole ribbon combs over the same way.
    const wind = trail.wind + this.time * 0.8 + (random(8) - 0.5) * 0.7
    puff.shear.copy(this.side).multiplyScalar(Math.cos(wind)).addScaledVector(up, Math.sin(wind) * 0.35)
      .multiplyScalar(style.shear * (0.65 + random(9) * 0.7))
    puff.floor = floor
    puff.origin.addScaledVector(this.side, (random(4) - 0.5) * 0.18)
    puff.axis.copy(axis)
    puff.size = MathUtils.lerp(style.size[0], style.size[1], random(5))
    puff.stretch = MathUtils.lerp(style.stretch[0], style.stretch[1], random(6))
    puff.phase = random(7) * 6.283
    puff.tint = trail.tint
  }

  update(elapsed: number) {
    const { style } = this
    this.time += elapsed
    let count = 0
    for (const puff of this.puffs) {
      const age = this.time - puff.born
      if (age < 0 || age >= puff.life) continue
      const progress = age / puff.life
      const open = 1 - Math.exp(-age * 5)
      const growth = puff.size * (0.45 + open * 1.15 + progress * 0.55)
      // Born as a stretched streak along the flight, relaxing into a rounder cloud.
      const stretch = MathUtils.lerp(puff.stretch, style.relax, MathUtils.smoothstep(age, 0, 0.45))
      this.position.copy(puff.origin).addScaledVector(puff.drift, age * (1 - progress * 0.4))
        .addScaledVector(puff.shear, age * age * 0.5)
      const thickness = growth * style.girth
      this.position.y = Math.max(this.position.y, puff.floor + thickness * 0.4)
      // Sheared puffs lean off the flight line into the wind as they age, drawing out into wisps.
      const axis = style.lean > 0 && puff.shear.lengthSq() > 1e-6
        ? this.leaning.copy(puff.shear).normalize().multiplyScalar(style.lean * MathUtils.smoothstep(progress, 0, 0.7))
          .add(puff.axis).normalize()
        : puff.axis
      // Each puff rolls slowly about the flight line, so neighbouring clusters never line up.
      this.rotation.setFromUnitVectors(xAxis, axis).multiply(this.roll.setFromAxisAngle(xAxis, puff.phase + age * 0.6))
      this.scale.set(growth * stretch, thickness * (0.8 + Math.sin(puff.phase) * 0.15), thickness)
      this.mesh.setMatrixAt(count, this.matrix.compose(this.position, this.rotation, this.scale))
      const heat = 1 - MathUtils.smoothstep(age, 0.02, style.heat)
      const coverage = 1 - MathUtils.smoothstep(progress, style.fade, 1)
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

  dispose() {
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    ;(this.mesh.material as ShaderMaterial).dispose()
    this.mesh.dispose()
  }
}
