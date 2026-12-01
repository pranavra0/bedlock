type Projectile = { kind: 'projectile'; speed: number; range: number; radius: number;
  damage: number; windup?: number; pierces?: boolean }
type Behavior = Projectile | { kind: 'mirror'; duration: number; offset: number; radius: number }
  | { kind: 'field'; range: number; radius: number; duration: number; strength: number }
  | { kind: 'impulse'; radius: number; strength: number }
  | { kind: 'displace'; range: number; minimum: number }
  | { kind: 'plunge'; radius: number; damage: number }
  | { kind: 'easyCast'; range: number; halfAngle: number; duration: number }

type Definition = Behavior & { name: string; symbol: string; description: string; color: number; cooldown: number; price: number }

export const pilotAbilities = {
  pulse: { name: 'Pulse', symbol: '✦', description: 'Rapid energy shots', color: 0x79e9ff, cooldown: 0.45, price: 45,
    kind: 'projectile', speed: 77, range: 43, radius: 0.13, damage: 12 },
  rail: { name: 'Rail', symbol: '➤', description: 'Charge a piercing shot', color: 0xffce59, cooldown: 4, price: 100,
    kind: 'projectile', speed: 160, range: 72, radius: 0.12, damage: 35, windup: 0.65, pierces: true },
  mirror: { name: 'Mirror', symbol: '◇', description: 'Reflect incoming projectiles', color: 0x8bffdb, cooldown: 5, price: 65,
    kind: 'mirror', duration: 0.75, radius: 1.15, offset: 0.74 },
  repulse: { name: 'Repulse', symbol: '◎', description: 'Blast nearby foes away', color: 0xffa05e, cooldown: 4, price: 75,
    kind: 'impulse', radius: 6, strength: 19 },
  gravity: { name: 'Gravity Well', symbol: '✺', description: 'Pull everyone into a field', color: 0xc59aff, cooldown: 8, price: 110,
    kind: 'field', range: 23, radius: 7, duration: 2, strength: 68 },
  anchor: { name: 'Anchor', symbol: '⊥', description: 'Lock onto a nearby enemy to cut rocket thrust', color: 0xf7e67f, cooldown: 6, price: 80,
    kind: 'easyCast', range: 18, halfAngle: Math.PI / 9, duration: 1.25 },
  rift: { name: 'Rift', symbol: '↯', description: 'Blink in the aim direction', color: 0xff8ade, cooldown: 5, price: 100,
    kind: 'displace', range: 10, minimum: 0.65 },
  meteor: { name: 'Meteor', symbol: '✹', description: 'Dive from the air and slam down', color: 0xff7968, cooldown: 6, price: 95,
    kind: 'plunge', radius: 5, damage: 30 },
} as const satisfies Record<string, Definition>

export type Ability = keyof typeof pilotAbilities
export type AbilityOfKind<Kind extends Behavior['kind']> = {
  [Id in Ability]: typeof pilotAbilities[Id]['kind'] extends Kind ? Id : never
}[Ability]
export const abilityIds = Object.keys(pilotAbilities) as Ability[]
export const abilitySlotCount = 4
export const isAbility = (value: unknown): value is Ability => typeof value === 'string' && Object.hasOwn(pilotAbilities, value)
export const isAbilitySlot = (value: unknown): value is number => typeof value === 'number'
  && Number.isInteger(value) && value >= 0 && value < abilitySlotCount
