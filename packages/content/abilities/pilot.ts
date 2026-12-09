import type { FlightDefinition } from '../weapons/projectiles'

/**
 * Gunbot abilities. Pressing E sends the gunbot to perform the equipped ability, and the pilot can't fire either
 * weapon until it docks again. Dodgeball, Courtesy Launch and Skyhook are forms the gunbot takes in the world.
 * Wrong Way and Meteor act on the pilot while the gunbot waits where it was cast.
 * `duration` is how long a form lasts before the gunbot recalls itself.
 */
type Behavior =
  | ({ kind: 'projectile'; placement: 'clearance' } & FlightDefinition)
  | { kind: 'pad'; radius: number; duration: number; reuse: number; speed: number }
  | { kind: 'field'; radius: number; duration: number; strength: number }
  | { kind: 'dash'; range: number; minimum: number; duration: number; exitSpeed: number }
  | { kind: 'plunge'; range: number; radius: number; waveRange: number; waveHalfAngle: number; hitHeight: number; damage: number; damagePerMeter: number; maxDamage: number; lift: number }

type Action = { name: string; symbol: string; description: string; color: number; price: number }
type Equipment = Behavior & Action

export const pilotAbilities = {
  dodgeball: { name: 'Dodgeball', symbol: '◉', description: 'The gunbot rides a giant rubber ball that ricochets around the arena and launches enemies', color: 0xff5446,
    price: 150, kind: 'projectile', placement: 'clearance', radius: 5, speed: 29, gravity: 25, duration: 9, arenaBounded: true, swordDeflectable: true,
    launch: { strength: 29, lift: 0.26 }, bounce: { restitution: 0.94, minimumLift: 9.5 } },
  rift: { name: 'Wrong Way', symbol: '↯', description: 'Cut across your own wake and leave at speed. The gunbot waits where you left', color: 0xff8ade,
    price: 120, kind: 'dash', range: 13, minimum: 0.65, duration: 0.31, exitSpeed: 17 },
  meteor: { name: 'Meteor', symbol: '✹', description: 'Slam the ground and send a forward shockwave. Steer airborne dives with the camera and hit harder from height', color: 0xff7968,
    price: 140, kind: 'plunge', range: 30, radius: 5, waveRange: 10, waveHalfAngle: Math.PI * 0.29, hitHeight: 3, damage: 16, damagePerMeter: 2.2, maxDamage: 60, lift: 13 },
  bouncePad: { name: 'Courtesy Launch', symbol: '⇑', description: 'The gunbot flattens into a pad that redirects anyone', color: 0x96ef96,
    price: 110, kind: 'pad', radius: 1.3, duration: 12, reuse: 0.8, speed: 19 },
  gravity: { name: 'Skyhook', symbol: '✺', description: 'The gunbot winches nearby bodies toward itself', color: 0xc59aff,
    price: 130, kind: 'field', radius: 10, duration: 3.2, strength: 64 },
} as const satisfies Record<string, Equipment>

export type Ability = keyof typeof pilotAbilities
export type AbilityOfKind<Kind extends Equipment['kind']> = {
  [Id in Ability]: typeof pilotAbilities[Id]['kind'] extends Kind ? Id : never
}[Ability]
export type EquippableAbility = Ability
export const abilityIds = Object.keys(pilotAbilities) as Ability[]
export const isAbility = (value: unknown): value is Ability => typeof value === 'string' && Object.hasOwn(pilotAbilities, value)
