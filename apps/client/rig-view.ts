import { animateSeraph, seraphModel } from './seraph'
import {
  AdditiveBlending, Box3, BufferAttribute, CircleGeometry, Color, ConeGeometry, CylinderGeometry, DataTexture, DoubleSide, Group,
  MathUtils, Mesh, MeshBasicMaterial, RingGeometry, Vector3, type BufferGeometry, type Material, type Object3D,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { pilotRigs, type Rig } from '../../packages/content/rigs/pilot'
import type { Vec3 } from '../../packages/shared/movement/math'
import { modelScene } from './assets/models'
import { cel, inked } from './character/outfit/paint'
import { ChainRibbon, SpringChain } from './character/outfit/springs'

/**
 * The flight rigs worn on a pilot's back (`public/models/rigs.glb`, built by scripts/rigs/build-rigs.py). Each one
 * shows its mechanic as it happens:
 * - Kite's two folding fans close on the ground, half open in the air and open wide into a glide.
 * - Anchor is a clockwork hummingbird: its wings blur while hovering and its tail flicks on a dart.
 * - Tether's drum spins as the line reels, and its grapnel leaves the launcher to ride the line.
 * - Comet's nozzle glows hotter as the burst recharges and blasts on the burst.
 * - Keel's fin leans into turns and its rollers spin with ground speed.
 * Presentation only: everything here reads the pilot's view state and dash events.
 */

/** Meshes the view drives on their own, kept out of the merge. */
const separate = new Set(['comet_glow'])
const templates = new Map<Rig, Object3D>()

/** Static pieces merge into one inked mesh per material under each moving node, so a rig costs a few dozen draws. */
function template(rig: Rig) {
  const existing = templates.get(rig)
  if (existing) return existing
  const root = rig === 'seraph' ? seraphModel() : modelScene('rigs').getObjectByName(rig)!.clone(true)
  root.position.set(0, 0, 0)
  const groups = new Map<Object3D, Map<Material, BufferGeometry[]>>()
  const pieces: Mesh[] = []
  root.traverse(node => { if (node instanceof Mesh && !separate.has(node.name)) pieces.push(node) })
  for (const mesh of pieces) {
    const anchor = mesh.parent!
    mesh.updateMatrix()
    const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrix)
    for (const name of Object.keys(geometry.attributes)) if (name !== 'position' && name !== 'normal') geometry.deleteAttribute(name)
    const byMaterial = groups.get(anchor) ?? new Map<Material, BufferGeometry[]>()
    groups.set(anchor, byMaterial)
    const list = byMaterial.get(mesh.material as Material) ?? []
    byMaterial.set(mesh.material as Material, list)
    list.push(geometry.index ? geometry : geometry.setIndex(Array.from({ length: geometry.attributes.position.count }, (_, i) => i)))
    mesh.removeFromParent()
  }
  for (const [anchor, byMaterial] of groups) {
    for (const [material, geometries] of byMaterial) {
      const merged = new Mesh(mergeGeometries(geometries)!, material)
      merged.name = 'rig:piece'
      anchor.add(inked(merged))
    }
  }
  templates.set(rig, root)
  return root
}

const pickupShadowPixels = new Uint8Array(32 * 32 * 4)
for (let index = 0; index < 32 * 32; index++) {
  const radius = Math.hypot((index % 32 - 15.5) / 15.5, (Math.floor(index / 32) - 15.5) / 15.5)
  pickupShadowPixels.set([255, 255, 255, Math.round(255 * (1 - MathUtils.smoothstep(radius, 0.2, 1)))], index * 4)
}
const pickupShadowMap = new DataTexture(pickupShadowPixels, 32, 32)
pickupShadowMap.needsUpdate = true
const pickupShadowShape = new CircleGeometry(0.86, 32).rotateX(-Math.PI / 2)
const pickupRingShape = new RingGeometry(0.78, 0.805, 48).rotateX(-Math.PI / 2)
const pickupRingMaterials = new Map<Rig, MeshBasicMaterial>()
const pickupSparkShape = new ConeGeometry(0.055, 0.18, 4)
const pickupBurstShape = new RingGeometry(0.1, 0.16, 24).rotateX(-Math.PI / 2)
const pickupScale = 1.72

function pickupRingMaterial(rig: Rig) {
  let material = pickupRingMaterials.get(rig)
  if (!material) pickupRingMaterials.set(rig, material = new MeshBasicMaterial({ color: pilotRigs[rig].color, transparent: true,
    opacity: 0.76, depthWrite: false }))
  return material
}

function kiteTailRibbons(model: Object3D, nodes: Map<string, Object3D>) {
  const anchor = nodes.get('kite_tail')
  if (!anchor) return []
  return [0xff7a6b, 0xffd23f].map((color, index) => {
    const side = index ? -1 : 1
    const rest = Array.from({ length: 8 }, (_, step) => new Vector3(side * (0.02 + step * 0.012), -step * 0.075, step * -0.02))
    const chain = new SpringChain(anchor, { rest, stiffness: [0.16, 0.02], damping: 0.9, weight: 0.4 })
    const mesh = new ChainRibbon(chain, rest.map((_, step) => 0.05 - step * 0.004), new Vector3(1, 0, 0), anchor,
      cel(color, 'suit', { side: DoubleSide }))
    model.add(mesh)
    chain.reset()
    return { chain, mesh }
  })
}

/** A world rig uses the same GLB, moving nodes, cel paint and inked template as the worn rig. */
export class RigPickupView {
  readonly root = new Group()
  readonly display = new Group()
  private readonly model: Object3D
  private readonly nodes = new Map<string, Object3D>()
  private readonly shadow: Mesh<CircleGeometry, MeshBasicMaterial>
  private readonly blurs: Mesh<CircleGeometry, MeshBasicMaterial>[] = []
  private readonly chains: { chain: SpringChain; mesh: ChainRibbon }[] = []
  private readonly burst: Group
  private readonly burstMaterial: MeshBasicMaterial
  private flame?: Mesh<BufferGeometry, MeshBasicMaterial>
  private time = 0
  private motion: 'idle' | 'collect' | 'drop' = 'idle'
  private motionAge = 0
  private readonly start = new Vector3()
  private readonly finish = new Vector3()
  private readonly control = new Vector3()
  private readonly destination = new Vector3()
  private readonly rest = new Vector3()
  private target?: () => Vector3
  private readonly seed: number
  private label?: Object3D
  private frameElapsed = 0
  private drumSpeed = 0

  constructor(readonly rig: Rig, seed = 0) {
    this.seed = seed
    this.root.name = `rig-pickup:${rig}`
    this.shadow = new Mesh(pickupShadowShape, new MeshBasicMaterial({ color: 0x172131, map: pickupShadowMap,
      transparent: true, opacity: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }))
    this.shadow.position.y = 0.025
    this.shadow.scale.set(1, 1, 0.78)
    const ring = new Mesh(pickupRingShape, pickupRingMaterial(rig))
    ring.position.y = 0.035
    ring.renderOrder = 1
    this.root.add(this.shadow, ring, this.display)

    this.model = template(rig).clone(true)
    this.model.scale.setScalar(pickupScale)
    this.model.traverse(node => { if (node.name) this.nodes.set(node.name, node) })
    const bounds = new Box3().setFromObject(this.model)
    this.model.position.y -= bounds.min.y
    this.model.position.y += 0.06
    this.display.add(this.model)

    if (rig === 'kite') this.chains = kiteTailRibbons(this.model, this.nodes)
    if (rig === 'anchor') {
      for (const tag of ['l', 'r']) {
        const blur = new Mesh(blurShape, new MeshBasicMaterial({ color: 0xa8ffe0, transparent: true, opacity: 0,
          depthWrite: false, side: DoubleSide }))
        blur.visible = false
        this.nodes.get(`anchor_wing_${tag}`)?.add(blur)
        this.blurs.push(blur)
      }
    }
    if (rig === 'comet') {
      this.rest.copy(this.nodes.get('comet_body')!.position)
      const material = flameMaterial.clone()
      this.flame = new Mesh(flameShape, material)
      this.flame.visible = false
      this.nodes.get('comet_flame_mount')!.add(this.flame)
    }
    this.burstMaterial = new MeshBasicMaterial({ color: pilotRigs[rig].color, transparent: true, opacity: 0,
      depthWrite: false, toneMapped: false })
    this.burst = new Group()
    this.burst.visible = false
    for (let index = 0; index < 6; index++) {
      const spark = new Mesh(pickupSparkShape, this.burstMaterial)
      spark.position.set(Math.cos(index * Math.PI / 3) * 0.28, 0.18, Math.sin(index * Math.PI / 3) * 0.28)
      spark.rotation.z = index * Math.PI / 3
      this.burst.add(spark)
    }
    const ringBurst = new Mesh(pickupBurstShape, this.burstMaterial)
    ringBurst.position.y = 0.2
    this.burst.add(ringBurst)
    this.root.add(this.burst)
  }

  setLabel(label: Object3D) {
    this.label = label
    label.position.set(0, 1.65, 0)
    this.root.add(label)
  }

  labelVisible(visible: boolean) {
    if (this.label) this.label.visible = visible
  }

  collect(target: () => Vector3) {
    this.display.visible = true
    this.motion = 'collect'
    this.motionAge = 0
    this.start.copy(this.root.position)
    this.target = target
    this.shadow.visible = false
    this.display.rotation.set(0, 0, 0)
    this.burst.visible = true
  }

  popOff(from: Vector3, to: Vector3) {
    this.motion = 'drop'
    this.motionAge = 0
    this.start.copy(from)
    this.finish.copy(to)
    this.control.copy(from).lerp(to, 0.5).add(new Vector3(0, 0.8, 0.2))
    this.root.position.copy(from)
    this.display.scale.setScalar(0.72)
    this.shadow.visible = false
  }

  /** Returns false when a short collect or pop-off animation has finished. */
  update(elapsed: number) {
    this.frameElapsed = elapsed
    this.time += elapsed
    if (this.motion === 'idle') this.idle(elapsed)
    else if (this.motion === 'collect') this.collecting()
    else this.dropping(elapsed)
    for (const { chain, mesh } of this.chains) {
      chain.update(elapsed)
      mesh.refresh()
    }
    return this.motion === 'idle' || this.motionAge < (this.motion === 'collect' ? 0.38 : 0.42)
  }

  private idle(elapsed: number) {
    this.display.position.y = 0.15 + Math.sin(this.time * 2.4 + this.seed) * 0.045
    this.display.rotation.y = Math.sin(this.time * 0.72 + this.seed * 0.17) * 0.18
    this.shadow.material.opacity = 0.28 - Math.sin(this.time * 2.4 + this.seed) * 0.035
    switch (this.rig) {
      case 'kite': {
        for (let rib = 0; rib < 5; rib++) {
          const angle = (158 + rib * 3) * deg + Math.sin(this.time * 7.5 + rib * 0.8) * 0.045
          this.nodes.get(`kite_rib_l${rib}`)!.rotation.z = -MathUtils.lerp(angle, (44 + rib * 26) * deg, 0.82)
          this.nodes.get(`kite_rib_r${rib}`)!.rotation.z = MathUtils.lerp(angle, (44 + rib * 26) * deg, 0.82)
        }
        break
      }
      case 'anchor': {
        const flap = Math.sin(this.time * 46 + this.seed) * 0.78
        for (const [index, tag] of (['l', 'r'] as const).entries()) {
          const side = index === 0 ? 1 : -1
          this.nodes.get(`anchor_wing_${tag}`)!.rotation.z = side * 0.95
          this.nodes.get(`anchor_flap_${tag}`)!.rotation.x = flap
          this.blurs[index].visible = true
          this.blurs[index].material.opacity = 0.2 + Math.abs(flap) * 0.16
        }
        this.nodes.get('anchor_tail')!.rotation.x = Math.sin(this.time * 3.1 + this.seed) * 0.1
        this.nodes.get('anchor_head')!.rotation.z = Math.sin(this.time * 1.7 + this.seed) * 0.1
        break
      }
      case 'tether': {
        const pulse = Math.max(0, Math.sin(this.time * 0.72 + this.seed))
        const spin = pulse > 0.94 ? -19 : 0
        this.drumSpeed = MathUtils.damp(this.drumSpeed, spin, 4, elapsed)
        const drum = this.nodes.get('tether_drum')!
        drum.rotation.x += this.drumSpeed * elapsed
        const hook = this.nodes.get('tether_hook')!
        hook.rotation.x = Math.sin(this.time * 1.4 + this.seed) * 0.16
        hook.rotation.z = Math.sin(this.time * 1.1 + this.seed) * 0.1
        break
      }
      case 'comet': {
        const pulse = 0.9 + Math.sin(this.time * 5.5 + this.seed) * 0.14
        this.nodes.get('comet_glow')!.scale.set(pulse, 0.8 + pulse * 0.4, pulse)
        const body = this.nodes.get('comet_body')!
        const shake = 0.008 + Math.max(0, Math.sin(this.time * 1.8 + this.seed)) * 0.012
        body.position.copy(this.rest).add(scratch.set(Math.sin(this.time * 69) * shake, Math.cos(this.time * 53) * shake, 0))
        const exhaust = (this.time + this.seed * 0.2) % 2.7
        this.flame!.visible = exhaust < 0.12
        if (this.flame!.visible) {
          const flicker = 0.75 + Math.sin(this.time * 70) * 0.2
          this.flame!.scale.set(0.045, 0.22 * flicker, 0.045)
        }
        break
      }
      case 'keel':
        this.nodes.get('keel_fin')!.rotation.z = Math.sin(this.time * 2.2 + this.seed) * 0.16
        for (const tag of ['l', 'r']) this.nodes.get(`keel_wheel_${tag}`)!.rotation.x += 1.25 * elapsed
        break
    }
  }

  private collecting() {
    this.motionAge += this.frameElapsed
    const t = this.motionAge
    const progress = MathUtils.clamp((t - 0.075) / 0.265, 0, 1)
    const eased = MathUtils.smoothstep(progress, 0, 1)
    this.destination.copy(this.target!())
    this.destination.y -= 0.12
    this.root.position.lerpVectors(this.start, this.destination, eased)
    this.root.position.y += Math.sin(eased * Math.PI) * 0.72
    this.display.position.y = 0.13 + (1 - eased) * 0.06
    this.display.rotation.set(eased * 0.3, eased * Math.PI * 1.15, -eased * 0.18)
    const collapse = MathUtils.smoothstep(t, 0.01, 0.12)
    this.display.scale.setScalar(1 - collapse * 0.6)
    this.animateFold(collapse)
    const burst = MathUtils.smoothstep(t, 0.27, 0.38)
    this.burst.position.copy(this.destination).sub(this.root.position)
    this.burst.scale.setScalar(0.25 + burst * 2.6)
    this.burstMaterial.opacity = (1 - burst) * 0.82
    this.burst.visible = t > 0.27 && t < 0.4
  }

  private dropping(elapsed: number) {
    this.motionAge += elapsed
    const t = MathUtils.clamp(this.motionAge / 0.42, 0, 1)
    const u = 1 - t
    this.root.position.set(u * u * this.start.x + 2 * u * t * this.control.x + t * t * this.finish.x,
      u * u * this.start.y + 2 * u * t * this.control.y + t * t * this.finish.y,
      u * u * this.start.z + 2 * u * t * this.control.z + t * t * this.finish.z)
    this.display.scale.setScalar(MathUtils.lerp(0.72, 1, MathUtils.smoothstep(t, 0, 0.75)))
    this.display.rotation.z = Math.sin(Math.PI * t) * 0.34
    this.display.position.y = MathUtils.lerp(0.12, 0.15, MathUtils.smoothstep(t, 0.4, 1))
    this.animateFold(1 - MathUtils.smoothstep(t, 0.1, 0.82))
    this.shadow.visible = t > 0.86
  }

  private animateFold(fold: number) {
    switch (this.rig) {
      case 'kite':
        for (let rib = 0; rib < 5; rib++) {
          const open = (44 + rib * 26) * deg
          const closed = (158 + rib * 3) * deg
          const angle = MathUtils.lerp(open, closed, fold)
          this.nodes.get(`kite_rib_l${rib}`)!.rotation.z = -angle
          this.nodes.get(`kite_rib_r${rib}`)!.rotation.z = angle
        }
        break
      case 'anchor':
        for (const [index, tag] of (['l', 'r'] as const).entries()) {
          const side = index === 0 ? 1 : -1
          this.nodes.get(`anchor_wing_${tag}`)!.rotation.z = side * MathUtils.lerp(0.95, 0.08, fold)
          this.nodes.get(`anchor_flap_${tag}`)!.rotation.x = Math.sin(this.time * 46) * 0.78 * (1 - fold)
          this.blurs[index].visible = fold < 0.9
          this.blurs[index].material.opacity = 0.35 * (1 - fold)
        }
        break
      case 'tether':
        this.nodes.get('tether_drum')!.rotation.x += (1 - fold) * this.frameElapsed * 8
        this.nodes.get('tether_hook')!.rotation.z = MathUtils.lerp(Math.sin(this.time * 1.1) * 0.1, 0, fold)
        this.nodes.get('tether_hook')!.rotation.x = MathUtils.lerp(Math.sin(this.time * 1.4) * 0.16, -0.35, fold)
        break
      case 'comet': {
        const glow = this.nodes.get('comet_glow')!
        const pulse = MathUtils.lerp(0.92 + Math.sin(this.time * 5.5) * 0.12, 0.25, fold)
        glow.scale.set(pulse, 0.8 + pulse * 0.4, pulse)
        const body = this.nodes.get('comet_body')!
        const shake = MathUtils.lerp(0.015, 0, fold)
        body.position.copy(this.rest).add(scratch.set(Math.sin(this.time * 69) * shake, Math.cos(this.time * 53) * shake, 0))
        this.flame!.visible = false
        break
      }
      case 'keel':
        this.nodes.get('keel_fin')!.rotation.z = MathUtils.lerp(Math.sin(this.time * 2.2) * 0.16, 0, fold)
        for (const tag of ['l', 'r']) this.nodes.get(`keel_wheel_${tag}`)!.rotation.x += (1 - fold) * this.frameElapsed * 1.25
        break
    }
  }

  dispose() {
    for (const { mesh } of this.chains) {
      mesh.geometry.dispose()
      mesh.material.dispose()
      mesh.removeFromParent()
    }
    for (const blur of this.blurs) blur.material.dispose()
    this.flame?.material.dispose()
    this.shadow.material.dispose()
    this.burstMaterial.dispose()
    this.root.removeFromParent()
  }
}

export interface RigMotion {
  grounded: boolean
  velocity: Vec3
  /** Jets on. */
  boosting: boolean
  /** The far end of a Tether line while one is out. */
  tether?: Vec3
}

const flameShape = new ConeGeometry(1, 1, 12, 1, true)
flameShape.rotateX(Math.PI).translate(0, -0.5, 0)
const flameColors = new Float32Array(flameShape.attributes.position.count * 3)
{
  const base = new Color(0xfff2c4)
  const tip = new Color(0xff6a3d)
  const color = new Color()
  for (let i = 0; i < flameShape.attributes.position.count; i++) {
    color.copy(base).lerp(tip, -flameShape.attributes.position.getY(i)).toArray(flameColors, i * 3)
  }
}
flameShape.setAttribute('color', new BufferAttribute(flameColors, 3))
const flameMaterial = new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.92, depthWrite: false,
  blending: AdditiveBlending, side: DoubleSide, toneMapped: false })

/** The stroke a hovering hummingbird wing sweeps, drawn as a translucent fan. */
const blurShape = new CircleGeometry(0.43, 24, -Math.PI / 2 - 0.8, 1.6).rotateY(Math.PI / 2)
const ropeShape = new CylinderGeometry(0.014, 0.014, 1, 8, 1, true).translate(0, 0.5, 0)
const ropeMaterial = cel(0xf3cf8f, 'gear')

const deg = Math.PI / 180
const kiteRibs = 5
const up = new Vector3(0, 1, 0)
const ahead = new Vector3(0, 0, 1)
const scratch = new Vector3()

export class RigView {
  private rig?: Rig
  private model?: Object3D
  private readonly nodes = new Map<string, Object3D>()
  private chains: { chain: SpringChain; mesh: ChainRibbon }[] = []
  private time = 0
  /** Kite: 0 folded to 1 fully open. */
  private fan = 0
  /** Anchor: how far into a hover. */
  private hover = 0
  private spread = 0
  /** Seconds since the last dash. */
  private sinceDash = Infinity
  private drumSpeed = 0
  private lineOut = false
  private flame?: Mesh
  private blurs: Mesh<BufferGeometry, MeshBasicMaterial>[] = []
  private hook?: Object3D
  private rope?: Mesh
  private readonly cometRest = new Vector3()
  /** Keel: fin lean, heading last frame, and roller spin (rad/s). */
  private lean = 0
  private heading?: number
  private roll = 0
  private equipAge = Infinity
  private equipIntro = false

  constructor(private readonly mount: Object3D, private readonly world: Object3D, private readonly wear: (color: number | undefined) => void) {}

  get current() { return this.rig }

  mountPosition(target: Vector3) {
    this.mount.updateWorldMatrix(true, false)
    return this.mount.getWorldPosition(target)
  }

  /** The snapshot equips immediately; this only prepares a short visual snap onto the harness. */
  preparePickup(rig: Rig) { this.equipIntro = true; this.equipAge = 0; this.equipTarget = rig }

  private equipTarget?: Rig

  /** Comet's burst comes out of the rocket instead of the boots. */
  get burstExhaust() { return this.rig === 'comet' }

  set(rig: Rig | undefined) {
    if (rig === this.rig) return
    this.clear()
    this.rig = rig
    this.wear(rig && pilotRigs[rig].color)
    if (!rig) return
    const model = template(rig).clone(true)
    this.model = model
    model.traverse(node => { if (node.name) this.nodes.set(node.name, node) })
    this.mount.add(model)
    const intro = this.equipIntro && this.equipTarget === rig
    this.equipIntro = false
    this.equipTarget = undefined
    this.equipAge = intro ? 0 : Infinity
    if (intro) model.scale.setScalar(0.58)
    this.fan = this.hover = this.spread = this.lean = this.roll = 0
    this.heading = undefined
    this.sinceDash = Infinity
    if (rig === 'kite') this.kiteTails()
    if (rig === 'anchor') {
      for (const tag of ['l', 'r']) {
        const blur = new Mesh(blurShape, new MeshBasicMaterial({ color: 0xa8ffe0, transparent: true, opacity: 0, depthWrite: false,
          side: DoubleSide }))
        blur.visible = false
        this.nodes.get(`anchor_wing_${tag}`)!.add(blur)
        this.blurs.push(blur)
      }
    }
    if (rig === 'comet') {
      this.cometRest.copy(this.nodes.get('comet_body')!.position)
      this.flame = new Mesh(flameShape, flameMaterial)
      this.flame.visible = false
      this.nodes.get('comet_flame_mount')!.add(this.flame)
    }
    if (rig === 'tether') {
      const source = this.nodes.get('tether_hook')!
      this.hook = source.clone(true)
      this.hook.visible = false
      this.world.add(this.hook)
      this.rope = new Mesh(ropeShape, ropeMaterial)
      this.rope.visible = false
      this.rope.frustumCulled = false
      this.world.add(this.rope)
    }
  }

  dash() { this.sinceDash = 0 }

  /** Hides anything drawn outside the pilot (the Tether line), for a knockout or a hidden pilot. */
  idle() {
    if (this.hook) this.hook.visible = false
    if (this.rope) this.rope.visible = false
    if (this.flame) this.flame.visible = false
  }

  update(elapsed: number, motion: RigMotion) {
    if (!this.rig) return
    this.time += elapsed
    this.sinceDash += elapsed
    const { grounded, velocity, boosting } = motion
    const speed = Math.hypot(velocity.x, velocity.y, velocity.z)
    const flat = Math.hypot(velocity.x, velocity.z)
    switch (this.rig) {
      case 'seraph':
        animateSeraph(this.nodes, this.time, this.sinceDash, boosting)
        break
      case 'kite': {
        const glide = pilotRigs.kite.glide!
        const gliding = !grounded && !boosting && flat >= glide.minimumSpeed
        const target = grounded ? 0 : gliding || this.sinceDash < 0.35 ? 1 : 0.5
        this.fan = MathUtils.damp(this.fan, target, target > this.fan ? 9 : 6, elapsed)
        const flutter = gliding ? Math.min(1, flat / 30) * 0.05 : 0
        for (let rib = 0; rib < kiteRibs; rib++) {
          const folded = (158 + rib * 3) * deg
          const open = (44 + rib * 26) * deg
          const angle = MathUtils.lerp(folded, open, this.fan) + Math.sin(this.time * 17 + rib * 0.9) * flutter
          this.nodes.get(`kite_rib_l${rib}`)!.rotation.z = -angle
          this.nodes.get(`kite_rib_r${rib}`)!.rotation.z = angle
        }
        break
      }
      case 'anchor': {
        const airborne = !grounded
        const hovering = airborne && boosting && speed < 5
        this.hover = MathUtils.damp(this.hover, hovering ? 1 : 0, 12, elapsed)
        const spread = grounded ? 0.12 : MathUtils.lerp(0.75, 1.45, this.hover)
        this.spread = MathUtils.damp(this.spread, spread, 10, elapsed)
        // A dart snaps the wings back for an instant.
        const snap = Math.max(0, 1 - this.sinceDash / 0.25)
        const flap = Math.sin(this.time * 46) * 0.8 * this.hover + Math.sin(this.time * 8) * 0.18 * (airborne ? 1 - this.hover : 0)
        for (const [index, tag] of (['l', 'r'] as const).entries()) {
          const side = index === 0 ? 1 : -1
          this.nodes.get(`anchor_wing_${tag}`)!.rotation.z = side * this.spread * (1 - snap * 0.85)
          this.nodes.get(`anchor_flap_${tag}`)!.rotation.x = flap - snap * 0.5
          const blur = this.blurs[index]
          blur.visible = this.hover > 0.05
          blur.material.opacity = 0.32 * this.hover
        }
        const tail = this.nodes.get('anchor_tail')!
        const flick = this.sinceDash < 0.4 ? Math.sin(this.sinceDash * 30) * (1 - this.sinceDash / 0.4) * 0.6 : 0
        tail.rotation.x = flick
          + Math.sin(this.time * 3.1) * 0.06 - (airborne ? 0.15 : 0)
        const head = this.nodes.get('anchor_head')!
        head.rotation.x = Math.sin(this.time * 2.3) * 0.08 - snap * 0.25
        head.rotation.z = Math.sin(this.time * 1.7) * 0.1
        break
      }
      case 'tether': {
        const out = Boolean(motion.tether)
        if (out && !this.lineOut) this.drumSpeed = -28
        this.lineOut = out
        this.drumSpeed = MathUtils.damp(this.drumSpeed, out ? 16 : 0, out ? 3 : 5, elapsed)
        this.nodes.get('tether_drum')!.rotation.x += this.drumSpeed * elapsed
        this.nodes.get('tether_hook')!.visible = !out
        this.drawLine(motion.tether)
        break
      }
      case 'comet': {
        const burst = pilotRigs.comet.burst!
        const charge = Math.min(1, this.sinceDash / burst.charge)
        const ready = charge >= 1
        const glow = this.nodes.get('comet_glow')!
        const pulse = ready ? 1 + Math.sin(this.time * 9) * 0.12 : 0.35 + charge * 0.6
        glow.scale.set(pulse, 0.6 + charge * 0.5, pulse)
        const blasting = this.sinceDash < 0.3
        const flame = this.flame!
        flame.visible = blasting || boosting
        if (flame.visible) {
          const length = blasting ? 1.5 * (1 - this.sinceDash / 0.3) + 0.4 : 0.32 + Math.sin(this.time * 60) * 0.06
          const width = blasting ? 0.13 : 0.07
          flame.scale.set(width, length, width)
        }
        const shake = blasting ? 0.012 : ready ? 0.0025 : 0
        this.nodes.get('comet_body')!.position.copy(this.cometRest)
          .add(scratch.set(Math.sin(this.time * 71) * shake, Math.cos(this.time * 53) * shake, 0))
        break
      }
      case 'keel': {
        // The fin banks against the turn, harder the faster the pilot carves.
        const heading = flat > 2 ? Math.atan2(velocity.x, velocity.z) : undefined
        let turning = 0
        if (heading !== undefined && this.heading !== undefined && elapsed > 0) {
          turning = Math.atan2(Math.sin(heading - this.heading), Math.cos(heading - this.heading)) / elapsed
        }
        this.heading = heading
        const lean = MathUtils.clamp(turning * Math.min(1, flat / 14) * 0.22, -0.55, 0.55)
        this.lean = MathUtils.damp(this.lean, lean, 8, elapsed)
        this.nodes.get('keel_fin')!.rotation.z = this.lean
        // The rollers turn with the ground speed and coast down in the air.
        this.roll = grounded ? flat / 0.05 : this.roll * Math.exp(-1.5 * elapsed)
        for (const tag of ['l', 'r']) this.nodes.get(`keel_wheel_${tag}`)!.rotation.x += this.roll * elapsed
        break
      }
    }
    for (const { chain, mesh } of this.chains) {
      chain.update(elapsed)
      mesh.refresh()
    }
    if (this.equipAge < 0.22) {
      this.equipAge += elapsed
      const t = MathUtils.clamp(this.equipAge / 0.22, 0, 1)
      const snap = t < 0.7 ? MathUtils.lerp(0.58, 1.14, MathUtils.smoothstep(t, 0, 0.7))
        : MathUtils.lerp(1.14, 1, MathUtils.smoothstep(t, 0.7, 1))
      this.model!.scale.setScalar(snap)
    } else if (this.model) this.model.scale.setScalar(1)
  }

  private kiteTails() {
    this.chains = kiteTailRibbons(this.model!, this.nodes)
  }

  private drawLine(end: Vec3 | undefined) {
    const hook = this.hook!
    const rope = this.rope!
    hook.visible = rope.visible = Boolean(end)
    if (!end) return
    const start = this.nodes.get('tether_muzzle')!.getWorldPosition(scratch)
    const span = new Vector3(end.x - start.x, end.y - start.y, end.z - start.z)
    const length = span.length()
    rope.position.copy(start)
    rope.scale.set(1, Math.max(0.01, length), 1)
    if (length > 1e-4) rope.quaternion.setFromUnitVectors(up, span.multiplyScalar(1 / length))
    // The grapnel is authored pointing forward (+Z); it points on along the line, away from the pilot.
    hook.position.set(end.x, end.y, end.z)
    if (length > 1e-4) hook.quaternion.setFromUnitVectors(ahead, span)
  }

  private clear() {
    for (const { mesh } of this.chains) {
      mesh.geometry.dispose()
      mesh.material.dispose()
      mesh.removeFromParent()
    }
    this.chains = []
    for (const blur of this.blurs) blur.material.dispose()
    this.blurs = []
    this.hook?.removeFromParent()
    this.rope?.removeFromParent()
    this.hook = this.rope = this.flame = undefined
    this.model?.removeFromParent()
    this.model = undefined
    this.equipAge = Infinity
    this.nodes.clear()
    this.lineOut = false
  }

  dispose() {
    this.set(undefined)
  }
}
