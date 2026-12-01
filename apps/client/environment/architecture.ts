import { Quaternion } from 'three'
import type { StageSolid, StageTone } from '../../../packages/shared/physics/stage'
import type { EnvironmentKit } from './kit'
import type { Finish } from './materials'

const faces: Record<StageTone, Finish> = {
  floor: 'pavement', bank: 'bank', ledge: 'concrete', ramp: 'ramp', steel: 'steel', wall: 'concrete',
  facade: 'facade', oxide: 'hazard',
}

export function addStageSolid(kit: EnvironmentKit, solid: StageSolid, graybox = false) {
  const { tone } = solid
  const finish = graybox ? 'concrete' : faces[tone]
  if ('vertices' in solid) {
    kit.hull(finish, solid)
    return
  }
  const { center, rotation, size } = solid
  const { x: w, y: h, z: d } = size
  const frame = kit.frame(center.x, center.y, center.z, rotation && new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w))
  frame.part(finish, [0, 0, 0], [w, h, d], tone !== 'floor')
  if (graybox || tone === 'floor') return
  if (tone === 'ramp') {
    for (const side of [-1, 1]) {
      frame.part('lane', [side * (w / 2 - 0.18), h / 2 + 0.008, 0], [0.07, 0.01, d - 0.12])
    }
    return
  }
  const edge = tone === 'ledge' && Math.max(w, d) > 50 ? 'hazard' : 'trim'
  if (tone === 'ledge' || tone === 'steel' && center.y > 2 && h < 1.35) {
    for (const side of [-1, 1]) {
      frame.part(edge, [0, h / 2 + 0.008, side * (d / 2 - 0.05)], [w, 0.01, Math.min(d, 0.08)])
      frame.part(edge, [side * (w / 2 - 0.05), h / 2 + 0.009, 0], [Math.min(w, 0.08), 0.01, d])
    }
  }
}
