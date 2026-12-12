import type { CourseArena, FinalVenues } from '../../match/finals'
import type { Vec3 } from '../../../shared/movement/math'
import { addStageCollider } from '../../../shared/physics/stage'
import type { ArenaMap } from '../arena'
import { dropper } from './dropper'
import { ringCourse } from './ring-course'

/**
 * The course finals' own maps (docs/match-flow-plan.md §2): the Dropper for Long Drop and the Sky Loop for Gate Run.
 * They're built into every map's world far from the arena, past the draw distance, so one world stays loaded and a
 * final only moves the pilots. Practice can visit both.
 */
export const courseVenues: Required<FinalVenues> = { drop: dropper, gates: ringCourse }
export const courses: readonly CourseArena[] = [dropper, ringCourse]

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
      },
    },
  }
}

export { dropper, ringCourse }
