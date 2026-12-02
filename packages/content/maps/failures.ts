import { block, ramp, road } from './architecture'
import { vec } from '../../shared/movement/math'
import type { StageBox } from '../../shared/physics/stage'

export interface Breakable {
  name: string
  health: number
  warning: number
  intact: StageBox
  wreck: readonly StageBox[]
  bounds: { x: number; y: number; z: number }
  reach: { x: number; y: number; z: number }
}

function transferLeaf(name: string, left: number, right: number, skew: number): Breakable {
  const x = (left + right) / 2
  return {
    name, health: 185, warning: 1.8,
    intact: road(vec(left, 8.5, -12), vec(right, 8.5, -12), 10, 1.25),
    bounds: vec(x, 7.8, -12), reach: vec((right - left) / 2, 1.12, 5.05),
    wreck: [
      ramp(vec(x - 8, -5, -10 + skew), vec(x + 5, -0.3, -10 + skew), 6.5, 1.25),
      ramp(vec(x + 5, -0.3, -10 + skew), vec(x + 11, -5, -10 + skew), 6.5, 1.25),
    ],
  }
}

function baffle(x: number, z: number, width: number): Breakable {
  const bounds = vec(x, -3.55, z)
  return {
    name: 'Spill baffle', health: 55, warning: 0.42,
    intact: block(x, bounds.y, z, width, 2.9, 1.8, 'wall'),
    bounds, reach: vec(width / 2, 1.5, 0.95),
    wreck: [ramp(vec(x, -5, z - 1.6), vec(x, -4.55, z + 0.5), width * 0.75, 0.5)],
  }
}

// Array index is the wire ID. Append new entries to retain existing IDs.
export const sluiceFailures: readonly Breakable[] = [
  transferLeaf('West transfer leaf', -29, -4, 1),
  transferLeaf('East transfer leaf', 2, 31, -1),
  baffle(-10, -1, 10),
]
