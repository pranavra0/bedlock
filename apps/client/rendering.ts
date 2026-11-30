import {
  AnimationMixer, Box3, BufferAttribute, BufferGeometry, CircleGeometry, ConeGeometry, DataTexture, DoubleSide, Group,
  IcosahedronGeometry, LoopOnce, MathUtils, Mesh, MeshBasicMaterial, MeshToonMaterial, NearestFilter, Quaternion, Vector3,
  type AnimationAction, type Object3D, type Scene, type SkinnedMesh,
} from 'three'
import type { PilotWeapon } from '../../packages/content/weapons/pilot'
import type { Vec3 } from '../../packages/shared/movement/math'
import { animationClips, model, weaponModel } from './assets/models'

const names = {
  idle: 'Idle_Loop', run: 'Jog_Fwd_Loop', jump: 'Jump_Start', fall: 'Jump_Loop', land: 'Jump_Land',
  boost: 'NinjaJump_Idle_Loop', slash: 'Sword_Regular_A', slashAlt: 'Sword_Attack', plunge: 'Sword_Dash',
  impact: 'Hit_Chest', death: 'Death01',
}
type Motion = keyof typeof names

const oneShots = new Set<Motion>(['jump', 'land', 'slash', 'slashAlt', 'plunge', 'impact', 'death'])
const up = new Vector3(0, 1, 0)
const forward = new Vector3(0, 0, -1)
const contactShape = new CircleGeometry(0.49, 20)
contactShape.rotateX(-Math.PI / 2)
const flameShape = new ConeGeometry(1, 1, 8)
flameShape.translate(0, -0.5, 0)
const smokeShape = new IcosahedronGeometry(1, 1)
const smokeVertices = smokeShape.attributes.position
for (let index = 0; index < smokeVertices.count; index++) {
  const x = smokeVertices.getX(index)
  const y = smokeVertices.getY(index)
  const z = smokeVertices.getZ(index)
  const distortion = 1 + Math.sin(x * 7 + y * 4) * 0.14 + Math.cos(z * 6 + y * 3) * 0.12
  smokeVertices.setXYZ(index, x * distortion, y * distortion, z * distortion)
}
smokeVertices.needsUpdate = true
smokeShape.computeBoundingSphere()
const smokeRamp = new DataTexture(new Uint8Array([
  110, 110, 110, 255, 215, 215, 215, 255, 255, 255, 255, 255,
]), 3, 1)
smokeRamp.magFilter = NearestFilter
smokeRamp.minFilter = NearestFilter
smokeRamp.needsUpdate = true
const smokeMaterial = new MeshToonMaterial({ color: 0xffffff, gradientMap: smokeRamp, emissive: 0xffffff,
  emissiveIntensity: 0.18, transparent: false, opacity: 1, depthWrite: true, toneMapped: false })
const shadowFalloff = new Uint8Array(32 * 32 * 4)
for (let index = 0; index < 32 * 32; index++) {
  const radius = Math.hypot((index % 32 - 15.5) / 15.5, (Math.floor(index / 32) - 15.5) / 15.5)
  shadowFalloff.set([255, 255, 255, Math.round(255 * (1 - MathUtils.smoothstep(radius, 0.25, 1)))], index * 4)
}
const shadowMap = new DataTexture(shadowFalloff, 32, 32)
shadowMap.needsUpdate = true

interface Pose {
  height: number
  velocity: Vec3
  grounded: boolean
  boost: Vec3
  plunging: boolean
}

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

  sample(grip: Object3D, length: number, remaining: number) {
    const pair = this.points.pop()!
    grip.localToWorld(pair[0].set(0, 0.17, 0))
    grip.localToWorld(pair[1].set(0, length, 0))
    this.points.unshift(pair)
    this.size = Math.min(this.size + 1, this.count)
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

interface SmokeCloud {
  group: Group
  material: MeshToonMaterial
  velocity: Vector3
  age: number
  life: number
  floorY: number
  active: boolean
}

class BoostCloudTrail {
  private readonly clouds: SmokeCloud[] = []
  private readonly backward = new Vector3()
  private readonly puffOffsets = [
    [0, 0, 0, 0.38], [0.34, 0.09, 0.12, 0.27], [-0.29, 0.12, -0.09, 0.3],
    [0.11, 0.23, -0.18, 0.22], [-0.15, -0.03, 0.3, 0.19], [0.06, -0.2, -0.29, 0.22],
  ] as const
  private untilNext = 0
  private sequence = 0

  constructor(private readonly scene: Scene) {
    for (let index = 0; index < 36; index++) {
      const group = new Group()
      const material = smokeMaterial.clone()
      for (const [x, y, z, size] of this.puffOffsets) {
        const puff = new Mesh(smokeShape, material)
        puff.position.set(x, y, z)
        puff.scale.set(size * MathUtils.randFloat(1, 1.4), size * MathUtils.randFloat(0.4, 0.7),
          size * MathUtils.randFloat(0.85, 1.2))
        puff.rotation.set(MathUtils.randFloat(-0.4, 0.4), Math.random() * Math.PI * 2,
          MathUtils.randFloat(-0.4, 0.4))
        group.add(puff)
      }
      group.visible = false
      scene.add(group)
      this.clouds.push({ group, material, velocity: new Vector3(), age: 0, life: 1, floorY: -Infinity, active: false })
    }
  }

  update(position: Vector3, boost: Vec3, boosting: boolean, elapsed: number, ground?: Vec3,
    groundAt?: (position: Vec3) => Vec3 | undefined) {
    if (boosting) {
      this.untilNext -= elapsed
      while (this.untilNext <= 0) {
        this.emit(position, boost, ground)
        this.untilNext += 0.09
      }
    } else this.untilNext = 0

    for (const cloud of this.clouds) {
      if (!cloud.active) continue
      cloud.age += elapsed
      const progress = Math.min(1, cloud.age / cloud.life)
      cloud.group.position.addScaledVector(cloud.velocity, elapsed)
      cloud.velocity.multiplyScalar(Math.exp(-elapsed * 2.3))
      const floor = groundAt?.(cloud.group.position)
      if (floor) cloud.floorY = floor.y
      const grow = MathUtils.smoothstep(progress, 0, 0.20)
      const dissipate = MathUtils.smoothstep(progress, 0.35, 1)
      const scale = (0.65 + grow * 0.50) * (1 - dissipate * 0.95)
      cloud.group.scale.setScalar(scale)
      cloud.group.position.y = Math.max(cloud.group.position.y, cloud.floorY + scale * 0.28)
      cloud.material.opacity = 1
      cloud.group.rotation.y += elapsed * 0.65
      for (const puff of cloud.group.children) puff.position.multiplyScalar(Math.exp(elapsed * 0.7))
      if (progress >= 1) {
        cloud.active = false
        cloud.group.visible = false
      }
    }
  }

  clear() {
    this.untilNext = 0
    for (const cloud of this.clouds) {
      cloud.active = false
      cloud.group.visible = false
    }
  }

  dispose() {
    this.clear()
    for (const cloud of this.clouds) {
      cloud.group.removeFromParent()
      cloud.material.dispose()
    }
  }

  private emit(position: Vector3, boost: Vec3, ground?: Vec3) {
    const cloud = this.clouds.find(candidate => !candidate.active)
    if (!cloud) return
    const turn = this.sequence++
    this.backward.set(-boost.x, -boost.y, -boost.z).normalize()
    cloud.group.position.copy(position).addScaledVector(this.backward, 0.34)
    cloud.group.position.x += MathUtils.randFloat(-0.15, 0.15)
    cloud.group.position.z += MathUtils.randFloat(-0.15, 0.15)
    cloud.group.scale.setScalar(0.65)
    cloud.group.rotation.set(0, turn * 2.39996, 0)
    cloud.group.children.forEach((puff, index) => {
      const [x, y, z, size] = this.puffOffsets[index]
      puff.position.set(x + MathUtils.randFloat(-0.08, 0.08), y + MathUtils.randFloat(-0.06, 0.06),
        z + MathUtils.randFloat(-0.08, 0.08))
      puff.scale.set(size * MathUtils.randFloat(1, 1.4), size * MathUtils.randFloat(0.4, 0.7),
        size * MathUtils.randFloat(0.85, 1.2))
      puff.rotation.set(MathUtils.randFloat(-0.4, 0.4), Math.random() * Math.PI * 2,
        MathUtils.randFloat(-0.4, 0.4))
    })
    cloud.age = 0
    cloud.life = MathUtils.randFloat(0.75, 1.25)
    cloud.floorY = ground?.y ?? -Infinity
    cloud.velocity.set(this.backward.x * 0.9, 0.18 + this.backward.y * 0.15, this.backward.z * 0.9)
    cloud.material.opacity = 1
    cloud.active = true
    cloud.group.visible = true
  }
}

export class Runner {
  private readonly body = new Group()
  private readonly lean = new Group()
  private readonly pilot = model('pilot', true)
  private readonly mixer = new AnimationMixer(this.pilot)
  private readonly actions = new Map<Motion, AnimationAction>()
  private readonly drone = new Group()
  private readonly droneModel = model('drone', true)
  private readonly droneMixer = new AnimationMixer(this.droneModel)
  private readonly gun = new Group()
  private readonly tool = new Group()
  private readonly blade = new Group()
  private readonly sheath = new Group()
  private readonly feet: Object3D[]
  private readonly head: Object3D
  private readonly spine: Object3D
  private readonly nozzles: Mesh<ConeGeometry, MeshBasicMaterial>[]
  private readonly shadow = new Mesh(contactShape, new MeshBasicMaterial({ color: 0x364650, transparent: true,
    map: shadowMap, opacity: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }))
  private readonly trail: BladeTrail
  private readonly boostTrail: BoostCloudTrail
  private readonly facing = new Vector3()
  private readonly exhaust = new Vector3()
  private readonly aim = new Vector3()
  private readonly barrel = new Vector3()
  private readonly localVelocity = new Vector3()
  private readonly targetRotation = new Quaternion()
  private readonly droneBank = new Quaternion()
  private readonly headPose = new Quaternion()
  private readonly spinePose = new Quaternion()
  private posed = false
  private motion?: Motion
  private gesture?: Motion
  private gestureFor = 0
  private trailFor = 0
  private recoil = 0
  private reloadPose = 0
  private time = 0
  private droneOrbit = 0
  private dronePlaced = false
  private droneBounce = 0
  private droneBounceVelocity = 0
  private grounded?: boolean
  private alive = true
  private side = false
  private yawOffset = 0
  private hipYaw = 0
  private blendFor = 0
  private strideRate = 1
  private weapon?: PilotWeapon
  private lastHeight = 0
  private readonly jetMaterial = new MeshBasicMaterial({ color: 0xffcb91, transparent: true, opacity: 0.8,
    depthWrite: false })

  constructor(scene: Scene, private readonly companion = true) {
    this.head = this.pilot.getObjectByName('Head')!
    this.spine = this.pilot.getObjectByName('spine_01')!
    this.feet = ['foot_l', 'foot_r'].map(name => this.pilot.getObjectByName(name)!)
    this.body.add(this.lean)
    this.lean.add(this.pilot)
    const hair = model('hair')
    hair.position.set(0, -0.023, -0.018)
    this.pilot.add(hair)
    this.head.attach(hair)
    // The source character faces +Z. Simulation yaw zero faces -Z.
    this.pilot.rotation.y = Math.PI
    const katana = model('katana')
    const bounds = new Box3().setFromObject(katana, true)
    const bladeScale = 1.08 / (bounds.max.y - bounds.min.y)
    katana.scale.multiplyScalar(bladeScale)
    katana.position.y -= (bounds.min.y + (bounds.max.y - bounds.min.y) * 0.13) * bladeScale
    this.blade.add(katana)
    this.sheath.add(katana.clone(true))
    this.sheath.position.set(0.19, 0.08, -0.12)
    this.sheath.rotation.set(-0.18, 0.12, 2.58)
    this.pilot.getObjectByName('spine_03')!.add(this.sheath)
    this.blade.position.y = 0.07
    this.blade.rotation.set(0.26, 0, -1.38)
    this.pilot.getObjectByName('hand_r')!.add(this.blade)
    this.blade.visible = false

    const clips = animationClips('pilot')
    for (const name of Object.keys(names) as Motion[]) {
      const clip = clips.find(clip => clip.name === names[name])!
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
    this.drone.add(this.droneModel, this.gun)
    this.gun.add(this.tool)
    if (companion) scene.add(this.drone)
    this.nozzles = this.feet.map(() => {
      const nozzle = new Mesh(flameShape, this.jetMaterial)
      nozzle.visible = false
      scene.add(nozzle)
      return nozzle
    })
    this.trail = new BladeTrail(scene)
    this.boostTrail = new BoostCloudTrail(scene)
    scene.add(this.shadow, this.body)
    this.setWeapon('rifle')
  }

  setWeapon(id: PilotWeapon) {
    if (this.weapon === id) return
    this.weapon = id
    this.tool.traverse(node => { if ((node as SkinnedMesh).isSkinnedMesh) (node as SkinnedMesh).skeleton.dispose() })
    this.tool.clear()
    this.tool.add(weaponModel(id))
  }

  fire() { this.recoil = 0.13 }

  melee(heavy: boolean) {
    if (heavy && this.motion === 'plunge') {
      this.trailFor = 0.12
      return
    }
    this.gesture = heavy ? 'plunge' : this.side ? 'slashAlt' : 'slash'
    this.side = !this.side
    this.gestureFor = heavy ? 0.38 : 0.44
    this.trailFor = this.gestureFor * 0.79
  }

  hurt() {
    if (!this.alive || this.gestureFor > 0 || this.motion === 'plunge' || this.blendFor > 0) return
    this.gesture = 'impact'
    this.gestureFor = 0.21
  }

  resetCombatPose() {
    this.mixer.stopAllAction()
    this.motion = this.gesture = undefined
    this.grounded = undefined
    this.gestureFor = this.blendFor = this.trailFor = this.recoil = this.reloadPose = this.yawOffset = this.hipYaw = this.lastHeight = 0
    this.posed = false
    this.alive = true
    this.droneOrbit = 0
    this.dronePlaced = false
    this.droneBounce = this.droneBounceVelocity = 0
    this.lean.rotation.set(0, 0, 0)
    this.trail.idle()
    this.boostTrail.clear()
  }

  setVisible(visible: boolean) { this.body.visible = visible }

  update(position: Vec3, pose: Pose, yaw: number, direction: Vec3, elapsed: number, alive: boolean,
    reloading: boolean, charging = false, ground?: Vec3, aiming = false,
    groundAt?: (position: Vec3) => Vec3 | undefined) {
    const { grounded, velocity, boost, plunging, height } = pose
    if (!alive) this.boostTrail.clear()
    const landed = grounded && this.grounded === false
    this.time += elapsed
    this.blendFor = Math.max(0, this.blendFor - elapsed)
    this.gestureFor = Math.max(0, this.gestureFor - elapsed)
    this.trailFor = Math.max(0, this.trailFor - elapsed)
    const boosting = boost.x !== 0 || boost.y !== 0 || boost.z !== 0
    const speed = Math.hypot(velocity.x, velocity.z)
    this.facing.set(-Math.sin(yaw), 0, -Math.cos(yaw))
    this.localVelocity.copy(velocity).applyAxisAngle(up, -yaw)
    const running = grounded && speed > 0.48 && !boosting
    const reverse = this.localVelocity.z > 0.18
    const strafe = Math.atan2(this.localVelocity.x, Math.abs(this.localVelocity.z) + 0.25)
    const travelTurn = running ? strafe * (reverse ? 0.57 : -0.68) : 0
    const motion: Motion = !alive ? 'death' : plunging ? 'plunge'
      : this.gestureFor && this.gesture ? this.gesture
        : boosting ? 'boost'
          : grounded ? this.grounded === false || this.motion === 'land' && this.blendFor > 0 ? 'land' : running ? 'run' : 'idle'
            : this.grounded && velocity.y > 1.2 || this.motion === 'jump' && this.blendFor > 0 ? 'jump' : 'fall'
    if (plunging && this.motion !== 'plunge') this.trailFor = 0.22
    const targetRate = MathUtils.clamp(speed / 4.9, 0.42, 1.65) * (reverse ? -1 : 1)
    this.strideRate = MathUtils.damp(this.strideRate, targetRate, 15, elapsed)
    this.play(motion)
    this.grounded = grounded
    this.alive = alive
    this.yawOffset = MathUtils.damp(this.yawOffset, motion === 'run' ? travelTurn : 0, 12, elapsed)
    this.hipYaw = MathUtils.damp(this.hipYaw, motion === 'run' ? -travelTurn * 0.55 : 0, 12, elapsed)
    this.body.position.copy(position)
    this.body.rotation.y = yaw + this.yawOffset
    this.lean.rotation.x = MathUtils.damp(this.lean.rotation.x, alive
      ? plunging ? -0.31 : boosting ? -0.18 : MathUtils.clamp(this.localVelocity.z * 0.014, -0.13, 0.13) : 0, 9, elapsed)
    this.lean.rotation.z = MathUtils.damp(this.lean.rotation.z,
      alive ? MathUtils.clamp(-this.localVelocity.x * (boosting ? 0.023 : 0.013), -0.24, 0.24) : 0, 10, elapsed)
    if (height !== this.lastHeight) {
      this.pilot.scale.setScalar(height / 1.77)
      this.lastHeight = height
    }

    // Procedural aim is applied after mixer sampling and removed before it samples again.
    const aimPitch = alive && !plunging && motion !== 'slash' && motion !== 'slashAlt' ? Math.asin(direction.y) : 0
    if (this.posed) {
      this.head.quaternion.copy(this.headPose)
      this.spine.quaternion.copy(this.spinePose)
    }
    this.mixer.update(elapsed)
    this.headPose.copy(this.head.quaternion)
    this.spinePose.copy(this.spine.quaternion)
    this.posed = true
    this.head.rotateX(MathUtils.clamp(aimPitch * 0.35, -0.28, 0.25))
    this.spine.rotateY(this.hipYaw)
    this.blade.visible = alive && (motion === 'slash' || motion === 'slashAlt' || motion === 'plunge' || charging)
    this.sheath.visible = !this.blade.visible
    this.body.updateMatrixWorld(true)
    if (alive && this.trailFor > 0) this.trail.sample(this.blade, 0.93, this.trailFor)
    else this.trail.idle()
    for (const [index, nozzle] of this.nozzles.entries()) {
      nozzle.visible = alive && boosting
      if (!nozzle.visible) continue
      this.feet[index].localToWorld(nozzle.position.set(0, 0.075, 0))
      this.exhaust.copy(boost).normalize()
      nozzle.quaternion.setFromUnitVectors(up, this.exhaust)
      const length = 0.45 + 0.17 * Math.sin(this.time * 70 + index * 2.5)
      nozzle.scale.set(0.065, length, 0.065)
    }
    this.boostTrail.update(this.body.position, boost, alive && boosting, elapsed, ground, groundAt)

    this.shadow.visible = alive && Boolean(ground && position.y - ground.y < 3)
    if (ground && this.shadow.visible) {
      this.shadow.position.set(position.x, ground.y + 0.036, position.z)
      this.shadow.material.opacity = Math.max(0.025, 0.40 - Math.max(0, position.y - ground.y) * 0.11)
    }

    this.drone.visible = alive && this.companion
    if (!this.drone.visible) return
    this.droneMixer.update(elapsed)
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
    if (aiming) this.barrel.set(position.x + this.facing.x * 0.9, position.y + height * 0.68,
      position.z + this.facing.z * 0.9)
    this.aim.copy(direction)
    this.targetRotation.setFromUnitVectors(forward, this.aim)
    this.targetRotation.multiply(this.droneBank.setFromAxisAngle(forward,
      MathUtils.clamp(-this.localVelocity.x * 0.025 + orbitCos * 0.12, -0.24, 0.24)))
    if (!this.dronePlaced) {
      this.drone.position.copy(this.barrel)
      this.dronePlaced = true
    } else {
      const followRate = aiming ? 24 : 8.5
      this.drone.position.x = MathUtils.damp(this.drone.position.x, this.barrel.x, followRate, elapsed)
      this.drone.position.y = MathUtils.damp(this.drone.position.y, this.barrel.y, followRate, elapsed)
      this.drone.position.z = MathUtils.damp(this.drone.position.z, this.barrel.z, followRate, elapsed)
    }
    this.drone.quaternion.slerp(this.targetRotation, this.recoil > 0.05 ? 1 : 1 - Math.exp(-elapsed * 34))
    this.droneModel.visible = !aiming
    this.droneModel.position.y = 0.16 + Math.sin(this.time * 4.1) * 0.028
    this.droneModel.position.z = 0.2 + this.recoil * 0.25
    this.recoil = MathUtils.damp(this.recoil, 0, 20, elapsed)
    this.reloadPose = MathUtils.damp(this.reloadPose, reloading ? 0.28 : 0, 11, elapsed)
    this.gun.rotation.x = -this.reloadPose
    this.gun.position.z = this.recoil
  }

  private play(motion: Motion) {
    const action = this.actions.get(motion)!
    if (motion !== this.motion) {
      const previous = this.motion && this.actions.get(this.motion)
      const fade = motion === 'death' || motion === 'slash' || motion === 'slashAlt' ? 0.065 : 0.12
      action.reset().setEffectiveWeight(1).play()
      if (previous) {
        previous.fadeOut(fade)
        action.fadeIn(fade)
      }
      if (motion === 'jump' || motion === 'land') this.blendFor = motion === 'jump' ? 0.22 : 0.21
      this.motion = motion
    }
    const duration = action.getClip().duration
    if (motion === 'run') action.setEffectiveTimeScale(this.strideRate)
    else if (motion === 'slash' || motion === 'slashAlt' || motion === 'plunge') action.setEffectiveTimeScale(duration / 0.42)
    else if (motion === 'impact') action.setEffectiveTimeScale(duration / 0.23)
    else if (motion === 'jump' || motion === 'land') action.setEffectiveTimeScale(duration / 0.22)
  }

  visible(value: boolean) {
    this.body.visible = value
    if (value) return
    this.drone.visible = this.shadow.visible = false
    this.nozzles.forEach(nozzle => { nozzle.visible = false })
    this.trail.idle()
    this.boostTrail.clear()
  }

  dispose() {
    this.mixer.uncacheRoot(this.pilot)
    this.droneMixer.uncacheRoot(this.droneModel)
    this.trail.dispose()
    this.boostTrail.dispose()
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
