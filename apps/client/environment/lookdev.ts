import type { PerspectiveCamera } from 'three'

// Fixed cameras in the seeded pilot-side practice battle.
const views = {
  ground: { eye: [4, -2.3, 1], focus: [19, 1, -42], pilot: [4.5, -5, -4] },
  ramp: { eye: [16.8, 3.15, 48], focus: [19, 5.2, 8], pilot: [19, 0.65, 40] },
  high: { eye: [-33, 35, 41], focus: [31, 11, -28], pilot: [-29, 31, 36] },
  down: { eye: [0, 110, 0.01], focus: [0, 0, 0], pilot: [-18, 0, 41] },
  mech: { eye: [-9, 3.3, 37], focus: [4, 4.5, 19], pilot: [-6, 0, 35] },
} as const

export function reviewView(name: string | null) {
  if (!name || !Object.hasOwn(views, name)) return
  const { eye, focus, pilot } = views[name as keyof typeof views]
  return {
    pilot,
    grounded: name !== 'high',
    yaw: Math.atan2(eye[0] - focus[0], eye[2] - focus[2]),
    frame(camera: PerspectiveCamera) {
      camera.position.set(eye[0], eye[1], eye[2])
      camera.lookAt(focus[0], focus[1], focus[2])
    },
  }
}
