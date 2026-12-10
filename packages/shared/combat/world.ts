import { chestPoint } from './aim'
import { addGuidanceTarget } from './guidance'
import { disposeMotor } from '../movement/motor'
import { spawnDummy, stepPracticeTargets, type TargetDefinition } from './practice-targets'
import { advanceFlights } from './projectiles'
import { clearBufferedInput, createPilot, type Pilot, type PilotOptions } from './combatant'
import { prepareCharacterImpulse, receiveImpulses } from './reaction'
import { movePilot, resolvePilot } from './motion'
import { collectMelee, resolveMelee } from './weapons'
import { collectSweepingStrike, resolveSweepingStrike } from './sweeping-strike'
import { carryHeld, collectPounce, collectThrown, resolveActionImpacts, resolvePounce, resolveThrown } from './action-motion'
import { aimedPounce, sweepingStrike } from './operator-actions'
import type { ArenaInput, CombatEventRecord } from './combat-input'
import { motorHitboxes, type CombatPose, type CombatTarget } from './hitboxes'
import type RAPIER from '@dimforge/rapier3d-compat'
import { createStage, type StageSource } from '../physics/stage'
import type { ArenaMap } from '../../content/maps/arena'
import { plus, vec, type Vec3 } from '../movement/math'
import { advanceFractures, freshFractures, type FractureState } from './fracture'
import { syncSalvage, type SalvageRuntime } from './salvage'
import { clamp, combatTuning, isDead, type Damage } from './rules'
import { compareEntities, Entities } from '../ecs/world'
import { contactGeometry, dashControl, defense, destroyOwned, health, hurtbox, life, loadout, look, motionController, operatorMotor, swordControl, weaponControl } from './components'
import { clearEffects } from './effects'
import { advanceDrones, installDrone, removeDrone } from './drone'
import { collectRams, resolveRams } from './wheel'
import { accumulateFields, addBody, advanceFreeBodies, expireSpatial, resolveSpatialImpulses } from './spatial'
import { advanceHover, advanceStrikes, openPendingHoles, resolveBarrage } from './orbital'
import type { TerrainHole } from '../physics/holes'

export interface CombatPolicy {
  allowsDamage(source: string, target: string): boolean
  allowsInfluence?(source: string, target: string): boolean
  respawn(id: string): { spawn: Vec3; yaw: number } | undefined
  respawnTime(id: string): number
  /** Seconds of protection after a respawn. */
  spawnProtection?(id: string): number
  rewind(source: string, target: Pilot): CombatPose | undefined
  /** Ticks between what the shooter saw and the present, for advancing new bolts. */
  latency?(source: string): number
  damaged(damage: Damage, amount: number): void
  /** A blade launch (`launch`) or spike landed on a surviving pilot, along `direction`. Called after its damage. */
  knocked?(source: string, target: string, kind: 'launch' | 'spike', direction: Vec3): void
  /** A parry caught `attacker`'s swing. */
  parried?(defender: string, attacker: string): void
  /** A pilot dropped a weapon. The match places it as loot. */
  dropWeapon?(owner: string, slot: import('./pilot').WeaponSlot): void
  killed(target: CombatTarget, damage: Damage): void
}

export const practicePolicy: CombatPolicy = {
  allowsDamage: () => true, respawn: () => undefined, respawnTime: () => combatTuning.respawnTime,
  rewind: () => undefined, damaged() {}, killed() {},
}

export interface CombatWorld {
  readonly policy: CombatPolicy
  readonly terrain: RAPIER.World
  /** The arena this world was built from. Test stages have none. */
  readonly map?: ArenaMap
  readonly arenaBounds?: { x: number; z: number }
  readonly entities: Entities
  readonly events: CombatEventRecord[]
  readonly authoritative: boolean
  readonly prediction: boolean
  readonly mutableTerrain: boolean
  readonly fractures?: FractureState[]
  /** Shafts burned through the arena this round. The server owns them; clients install them from snapshots. */
  readonly holes: TerrainHole[]
  tick: number
  salvage?: SalvageRuntime
}

/** Build from an arena map, or from a bare stage for tests. A map supplies its own bounds. */
export function createCombatWorld(source: StageSource | ArenaMap, options: {
  policy?: CombatPolicy
  allowsDamage?: CombatPolicy['allowsDamage']
  authoritative?: boolean
  prediction?: boolean
  breakable?: 'owned' | 'replicated'
  targets?: readonly TargetDefinition[]
  arenaBounds?: CombatWorld['arenaBounds']
} = {}): CombatWorld {
  const map = isArenaMap(source) ? source : undefined
  const world: CombatWorld = {
    policy: options.policy ?? { ...practicePolicy, allowsDamage: options.allowsDamage ?? practicePolicy.allowsDamage,
      allowsInfluence: options.allowsDamage }, authoritative: options.authoritative ?? false, tick: 0,
    terrain: map ? map.createStage() : createStage(source as StageSource), map,
    arenaBounds: options.arenaBounds ?? map?.bounds, entities: new Entities(), events: [],
    prediction: options.prediction ?? false, holes: [], mutableTerrain: options.breakable === 'owned', fractures: options.breakable ? freshFractures({ map }) : undefined,
  }
  for (const definition of options.targets ?? []) spawnDummy(world, definition)
  return world
}

function isArenaMap(source: StageSource | ArenaMap): source is ArenaMap {
  return typeof source === 'object' && 'createStage' in source
}

/** The arena of a match world. Match rules and bots only run on maps. */
export function arenaMap(world: CombatWorld) {
  if (!world.map) throw new Error('This combat world was built without an arena map.')
  return world.map
}

export function spawnPilot(world: CombatWorld, spawn: Vec3, options?: PilotOptions) {
  const id = world.entities.create(options?.id ?? 'player')
  const pilot = createPilot(world, spawn, options)
  world.entities.onDestroy(id, () => {
    removeDrone(world, id)
    clearEffects(pilot)
    destroyOwned(world.entities, id)
    disposeMotor(pilot.movement)
  })
  world.entities.set(id, operatorMotor, pilot)
  world.entities.set(id, look, pilot.look)
  world.entities.set(id, life, pilot.life)
  world.entities.set(id, defense, pilot.defense)
  world.entities.set(id, swordControl, pilot.swordControl)
  world.entities.set(id, weaponControl, pilot.weaponControl)
  world.entities.set(id, loadout, pilot.abilities)
  world.entities.set(id, dashControl, { readyAt: 0 })
  world.entities.set(id, motionController, 'character')
  world.entities.set(id, health, pilot.vitals)
  world.entities.set(id, hurtbox, { target: pilot, parts: pose => motorHitboxes(pilot, pose),
    protectedUntil: () => pilot.life.spawnProtectedUntil })
  addGuidanceTarget(world, id, () => pilot.role === 'mech'
    ? plus(pilot.movement.position, vec(0, pilot.movement.height / 2)) : chestPoint(pilot.movement))
  world.entities.set(id, contactGeometry, () => motorHitboxes(pilot))
  addBody(world, id, pilot.movement, pilot.movement, {
    get mass() { return pilot.movement.tuning.mass },
    center: () => chestPoint(pilot.movement),
    contactPoint,
    areaCenter: point => pilot.role === 'mech' ? contactPoint(point) : chestPoint(pilot.movement),
    available: source => !isDead(pilot.vitals) && (source === id || (
      pilot.life.spawnProtectedUntil <= world.tick && world.policy.allowsInfluence?.(source, id) !== false)),
    prepareImpulse: impulse => prepareCharacterImpulse(pilot, impulse),
    impulse: contributions => receiveImpulses(pilot, contributions),
  })
  installDrone(world, pilot)
  return pilot

  function contactPoint(point: Vec3) {
    const { height, position } = pilot.movement
    return vec(position.x, clamp(point.y, position.y + height * 0.45, position.y + height * 0.8), position.z)
  }
}

export function removePilot(world: CombatWorld, id: string) {
  if (world.entities.get(id, operatorMotor)) world.entities.destroy(id)
}

export function disposeCombatWorld(world: CombatWorld) {
  world.entities.clear()
  world.terrain.free()
  world.events.length = 0
}

export interface CombatTurn { pilot: Pilot; input: ArenaInput & { active?: boolean }; initiative?: number }

export function stepCombat(world: CombatWorld, turns: readonly CombatTurn[], active = true, rotate = world.authoritative) {
  world.tick++
  if (!active) return
  if (world.mutableTerrain && !world.authoritative) advanceFractures(world, world.tick)
  if (!world.authoritative) syncSalvage(world, world.tick, true)

  // Sample continuous effects against the same pre-motion state.
  accumulateFields(world)
  stepPracticeTargets(world)
  const ordered = [...turns].sort((a, b) => (a.initiative ?? 0) - (b.initiative ?? 0)
    || compareEntities(a.pilot.id, b.pilot.id))
  // Pre-motion positions let swept attacks follow both bodies across the tick.
  const starts = world.prediction ? undefined : new Map(ordered.map(({ pilot }) => [pilot.id, pilot.movement.position]))
  const ready = ordered.filter(({ pilot, input }) => {
    if (input.active === false) clearBufferedInput(pilot)
    return movePilot(pilot, input)
  })
  // Held bodies ride at their holders' hands once every holder has moved.
  carryHeld(world)

  // Capture all melee, grab and throw contacts before resolving any. Rotate action initiative for fairness.
  if (rotate && ready.length > 1) ready.push(...ready.splice(0, world.tick % ready.length))
  const melee = ready.map(({ pilot }) => {
    return world.entities.get(pilot.id, sweepingStrike)
      ? collectSweepingStrike(pilot, starts?.get(pilot.id) ?? pilot.movement.position, starts)
      : collectMelee(pilot, starts)
  })
  const pounces = starts && ready.some(({ pilot }) => world.entities.get(pilot.id, aimedPounce)) ? ready.map(({ pilot }) => collectPounce(pilot, starts.get(pilot.id) ?? pilot.movement.position, starts)) : undefined
  const throws = collectThrown(world)
  const rams = collectRams(world, ready.map(({ pilot }) => pilot), starts)
  for (const contact of melee) {
    if (!contact) continue
    if ('profile' in contact) resolveSweepingStrike(contact)
    else resolveMelee(contact)
  }
  for (const contact of pounces ?? []) if (contact) resolvePounce(contact)
  resolveThrown(world, throws)
  resolveRams(world, rams)
  for (const { pilot } of ready) resolveActionImpacts(pilot)
  for (const { pilot, input } of ready) resolvePilot(pilot, input.combat)
  for (const { pilot, input } of ready) resolveBarrage(pilot, input.combat)
  advanceDrones(world, ready)
  advanceStrikes(world)

  // Spawns from actions above participate in flight this tick. Fields start at the next sample.
  resolveSpatialImpulses(world)
  advanceFreeBodies(world)
  advanceHover(world)
  advanceFlights(world)
  // Late deliveries still share the same character response budget for this tick.
  resolveSpatialImpulses(world)
  expireSpatial(world)
  // Shafts open after every contact of the tick has resolved against the old terrain.
  openPendingHoles(world)
}

export function stepPilot(pilot: Pilot, input: ArenaInput & { active?: boolean }) {
  stepCombat(pilot.world, [{ pilot, input }])
}
