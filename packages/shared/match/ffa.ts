import type { SecondaryWeapon } from '../../content/weapons/pilot'
import type { Vec3 } from '../movement/math'
import type { BotReport, RoundStatus } from './protocol'

export const FFA_ROOM = 'bedlock_ffa'
export const ffaRules = { duration: 120, countdown: 3, respawn: 3, pickupRadius: 1.35,
  weaponReturn: 18, droppedWeaponLifetime: 24, pickupGrace: 0.9 }

export interface WeaponPickup {
  id: number
  position: Vec3
  weapon: SecondaryWeapon
}

export interface FfaState {
  round: number
  status: RoundStatus
  remaining: number
  countdown: number
  ready: string[]
  winner: string | null
  pickups: WeaponPickup[]
  bots?: BotReport[]
}
