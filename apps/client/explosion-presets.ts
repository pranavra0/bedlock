import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import { minus, type Vec3 } from '../../packages/shared/movement/math'
import { palette, type Quality } from './environment/palette'

export type ExplosionKind = 'ballistic' | 'launcher' | 'seismic' | 'cataclysm' | 'overdrive'
  | 'meteor' | 'capsuleLand' | 'capsuleBreak' | 'collapseGround' | 'collapse' | 'baffle' | 'orbital' | 'orbitalRing' | 'goose'
  | 'meteorSmall' | 'meteorLarge' | 'meteorGiant' | 'meteorRim'

export interface ExplosionPreset {
  priority: number
  size: number
  referenceRadius: number
  surface: boolean
  lift: number
  spread: number
  smoke: number
  smokeTime: number
  smokeDelay?: number
  fire: number
  fireTime: number
  heat: number
  dust: number
  trails: number
  trailLength: number
  debris: number
  sparks: number
  waves: number
  waveRadius: number
  waveTime: number
  pressure?: number
  feathers?: number
  tint?: number
  light: number
  lightRange: number
  shake: number
  sound: number
  pitch: number
  echoes?: readonly { kind: ExplosionKind; delay: number; offset: Vec3 }[]
}

const rocket: ExplosionPreset = {
  priority: 3, size: 1.35, referenceRadius: 5, surface: false, lift: 1, spread: 1,
  smoke: 13, smokeTime: 1.55, fire: 8, fireTime: 0.34, heat: 1, dust: 0,
  trails: 8, trailLength: 1, debris: 11, sparks: 19,
  waves: 2, waveRadius: 6.2, waveTime: 0.4,
  light: 0.55, lightRange: 8.5, shake: 0.52, sound: 0.62, pitch: 1,
}

export const explosionPresets = {
  ballistic: { ...rocket, priority: 1, size: 0.16, smoke: 2, smokeTime: 0.38, fire: 0, heat: 0,
    dust: 0.55, debris: 3, trails: 0, sparks: 5, waves: 0, light: 0, shake: 0, sound: 0.10, pitch: 2.2 },
  // The launcher's 8.5 splash reads as a tight, hot core with a fast white shock ring and a short smoke bloom,
  // so the radius shows in the wave rather than in a fireball that hides the target.
  launcher: { ...rocket, referenceRadius: 8.5, size: 1.25, fire: 7, fireTime: 0.26, smoke: 11, smokeTime: 1.3,
    sparks: 24, trails: 9, waves: 2, waveRadius: 8.5, waveTime: 0.32, light: 0.62, lightRange: 10, shake: 0.55 },
  goose: { ...rocket, priority: 4, referenceRadius: 7.5, size: 2.35, lift: 1.15, spread: 1.2, tint: palette.goosePink,
    fire: 13, fireTime: 0.68, smoke: 11, smokeTime: 1.55, smokeDelay: .24, trails: 11, trailLength: 1.34, debris: 0, sparks: 38,
    pressure: 2, feathers: 28, waves: 2, waveRadius: 9.8, waveTime: 0.53, light: 1.7, lightRange: 17, shake: 1.15,
    sound: 0.85, pitch: 0.88 },
  seismic: { ...rocket, size: 0.85, smoke: 5, fire: 3, waveRadius: 5,
    waveTime: 0.34, light: 0.45, shake: 0.38, sound: 0.58, pitch: 0.93 },
  cataclysm: { ...rocket, priority: 4, size: 1.65, referenceRadius: 9, surface: true, lift: 0.55, spread: 1.42,
    smoke: 16, fire: 7, dust: 0.4, debris: 20, trails: 10, waveRadius: 9, waveTime: 0.55,
    light: 0.72, lightRange: 13, shake: 0.72, sound: 0.82, pitch: 0.73 },
  overdrive: { ...rocket, priority: 4, size: 0.88, referenceRadius: 7, smoke: 3, fire: 0,
    debris: 0, trails: 0, waveRadius: 7, waveTime: 0.45, light: 0.44, shake: 0.24, pitch: 1.1 },
  meteor: { ...rocket, priority: 4, size: 1.65, referenceRadius: 5, surface: true, lift: 0.85,
    spread: 1.14, smoke: 16, fire: 11, debris: 18, trails: 10, trailLength: 1.25,
    waveRadius: 3.9, waveTime: 0.5, light: 0.82, lightRange: 11, shake: 0.85, sound: 0.82, pitch: 0.72 },
  capsuleLand: { ...rocket, priority: 2, size: 0.75, surface: true, lift: 0.35, smoke: 8, smokeTime: 1.1,
    fire: 0, heat: 0, dust: 0.8, trails: 0, debris: 7, sparks: 9, waves: 1, waveRadius: 2.4,
    light: 0, shake: 0.24, sound: 0.39, pitch: 0.96 },
  capsuleBreak: { ...rocket, size: 0.79, smoke: 9, smokeTime: 1.23, fire: 6, fireTime: 0.28,
    trails: 5, debris: 15, sparks: 16, waves: 1, waveRadius: 2.8,
    light: 0.39, lightRange: 6.5, shake: 0.37, sound: 0.53, pitch: 1.14 },
  collapseGround: { ...rocket, priority: 5, size: 2.3, surface: true, lift: 0.38, spread: 1.34,
    smoke: 16, smokeTime: 2.55, fire: 2, heat: 0.3, dust: 0.78,
    trails: 3, debris: 18, sparks: 15, waveRadius: 17, waveTime: 0.75,
    light: 0.16, lightRange: 13, shake: 0.76, sound: 0.66, pitch: 0.52 },
  collapse: { ...rocket, priority: 5, size: 2.2, spread: 1.3, smoke: 17, smokeTime: 2.15,
    fire: 6, heat: 0.75, dust: 0.53, trails: 6, debris: 18, sparks: 22, waves: 1,
    waveRadius: 9, waveTime: 0.55, light: 0.47, lightRange: 15, shake: 0.68, sound: 0.69, pitch: 0.62,
    echoes: [
      { kind: 'baffle', delay: 0.18, offset: { x: -6, y: 0.25, z: 3 } },
      { kind: 'baffle', delay: 0.31, offset: { x: 6, y: -0.8, z: -2.5 } },
      { kind: 'collapseGround', delay: 0.65, offset: { x: 0, y: -12.75, z: 0 } },
    ] },
  baffle: { ...rocket, priority: 3, size: 1.16, surface: true, lift: 0.62, smoke: 10, smokeTime: 1.7,
    fire: 3, heat: 0.45, dust: 0.64, trails: 3, debris: 14, waves: 1, waveRadius: 4.1,
    light: 0.26, lightRange: 7, shake: 0.38, sound: 0.5, pitch: 0.82 },
  // An orbital strike: the biggest thing in the game. A towering fireball, a debris storm and a shock ring wider
  // than the shaft it burns, with flame bursts around the rim a beat later.
  orbital: { ...rocket, priority: 6, size: 5.2, referenceRadius: 12, surface: true, lift: 1.5, spread: 1.7,
    smoke: 30, smokeTime: 4.2, fire: 26, fireTime: 1.1, heat: 1, dust: 0.9, trails: 18, trailLength: 2.6,
    debris: 40, sparks: 60, waves: 3, waveRadius: 30, waveTime: 1.1, light: 1, lightRange: 48, shake: 1,
    sound: 1, pitch: 0.5,
    echoes: [
      { kind: 'orbitalRing', delay: 0.14, offset: { x: 7, y: 0.5, z: 0 } },
      { kind: 'orbitalRing', delay: 0.2, offset: { x: -5, y: 0.5, z: 5.5 } },
      { kind: 'orbitalRing', delay: 0.27, offset: { x: -3, y: 0.5, z: -6.5 } },
      { kind: 'orbitalRing', delay: 0.33, offset: { x: 4.5, y: 0.5, z: 5 } },
    ] },
  orbitalRing: { ...rocket, priority: 5, size: 1.9, referenceRadius: 6, surface: true, lift: 1.1, spread: 1.3,
    smoke: 12, smokeTime: 2.6, fire: 9, fireTime: 0.6, heat: 1, dust: 0.6, trails: 6, trailLength: 1.6,
    debris: 12, sparks: 24, waves: 1, waveRadius: 8, waveTime: 0.5, light: 0.5, lightRange: 14, shake: 0.4,
    sound: 0.35, pitch: 0.8 },
  // Meteor strikes: ground bursts that throw rock and dirt more than flame. Each reference radius is its blast radius,
  // so the dust ring lands on the warning circle. The giant adds rim bursts and a late ground heave.
  meteorSmall: { ...rocket, priority: 4, size: 2.1, referenceRadius: 5.5, surface: true, lift: 1.15, spread: 1.25,
    smoke: 14, smokeTime: 2.2, fire: 9, fireTime: 0.42, heat: 0.9, dust: 0.75, trails: 9, trailLength: 1.4,
    debris: 24, sparks: 22, waves: 2, waveRadius: 5.5, waveTime: 0.42, light: 0.8, lightRange: 14, shake: 0,
    sound: 0.72, pitch: 0.82 },
  meteorLarge: { ...rocket, priority: 5, size: 3.3, referenceRadius: 9, surface: true, lift: 1.3, spread: 1.4,
    smoke: 22, smokeTime: 3, fire: 15, fireTime: 0.62, heat: 1, dust: 0.8, trails: 14, trailLength: 1.9,
    debris: 34, sparks: 34, waves: 2, waveRadius: 9, waveTime: 0.55, light: 1, lightRange: 26, shake: 0,
    sound: 0.9, pitch: 0.66 },
  meteorRim: { ...rocket, priority: 5, size: 2.4, referenceRadius: 7, surface: true, lift: 1.6, spread: 1.1,
    smoke: 10, smokeTime: 3.2, fire: 8, fireTime: 0.7, heat: 1, dust: 0.85, trails: 5, trailLength: 1.6,
    debris: 14, sparks: 16, waves: 1, waveRadius: 7, waveTime: 0.5, light: 0.4, lightRange: 14, shake: 0,
    sound: 0.3, pitch: 0.7 },
  meteorGiant: { ...rocket, priority: 6, size: 7, referenceRadius: 18, surface: true, lift: 1.7, spread: 1.6,
    smoke: 36, smokeTime: 5.5, fire: 30, fireTime: 1.4, heat: 1, dust: 0.9, trails: 22, trailLength: 3,
    debris: 50, sparks: 70, waves: 3, waveRadius: 34, waveTime: 1.25, light: 1, lightRange: 70, shake: 0,
    sound: 1, pitch: 0.45,
    echoes: [
      { kind: 'meteorRim', delay: 0.12, offset: { x: 13, y: 0.5, z: 2 } },
      { kind: 'meteorRim', delay: 0.17, offset: { x: -7, y: 0.5, z: 11 } },
      { kind: 'meteorRim', delay: 0.22, offset: { x: -10, y: 0.5, z: -8 } },
      { kind: 'meteorRim', delay: 0.27, offset: { x: 5, y: 0.5, z: -13 } },
      { kind: 'meteorRim', delay: 0.33, offset: { x: 11, y: 0.5, z: 9 } },
      { kind: 'meteorRim', delay: 0.4, offset: { x: -14, y: 0.5, z: 1 } },
      { kind: 'meteorLarge', delay: 0.62, offset: { x: 0, y: 1, z: 0 } },
    ] },
} satisfies Record<ExplosionKind, ExplosionPreset>

export const explosionQuality = {
  low: { density: 0.46, distant: 34, smokeDetail: 1, trailSegments: 7, lights: 1,
    pool: { smoke: 54, fire: 28, trail: 32, debris: 55, spark: 78, wave: 14, pressure: 5, feather: 34 } },
  medium: { density: 0.74, distant: 45, smokeDetail: 1, trailSegments: 11, lights: 2,
    pool: { smoke: 112, fire: 62, trail: 66, debris: 100, spark: 156, wave: 23, pressure: 7, feather: 58 } },
  high: { density: 1, distant: 58, smokeDetail: 2, trailSegments: 15, lights: 3,
    pool: { smoke: 184, fire: 100, trail: 105, debris: 178, spark: 244, wave: 32, pressure: 9, feather: 84 } },
} satisfies Record<Quality, { density: number; distant: number; smokeDetail: number; trailSegments: number;
  lights: number; pool: Record<'smoke' | 'fire' | 'trail' | 'debris' | 'spark' | 'wave' | 'pressure' | 'feather', number> }>

export interface ExplosionCue {
  kind: ExplosionKind
  point: Vec3
  radius?: number
  normal?: Vec3
  direction?: Vec3
  surfaceShot?: { from: Vec3 }
}

export function combatExplosion(event: CombatEvent): ExplosionCue | undefined {
  switch (event.type) {
    case 'area':
      if (event.authoritative) return { kind: event.blast ?? 'launcher', point: event.point, radius: event.radius, normal: event.normal }
      break
    case 'shot': {
      const { surface, from, to } = event
      if (surface) return {
        kind: 'ballistic', point: to, surfaceShot: { from },
      }
      break
    }
    case 'ability': {
      const { ability, cue, point, to, radius } = event
      if (ability === 'meteor' && cue === 'impact' && radius) return { kind: ability, point, radius, direction: to && minus(to, point) }
      break
    }
  }
  return undefined
}
