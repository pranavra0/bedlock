import {
  Color, DoubleSide, DynamicDrawUsage, InstancedBufferGeometry, InstancedInterleavedBuffer,
  InterleavedBufferAttribute, Mesh, PlaneGeometry, RingGeometry, ShaderMaterial,
} from 'three'
import type { Vec3 } from '../../packages/shared/movement/math'
import type { Quality } from './environment/palette'

export const abilityInk = {
  ripple: 0, mirror: 1, pad: 2, orbit: 3, ribbon: 4, mark: 5, flare: 6, pressure: 7, scar: 8, lane: 9, rift: 10, ice: 11,
} as const
type Ink = typeof abilityInk[keyof typeof abilityInk]

// Surface space, camera-facing, or a ribbon with its long axis fixed in the world.
export const effectPlane = { surface: 0, billboard: 1, ribbon: 2 } as const
type Plane = typeof effectPlane[keyof typeof effectPlane]

export interface AbilityInk {
  shape: Ink
  point: Vec3
  axis: Vec3
  width: number
  height: number
  color: number
  opacity: number
  plane?: Plane
  phase?: number
  drift?: Vec3
  life?: number
  growth?: number
}

const stride = 21

export class AbilityBatch {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>
  private readonly data: InstancedInterleavedBuffer
  private readonly tint = new Color()

  constructor(readonly capacity: number, material: ShaderMaterial, segments?: number) {
    const shape = segments ? new RingGeometry(0.72, 1, segments) : new PlaneGeometry(2, 2)
    const geometry = new InstancedBufferGeometry().setIndex(shape.index)
    geometry.setAttribute('position', shape.attributes.position)
    this.data = new InstancedInterleavedBuffer(new Float32Array(capacity * stride), stride).setUsage(DynamicDrawUsage)
    geometry.setAttribute('inkCenter', new InterleavedBufferAttribute(this.data, 3, 0))
    geometry.setAttribute('inkAxis', new InterleavedBufferAttribute(this.data, 3, 3))
    geometry.setAttribute('inkShape', new InterleavedBufferAttribute(this.data, 4, 6))
    geometry.setAttribute('inkColor', new InterleavedBufferAttribute(this.data, 4, 10))
    geometry.setAttribute('inkTiming', new InterleavedBufferAttribute(this.data, 4, 14))
    geometry.setAttribute('inkDrift', new InterleavedBufferAttribute(this.data, 3, 18))
    this.mesh = new Mesh(geometry, material)
    this.mesh.frustumCulled = false
    this.show(0)
  }

  write(index: number, ink: AbilityInk, start = 0) {
    const color = this.tint.setHex(ink.color)
    const { point, axis, drift } = ink
    const data = this.data.array
    let at = index * stride
    data[at++] = point.x
    data[at++] = point.y
    data[at++] = point.z
    data[at++] = axis.x
    data[at++] = axis.y
    data[at++] = axis.z
    data[at++] = ink.width
    data[at++] = ink.height
    data[at++] = ink.shape
    data[at++] = ink.plane ?? effectPlane.surface
    data[at++] = color.r
    data[at++] = color.g
    data[at++] = color.b
    data[at++] = ink.opacity
    data[at++] = start
    data[at++] = ink.life ?? 0
    data[at++] = ink.growth ?? 1
    data[at++] = ink.phase ?? 0
    data[at++] = drift?.x ?? 0
    data[at++] = drift?.y ?? 0
    data[at] = drift?.z ?? 0
  }

  move(from: number, to: number) {
    this.data.array.copyWithin(to * stride, from * stride, (from + 1) * stride)
    this.upload(1, to)
  }

  upload(count: number, first = 0) {
    if (!count) return
    this.data.addUpdateRange(first * stride, count * stride)
    this.data.needsUpdate = true
  }

  show(count: number) {
    this.mesh.geometry.instanceCount = count
    this.mesh.visible = count > 0
    if (!count) this.data.clearUpdateRanges()
  }
}

export function makeAbilityMaterial(tier: Quality) {
  return new ShaderMaterial({
    transparent: true, side: DoubleSide, forceSinglePass: true, depthWrite: false, toneMapped: false,
    defines: { LOW_DETAIL: Number(tier === 'low') },
    uniforms: { clock: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec3 inkCenter, inkAxis, inkDrift;
      attribute vec4 inkShape, inkColor, inkTiming;
      uniform float clock;
      varying vec2 brush;
      varying vec4 ink;
      varying vec3 motion;

      void main() {
        float timed = step(.001, inkTiming.y);
        float age = clamp((clock - inkTiming.x) / max(inkTiming.y, .001), 0., 1.) * timed;
        float travel = age * (2. - age);
        vec3 center = inkCenter + inkDrift * travel;
        vec3 toEye = cameraPosition - center;
        float range = length(toEye);
        vec3 eye = toEye / max(.001, range);
        vec3 axis = inkAxis;
        vec3 horizontal, vertical;
        if (inkShape.w > 1.5) {
          vertical = axis;
          horizontal = cross(axis, eye);
          if (dot(horizontal, horizontal) < .002) horizontal = cross(axis, vec3(eye.z, eye.x, eye.y));
          if (dot(horizontal, horizontal) < .002) horizontal = cross(axis, abs(axis.y) < .9 ? vec3(0., 1., 0.) : vec3(1., 0., 0.));
          horizontal = normalize(horizontal);
        } else if (inkShape.w > .5) {
          horizontal = vec3(viewMatrix[0].x, viewMatrix[1].x, viewMatrix[2].x);
          vertical = vec3(viewMatrix[0].y, viewMatrix[1].y, viewMatrix[2].y);
        } else {
          vec3 up = abs(axis.y) > .98 ? vec3(0., 0., -1.) : vec3(0., 1., 0.);
          horizontal = normalize(cross(up, axis));
          vertical = cross(axis, horizontal);
        }
        float growth = mix(1., inkTiming.z, travel);
        vec2 offset = position.xy * inkShape.xy * growth;
        if (inkShape.z == ${abilityInk.scar}.) {
          float c = cos(inkTiming.w), s = sin(inkTiming.w);
          offset = mat2(c, s, -s, c) * offset;
        }
        vec3 world = center + horizontal * offset.x + vertical * offset.y;
        brush = position.xy;
        motion = vec3(inkShape.z, age, inkTiming.w);
        float visibility = 1. - smoothstep(LOW_DETAIL == 1 ? 57. : 77., 145., range);
        ink = vec4(inkColor.rgb, inkColor.a * visibility * (1. - smoothstep(.19, 1., age)));
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float clock;
      varying vec2 brush;
      varying vec4 ink;
      varying vec3 motion;

      float stroke(float distanceToLine, float width, float aa) {
        return 1. - smoothstep(width, width + aa, abs(distanceToLine));
      }

      void main() {
        float shape = floor(motion.x + .5);
        float age = motion.y;
        float phase = motion.z;
        vec2 p = brush;
        float aa = max(.004, min(.09, length(fwidth(p)) * .65));
        float alpha, crest;
        if (shape == ${abilityInk.ribbon}.) {
          float tip = clamp(.5 + .5 * p.y, 0., 1.);
          float width = .10 + .84 * sin(tip * 2.42);
          float edge = abs(p.x + .08 * sin(p.y * 12. + phase + clock * 9.));
          float ends = smoothstep(0., .18, tip) * (1. - smoothstep(.85, 1., tip));
          float taper = stroke(edge, width * .73, aa + .09);
          float cuts = .57 + .43 * smoothstep(-.6, .28, sin(p.y * 31. - clock * 23. + phase));
          crest = stroke(edge, width * .19, aa) * (0.36 + .64 * tip);
          alpha = ends * (taper * cuts * .52 + crest * .48);
        } else if (shape == ${abilityInk.lane}.) {
          float lock = step(0., phase);
          float dash = smoothstep(-.4, .67, sin(p.y * 51. - clock * 26.));
          float edge = stroke(abs(p.x) - .74, .035, aa);
          crest = stroke(p.x, mix(.32, .062, lock), aa) * (.57 + dash * .43);
          alpha = crest * .82 + edge * dash * .52 * lock;
          alpha *= smoothstep(0., .075, 1. - abs(p.y));
        } else if (shape == ${abilityInk.rift}.) {
          float reach = smoothstep(0., .65, age);
          float tip = .5 + .5 * p.y;
          float reveal = 1. - smoothstep(reach, reach + .07, tip);
          float cuts = sin(p.y * 19. + phase) * .09 + sin(p.y * 31.) * .07;
          float taper = sin(clamp(tip, 0., 1.) * 3.14159);
          float edges = stroke(abs(p.x + cuts) - .67 * taper, .044, aa + .018);
          crest = stroke(p.x + cuts * .8, .035, aa + .024);
          alpha = reveal * taper * (edges * .38 + crest * .75 + stroke(p.x, taper * .45, .22) * .26);
        } else if (shape == ${abilityInk.mark}.) {
          float here = p.y * (phase < 0. ? -1. : 1.) - .54 * abs(p.x);
          float bar = max(stroke(here + .32, .065, aa), stroke(here - .30, .042, aa) * .75);
          alpha = bar * (1. - smoothstep(.68, .98, abs(p.x)));
          crest = alpha * .84;
        } else if (shape == ${abilityInk.flare}.) {
          vec2 q = abs(vec2(p.x + p.y, p.y - p.x) * .707);
          float diamond = abs(p.x) + abs(p.y);
          float spike = max(stroke(q.x, .027, aa) * (1. - smoothstep(.12, .72, q.y)),
            stroke(q.y, .045, aa) * (1. - smoothstep(.08, .72, q.x)));
          alpha = max(spike, 1. - smoothstep(.10, .52, diamond));
          crest = 1. - smoothstep(.035, .30, diamond);
        } else if (shape == ${abilityInk.scar}.) {
          float seams = max(stroke(p.x + sin(p.y * 8. + phase) * .08, .018, aa),
            stroke(p.x * .56 - p.y * .23 - .14, .012, aa) * smoothstep(-.35, .2, p.y));
          float tip = 1. - smoothstep(.25, 1., abs(p.y));
          alpha = max(seams * .78, (1. - smoothstep(.06, .67, abs(p.x))) * .27) * tip;
          crest = seams * .16;
        } else {
          float r = length(p);
          float a = atan(p.y, p.x + .00001);
          float wobble = sin(a * 15. + phase) * .016 + sin(a * 23. - phase) * .011;
          float lip = 1. - smoothstep(.965, 1., r);
          if (shape == ${abilityInk.ice}.) {
            float edge = r + sin(a * 9. + phase) * .055 + sin(a * 15. - phase) * .029;
            lip = 1. - smoothstep(.86, .97, edge);
            float rim = stroke(edge - .88, .024, aa + .027);
            vec2 plate = p * mat2(.91, .43, -.43, .91);
            float pane = .5 + .5 * sin(floor((plate.x + plate.y * .64) * 5.) * 2.1 + phase);
            float crack = stroke(fract((plate.x + abs(fract(plate.y * 2.8) - .5) * .22) * 3.) - .5, .019, aa);
            float cut = smoothstep(.26, .72, cos(plate.y * 23. + floor(plate.x * 5.) * 5.));
            float gleam = stroke(plate.y + plate.x * .52 - sin(clock * 2.2 + phase) * 1.1, .032, .13);
            crest = max(rim * .85, max(crack * cut * .58, gleam * .54));
            alpha = .51 + pane * .2 + crest * .44;
          } else if (shape == ${abilityInk.mirror}.) {
            float arc = stroke(r + wobble - .914, .022, aa);
            float cut = smoothstep(-.45, .35, sin(a * 6. + .31));
            float facet = stroke(fract((p.y - p.x * .56) * 2.8 + .5) - .5, .023, aa);
            float glint = stroke(p.x + p.y * .56 - sin(clock * 11. + phase) * .86, .048, aa + .105);
            crest = max(arc * (.46 + cut * .54), glint * .52);
            alpha = .072 + facet * .16 + crest * .78 + smoothstep(.65, 1., r) * .12;
          } else if (shape == ${abilityInk.pad}.) {
            float plates = smoothstep(-.44, .13, cos(a * 8.));
            float rim = stroke(r - .89, .046, aa) * plates;
            float bolts = stroke(r - .71, .021, aa) * smoothstep(.80, .94, cos(a * 8.));
            float charge = fract(clock * 1.23 + phase);
            float piston = stroke(r - mix(.24, .69, charge), .042, aa) * (1. - charge);
            float hub = 1. - smoothstep(.10, .19, r);
            crest = max(rim, max(bolts, max(piston, hub)));
            alpha = crest * .86 + (1. - smoothstep(.70, .88, r)) * .18;
          } else if (shape == ${abilityInk.orbit}.) {
            float sweep = sin(a * 4. + phase + clock * 5.5 + r * 7.);
            float chips = smoothstep(-.23, .70, sweep);
            float wire = stroke(r + wobble - .91, .016, aa);
            crest = wire * chips;
            alpha = wire * .23 + crest * .64 + stroke(r - .82, .012, aa) * chips * .19;
          } else {
            float bits = smoothstep(-.65, .36, sin(a * 9. + phase + age * 2.3));
            float edge = r + wobble * (1. + age);
            float line = stroke(edge - .86, .041 - age * .022, aa);
            float echo = stroke(edge - .70, .020, aa) * bits;
            float pressure = shape == ${abilityInk.pressure}. ? smoothstep(.45, .86, r) * .22 : 0.;
            crest = line * (.55 + bits * .45);
            alpha = crest * .74 + echo * .48 + pressure;
          }
          alpha *= lip;
        }
        #if LOW_DETAIL == 0
          float fiber = sin(p.x * 77. + sin(p.y * 37.) * 2.7 + phase) * sin(p.y * 53. - phase);
          alpha *= mix(.88 + fiber * .12, 1., smoothstep(.015, .055, aa));
        #endif
        alpha *= ink.a;
        if (alpha < .012) discard;
        vec3 paint = mix(ink.rgb * vec3(.49, .55, .68), ink.rgb, smoothstep(.08, .46, alpha));
        vec3 highlight = mix(ink.rgb, vec3(1., .95, .83), clamp(crest * .61, 0., .7));
        gl_FragColor = vec4(mix(paint, highlight, clamp(crest, 0., 1.)), alpha);
        #include <colorspace_fragment>
      }
    `,
  })
}
