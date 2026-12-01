import { pilotWeapons, type PilotWeapon, type SecondaryWeapon } from '../../content/weapons/pilot'
import { plus, scale, vec, type Vec3 } from '../movement/math'
import { ticks } from './rules'

export function droneMuzzle(position: Vec3, height: number, facing: Vec3) {
  return plus(position, plus(vec(0, height * 0.91),
    plus(scale(vec(-facing.z, 0, facing.x), 0.89), scale(facing, 0.28))))
}

export interface WeaponSlot<Weapon extends PilotWeapon = PilotWeapon> {
  weapon: Weapon
  ammo: number
  reloadAt: number
  fireAt: number
}

export const loadedSlot = <Weapon extends PilotWeapon>(weapon: Weapon): WeaponSlot<Weapon> => ({ weapon, ammo: pilotWeapons[weapon].magazine,
  reloadAt: 0, fireAt: 0 })

export interface PilotProjectile {
  id: number
  position: Vec3
  direction: Vec3
  distance: number
  owner?: string
  reflections?: number
}

export interface MechProjectile extends PilotProjectile {
  arc?: { from: Vec3; to: Vec3; start: number; duration: number }
  speed: number
  range: number
  radius: number
  damage: number
}

export interface PilotCombatState {
  primary: WeaponSlot<'rifle'>
  secondary?: WeaponSlot<SecondaryWeapon>
  active: 'primary' | 'secondary'
  switchUntil: number
  projectiles: PilotProjectile[]
  projectileSequence: number
}

export function freshArsenal(secondary?: SecondaryWeapon): PilotCombatState {
  return { primary: loadedSlot('rifle'), secondary: secondary && loadedSlot(secondary), active: 'primary',
    switchUntil: 0, projectiles: [], projectileSequence: 0 }
}

export function copyArsenal(state: PilotCombatState): PilotCombatState {
  return { ...state, primary: { ...state.primary }, secondary: state.secondary && { ...state.secondary },
    projectiles: state.projectiles.map(rocket => ({ ...rocket, position: { ...rocket.position }, direction: { ...rocket.direction } })) }
}

export function activeSlot(state: PilotCombatState) { return state[state.active] ?? state.primary }

export function switchSlot(state: PilotCombatState, now: number) {
  if (!state.secondary || now < state.switchUntil) return
  activeSlot(state).reloadAt = 0
  state.active = state.active === 'primary' ? 'secondary' : 'primary'
  state.switchUntil = now + ticks(0.2)
}
