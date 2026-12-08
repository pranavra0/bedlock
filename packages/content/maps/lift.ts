import { vec, type Vec3 } from '../../shared/movement/math'
import type { StageHull } from '../../shared/physics/stage'

/**
 * The Lift's landing deck: a low, sloped mesa that pilots can run up from any side.
 * Its top face is where pilots bank. The sloped skirt keeps it walkable without autostep.
 */
export const liftDeck = { top: 8, base: 11, height: 0.9 }

/** The Lift's deck solid, standing on the pad's ground point. */
export function liftDeckSolid(pad: Vec3): StageHull {
  const top = liftDeck.top / 2
  const base = liftDeck.base / 2
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
  const vertices = [
    ...corners.map(([x, z]) => vec(pad.x + x * base, pad.y - 0.05, pad.z + z * base)),
    ...corners.map(([x, z]) => vec(pad.x + x * top, pad.y + liftDeck.height, pad.z + z * top)),
  ]
  const faces = [
    0, 2, 1, 0, 3, 2,
    4, 5, 6, 4, 6, 7,
    ...[0, 1, 2, 3].flatMap(i => {
      const next = (i + 1) % 4
      return [i, next, next + 4, i, next + 4, i + 4]
    }),
  ]
  return { vertices, faces, tone: 'deck' }
}

/** True when a point lies over the deck's top face, within `margin` of its surface. */
export function onLiftDeck(pad: Vec3, point: Vec3, margin = 0.35) {
  const half = liftDeck.top / 2
  return Math.abs(point.x - pad.x) <= half && Math.abs(point.z - pad.z) <= half
    && Math.abs(point.y - (pad.y + liftDeck.height)) <= margin
}

/** True when a point is inside the deck's footprint, at or below its top. */
export function underLiftDeck(pad: Vec3, point: Vec3) {
  const half = liftDeck.base / 2
  return Math.abs(point.x - pad.x) <= half && Math.abs(point.z - pad.z) <= half
    && point.y < pad.y + liftDeck.height + 0.2 && point.y > pad.y - 1
}
