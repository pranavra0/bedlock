import type { FlightDefinition } from '../weapons/projectiles'

type Behavior =
  | ({ kind: 'projectile'; placement?: 'clearance'; loft?: number; windup: number; lockTime: number } & FlightDefinition)
  | { kind: 'pad'; range: number; radius: number; duration: number; reuse: number; speed: number }
  | { kind: 'mirror'; duration: number; offset: number; radius: number }
  | { kind: 'field'; range: number; radius: number; duration: number; strength: number }
  | { kind: 'impulse'; radius: number; halfAngle: number; strength: number; recoil: number }
  | { kind: 'dash'; range: number; minimum: number; duration: number; exitSpeed: number }
  | { kind: 'plunge'; range: number; radius: number; waveRange: number; waveHalfAngle: number; hitHeight: number; damage: number; damagePerMeter: number; maxDamage: number; lift: number }
  | { kind: 'easyCast'; range: number; halfAngle: number; delay: number; coverTime: number;
      duration: number; groundDuration: number; strength: number }

type Action = { name: string; symbol: string; description: string; color: number; cooldown: number }
type Equipment = Behavior & Action & { price: number }
type Grapple = Action & { kind: 'grapple'; range: number; minimum: number; preload: number; reelSpeed: number;
  stiffness: number; damping: number; maxPull: number }

export const pilotAbilities = {
  kickback: { name: 'Kickback', symbol: '◎', description: 'Blast away and recoil', color: 0xffa05e, cooldown: 5, price: 75,
    kind: 'impulse', radius: 6, halfAngle: Math.PI * 0.28, strength: 16, recoil: 12 },
  rail: { name: 'Rail', symbol: '➤', description: 'Charge a piercing lane shot', color: 0xffce59, cooldown: 4, price: 100,
    kind: 'projectile', speed: 88, range: 42, radius: 0.45, windup: 0.48, lockTime: 0.16,
    pierce: { damage: 35, hits: 3, push: 4, terrainStress: 95, nearMargin: 0.65 } },
  mirror: { name: 'Mirror', symbol: '◇', description: 'Face and reflect incoming projectiles', color: 0x8bffdb, cooldown: 5, price: 65,
    kind: 'mirror', duration: 0.6, radius: 1.15, offset: 0.74 },
  gravity: { name: 'Skyhook', symbol: '✺', description: 'Winch nearby bodies toward a suspended point', color: 0xc59aff, cooldown: 8, price: 110,
    kind: 'field', range: 36, radius: 10, duration: 3.2, strength: 64 },
  knockdown: { name: 'Knockdown', symbol: '⊥', description: 'Mark and force a descent', color: 0xf7e67f, cooldown: 6, price: 80,
    kind: 'easyCast', range: 18, halfAngle: Math.PI / 9, delay: 0.85, coverTime: 0.2,
    duration: 0.16, groundDuration: 0.10, strength: 14 },
  rift: { name: 'Wrong Way', symbol: '↯', description: 'Cut across your own wake and leave at speed', color: 0xff8ade, cooldown: 5, price: 100,
    kind: 'dash', range: 13, minimum: 0.65, duration: 0.31, exitSpeed: 17 },
  bouncePad: { name: 'Courtesy Launch', symbol: '⇑', description: 'Place a pad that redirects anyone', color: 0x96ef96, cooldown: 8, price: 95,
    kind: 'pad', range: 14, radius: 1.3, duration: 12, reuse: 0.8, speed: 19 },
  arcShot: { name: 'Arc Shot', symbol: '✦', description: 'Lob a long-range shot that nudges toward enemies near the end of its arc.',
    color: 0x9ea5ff, cooldown: 6, price: 85,
    kind: 'projectile', speed: 50, range: 64, radius: 0.32, windup: 0, lockTime: 0, gravity: 20, duration: 1.35,
    loft: 5 * Math.PI / 180, reportFlight: true,
    pierce: { damage: 26, hits: 1, push: 4, terrainStress: 24, nearMargin: 0.65, confirmedOnly: true },
    terminalGuidance: { minimumAge: 21, lookahead: 14, corridorLength: 5, corridorRadius: 1.5,
      turnPerTick: 11 * Math.PI / 180, turnBudget: 10 * Math.PI / 180 } },
  meteor: { name: 'Meteor', symbol: '✹', description: 'Slam the ground and send a forward shockwave. Steer airborne dives with the camera and hit harder from height', color: 0xff7968, cooldown: 6, price: 95,
    kind: 'plunge', range: 30, radius: 5, waveRange: 10, waveHalfAngle: Math.PI * 0.29, hitHeight: 3, damage: 16, damagePerMeter: 2.2, maxDamage: 60, lift: 13 },
  dodgeball: { name: 'Dodgeball', symbol: '◉', description: 'Throw a 10-meter rubber dodgeball that ricochets around the arena and launches enemies', color: 0xff5446, cooldown: 14, price: 105,
    kind: 'projectile', placement: 'clearance', windup: 0, lockTime: 0, radius: 5, speed: 29, gravity: 25, duration: 9, arenaBounded: true,
    launch: { strength: 29, lift: 0.26 }, bounce: { restitution: 0.94, minimumLift: 9.5 } },
  grapple: { name: 'Grapple', symbol: '⚓', description: 'Hold to latch onto terrain and swing. Let go to carry your speed into flight', color: 0x65ddff, cooldown: 1.45,
    kind: 'grapple', range: 48, minimum: 2.5, preload: 4.5, reelSpeed: 5.5, stiffness: 19, damping: 3.2, maxPull: 100 },
} as const satisfies Record<string, Equipment | Grapple>

export type Ability = keyof typeof pilotAbilities
export type AbilityOfKind<Kind extends (Equipment | Grapple)['kind']> = {
  [Id in Ability]: typeof pilotAbilities[Id]['kind'] extends Kind ? Id : never
}[Ability]
export type EquippableAbility = AbilityOfKind<Behavior['kind']>
export const isEquippableAbility = (value: unknown): value is EquippableAbility => typeof value === 'string'
  && Object.hasOwn(pilotAbilities, value) && pilotAbilities[value as Ability].kind !== 'grapple'
export const abilityIds = Object.keys(pilotAbilities).filter(isEquippableAbility)
export const coreAbilityIds: readonly EquippableAbility[] = abilityIds.filter(ability => ability !== 'arcShot')
export const abilitySlotCount = 4
export const isAbilitySlot = (value: unknown): value is number => typeof value === 'number'
  && Number.isInteger(value) && value >= 0 && value < abilitySlotCount
