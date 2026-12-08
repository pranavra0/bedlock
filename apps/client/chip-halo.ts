import { AdditiveBlending, Group, Mesh, MeshBasicMaterial, OctahedronGeometry, Sprite, SpriteMaterial, type Object3D } from 'three'

const chipShape = new OctahedronGeometry(0.075)
// Carried chips use the loose-chip color and ignore fog, so a big stack reads across the map.
const chipMaterial = new MeshBasicMaterial({ color: 0x77cbe6, fog: false, toneMapped: false })
const glowMaterial = new SpriteMaterial({ color: 0x77cbe6, transparent: true, opacity: 0.32, depthWrite: false,
  blending: AdditiveBlending, fog: false, toneMapped: false })
const plates = 10

/** Chips orbiting a carrier's chest. More chips add plates and brighten the glow. */
export class ChipHalo {
  private readonly root = new Group()
  private readonly chips: Mesh[] = []
  private readonly glow = new Sprite(glowMaterial)

  constructor(parent: Object3D) {
    for (let index = 0; index < plates; index++) {
      const chip = new Mesh(chipShape, chipMaterial)
      this.chips.push(chip)
      this.root.add(chip)
    }
    this.root.add(this.glow)
    parent.add(this.root)
  }

  update(position: { x: number; y: number; z: number }, height: number, chips: number, alive: boolean, now: number) {
    this.root.visible = alive && chips > 0
    if (!this.root.visible) return
    this.root.position.set(position.x, position.y + height * 0.62, position.z)
    const shown = Math.min(plates, Math.ceil(chips / 3))
    const spin = now * 0.0021
    for (const [index, chip] of this.chips.entries()) {
      chip.visible = index < shown
      const angle = spin + index / shown * Math.PI * 2
      chip.position.set(Math.cos(angle) * 0.62, Math.sin(angle * 2 + index) * 0.12, Math.sin(angle) * 0.62)
      chip.rotation.y = angle * 2
    }
    this.glow.scale.setScalar(0.9 + chips * 0.07)
  }

  dispose() { this.root.removeFromParent() }
}
