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
  const perimeter = tone === 'ledge' && Math.max(w, d) > 50
  const capped = tone !== 'floor' && tone !== 'ramp'
  frame.part(faces[tone], [0, capped ? -0.09 : 0, 0], [w, capped ? h - 0.18 : h, d],
    'box', undefined, tone !== 'floor')
  if (tone === 'floor') return
  if (tone === 'ramp') {
    for (const side of [-1, 1]) {
      frame.part('lane', [side * (w / 2 - 0.21), h / 2 + 0.007, 0], [0.095, 0.01, d - 0.08])
      for (const end of [-1, 1]) {
        frame.part('hazard', [side * (w / 2 - 0.42), h / 2 + 0.008, end * (d / 2 - 0.33)], [0.54, 0.01, 0.18])
      }
    }
    return
  }

  // Paint and facing stay flush to the authoritative collision volumes.
  const cap = perimeter ? 'steel' : 'roof'
  frame.part(cap, [0, h / 2 - 0.09, 0], [w + 0.012, 0.18, d + 0.012], 'box', undefined, true)
  for (const side of [-1, 1]) {
    const band = perimeter ? 'hazard' : 'trim'
    frame.part(band, [0, h / 2 - 0.21, side * (d / 2 + 0.007)], [w - 0.06, 0.064, 0.012])
    frame.part(band, [side * (w / 2 + 0.007), h / 2 - 0.21, 0], [0.012, 0.064, d - 0.06])
  }

  if (perimeter) return
  if ((tone === 'wall' || tone === 'facade') && h > 4) {
    for (const side of [-1, 1]) {
      for (let z = -d / 2 + 0.72; z < d / 2; z += 2.35) {
        frame.part('slate', [side * (w / 2 + 0.01), -0.12, z], [0.02, h - 0.77, 0.22])
      }
      frame.part('recess', [side * (w / 2 + 0.016), -h / 2 + 0.34, 0], [0.02, 0.24, d - 0.08])
    }
    frame.part('hazard', [0, tone === 'facade' ? h / 2 - 0.52 : 0, d / 2 + 0.016],
      [w * 0.70, tone === 'facade' ? 0.14 : h - 0.52, 0.018])
    for (const z of [-d / 2 + 1.34, d / 2 - 1.34]) {
      frame.part('steel', [0, h / 2 - 0.087, z], [w + 0.035, 0.15, 1.42])
      frame.part('lane', [0, h / 2 + 0.008, z], [w * 0.72, 0.012, 0.105])
    }
    return
  }

  if (h < 0.8 && center.y > 2) {
    // The girder and repeating joints read as catwalks while their decks stay open.
    frame.part('recess', [0, -h * 0.42, 0], [w, h * 0.18, d])
    for (let x = -w / 2 + 0.55; x < w / 2; x += 1.26) {
      for (const side of [-1, 1]) {
        frame.part('slate', [x, -0.075, side * (d / 2 + 0.016)], [0.16, h * 0.63, 0.025])
      }
    }
    return
  }

  if (w > 2.4 && h > 0.85) {
    for (const x of [-w / 2 + 0.28, w / 2 - 0.28]) {
      frame.part('slate', [x, -0.09, d / 2 + 0.014], [0.23, h - 0.42, 0.025])
      frame.part('hazard', [x, h / 2 - 0.38, d / 2 + 0.021], [0.14, 0.18, 0.02])
      if (h > 2.1) {
        frame.part('recess', [x * 0.82, -0.04, d / 2 + 0.013], [0.063, h - 0.81, 0.026])
        frame.part('slate', [Math.sign(x) * (w / 2 + 0.014), -0.06, d * 0.26], [0.025, h - 0.52, 0.25])
      }
    }
    if (h > 1.7) frame.vent(0, -h / 2 + 0.61, d / 2 + 0.015, w * 0.44, 0.46)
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
