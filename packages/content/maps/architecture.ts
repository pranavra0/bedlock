import { vec, type Vec3 } from '../../shared/movement/math'
import type { StageBox, StageHull, StageRoad, StageSolid, StageTone } from '../../shared/physics/stage'

export function block(x: number, y: number, z: number, width: number, height: number, depth: number,
  tone: StageTone): StageBox {
  return { center: vec(x, y, z), size: vec(width, height, depth), tone }
}

export function deck(x: number, y: number, z: number, width: number, depth: number, thickness = 1.2,
  tone: StageTone = 'deck'): StageBox {
  return block(x, y - thickness / 2, z, width, thickness, depth, tone)
}

export function road(from: Vec3, to: Vec3, width: number, thickness = 1.1): StageRoad {
  return { ...ramp(from, to, width, thickness), edgeRise: Math.min(.42, width * .035) }
}

// Endpoints mark the center of each top edge. The slab is offset below that surface.
export function ramp(from: Vec3, to: Vec3, width: number, thickness = 1.1): StageBox {
  const dx = to.x - from.x
  const dz = to.z - from.z
  const rise = to.y - from.y
  const pitch = Math.atan2(rise, Math.hypot(dx, dz))
  const yaw = Math.atan2(-dx, -dz)
  const sinPitch = Math.sin(pitch / 2)
  const cosPitch = Math.cos(pitch / 2)
  const sinYaw = Math.sin(yaw / 2)
  const cosYaw = Math.cos(yaw / 2)
  const offset = Math.sin(pitch) * thickness / 2
  return {
    ...block((from.x + to.x) / 2 - Math.sin(yaw) * offset,
      (from.y + to.y) / 2 - Math.cos(pitch) * thickness / 2,
      (from.z + to.z) / 2 - Math.cos(yaw) * offset,
      width, thickness, Math.hypot(dx, dz, rise), 'ramp'),
    rotation: { x: cosYaw * sinPitch, y: sinYaw * cosPitch, z: -sinYaw * sinPitch, w: cosYaw * cosPitch },
  }
}

// A solid strip with a flat underside and vertical cut faces.
function terrainPanel(top: readonly Vec3[], base: number, tone: StageTone): StageHull {
  const count = top.length
  const vertices = [...top, ...top.map(({ x, z }) => vec(x, base, z))]
  const faces: number[] = []
  for (let i = 1; i < count - 1; i++) faces.push(0, i, i + 1, count, count + i + 1, count + i)
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count
    faces.push(i, i + count, next, next, i + count, next + count)
  }
  return { vertices, faces, tone }
}

// Shared grid corners give adjoining flats and banks the same seam in both engines.
export function terrainGrid(xs: readonly number[], zs: readonly number[], elevations: readonly (readonly number[])[],
  base: number): StageSolid[] {
  const tiles: StageSolid[] = []
  for (let row = 0; row < zs.length - 1; row++) {
    for (let col = 0; col < xs.length - 1; col++) {
      const x = xs[col], right = xs[col + 1]
      const z = zs[row], far = zs[row + 1]
      const a = elevations[row][col], b = elevations[row + 1][col]
      const c = elevations[row + 1][col + 1], d = elevations[row][col + 1]
      if (a === b && a === c && a === d) {
        tiles.push(deck((x + right) / 2, a, (z + far) / 2, right - x, far - z, a - base, 'floor'))
        continue
      }
      const corners = [vec(x, a, z), vec(x, b, far), vec(right, c, far), vec(right, d, z)]
      if (a + c === b + d) tiles.push(terrainPanel(corners, base, 'bank'))
      else if (a + c > b + d) {
        tiles.push(terrainPanel([corners[0], corners[1], corners[3]], base, 'bank'),
          terrainPanel(corners.slice(1), base, 'bank'))
      } else {
        tiles.push(terrainPanel(corners.slice(0, 3), base, 'bank'),
          terrainPanel([corners[0], corners[2], corners[3]], base, 'bank'))
      }
    }
  }
  return tiles
}

export function viaduct(x: number, y: number, z: number, span: number, width: number,
  piers: readonly number[], footing: number): StageSolid[] {
  const girder = 1.25
  const clearance = y - girder - footing
  return [
    road(vec(x - span / 2, y, z), vec(x + span / 2, y, z), width, girder),
    ...piers.map(offset => block(x + offset, footing + clearance / 2, z, 3.5, clearance, width * 0.48, 'facade')),
  ]
}
