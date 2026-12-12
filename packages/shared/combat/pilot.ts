import { permanentWeapon, pilotWeapons, weaponSlots, type PilotWeapon } from '../../content/weapons/pilot'
import { plus, scale, vec, type Vec3 } from '../movement/math'

/** The docked drone's position on the pilot's shoulder. Docked shots leave from here. */
export function droneMuzzle(position: Vec3, height: number, facing: Vec3) {
  return plus(position, plus(vec(0, height * 0.91),
    plus(scale(vec(-facing.z, 0, facing.x), 0.89), scale(facing, 0.28))))
}

/** A carried weapon with its loaded rounds and spare rounds. */
export interface WeaponSlot {
  weapon: PilotWeapon
  ammo: number
  reserve: number
  /** The tick the running reload finishes, or zero. */
  reloadAt: number
  /** A weapon found a form ahead keeps at least this form while carried (docs/match-flow-plan.md §4e). */
  form?: number
}

/** Share of body mass the carried weapons add. */
export function carriedMass(arsenal: Arsenal | undefined) {
  let mass = 0
  for (const slot of arsenal?.slots ?? []) mass += (pilotWeapons[slot.weapon] as { mass?: number }).mass ?? 0
  return mass
}

/** Up to `weaponSlots` weapons. `selected` indexes `slots`. */
export interface Arsenal {
  slots: WeaponSlot[]
  selected: number
  switchUntil: number
}

/** The pistol never runs out of spare rounds. Its slot keeps `reserve` at zero. */
export const unlimitedReserve = (weapon: PilotWeapon) => !Number.isFinite(pilotWeapons[weapon].reserve)

export function freshSlot(weapon: PilotWeapon, ammo?: number, reserve?: number): WeaponSlot {
  const { magazine, reserve: spare } = pilotWeapons[weapon]
  return { weapon, ammo: ammo ?? magazine, reserve: unlimitedReserve(weapon) ? 0 : reserve ?? spare * magazine, reloadAt: 0 }
}

export function freshArsenal(): Arsenal {
  return { slots: [freshSlot(permanentWeapon)], selected: 0, switchUntil: 0 }
}

export function activeSlot(arsenal: Arsenal): WeaponSlot | undefined {
  return arsenal.slots[arsenal.selected]
}

export function activeWeapon(arsenal: Arsenal): PilotWeapon {
  return activeSlot(arsenal)?.weapon ?? permanentWeapon
}

/**
 * Adds a weapon. A duplicate tops up its spare rounds. With a free slot it fills it and becomes selected.
 * At capacity it replaces the selected weapon, which is returned so it can be dropped.
 */
export function addWeapon(arsenal: Arsenal, incoming: WeaponSlot): { replaced?: WeaponSlot } {
  const duplicate = arsenal.slots.find(slot => slot.weapon === incoming.weapon)
  if (duplicate) {
    if (incoming.form && incoming.form > (duplicate.form ?? 1)) duplicate.form = incoming.form
    if (!unlimitedReserve(duplicate.weapon)) duplicate.reserve += incoming.ammo + incoming.reserve
    return {}
  }
  const slot = { ...incoming, reloadAt: 0 }
  if (arsenal.slots.length < weaponSlots) {
    arsenal.slots.push(slot)
    arsenal.selected = arsenal.slots.length - 1
    return {}
  }
  const replaced = arsenal.slots[arsenal.selected]
  arsenal.slots[arsenal.selected] = slot
  return { replaced: { ...replaced, reloadAt: 0 } }
}

/** Removes the selected weapon unless it is the last one carried. */
export function dropSelected(arsenal: Arsenal) {
  if (arsenal.slots.length <= 1) return
  const [dropped] = arsenal.slots.splice(arsenal.selected, 1)
  arsenal.selected = Math.min(arsenal.selected, arsenal.slots.length - 1)
  return { ...dropped, reloadAt: 0 }
}

/** Gives every carried weapon `magazines` magazines of spare rounds. The pistol needs none. */
export function addAmmo(arsenal: Arsenal, magazines: number) {
  let added = false
  for (const slot of arsenal.slots) {
    if (unlimitedReserve(slot.weapon)) continue
    slot.reserve += pilotWeapons[slot.weapon].magazine * magazines
    added = true
  }
  return added
}

/** Fills every magazine and restores at least a fresh load of spare rounds, as the showdown starts. */
export function topUpAmmo(arsenal: Arsenal) {
  for (const slot of arsenal.slots) {
    const fresh = freshSlot(slot.weapon)
    slot.ammo = fresh.ammo
    slot.reserve = Math.max(slot.reserve, fresh.reserve)
    slot.reloadAt = 0
  }
}
