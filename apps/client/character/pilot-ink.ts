import { Color, InstancedBufferGeometry, Mesh, MeshBasicMaterial, Vector2, Vector3, Vector4, type Object3D } from 'three'
import { patchCap, patchIds, type PatchCounts } from '../../../packages/content/patches/pilot'
import type { PilotViewState } from '../../../packages/shared/combat/presentation'
import type { Vec3 } from '../../../packages/shared/movement/math'
import { pilots } from '../pilots'

type InkState = Pick<PilotViewState, 'position' | 'velocity' | 'health' | 'maxHealth' | 'rig' | 'parryReady'> & { seat?: number; patches?: PatchCounts }

// Both hulls carry the hit ripple. The outer hull also trails the pilot's
// projected motion and breaks into uneven sections as health drops.
const pressure = /* glsl */ `
  float radius = distance(mvPosition.xyz, (viewMatrix * vec4(inkHit.xyz, 1.)).xyz);
  float wave = (1. - smoothstep(.06, .34, abs(radius - inkHit.w * 5.5)))
    * (1. - smoothstep(.1, .48, inkHit.w));
  float fade = 1. - smoothstep(uOutlineWidth.z * .85, uOutlineWidth.z, distanceToEye);
  float scaleInk = uOutlineStrength * fade;
  width += scaleInk * wave * 5.;
  vInkHeight = position.y;
  if (vOuter > .5) {
    vec3 viewSpeed = mat3(viewMatrix) * inkVelocity;
    vec3 anchor = (viewMatrix * vec4(inkOrigin + vec3(0., .9, 0.), 1.)).xyz;
    // Include perspective so forward travel in the offset chase camera still has a screen direction.
    vec2 projected = viewSpeed.xy + viewSpeed.z * anchor.xy / max(.1, -anchor.z);
    float speed = length(viewSpeed);
    float screenSpeed = length(projected);
    vec2 heading = projected / max(.01, max(screenSpeed, speed * .32));
    float smear = smoothstep(.7, 9., speed) * 7. + smoothstep(9., 28., speed) * 9.;
    // The back-face extrusion points inward, so it aligns with velocity on the trailing edge.
    float trail = max(0., dot(extrusion, heading));
    float radial = 1. - smoothstep(0., .32 * max(speed, .01), screenSpeed);
    float tremor = sin(vInkHeight * 31. + inkFault.y * 28.) * inkFault.x;
    width += scaleInk * (inkBorderWidth * inkFlicker.z + smear * (.65 * trail + .2 * radial));
    vec2 offset = inkFlicker.xy + vec2(2.6 * tremor, .65 * tremor) - heading * smear * .35;
    gl_Position.xy += offset * scaleInk * 2. * gl_Position.w / uOutlineViewport;
  }
  vSpark = 0.;
  float damageTeeth = inkDamage * (1. - vOuter);
  float rush = vOuter * smoothstep(0., .72, inkDash.w);
  if (rush + damageTeeth + wave > 0.) {
    // A pointed sawtooth anchored to the surface. Alternate long and short
    // teeth so adjacent triangles don't merge into one thick ribbon.
    float grain = dot(position, vec3(1.7, 6.2, 1.3));
    float tooth = max(0., 1. - 5.1 * abs(fract(grain) - .5));
    tooth *= tooth * (.73 + .27 * sin(floor(grain) * 9.));
    float size = scaleInk * clamp(8. / max(1., distanceToEye), .1, 1.);
    float burst = (damageTeeth * 23. + wave * 26.) * tooth;
    width += size * burst * mix(.48, 1., vOuter);
    vSpark = burst * .068;
    if (rush > 0.) {
      vec3 travel = mat3(viewMatrix) * inkDash.xyz;
      // Forward dashes are usually seen from behind. Fan the spikes out
      // radially as the projected dash direction disappears.
      float radial = 1. - smoothstep(.0, .8, length(travel.xy));
      float back = smoothstep(-.15, .8, dot(extrusion, travel.xy));
      float streak = rush * (3. + 32. * tooth);
      vec2 pull = back * travel.xy + radial * .62 * extrusion;
      gl_Position.xy -= pull * streak * size * 2. * gl_Position.w / uOutlineViewport;
      vSpark += length(pull) * rush * tooth * 1.9;
    }
  }
`

const highlights = /* glsl */ `
  #include <color_fragment>
  if (vOuter > .5) {
    float breakup = smoothstep(-.2, .9, sin(vInkHeight * 24. + floor(inkFault.y * 14.) * 2.4));
    float signal = inkFlicker.w - breakup * .66 * inkFault.x;
    if (signal < .16) discard;
    vec3 tip = mix(vec3(1., .98, .78), vec3(1., .085, .01), inkDamage);
    vec3 streakColor = mix(inkColor, tip, smoothstep(.28, .92, vSpark));
    diffuseColor.rgb = streakColor * mix(.36, 1., smoothstep(.16, 1., signal));
  }
`

const gold = new Color(0xffce48)
const paper = new Color(0xfff9dd)

export class PilotInk {
  readonly velocity = new Vector3()
  readonly hit = new Vector4(0, 0, 0, 1)
  readonly dashStroke = new Vector4(0, 0, 0, 0)
  private parryAge = 1
  private flickerAge = 0
  readonly damage = { value: 0 }
  readonly border = { value: 1.6 }
  readonly color = new Color()
  // Screen-space jitter, border width multiplier, and color strength.
  readonly flicker = new Vector4(0, 0, 1, 1)
  private readonly fault = new Vector2()
  private readonly origin = new Vector3()
  private readonly offset = new Vector3()
  private readonly layers: (() => void)[] = []

  reset() {
    this.hit.w = this.parryAge = 1
    this.dashStroke.w = 0
    this.flickerAge = 0
    this.flicker.set(0, 0, 1, 1)
    this.fault.set(0, 0)
  }

  dash(direction: Vec3) {
    const { x, y, z } = direction
    this.dashStroke.set(x, y, z, 1)
  }

  parry(point: Vec3) {
    this.ripple(point)
    this.parryAge = 0
  }

  ripple(point: Vec3) {
    this.offset.copy(point).sub(this.origin)
    this.hit.w = 0
  }

  update(state: InkState, time: number, elapsed: number, reducedMotion = false) {
    if (reducedMotion) this.reset()
    this.dashStroke.w = Math.max(0, this.dashStroke.w - elapsed / .4)
    this.parryAge += elapsed
    if (reducedMotion || state.health <= 0) this.velocity.setScalar(0)
    else this.velocity.copy(state.velocity)
    this.origin.copy(state.position)
    const { x, y, z } = this.origin
    this.hit.set(x + this.offset.x, y + this.offset.y, z + this.offset.z, Math.min(1, this.hit.w + elapsed))
    this.damage.value = Math.sqrt(Math.max(0, 1 - state.health / state.maxHealth / .35))
    const seat = state.seat ?? 0
    if (!reducedMotion && state.health > 0) {
      const instability = this.damage.value
      this.flickerAge += elapsed
      const phase = this.flickerAge + seat * .29
      this.fault.set(instability, phase)
      const swell = .5 + .5 * Math.sin(phase * 19 + 1.3 * Math.sin(phase * 6.1))
      const sputter = .5 + .5 * Math.sin(phase * 38 + 1.8 * Math.sin(phase * 11))
      const flare = swell * (.66 + .34 * sputter)
      this.flicker.set(
        (2 * sputter - 1) * (.24 + 4.6 * instability),
        Math.sin(phase * 28 + Math.sin(phase * 7)) * (.15 + 3.4 * instability),
        1 + .2 * (flare - .5) + instability * (1 + 3.1 * flare),
        Math.max(0, 1 - (.12 + .98 * instability) * (1 - flare)),
      )
    } else {
      this.flicker.set(0, 0, 1, 1)
      this.fault.set(0, 0)
    }
    const charged = state.health > 0 && (state.parryReady ||
      patchIds.some(id => (state.patches?.[id] ?? 0) >= patchCap(state.rig, id)))
    // A short answering beat, staggered by seat.
    const phase = (time * .72 + seat * .13) % 1
    const beat = (at: number) => Math.max(0, 1 - Math.abs(phase - at) * 11) ** 2
    const pulse = charged && !reducedMotion ? beat(.14) + .6 * beat(.31) : 0
    this.border.value = 2.35 + 1.45 * pulse
    this.color.setHex(pilots[seat].color).multiplyScalar(1.48 + pulse * .95).addScalar(.12 * pulse)
    // A paper-white catch, then a gold rebound back into the seat colour.
    if (this.parryAge < .32) {
      const fade = 1 - this.parryAge / .32
      const flash = Math.max(0, 1 - this.parryAge / .095)
      this.color.lerp(gold, fade).lerp(paper, flash)
      this.border.value += 3 * flash + 2 * fade * Math.sin(Math.PI * fade)
    }
  }

  install(root: Object3D) {
    const hulls: Mesh[] = []
    root.traverse(node => {
      if (node instanceof Mesh && node.material.name === 'Actor outline') hulls.push(node)
    })
    for (const hull of hulls) {
      const source = hull.material as MeshBasicMaterial
      // Two instances share the original vertex buffers and skeleton. The
      // first stamps the dark seam, the second sits deeper and frames it.
      const geometry = hull.geometry
      const pair = new InstancedBufferGeometry()
      pair.instanceCount = 2
      pair.index = geometry.index
      pair.attributes = geometry.attributes
      pair.morphAttributes = geometry.morphAttributes
      pair.morphTargetsRelative = geometry.morphTargetsRelative
      pair.drawRange = geometry.drawRange
      pair.boundingSphere = geometry.boundingSphere
      const material = source.clone()
      material.customProgramCacheKey = () => source.customProgramCacheKey() + '-pilot-pair'
      material.onBeforeCompile = (shader, renderer) => {
        source.onBeforeCompile(shader, renderer)
        Object.assign(shader.uniforms, {
          inkDash: { value: this.dashStroke }, inkVelocity: { value: this.velocity }, inkHit: { value: this.hit },
          inkOrigin: { value: this.origin }, inkFault: { value: this.fault },
          inkDamage: this.damage, inkBorderWidth: this.border, inkColor: { value: this.color }, inkFlicker: { value: this.flicker },
        })
        shader.vertexShader = `
          uniform vec3 inkVelocity, inkOrigin;
          uniform vec2 inkFault;
          uniform vec4 inkHit, inkDash, inkFlicker;
          uniform float inkDamage, inkBorderWidth;
          varying float vOuter, vSpark, vInkHeight;
        ` + shader.vertexShader
          .replace('uOutlineWidth.w;', '(gl_InstanceID == 0 ? uOutlineWidth.w : .22);')
          .replace('// Pilot pressure', `
            vOuter = float(gl_InstanceID);
            ${pressure}
          `)
        shader.fragmentShader = `
          uniform vec3 inkColor;
          uniform vec2 inkFault;
          uniform vec4 inkFlicker;
          uniform float inkDamage;
          varying float vOuter, vSpark, vInkHeight;
        ` + shader.fragmentShader.replace('#include <color_fragment>', highlights)
      }
      hull.geometry = pair
      hull.material = material
      this.layers.push(() => {
        hull.geometry = geometry
        hull.material = source
        material.dispose()
        // The fill still owns these buffers, including across outfit swaps.
        pair.index = null
        pair.attributes = {}
        pair.dispose()
      })
    }
  }

  dispose() {
    for (const remove of this.layers) remove()
    this.layers.length = 0
  }
}
