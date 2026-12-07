import type { EquippableAbility } from '../abilities/pilot'
import { pilotWeapons, type PilotWeapon } from '../weapons/pilot'

export const cardPickupRefillSeconds = 9
export const cardWeaponSwitchSeconds = 0.2

interface EquipmentDefinition {
  weapon: Exclude<PilotWeapon, 'pistol'>
  sacrifice: EquippableAbility
  magazines: number
  price: number
  available: boolean
}

export const equipment = {
  smg: { weapon: 'smg', sacrifice: 'rift', magazines: 2, price: 120, available: true },
  shotgun: { weapon: 'shotgun', sacrifice: 'kickback', magazines: 2, price: 150, available: true },
  precision: { weapon: 'precision', sacrifice: 'rail', magazines: 1, price: 200, available: true },
  launcher: { weapon: 'launcher', sacrifice: 'bouncePad', magazines: 1, price: 200, available: true },
  revolver: { weapon: 'revolver', sacrifice: 'mirror', magazines: 1, price: 160, available: true },
  pipe: { weapon: 'pipe', sacrifice: 'dodgeball', magazines: 1, price: 180, available: true },
  rifle: { weapon: 'rifle', sacrifice: 'knockdown', magazines: 2, price: 125, available: true },
  skyhook: { weapon: 'rifle', sacrifice: 'gravity', magazines: 2, price: 145, available: true },
  meteor: { weapon: 'shotgun', sacrifice: 'meteor', magazines: 2, price: 155, available: true },
  arcShot: { weapon: 'revolver', sacrifice: 'arcShot', magazines: 1, price: 160, available: false },
} as const satisfies Record<string, EquipmentDefinition>

export type EquipmentId = keyof typeof equipment
export const equipmentIds = Object.keys(equipment) as EquipmentId[]
export const fieldEquipment = equipmentIds.filter(id => equipment[id].available)
export const starterEquipment: EquipmentId = 'smg'

export function isEquipment(value: unknown): value is EquipmentId {
  return typeof value === 'string' && Object.hasOwn(equipment, value)
}

export function equipmentAmmo(id: EquipmentId) {
  const { weapon, magazines } = equipment[id]
  const ammo = pilotWeapons[weapon].magazine
  return { ammo, reserve: ammo * (magazines - 1) }
}
