import { Box3, Group, Matrix4, Mesh, Vector3, type MeshBasicMaterial, type Object3D, type Texture } from 'three'
import { appearanceKey, type Appearance, type WornItem } from '../../../../packages/content/cosmetics/appearance'
import { cosmeticById, type GearSlot } from '../../../../packages/content/cosmetics/catalog'
import { dyes, eyeColors, skinTones } from '../../../../packages/content/cosmetics/palette'
import { CelMaterial } from '../../environment/materials'
import {
  buildBackItem, buildCharm, buildFaceGear, buildGarmentExtras, buildGunbotGear, buildHeadwear, buildLimbExtras, type PropBuild,
} from './accessories'
import { Anatomy, pilotBody } from './anatomy'
import { FaceDriver, faceMesh, type Expression } from './face'
import { buildShell, buildSkirt, fitOf, garmentPaint, garmentRecipe, layerOf, type ShellRecipe } from './garments'
import { buildHair } from './hair'
import { Stance } from './stance'
import { disposeTree } from './paint'
import { bodyTexture } from './skin'
import type { ChainRibbon, ChainTube, SpringChain } from './springs'

export interface OutfitMounts {
  /** The gunbot model, for hats. */
  gunbot?: Object3D
  /** Katana mounts (in hand and on the back), for charms. */
  katanas?: Object3D[]
}

type Chain = { chain: SpringChain; mesh: ChainTube | ChainRibbon }

/**
 * Dresses one pilot rig. Rebuilding is cheap enough for the customizer, and
 * nothing here touches simulation state: it reads bone poses after the rig is
 * animated and adds client-only motion on top.
 */
export class Outfit {
  readonly anatomy: Anatomy
  private readonly headFrame: Group
  private readonly spineFrame: Group
  private readonly thighFrames: Group[]
  private readonly calfFrames: Group[]
  /** Chain meshes live here, in the rig's own frame. */
  private readonly loose = new Group()
  private readonly parts: Object3D[] = []
  private chains: Chain[] = []
  private spinners: Object3D[] = []
  private ornaments: { mesh: Object3D; chain: SpringChain }[] = []
  private readonly bodySource?: Texture
  private readonly face: FaceDriver
  private readonly stance: Stance
  private readonly faceMaterial: MeshBasicMaterial
  private readonly shoulders: number
  private readonly chest: number
  private flashable: CelMaterial[] = []
  private key?: string
  private gunbotTop?: { position: Vector3; size: number }

  constructor(readonly pilot: Object3D, appearance: Appearance, private readonly mounts: OutfitMounts = {}) {
    const body = pilotBody(pilot)
    this.anatomy = new Anatomy(pilot, body)
    const { head } = this.anatomy
    this.headFrame = this.anatomy.frame('Head', head.center)
    const spine = this.anatomy.bindPosition('spine_03')
    const girth = this.anatomy.girth(spine.y, 0.03, 16)
    this.chest = girth.radius[0] + girth.radius[8]
    this.shoulders = this.anatomy.bindPosition('upperarm_l').distanceTo(this.anatomy.bindPosition('upperarm_r'))
    this.spineFrame = this.anatomy.frame('spine_03', new Vector3(girth.center.x, spine.y, girth.center.z))
    this.thighFrames = ['thigh_l', 'thigh_r'].map(name => this.anatomy.frame(name, this.anatomy.bindPosition(name)))
    this.calfFrames = ['calf_l', 'calf_r'].map(name => this.anatomy.frame(name, this.anatomy.bindPosition(name)))
    this.stance = new Stance(this.anatomy)
    this.loose.name = 'outfit:loose'
    pilot.add(this.loose)
    this.bodySource = (body.material as CelMaterial).map ?? undefined
    const { mesh, layout } = faceMesh(this.anatomy)
    this.faceMaterial = mesh.material
    this.headFrame.add(mesh)
    this.face = new FaceDriver(mesh.material, layout, faceStyle(appearance))
    this.apply(appearance)
  }

  /** Materials that flash white when the pilot is hit. */
  get materials() { return this.flashable }

  apply(appearance: Appearance) {
    const key = appearanceKey({ ...appearance, callsign: '' })
    if (key === this.key) return
    this.key = key
    this.clear()
    const body = pilotBody(this.pilot)
    const skin = skinTones[appearance.skin]
    const bodyMaterial = body.material as CelMaterial
    if (this.bodySource) bodyMaterial.map = bodyTexture(this.bodySource, skin, dyes[appearance.base])
    this.face.restyle(faceStyle(appearance))
    const items = appearance.items
    const tints = (slot: GearSlot) => items[slot]!.tints.map(index => dyes[index])
    const headBone = this.anatomy.bindPosition('Head').sub(this.anatomy.head.center)
    const hair = buildHair(this.headFrame, headBone, body.userData.faceWidth as number, appearance.hair, dyes[appearance.hairColor],
      dyes[appearance.hairTip])
    this.parts.push(hair.root)
    for (const { chain, tube } of hair.chains) this.track({ chain, mesh: tube })

    const recipes = layered(items)
    for (const slot of ['legwear', 'bottoms', 'top', 'shoes', 'outerwear'] as const) {
      const worn = items[slot]
      const recipe = recipes[slot]
      if (!worn || !recipe) continue
      const colors = tints(slot)
      const paint = garmentPaint(worn.id, colors)
      for (const shell of recipe.shells) this.add(buildShell(this.anatomy, shell, paint, layerOf[slot]), this.pilot)
      if (recipe.skirt) this.add(buildSkirt(this.anatomy, recipe.skirt, { ...paint, trimWidth: 0.025 }, layerOf[slot]), this.pilot)
      this.props(buildGarmentExtras(this.spineFrame, worn.id, colors, this.shoulders, this.chest))
      this.props(buildLimbExtras({
        thigh: this.thighFrames.map((frame, index) => ({ frame, side: index ? -1 : 1 })),
        calf: this.calfFrames.map((frame, index) => ({ frame, side: index ? -1 : 1 })),
      }, worn.id, colors))
    }
    if (items.headwear) {
      const headwear = buildHeadwear(this.headFrame, this.anatomy.head, items.headwear.id, tints('headwear'))
      // Headwear is sized to the skull; the authored hair is fuller, so hats grow to sit over the hair at the crown.
      const { head } = this.anatomy
      const eyeLine = (head.eyes[0]?.center.y ?? head.center.y) - head.center.y
      const skull = Math.max(head.radius.x, head.radius.z)
      if (cosmeticById.get(items.headwear.id)?.hair === 'capped') {
        headwear.root.scale.setScalar(Math.min(1.35, Math.max(1, hair.crown(eyeLine + 0.03) / (skull * 1.08))))
      }
      this.props(headwear)
    }
    if (items.faceAccessory) this.props(buildFaceGear(this.headFrame, this.anatomy.head, items.faceAccessory.id, tints('faceAccessory')))
    if (items.back) this.props(buildBackItem(this.spineFrame, items.back.id, tints('back'), this.shoulders, this.chest))
    if (items.charm) {
      for (const katana of this.mounts.katanas ?? []) {
        const charm = buildCharm(katana, items.charm.id, tints('charm')) as PropBuild & { ornament: Mesh }
        this.loose.add(charm.root)
        this.parts.push(charm.root)
        for (const chain of charm.chains) this.track(chain)
        this.ornaments.push({ mesh: charm.ornament, chain: charm.chains[0].chain })
      }
    }
    if (items.gunbot && this.mounts.gunbot) {
      const top = this.gunbotMount()
      const gear = buildGunbotGear(items.gunbot.id, tints('gunbot'), top.size)
      gear.root.position.copy(top.position)
      if (gear.root.userData.underneath) gear.root.position.set(top.position.x, top.position.y - top.size * 0.75, top.position.z + top.size * 0.42)
      this.mounts.gunbot.add(gear.root)
      this.parts.push(gear.root)
      this.spinners.push(...gear.spinners)
    }
    this.collectMaterials()
  }

  /** Called after the rig is animated and before world matrices are taken; `poise` is how idle the pilot is, 0 to 1. */
  pose(poise = 0) {
    this.stance.apply(poise)
  }

  /** Called before the rig is animated again, so the poise layer never accumulates. */
  unpose() { this.stance.restore() }

  /** Called once per frame after the rig is posed. */
  update(elapsed: number) {
    this.face.update(elapsed)
    for (const { chain, mesh } of this.chains) {
      chain.update(elapsed)
      mesh.refresh()
    }
    for (const spinner of this.spinners) spinner.rotation.y += elapsed * 18
    if (this.ornaments.length) {
      this.loose.updateWorldMatrix(true, false)
      const inverse = new Matrix4().copy(this.loose.matrixWorld).invert()
      for (const { mesh, chain } of this.ornaments) {
        mesh.position.copy(chain.points[chain.points.length - 1]).applyMatrix4(inverse)
      }
    }
  }

  /** Drops springs to their rest shape, after a teleport or respawn. */
  settle() {
    for (const { chain, mesh } of this.chains) {
      chain.reset()
      mesh.refresh()
    }
  }

  express(expression: Expression, seconds: number) { this.face.express(expression, seconds) }
  knockout() { this.face.knockout() }
  resetFace() { this.face.reset() }

  dispose() {
    this.clear()
    this.faceMaterial.dispose()
    this.loose.removeFromParent()
    for (const frame of [this.headFrame, this.spineFrame, ...this.thighFrames, ...this.calfFrames]) {
      disposeTree(frame)
      frame.removeFromParent()
    }
  }

  private gunbotMount() {
    if (this.gunbotTop) return this.gunbotTop
    const gunbot = this.mounts.gunbot!
    gunbot.updateWorldMatrix(true, true)
    const box = new Box3().setFromObject(gunbot, true)
    const inverse = new Matrix4().copy(gunbot.matrixWorld).invert()
    const top = new Vector3((box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2).applyMatrix4(inverse)
    const side = new Vector3(box.max.x, box.max.y, box.max.z).applyMatrix4(inverse).sub(new Vector3(box.min.x, box.max.y, box.min.z).applyMatrix4(inverse))
    this.gunbotTop = { position: top, size: Math.max(Math.abs(side.x), Math.abs(side.z)) }
    return this.gunbotTop
  }

  private add(mesh: Object3D, parent: Object3D) {
    parent.add(mesh)
    this.parts.push(mesh)
  }

  private props(build: PropBuild) {
    if (build.root.children.length) this.parts.push(build.root)
    else build.root.removeFromParent()
    for (const chain of build.chains) this.track(chain)
    this.spinners.push(...build.spinners)
    // Limb extras parent their pieces straight to limb frames.
    for (const frame of [...this.thighFrames, ...this.calfFrames]) {
      for (const child of frame.children) if (!this.parts.includes(child)) this.parts.push(child)
    }
  }

  private track(chain: Chain) {
    this.loose.add(chain.mesh)
    this.chains.push(chain)
    chain.chain.reset()
  }

  private clear() {
    for (const part of this.parts) {
      disposeTree(part)
      part.removeFromParent()
    }
    for (const { mesh } of this.chains) {
      disposeTree(mesh)
      mesh.removeFromParent()
    }
    this.parts.length = 0
    this.chains = []
    this.spinners = []
    this.ornaments = []
  }

  private collectMaterials() {
    const found = new Set<CelMaterial>()
    const visit = (root: Object3D) => root.traverse(node => {
      const material = (node as Mesh).material
      for (const entry of Array.isArray(material) ? material : [material]) if (entry instanceof CelMaterial) found.add(entry)
    })
    for (const part of this.parts) visit(part)
    visit(this.loose)
    this.flashable = [...found]
  }
}

type ClothingSlot = 'legwear' | 'bottoms' | 'top' | 'shoes' | 'outerwear'

/**
 * Each garment's recipe at its fit, adjusted so layers stay in order whatever
 * the fits: outerwear falls at least as far as the top beneath it and sits
 * outside it, and trousers tuck into footwear that comes up the leg.
 */
function layered(items: Appearance['items']) {
  const recipes: Partial<Record<ClothingSlot, ReturnType<typeof garmentRecipe>>> = {}
  for (const slot of ['legwear', 'bottoms', 'top', 'shoes', 'outerwear'] as const) {
    const worn: WornItem | undefined = items[slot]
    if (worn) recipes[slot] = garmentRecipe(worn.id, fitOf(worn.id, worn.fit))
  }
  const under = recipes.top?.shells[0]
  for (const shell of recipes.outerwear?.shells ?? []) {
    if (!under) break
    const drape = { ...shell.drape }
    drape.torso = Math.max(drape.torso ?? 0, under.drape?.torso ?? 0)
    drape.sleeves = Math.max(drape.sleeves ?? 0, under.drape?.sleeves ?? 0)
    shell.drape = drape
    shell.thickness = Math.max(shell.thickness, under.thickness + 0.006)
    shell.smooth = Math.max(shell.smooth ?? 0, under.smooth ?? 0)
  }
  const rim = recipes.shoes?.shells[0]?.rim
  if (rim !== undefined) {
    for (const shell of recipes.bottoms?.shells ?? []) {
      if (shell.inseam !== undefined && shell.inseam > rim + 0.06) shell.inseam = rim + 0.06
    }
  }
  return recipes as Partial<Record<ClothingSlot, { shells: ShellRecipe[]; skirt?: ReturnType<typeof garmentRecipe>['skirt'] }>>
}

function faceStyle(appearance: Appearance) {
  return {
    eyes: appearance.eyes, eyeColor: eyeColors[appearance.eyeColor], brows: appearance.brows, marks: appearance.marks,
    hairColor: dyes[appearance.hairColor],
  }
}
