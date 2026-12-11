import { Box3, Group, Matrix4, Mesh, Vector3, type MeshBasicMaterial, type Object3D } from 'three'
import { appearanceKey, type Appearance, type WornItem } from '../../../../packages/content/cosmetics/appearance'
import type { GearSlot } from '../../../../packages/content/cosmetics/catalog'
import { dyes, eyeColors, skinTones } from '../../../../packages/content/cosmetics/palette'
import { CelMaterial } from '../../environment/materials'
import {
  buildBackItem, buildCharm, buildFaceGear, buildGarmentExtras, buildGunbotGear, buildHeadwear, buildLimbExtras, type PropBuild,
} from './accessories'
import { Anatomy, pilotBody } from './anatomy'
import { FaceDriver, faceMesh, type Expression } from './face'
import { buildShell, buildSkirt, fitOf, garmentPaint, garmentRecipe, layerOf } from './garments'
import { buildHair } from './hair'
import { buildTrackBoots } from './track-boot'
import { Stance } from './stance'
import { disposeTree } from './paint'
import { Harness } from './harness'
import { PilotSkinMaterial } from './skin'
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
  private skirts: ReturnType<typeof buildSkirt>[] = []
  private spinners: Object3D[] = []
  private ornaments: { mesh: Object3D; chain: SpringChain }[] = []
  private readonly face: FaceDriver
  private readonly stance: Stance
  private readonly faceMaterial: MeshBasicMaterial
  private readonly shoulders: number
  private readonly chest: number
  private flashable: CelMaterial[] = []
  private key?: string
  private readonly spineOrigin: Vector3
  /** The flight rig mounts here, on the harness back plate. */
  readonly rigMount = new Group()
  private harness?: Harness
  private harnessClearance = 0
  private clearance = 0
  private rigColor?: number
  private patchTiles: { colors: readonly number[]; glow: boolean } = { colors: [], glow: false }
  private backItem?: Object3D
  private backChains: Object3D[] = []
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
    this.spineOrigin = new Vector3(girth.center.x, spine.y, girth.center.z)
    this.spineFrame = this.anatomy.frame('spine_03', this.spineOrigin)
    this.rigMount.name = 'outfit:rig'
    this.spineFrame.add(this.rigMount)
    this.thighFrames = ['thigh_l', 'thigh_r'].map(name => this.anatomy.frame(name, this.anatomy.bindPosition(name)))
    this.calfFrames = ['calf_l', 'calf_r'].map(name => this.anatomy.frame(name, this.anatomy.bindPosition(name)))
    this.stance = new Stance(this.anatomy)
    this.loose.name = 'outfit:loose'
    pilot.add(this.loose)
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
    const body = this.anatomy.body
    const bodyMaterial = body.material
    if (bodyMaterial instanceof PilotSkinMaterial) bodyMaterial.dye(skinTones[appearance.skin], dyes[appearance.base])
    this.face.restyle(faceStyle(appearance))
    const items = appearance.items
    const tints = (slot: GearSlot) => items[slot]!.tints.map(index => dyes[index])
    const headBone = this.anatomy.bindPosition('Head').sub(this.anatomy.head.center)
    const hair = buildHair(this.headFrame, headBone, body.userData.faceWidth as number, appearance.hair, dyes[appearance.hairColor],
      dyes[appearance.hairTip])
    this.parts.push(hair.root)
    for (const { chain, tube } of hair.chains) this.track({ chain, mesh: tube })

    const recipes = layered(items)
    // The harness sits over the outermost layer on the torso.
    this.clearance = 0.006 + Math.max(0, ...(['top', 'outerwear'] as const).flatMap(slot =>
      (recipes[slot]?.shells ?? []).map(shell => shell.thickness + (shell.drape?.torso ?? 0) * 0.012)))
    for (const slot of ['legwear', 'bottoms', 'top', 'shoes', 'outerwear'] as const) {
      const worn = items[slot]
      const recipe = recipes[slot]
      if (!worn || !recipe) continue
      const colors = tints(slot)
      if (worn.id === 'relay-boots') this.add(buildTrackBoots(this.anatomy, colors), this.pilot)
      const paint = garmentPaint(worn.id, colors)
      for (const shell of recipe.shells) this.add(buildShell(this.anatomy, shell, paint, layerOf[slot]), this.pilot)
      if (recipe.skirt) {
        const skirt = buildSkirt(this.anatomy, recipe.skirt, { ...paint, trimWidth: 0.010 }, layerOf[slot])
        this.parts.push(skirt.frame)
        this.skirts.push(skirt)
      }
      this.props(buildGarmentExtras(this.spineFrame, worn.id, colors, this.shoulders, this.chest))
      this.props(buildLimbExtras({
        thigh: this.thighFrames.map((frame, index) => ({ frame, side: index ? -1 : 1 })),
        calf: this.calfFrames.map((frame, index) => ({ frame, side: index ? -1 : 1 })),
      }, worn.id, colors))
    }
    if (items.headwear) {
      this.props(buildHeadwear(this.headFrame, this.anatomy.head, hair.crown, items.headwear.id, tints('headwear')))
    }
    if (items.faceAccessory) this.props(buildFaceGear(this.headFrame, this.anatomy.head, items.faceAccessory.id, tints('faceAccessory')))
    this.backItem = undefined
    this.backChains = []
    if (items.back) {
      const back = buildBackItem(this.spineFrame, items.back.id, tints('back'), this.shoulders, this.chest)
      this.props(back)
      this.backItem = back.root
      this.backChains = back.chains.map(({ mesh }) => mesh)
    }
    this.wearRig(this.rigColor)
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

  /**
   * Straps the harness on for a flight rig in its colour, or takes it off. A cosmetic back item hides while a rig is
   * worn, since both sit on the upper back. The harness stays on without a rig while it carries patch tiles.
   */
  wearRig(color: number | undefined) {
    this.rigColor = color
    if (this.backItem) this.backItem.visible = color === undefined
    for (const mesh of this.backChains) mesh.visible = color === undefined
    this.fitHarness()
  }

  /** Patch tiles on the harness straps, one color per patch; `glow` for a pilot carrying a big pile. */
  wearPatches(colors: readonly number[], glow: boolean) {
    this.patchTiles = { colors, glow }
    this.fitHarness()
  }

  private fitHarness() {
    const color = this.rigColor
    const tiles = this.patchTiles
    if (color === undefined && !tiles.colors.length) {
      if (this.harness) this.harness.root.visible = false
      return
    }
    if (!this.harness || this.harnessClearance !== this.clearance) {
      this.harness?.dispose()
      this.harness = new Harness(this.anatomy, this.spineFrame, this.spineOrigin, this.clearance)
      this.harnessClearance = this.clearance
      this.rigMount.position.copy(this.harness.mount)
    }
    this.harness.root.visible = true
    this.harness.setAccent(color ?? 0xffffff)
    this.harness.showTiles(tiles.colors, tiles.glow)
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
    for (const skirt of this.skirts) skirt.update()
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
    // The rig model belongs to the caller; the harness is ours.
    this.rigMount.clear()
    this.harness?.dispose()
    this.harness = undefined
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
    this.skirts = []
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
 * the fits: outerwear clears the top beneath it, and trousers tuck into
 * footwear that comes up the leg.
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
  const rim = recipes.shoes?.tuckAt ?? recipes.shoes?.shells[0]?.rim
  if (rim !== undefined) {
    for (const shell of recipes.bottoms?.shells ?? []) {
      if (shell.inseam !== undefined && shell.inseam > rim + 0.06) shell.inseam = rim + 0.06
    }
  }
  return recipes
}

function faceStyle(appearance: Appearance) {
  return {
    eyes: appearance.eyes, eyeColor: eyeColors[appearance.eyeColor], brows: appearance.brows, marks: appearance.marks,
    hairColor: dyes[appearance.hairColor],
  }
}
