import { vec } from '../../shared/movement/math'
import type { StageBox } from '../../shared/physics/stage'

export const spawn = vec(0, 0.018, 9)

export const stations = [
  { name: 'DASH / SLIDE', center: vec(0, 0, -7), color: 0xe4aa72 },
  { name: 'WALL JUMPS', center: vec(-14, 0, -5), color: 0x75c8ba },
  { name: 'MANTLE', center: vec(12, 0, -5), color: 0xe4aa72 },
  { name: 'RAMPS', center: vec(4, 0, -25), color: 0x75c8ba },
]

export const playground: StageBox[] = [
  { center: vec(0, -0.6, -10), size: vec(57, 1.2, 58), tone: 'floor' },
  { center: vec(-17.6, 2.8, -8.5), size: vec(0.7, 5.6, 11), tone: 'wall' },
  { center: vec(-13, 2.8, -13), size: vec(0.7, 5.6, 11), tone: 'wall' },
  { center: vec(-15, 3.55, -19), size: vec(6.5, 0.65, 3.2), tone: 'ledge' },
  { center: vec(10, 0.55, -9), size: vec(3.4, 1.1, 3.4), tone: 'ledge' },
  { center: vec(14.5, 0.9, -10.5), size: vec(3.4, 1.8, 4), tone: 'ledge' },
  { center: vec(14.5, 1.45, -15), size: vec(3.4, 2.9, 4), tone: 'ledge' },
  { center: vec(11, 2.15, -18), size: vec(4, 4.3, 3.5), tone: 'steel' },
  { center: vec(-4.6, 0.7, -9), size: vec(1.2, 1.4, 2.4), tone: 'steel' },
  { center: vec(4.6, 0.7, -14.5), size: vec(1.2, 1.4, 2.4), tone: 'steel' },
  { center: vec(0, 0.55, -20), size: vec(4.5, 1.1, 2), tone: 'ledge' },
  { center: vec(-7, 1.15, -26), size: vec(4, 2.3, 3.5), tone: 'steel' },
  { center: vec(-12, 0.7, -30), size: vec(3, 1.4, 3), tone: 'ledge' },
]

function ramp(centerX: number, bottomZ: number, surfaceLength: number, angle: number, width: number) {
  const rise = surfaceLength * Math.sin(angle)
  const depth = surfaceLength * Math.cos(angle)
  const thickness = 0.4
  const center = vec(centerX, rise / 2 - thickness / 2 * Math.cos(angle),
    bottomZ - depth / 2 - thickness / 2 * Math.sin(angle))
  playground.push({
    center, size: vec(width, thickness, surfaceLength), tone: 'ramp',
    rotation: { x: Math.sin(angle / 2), y: 0, z: 0, w: Math.cos(angle / 2) },
  })
  const deckDepth = 4
  playground.push({
    center: vec(centerX, rise / 2, bottomZ - depth - deckDepth / 2),
    size: vec(width, rise, deckDepth), tone: 'steel',
  })
}

ramp(7, -20.5, 9, Math.PI / 9, 5)
ramp(-5, -30, 6, Math.PI / 7, 4)
