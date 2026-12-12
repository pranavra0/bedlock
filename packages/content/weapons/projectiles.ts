export interface ExplosionDefinition {
  damage: number
  radius: number
  impulse: number
  terrainStress: number
  cue: 'launcher' | 'seismic' | 'cataclysm' | 'overdrive' | 'orbital' | 'goose'
  delivery?: 'weapon' | 'melee' | 'ability' | 'environment'
  selfScale?: number
  operatorsOnly?: boolean
  damageFloor?: number
  lift?: number
  impulseFalloff?: boolean
  normalizeImpulse?: boolean
  strongThreshold?: number
  /** Impulse scale for the body a flight hit directly. */
  directImpulse?: number
  /** Impulse scale on the shooter, for rocket jumps. */
  selfImpulse?: number
}

/** Physical and impact capabilities shared by weapons and abilities. */
export interface FlightDefinition {
  speed: number
  radius: number
  range?: number
  gravity?: number
  mass?: number
  duration?: number
  arenaBounded?: boolean
  detonateOnExpiry?: true
  bounce?: { restitution: number; remaining?: number; minimumLift?: number; tangentialLoss?: boolean }
  pierce?: { damage: number; push: number; hits: number; terrainStress: number; nearMargin: number
    delivery?: 'weapon' | 'ability'
    /** Scatter pellets carry no air-combat fuel reward when returned. */
    fuelOnReturn?: false
    /** Damage falls from full at `start` travel to `floor` of full at the end of the range. */
    falloff?: { start: number; floor: number }
    /** Damage multiplier for a contact on a headshot hitbox. */
    headshot?: number
    /** Upward share added to the push direction, so a shove lifts the target off the ground. */
    pushLift?: number
    effect?: GunEffect }
  launch?: { strength: number; lift: number }
  blast?: ExplosionDefinition
  /** Ignores actor interception and redirect surfaces; terrain alone ends the flight. */
  terrainOnly?: boolean
  /** Scripted paths and shots that should retain their authored trajectory can opt out. */
  fixedTrajectory?: boolean
  swordDeflectable?: true
}

/**
 * What a gun hit does to a pilot beyond damage and push (docs/match-flow-plan.md §4b), on the server.
 * - `hang`: an airborne pilot is held in a hang (Juggle, Pin), refreshed up to the hang's cap.
 * - `launch`: a launch along the shot at this strength, like a heavy (Slug); `headshotOnly` keeps it to headshots (Rail).
 * - `pluck`: a headshot knocks one patch straight up.
 * Any gun hit on a pilot already hanging refreshes the hang, so shots keep a blade combo up.
 */
export interface GunEffect { hang?: true; launch?: number; lift?: number; headshotOnly?: true; pluck?: true }
