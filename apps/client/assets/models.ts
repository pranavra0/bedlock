import {
  Box3, Group, LOD, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, SkinnedMesh, Vector3, type BufferGeometry,
} from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { companionOutline, pilotFinish, pilotOutline, type ActorOutline } from '../character/lighting'
import { CelMaterial } from '../environment/materials'
import type { PilotWeapon } from '../../../packages/content/weapons/pilot'
import { batchPaintedPanels } from './paint-batches'

const loader = new GLTFLoader()
const models = new Map<string, GLTF>()
const filenames = ['pilot', 'hair', 'drone', 'katana', 'rifle', 'smg', 'shotgun', 'precision', 'launcher', 'capsule', 'health',
  'support', 'supply-dropship']
const combatModels = new Set(['pilot', 'drone', 'katana', 'rifle', 'smg', 'shotgun', 'precision', 'launcher'])
const sceneryRim = new Map([['support', 0.18], ['supply-dropship', 0.63]])

const outlineMaterials = new Map<CelMaterial, ActorOutline>()

export async function loadModels(names: readonly string[] = filenames) {
  await Promise.all(names.map(async name => {
    const asset = await loader.loadAsync(import.meta.env.BASE_URL + 'models/' + name + '.glb')
    const finish = combatModels.has(name) ? 'gear' : sceneryRim.get(name) ?? 1
    const palette = new Map<MeshStandardMaterial, CelMaterial | MeshBasicMaterial>()
    const panels: Mesh<BufferGeometry, CelMaterial>[] = []
    asset.scene.traverse(node => {
      if (!(node instanceof Mesh)) return
      const toon = (source: MeshStandardMaterial) => {
        let material = palette.get(source)
        if (!material) {
          if (name === 'supply-dropship' && source.name === 'Dropship lights') {
            material = new MeshBasicMaterial({ vertexColors: true, side: source.side })
            palette.set(source, material)
            return material
          }
          const surface = name === 'pilot' ? pilotFinish(source) : name === 'hair' ? 'hair' : finish
          material = new CelMaterial({
            name: source.name, color: source.color, map: source.map, vertexColors: source.vertexColors, side: source.side,
            transparent: source.transparent, alphaTest: source.alphaTest, opacity: source.opacity,
            emissive: source.emissive, emissiveIntensity: source.emissiveIntensity, emissiveMap: source.emissiveMap,
          }, surface)
          const outline = name === 'pilot' && typeof surface !== 'number' ? pilotOutline(surface, source)
            : name === 'drone' ? companionOutline(source) : undefined
          if (outline) outlineMaterials.set(material, outline)
          palette.set(source, material)
        }
        return material
      }
      node.material = Array.isArray(node.material) ? node.material.map(toon) : toon(node.material)
      if (!(node.material instanceof CelMaterial)) return
      if (name === 'katana') {
        panels.push(node as Mesh<BufferGeometry, CelMaterial>)
      }
    })
    batchPaintedPanels(panels, 'gear')
    asset.scene.traverse(skin => {
      if (!(skin instanceof SkinnedMesh)) return
      skin.computeBoundingSphere()
      if (skin.boundingSphere) skin.boundingSphere.radius += 0.55
    })
    models.set(name, asset)
  }))
}

export const animationClips = (name: 'pilot' | 'drone') => models.get(name)!.animations

export function model(name: string, skinned = false) {
  const { scene } = models.get(name)!
  const instance = skinned ? clone(scene) : scene.clone(true)
  if (skinned) {
    const sourceSkins: SkinnedMesh[] = []
    scene.traverse(node => { if ((node as SkinnedMesh).isSkinnedMesh) sourceSkins.push(node as SkinnedMesh) })
    const outlineSkins: { skin: SkinnedMesh; finish: ActorOutline }[] = []
    instance.traverse(skin => {
      if (!(skin instanceof SkinnedMesh)) return
      skin.boundingSphere = sourceSkins.shift()!.boundingSphere?.clone() ?? null
      if (Array.isArray(skin.material)) {
        skin.material = skin.material.map(source => {
          if (!(source instanceof CelMaterial)) return source
          const finish = outlineMaterials.get(source)
          if (finish) outlineSkins.push({ skin, finish })
          return source.clone()
        })
      } else if (skin.material instanceof CelMaterial) {
        const source = skin.material
        skin.material = source.clone()
        const finish = outlineMaterials.get(source)
        if (finish) outlineSkins.push({ skin, finish })
      }
    })
    for (const { skin, finish: { material, range } } of outlineSkins) {
      const outline = new SkinnedMesh(skin.geometry, material)
      outline.bind(skin.skeleton, skin.bindMatrix)
      outline.boundingSphere = skin.boundingSphere?.clone() ?? null
      const lod = new LOD()
      lod.addLevel(outline)
      lod.addLevel(new Object3D(), range)
      skin.add(lod)
    }
  }
  return instance
}

// The barrels point down -Z and terminate at the group origin.
const weaponSize: Record<PilotWeapon, readonly [number, number]> = {
  pistol: [0.42, -Math.PI / 2], rifle: [0.77, -Math.PI / 2], smg: [0.48, Math.PI / 2], shotgun: [0.48, 0],
  precision: [0.94, -Math.PI / 2], launcher: [0.68, Math.PI], revolver: [0.53, -Math.PI / 2], pipe: [0.57, Math.PI],
}
const weapons = new Map<PilotWeapon, Group>()

export function weaponModel(id: PilotWeapon) {
  let normalized = weapons.get(id)
  if (!normalized) {
    const src = model(id === 'pistol' || id === 'revolver' ? 'rifle' : id === 'pipe' ? 'launcher' : id, id === 'shotgun' || id === 'smg')
    if (id === 'launcher' || id === 'pipe') src.getObjectByName('Turret_Cannon_Base')?.removeFromParent()
    const pivot = new Group()
    pivot.rotation.y = weaponSize[id][1]
    pivot.add(src)
    const bounds = new Box3().setFromObject(pivot, true)
    const size = bounds.getSize(new Vector3())
    const scale = weaponSize[id][0] / size.z
    const center = bounds.getCenter(new Vector3())
    normalized = new Group()
    pivot.scale.setScalar(scale)
    pivot.position.set(-center.x * scale, -center.y * scale, -bounds.min.z * scale)
    normalized.add(pivot)
    weapons.set(id, normalized)
  }
  return id === 'shotgun' || id === 'smg' ? clone(normalized) : normalized.clone(true)
}

export function fitModel(object: Object3D, height: number) {
  const box = new Box3().setFromObject(object, true)
  const center = box.getCenter(new Vector3())
  const scale = height / (box.max.y - box.min.y)
  const result = new Group()
  object.position.add(new Vector3(-center.x, -box.min.y, -center.z))
  result.scale.setScalar(scale)
  result.add(object)
  return result
}
