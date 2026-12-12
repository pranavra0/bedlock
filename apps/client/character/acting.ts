import { Vector3 } from 'three'
import type { Emote } from '../../../packages/shared/match/emote'
import type { Vec3 } from '../../../packages/shared/movement/math'
import { type BoneOffsets, type PoseList } from './poses'

export interface ActingPose extends PoseList<'idle' | 'impact'> {
  face?: 'happy' | 'smug'
}

const idle = (keys: ActingPose['keys'], face?: ActingPose['face']): ActingPose => ({ clip: 'idle', keys, face })

export const emotePoses: Record<Emote, ActingPose> = {
  peace: idle([
    { at: 0.22, hold: 4, bones: { upperarm_r: [0, -0.3, -0.65], lowerarm_r: [0, -0.7, -0.5] } },
    { at: 0.22, hold: 13, bones: { upperarm_r: [0.35, -0.4, -1.1], lowerarm_r: [0.2, -0.55, -1.35], hand_r: [0, 0.2, 0.4],
      index_01_r: [0, 0, 0], middle_01_r: [0, 0, 0], ring_01_r: [0, 0, -1.1], pinky_01_r: [0, 0, -1.2], Head: [0, 0, -0.18] } },
    { at: 0.38, hold: 4 },
  ], 'happy'),
  hairFlip: idle([
    { at: 0.2, hold: 4, bones: { Head: [0.12, 0.35, -0.15], upperarm_l: [0, 0.4, 0.7], lowerarm_l: [0, 0.75, 1.35] } },
    { at: 0.2, hold: 5, bones: { Head: [-0.28, -0.62, 0.2], spine_03: [-0.14, -0.25, 0.12], upperarm_l: [0, 0.1, 1.55], hand_l: [0, -0.8, 0] } },
    { at: 0.55, hold: 10, bones: { Head: [-0.06, -0.18, 0.12], spine_03: [-0.1, -0.18, 0] } },
  ], 'smug'),
  beckon: idle([
    { at: 0.35, hold: 5, bones: { upperarm_r: [0.15, -0.75, -0.45], lowerarm_r: [0.1, -1.35, -0.35], Head: [0.12, 0, 0.1] } },
    ...[0.4, -0.65, 0.4, -0.65].map(z => ({
      at: 0.35, hold: 3, bones: { upperarm_r: [0.15, -0.75, -0.45], lowerarm_r: [0.1, -1.35, -0.35], hand_r: [0.3, 0.15, z], Head: [0.12, 0, 0.1] } as BoneOffsets,
    })),
    { at: 0.42, hold: 4 },
  ], 'smug'),
  salute: idle([
    { at: 0.35, hold: 4, bones: { upperarm_r: [0, -0.2, -0.8], lowerarm_r: [0.3, -0.55, -0.5] } },
    { at: 0.35, hold: 13, bones: { upperarm_r: [0, -0.15, -1.55], lowerarm_r: [0.35, -0.45, -1.4], hand_r: [0, -0.2, 0.25],
      spine_03: [-0.14, 0, 0] } },
    { at: 0.51, hold: 5, bones: { Head: [0.18, 0, 0] } },
  ], 'happy'),
}

export const fidgets: readonly ActingPose[] = [
  idle([
    { at: 0.23, hold: 5, bones: { spine_03: [-0.15, 0, 0.13], Head: [-0.1, 0, 0.13], upperarm_l: [0, 0, 0.35] } },
    { at: 0.23, hold: 7, bones: { spine_03: [-0.18, 0, -0.14], Head: [-0.1, 0, -0.06], upperarm_r: [0, 0, -0.28] } },
    { at: 0.48, hold: 4 },
  ]),
  idle([
    { at: 0.3, hold: 5, bones: { Head: [0.23, 0.22, 0], upperarm_l: [0, 0.56, 0.45], lowerarm_l: [0, 1.5, 0.38] } },
    { at: 0.34, hold: 6, bones: { Head: [0.24, 0.18, 0], spine_03: [0.1, 0.12, 0.07], upperarm_l: [0, 0.75, 0.7], lowerarm_l: [0, 1.26, 0.5] } },
    { at: 0.47, hold: 5, bones: { spine_03: [-0.1, 0, 0], Head: [-0.1, 0, 0] } },
  ]),
]

type HitSide = 'front' | 'back' | 'left' | 'right' | 'up' | 'down'
const hitBones: Record<HitSide, BoneOffsets> = {
  front: { spine_01: [-0.14, 0, 0], Head: [-0.2, 0, 0] },
  back: { spine_01: [0.6, 0, 0], Head: [0.45, 0, 0], upperarm_r: [0, 0.5, -0.25], upperarm_l: [0, -0.5, 0.25] },
  left: { spine_01: [0.08, -0.28, -0.46], Head: [0, 0.2, -0.24], upperarm_l: [0, 0, 0.52] },
  right: { spine_01: [0.08, 0.28, 0.46], Head: [0, -0.2, 0.24], upperarm_r: [0, 0, -0.52] },
  up: { spine_01: [0.48, 0, 0], Head: [0.42, 0, 0], thigh_l: [-0.3, 0, 0], thigh_r: [-0.26, 0, 0] },
  down: { spine_01: [-0.34, 0, 0], Head: [-0.38, 0, 0], upperarm_l: [0, 0, 0.49], upperarm_r: [0, 0, -0.49] },
}

export function hitSide(direction: Vec3, yaw: number): HitSide {
  const x = direction.x * Math.cos(yaw) - direction.z * Math.sin(yaw)
  const z = direction.x * Math.sin(yaw) + direction.z * Math.cos(yaw)
  if (Math.abs(direction.y) > Math.max(Math.abs(x), Math.abs(z))) return direction.y < 0 ? 'up' : 'down'
  if (Math.abs(x) > Math.abs(z)) return x > 0 ? 'left' : 'right'
  return z >= 0 ? 'front' : 'back'
}

export function hitPose(side: HitSide): ActingPose {
  const bones = hitBones[side]
  return { clip: 'impact', keys: [{ at: 0.13, hold: 2, bones }, { at: 0.22, hold: 2, bones }, { at: 0.33, hold: 2 }] }
}

export const ringOutFlight = 0.72

export function ringOutPath(point: Vec3, velocity: Vec3, stage: Vec3) {
  const heading = new Vector3().copy(velocity)
  heading.y = 0
  if (heading.lengthSq() < 16) heading.set(point.x - stage.x, 0, point.z - stage.z)
  if (heading.lengthSq() < 0.001) heading.z = -1
  return heading.normalize().multiplyScalar(37).setY(point.y < stage.y - 12 ? 26 : 11)
}
