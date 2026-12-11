import { BufferGeometry, Float32BufferAttribute, Quaternion } from 'three'
import { heightfieldMesh } from '../../../packages/shared/physics/heightfield'
import { roadMesh, sweepMesh } from '../../../packages/shared/physics/road'
import type { StageRoad, StageSolid, StageSweep, StageTone } from '../../../packages/shared/physics/stage'
import type { EnvironmentKit, KitFrame } from './kit'
import type { Finish } from './materials'

const faces: Record<StageTone, Finish> = {
  floor: 'pavement', bank: 'bank', ledge: 'concrete', ramp: 'ramp', steel: 'steel', deck: 'asphalt', wall: 'concrete',
  facade: 'facade', oxide: 'hazard', terrain: 'terrain', cliff: 'cliff',
}

const plainFaces: Partial<Record<StageTone, Finish>> = {
  facade: 'plainFacade', oxide: 'plainOxide', steel: 'plainSteel', ramp: 'plainRamp',
}

/**
 * `paint` replaces the tone's finish on every face, as a blockout region color. A `smooth` hull shades smooth wherever
 * its faces share a vertex, so a column reads round while its caps, with their own vertices, stay flat.
 */
export function addStageSolid(kit: EnvironmentKit, solid: StageSolid, appearance: 'standard' | 'plain' | 'graybox', paint?: Finish,
  smooth = false) {
  const { tone } = solid
  const graybox = appearance === 'graybox'
  const finish = paint ?? (graybox ? 'concrete' : (appearance === 'plain' ? plainFaces[tone] : undefined) ?? faces[tone])
  if (paint && 'path' in solid) {
    const { vertices, asphalt, stripes, shoulders, shell } = sweepMesh(solid)
    kit.hull(paint, { vertices, faces: [...asphalt, ...stripes, ...shoulders, ...shell] })
    return
  }
  if ('heights' in solid) {
    const { vertices, faces } = heightfieldMesh(solid)
    // Smooth normals let the shader blend grass into sand across the slope.
    const ground = new BufferGeometry().setIndex(faces)
      .setAttribute('position', new Float32BufferAttribute(vertices.flatMap(({ x, y, z }) => [x, y, z]), 3))
    ground.computeVertexNormals()
    kit.hull(finish, { vertices, faces }, undefined, graybox ? undefined : ground.getAttribute('normal'))
    return
  }
  if ('vertices' in solid) {
    if (!smooth || graybox) {
      kit.hull(finish, solid)
      return
    }
    const geometry = new BufferGeometry().setIndex([...solid.faces])
      .setAttribute('position', new Float32BufferAttribute(solid.vertices.flatMap(({ x, y, z }) => [x, y, z]), 3))
    geometry.computeVertexNormals()
    kit.hull(finish, solid, undefined, geometry.getAttribute('normal'))
    return
  }
  if ('path' in solid) {
    addSweep(kit, solid, graybox, appearance === 'plain' ? 'plainRoadConcrete' : 'roadConcrete')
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
  if (graybox || paint || tone === 'floor') return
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

function addSweep(kit: EnvironmentKit, sweep: StageSweep, graybox: boolean, shellFinish: Finish) {
  const { vertices, asphalt, stripes, shoulders, shell } = sweepMesh(sweep)
  if (graybox) {
    kit.hull('concrete', { vertices, faces: [...asphalt, ...stripes, ...shoulders, ...shell] })
    return
  }
  const top = new BufferGeometry().setIndex([...asphalt, ...stripes, ...shoulders])
    .setAttribute('position', new Float32BufferAttribute(vertices.flatMap(({ x, y, z }) => [x, y, z]), 3))
  top.computeVertexNormals()
  const normals = top.getAttribute('normal')
  if (sweep.profile !== 'road') {
    // Pipes read as one poured surface.
    kit.hull(shellFinish, { vertices, faces: [...asphalt, ...stripes, ...shoulders] }, undefined, normals)
    kit.hull(shellFinish, { vertices, faces: shell })
    return
  }
  kit.hull('asphalt', { vertices, faces: asphalt }, undefined, normals)
  kit.hull('roadPaint', { vertices, faces: stripes }, undefined, normals)
  kit.hull('roadConcrete', { vertices, faces: shoulders }, undefined, normals)
  kit.hull(shellFinish, { vertices, faces: shell })
  addCenterDashes(kit, sweep.path)
}

/** Paint dashes along a curved centerline, one every 6.4 units of travel. */
function addCenterDashes(kit: EnvironmentKit, path: StageSweep['path']) {
  const dash = 2.7, spacing = 6.4, half = .085, lift = .006
  const dashes: { x: number; y: number; z: number }[] = []
  const faces: number[] = []
  let travelled = 0
  let next = spacing / 2
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i]
    const span = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
    if (span < 1e-6) continue
    const along = { x: (b.x - a.x) / span, y: (b.y - a.y) / span, z: (b.z - a.z) / span }
    const flat = Math.hypot(along.x, along.z) || 1
    const side = { x: along.z / flat * half, z: -along.x / flat * half }
    while (next <= travelled + span) {
      const t = next - travelled
      const length = Math.min(dash / 2, t, travelled + span - next)
      const center = { x: a.x + along.x * t, y: a.y + along.y * t + lift, z: a.z + along.z * t }
      const base = dashes.length
      for (const [s, l] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        dashes.push({ x: center.x + side.x * s + along.x * length * l, y: center.y + along.y * length * l,
          z: center.z + side.z * s + along.z * length * l })
      }
      faces.push(base, base + 2, base + 1, base + 1, base + 2, base + 3)
      next += spacing
    }
    travelled += span
  }
  if (faces.length) kit.hull('roadPaint', { vertices: dashes, faces })
}
