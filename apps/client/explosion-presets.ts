import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import { minus, type Vec3 } from '../../packages/shared/movement/math'
import type { Quality } from './environment/palette'

export type ExplosionKind = 'ballistic' | 'cannon' | 'launcher' | 'mechVolley' | 'mechSlam' | 'mechDeath'
  | 'meteor' | 'kickback' | 'rail' | 'bankShot' | 'capsuleLand' | 'capsuleBreak' | 'collapseGround' | 'collapse' | 'baffle'

export interface ExplosionPreset {
  priority: number
  size: number
  referenceRadius: number
  surface: boolean
  lift: number
  spread: number
  smoke: number
  smokeTime: number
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
  cannon: { ...rocket, priority: 2, size: 0.46, smoke: 5, smokeTime: 0.68, fire: 3, fireTime: 0.2,
    debris: 4, trails: 3, sparks: 9, waves: 1, waveRadius: 1.55, waveTime: 0.24,
    light: 0.24, lightRange: 4.5, shake: 0.16, sound: 0.29, pitch: 1.52 },
  launcher: rocket,
  mechVolley: { ...rocket, size: 1.25, referenceRadius: 4.8, smoke: 15, smokeTime: 1.75,
    trails: 9, sparks: 22, waveRadius: 5.2, light: 0.66, lightRange: 10, shake: 0.58, sound: 0.66, pitch: 0.84 },
  mechSlam: { ...rocket, priority: 4, size: 1.65, referenceRadius: 9, surface: true, lift: 0.55, spread: 1.42,
    smoke: 16, fire: 7, dust: 0.4, debris: 20, trails: 10, waveRadius: 9, waveTime: 0.55,
    light: 0.72, lightRange: 13, shake: 0.82, sound: 0.82, pitch: 0.73 },
  mechDeath: { ...rocket, priority: 6, size: 3.05, smoke: 22, smokeTime: 2.45, fire: 14, fireTime: 0.56,
    debris: 26, trails: 13, trailLength: 1.3, sparks: 32, waves: 3, waveRadius: 16, waveTime: 0.76,
    light: 1.12, lightRange: 22, shake: 1.15, sound: 1, pitch: 0.55,
    echoes: [
      { kind: 'mechVolley', delay: 0.13, offset: { x: -2.1, y: 1.4, z: 0.7 } },
      { kind: 'mechVolley', delay: 0.31, offset: { x: 2.3, y: -0.65, z: -0.8 } },
    ] },
  meteor: { ...rocket, priority: 4, size: 1.65, referenceRadius: 5, surface: true, lift: 0.85,
    spread: 1.14, smoke: 16, fire: 11, debris: 18, trails: 10, trailLength: 1.25,
    waveRadius: 3.9, waveTime: 0.5, light: 0.82, lightRange: 11, shake: 0.85, sound: 0.82, pitch: 0.72 },
  kickback: { ...rocket, priority: 2, size: 0.43, lift: 0.28, spread: 1.45, smoke: 4, smokeTime: 0.62,
    fire: 4, fireTime: 0.2, debris: 0, trails: 3, sparks: 7, waves: 0,
    light: 0.22, lightRange: 4, shake: 0.14, sound: 0.22, pitch: 1.31 },
  rail: { ...rocket, priority: 2, size: 0.31, smoke: 3, smokeTime: 0.48, fire: 2, fireTime: 0.22,
    debris: 4, trails: 2, sparks: 9, waves: 0, light: 0.13, lightRange: 3.2, shake: 0, sound: 0.17, pitch: 1.8 },
  bankShot: { ...rocket, priority: 2, size: 0.29, smoke: 3, smokeTime: 0.52, fire: 2, fireTime: 0.19,
    debris: 3, trails: 2, sparks: 6, waves: 0, light: 0.15, lightRange: 3, shake: 0, sound: 0.16, pitch: 1.7 },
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
} satisfies Record<ExplosionKind, ExplosionPreset>

export const explosionQuality = {
  low: { density: 0.46, distant: 34, smokeDetail: 1, trailSegments: 7, lights: 1,
    pool: { smoke: 54, fire: 28, trail: 32, debris: 55, spark: 78, wave: 14 } },
  medium: { density: 0.74, distant: 45, smokeDetail: 1, trailSegments: 11, lights: 2,
    pool: { smoke: 112, fire: 62, trail: 66, debris: 100, spark: 156, wave: 23 } },
  high: { density: 1, distant: 58, smokeDetail: 2, trailSegments: 15, lights: 3,
    pool: { smoke: 184, fire: 100, trail: 105, debris: 178, spark: 244, wave: 32 } },
} satisfies Record<Quality, { density: number; distant: number; smokeDetail: number; trailSegments: number;
  lights: number; pool: Record<'smoke' | 'fire' | 'trail' | 'debris' | 'spark' | 'wave', number> }>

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
      const { weapon, surface, cannonHit, from, to } = event
      if (surface || cannonHit) return {
        kind: weapon === 'launcher' ? 'cannon' : 'ballistic', point: to, surfaceShot: surface ? { from } : undefined,
      }
      break
    }
    case 'death':
      if (event.mech) return { kind: 'mechDeath', point: { ...event.point, y: event.point.y + 2.7 } }
      break
    case 'ability': {
      const { ability, cue, point, to, radius } = event
      if (ability === 'meteor' && cue === 'impact' && radius || ability === 'kickback' && cue === 'cast') {
        return { kind: ability, point, radius: ability === 'meteor' ? radius : undefined, direction: to && minus(to, point) }
      }
      if (cue === 'impact' && (ability === 'rail' || ability === 'bankShot')) return { kind: ability, point }
      break
    }
  }
}
