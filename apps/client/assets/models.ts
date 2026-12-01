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
const filenames = ['pilot', 'drone', 'katana', 'rifle', 'smg', 'shotgun', 'precision', 'launcher', 'capsule', 'credits', 'health',
  'support', 'mech-george', 'supply-dropship']
const combatModels = new Set(['pilot', 'drone', 'mech-george', 'katana', 'rifle', 'smg', 'shotgun', 'precision', 'launcher'])
const sceneryRim = new Map([['support', 0.18], ['supply-dropship', 0.63]])

const outlineMaterials = new Map<CelMaterial, ActorOutline>()
const softenedHair = new WeakSet<BufferGeometry>()

function softenHairNormals(geometry: BufferGeometry) {
  if (softenedHair.has(geometry)) return
  const normals = geometry.getAttribute('normal')
  const positions = geometry.getAttribute('position')
  if (!normals || !positions) return
  const radius = 0.035
  const radiusSquared = radius * radius
  const key = (x: number, y: number, z: number) => `${Math.floor(x / radius)},${Math.floor(y / radius)},${Math.floor(z / radius)}`
  const cells = new Map<string, number[]>()
  for (let vertex = 0; vertex < positions.count; vertex++) {
    const cell = key(positions.getX(vertex), positions.getY(vertex), positions.getZ(vertex))
    const contents = cells.get(cell)
    if (contents) contents.push(vertex)
    else cells.set(cell, [vertex])
  }
  const neighbors = Array.from({ length: normals.count }, (_, vertex) => {
    const px = positions.getX(vertex), py = positions.getY(vertex), pz = positions.getZ(vertex)
    const nx = normals.getX(vertex), ny = normals.getY(vertex), nz = normals.getZ(vertex)
    const cx = Math.floor(px / radius), cy = Math.floor(py / radius), cz = Math.floor(pz / radius)
    const nearby: number[] = []
    for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (let z = cz - 1; z <= cz + 1; z++) {
      for (const other of cells.get(`${x},${y},${z}`) ?? []) {
        if (other === vertex) continue
        const dx = positions.getX(other) - px, dy = positions.getY(other) - py, dz = positions.getZ(other) - pz
        if (dx * dx + dy * dy + dz * dz > radiusSquared) continue
        if (nx * normals.getX(other) + ny * normals.getY(other) + nz * normals.getZ(other) < 0.25) continue
        nearby.push(other)
      }
    }
    return nearby
  })
  let from = Float32Array.from(normals.array as ArrayLike<number>)
  let to = new Float32Array(from.length)
  for (let pass = 0; pass < 8; pass++) {
    for (let vertex = 0; vertex < normals.count; vertex++) {
      const offset = vertex * 3
      let x = from[offset] * 0.35, y = from[offset + 1] * 0.35, z = from[offset + 2] * 0.35
      const adjacent = neighbors[vertex]
      const weight = 0.65 / Math.max(1, adjacent.length)
      for (const other of adjacent) {
        const neighbor = other * 3
        x += from[neighbor] * weight
        y += from[neighbor + 1] * weight
        z += from[neighbor + 2] * weight
      }
      const length = Math.hypot(x, y, z) || 1
      to[offset] = x / length
      to[offset + 1] = y / length
      to[offset + 2] = z / length
    }
    ;[from, to] = [to, from]
  }
  normals.array.set(from)
  normals.needsUpdate = true
  softenedHair.add(geometry)
}

export async function loadModels(names: readonly string[] = filenames) {
  await Promise.all(names.map(async name => {
    const asset = await loader.loadAsync(import.meta.env.BASE_URL + 'models/' + name + '.glb')
    const finish = combatModels.has(name) ? 'gear' : sceneryRim.get(name) ?? 1
    const palette = new Map<MeshStandardMaterial, CelMaterial | MeshBasicMaterial>()
    const panels = new Map<'armor' | 'suit' | 'gear', Mesh<BufferGeometry, CelMaterial>[]>()
    asset.scene.traverse(node => {
      if (!(node instanceof Mesh)) return
      const sources = Array.isArray(node.material) ? node.material : [node.material]
      if (name === 'pilot' && sources.some(source => source.name.includes('_HAIR'))) softenHairNormals(node.geometry)
      const toon = (source: MeshStandardMaterial) => {
        let material = palette.get(source)
        if (!material) {
          if (name === 'supply-dropship' && source.name === 'Dropship lights') {
            material = new MeshBasicMaterial({ vertexColors: true, side: source.side })
            palette.set(source, material)
            return material
          }
          const surface = name === 'pilot' ? pilotFinish(source) : finish
          const paint = source.color.clone()
          if (name === 'pilot') {
            const uniform = source.name.includes('Armor | Desaturated brass') ? 0x713c49
              : source.name.includes('Armor | Pale ceramic') ? 0xd9d5ca
                : source.name.includes('Armor | Airforce blue') ? 0x863b49
                  : source.name.includes('Suit | Slate pressure') ? 0x303640
                    : source.name.includes('Suit | Graphite stretch') ? 0x171c23
                      : source.name.includes('Suit | Graphite gloves') ? 0x252b32 : undefined
            if (uniform !== undefined) paint.setHex(uniform)
            if (source.name.includes('_HAIR')) {
              // The embedded maps are smooth color fields; the distance shimmer
              // comes from oblique minification of the sculpted strands.
              if (source.map) source.map.anisotropy = Math.max(source.map.anisotropy, 4)
            }
          }
          material = new CelMaterial({
            name: source.name, color: paint, map: source.map, vertexColors: source.vertexColors, side: source.side,
            transparent: source.transparent, alphaTest: source.alphaTest, opacity: source.opacity,
            emissive: source.emissive, emissiveIntensity: source.emissiveIntensity, emissiveMap: source.emissiveMap,
          }, surface)
          const outline = name === 'pilot' && typeof surface !== 'number' ? pilotOutline(surface, source)
            : name === 'drone' || name === 'mech-george' ? companionOutline(name, source) : undefined
          if (outline) outlineMaterials.set(material, outline)
          palette.set(source, material)
        }
        return material
      }
      node.material = Array.isArray(node.material) ? node.material.map(toon) : toon(node.material)
      if (!(node.material instanceof CelMaterial)) return
      const panelFinish = name === 'katana' || name === 'mech-george' && outlineMaterials.has(node.material)
        ? 'gear' : name === 'pilot' ? pilotFinish(sources[0]) : undefined
      if (panelFinish !== 'armor' && panelFinish !== 'suit' && panelFinish !== 'gear') return
      const parts = panels.get(panelFinish) ?? []
      parts.push(node as Mesh<BufferGeometry, CelMaterial>)
      panels.set(panelFinish, parts)
    })
    for (const [finish, parts] of panels) {
      const material = batchPaintedPanels(parts, finish)
      const outline = outlineMaterials.get(parts[0].material)
      if (material && outline) outlineMaterials.set(material, outline)
    }
    asset.scene.traverse(skin => {
      if (!(skin instanceof SkinnedMesh)) return
      skin.computeBoundingSphere()
      if (skin.boundingSphere) skin.boundingSphere.radius += 0.55
    })
    models.set(name, asset)
  }))
}

export const animationClips = (name: 'pilot' | 'drone' | 'mech-george') => models.get(name)!.animations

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
      if (skin.material instanceof CelMaterial) {
        const finish = outlineMaterials.get(skin.material)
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
  rifle: [0.77, -Math.PI / 2], smg: [0.48, Math.PI / 2], shotgun: [0.48, 0],
  precision: [0.94, -Math.PI / 2], launcher: [0.68, Math.PI],
}
const weapons = new Map<PilotWeapon, Group>()

export function weaponModel(id: PilotWeapon) {
  let normalized = weapons.get(id)
  if (!normalized) {
    const src = model(id, id === 'shotgun' || id === 'smg')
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
