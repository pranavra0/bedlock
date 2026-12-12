import {
  Box3, Group, LOD, Matrix3, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, SkinnedMesh, Vector3,
  type BufferGeometry,
} from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { companionOutline, pilotFinish, pilotOutline, type ActorOutline } from '../character/lighting'
import { PilotSkinMaterial } from '../character/outfit/skin'
import { applyPilotProportions } from '../character/pilot-proportions'
import { CelMaterial } from '../environment/materials'
import type { PilotWeapon } from '../../../packages/content/weapons/pilot'
import { batchPaintedPanels } from './paint-batches'

const loader = new GLTFLoader()
const models = new Map<string, GLTF>()
const clipHips = new Vector3()
const filenames = ['pilot', 'pilot-b', 'hair', 'drone', 'katana', 'rifle', 'smg', 'shotgun', 'precision', 'launcher', 'capsule', 'health',
  'support', 'supply-dropship', 'rigs', 'flamingo', 'crates', 'spike-ball']
const combatModels = new Set(['pilot', 'pilot-b', 'drone', 'katana', 'rifle', 'smg', 'shotgun', 'precision', 'launcher', 'rigs', 'flamingo', 'spike-ball'])
const sceneryRim = new Map([['support', 0.18], ['supply-dropship', 0.63]])

const outlineMaterials = new Map<CelMaterial, ActorOutline>()

export async function loadModels(names: readonly string[] = filenames) {
  await Promise.all(names.map(async name => {
    const asset = await loader.loadAsync(import.meta.env.BASE_URL + 'models/' + name + '.glb')
    const body = name === 'pilot' ? 'a' : name === 'pilot-b' ? 'b' : undefined
    if (body === 'a') clipHips.copy(asset.scene.getObjectByName('pelvis')!.position)
    if (body) applyPilotProportions(asset.scene, body)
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
          const surface = body ? pilotFinish(source) : finish
          const parameters = {
            name: source.name, color: source.color, map: source.map, vertexColors: source.vertexColors, side: source.side,
            transparent: source.transparent, alphaTest: source.alphaTest, opacity: source.opacity,
            emissive: source.emissive, emissiveIntensity: source.emissiveIntensity, emissiveMap: source.emissiveMap,
          }
          material = surface === 'skin' ? new PilotSkinMaterial(parameters) : new CelMaterial(parameters, surface)
          const outline = body && typeof surface !== 'number' ? pilotOutline(surface, source)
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

export const animationClips = (name: 'pilot' | 'drone' | 'flamingo') => models.get(name)!.animations

/** The pelvis offset used by the pilot clips before the display bodies are fitted. */
export const pilotClipHips = () => clipHips

/** A loaded model's own scene, shared: read from it, never add it to the world. */
export const modelScene = (name: string) => models.get(name)!.scene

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
  pistol: [0.42, -Math.PI / 2], smg: [0.6, -Math.PI / 2], shotgun: [0.48, 0],
  sniper: [0.94, -Math.PI / 2], launcher: [0.68, Math.PI],
}
const weapons = new Map<PilotWeapon, Group>()
export const weaponLength = (id: PilotWeapon) => weaponSize[id][0]

/**
 * Replaces every skinned mesh under root with a static mesh in its posed shape.
 * Weapons are rigid props: measured and drawn as skins, their unskinned
 * geometry and their posed geometry disagree, and the gun lands off its mount.
 */
function bakeSkins(root: Object3D) {
  root.updateMatrixWorld(true)
  const skins: SkinnedMesh[] = []
  root.traverse(node => { if ((node as SkinnedMesh).isSkinnedMesh) skins.push(node as SkinnedMesh) })
  const blend = new Matrix4()
  const bone = new Matrix4()
  const skin = new Matrix4()
  const normalMatrix = new Matrix3()
  const point = new Vector3()
  for (const mesh of skins) {
    const { skeleton, bindMatrix, bindMatrixInverse } = mesh
    const geometry = mesh.geometry.clone()
    const position = geometry.getAttribute('position')
    const normal = geometry.getAttribute('normal')
    const index = geometry.getAttribute('skinIndex')
    const weight = geometry.getAttribute('skinWeight')
    for (let vertex = 0; vertex < position.count; vertex++) {
      blend.multiplyScalar(0)
      for (let influence = 0; influence < 4; influence++) {
        const w = weight.getComponent(vertex, influence)
        if (!w) continue
        const joint = index.getComponent(vertex, influence)
        bone.multiplyMatrices(skeleton.bones[joint].matrixWorld, skeleton.boneInverses[joint])
        for (let element = 0; element < 16; element++) blend.elements[element] += bone.elements[element] * w
      }
      skin.multiplyMatrices(bindMatrixInverse, blend).multiply(bindMatrix)
      point.fromBufferAttribute(position, vertex).applyMatrix4(skin)
      position.setXYZ(vertex, point.x, point.y, point.z)
      if (normal) {
        point.fromBufferAttribute(normal, vertex).applyMatrix3(normalMatrix.getNormalMatrix(skin)).normalize()
        normal.setXYZ(vertex, point.x, point.y, point.z)
      }
    }
    geometry.deleteAttribute('skinIndex')
    geometry.deleteAttribute('skinWeight')
    geometry.computeBoundingBox()
    geometry.computeBoundingSphere()
    const rigid = new Mesh(geometry, mesh.material)
    rigid.name = mesh.name
    rigid.position.copy(mesh.position)
    rigid.quaternion.copy(mesh.quaternion)
    rigid.scale.copy(mesh.scale)
    mesh.parent!.add(rigid)
    mesh.removeFromParent()
  }
}

export function weaponModel(id: PilotWeapon) {
  let normalized = weapons.get(id)
  if (!normalized) {
    const src = model(id === 'pistol' ? 'rifle' : id === 'sniper' ? 'precision' : id, true)
    bakeSkins(src)
    if (id === 'launcher') src.getObjectByName('Turret_Cannon_Base')?.removeFromParent()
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
  return normalized.clone(true)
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
