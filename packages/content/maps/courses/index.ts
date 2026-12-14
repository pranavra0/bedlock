import { colosseum } from './colosseum'
import type { CourseArena, FinalVenues } from '../../match/finals'
import type { Vec3 } from '../../../shared/movement/math'
import { addStageCollider } from '../../../shared/physics/stage'
import type { ArenaMap, Seat } from '../arena'
import { dropper } from './dropper'
import { ringCourse } from './ring-course'
import { lastStandStage } from './last-stand'
import { sumoStage } from './sumo-stage'

/**
 * The course finals' own maps: the Dropper for Long Drop, the Sky Loop for Gate Run and
 * the Sumo Stage and Salvage Colosseum, plus the Crucible.
 * They're built into every map's world far from the arena, past the draw distance, so one world stays loaded and a
 * final only moves the pilots. Practice can visit each.
 */
export const courseVenues: Required<FinalVenues> = { drop: dropper, gates: ringCourse, sumo: sumoStage, salvage: colosseum, lastStand: lastStandStage }
export const courses: readonly CourseArena[] = Object.values(courseVenues)

export const inCourse = (course: CourseArena, { x, y, z }: Vec3) => {
  const { min, max } = course.box
  return x >= min.x && x <= max.x && y >= min.y && y <= max.y && z >= min.z && z <= max.z
}

export function withCourses(map: ArenaMap): ArenaMap {
  const traversal = map.traversal ?? { rails: [], gadgets: [] }
  return {
    ...map,
    createStage() {
      const world = map.createStage()
      for (const course of courses) for (const solid of course.solids) addStageCollider(world, solid)
      for (const panel of lastStandStage.rings.flat()) addStageCollider(world, panel)
      world.step()
      return world
    },
    contains: point => map.contains(point) || courses.some(course => inCourse(course, point)),
    traversal: { ...traversal, gadgets: [...traversal.gadgets, ...courses.flatMap(course => course.gadgets)] },
    finals: { ...map.finals, ...courseVenues },
    practice: {
      ...map.practice,
      excursions: {
        ...map.practice.excursions,
        [dropper.name]: dropper.seats[3],
        [ringCourse.name]: ringCourse.seats[0],
        [sumoStage.name]: sumoStage.seats[0],
        [lastStandStage.name]: lastStandStage.seats[0],
        [colosseum.name]: colosseum.seats[0],
      },
    },
  }
}

export { dropper, ringCourse, sumoStage }

// Each course has space for another row 1.25 units ahead of and behind its original starts.
export function courseSeat(seats: readonly Seat[], index: number): Seat {
  const seat = seats[index % seats.length]
  if (index < seats.length) return seat
  const { spawn, yaw } = seat
  const offset = index < 2 * seats.length ? 1.25 : -1.25
  return { yaw, spawn: { x: spawn.x + Math.sin(yaw) * offset, y: spawn.y, z: spawn.z + Math.cos(yaw) * offset } }
}
