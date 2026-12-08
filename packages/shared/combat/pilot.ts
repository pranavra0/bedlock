import { plus, scale, vec, type Vec3 } from '../movement/math'

/** The docked drone's position on the pilot's shoulder. Docked shots leave from here. */
export function droneMuzzle(position: Vec3, height: number, facing: Vec3) {
  return plus(position, plus(vec(0, height * 0.91),
    plus(scale(vec(-facing.z, 0, facing.x), 0.89), scale(facing, 0.28))))
}
