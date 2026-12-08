export interface ExplosionDefinition {
  damage: number
  radius: number
  impulse: number
  terrainStress: number
  cue: 'launcher' | 'seismic' | 'cataclysm' | 'overdrive'
  delivery?: 'weapon' | 'melee' | 'ability'
  selfScale?: number
  operatorsOnly?: boolean
  damageFloor?: number
  lift?: number
  impulseFalloff?: boolean
  normalizeImpulse?: boolean
  strongThreshold?: number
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
  pierce?: { damage: number; push: number; hits: number; terrainStress: number; nearMargin: number; confirmedOnly?: true
    delivery?: 'weapon' | 'ability'
    /** Damage falls from full at `start` travel to `floor` of full at the end of the range. */
    falloff?: { start: number; floor: number }
    /** Damage multiplier for a contact on a headshot hitbox. */
    headshot?: number }
  launch?: { strength: number; lift: number }
  blast?: ExplosionDefinition
  /** Scripted paths and shots that should retain their authored trajectory can opt out. */
  fixedTrajectory?: boolean
  reflectable?: boolean
  swordDeflectable?: true
  reportFlight?: true
  terminalGuidance?: {
    minimumAge: number
    lookahead: number
    corridorLength: number
    corridorRadius: number
    turnPerTick: number
    turnBudget: number
  }
}
