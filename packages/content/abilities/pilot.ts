import type { ExplosionDefinition, FlightDefinition } from '../weapons/projectiles'

/**
 * Pressing E spends a charge. Gunbot abilities deploy the gunbot, which holds fire until it docks again.
 * Placeables are thrown by the pilot. An ability comes with `charges` uses and is gone when they run out.
 * Each is selected by its `kind`, so a new ID with an
 * existing kind needs no new code.
 *
 * - `projectile`: the gunbot rides a flight (Dodgeball).
 * - `plunge`: the pilot dives to the aim point and slams (Meteor). The gunbot waits where it was cast.
 * - `vortex`: the gunbot is thrown like a boomerang and spins into a tornado that carries every body and loose
 *   patch it passes, then flies home (Twister).
 * - `roll`: the gunbot clamps around the pilot as a wheel; the pilot rolls forward-only, steered by the camera,
 *   and runs over what it meets (Big Wheel).
 * - `guided`: the pilot lets go of its body and flies the gunbot forward-only, steered by the camera, until it
 *   explodes (Wild Goose).
 * - `shout`: the gunbot blasts a cone of noise from the shoulder that blows bodies and loose patches away and
 *   shakes patches loose. Each shout of a charge set is louder than the last (Boombox).
 */
type Behavior =
  | ({ kind: 'projectile'; placement: 'clearance' } & FlightDefinition)
  | ({ kind: 'placeable' } & PlaceableTuning)
  | { kind: 'plunge'; range: number; radius: number; waveRange: number; waveHalfAngle: number; hitHeight: number; damage: number; damagePerMeter: number; maxDamage: number; lift: number }
  | ({ kind: 'vortex' } & VortexTuning)
  | { kind: 'overdrive'; duration: number; runSpeed: number; topSpeed: number; acceleration: number; ram: RollAbility['ram']
      interval: number; trail: PlaceableTuning }
  | { kind: 'attract'; duration: number; radius: number; speed: number; grip: number }
  | ({ kind: 'roll' } & RollAbility)
  | ({ kind: 'guided' } & GuidedTuning)
  | ({ kind: 'shout' } & ShoutTuning)
  | ({ kind: 'chill-wave' } & ChillWaveTuning)
  | { kind: 'railgun'; charge: number; range: number; radius: number; damage: number; impulse: number; recoil: number; recovery: number }

/** A throw that brakes to a stop and leaves an armed contact hazard suspended in place. */
export interface PlaceableTuning {
  radius: number
  speed: number
  deployTime: number
  expansion?: { radius: number; time: number }
  armedTime: number
  retractTime: number
  contact: { damage: number; bounceSpeed: number; restitution: number; momentumKeep: number; lift: number; rehit: number; selfDamage?: boolean; damageOnly?: boolean }
}

/** Twister's flight and its funnel. */
export interface VortexTuning {
  /** Throw speed; it slows to a stop over `out` seconds, then flies home at up to `returnSpeed`. */
  speed: number
  out: number
  returnSpeed: number
  /** Turning toward home, rad/s. */
  homing: number
  /** Seconds before it heads home whatever happens. */
  duration: number
  /** The funnel: a cylinder `radius` wide from `below` under the gunbot to `above` over it. */
  radius: number
  below: number
  above: number
  /** What a caught body is steered toward: the funnel's travel plus this swirl and lift, pulled in to `ring`. */
  swirl: number
  lift: number
  ring: number
  /** Share of the difference closed per second. Heavier bodies resist in proportion to mass. */
  grip: number
  /** Damage to each caught target every `rehit` seconds. */
  damage: number
  rehit: number
}

/** Big Wheel: the roll the motor runs (`roll`) and what it does to anything it meets (`ram`). */
export interface RollAbility {
  duration: number
  roll: RollTuning
  ram: {
    /** Slower than this, it bumps instead of ramming. */
    minimumSpeed: number
    damage: number
    /** Extra damage per u/s over `minimumSpeed`. */
    damagePerSpeed: number
    /** Launch speed given to the target, along the roll with `lift`. */
    impulse: number
    lift: number
    /** Share of its own speed the wheel keeps through a ram. */
    keep: number
    /** Seconds before the same target can be rammed again. */
    rehit: number
    radius: number
  }
}

/** The motor's roll: forward-only, steered toward the camera's heading. */
export interface RollTuning {
  topSpeed: number
  acceleration: number
  /** Ground turn rate toward the camera heading, rad/s. */
  turnRate: number
  airTurnRate: number
  /** Share of gravity along the slope that speeds it up downhill and slows it uphill. */
  downhill: number
  /** Speed lost per second above `topSpeed`, and when braking (S). */
  overspeedDrag: number
  brake: number
  /** A wall hit faster than `minimumBounce` throws the wheel back at `bounce` of the speed into it. */
  bounce: number
  minimumBounce: number
}

/** Wild Goose: the gunbot flies forward-only toward the crosshair and explodes on what it touches. */
export interface GuidedTuning {
  cruiseSpeed: number
  topSpeed: number
  acceleration: number
  deceleration: number
  /** Turn rates toward the camera aim at cruise and top speed, in rad/s. */
  turnRate: number
  boostTurnRate: number
  duration: number
  /** Explodes when a hostile body comes this close. */
  trigger: number
  blast: ExplosionDefinition
}

/** Boombox: a cone of noise from the shoulder. */
export interface ShoutTuning {
  range: number
  halfAngle: number
  damage: number
  /** Launch speed at point blank, falling to `edge` of it at full range, along the aim with `lift`. */
  impulse: number
  edge: number
  lift: number
  /** Each shout after the first in a full set is this much bigger (range and push). */
  crescendo: number
  /** Loose patches in the cone are blown away at this speed. */
  scatter: number
  /** Seconds the gunbot spends as a speaker before it docks. */
  duration: number
}

export interface ChillWaveTuning {
  range: number
  halfAngle: number
  hitHeight: number
  frontWidth: number
  travel: number
  duration: number
  damage: number
  chill: { duration: number; steering: number; drag: number }
  ice: { duration: number; radius: number; steering: number; drag: number; groundReach: number }
}

type Action = { name: string; symbol: string; description: string; color: number; charges: number }
type Equipment = Behavior & Action

export const pilotAbilities = {
  dodgeball: { name: 'Dodgeball', symbol: '◉', description: 'The gunbot rides a giant rubber ball that ricochets around the arena and launches enemies', color: 0xff5446,
    charges: 2,
    kind: 'projectile', placement: 'clearance', radius: 5, speed: 29, gravity: 25, duration: 9, arenaBounded: true, swordDeflectable: true,
    launch: { strength: 29, lift: 0.26 }, bounce: { restitution: 0.94, minimumLift: 9.5 } },
  meteor: { name: 'Meteor', symbol: '✹', description: 'Slam the ground and send a forward shockwave. Steer airborne dives with the camera and hit harder from height', color: 0xff7968,
    charges: 3,
    kind: 'plunge', range: 30, radius: 5, waveRange: 10, waveHalfAngle: Math.PI * 0.29, hitHeight: 3, damage: 16, damagePerMeter: 2.2, maxDamage: 60, lift: 13 },
  twister: { name: 'Twister', symbol: '⟲', description: 'Throw the gunbot like a boomerang. It spins into a tornado that carries pilots and loose patches, then brings them home', color: 0x6fe0d2,
    charges: 2,
    kind: 'vortex', speed: 30, out: 0.95, returnSpeed: 27, homing: 4.5, duration: 4.2,
    radius: 4.6, below: 2.6, above: 5.5, swirl: 15, lift: 7, ring: 1.4, grip: 5.5, damage: 5, rehit: 0.4 },
  wheel: { name: 'Big Wheel', symbol: '◎', description: 'The gunbot clamps on as a giant wheel. Roll where the camera looks, fly off dunes and flatten anyone in the way. E bails out', color: 0xffc23d,
    charges: 1,
    kind: 'roll', duration: 7,
    roll: { topSpeed: 31, acceleration: 26, turnRate: 2.1, airTurnRate: 0.7, downhill: 0.9, overspeedDrag: 5, brake: 30,
      bounce: 0.8, minimumBounce: 7 },
    ram: { minimumSpeed: 11, damage: 14, damagePerSpeed: 0.9, impulse: 24, lift: 0.5, keep: 0.75, rehit: 0.6, radius: 1.35 } },
  goose: { name: 'Wild Goose', symbol: '➶', description: 'Fly a runaway goose that cruises on its own. Steer with the mouse, hold W to boost, and press E to detonate early', color: 0xff87b2,
    charges: 1,
    kind: 'guided', cruiseSpeed: 15, topSpeed: 40, acceleration: 48, deceleration: 56, turnRate: 6.6, boostTurnRate: 4.2,
    duration: 8, trigger: 1.9,
    blast: { damage: 55, radius: 7.5, impulse: 26, terrainStress: 30, cue: 'goose', delivery: 'ability', damageFloor: 0.35, lift: 0.4 } },
  boombox: { name: 'Boombox', symbol: '♫', description: 'Three blasts from the gunbot speaker, each louder than the last. Blows everyone in front away and shakes patches loose', color: 0xff6fd0,
    charges: 3,
    kind: 'shout', range: 10, halfAngle: 0.8, damage: 8, impulse: 24, edge: 0.45, lift: 0.35, crescendo: 0.3, scatter: 16, duration: 0.55 },
  railgun: { name: 'Railgun', symbol: '⌁', description: 'The gunbot locks its aim and charges a twin-rail cannon. Fires a wide piercing shot with tremendous knockback', color: 0x75e9ff,
    charges: 1, kind: 'railgun', charge: 1.25, range: 95, radius: 2.15, damage: 62, impulse: 43, recoil: 10, recovery: 0.55 },
  'spike-ball': { name: 'Spike Ball', symbol: '✸', description: 'Throw toward the crosshair. The ball swells to fill the space around it and bounces enemies away', color: 0xffad66,
    charges: 2,
    kind: 'placeable', radius: 0.25, speed: 42, deployTime: 0.55, expansion: { radius: 5.5, time: 0.65 }, armedTime: 8, retractTime: 0.3,
    contact: { damage: 34, bounceSpeed: 25, restitution: 0.75, momentumKeep: 0.4, lift: 0.48, rehit: 0.65, selfDamage: true } },
  magnet: { name: 'Magnet', symbol: '∩', description: 'The gunbot surrounds you with a magnetic field that pulls in nearby loose patches and loot you can collect', color: 0xbd87ff,
    charges: 2, kind: 'attract', duration: 5, radius: 12, speed: 23, grip: 7 },
  firebird: { name: 'Firebird', symbol: '✦', color: 0xff5025, charges: 1,
    description: 'Ignite for 10 seconds. Sprint and fly with endless fuel, smash through enemies at speed and leave a burning wake',
    kind: 'overdrive', duration: 10, runSpeed: 24, topSpeed: 56, acceleration: 2.6,
    ram: { minimumSpeed: 16, damage: 32, damagePerSpeed: 0.85, impulse: 36, lift: 0.42, keep: 1, rehit: 0.55, radius: 1.85 },
    interval: 0.05, trail: { radius: 1.45, speed: 0, deployTime: 0, armedTime: 1.6, retractTime: 0,
      contact: { damage: 7, bounceSpeed: 0, restitution: 0, momentumKeep: 1, lift: 0, rehit: 0.65, damageOnly: true } } },
  frostbite: { name: 'Frostbite', symbol: '❄', description: 'Sweep the arena with a freezing wave. Enemies keep their speed but lose steering, and anyone can slide across the ice it leaves behind', color: 0x83dcff,
    charges: 2, kind: 'chill-wave', range: 26, halfAngle: 0.82, hitHeight: 6, frontWidth: 0.85, travel: 0.38, duration: 0.52,
    damage: 24, chill: { duration: 2.8, steering: 0.05, drag: 0.04 },
    ice: { duration: 7, radius: 4.2, steering: 0.16, drag: 0.065, groundReach: 8 } },
} as const satisfies Record<string, Equipment>

export type Ability = keyof typeof pilotAbilities
export type AbilityOfKind<Kind extends Equipment['kind']> = {
  [Id in Ability]: typeof pilotAbilities[Id]['kind'] extends Kind ? Id : never
}[Ability]
export type EquippableAbility = Ability
export const abilityIds = Object.keys(pilotAbilities) as Ability[]
export const isAbility = (value: unknown): value is Ability => typeof value === 'string' && Object.hasOwn(pilotAbilities, value)
export const abilityKind = (ability: Ability): Equipment['kind'] => pilotAbilities[ability].kind
/** The uses a fresh pickup of this ability carries. */
export const fullCharges = (ability: Ability) => pilotAbilities[ability].charges
