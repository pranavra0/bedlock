import {
  AdditiveBlending, BufferAttribute, CircleGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, MathUtils, Mesh, MeshBasicMaterial,
  Vector3, type BufferGeometry, type Material, type Object3D,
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
  const root = modelScene('rigs').getObjectByName(rig)!.clone(true)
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

  constructor(private readonly mount: Object3D, private readonly world: Object3D, private readonly wear: (color: number | undefined) => void) {}

  get current() { return this.rig }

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
  }

  private kiteTails() {
    const anchor = this.nodes.get('kite_tail')!
    for (const [index, color] of [0xff7a6b, 0xffd23f].entries()) {
      const side = index ? -1 : 1
      const rest = Array.from({ length: 8 }, (_, step) => new Vector3(side * (0.02 + step * 0.012), -step * 0.075, step * -0.02))
      const chain = new SpringChain(anchor, { rest, stiffness: [0.16, 0.02], damping: 0.9, weight: 0.4 })
      const mesh = new ChainRibbon(chain, rest.map((_, step) => 0.05 - step * 0.004), new Vector3(1, 0, 0), anchor,
        cel(color, 'suit', { side: DoubleSide }))
      this.model!.add(mesh)
      chain.reset()
      this.chains.push({ chain, mesh })
    }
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
    this.nodes.clear()
    this.lineOut = false
  }

  dispose() {
    this.set(undefined)
  }
}
