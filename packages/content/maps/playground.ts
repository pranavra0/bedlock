import { vec } from '../../shared/movement/math'
import type { TargetDefinition } from '../../shared/combat/targets'
import type { StageBox } from '../../shared/physics/stage'

export const spawn = vec(0, 0.018, 9)

export const trainingTargets: TargetDefinition[] = [
  { id: 'range', position: vec(0.72, 0, -1) },
  { id: 'sparring', position: vec(-5.5, 0, 1), behavior: 'sparring' },
  { id: 'runner', position: vec(0, 0, -18), behavior: 'drone', patrol: { offset: vec(4, 0, 0), period: 5.8 } },
  { id: 'roof', position: vec(11, 4.3, -18), behavior: 'drone', patrol: { offset: vec(1.15, 0, 0), period: 3.6 } },
  { id: 'gallery', position: vec(-15, 3.875, -19) },
  { id: 'yard', position: vec(-17, 0, -27), behavior: 'drone',
    patrol: { offset: vec(3.2, 0, 0), period: 6.5, phase: 0.25 } },
]

export const stations = [
  { name: 'SPARRING', center: vec(-6.1, 0, -1.1), color: 0xffb774 },
  { name: 'FIRING LINE', center: vec(3.7, 0, -6.8), color: 0xffb774 },
  { name: 'WEST GALLERY', center: vec(-14, 0, -5.5), color: 0xa0b9ff },
  { name: 'EAST STACKS', center: vec(12, 0, -7), color: 0xffb774 },
  { name: 'UPPER YARD', center: vec(3.3, 0, -24.5), color: 0xa0b9ff },
]

export const playground: StageBox[] = [
  { center: vec(0, -0.6, -10), size: vec(57, 1.2, 58), tone: 'floor' },
  { center: vec(-28, 0.56, -10), size: vec(0.7, 1.12, 57), tone: 'ledge' },
  { center: vec(28, 0.56, -10), size: vec(0.7, 1.12, 57), tone: 'ledge' },
  { center: vec(0, 0.56, -38.5), size: vec(56, 1.12, 0.7), tone: 'ledge' },
  { center: vec(0, 0.56, 18.5), size: vec(56, 1.12, 0.7), tone: 'ledge' },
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
  { center: vec(18, 1.9, -18.8), size: vec(3.1, 3.8, 5), tone: 'wall' },
  { center: vec(16.5, 4.05, -23), size: vec(8.5, 0.65, 3), tone: 'steel' },
  { center: vec(9.6, 4.06, -24), size: vec(3.2, 0.64, 3), tone: 'ledge' },
  { center: vec(4.6, 4.07, -25.8), size: vec(4.5, 0.66, 2.5), tone: 'steel' },
  { center: vec(-9.5, 3.55, -21), size: vec(3, 0.65, 5), tone: 'steel' },
  { center: vec(-7.4, 3.55, -24), size: vec(4, 0.65, 3), tone: 'ledge' },
  { center: vec(-19.5, 0.55, -22.8), size: vec(2.65, 1.1, 3), tone: 'ledge' },
  { center: vec(-21.8, 1.15, -19.5), size: vec(2.5, 2.3, 3), tone: 'steel' },
  { center: vec(-20, 1.9, -16), size: vec(3.25, 3.8, 2.8), tone: 'ledge' },
  { center: vec(-17.5, 0.74, -31), size: vec(5.5, 1.48, 0.75), tone: 'steel' },
  { center: vec(-4.8, 0.95, -15.3), size: vec(1.85, 1.9, 1.7), tone: 'wall' },
  { center: vec(8.5, 0.76, -11.5), size: vec(1.8, 1.52, 2.1), tone: 'steel' },
  { center: vec(-7.5, 0.64, -5.8), size: vec(2, 1.28, 1.35), tone: 'steel' },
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
