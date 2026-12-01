import { Float32BufferAttribute, Mesh, SkinnedMesh, type BufferGeometry } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { CelMaterial } from '../environment/materials'

type PaintedMesh = Mesh<BufferGeometry, CelMaterial>

// Sibling panels of the same finish share a draw while keeping their individual paint colors.
export function batchPaintedPanels(panels: readonly PaintedMesh[], finish: 'armor' | 'suit' | 'gear') {
  const [first] = panels
  if (panels.length < 2 || !first.parent) return
  const skin = first instanceof SkinnedMesh ? first : undefined
  first.updateMatrix()
  for (const panel of panels) {
    const { material } = panel
    panel.updateMatrix()
    if (panel.parent !== first.parent || !panel.matrix.equals(first.matrix)
      || (panel instanceof SkinnedMesh && panel.skeleton) !== (skin?.skeleton ?? false)) return
    if (material.map || material.vertexColors || material.transparent || material.alphaTest || material.emissiveMap
      || material.emissive.getHex() || material.side !== first.material.side) return
  }

  const sources = panels.map(({ material, geometry }) => {
    const copy = geometry.clone()
    const color = new Float32Array(3 * geometry.getAttribute('position').count)
    for (let offset = 0; offset < color.length; offset += 3) material.color.toArray(color, offset)
    copy.setAttribute('color', new Float32BufferAttribute(color, 3))
    return copy
  })
  const geometry = mergeGeometries(sources)
  sources.forEach(source => source.dispose())
  if (!geometry) return

  const material = new CelMaterial(undefined, finish).copy(first.material)
  material.color.setHex(0xffffff)
  material.vertexColors = true
  const batch = skin ? new SkinnedMesh(geometry, material) : new Mesh(geometry, material)
  if (skin && batch instanceof SkinnedMesh) {
    batch.bind(skin.skeleton, skin.bindMatrix)
    batch.bindMode = skin.bindMode
  }
  batch.name = first.name
  batch.position.copy(first.position)
  batch.quaternion.copy(first.quaternion)
  batch.scale.copy(first.scale)
  first.parent.add(batch)
  panels.forEach(panel => panel.removeFromParent())
  return material
}
