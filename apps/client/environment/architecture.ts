import { BufferGeometry, Float32BufferAttribute, Quaternion } from 'three'
import { roadMesh } from '../../../packages/shared/physics/road'
import type { StageRoad, StageSolid, StageTone } from '../../../packages/shared/physics/stage'
import type { EnvironmentKit, KitFrame } from './kit'
import type { Finish } from './materials'

const faces: Record<StageTone, Finish> = {
  floor: 'pavement', bank: 'bank', ledge: 'concrete', ramp: 'ramp', steel: 'steel', deck: 'asphalt', wall: 'concrete',
  facade: 'facade', oxide: 'hazard',
}

const plainFaces: Partial<Record<StageTone, Finish>> = {
  facade: 'plainFacade', oxide: 'plainOxide', steel: 'plainSteel', ramp: 'plainRamp',
}

export function addStageSolid(kit: EnvironmentKit, solid: StageSolid, appearance: 'standard' | 'plain' | 'graybox') {
  const { tone } = solid
  const graybox = appearance === 'graybox'
  const finish = graybox ? 'concrete' : (appearance === 'plain' ? plainFaces[tone] : undefined) ?? faces[tone]
  if ('vertices' in solid) {
    kit.hull(finish, solid)
    return
  }
  const { center, rotation, size } = solid
  const { x: w, y: h, z: d } = size
  const frame = kit.frame(center.x, center.y, center.z, rotation && new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w))
  if ('edgeRise' in solid) {
    addRoad(frame, solid, graybox, appearance === 'plain' ? 'plainRoadConcrete' : 'roadConcrete')
    return
  }
  frame.part(finish, [0, 0, 0], [w, h, d], tone !== 'floor')
  if (graybox || tone === 'floor') return
  if (tone === 'ramp') {
    for (const side of [-1, 1]) {
      const x = side * w / 2
      frame.stroke([[x, h / 2, -d / 2], [x, h / 2, d / 2]], .64)
      const skirt = Math.min(1.1, w * .13)
      frame.part('steel', [side * (w / 2 - skirt / 2 - .08), h / 2 + .0045, 0], [skirt, .007, d - .06])
      frame.part('lane', [side * (w / 2 - .20), h / 2 + .011, 0], [.09, .006, d - .12])
    }
    return
  }
  if (tone === 'deck') {
    const x = w / 2, y = h / 2, z = d / 2
    frame.stroke([[-x, y, -z], [x, y, -z], [x, y, z], [-x, y, z], [-x, y, -z]], .73)
  }
  const edge = tone === 'ledge' && Math.max(w, d) > 50 ? 'hazard' : 'trim'
  if (tone === 'ledge' || tone === 'deck') {
    for (const side of [-1, 1]) {
      frame.part(edge, [0, h / 2 + 0.008, side * (d / 2 - 0.05)], [w, 0.01, Math.min(d, 0.08)])
      frame.part(edge, [side * (w / 2 - 0.05), h / 2 + 0.009, 0], [Math.min(w, 0.08), 0.01, d])
    }
  }
}

function addRoad(frame: KitFrame, road: StageRoad, graybox: boolean, shellFinish: Finish) {
  const { vertices, asphalt, stripes, shoulders, shell } = roadMesh(road)
  if (graybox) {
    frame.hull('concrete', { vertices, faces: [...asphalt, ...stripes, ...shoulders, ...shell] })
    return
  }
  // Share the top normals across paint and pavement while keeping the slab edges sharp.
  const top = new BufferGeometry().setIndex([...asphalt, ...stripes, ...shoulders])
    .setAttribute('position', new Float32BufferAttribute(vertices.flatMap(({ x, y, z }) => [x, y, z]), 3))
  top.computeVertexNormals()
  const normals = top.getAttribute('normal')
  frame.hull('asphalt', { vertices, faces: asphalt }, normals)
  frame.hull('roadPaint', { vertices, faces: stripes }, normals)
  frame.hull('roadConcrete', { vertices, faces: shoulders }, normals)
  frame.hull(shellFinish, { vertices, faces: shell })
  const { y: thickness, z: length } = road.size
  const count = Math.max(1, Math.round(length / 6.4))
  const spacing = length / count
  for (let dash = 0; dash < count; dash++) {
    frame.part('roadPaint', [0, thickness / 2 + .004, (dash + .5) * spacing - length / 2],
      [.17, .006, Math.min(2.7, spacing * .44)])
  }
}
