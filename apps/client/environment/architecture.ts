import { Quaternion } from 'three'
import type { StageBox } from '../../../packages/shared/physics/stage'
import type { EnvironmentKit } from './kit'
import type { Finish } from './materials'

const faces: Record<StageBox['tone'], Finish> = {
  floor: 'pavement', ledge: 'concrete', ramp: 'ramp', steel: 'steel', wall: 'concrete', facade: 'facade',
}

export function addStageBox(kit: EnvironmentKit, { center, rotation, size, tone }: StageBox) {
  const { x: w, y: h, z: d } = size
  const frame = kit.frame(center.x, center.y, center.z, rotation && new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w))
  frame.part(faces[tone], [0, 0, 0], [w, h, d], 'box', undefined, tone !== 'floor')
  if (tone === 'floor') return
  if (tone === 'ramp') {
    for (const side of [-1, 1]) {
      frame.part('lane', [side * (w / 2 - 0.18), h / 2 + 0.008, 0], [0.07, 0.01, d - 0.12])
    }
    return
  }
  const edge = tone === 'ledge' && Math.max(w, d) > 50 ? 'hazard' : 'trim'
  if (tone === 'ledge' || tone === 'steel' && center.y > 2 && h < 0.8) {
    for (const side of [-1, 1]) {
      frame.part(edge, [0, h / 2 + 0.008, side * (d / 2 - 0.05)], [w, 0.01, Math.min(d, 0.08)])
      frame.part(edge, [side * (w / 2 - 0.05), h / 2 + 0.009, 0], [Math.min(w, 0.08), 0.01, d])
    }
  }
}

export type Building = {
  x: number; z: number; width: number; height: number; depth: number
  kind: 'mill' | 'stack' | 'tower'; far?: boolean
}

export function addBuilding(kit: EnvironmentKit, { x, z, width: w, height: h, depth: d, kind, far }: Building) {
  const frame = kit.frame(x, -12, z)
  const body = far ? 'distance' : 'facade'
  const metal = far ? 'distance' : 'slate'
  frame.part(body, [0, h / 2, 0], [w, h, d], 'box', undefined, !far)
  frame.part(metal, [0, h - 0.34, 0], [w + 0.55, 0.68, d + 0.49])
  frame.part(metal, [0, h * 0.34, 0], [w + 0.16, 0.31, d + 0.16])
  if (kind === 'stack') {
    const chimney = Math.min(w / 4, 2.1)
    for (const side of [-1, 1]) {
      frame.part(metal, [side * w * 0.24, h + 2.17, 0.08], [chimney, 4.36, chimney], 'duct')
      frame.part(metal, [side * w * 0.24, h + 4.31, 0.08], [chimney * 1.19, 0.48, chimney * 1.19], 'duct')
    }
  } else {
    const tall = kind === 'tower'
    const setback = tall ? 0.67 : 0.38
    const rise = tall ? 5.8 : 2.7
    frame.part(body, [-w * 0.09, h + rise / 2, -d * 0.09], [w * setback, rise, d * 0.57], 'box', undefined, !far)
    frame.part(metal, [-w * 0.09, h + rise, -d * 0.09], [w * setback + 0.34, 0.45, d * 0.57 + 0.28])
    if (tall) {
      frame.part(metal, [-w * 0.21, h + rise + 1.9, -d * 0.1], [0.15, 3.76, 0.15])
      frame.part(metal, [-w * 0.21, h + rise + 3.28, -d * 0.1], [1.44, 0.10, 0.1])
    }
  }
  if (far) return
  const flank = Math.sign(x) || 1
  frame.part('recess', [-flank * (w / 2 + 0.12), h * 0.58, d * 0.25], [0.24, h * 0.65, 0.63])
  frame.part('trim', [-flank * (w / 2 + 0.23), h * 0.67, d * 0.25], [0.21, h * 0.42, 0.23])
  if (h > 17) {
    frame.part('recess', [0, h - 2.06, d / 2 + 0.036], [w * 0.51, 1.2, 0.085])
    for (const side of [-1, 1]) {
      frame.part('window', [side * w * 0.17, h - 2.06, d / 2 + 0.094], [w * 0.12, 0.19, 0.047])
    }
  }
}
