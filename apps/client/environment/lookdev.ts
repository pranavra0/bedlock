import type { PerspectiveCamera } from 'three'

// Fixed cameras in the seeded pilot-side practice battle.
const views = {
  ground: { eye: [9, 2.55, 44], focus: [0, 4, 0], pilot: [8.2, 0.018, 39.8] },
  ramp: { eye: [36, 3.7, 31], focus: [25, 5.1, 0], pilot: [34, 0.018, 27.3] },
  high: { eye: [-33, 32, 38], focus: [-12, 35, -65], pilot: [-32, 30, 34] },
  down: { eye: [-16, 37, 37], focus: [0, 0, 11], pilot: [-14.2, 32, 34] },
  mech: { eye: [-8, 2.7, 34], focus: [1, 3.2, 13], pilot: [-6, 0.018, 30.1] },
} as const

export function reviewView(name: string | null) {
  if (!name || !Object.hasOwn(views, name)) return
  const { eye, focus, pilot } = views[name as keyof typeof views]
  return {
    pilot,
    grounded: pilot[1] < 1,
    yaw: Math.atan2(eye[0] - focus[0], eye[2] - focus[2]),
    frame(camera: PerspectiveCamera) {
      camera.position.set(eye[0], eye[1], eye[2])
      camera.lookAt(focus[0], focus[1], focus[2])
    },
  }
}
