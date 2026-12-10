import type RAPIER from '@dimforge/rapier3d-compat'
import { addStageCollider, removeStageCollider, type StageBox, type StageHeightfield, type StageHull, type StageSolid, type StageSweep } from './stage'
import { heightIndex } from './heightfield'
import type { Vec3 } from '../movement/math'

/** A vertical shaft burned through every floor, deck and structure of the arena. */
export interface TerrainHole { x: number; z: number; radius: number }

/** Carved heightfield vertices drop this far, well below the fall death plane, so the ground opens onto the sky. */
export const holeFloor = -200

const planar = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z)

export function inHole(holes: readonly TerrainHole[], point: { x: number; z: number }, margin = 0) {
  return holes.some(hole => planar(point, hole) < hole.radius + margin)
}

export function sameHoles(a: readonly TerrainHole[], b: readonly TerrainHole[]) {
  return a.length === b.length && a.every((hole, index) => hole.x === b[index].x && hole.z === b[index].z && hole.radius === b[index].radius)
}

type Bounds = { minX: number; maxX: number; minZ: number; maxZ: number }

function boundsOf(solid: StageSolid): Bounds {
  if ('heights' in solid) {
    const { center, size } = solid
    return { minX: center.x - size.x / 2, maxX: center.x + size.x / 2, minZ: center.z - size.z / 2, maxZ: center.z + size.z / 2 }
  }
  const points = 'vertices' in solid ? solid.vertices : 'path' in solid ? solid.path : undefined
  if (points) {
    const pad = 'path' in solid ? solid.width / 2 + (solid.curl ?? 0) : 0
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
    for (const { x, z } of points) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z)
    }
    return { minX: minX - pad, maxX: maxX + pad, minZ: minZ - pad, maxZ: maxZ + pad }
  }
  const box = solid as StageBox
  const reach = Math.hypot(box.size.x, box.size.y, box.size.z) / 2
  return { minX: box.center.x - reach, maxX: box.center.x + reach, minZ: box.center.z - reach, maxZ: box.center.z + reach }
}

function touches(bounds: Bounds, hole: TerrainHole) {
  const dx = Math.max(bounds.minX - hole.x, 0, hole.x - bounds.maxX)
  const dz = Math.max(bounds.minZ - hole.z, 0, hole.z - bounds.maxZ)
  return dx * dx + dz * dz < hole.radius * hole.radius
}

type Rotation = NonNullable<StageBox['rotation']>

function rotate(q: Rotation, v: Vec3, inverse = false): Vec3 {
  const x = inverse ? -q.x : q.x, y = inverse ? -q.y : q.y, z = inverse ? -q.z : q.z, w = q.w
  // v' = v + 2w(q × v) + 2 q × (q × v)
  const cx = y * v.z - z * v.y, cy = z * v.x - x * v.z, cz = x * v.y - y * v.x
  const ddx = y * cz - z * cy, ddy = z * cx - x * cz, ddz = x * cy - y * cx
  return { x: v.x + 2 * (w * cx + ddx), y: v.y + 2 * (w * cy + ddy), z: v.z + 2 * (w * cz + ddz) }
}

/**
 * A box loses a circular footprint: it is sliced into strips across the hole, and each strip keeps what lies
 * outside the circle at its outer edge. The floor left standing reaches slightly into the drawn hole rather
 * than leaving invisible gaps around it.
 */
function carveBox(box: StageBox, hole: TerrainHole): StageBox[] {
  const q = box.rotation
  const offset = { x: hole.x - box.center.x, y: 0, z: hole.z - box.center.z }
  const local = q ? rotate(q, offset, true) : offset
  const ax = box.size.x / 2, az = box.size.z / 2
  const dx = Math.max(Math.abs(local.x) - ax, 0), dz = Math.max(Math.abs(local.z) - az, 0)
  const r = hole.radius
  if (dx * dx + dz * dz >= r * r) return [box]
  const pieces: StageBox[] = []
  const piece = (x0: number, x1: number, z0: number, z1: number) => {
    if (x1 - x0 < 0.05 || z1 - z0 < 0.05) return
    const middle = { x: (x0 + x1) / 2, y: 0, z: (z0 + z1) / 2 }
    const world = q ? rotate(q, middle) : middle
    pieces.push({ ...box, center: { x: box.center.x + world.x, y: box.center.y + world.y, z: box.center.z + world.z },
      size: { x: x1 - x0, y: box.size.y, z: z1 - z0 } })
  }
  const left = Math.max(-ax, local.x - r), right = Math.min(ax, local.x + r)
  piece(-ax, left, -az, az)
  piece(right, ax, -az, az)
  const width = Math.max(0.75, r / 5)
  const strips = Math.max(1, Math.ceil((right - left) / width))
  for (let index = 0; index < strips; index++) {
    const x0 = left + (right - left) * index / strips, x1 = left + (right - left) * (index + 1) / strips
    const far = Math.max(Math.abs(x0 - local.x), Math.abs(x1 - local.x))
    const chord = Math.sqrt(Math.max(0, r * r - far * far))
    if (!chord) {
      piece(x0, x1, -az, az)
      continue
    }
    piece(x0, x1, -az, Math.min(az, local.z - chord))
    piece(x0, x1, Math.max(-az, local.z + chord), az)
  }
  return pieces
}

function carveField(field: StageHeightfield, holes: readonly TerrainHole[]): StageHeightfield {
  const { center, size, rows, cols } = field
  const heights = Float32Array.from(field.heights)
  const cellX = size.x / cols, cellZ = size.z / rows
  for (const hole of holes) {
    const reach = hole.radius - Math.min(cellX, cellZ) * 0.3
    const col0 = Math.max(0, Math.floor((hole.x - reach - center.x) / cellX + cols / 2))
    const col1 = Math.min(cols, Math.ceil((hole.x + reach - center.x) / cellX + cols / 2))
    const row0 = Math.max(0, Math.floor((hole.z - reach - center.z) / cellZ + rows / 2))
    const row1 = Math.min(rows, Math.ceil((hole.z + reach - center.z) / cellZ + rows / 2))
    for (let col = col0; col <= col1; col++) {
      for (let row = row0; row <= row1; row++) {
        const x = center.x + (col / cols - 0.5) * size.x, z = center.z + (row / rows - 0.5) * size.z
        if (Math.hypot(x - hole.x, z - hole.z) < reach) heights[heightIndex(field, row, col)] = holeFloor - center.y
      }
    }
  }
  return { ...field, heights }
}

function carveSweep(sweep: StageSweep, hole: TerrainHole): StageSweep[] {
  const pieces: StageSweep[] = []
  let start = -1
  const last = sweep.path.length - 1
  const close = (from: number, to: number) => {
    if (to - from < 1) return
    const openStart = from > 0 || sweep.openEnd === 'start' || sweep.openEnd === 'both'
    const openEnd = to < last || sweep.openEnd === 'end' || sweep.openEnd === 'both'
    pieces.push({ ...sweep, path: sweep.path.slice(from, to + 1), bank: sweep.bank?.slice(from, to + 1),
      openEnd: openStart && openEnd ? 'both' : openStart ? 'start' : openEnd ? 'end' : undefined })
  }
  sweep.path.forEach((point, index) => {
    const inside = planar(point, hole) < hole.radius
    if (!inside && start < 0) start = index
    if (inside && start >= 0) {
      close(start, index - 1)
      start = -1
    }
  })
  if (start >= 0) close(start, last)
  return pieces
}

function hullSurvives(hull: StageHull, hole: TerrainHole) {
  let x = 0, z = 0
  for (const point of hull.vertices) { x += point.x; z += point.z }
  return planar({ x: x / hull.vertices.length, z: z / hull.vertices.length }, hole) >= hole.radius
}

/** What remains of one authored solid after every hole that touches it. */
export function carveSolid(solid: StageSolid, holes: readonly TerrainHole[]): StageSolid[] {
  if ('heights' in solid) return [carveField(solid, holes)]
  let pieces: StageSolid[] = [solid]
  for (const hole of holes) {
    pieces = pieces.flatMap((piece): StageSolid[] => {
      if ('path' in piece) return carveSweep(piece, hole)
      if ('vertices' in piece) return hullSurvives(piece, hole) ? [piece] : []
      if ('edgeRise' in piece) return planar(piece.center, hole) < hole.radius ? [] : [piece]
      return carveBox(piece as StageBox, hole)
    })
  }
  return pieces
}

type Carving = Map<StageSolid, { key: string; solids: StageSolid[] }>
const carvings = new WeakMap<RAPIER.World, Carving>()

/**
 * Replaces each authored solid a hole touches with what is left of it. Untouched solids keep their colliders.
 * An empty list restores the authored stage.
 */
export function carveStage(terrain: RAPIER.World, solids: readonly StageSolid[], holes: readonly TerrainHole[]) {
  let carving = carvings.get(terrain)
  if (!carving) carvings.set(terrain, carving = new Map())
  let changed = false
  for (const solid of solids) {
    const bounds = boundsOf(solid)
    const hits = holes.filter(hole => touches(bounds, hole))
    const key = hits.map(({ x, z, radius }) => `${x},${z},${radius}`).join('|')
    const current = carving.get(solid)
    if ((current?.key ?? '') === key) continue
    for (const piece of current?.solids ?? [solid]) removeStageCollider(terrain, piece)
    const next = hits.length ? carveSolid(solid, hits) : [solid]
    for (const piece of next) addStageCollider(terrain, piece)
    if (hits.length) carving.set(solid, { key, solids: next })
    else carving.delete(solid)
    changed = true
  }
  if (changed) terrain.step()
  return changed
}
