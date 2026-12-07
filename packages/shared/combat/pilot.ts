import { permanentWeapon, pilotWeapons, type PilotWeapon } from '../../content/weapons/pilot'
import { plus, scale, vec, type Vec3 } from '../movement/math'
import { equipment, equipmentAmmo, type EquipmentId } from '../../content/combat/equipment'

export function droneMuzzle(position: Vec3, height: number, facing: Vec3) {
  return plus(position, plus(vec(0, height * 0.91),
    plus(scale(vec(-facing.z, 0, facing.x), 0.89), scale(facing, 0.28))))
}

export interface WeaponSlot<Weapon extends PilotWeapon = PilotWeapon> {
  weapon: Weapon
  ammo: number
  reloadAt: number
}

export interface CardPayload {
  equipment: EquipmentId
  ammo: number
  reserve: number
}

export type Card = CardPayload & { id: number; reloadAt: number; starter?: true }

export interface PilotCombatState {
  primary: WeaponSlot<typeof permanentWeapon>
  cards: Card[]
  cardSequence: number
  selected: number
  switchUntil: number
  projectileSequence: number
}

export function freshArsenal(): PilotCombatState {
  return { primary: { weapon: permanentWeapon, ammo: pilotWeapons[permanentWeapon].magazine, reloadAt: 0 },
    cards: [], cardSequence: 0, selected: 0, switchUntil: 0, projectileSequence: 0 }
}

export function weaponCard(equipment: EquipmentId): CardPayload {
  return { equipment, ...equipmentAmmo(equipment) }
}

export function cardAbility(card: CardPayload) { return equipment[card.equipment].sacrifice }

export function cardWeapon(card: CardPayload) { return equipment[card.equipment].weapon }

export function enqueueCard(state: PilotCombatState, { equipment, ammo, reserve }: CardPayload,
  id = state.cardSequence + 1, starter?: true) {
  const card: Card = { equipment, ammo, reserve, id, reloadAt: 0, ...(starter && { starter }) }
  state.cardSequence = Math.max(state.cardSequence, id)
  state.cards.push(card)
  return card
}

export function selectedCard(state: PilotCombatState) {
  return state.selected ? state.cards.find(card => card.id === state.selected) : undefined
}

export function consumeCard(state: PilotCombatState, card: Card) {
  const index = state.cards.indexOf(card)
  if (index < 0) return
  state.cards.splice(index, 1)
  if (state.selected === card.id) state.selected = (state.cards[index] ?? state.cards[0])?.id ?? 0
}

export function activeSlot(state: PilotCombatState) { return selectedCard(state) ?? state.primary }

export function activeWeapon(state: PilotCombatState) {
  const card = selectedCard(state)
  return card ? cardWeapon(card) : permanentWeapon
}
