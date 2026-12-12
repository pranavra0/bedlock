import {
  type AnimationAction, AnimationMixer, BoxGeometry, BufferAttribute, type BufferGeometry, Color, CylinderGeometry, DoubleSide, Group, LatheGeometry,
  AdditiveBlending, MathUtils, Matrix4, Mesh, MeshBasicMaterial, OctahedronGeometry, PlaneGeometry, Quaternion, ShaderMaterial, SphereGeometry, TorusGeometry, ExtrudeGeometry, Shape, UniformsLib,
  UniformsUtils, Vector2, Vector3, type Scene, type PerspectiveCamera,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import type { GravityField } from '../../packages/shared/combat/abilities'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import { explosionLightingGLSL, explosionLightUniforms } from './explosion-lighting'
import { palette, style, type Quality } from './environment/palette'
import { GooseWake } from './goose-wake'
import { animationClips, model } from './assets/models'
import { inked } from './character/outfit/paint'
import { CelMaterial } from './environment/materials'
import { railgunMuzzle, railgunSeal, railgunViewOffset } from './railgun-effects'
import { ticks } from '../../packages/shared/combat/rules'

/**
 * The gunbot's ability forms as toy props: Twister's striped funnel, the Big Wheel's glossy balloon tire around a
 * rolling pilot, the Wild Goose's frantic flamingo, and the Boombox
 * speaker cone. Cel shaded like the Dodgeball, with a plastic highlight on glossy parts, so they sit with the cast.
 */
const up = new Vector3(0, 1, 0)
const wheelRadius = 1.15

/** Vertex-colored cel shading: two tones under the sun, a cool shadow and a narrow rim. */
function toonMaterial() {
  return new ShaderMaterial({
    fog: true,
    toneMapped: false,
    vertexColors: true,
    uniforms: { ...UniformsUtils.clone(UniformsLib.fog), ...explosionLightUniforms, sun: { value: new Vector3(...style.sun.direction) } },
    vertexShader: /* glsl */ `
      attribute float gloss;
      varying vec3 paint, worldNormal, worldPoint;
      varying float shine;
      #include <fog_pars_vertex>
      void main() {
        paint = color;
        shine = gloss;
        worldNormal = mat3(modelMatrix) * normal;
        worldPoint = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 sun;
      varying vec3 paint, worldNormal, worldPoint;
      varying float shine;
      #include <fog_pars_fragment>
      ${explosionLightingGLSL}
      void main() {
        vec3 normal = normalize(worldNormal);
        float incidence = dot(normal, sun);
        float edge = fwidth(incidence) * 0.5 + 0.015;
        float lit = smoothstep(0.19 - edge, 0.19 + edge, incidence);
        vec3 shadow = paint * vec3(0.38, 0.45, 0.62) + vec3(0.004, 0.007, 0.016);
        vec3 light = paint * vec3(1.14, 1.09, 1.03) + vec3(0.012);
        float facing = dot(normal, normalize(cameraPosition - worldPoint));
        float rim = 1.0 - smoothstep(0.14, 0.24, facing);
        vec3 body = mix(mix(shadow, light, lit), vec3(0.95, 0.97, 1.0), rim * 0.22);
        // Toy plastic: a hard-edged white highlight on glossy parts.
        vec3 halfway = normalize(sun + normalize(cameraPosition - worldPoint));
        float specular = pow(max(dot(normal, halfway), 0.0), 48.0);
        body = mix(body, vec3(1.0), smoothstep(0.45, 0.52, specular) * shine * 0.9);
        // A dark ink line where the surface turns away from the camera.
        body = mix(body, vec3(0.08, 0.06, 0.1), 1.0 - smoothstep(0.05, 0.11, facing));
        gl_FragColor = vec4(body + explosionLight(worldPoint, normal, paint), 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  })
}

/** A geometry with every vertex painted one color, glossy (1) or matte (0). */
function painted(geometry: BufferGeometry, hex: number, gloss = 0) {
  const color = new Color(hex)
  const flat = geometry.index ? geometry.toNonIndexed() : geometry
  const count = flat.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) colors.set([color.r, color.g, color.b], i * 3)
  flat.setAttribute('color', new BufferAttribute(colors, 3))
  flat.setAttribute('gloss', new BufferAttribute(new Float32Array(count).fill(gloss), 1))
  flat.deleteAttribute('uv')
  return flat
}

/**
 * A giant toy balloon tire around the pilot: a fat rounded rubber profile with chunky chevron treads, a glossy candy
 * rim band, white sidewall stripes and gold bolts. The middle stays open so the pilot runs inside it. The axle is Z.
 */
function wheelGeometry() {
  const tint = pilotAbilities.wheel.color
  const center = wheelRadius - 0.3, radial = 0.3, axial = 0.44
  // A superellipse cross-section: flat across the tread, round at the shoulders.
  const profile: Vector2[] = []
  for (let i = 0; i <= 32; i++) {
    const t = -Math.PI / 2 + i / 32 * Math.PI * 2
    const c = Math.cos(t), s = Math.sin(t)
    profile.push(new Vector2(center + radial * Math.sign(c) * Math.abs(c) ** 0.45, axial * Math.sign(s) * Math.abs(s) ** 0.45))
  }
  const parts: BufferGeometry[] = [painted(new LatheGeometry(profile, 56).rotateX(Math.PI / 2), 0x2a2531, 0.35)]
  for (let i = 0; i < 22; i++) {
    const angle = i / 22 * Math.PI * 2
    const at = center + radial + 0.04
    for (const side of [-1, 1]) {
      parts.push(painted(new BoxGeometry(0.13, 0.14, 0.4).rotateY(side * 0.55).translate(0.06, 0, side * 0.17)
        .rotateZ(angle).translate(Math.cos(angle) * at, Math.sin(angle) * at, 0), 0x3b3445, 0.2))
    }
  }
  const rim = center - radial + 0.02
  parts.push(painted(new CylinderGeometry(rim + 0.06, rim + 0.06, axial * 1.5, 48, 1, true).rotateX(Math.PI / 2), tint, 1))
  for (const side of [-1, 1]) {
    parts.push(painted(new TorusGeometry(rim + 0.06, 0.07, 10, 48).translate(0, 0, side * axial * 0.75), tint, 1))
    parts.push(painted(new TorusGeometry(center + 0.05, 0.035, 6, 56).translate(0, 0, side * (axial - 0.02)), 0xfff6e6, 0.6))
    for (let i = 0; i < 8; i++) {
      const angle = (i + 0.5) / 8 * Math.PI * 2
      parts.push(painted(new SphereGeometry(0.07, 8, 6).scale(1, 1, 0.6)
        .translate(Math.cos(angle) * (rim + 0.06), Math.sin(angle) * (rim + 0.06), side * (axial * 0.75 + 0.04)), 0xffd34a, 1))
    }
  }
  return mergeGeometries(parts)!
}

const eyeWhite = new MeshBasicMaterial({ color: 0xffffff })
const eyeAmber = new MeshBasicMaterial({ color: palette.gooseGold })
const eyeInk = new MeshBasicMaterial({ color: palette.gooseInk })
const eyeball = new SphereGeometry(5.9, 16, 12)
const iris = new SphereGeometry(3.2, 12, 8)
const pupilShape = new SphereGeometry(2.25, 10, 8)
const eyeGlint = new SphereGeometry(.72, 8, 6)
const browShape = new BoxGeometry(9.4, 2.2, 2.7)
// These vertices are the outer primaries on the flamingo's two morph-animated wings.
const leftGooseTip = 144
const rightGooseTip = 279

interface Bird {
  root: Group
  plumage: Mesh
  mixer: AnimationMixer
  flap: AnimationAction
  eyes: { pupil: Group; rear: Group; brow: Mesh }[]
  wake: GooseWake
  owner?: string
  bank: number
  heading: Vector3
}

function flamingo(): Bird {
  const root = new Group()
  const body = model('flamingo')
  body.scale.setScalar(.017)
  const plumage = body.getObjectByProperty('isMesh', true)! as Mesh
  plumage.geometry = plumage.geometry.clone()
  const positions = plumage.geometry.getAttribute('position')
  const colors = plumage.geometry.getAttribute('color')
  const bloom = new Color(palette.gooseBlush), tip = new Color(palette.goosePink), paint = new Color()
  for (let i = 0; i < colors.count; i++) {
    if (colors.getY(i) < .12 || colors.getY(i) > .25) continue
    const span = Math.abs(positions.getX(i))
    const wing = MathUtils.smoothstep(span, 12, 27)
    const flank = MathUtils.smoothstep(positions.getZ(i), -55, 10) * (1 - wing)
    paint.setRGB(colors.getX(i), colors.getY(i), colors.getZ(i)).lerp(bloom, flank * .32).lerp(tip, wing * .78)
    colors.setXYZ(i, paint.r, paint.g, paint.b)
  }
  const eyes = [-1, 1].map(side => {
    const eye = new Mesh(eyeball, eyeWhite)
    eye.position.set(side * 5.8, 10.3, 82)
    const pupil = new Group()
    const dot = new Mesh(pupilShape, eyeInk)
    dot.position.z = 1.4
    const glint = new Mesh(eyeGlint, eyeWhite)
    glint.position.set(-.65, .7, 3.34)
    pupil.add(new Mesh(iris, eyeAmber), dot, glint)
    // The rear-facing pupil lets the pilot see the bird glancing back from the chase view.
    const rear = pupil.clone()
    rear.rotation.y = Math.PI
    eye.add(pupil, rear)
    const brow = new Mesh(browShape, eyeInk)
    brow.position.set(side * 5.6, 17.2, 82.8)
    body.add(eye, brow)
    return { pupil, rear, brow }
  })
  root.add(body)
  root.traverse(node => { node.frustumCulled = false })
  const mixer = new AnimationMixer(plumage)
  const flap = mixer.clipAction(animationClips('flamingo')[0]).play()
  return { root, plumage, mixer, flap, eyes, wake: new GooseWake(), bank: 0, heading: new Vector3() }
}

/** The Boombox: a pink speaker cone the gunbot opens toward the aim. Forward is +Z. */
function speakerGeometry() {
  const tint = pilotAbilities.boombox.color
  return mergeGeometries([
    painted(new CylinderGeometry(0.5, 0.16, 0.5, 22, 1, true).rotateX(-Math.PI / 2).translate(0, 0, 0.28), tint),
    painted(new CylinderGeometry(0.3, 0.3, 0.06, 18).rotateX(Math.PI / 2).translate(0, 0, 0.06), 0x2c2733),
    painted(new TorusGeometry(0.5, 0.05, 6, 24).translate(0, 0, 0.53), 0xfff1d2),
  ])!
}

/** A moving sakura and electric-blue circuit under the railgun's open side vanes. */
function railgunCircuit() {
  return new ShaderMaterial({
    transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending, toneMapped: false,
    uniforms: { time: { value: 0 }, charge: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float time, charge;
      varying vec2 vUv;
      void main() {
        float edge = smoothstep(0.0, 0.12, vUv.x) * (1.0 - smoothstep(0.88, 1.0, vUv.x));
        float trace = abs(fract(vUv.y * 5.0 - time * (1.8 + charge * 3.2) + vUv.x * 0.75) - 0.5);
        float glyph = 1.0 - smoothstep(0.04, 0.12, trace);
        float spine = 1.0 - smoothstep(0.0, 0.10, abs(vUv.x - 0.5));
        float spark = pow(max(0.0, sin(vUv.y * 49.0 - time * 26.0)), 24.0);
        vec3 cyan = vec3(0.13, 0.82, 1.0);
        vec3 pink = vec3(1.0, 0.24, 0.65);
        vec3 ink = mix(cyan, pink, 0.5 + 0.5 * sin(vUv.y * 13.0 - time * 5.0));
        float alpha = edge * (0.18 + charge * 0.48) * (glyph + spine * 0.42 + spark * 0.45);
        gl_FragColor = vec4(ink * (1.2 + charge * 0.8), alpha);
        #include <colorspace_fragment>
      }
    `,
  })
}

const railProfile = new Shape()
railProfile.moveTo(-.22, -.17)
railProfile.lineTo(1.51, -.095)
railProfile.lineTo(railgunMuzzle, .015)
railProfile.lineTo(railgunMuzzle - .1, .12)
railProfile.lineTo(.24, .22)
railProfile.lineTo(-.22, .15)
railProfile.closePath()
const railHull = new ExtrudeGeometry(railProfile, { depth: .19, bevelSize: .033, bevelThickness: .033, bevelSegments: 2 })
  .translate(0, 0, -.095).rotateY(-Math.PI / 2)
const railEnamel = new CelMaterial({ color: 0xe8ebf8 }, 'armor')
const railMetal = new CelMaterial({ color: 0x252850 }, 'armor')
const railLacquer = new CelMaterial({ color: 0xa82e50 }, 'armor')
const railGold = new CelMaterial({ color: 0xe6af6b }, 'armor')
const railSparks = new OctahedronGeometry(1, 0)
const railSparkColors = [0x9ef8ff, 0xffa6d1, 0xffe1ab].map(color => new MeshBasicMaterial({ color, toneMapped: false }))

interface RailgunForm {
  root: Group
  chassis: Group
  circuit: ShaderMaterial
  rails: Group[]
  seals: ReturnType<typeof railgunSeal>[]
  sparks: Mesh[]
  core: Mesh
  cell: Mesh
}

/** Twister's funnel: a widening lathe with candy stripes that wind upward. */
function funnelMaterial(tint: number, speed: number) {
  return new ShaderMaterial({
    fog: true, transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false,
    uniforms: { ...UniformsUtils.clone(UniformsLib.fog), time: { value: 0 }, tint: { value: new Color(tint) },
      opacity: { value: 1 }, speed: { value: speed } },
    vertexShader: /* glsl */ `
      varying vec2 surfaceUv;
      varying float facing;
      #include <fog_pars_vertex>
      void main() {
        surfaceUv = uv;
        vec3 worldNormal = normalize(mat3(modelMatrix) * normal);
        vec3 worldPoint = (modelMatrix * vec4(position, 1.0)).xyz;
        facing = abs(dot(worldNormal, normalize(cameraPosition - worldPoint)));
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float time, opacity, speed;
      uniform vec3 tint;
      varying vec2 surfaceUv;
      varying float facing;
      #include <fog_pars_fragment>
      void main() {
        float swirl = fract(surfaceUv.x * 4.0 - surfaceUv.y * 1.7 + time * speed);
        float band = smoothstep(0.0, 0.05, swirl) * (1.0 - smoothstep(0.3, 0.4, swirl));
        float ends = smoothstep(0.0, 0.16, surfaceUv.y) * (1.0 - smoothstep(0.8, 1.0, surfaceUv.y));
        float silhouette = 1.0 - smoothstep(0.15, 0.45, facing);
        vec3 color = mix(tint * 0.72, vec3(1.0), band * 0.8 + silhouette * 0.25);
        gl_FragColor = vec4(color, (0.12 + band * 0.5 + silhouette * 0.3) * ends * opacity);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  })
}

function funnelGeometry(radius: number, below: number, above: number) {
  const points: Vector2[] = []
  const height = below + above
  for (let i = 0; i <= 14; i++) {
    const t = i / 14
    points.push(new Vector2(0.3 + (radius - 0.3) * Math.pow(t, 1.5), -below + height * t))
  }
  return new LatheGeometry(points, 28)
}

interface Spin { angle: number; x: number; z: number; heading: number; lean: number; squash: number; grounded: boolean }

export class GunbotForms {
  private readonly toon = toonMaterial()
  private readonly wheels: Mesh[] = []
  private readonly geese: Bird[] = []
  private readonly leftTip = new Vector3()
  private readonly rightTip = new Vector3()
  private readonly wakeAcross = new Vector3()
  private readonly speakers: Mesh[] = []
  private readonly railgunOffset = new Vector3()
  private readonly railguns: RailgunForm[] = []
  private readonly funnels: { outer: Mesh; inner: Mesh }[] = []
  private readonly wheelShape = wheelGeometry()
  private readonly speakerShape = speakerGeometry()
  private readonly funnelShape
  private readonly innerShape
  private readonly spins = new Map<string, Spin>()
  private elapsed = 0
  private readonly basis = new Matrix4()
  private readonly turn = new Quaternion()
  private readonly forward = new Vector3()
  private readonly right = new Vector3()
  private readonly target = new Vector3()
  private wheelCount = 0
  private gooseCount = 0
  private speakerCount = 0
  private railgunCount = 0
  private funnelCount = 0
  private clock = 0

  constructor(private readonly scene: Scene, private readonly tier: Quality) {
    const { radius, below, above } = pilotAbilities.twister
    this.funnelShape = funnelGeometry(radius, below, above)
    this.innerShape = funnelGeometry(radius * 0.55, below * 0.9, above * 0.85)
  }

  begin(elapsed: number) {
    this.clock += elapsed
    this.elapsed = elapsed
    this.wheelCount = this.gooseCount = this.speakerCount = this.railgunCount = this.funnelCount = 0
  }

  clear() {
    this.begin(0)
    for (const goose of this.geese) goose.wake.clear()
    this.finish()
  }

  actor(actor: PilotViewState, tick: number, camera?: PerspectiveCamera) {
    const drone = actor.drone
    if (drone?.phase === 'deployed' && actor.health > 0) {
      if (drone.ability === 'wheel') this.drawWheel(actor)
      else if (drone.ability === 'goose') this.drawGoose(actor.id, drone)
      else if (drone.ability === 'boombox') this.drawSpeaker(drone.position, actor)
      else if (drone.ability === 'railgun') this.drawRailgun(drone, tick, camera)
    }
    for (const field of actor.fields) if (field.cue === 'twister') this.drawFunnel(field)
  }

  finish() {
    const hide = (meshes: { visible: boolean }[], from: number) => { for (let i = from; i < meshes.length; i++) meshes[i].visible = false }
    hide(this.wheels, this.wheelCount)
    hide(this.speakers, this.speakerCount)
    for (let i = this.railgunCount; i < this.railguns.length; i++) {
      this.railguns[i].root.visible = false
    }
    for (let i = this.gooseCount; i < this.geese.length; i++) {
      this.geese[i].root.visible = false
      this.geese[i].owner = undefined
      this.geese[i].wake.fade(this.clock)
    }
    for (let i = this.funnelCount; i < this.funnels.length; i++) this.funnels[i].outer.visible = this.funnels[i].inner.visible = false
    for (const id of this.spins.keys()) if (!this.wheels.some(wheel => wheel.visible && wheel.userData.id === id)) this.spins.delete(id)
  }

  private drawWheel(actor: PilotViewState) {
    let mesh = this.wheels[this.wheelCount]
    if (!mesh) {
      mesh = new Mesh(this.wheelShape, this.toon)
      mesh.frustumCulled = false
      this.wheels.push(mesh)
      this.scene.add(mesh)
    }
    this.wheelCount++
    mesh.visible = true
    mesh.userData.id = actor.id
    const { position, velocity, aim } = actor
    const speed = Math.hypot(velocity.x, velocity.z)
    if (speed > 0.5) this.forward.set(velocity.x / speed, 0, velocity.z / speed)
    else this.forward.set(-Math.sin(aim.yaw), 0, -Math.cos(aim.yaw))
    this.right.crossVectors(this.forward, up).normalize()
    // Roll by the ground covered: a wheel of this radius turns one radian per radius travelled.
    const heading = Math.atan2(this.forward.x, this.forward.z)
    const spin = this.spins.get(actor.id)
      ?? { angle: 0, x: position.x, z: position.z, heading, lean: 0, squash: 0, grounded: actor.grounded }
    spin.angle -= Math.hypot(position.x - spin.x, position.z - spin.z) / wheelRadius
    spin.x = position.x
    spin.z = position.z
    // Lean into turns like a toy on its rubber, and squash flat on landings, then spring back.
    let turn = heading - spin.heading
    turn = Math.atan2(Math.sin(turn), Math.cos(turn))
    const rate = this.elapsed > 0 ? turn / this.elapsed : 0
    spin.lean += (Math.max(-0.4, Math.min(0.4, -rate * 0.09)) - spin.lean) * Math.min(1, this.elapsed * 10)
    spin.heading = heading
    if (actor.grounded && !spin.grounded) spin.squash = 1
    spin.grounded = actor.grounded
    spin.squash *= Math.exp(-this.elapsed * 9)
    this.spins.set(actor.id, spin)
    const squash = spin.squash * Math.cos(this.clock * 40) * 0.28 + (actor.grounded ? 0 : -0.04)
    mesh.position.set(position.x, position.y + wheelRadius * (1 - squash * 0.5) + 0.12, position.z)
    mesh.quaternion.setFromRotationMatrix(this.basis.makeBasis(this.forward, up, this.right))
      .multiply(this.turn.setFromAxisAngle(new Vector3(1, 0, 0), spin.lean))
      .multiply(this.turn.setFromAxisAngle(new Vector3(0, 0, 1), spin.angle))
    mesh.scale.set(1 + squash, 1 - squash, 1)
  }

  private drawGoose(owner: string, { position, facing, speed }: NonNullable<PilotViewState['drone']>) {
    let goose = this.geese[this.gooseCount]
    if (!goose) {
      goose = flamingo()
      this.geese.push(goose)
      this.scene.add(goose.root, goose.wake.mesh)
    }
    this.gooseCount++
    const { root, plumage, mixer, flap, eyes, wake, heading } = goose
    const { cruiseSpeed, topSpeed } = pilotAbilities.goose
    const boost = MathUtils.clamp(((speed ?? cruiseSpeed) - cruiseSpeed) / (topSpeed - cruiseSpeed), 0, 1)
    const reset = goose.owner !== owner || root.position.distanceToSquared(position) > 36
    const smoothing = 1 - Math.exp(-this.elapsed * 30)
    if (reset) {
      goose.owner = owner
      goose.bank = 0
      flap.reset().play()
      root.position.copy(position)
      wake.clear()
    } else {
      root.position.lerp(position, smoothing)
    }
    this.forward.copy(facing).normalize()
    this.right.crossVectors(up, this.forward).normalize()
    const turn = reset ? 0 : -heading.dot(this.right) / Math.max(this.elapsed, .01)
    goose.bank = MathUtils.damp(goose.bank, MathUtils.clamp(-turn * .28, -.75, .75), 10, this.elapsed)
    heading.copy(this.forward)
    flap.timeScale = 1.95 + boost * 2.9
    mixer.update(this.elapsed)
    root.visible = true
    root.lookAt(this.target.copy(root.position).add(this.forward))
    root.rotateZ(goose.bank + Math.sin(this.clock * 12) * (.11 + boost * .08))
    root.rotateX(Math.sin(this.clock * 17) * (.04 + boost * .05))
    for (const [i, { pupil, rear, brow }] of eyes.entries()) {
      const side = i ? 1 : -1
      const jitter = 1.6 + boost * 1.2
      pupil.position.set(side * 1.6 + Math.sin(this.clock * 25 + i * 2.1) * jitter + goose.bank * 2.5,
        Math.cos(this.clock * 18 + i * 1.3) * jitter, 4)
      rear.position.set(pupil.position.x + side * .85, pupil.position.y, -4.1)
      brow.rotation.z = -side * (.39 + boost * .25) + Math.sin(this.clock * 15 + i) * .12
    }
    plumage.updateWorldMatrix(true, false)
    const left = plumage.getVertexPosition(leftGooseTip, this.leftTip).applyMatrix4(plumage.matrixWorld)
    const right = plumage.getVertexPosition(rightGooseTip, this.rightTip).applyMatrix4(plumage.matrixWorld)
    this.wakeAcross.subVectors(right, left).normalize().addScaledVector(up, .65).normalize()
    wake.update(left, right, this.wakeAcross, boost, this.clock)
  }

  private drawSpeaker(position: { x: number; y: number; z: number }, actor: PilotViewState) {
    let mesh = this.speakers[this.speakerCount]
    if (!mesh) {
      mesh = new Mesh(this.speakerShape, this.toon)
      mesh.frustumCulled = false
      this.speakers.push(mesh)
      this.scene.add(mesh)
    }
    this.speakerCount++
    mesh.visible = true
    const { yaw, pitch } = actor.aim
    mesh.position.set(position.x, position.y, position.z)
    mesh.lookAt(this.target.set(position.x - Math.sin(yaw) * Math.cos(pitch), position.y + Math.sin(pitch),
      position.z - Math.cos(yaw) * Math.cos(pitch)))
    const thump = 1 + Math.max(0, Math.sin(this.clock * 38)) * 0.18
    mesh.scale.set(thump, thump, 1 / thump)
  }

  private drawRailgun(drone: NonNullable<PilotViewState['drone']>, tick: number, camera?: PerspectiveCamera) {
    let form = this.railguns[this.railgunCount]
    if (!form) {
      const root = new Group()
      const chassis = new Group()
      const circuit = railgunCircuit()
      const breech = inked(new Mesh(new CylinderGeometry(.34, .4, .59, 8).rotateX(Math.PI / 2), railMetal))
      breech.position.set(0, -.07, -.2)
      const collar = new Mesh(new TorusGeometry(.34, .048, 6, 12), railGold)
      collar.position.set(0, -.07, -.51)
      const cell = new Mesh(railSparks, railSparkColors[1])
      cell.position.set(0, -.07, -.54)
      const cellSocket = new Mesh(new TorusGeometry(.215, .032, 6, 8), railEnamel)
      cellSocket.position.copy(cell.position)
      chassis.add(breech, collar, cellSocket, cell)
      const rails = [-1, 1].map(side => {
        const rail = new Group()
        const shell = inked(new Mesh(railHull, railEnamel))
        const conductor = new Mesh(new BoxGeometry(.067, .088, 1.72), railMetal)
        conductor.position.set(-side * .137, .016, .93)
        const channel = new Mesh(new PlaneGeometry(.17, 1.78), circuit)
        channel.rotation.x = Math.PI / 2
        channel.rotation.y = side * Math.PI / 2
        channel.position.set(-side * .173, .027, .93)
        const shroud = new Mesh(new BoxGeometry(.085, .225, .62), railLacquer)
        shroud.position.set(side * .106, .026, .25)
        rail.add(shell, conductor, shroud, channel)
        for (let i = 0; i < 3; i++) {
          const contact = new Mesh(new BoxGeometry(.09, .11, .055), railGold)
          contact.position.set(side * .106, .116, .12 + i * .16)
          rail.add(contact)
        }
        chassis.add(rail)
        return rail
      })
      const seals = Array.from({ length: 3 }, () => railgunSeal())
      const sparks = Array.from({ length: this.tier === 'low' ? 9 : 18 }, (_, i) => new Mesh(railSparks, railSparkColors[i % 3]))
      const core = new Mesh(railSparks, railSparkColors[0])
      core.position.z = railgunMuzzle
      root.add(chassis, core, ...seals, ...sparks)
      form = { root, chassis, circuit, rails, seals, sparks, core, cell }
      this.railguns.push(form)
      this.scene.add(root)
    }
    this.railgunCount++
    const { root, chassis, circuit, rails, seals, sparks, core, cell } = form
    const age = tick - (drone.castAt ?? tick)
    const chargeTicks = ticks(pilotAbilities.railgun.charge)
    const charge = MathUtils.clamp(age / chargeTicks, 0, 1)
    const charging = age < chargeTicks
    const lock = MathUtils.smoothstep(charge, .72, .94)
    const deploy = MathUtils.smoothstep(charge, 0, .18)
    root.visible = true
    root.position.copy(drone.position)
    if (camera) root.position.add(railgunViewOffset(camera, drone.position, this.target, this.railgunOffset))
    root.lookAt(this.target.copy(root.position).add(drone.facing))
    chassis.position.z = charging ? -.33 * (1 - deploy) : -.44 * Math.exp(-(age - chargeTicks) * .22)
    chassis.rotation.z = -.29 * deploy + .2 * lock
    const cellSize = charging ? .08 + .11 * charge : .06
    cell.scale.set(cellSize, cellSize, cellSize * .44)
    cell.rotation.z = Math.PI / 4 + this.clock * (charging ? 2 + 6 * charge : 1)
    circuit.uniforms.time.value = this.clock
    circuit.uniforms.charge.value = charging ? charge : .08
    for (const [i, rail] of rails.entries()) {
      const side = i ? 1 : -1
      rail.position.x = side * (.23 + deploy * .26 - lock * .15)
      rail.rotation.y = side * (.23 * (1 - lock) + (charging ? Math.sin(this.clock * 72) * .012 * charge : 0))
    }
    core.visible = charging
    core.scale.set(.035 + charge * .15, .035 + charge * .15, .08 + charge * .31)
    core.rotation.z = this.clock * (4 + charge * 8)
    for (const [i, seal] of seals.entries()) {
      const gather = MathUtils.smoothstep(charge, i * .09, .83 + i * .07)
      seal.visible = charging && gather > 0
      seal.position.z = railgunMuzzle + .07 + (.65 + i * .62) * (1 - gather)
      seal.scale.setScalar((1.64 + i * .44) * (1 - gather * .71))
      seal.material.uniforms.time.value = this.clock * (i === 1 ? -4 : 3) + i * 2
      seal.material.uniforms.strength.value = MathUtils.smoothstep(gather, 0, .17) * (.6 + charge * .6)
      seal.material.uniforms.petals.value = i === 0 ? 1 : 0
    }
    for (const [i, spark] of sparks.entries()) {
      spark.visible = charging && charge > .13
      const travel = (charge * (2 + charge * 2.2) + i * .618) % 1
      const turn = i * 2.4 + travel * 1.4
      const reach = (1 - travel) ** 1.5 * (1.2 + charge * .9)
      spark.position.set(Math.cos(turn) * reach, Math.sin(turn) * reach, railgunMuzzle + (1 - travel) * (i % 4 - 1.5))
      spark.rotation.set(0, Math.PI / 2, turn, 'ZYX')
      const size = Math.sin(travel * Math.PI) * charge
      spark.scale.set(.034 * size, .022 * size, .38 * size)
    }
  }

  private drawFunnel(field: GravityField) {
    let funnel = this.funnels[this.funnelCount]
    if (!funnel) {
      const { color } = pilotAbilities.twister
      funnel = { outer: new Mesh(this.funnelShape, funnelMaterial(color, 1.6)), inner: new Mesh(this.innerShape, funnelMaterial(0xffffff, 2.6)) }
      for (const mesh of [funnel.outer, funnel.inner]) {
        mesh.frustumCulled = false
        mesh.renderOrder = 3
        this.scene.add(mesh)
      }
      this.funnels.push(funnel)
    }
    this.funnelCount++
    const wobble = this.tier === 'low' ? 0 : 0.12
    for (const [index, mesh] of [funnel.outer, funnel.inner].entries()) {
      mesh.visible = true
      mesh.position.set(field.point.x, field.point.y, field.point.z)
      mesh.rotation.set(Math.sin(this.clock * 3.1 + index) * wobble, -this.clock * (index ? 9 : 5.5), Math.cos(this.clock * 2.7) * wobble)
      const material = mesh.material as ShaderMaterial
      material.uniforms.time.value = this.clock
      material.uniforms.opacity.value = index ? 0.55 : 1
    }
  }
}
