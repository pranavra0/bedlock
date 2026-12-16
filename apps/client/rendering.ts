import { emotePoses, fidgets, hitPose, hitSide, ringOutFlight, ringOutPath, type ActingPose } from './character/acting'
import type { Emote } from '../../packages/shared/match/emote'
import { PilotInk } from './character/pilot-ink'
import { PilotBody } from './character/pilot-body'
import { FootPlant } from './character/foot-plant'
import { WallReach, type WallSurfaceAt } from './character/wall-reach'
import { Ragdoll } from './character/ragdoll'
import type { RagdollWorld } from './character/ragdoll-world'
import {
  AnimationClip, AnimationMixer, Box3, BoxGeometry, BufferAttribute, BufferGeometry, CircleGeometry, Color, ConeGeometry,
  DataTexture, DoubleSide, ExtrudeGeometry, Group, Shape,
  IcosahedronGeometry, LoopOnce, MathUtils, Mesh, MeshBasicMaterial, Quaternion, Vector3,
  OctahedronGeometry, type AnimationAction, type Camera, type Object3D, type Scene, type SkinnedMesh,
} from 'three'
import { permanentWeapon, swordTuning, type PilotWeapon } from '../../packages/content/weapons/pilot'
import type { PilotViewState } from '../../packages/shared/combat/presentation'
import type { Vec3 } from '../../packages/shared/movement/math'
import { pilotMovement } from '../../packages/shared/movement/pilot'
import { CelMaterial } from './environment/materials'
import { boostWake, SmokeWake } from './rocket-wake-view'
import { animationClips, model, pilotClipHips, weaponLength, weaponModel } from './assets/models'
import { ContactHold, impactFeedback, type ContactPose } from './impact-feedback'
import { inked } from './character/outfit/paint'
import { Outfit } from './character/outfit/outfit'
import { RigView } from './rig-view'
import { BoneLayer, PoseStepper, mantleAt, mantlePoses, poseAt, poseCadence, poseListDuration, swingPoses, type PoseKey } from './character/poses'
import { BladeMultiples, PoseSmear } from './character/smear'
import { headline, patchPower, patchEffects, patchIds, pilotPatches, spillable, type PatchCounts } from '../../packages/content/patches/pilot'

/** A pilot carrying this many patches glows faintly. */
const patchGlowAt = 16
const downPatchColor = 0xff5a5a
import type { Rig } from '../../packages/content/rigs/pilot'
import { defaultAppearance, type Appearance } from '../../packages/content/cosmetics/appearance'

const names = {
  idle: 'Idle_Loop', run: 'Jog_Fwd_Loop', jump: 'Jump_Start', air: 'Jump_Loop', land: 'Jump_Land',
  crouch: 'Jump_Land', tuck: 'NinjaJump_Idle_Loop', slide: 'Slide_Loop', slideStart: 'Slide_Start',
  slash: 'Sword_Regular_A', slashAlt: 'Sword_Attack', heavy: 'Sword_Attack', plunge: 'Sword_Dash',
  impact: 'Hit_Chest',
  mantleReach: 'Jump_Start', mantleHoist: 'NinjaJump_Idle_Loop', mantleVault: 'Jump_Land',
}
type Motion = keyof typeof names

const oneShots = new Set<Motion>(['jump', 'land', 'slideStart', 'slash', 'slashAlt', 'heavy', 'plunge', 'impact'])
// Clip sample times for the loaded pose and the contact. The follow-through is a pose list in `swingPoses`.
const swordPoses = {
  slash: { load: 0.20, contact: 0.24, duration: poseListDuration(swingPoses.slash) },
  slashAlt: { load: 0.23, contact: 0.39, duration: poseListDuration(swingPoses.slashAlt) },
  heavy: { load: 0.33, contact: 0.40, duration: poseListDuration(swingPoses.heavy) },
}
type Swing = keyof typeof swordPoses
/** The bones a sword cut may smear: both arms down to the fingertips. */
const smearArms = /^(clavicle|upperarm|lowerarm|hand|index|middle|ring|pinky|thumb)_/
const swordPose = (motion?: Motion) => motion === 'slash' || motion === 'slashAlt' || motion === 'heavy' ? swordPoses[motion] : undefined
const groundedPoseTime = { crouch: 0.27 }
/** Body pitch through a mantle: chest over the lip on the hoist, upright again stepping through. */
const mantleLean = { mantleReach: -0.08, mantleHoist: -0.3, mantleVault: -0.16 }
/** The authored slide drop is 0.83 s. Play it fast so the slide reads as immediate. */
const slideIntroSeconds = 0.36
const crouchArm = /^(clavicle|upperarm|lowerarm|hand)_[lr]\.quaternion$/
const up = new Vector3(0, 1, 0)
const forward = new Vector3(0, 0, -1)

/**
 * Aiming down sights shows the gun as a camera-locked viewmodel instead of the
 * world-space gunbot. It is shrunk so it reads at the same size from up close,
 * and placed in the lower-right so it never covers the reticle. The rear of the
 * gun sits just past the near plane; the muzzle (the group origin) lies ahead.
 */
const viewmodel = { scale: 0.34, rear: new Vector3(0.078, -0.072, -0.13) }
const gunMotion = {
  pistol: { kick: 0.24, pitch: 0.20, roll: 0.05, catchAt: 0.06, settleAt: 0.14, overshoot: 0.22, flash: 0.045, width: 0.10, length: 0.19 },
  smg: { kick: 0.15, pitch: 0.08, roll: 0.09, catchAt: 0.034, settleAt: 0.078, overshoot: 0.12, flash: 0.032, width: 0.08, length: 0.14 },
  shotgun: { kick: 0.75, pitch: 0.53, roll: 0.09, catchAt: 0.105, settleAt: 0.29, overshoot: 0.32, flash: 0.065, width: 0.28, length: 0.26 },
  sniper: { kick: 0.51, pitch: 0.16, roll: 0.03, catchAt: 0.11, settleAt: 0.26, overshoot: 0.09, flash: 0.05, width: 0.09, length: 0.42 },
  launcher: { kick: 0.62, pitch: 0.34, roll: 0.13, catchAt: 0.16, settleAt: 0.38, overshoot: 0.19, flash: 0.08, width: 0.20, length: 0.34 },
} satisfies Record<PilotWeapon, Record<string, number>>
const muzzleSpark = new OctahedronGeometry(1)

function magnetShell() {
  const profile = new Shape()
  profile.moveTo(-0.44, 0.38)
  profile.lineTo(-0.44, 0)
  profile.bezierCurveTo(-0.44, -0.243, -0.243, -0.44, 0, -0.44)
  profile.bezierCurveTo(0.243, -0.44, 0.44, -0.243, 0.44, 0)
  profile.lineTo(0.44, 0.38)
  profile.lineTo(0.22, 0.38)
  profile.lineTo(0.22, 0)
  profile.bezierCurveTo(0.22, -0.122, 0.122, -0.22, 0, -0.22)
  profile.bezierCurveTo(-0.122, -0.22, -0.22, -0.122, -0.22, 0)
  profile.lineTo(-0.22, 0.38)
  profile.closePath()
  return new ExtrudeGeometry(profile, { depth: 0.16, bevelSize: 0.037, bevelThickness: 0.04, bevelSegments: 3 })
    .translate(0, 0, -0.08)
}

class MagnetMetal extends CelMaterial {
  constructor() { super(undefined, 'armor') }

  override customProgramCacheKey() { return 'cel-magnet-metal' }

  override onBeforeCompile(shader: Parameters<CelMaterial['onBeforeCompile']>[0]) {
    super.onBeforeCompile(shader)
    shader.vertexShader = 'varying float magnetHeight;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nmagnetHeight = position.y;')
    shader.fragmentShader = 'varying float magnetHeight;\n' + shader.fragmentShader.replace(
      'vec3 actorShade = shadeActor(diffuseColor.rgb, worldNormal, -ray);', /* glsl */ `
        float pole = smoothstep(0.19 - fwidth(magnetHeight), 0.19 + fwidth(magnetHeight), magnetHeight);
        vec3 alloy = mix(vec3(0.77, 0.038, 0.15), vec3(0.62, 0.77, 0.91), pole);
        vec3 reflected = reflect(ray, worldNormal);
        float sky = smoothstep(-0.24, 0.12, reflected.y);
        float silverBand = smoothstep(0.13, 0.26, reflected.y) * (1.0 - smoothstep(0.41, 0.59, reflected.y));
        float sunDot = max(dot(reflected, uActorKey), 0.0);
        float glare = smoothstep(0.88, 0.96, sunDot);
        vec3 actorShade = shadeActor(alloy, worldNormal, -ray) * mix(0.55, 1.2, sky);
        actorShade += vec3(0.62, 0.79, 1.0) * silverBand * mix(0.30, 0.55, pole)
          + vec3(1.0, 0.91, 0.76) * glare * 0.57;
      `)
  }
}

const magnetBody = magnetShell()
const magnetSocket = new BoxGeometry(0.32, 0.22, 0.33)
const magnetStripe = new BoxGeometry(0.19, 0.035, 0.012)
const magnetMetal = new MagnetMetal()
const magnetMount = new CelMaterial({ color: 0x343044 }, 'suit')
const magnetPolarity = [0x45e8ff, 0xc582ff].map(color =>
  new CelMaterial({ color, emissive: color, emissiveIntensity: 0.27 }, 'suit'))

function gunbotMagnet() {
  const root = new Group()
  const socket = new Mesh(magnetSocket, magnetMount)
  socket.position.set(0, -0.43, -0.09)
  root.add(socket, inked(new Mesh(magnetBody, magnetMetal)))
  for (const [index, x] of [-0.33, 0.33].entries()) {
    const stripe = new Mesh(magnetStripe, magnetPolarity[index])
    stripe.position.set(x, 0.29, 0.122)
    root.add(stripe)
  }
  root.visible = false
  return root
}

const contactShape = new CircleGeometry(0.49, 20)
contactShape.rotateX(-Math.PI / 2)
const flameShape = new ConeGeometry(1, 1, 8)
flameShape.rotateX(Math.PI).translate(0, -0.5, 0)
const flameColor = new Color()
const flameBase = new Color(0xffedcf)
const flameTip = new Color(0xe39150)
const flameColors = new Float32Array(flameShape.attributes.position.count * 3)
for (let i = 0; i < flameShape.attributes.position.count; i++) {
  flameColor.copy(flameBase).lerp(flameTip, -flameShape.attributes.position.getY(i)).toArray(flameColors, i * 3)
}
flameShape.setAttribute('color', new BufferAttribute(flameColors, 3))
const shadowFalloff = new Uint8Array(32 * 32 * 4)
for (let index = 0; index < 32 * 32; index++) {
  const radius = Math.hypot((index % 32 - 15.5) / 15.5, (Math.floor(index / 32) - 15.5) / 15.5)
  shadowFalloff.set([255, 255, 255, Math.round(255 * (1 - MathUtils.smoothstep(radius, 0.25, 1)))], index * 4)
}
const shadowMap = new DataTexture(shadowFalloff, 32, 32)
shadowMap.needsUpdate = true

const chargeShape = new IcosahedronGeometry(1, 0)
const chargeCore = new MeshBasicMaterial({ color: 0xffbf5e, toneMapped: false })
const chargeSpark = new MeshBasicMaterial({ color: 0xffdf9b, toneMapped: false })

class BladeCharge {
  readonly root = new Group()
  private readonly aura = new Mesh(chargeShape, new MeshBasicMaterial({
    color: 0xff8638, transparent: true, opacity: 0.36, depthWrite: false, toneMapped: false,
  }))
  private readonly core = new Mesh(chargeShape, chargeCore)
  private readonly sparks = Array.from({ length: 5 }, () => new Mesh(chargeShape, chargeSpark))

  constructor(blade: Group) {
    this.core.position.y = this.aura.position.y = 0.36
    this.root.add(this.aura, this.core, ...this.sparks)
    this.root.visible = false
    blade.add(this.root)
  }

  update(time: number, progress: number, committed = false) {
    this.root.visible = true
    this.aura.material.color.setHex(committed ? 0xffe9c2 : 0xff8638)
    this.aura.material.opacity = committed ? 0.55 : 0.36
    const width = 0.065 + 0.065 * progress + Math.sin(time * 48) * 0.012
    this.aura.scale.set(width * 1.8, 0.39 + 0.12 * progress, width * 1.3)
    this.aura.rotation.y = time * 11
    this.core.scale.set(width * 0.7, 0.32 + 0.10 * progress, width * 0.42)
    for (const [index, spark] of this.sparks.entries()) {
      const phase = (time * 3.4 + index / this.sparks.length) % 1
      const angle = index * 2.4 + phase * 3.8
      const radius = width + phase * (0.16 + 0.14 * progress)
      const size = (1 - phase) * 0.055
      spark.position.set(Math.cos(angle) * radius, 0.12 + phase * 0.91, Math.sin(angle) * radius)
      spark.scale.set(size, size * 2.3, size)
      spark.rotation.z = phase * 2 - 1
    }
  }

  dispose() { this.aura.material.dispose() }
}

interface Pose {
  tactical?: { stride: number; reach: number }
  height: number
  velocity: Vec3
  grounded: boolean
  sliding?: boolean
  wall?: { normal: Vec3; gap: number; running?: boolean }
  wallKick?: Vec3
  mantle?: PilotViewState['mantle'] & { grip?: Vec3 }
  boost: Vec3
  plunging: boolean
  carried?: boolean
  thrown?: boolean
  lunge?: PilotViewState['lunge']
  guarding?: boolean
  exposed?: boolean
  knockedDown?: boolean
  staggered?: boolean
  recovering?: boolean
  /** The far end of a Tether line while one is out. */
  tether?: Vec3
}

const trailRoot = new Vector3()
const trailTip = new Vector3()
const trailFrom = new Vector3()
const trailTo = new Vector3()
const trailSweep = new Quaternion()
const trailTurn = new Quaternion()

class BladeTrail {
  private readonly count = 12
  private readonly points = Array.from({ length: this.count }, () => [new Vector3(), new Vector3()])
  private readonly geometry = new BufferGeometry()
  private readonly vertices = new BufferAttribute(new Float32Array(this.count * 6), 3)
  private readonly material = new MeshBasicMaterial({ color: 0xffe1af, opacity: 0.68, transparent: true,
    depthWrite: false, side: DoubleSide })
  private readonly mesh = new Mesh(this.geometry, this.material)
  private size = 0

  constructor(scene: Scene) {
    const indices = []
    for (let index = 0; index < this.count - 1; index++) {
      const base = index * 2
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2)
    }
    this.geometry.setIndex(indices)
    this.geometry.setAttribute('position', this.vertices)
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    scene.add(this.mesh)
  }

  idle() {
    this.size = 0
    this.mesh.visible = false
  }

  get started() { return this.size > 0 }

  /**
   * Adds the blade's place when `fresh` (a new stepped pose), sweeping a couple of in-between edges
   * across the gap so a held-pose swing still draws an arc rather than a chord. Otherwise it only fades.
   */
  sample(grip: Object3D, length: number, remaining: number, fresh = true) {
    if (fresh) {
      grip.localToWorld(trailRoot.set(0, 0.17, 0))
      grip.localToWorld(trailTip.set(0, length, 0))
      if (this.size > 0) {
        const [lastRoot, lastTip] = this.points[0]
        trailFrom.subVectors(lastTip, lastRoot)
        trailTo.subVectors(trailTip, trailRoot)
        const fromLength = trailFrom.length()
        const toLength = trailTo.length()
        if (fromLength > 1e-4 && toLength > 1e-4) {
          trailSweep.setFromUnitVectors(trailFrom.divideScalar(fromLength), trailTo.divideScalar(toLength))
          const between = trailRoot.distanceTo(lastRoot) + trailTip.distanceTo(lastTip) > 0.25 ? 2 : 0
          for (let index = 1; index <= between; index++) {
            const t = index / (between + 1)
            const pair = this.points.pop()!
            pair[0].lerpVectors(lastRoot, trailRoot, t)
            trailTurn.identity().slerp(trailSweep, t)
            pair[1].copy(trailFrom).applyQuaternion(trailTurn).multiplyScalar(MathUtils.lerp(fromLength, toLength, t)).add(pair[0])
            this.points.unshift(pair)
            this.size = Math.min(this.size + 1, this.count)
          }
        }
      }
      const pair = this.points.pop()!
      pair[0].copy(trailRoot)
      pair[1].copy(trailTip)
      this.points.unshift(pair)
      this.size = Math.min(this.size + 1, this.count)
    }
    for (let index = 0; index < this.size; index++) {
      const [root, tip] = this.points[index]
      const width = 1 - (index / this.size) * 0.8
      this.vertices.setXYZ(index * 2, root.x, root.y, root.z)
      this.vertices.setXYZ(index * 2 + 1, MathUtils.lerp(root.x, tip.x, width),
        MathUtils.lerp(root.y, tip.y, width), MathUtils.lerp(root.z, tip.z, width))
    }
    this.vertices.needsUpdate = true
    this.geometry.setDrawRange(0, (this.size - 1) * 6)
    this.material.opacity = Math.min(0.67, remaining * 13)
    this.mesh.visible = this.size > 1
  }

  dispose() {
    this.mesh.removeFromParent()
    this.geometry.dispose()
    this.material.dispose()
  }
}

/** The jetpack's exhaust: the rocket's smoke wake in a thinner, wind-sheared style, laid while boosting or dashing. */
class BoostCloudTrail {
  private readonly wake: SmokeWake
  private readonly backward = new Vector3()
  private readonly direction = new Vector3()

  constructor(scene: Scene) {
    this.wake = new SmokeWake(scene, 'medium', boostWake)
  }

  update(position: Vector3, boost: Vec3, boosting: boolean, elapsed: number, ground?: Vec3) {
    if (boosting) {
      this.direction.set(boost.x, boost.y, boost.z)
      if (this.direction.lengthSq() < 1e-6) this.direction.set(0, 1, 0)
      this.direction.normalize()
      this.backward.copy(position).addScaledVector(this.direction, -0.38)
      this.wake.trace('boost', this.backward, this.direction, 0, ground?.y)
    }
    this.wake.endFrame()
    this.wake.update(elapsed)
  }

  clear() { this.wake.clear() }

  dispose() { this.wake.dispose() }
}

/** Where a deployed or rebooting drone is, from the simulation. */
export interface DroneAway { position: Vec3; facing: Vec3; phase: string; ability?: string }

export class Runner {
  readonly ink = new PilotInk()
  installInk() { this.ink.install(this.pilot) }
  private readonly body = new PilotBody()
  private readonly lean = new Group()
  private readonly rig: RigView
  private readonly pilot: Object3D
  private readonly mixer: AnimationMixer
  private readonly outfit: Outfit
  private readonly actions = new Map<Motion, AnimationAction>()
  private readonly drone = new Group()
  private readonly droneModel = model('drone', true)
  private readonly magnet = gunbotMagnet()
  private readonly droneMixer = new AnimationMixer(this.droneModel)
  private readonly gun = new Group()
  private readonly tool = new Group()
  private readonly muzzleFlash = new Mesh(muzzleSpark, new MeshBasicMaterial({
    color: 0xffc373, transparent: true, depthWrite: false, fog: false,
  }))
  private firingWeapon: PilotWeapon = 'pistol'
  private shotAge = Infinity
  private shotSide = 1
  /** The gunbot's own world pose; the drawn pose blends it toward the viewmodel. */
  private readonly hipPosition = new Vector3()
  private readonly hipRotation = new Quaternion()
  private readonly sightPosition = new Vector3()
  private held = false
  private readonly blade = new Group()
  private readonly bladeCharge = new BladeCharge(this.blade)
  private readonly sheath = new Group()
  private readonly footPlant: FootPlant
  private readonly wallReach: WallReach
  private readonly wallWorld = new Vector3()
  private wallDistance = 0
  private readonly feet: Object3D[]
  private compression = 0
  private verticalSpeed = 0
  private impactRecoil = 0
  private damageFlashFor = 0
  private damageFlashStrength = 0
  private damageAccent = 0xdd9651
  private readonly damageMaterials: CelMaterial[] = []
  private readonly head: Object3D
  private readonly spine: Object3D
  private readonly nozzles: Mesh<ConeGeometry, MeshBasicMaterial>[]
  private readonly shadow = new Mesh(contactShape, new MeshBasicMaterial({ color: 0x364650, transparent: true,
    map: shadowMap, opacity: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }))
  private readonly trail: BladeTrail
  private readonly boostTrail?: BoostCloudTrail
  private readonly facing = new Vector3()
  private readonly exhaust = new Vector3()
  private readonly dashDirection = new Vector3()
  private dashFor = 0
  private dashStrength = 0
  private readonly aim = new Vector3()
  private readonly barrel = new Vector3()
  private readonly localVelocity = new Vector3()
  private readonly targetRotation = new Quaternion()
  private readonly droneBank = new Quaternion()
  private readonly headPose = new Quaternion()
  private readonly spinePose = new Quaternion()
  /** How settled into the idle poise the pilot is, 0 to 1. */
  private poise = 0
  private posed = false
  private motion?: Motion
  private gesture?: Motion
  private gestureFor = 0
  private trailFor = 0
  private readonly contactHold = new ContactHold()
  /** Stop-motion posing: when the skeleton is sampled, and what smears across the gaps. */
  private readonly stepper = new PoseStepper()
  private readonly boneLayer: BoneLayer
  private readonly smear: PoseSmear
  private readonly multiples: BladeMultiples
  private steppedMotion?: Motion
  private swingKey = -1
  private mantleKey = -1
  private smearPending = false
  private freshPose = false
  private smearLimbs?: RegExp
  private bladeWasDrawn = false
  private swingMotion: 'slash' | 'slashAlt' | 'heavy' = 'slash'
  private idleFor = 0
  private nextFidget = 2 + Math.random() * 2
  private acting?: { pose: ActingPose; age: number }
  private actingKey?: PoseKey
  private reaction?: { pose: ActingPose; age: number }
  private exit?: { origin: Vector3; travel: Vector3; age: number; twinkle: (point: Vec3) => void }
  private readonly exitPivot = new Vector3()
  private droneSpin = 0
  private shotAt = -Infinity
  private commitFlash = 0
  private committed = false
  private time = 0
  private droneOrbit = 0
  private dronePlaced = false
  private droneBounce = 0
  private droneBounceVelocity = 0
  private readonly previousVelocity = new Vector3()
  private readonly feltAcceleration = new Vector3()
  private readonly motionDelta = new Vector3()
  private motionSampled = false
  private grounded?: boolean
  private ragdoll?: Ragdoll
  private side = false
  private yawOffset = 0
  private hipYaw = 0
  private blendFor = 0
  private slideIntro = 0
  private kicked = false
  private readonly bodyId: Appearance['body']
  private readonly wallLocal = new Vector3()
  private strideRate = 1
  private weapon?: PilotWeapon
  private readonly jetClock = { value: 0 }
  private readonly jetMaterial = new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.88,
    depthWrite: false })

  constructor(scene: Scene, private readonly ragdollWorld: RagdollWorld,
    private readonly companion = true, showBoostClouds = true, appearance: Appearance = defaultAppearance, wallSurface?: WallSurfaceAt) {
    this.bodyId = appearance.body
    this.pilot = model(appearance.body === 'b' ? 'pilot-b' : 'pilot', true)
    this.mixer = new AnimationMixer(this.pilot)
    this.footPlant = new FootPlant(this.pilot, [['thigh_l', 'calf_l', 'foot_l'], ['thigh_r', 'calf_r', 'foot_r']])
    this.wallReach = new WallReach(this.pilot, [['upperarm_l', 'lowerarm_l', 'hand_l'], ['upperarm_r', 'lowerarm_r', 'hand_r']],
      [['thigh_l', 'calf_l', 'foot_l'], ['thigh_r', 'calf_r', 'foot_r']], wallSurface)
    this.jetMaterial.onBeforeCompile = shader => {
      shader.uniforms.jetTime = this.jetClock
      shader.vertexShader = 'varying float vJetDistance;\n' + shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nvJetDistance = -position.y;')
      shader.fragmentShader = 'varying float vJetDistance; uniform float jetTime;\n' + shader.fragmentShader.replace(
        '#include <opaque_fragment>', /* glsl */ `
          float knot = smoothstep(.38, .82, sin(vJetDistance * 27. - jetTime * 43.));
          outgoingLight = mix(outgoingLight, vec3(1., .79, .43), knot * (1. - vJetDistance) * .5);
          diffuseColor.a *= (1. - smoothstep(.58, 1.03, vJetDistance)) * (.79 + knot * .21);
          #include <opaque_fragment>
        `)
    }
    this.head = this.pilot.getObjectByName('Head')!
    this.spine = this.pilot.getObjectByName('spine_01')!
    this.pilot.traverse(node => {
      if (!(node instanceof Mesh)) return
      const materials = Array.isArray(node.material) ? node.material : [node.material]
      for (const material of materials) {
        if (material instanceof CelMaterial && !this.damageMaterials.includes(material)) this.damageMaterials.push(material)
      }
    })
    this.feet = ['foot_l', 'foot_r'].map(name => this.pilot.getObjectByName(name)!)
    this.body.add(this.lean)
    this.lean.add(this.pilot)
    const katana = model('katana')
    const bounds = new Box3().setFromObject(katana, true)
    const bladeScale = 1.08 / (bounds.max.y - bounds.min.y)
    katana.scale.multiplyScalar(bladeScale)
    katana.position.y -= (bounds.min.y + (bounds.max.y - bounds.min.y) * 0.13) * bladeScale
    this.blade.add(katana)
    this.multiples = new BladeMultiples(scene, this.blade, katana, this.body)
    this.sheath.add(katana.clone(true))
    this.blade.position.y = 0.07
    this.blade.rotation.set(0.26, 0, -1.38)
    this.pilot.getObjectByName('hand_r')!.add(this.blade)
    this.blade.visible = false

    const clips = animationClips('pilot')
    const idleTracks = clips.find(clip => clip.name === names.idle)!.tracks
    // Retarget pelvis travel from the clip's bind pose to the fitted body's hips.
    const clipHips = pilotClipHips()
    const hips = this.pilot.getObjectByName('pelvis')!.position.clone()
    const hipScale = hips.z / clipHips.z
    // The source character faces +Z. Simulation yaw zero faces -Z.
    this.pilot.rotation.y = Math.PI
    for (const name of Object.keys(names) as Motion[]) {
      const source = clips.find(clip => clip.name === names[name])!
      // Jump clip pelvis translation is authored root travel, which conflicts
      // with physics positioning. Both aerial clips rotate the pelvis into a
      // horizontal dive; preserve the authored spine and limb pose and let
      // continuous velocity/thrust lean orient the body instead.
      let clipTracks = ['jump', 'air', 'mantleReach', 'mantleHoist'].includes(name)
        ? source.tracks.filter(track => !/pelvis\.position$/i.test(track.name)
          && !/pelvis\.quaternion$/i.test(track.name))
        : source.tracks
      if (hipScale !== 1) {
        clipTracks = clipTracks.map(track => {
          if (track.name !== 'pelvis.position') return track
          const fitted = track.clone()
          for (let at = 0; at < fitted.values.length; at += 3) {
            fitted.values[at] = hips.x + (fitted.values[at] - clipHips.x) * hipScale
            fitted.values[at + 1] = hips.y + (fitted.values[at + 1] - clipHips.y) * hipScale
            fitted.values[at + 2] = hips.z + (fitted.values[at + 2] - clipHips.z) * hipScale
          }
          return fitted
        })
      }
      if (name === 'crouch' || name === 'tuck') {
        clipTracks = clipTracks.map(track => {
          // Bring the pose into the crouched capsule along the rig's vertical axis.
          if (track.name === 'pelvis.position') {
            const lowered = track.clone()
            for (let z = 2; z < lowered.values.length; z += 3) lowered.values[z] -= name === 'tuck' ? 0.54 : 0.04
            return lowered
          }
          // Keep the resting arm pose for crouch and the landing clip's braced arms for slide.
          if (name === 'crouch' && crouchArm.test(track.name)) return idleTracks.find(idle => idle.name === track.name) ?? track
          return track
        })
      }
      const clip = new AnimationClip(`${source.name}:${name}`, source.duration, clipTracks)
      const action = this.mixer.clipAction(clip)
      if (oneShots.has(name)) {
        action.setLoop(LoopOnce, 1)
        action.clampWhenFinished = true
      }
      this.actions.set(name, action)
    }
    if (companion) this.droneMixer.clipAction(animationClips('drone').find(clip => clip.name === 'Idle')!).play()
    this.droneModel.scale.setScalar(0.37)
    this.droneModel.rotation.y = Math.PI
    this.droneModel.position.set(0, 0.16, 0.2)
    this.drone.add(this.droneModel, this.gun, this.magnet)
    this.gun.add(this.tool, this.muzzleFlash)
    this.muzzleFlash.visible = false
    this.muzzleFlash.position.z = -0.05
    this.muzzleFlash.renderOrder = 2
    if (companion) scene.add(this.drone)
    this.nozzles = this.feet.map(() => {
      const nozzle = new Mesh(flameShape, this.jetMaterial)
      nozzle.visible = false
      scene.add(nozzle)
      return nozzle
    })
    this.trail = new BladeTrail(scene)
    if (showBoostClouds) this.boostTrail = new BoostCloudTrail(scene)
    scene.add(this.shadow, this.body)
    this.setWeapon(permanentWeapon)
    this.outfit = new Outfit(this.pilot, appearance, { gunbot: this.droneModel, katanas: [this.blade, this.sheath] })
    this.hangSheath()
    this.rig = new RigView(this.outfit.rigMount, scene, color => this.outfit.wearRig(color))
    this.boneLayer = new BoneLayer(this.pilot)
    this.smear = new PoseSmear(this.pilot, this.body)
  }

  /** The idle katana floats off the right hip, hilt forward and up, blade sweeping back past the seat. */
  private hangSheath() {
    const { anatomy } = this.outfit
    const right = Math.sign(anatomy.bindPosition('thigh_r').x) || -1
    const height = anatomy.bindPosition('pelvis').y + 0.03
    const girth = anatomy.girth(height, 0.03, 16)
    const side = girth.radius[right < 0 ? 12 : 4]
    const hip = new Vector3(girth.center.x + right * (side + 0.07), height, girth.center.z + 0.02)
    anatomy.frame('pelvis', hip).add(this.sheath)
    this.sheath.quaternion.setFromUnitVectors(up, new Vector3(right * 0.12, -0.55, -1).normalize())
  }

  /**
   * Restyles the pilot in place. A different base body needs a new rig, so
   * that returns false and the caller builds a new Runner.
   */
  setAppearance(appearance: Appearance) {
    if (appearance.body !== this.bodyId) return false
    this.outfit.apply(appearance)
    return true
  }

  /** Shows a facial expression for a while (menu reactions, emotes). */
  express(expression: Parameters<Outfit['express']>[0], seconds: number) { this.outfit.express(expression, seconds) }

  setWeapon(id: PilotWeapon) {
    if (this.weapon === id) return
    this.weapon = id
    this.tool.traverse(node => { if ((node as SkinnedMesh).isSkinnedMesh) (node as SkinnedMesh).skeleton.dispose() })
    this.tool.clear()
    this.tool.add(weaponModel(id))
  }

  fire(weapon: PilotWeapon, tick: number) {
    if (this.ragdoll || this.exit || tick === this.shotAt) return false
    this.shotAt = tick
    this.stopActing()
    this.firingWeapon = weapon
    this.shotAge = 0
    this.shotSide *= -1
    this.droneBounceVelocity += gunMotion[weapon].kick * 3.8
    this.muzzleFlash.rotation.z = Math.random() * Math.PI
    this.impactRecoil = gunMotion[weapon].kick * 0.28
    return true
  }

  private startActing(pose: ActingPose) {
    this.acting = { pose, age: 0 }
    this.stepper.snap()
    if (pose.face) this.outfit.express(pose.face, poseListDuration(pose))
  }

  stopActing() {
    this.idleFor = 0
    if (!this.acting) return
    if (this.acting.pose.face) this.outfit.resetFace()
    this.acting = undefined
    this.stepper.snap()
  }

  emote(id: Emote) { this.startActing(emotePoses[id]) }

  pickup() { this.droneSpin = 0.48 }

  ringOut(point: Vec3, velocity: Vec3, stage: Vec3, twinkle: (point: Vec3) => void) {
    this.ragdoll?.dispose()
    this.ragdoll = undefined
    this.stopActing()
    const origin = new Vector3().copy(point)
    this.body.position.copy(origin)
    const travel = ringOutPath(point, velocity, stage)
    this.exit = { origin, travel, age: 0, twinkle }
    this.outfit.knockout()
    this.drone.visible = this.shadow.visible = this.blade.visible = this.sheath.visible = false
    this.nozzles.forEach(nozzle => { nozzle.visible = false })
    this.rig.idle()
    this.trail.idle()
    this.multiples.idle()
    this.smear.clear()
    this.boostTrail?.clear()
  }

  private rotateAroundChest(pitch: number, roll: number, height: number) {
    this.lean.rotation.set(pitch, 0, roll, 'YXZ')
    const center = height * 0.53
    this.lean.position.copy(this.exitPivot.set(0, center, 0).applyEuler(this.lean.rotation)).negate()
    this.lean.position.y += center
  }

  melee(heavy: boolean, alternate = this.side) {
    if (this.ragdoll) return
    this.stopActing()
    this.gesture = this.swingMotion = heavy ? 'heavy' : alternate ? 'slashAlt' : 'slash'
    if (!heavy) this.side = !this.side
    this.gestureFor = swordPoses[this.gesture].duration
    this.trailFor = heavy ? 0.23 : 0.13
    this.stepper.snap()
    this.outfit.express('fierce', heavy ? 0.7 : 0.4)
    this.trail.idle()
  }

  parried() {
    if (this.ragdoll) return
    this.stopActing()
    this.trailFor = 0
    this.gesture = 'impact'
    this.gestureFor = 0.23
    this.stepper.snap()
    this.outfit.express('shock', 0.6)
  }

  dash(direction: Vec3) {
    this.stopActing()
    this.dashDirection.copy(direction)
    this.dashFor = 0.12
    this.dashStrength = 1.15
    this.rig.dash()
  }

  holdContact(duration: number, pose: ContactPose) {
    if (!this.ragdoll) this.contactHold.request(duration, pose)
  }

  hurt(duration = 0.035, strength = 1, accent?: number, critical = false,
    hit?: { direction: Vec3; yaw?: number; fallback?: boolean }) {
    if (this.ragdoll || this.exit) return
    this.stopActing()
    if (hit && (!hit.fallback || !this.reaction)) {
      this.reaction = { pose: hitPose(hitSide(hit.direction, hit.yaw ?? this.body.rotation.y)), age: 0 }
      this.stepper.snap()
    }
    const frames = duration >= 0.14 ? 4 : duration >= 0.1 ? 3 : critical || duration >= 0.06 ? 2 : 1
    if (accent !== undefined || !this.damageFlashFor) this.damageAccent = accent ?? 0xdd9651
    this.damageFlashFor = Math.max(this.damageFlashFor, frames / 60 + 0.1)
    this.damageFlashStrength = Math.max(this.damageFlashStrength, MathUtils.clamp(strength, 0.65, 1))
    this.outfit.express(strength > 0.9 ? 'shock' : 'squint', 0.35 + duration * 3)
    if (this.gestureFor > 0 || this.motion === 'plunge' || this.blendFor > 0) return
    this.gesture = 'impact'
    this.gestureFor = 0.21
    this.stepper.snap()
  }

  resetCombatPose() {
    this.body.invalidatePose()
    this.ink.reset()
    this.ragdoll?.dispose()
    this.ragdoll = undefined
    this.exit = this.reaction = this.acting = this.actingKey = undefined
    this.idleFor = this.droneSpin = 0
    this.shotAt = -Infinity
    this.footPlant.restore()
    this.wallReach.reset()
    this.outfit.unpose()
    if (this.posed) {
      this.head.quaternion.copy(this.headPose)
      this.spine.quaternion.copy(this.spinePose)
    }
    this.mixer.stopAllAction()
    this.boneLayer.restore()
    this.stepper.reset()
    this.smear.clear()
    this.multiples.idle()
    this.smearPending = false
    this.swingKey = this.mantleKey = -1
    this.motion = this.gesture = this.steppedMotion = undefined
    this.grounded = undefined
    this.motionSampled = false
    this.feltAcceleration.set(0, 0, 0)
    this.kicked = false
    this.gestureFor = this.blendFor = this.trailFor = this.yawOffset = this.hipYaw = this.slideIntro = 0
    this.contactHold.clear()
    this.swingMotion = 'slash'
    this.damageFlashFor = 0
    this.damageFlashStrength = 0
    for (const material of this.damageMaterials) material.damageFlash.value = 0
    for (const material of this.outfit.materials) material.damageFlash.value = 0
    this.outfit.resetFace()
    this.posed = false
    this.droneOrbit = 0
    this.dronePlaced = false
    this.held = false
    this.shotAge = Infinity
    this.shotSide = 1
    this.muzzleFlash.visible = false
    this.droneBounce = this.droneBounceVelocity = 0
    this.compression = this.verticalSpeed = this.impactRecoil = 0
    this.dashFor = 0
    this.lean.position.set(0, 0, 0)
    this.lean.rotation.set(0, 0, 0, 'YXZ')
    this.lean.scale.setScalar(1)
    this.bladeCharge.root.visible = false
    this.trail.idle()
    this.boostTrail?.clear()
  }

  get ragdollPosition() { return this.exit ? this.body.position : this.ragdoll?.position }

  /** The world-space breech stays near the gunbot when the ADS gun moves to the camera. */
  casingOrigin(target: Vector3) {
    if (!this.dronePlaced || !this.drone.visible) return undefined
    return target.copy(forward).applyQuaternion(this.hipRotation).multiplyScalar(-0.28).add(this.hipPosition)
  }

  /** The muzzle, and the scale it is drawn at (below 1 when shown as the ADS viewmodel). */
  shotOrigin(target: Vector3) {
    if (!this.dronePlaced || !this.drone.visible) return undefined
    this.drone.updateMatrixWorld()
    return { point: this.gun.getWorldPosition(target), scale: this.drone.scale.x }
  }

  /**
   * Called after the camera has moved this frame. Blends the gunbot from its
   * world pose to a pose fixed in camera space, so the sights cannot lag,
   * bob or swing in front of the view however the body moves.
   */
  holdInView(camera: Camera, ads: number) {
    const t = MathUtils.smoothstep(ads, 0, 1)
    if (!this.held || !this.weapon || !this.drone.visible || t <= 0) return
    camera.updateMatrixWorld()
    const scale = MathUtils.lerp(1, viewmodel.scale, t)
    this.sightPosition.copy(viewmodel.rear)
    this.sightPosition.z -= weaponLength(this.weapon) * viewmodel.scale
    this.sightPosition.applyMatrix4(camera.matrixWorld)
    this.drone.position.lerp(this.sightPosition, t)
    this.drone.quaternion.slerpQuaternions(this.hipRotation, camera.quaternion, t)
    this.drone.scale.setScalar(scale)
    // The robot itself steps aside; only its gun is raised to the eye. The
    // sniper's scope overlay replaces the gun entirely.
    this.droneModel.visible = t < 0.5
    this.tool.visible = !(this.weapon === 'sniper' && t > 0.5)
  }

  tacticalWeapon(direction: Vec3, ready: boolean) {
    this.sheath.visible = this.blade.visible = false
    this.shadow.visible = false
    this.droneModel.visible = this.magnet.visible = false
    if (!ready || !this.held || !this.weapon) {
      this.drone.visible = false
      return
    }
    this.pilot.getObjectByName('hand_r')!.getWorldPosition(this.drone.position)
    this.drone.position.addScaledVector(direction, .16)
    this.drone.quaternion.setFromUnitVectors(forward, this.aim.copy(direction))
    this.drone.scale.setScalar(.63)
  }

  private startRagdoll(velocity: Vec3) {
    // Leaving the mixer untouched preserves all sampled bones, including the
    // ones the ragdoll does not drive. The dead update path never advances it.
    this.ragdoll = new Ragdoll(this.pilot, this.ragdollWorld, velocity)
    this.outfit.knockout()
    this.smear.clear()
    this.multiples.idle()
    this.smearPending = false
    this.drone.visible = this.shadow.visible = this.blade.visible = this.sheath.visible = false
    this.bladeCharge.root.visible = false
    this.nozzles.forEach(nozzle => { nozzle.visible = false })
    this.rig.idle()
    this.trail.idle()
    this.boostTrail?.clear()
  }

  update(...args: Parameters<Runner['animate']>) {
    this.animate(...args)
    this.outfit.update(args[4])
  }

  private animate(position: Vec3, pose: Pose, yaw: number, direction: Vec3, elapsed: number, alive: boolean,
    away: DroneAway | undefined, windup?: { age: number; heavy: boolean; duration?: number; fuelCharge?: number; airCharge?: number }, ground?: Vec3, aiming = false,
    groundAt?: (position: Vec3) => Vec3 | undefined, interrupt = false) {
    this.body.invalidatePose()
    if (this.exit) {
      const exit = this.exit
      if (exit.age >= ringOutFlight) {
        this.body.visible = false
        return
      }
      exit.age += elapsed
      const t = Math.min(1, exit.age / ringOutFlight)
      this.body.position.copy(exit.origin).addScaledVector(exit.travel, t * (0.62 + 0.38 * t))
      this.rotateAroundChest(t * Math.PI * 4, t * Math.PI * 2, pose.height)
      this.lean.scale.setScalar(1 - 0.7 * t)
      this.body.updatePose()
      if (t === 1) {
        this.body.visible = false
        exit.twinkle(this.body.position.clone())
      }
      return
    }
    // Sample before advancing so even a slow frame shows the white silhouette.
    if (this.damageFlashStrength) {
      const white = this.damageFlashFor > 0.100001
      const flash = white ? 1 : this.damageFlashStrength * 0.62 * MathUtils.smoothstep(this.damageFlashFor, 0, 0.1)
      for (const materials of [this.damageMaterials, this.outfit.materials]) {
        for (const material of materials) {
          material.damageTint.value.setHex(white ? 0xffffff : this.damageAccent)
          material.damageFlash.value = flash
        }
      }
      if (!this.damageFlashFor) this.damageFlashStrength = 0
      this.damageFlashFor = Math.max(0, this.damageFlashFor - elapsed)
    }
    if (alive && this.ragdoll) this.resetCombatPose()
    if (this.ragdoll) {
      this.ragdoll.update()
      return
    }
    const { grounded, sliding, velocity, boost, height, wall, wallKick } = pose
    // A guided lunge borrows the dash-strike clip and faces its line of travel.
    const lunging = alive && Boolean(pose.lunge)
    const plunging = pose.plunging || lunging
    if (lunging) yaw = Math.atan2(-pose.lunge!.direction.x, -pose.lunge!.direction.z)
    // A mantle faces the ledge it climbs, whatever the camera does.
    const mantling = alive && !lunging && pose.mantle ? mantleAt(pose.mantle.progress) : undefined
    if (mantling !== undefined) yaw = Math.atan2(-pose.mantle!.direction.x, -pose.mantle!.direction.z)
    const mantleKey = mantling === undefined ? undefined : mantlePoses[mantling]
    const guardStance = alive && Boolean(pose.guarding) && !lunging
    // A missed parry holds the chest-hit reaction open; a knockdown drops into the crouched landing.
    const exposedStance = alive && Boolean(pose.exposed) && !lunging
    const downed = alive && Boolean(pose.knockedDown)
    const contact = this.contactHold.advance(elapsed)
    this.body.position.copy(position)
    if (!alive && this.posed && !contact.held) {
      this.startRagdoll(velocity)
      return
    }
    const crouching = height < pilotMovement.standingHeight - 0.01
    const landed = grounded && this.grounded === false
    this.time += elapsed
    this.jetClock.value = this.time
    const poseElapsed = contact.elapsed
    this.blendFor = Math.max(0, this.blendFor - poseElapsed)
    this.gestureFor = Math.max(0, this.gestureFor - poseElapsed)
    this.trailFor = Math.max(0, this.trailFor - elapsed)
    const boosting = boost.x !== 0 || boost.y !== 0 || boost.z !== 0
    const dashing = this.dashFor > 0
    this.dashFor = Math.max(0, this.dashFor - elapsed)
    const thrust = dashing ? this.dashDirection : boost
    const speed = Math.hypot(velocity.x, velocity.z)
    const standingStill = alive && grounded && !crouching && !sliding && !aiming && !windup && !plunging
      && !boosting && !dashing && !guardStance && !exposedStance && !downed && !pose.staggered && !pose.recovering
      && !away && !interrupt && speed < 0.5 && !this.gestureFor && !this.reaction
    if (!standingStill) this.stopActing()
    else if (!this.acting) {
      this.idleFor += poseElapsed
      if (this.idleFor >= this.nextFidget) {
        this.startActing(fidgets[Math.floor(Math.random() * fidgets.length)])
        this.nextFidget = 2 + Math.random() * 2
        this.idleFor = 0
      }
    }
    // Read changing velocity rather than camera direction: lean into turns and brace against braking.
    if (this.motionSampled && elapsed > 0) {
      const response = 1 - Math.exp(-12 * elapsed)
      this.feltAcceleration.lerp(this.motionDelta.set(
        MathUtils.clamp((velocity.x - this.previousVelocity.x) / elapsed, -70, 70),
        MathUtils.clamp((velocity.y - this.previousVelocity.y) / elapsed, -70, 70),
        MathUtils.clamp((velocity.z - this.previousVelocity.z) / elapsed, -70, 70)), response)
    }
    this.previousVelocity.copy(velocity)
    this.motionSampled = true
    const braking = boosting && !grounded && !dashing && speed > 3
      ? MathUtils.smoothstep(-(boost.x * velocity.x + boost.z * velocity.z) / speed, 0.18, 0.8) : 0
    const forceForward = -this.feltAcceleration.x * Math.sin(yaw) - this.feltAcceleration.z * Math.cos(yaw)
    const forceSide = this.feltAcceleration.x * Math.cos(yaw) - this.feltAcceleration.z * Math.sin(yaw)
    const jetLoad = MathUtils.clamp(Math.hypot(this.feltAcceleration.x,
      this.feltAcceleration.y + pilotMovement.gravity, this.feltAcceleration.z) / pilotMovement.rocket.acceleration, 0.3, 1.4)
    this.facing.set(-Math.sin(yaw), 0, -Math.cos(yaw))
    this.localVelocity.copy(velocity).applyAxisAngle(up, -yaw)
    if (!this.posed || !contact.held || contact.sample && contact.sample !== 'current') {
      const running = grounded && speed > 0.48 && !boosting
      const reverse = this.localVelocity.z > 0.18
      const strafe = Math.atan2(this.localVelocity.x, Math.abs(this.localVelocity.z) + 0.25)
      const travelTurn = running ? strafe * (reverse ? 0.57 : -0.68) : 0
      const contactMotion = contact.sample === 'heavy' ? 'heavy'
        : contact.sample === 'light' ? this.swingMotion === 'heavy' ? 'slash' : this.swingMotion
          : contact.sample === 'reaction' ? 'impact' : undefined
      if (contactMotion) {
        this.gesture = contactMotion
        this.gestureFor = swordPose(contactMotion)?.duration ?? 0.23
      }
      const preparing = alive && !plunging && this.gestureFor === 0 ? windup : undefined
      const heavyCharge = preparing?.heavy && preparing.age >= swordTuning.heavyCue
      // The commit is a visible flare: the charge snaps hot the instant the strike can no longer be feinted.
      const committed = Boolean(heavyCharge && preparing && preparing.age >= swordTuning.heavyCommit)
      if (committed && !this.committed) this.commitFlash = 0.2
      this.committed = committed
      this.commitFlash = Math.max(0, this.commitFlash - elapsed)
      if (landed && this.verticalSpeed < -2.8) this.compression = Math.min(0.28, -this.verticalSpeed * 0.012)
      this.verticalSpeed = velocity.y
      this.compression = MathUtils.damp(this.compression, 0, 13, poseElapsed)
      this.impactRecoil = MathUtils.damp(this.impactRecoil, 0, 18, poseElapsed)
      this.lean.position.y = grounded ? -this.compression - (downed ? 0.28 : 0) : 0
      const squash = grounded ? Math.min(0.095, this.compression * 0.36) : 0
      const stretch = !grounded && (dashing || wallKick || pose.tether) ? 0.055 : 0
      this.lean.scale.set(1 + squash * 0.58 - stretch * 0.38, 1 - squash + stretch, 1 + squash * 0.58 - stretch * 0.38)
      // Slides enter with the authored drop, then hold the loop. Anything else resets the intro.
      if (!grounded || !sliding) this.slideIntro = 0
      else if (this.motion !== 'slide' && this.motion !== 'slideStart') this.slideIntro = slideIntroSeconds
      else this.slideIntro = Math.max(0, this.slideIntro - poseElapsed)
      const slideMotion: Motion = this.slideIntro > 0 ? 'slideStart' : 'slide'
      // A wall jump replays the jump start once. Clients without physics read the cue from the snapshot.
      const pushingOff = Boolean(wallKick) && !this.kicked
      this.kicked = Boolean(wallKick)
      const acting = this.reaction ?? this.acting
      const motion: Motion = acting?.pose.clip ?? contactMotion ?? (plunging ? 'plunge' : mantleKey ? mantleKey.clip
        : this.gestureFor && this.gesture ? this.gesture
          : preparing ? heavyCharge ? 'heavy' : this.side ? 'slashAlt' : 'slash'
            : downed ? 'crouch' : exposedStance ? 'impact'
            : guardStance ? 'slashAlt'
            : wall?.running ? 'run' : grounded ? sliding ? slideMotion : crouching ? 'crouch'
              : landed || this.motion === 'land' && this.blendFor > 0 ? 'land' : running ? 'run' : 'idle'
              : pushingOff ? 'jump' : crouching || dashing || braking > 0.45 || boosting && speed > 23 || pose.tether && speed > 10
                ? 'tuck' : this.grounded && velocity.y > 0 || this.motion === 'jump' && this.blendFor > 0 ? 'jump' : 'air')
      const sword = swordPose(motion)
      const braceInAir = alive && !grounded && !dashing && !mantleKey && (wall?.running || motion === 'air' || motion === 'jump')
      const braceWall = braceInAir && !wallKick ? wall : undefined
      let wallLean = 0
      if (braceWall) {
        this.wallWorld.set(-braceWall.normal.x, 0, -braceWall.normal.z)
        this.wallDistance = pilotMovement.radius + braceWall.gap
        this.wallLocal.copy(this.wallWorld).applyAxisAngle(up, -yaw)
        wallLean = (1 - MathUtils.smoothstep(braceWall.gap, 0.12, 0.35))
          * MathUtils.smoothstep(this.wallWorld.dot(this.facing), -0.55, -0.1)
      }
      if (plunging && this.motion !== 'plunge') this.trailFor = 0.22
      const targetRate = MathUtils.clamp(speed / (4.9), 0.42, 1.65) * (reverse ? -1 : 1)
      this.strideRate = MathUtils.damp(this.strideRate, targetRate, 15, poseElapsed)
      this.play(motion, Boolean(contactMotion) || Boolean(acting) !== Boolean(this.actingKey) || pushingOff && motion === 'jump' && this.motion === 'jump')
      this.grounded = grounded
      this.yawOffset = MathUtils.damp(this.yawOffset, motion === 'run' ? travelTurn : 0, 12, poseElapsed)
      this.hipYaw = MathUtils.damp(this.hipYaw, motion === 'run' ? -travelTurn * 0.55 : 0, 12, poseElapsed)
      this.body.rotation.y = yaw + this.yawOffset
      const localThrustZ = -thrust.x * Math.sin(yaw) - thrust.z * Math.cos(yaw)
      const airPitch = !grounded ? MathUtils.clamp(-velocity.y * 0.014 - localThrustZ * 0.14 - forceForward * 0.004, -0.24, 0.27) : 0
      const airLean = MathUtils.lerp(airPitch - braking * 0.17 + MathUtils.clamp(this.localVelocity.z * 0.006, -0.055, 0.055),
        -this.wallLocal.z * 0.035, wallLean)
      const leanLimit = boosting ? 0.42 : sliding ? 0.32 : 0.20
      const strafeLean = MathUtils.clamp(-this.localVelocity.x * 0.008 - forceSide * 0.009, -leanLimit, leanLimit)
      this.lean.position.set(0, 0, 0)
      this.lean.rotation.x = MathUtils.damp(this.lean.rotation.x, alive
        ? plunging ? -0.31 : mantleKey ? mantleLean[mantleKey.clip] : !grounded ? airLean
          : MathUtils.clamp(this.localVelocity.z * 0.014, -0.13, 0.13) : 0, 9, poseElapsed)
      this.lean.rotation.z = MathUtils.damp(this.lean.rotation.z,
        alive ? MathUtils.lerp(strafeLean, this.wallLocal.x * (wall?.running ? 0.48 : 0.035), wallLean) : 0, 10, poseElapsed)

      // Procedural aim is applied after mixer sampling and removed before it samples again.
      const aimPitch = alive && !plunging && !sword ? Math.asin(direction.y) : 0
      const chargeProgress = heavyCharge && preparing
        ? MathUtils.clamp((preparing.age - swordTuning.heavyCue) / (swordTuning.heavyWindup - swordTuning.heavyCue), 0, 1)
        : 0
      if (contactMotion === 'impact' || motion === 'impact' && exposedStance) {
        const action = this.actions.get(motion)!
        action.time = action.getClip().duration * impactFeedback.reactionPose
        action.paused = !contactMotion
      }
      const actingKey = acting && poseAt(acting.pose, acting.age).key
      if (actingKey) {
        const action = this.actions.get(motion)!
        action.paused = true
        action.time = actingKey.at
      }
      if (actingKey !== this.actingKey) this.stepper.snap()
      this.actingKey = actingKey
      let swingKey: PoseKey | undefined
      if (sword) {
        const action = this.actions.get(motion)!
        action.paused = true
        if (contactMotion) action.time = sword.contact
        else if (guardStance && !preparing && !this.gestureFor) {
          // Guard: the blade held across the body, partway into a backhand load.
          action.time = sword.load * 0.55
        } else if (preparing) {
          action.time = heavyCharge ? MathUtils.lerp(0.15, sword.load, MathUtils.smoothstep(chargeProgress, 0, 0.88))
            : sword.load * MathUtils.smoothstep(preparing.age, 0, preparing.duration ?? swordTuning.lightWindup)
        } else {
          // The follow-through is a pose list: each key snaps in and holds, with no in-betweens.
          const { key, index } = poseAt(swingPoses[motion as Swing], sword.duration - this.gestureFor)
          action.time = key.at
          swingKey = key
          if (index !== this.swingKey) this.stepper.snap()
          this.swingKey = index
        }
      }
      if (mantleKey) {
        const action = this.actions.get(motion)!
        action.paused = true
        action.time = mantleKey.at
        if (mantling !== this.mantleKey) this.stepper.snap()
      }
      this.mantleKey = mantling ?? -1
      if (!swingKey) this.swingKey = -1
      // A held contact pose or a new attack shows at once. A locomotion change waits at least one frame on ones,
      // so ground contact flickering on rough terrain can't push the skeleton back to the display rate.
      if (contactMotion || motion !== this.steppedMotion && (sword || motion === 'plunge' || motion === 'impact')) this.stepper.snap()
      else if (motion !== this.steppedMotion) this.stepper.nudge()
      const cadence = pose.tactical && !actingKey && !swingKey ? 1 / 30 : swingKey || mantleKey || actingKey ? Infinity
        : motion === 'idle' || motion === 'crouch' ? poseCadence.idle : poseCadence.move
      const step = this.stepper.advance(poseElapsed, cadence)
      if (step !== undefined) {
        this.steppedMotion = motion
        this.freshPose = true
        // Sword cuts smear the arms; locomotion and reactions step clean.
        this.smearLimbs = sword || motion === 'plunge' ? smearArms : undefined
        // The skeleton still holds the pose last drawn: remember it, to smear across the jump.
        this.smearPending = this.posed && alive && Boolean(this.smearLimbs)
        if (this.smearPending) {
          this.smear.capture()
          this.bladeWasDrawn = this.blade.visible
          if (this.bladeWasDrawn) this.multiples.capture(this.blade)
        }
        if (this.posed) {
          this.head.quaternion.copy(this.headPose)
          this.spine.quaternion.copy(this.spinePose)
        }
        this.boneLayer.restore()
        this.footPlant.restore()
        this.wallReach.restore()
        this.outfit.unpose()
        this.mixer.update(step)
        this.poise = MathUtils.damp(this.poise, motion === 'idle' && alive ? 1 : 0, 5, step)
        this.outfit.pose(this.poise)
        this.headPose.copy(this.head.quaternion)
        this.spinePose.copy(this.spine.quaternion)
        this.posed = true
        this.head.rotateX(MathUtils.clamp(aimPitch * 0.35, -0.28, 0.25))
        this.spine.rotateY(this.hipYaw)
        if (!sword) this.spine.rotateX(this.impactRecoil)
        if (alive && groundAt && grounded && speed < 2.5 && !sword) {
          this.footPlant.apply(groundAt, position.y, 0.32, (this.compression),
            1 - MathUtils.smoothstep(speed, 0.9, 2.5))
        }
        if (mantleKey && pose.mantle?.grip) this.wallReach.grip(pose.mantle.grip, this.facing)
        else if (pose.tactical?.reach && alive && grounded) {
          const extension = .22 + .32 * pose.tactical.reach
          this.wallReach.grip({
            x: position.x + this.facing.x * extension,
            y: position.y + height * (.74 - .18 * pose.tactical.reach),
            z: position.z + this.facing.z * extension,
          }, this.facing)
        }
        else if (braceInAir) this.wallReach.apply(step, Boolean(braceWall), this.body.position,
          this.wallWorld, this.wallDistance, 1, this.facing)
        else this.wallReach.reset()
        this.boneLayer.apply(actingKey?.bones ?? swingKey?.bones ?? (pose.mantle?.grip ? undefined : mantleKey?.bones))
        if (pose.tactical && motion === 'crouch' && running && !actingKey) {
          const swing = Math.sin(pose.tactical.stride) * Math.min(1, speed) * .31
          this.boneLayer.apply({
            thigh_l: [0, 0, swing], thigh_r: [0, 0, -swing],
            calf_l: [0, 0, -Math.max(0, swing)], calf_r: [0, 0, Math.min(0, swing)],
          })
        }
        this.blade.visible = Boolean(sword) || motion === 'plunge'
      }
      if (heavyCharge) {
        this.bladeCharge.update(this.time, Math.min(1.6, chargeProgress + (committed ? 0.25 : 0) + (preparing?.fuelCharge ?? 0) + (preparing?.airCharge ?? 0) * 0.55 + this.commitFlash * 4), committed)
      }
      else this.bladeCharge.root.visible = false
      this.sheath.visible = !this.blade.visible
      this.sheath.position.y = Math.sin(this.time * 2.4) * 0.012
    }
    if (this.acting) {
      this.acting.age += poseElapsed
      if (this.acting.age >= poseListDuration(this.acting.pose)) this.stopActing()
    }
    if (this.reaction) {
      this.reaction.age += poseElapsed
      if (this.reaction.age >= poseListDuration(this.reaction.pose)) this.reaction = undefined
    }
    if (!alive && !contact.held) {
      this.startRagdoll(velocity)
      return
    }
    this.body.updatePose()
    const fresh = this.freshPose
    this.freshPose = false
    if (this.smearPending) {
      this.smearPending = false
      this.smear.measure(this.smearLimbs!)
      if (this.bladeWasDrawn && this.blade.visible) this.multiples.show(this.blade)
    }
    this.smear.update(elapsed)
    this.multiples.update(elapsed)
    if (this.trailFor > 0) {
      this.trail.sample(this.blade, 0.93, this.trailFor, fresh || !this.trail.started)
    } else this.trail.idle()
    this.rig.update(elapsed, { grounded, velocity, boosting, tether: alive ? pose.tether : undefined })
    for (const [index, nozzle] of this.nozzles.entries()) {
      nozzle.visible = boosting || dashing && !this.rig.burstExhaust
      if (!nozzle.visible) continue
      this.feet[index].localToWorld(nozzle.position.set(0, 0.075, 0))
      this.exhaust.copy(thrust).normalize()
      nozzle.quaternion.setFromUnitVectors(up, this.exhaust)
      const length = dashing ? this.dashStrength * (0.34 + this.dashFor * 4) : (0.22 + jetLoad * 0.35 + 0.08 * Math.sin(this.time * 70 + index * 2.5)) * (1 - braking * 0.45)
      const width = dashing ? 0.052 * this.dashStrength : 0.043 + braking * 0.033
      nozzle.scale.set(width, length, width)
    }
    this.boostTrail?.update(this.body.position, thrust, boosting || dashing, elapsed, ground)

    this.shadow.visible = Boolean(ground && position.y - ground.y < 3)
    if (ground && this.shadow.visible) {
      this.shadow.position.set(position.x, ground.y + 0.036, position.z)
      this.shadow.material.opacity = Math.max(0.025, 0.40 - Math.max(0, position.y - ground.y) * 0.11)
    }

    this.drone.visible = this.companion
    this.magnet.visible = away?.phase === 'deployed' && away.ability === 'magnet'
    this.held = false
    this.drone.scale.setScalar(1)
    const motion = gunMotion[this.firingWeapon]
    const flash = Math.max(0, 1 - this.shotAge / motion.flash)
    // The gun kicks back, catches past its rest pose, then settles.
    const kick = 1 - MathUtils.smoothstep(this.shotAge, 0, motion.catchAt)
    const catchPhase = MathUtils.smoothstep(this.shotAge, motion.catchAt * 0.45, motion.settleAt)
    const recoil = kick - motion.overshoot * Math.sin(Math.PI * catchPhase)
    this.shotAge += elapsed
    this.muzzleFlash.visible = flash > 0 && !away
    if (this.muzzleFlash.visible) {
      const width = motion.width * (0.6 + flash * 0.4)
      this.muzzleFlash.scale.set(width, width, motion.length * flash)
      this.muzzleFlash.material.opacity = flash
    }
    if (!this.drone.visible) return
    this.droneMixer.update(elapsed)
    if (away) {
      // The simulated drone is out: follow its position and leave the gun behind.
      this.tool.visible = false
      // These forms carry their own silhouettes. Show the gunbot again on the trip home.
      const performing = away.phase === 'deployed' ? away.ability : undefined
      this.droneModel.visible = performing !== 'wheel' && performing !== 'goose' && performing !== 'railgun'
      this.droneModel.scale.setScalar(performing === 'boombox' ? 0.45 : 0.37)
      this.barrel.set(away.position.x, away.position.y, away.position.z)
      if (!this.dronePlaced || this.drone.position.distanceToSquared(this.barrel) > 64) this.drone.position.copy(this.barrel)
      else this.drone.position.lerp(this.barrel, 1 - Math.exp(-elapsed * 30))
      this.dronePlaced = true
      this.aim.set(away.facing.x, away.facing.y, away.facing.z)
      if (this.aim.lengthSq() > 1e-6) this.targetRotation.setFromUnitVectors(forward, this.aim.normalize())
      this.drone.quaternion.slerp(this.targetRotation, 1 - Math.exp(-elapsed * 14))
      const sway = away.phase === 'rebooting' ? 0.07 : 0.03
      this.droneModel.position.y = 0.16 + Math.sin(this.time * (away.phase === 'rebooting' ? 11 : 4.1)) * sway
      if (this.magnet.visible) {
        this.magnet.position.set(0, this.droneModel.position.y + 0.58, 0.34)
        this.magnet.rotation.set(-0.16, Math.sin(this.time * 4) * 0.24, -0.12 + Math.sin(this.time * 5.5) * 0.09)
      }
      this.droneModel.rotation.y = Math.PI
      this.droneSpin = 0
      this.droneModel.rotation.z = away.phase === 'rebooting' ? Math.sin(this.time * 7) * 0.5 : 0
      this.droneModel.rotation.x = 0
      this.hipPosition.copy(this.drone.position)
      this.hipRotation.copy(this.drone.quaternion)
      return
    }
    this.held = true
    this.droneModel.visible = true
    this.tool.visible = true
    this.droneOrbit += elapsed * (1.15 + Math.min(speed * 0.2, 1.15) + (boosting ? 0.7 : 0))
    const orbitSin = Math.sin(this.droneOrbit)
    const orbitCos = Math.cos(this.droneOrbit)
    const orbitScale = 1 - Number(aiming) * 0.86
    const radiusX = (1.06 + Math.sin(this.droneOrbit * 1.7) * 0.16 + Math.min(speed * 0.035, 0.22)
      + (boosting ? 0.12 : 0)) * orbitScale
    const radiusZ = (0.95 + Math.cos(this.droneOrbit * 1.3) * 0.12) * orbitScale
    this.barrel.set(position.x, position.y + height * 0.68, position.z)
    this.aim.set(-this.facing.z, 0, this.facing.x)
    const sideSway = MathUtils.clamp(-this.localVelocity.x * 0.06, -0.38, 0.38) * (1 - Number(aiming) * 0.9)
    const forwardLag = MathUtils.clamp(this.localVelocity.z * 0.06, -0.42, 0.42) * (1 - Number(aiming) * 0.9)
    this.barrel.addScaledVector(this.aim, orbitCos * radiusX + sideSway)
    this.barrel.addScaledVector(this.facing, orbitSin * radiusZ + forwardLag)
    this.barrel.y += Math.sin(this.droneOrbit * 2.1) * 0.2 + Math.sin(this.time * 3.7) * 0.08
      + MathUtils.clamp(velocity.y * 0.025, -0.13, 0.16)
    if (landed) this.droneBounceVelocity = -1.7
    this.droneBounceVelocity += (-this.droneBounce * 46 - this.droneBounceVelocity * 12) * elapsed
    this.droneBounce += this.droneBounceVelocity * elapsed
    this.barrel.y += this.droneBounce
    // Cartoon squash and stretch: the gunbot elongates as it springs and flattens as it lands.
    const stretch = MathUtils.clamp(this.droneBounceVelocity * 0.09, -0.22, 0.22)
    this.droneModel.scale.set(0.37 * (1 - stretch * 0.5), 0.37 * (1 + stretch), 0.37 * (1 - stretch * 0.5))
    this.aim.copy(direction)
    this.targetRotation.setFromUnitVectors(forward, this.aim)
    this.targetRotation.multiply(this.droneBank.setFromAxisAngle(forward,
      MathUtils.clamp(-this.localVelocity.x * 0.025 + orbitCos * 0.12, -0.24, 0.24)))
    if (!this.dronePlaced) {
      this.hipPosition.copy(this.barrel)
      this.hipRotation.copy(this.targetRotation)
      this.dronePlaced = true
    } else {
      this.hipPosition.x = MathUtils.damp(this.hipPosition.x, this.barrel.x, 8.5, elapsed)
      this.hipPosition.y = MathUtils.damp(this.hipPosition.y, this.barrel.y, 8.5, elapsed)
      this.hipPosition.z = MathUtils.damp(this.hipPosition.z, this.barrel.z, 8.5, elapsed)
    }
    this.hipRotation.slerp(this.targetRotation, kick > 0.25 ? 1 : 1 - Math.exp(-elapsed * 34))
    const travel = recoil * motion.kick
    this.drone.position.copy(this.hipPosition).addScaledVector(this.aim, -travel * 0.76)
    this.drone.quaternion.copy(this.hipRotation)
    this.droneModel.position.y = 0.16 + Math.sin(this.time * 4.1) * 0.028
    this.droneModel.position.z = 0.2 + travel * 0.25
    this.gun.position.z = travel
    this.gun.rotation.set(recoil * motion.pitch * 0.36, 0, recoil * motion.roll * this.shotSide)
    const squash = Math.max(0, travel) * (1 - flash) * 0.52
    this.tool.scale.set(1 + squash * 0.5, 1 + squash * 0.5, 1 + flash * 0.3 - squash)
    this.droneModel.rotation.x = recoil * motion.pitch
    this.droneModel.rotation.z = recoil * motion.roll * this.shotSide
    this.droneModel.rotation.y = Math.PI + Math.PI * 2 * MathUtils.smoothstep(1 - this.droneSpin / 0.48, 0, 1)
    this.droneSpin = Math.max(0, this.droneSpin - elapsed)
  }

  private play(motion: Motion, snap: boolean) {
    const action = this.actions.get(motion)!
    if (snap || motion !== this.motion) {
      const previous = this.motion && this.actions.get(this.motion)
      const fade = motion === 'impact' || swordPose(motion) ? 0.055 : 0.12
      // Cancel stale fades before starting the next transition. Keep the
      // explicit fade pair here: crossFadeFrom uses a warp curve that can
      // leave this rig's heavily keyed pelvis/spine tracks underweighted.
      for (const candidate of this.actions.values()) {
        candidate.stopFading()
        if (candidate !== action && (snap || candidate !== previous)) candidate.stop()
      }
      action.reset().setEffectiveWeight(1).play()
      if (motion === 'crouch') {
        action.time = groundedPoseTime[motion]
        action.paused = true
      }
      if (!snap && previous && previous !== action) {
        previous.fadeOut(fade)
        action.fadeIn(fade)
      } else {
        action.setEffectiveWeight(1)
      }
      if (motion === 'jump' || motion === 'land') this.blendFor = motion === 'jump' ? 0.22 : 0.21
      this.motion = motion
    }
    const duration = action.getClip().duration
    if (motion === 'run') action.setEffectiveTimeScale(this.strideRate)
    else if (motion === 'plunge') action.setEffectiveTimeScale(duration / 0.42)
    else if (motion === 'impact') action.setEffectiveTimeScale(duration / 0.23)
    else if (motion === 'slideStart') action.setEffectiveTimeScale(duration / slideIntroSeconds)
    else if (motion === 'jump' || motion === 'land') action.setEffectiveTimeScale(duration / 0.22)
  }

  /** Shows the rig on the pilot's back, or none. */
  setRig(rig: Rig | undefined) { this.rig.set(rig) }
  prepareRigPickup(rig: Rig) { this.rig.preparePickup(rig) }
  get currentRig() { return this.rig.current }
  rigMountPosition(target: Vector3) { return this.rig.mountPosition(target) }

  /**
   * Shows the patches carried as tiles on the harness: one per patch, red for a down-patch. A big pile glows. Edge
   * grows the blade to its reach, and Weight grows the body, so a build reads from across the map.
   */
  setPatches(patches: PatchCounts | undefined) {
    this.blade.scale.setScalar(headline('edge', patchPower(patches?.edge ?? 0)))
    this.body.scale.setScalar(Math.max(0.85, 1 + patchPower(patches?.weight ?? 0) * patchEffects.weight.body))
    const colors: number[] = []
    for (const id of patchIds) {
      const count = patches?.[id] ?? 0
      for (let index = 0; index < Math.abs(count); index++) colors.push(count < 0 ? downPatchColor : pilotPatches[id].color)
    }
    this.outfit.wearPatches(colors, Boolean(patches) && spillable(patches!) >= patchGlowAt)
  }

  carryCase(prop: Object3D) {
    const { anatomy } = this.outfit
    anatomy.frame('hand_r', anatomy.bindPosition('hand_r')).add(prop)
  }

  hideBody() {
    this.body.visible = this.shadow.visible = false
    this.blade.visible = this.sheath.visible = false
  }

  hideEquipment() { this.sheath.visible = this.blade.visible = this.drone.visible = false }

  visible(value: boolean) {
    this.body.visible = value
    if (value) return
    this.rig.idle()
    this.drone.visible = this.shadow.visible = false
    this.nozzles.forEach(nozzle => { nozzle.visible = false })
    this.trail.idle()
    this.boostTrail?.clear()
  }

  dispose() {
    this.ink.dispose()
    this.ragdoll?.dispose()
    this.ragdoll = undefined
    this.rig.dispose()
    this.outfit.dispose()
    this.mixer.uncacheRoot(this.pilot)
    this.droneMixer.uncacheRoot(this.droneModel)
    this.trail.dispose()
    this.multiples.dispose()
    this.bladeCharge.dispose()
    this.boostTrail?.dispose()
    for (const root of [this.body, this.drone]) {
      root.traverse(node => { if ((node as SkinnedMesh).isSkinnedMesh) (node as SkinnedMesh).skeleton.dispose() })
      root.removeFromParent()
    }
    this.shadow.removeFromParent()
    this.shadow.material.dispose()
    this.nozzles.forEach(nozzle => nozzle.removeFromParent())
    this.jetMaterial.dispose()
  }
}
