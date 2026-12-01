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
      const x = side * w / 2
      frame.stroke([[x, h / 2, -d / 2], [x, h / 2, d / 2]], .64)
      const skirt = Math.min(1.1, w * .13)
      frame.part('steel', [side * (w / 2 - skirt / 2 - .08), h / 2 + .0045, 0], [skirt, .007, d - .06])
      frame.part('lane', [side * (w / 2 - .20), h / 2 + .011, 0], [.09, .006, d - .12])
      if (w > 8) {
        for (const z of [-.31, .04, .37]) {
          frame.part('hazard', [side * (w / 2 - .48), h / 2 + .011, z * d], [.47, .007, Math.min(1.7, d * .17)])
        }
      }
    }
    if (w >= 10 && Math.abs(center.x - 19) < 0.1) {
      // Old stenciled flow bars help read the transition onto the kicker and catch deck in flight.
      for (const side of [-1, 1]) {
        frame.part('lane', [side * 1.28, h / 2 + .009, .37 * d], [1.5, .009, .28])
        frame.part('lane', [side * 2.19, h / 2 + .009, .42 * d], [.32, .009, .29])
      }
    }
    return
  }
  if (tone === 'steel' && center.y > 2 && h < 1.35) {
    const x = w / 2, y = h / 2, z = d / 2
    frame.stroke([[-x, y, -z], [x, y, -z], [x, y, z], [-x, y, z], [-x, y, -z]], .73)
  }
  const edge = tone === 'ledge' && Math.max(w, d) > 50 ? 'hazard' : 'trim'
  if (tone === 'ledge' || tone === 'steel' && center.y > 2 && h < 1.35) {
    for (const side of [-1, 1]) {
      frame.part(edge, [0, h / 2 + 0.008, side * (d / 2 - 0.05)], [w, 0.01, Math.min(d, 0.08)])
      frame.part(edge, [side * (w / 2 - 0.05), h / 2 + 0.009, 0], [Math.min(w, 0.08), 0.01, d])
    }
  }
}
