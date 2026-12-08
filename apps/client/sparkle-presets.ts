import { Color } from 'three'
import type { Vec3 } from '../../packages/shared/movement/math'
import { impactFeedback, type ConfirmationKind, type ImpactKind } from './impact-feedback'

export const celestial = {
  core: new Color('#FFFFFF'),
  inner: new Color('#E9E5FF'),
  ribbon: new Color('#8588FF'),
  boundary: new Color('#5548D9'),
  sparkle: new Color('#DCA4FF'),
  cyan: new Color('#99F4FF'),
}

export interface SparklePreset {
  core: Color
  inner: Color
  edge: Color
  size: number
  aspect: number
  waist: number
  halo: number
  duration: number
  opening: number
  hold: number
  orientation: 'upright' | 'direction' | 'transverse'
  companions: number
  streaks: number
  streakLength: number
  priority: number
  maxScreen: number
  minimumPixels?: number
  contactBias?: number
  surfaceStreaks?: boolean
  contact?: boolean
  instant?: boolean
}

const arc = {
  core: celestial.core, inner: celestial.inner, edge: celestial.boundary,
  aspect: 0.51, waist: 0.64, halo: 0.075,
  opening: 0.022, hold: 0.038, orientation: 'upright', companions: 0, streaks: 0, streakLength: 0,
  maxScreen: 0.12,
} as const

function impactPreset(kind: Exclude<ImpactKind, 'parry'>): SparklePreset {
  const { color, size, life, reach, sparks } = impactFeedback.contact[kind]
  return {
    ...arc, inner: new Color(color), edge: new Color(color).multiplyScalar(0.45),
    size, duration: life, halo: 0, orientation: 'transverse', opening: 0.01,
    streaks: sparks, streakLength: reach, priority: 6, minimumPixels: 4, contactBias: 0.12, instant: true, contact: true,
  }
}

function weaponPreset(kind: ConfirmationKind): SparklePreset {
  const { color, size, priority } = impactFeedback.confirmation[kind]
  return {
    ...arc, inner: new Color(color), edge: new Color(color).multiplyScalar(0.55),
    size: size * (1.35 + priority * 0.3), duration: 0.095 + priority * 0.011,
    halo: 0, priority: 3 + priority, opening: 0.01, contactBias: 0.06, instant: true,
  }
}

export const sparklePresets: SparklePresets = {
  arcLaunch: { ...arc, size: 0.99, duration: 0.15, orientation: 'direction', streaks: 3, streakLength: 1.1, priority: 4 },
  arcWake: { ...arc, size: 0.36, duration: 0.21, edge: celestial.sparkle, waist: 0.58, hold: 0.044, priority: 2 },
  arcWakeSmall: { ...arc, size: 0.17, duration: 0.145, edge: celestial.cyan, waist: 0.61, hold: 0.028, priority: 1 },
  arcTurn: { ...arc, size: 0.99, aspect: 0.28, duration: 0.14, inner: celestial.cyan, orientation: 'transverse',
    hold: 0.038, streaks: 2, streakLength: 0.70, priority: 4 },
  arcDirect: { ...arc, size: 2.04, duration: 0.161, opening: 0.045, hold: 0.09, companions: 3, streaks: 3,
    streakLength: 1.45, orientation: 'direction', priority: 8, minimumPixels: 7, contactBias: 0.05, contact: true },
  arcTerrain: { ...arc, size: 1.04, duration: 0.148, inner: celestial.cyan, streaks: 2, streakLength: 0.97,
    orientation: 'direction', priority: 7, minimumPixels: 4, contactBias: 0.055, surfaceStreaks: true },
  parry: { ...arc, core: new Color(0xf3ffff), inner: new Color(0xa5f3e7), edge: new Color(0x318a83),
    size: 1.05, duration: 0.15, opening: 0.010, hold: 0.075, orientation: 'transverse',
    streaks: 3, streakLength: 1.25, priority: 6, minimumPixels: 3, instant: true, contact: true },
  light: impactPreset('light'),
  heavy: impactPreset('heavy'),
  deflection: impactPreset('deflection'),
  ability: impactPreset('ability'),
  titan: impactPreset('titan'),
  hit: weaponPreset('hit'),
  critical: weaponPreset('critical'),
  kill: weaponPreset('kill'),
  criticalKill: weaponPreset('criticalKill'),
}

export type SparkleName = 'arcLaunch' | 'arcTurn' | 'arcDirect' | 'arcTerrain' | 'arcWake' | 'arcWakeSmall' | ImpactKind | ConfirmationKind
export type SparklePresets = Record<SparkleName, SparklePreset>

export interface SparkleCue {
  preset: SparkleName
  point: Vec3
  key: string
  normal?: Vec3
  direction?: Vec3
  correction?: Vec3
  sizeScale?: number
  hold?: number
}
