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

type Action = { name: string; symbol: string; description: string; color: number }
type Equipment = Behavior & Action
type Grapple = Action & { kind: 'grapple'; cooldown: number; range: number; minimum: number; preload: number; reelSpeed: number;
  stiffness: number; damping: number; maxPull: number }

export const pilotAbilities = {
  kickback: { name: 'Kickback', symbol: '◎', description: 'Blast away and recoil', color: 0xffa05e,
    kind: 'impulse', radius: 6, halfAngle: Math.PI * 0.28, strength: 16, recoil: 12 },
  rail: { name: 'Rail', symbol: '➤', description: 'Charge a piercing lane shot', color: 0xffce59,
    kind: 'projectile', speed: 88, range: 42, radius: 0.45, windup: 0.48, lockTime: 0.16,
    pierce: { damage: 35, hits: 3, push: 4, terrainStress: 95, nearMargin: 0.65 } },
  mirror: { name: 'Mirror', symbol: '◇', description: 'Face and reflect incoming projectiles', color: 0x8bffdb,
    kind: 'mirror', duration: 0.6, radius: 1.15, offset: 0.74 },
  gravity: { name: 'Skyhook', symbol: '✺', description: 'Winch nearby bodies toward a suspended point', color: 0xc59aff,
    kind: 'field', range: 36, radius: 10, duration: 3.2, strength: 64 },
  knockdown: { name: 'Knockdown', symbol: '⊥', description: 'Mark and force a descent', color: 0xf7e67f,
    kind: 'easyCast', range: 18, halfAngle: Math.PI / 9, delay: 0.85, coverTime: 0.2,
    duration: 0.16, groundDuration: 0.10, strength: 14 },
  rift: { name: 'Wrong Way', symbol: '↯', description: 'Cut across your own wake and leave at speed', color: 0xff8ade,
    kind: 'dash', range: 13, minimum: 0.65, duration: 0.31, exitSpeed: 17 },
  bouncePad: { name: 'Courtesy Launch', symbol: '⇑', description: 'Place a pad that redirects anyone', color: 0x96ef96,
    kind: 'pad', range: 14, radius: 1.3, duration: 12, reuse: 0.8, speed: 19 },
  arcShot: { name: 'Arc Shot', symbol: '✦', description: 'Lob a long-range shot that nudges toward enemies near the end of its arc.',
    color: 0x9ea5ff,
    kind: 'projectile', speed: 50, range: 64, radius: 0.32, windup: 0, lockTime: 0, gravity: 20, duration: 1.35,
    loft: 5 * Math.PI / 180, reportFlight: true, swordDeflectable: true, firmwareRicochet: true,
    pierce: { damage: 26, hits: 1, push: 4, terrainStress: 24, nearMargin: 0.65, confirmedOnly: true },
    terminalGuidance: { minimumAge: 21, lookahead: 14, corridorLength: 5, corridorRadius: 1.5,
      turnPerTick: 11 * Math.PI / 180, turnBudget: 10 * Math.PI / 180 } },
  meteor: { name: 'Meteor', symbol: '✹', description: 'Slam the ground and send a forward shockwave. Steer airborne dives with the camera and hit harder from height', color: 0xff7968,
    kind: 'plunge', range: 30, radius: 5, waveRange: 10, waveHalfAngle: Math.PI * 0.29, hitHeight: 3, damage: 16, damagePerMeter: 2.2, maxDamage: 60, lift: 13 },
  dodgeball: { name: 'Dodgeball', symbol: '◉', description: 'Throw a 10-meter rubber dodgeball that ricochets around the arena and launches enemies', color: 0xff5446,
    kind: 'projectile', placement: 'clearance', windup: 0, lockTime: 0, radius: 5, speed: 29, gravity: 25, duration: 9, arenaBounded: true, swordDeflectable: true,
    launch: { strength: 29, lift: 0.26 }, bounce: { restitution: 0.94, minimumLift: 9.5 } },
  grapple: { name: 'Grapple', symbol: '⚓', description: 'Hold to latch onto terrain and swing. Let go to carry your speed into flight', color: 0x65ddff, cooldown: 1.45,
    kind: 'grapple', range: 48, minimum: 2.5, preload: 4.5, reelSpeed: 5.5, stiffness: 19, damping: 3.2, maxPull: 100 },
} as const satisfies Record<string, Equipment | Grapple>

export type Ability = keyof typeof pilotAbilities
export type AbilityOfKind<Kind extends (Equipment | Grapple)['kind']> = {
  [Id in Ability]: typeof pilotAbilities[Id]['kind'] extends Kind ? Id : never
}[Ability]
export type EquippableAbility = AbilityOfKind<Behavior['kind']>
