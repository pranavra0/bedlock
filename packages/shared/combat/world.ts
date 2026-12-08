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
import { collectCharge, resolveCharge, resolveActionImpacts, type ChargeTravel } from './action-motion'
import { directionalCharge, sweepingStrike } from './operator-actions'
import type { ArenaInput, CombatEventRecord } from './combat-input'
import { motorHitboxes, type CombatPose, type CombatTarget } from './hitboxes'
import type RAPIER from '@dimforge/rapier3d-compat'
import { createStage, type StageSource } from '../physics/stage'
import { plus, vec, type Vec3 } from '../movement/math'
import { advanceFractures, freshFractures, type FractureState } from './fracture'
import { syncSalvage, type SalvageRuntime } from './salvage'
import { syncLift, type LiftRuntime } from './lift'
import { clamp, combatTuning, isDead, type Damage } from './rules'
import { compareEntities, Entities } from '../ecs/world'
import { contactGeometry, dashControl, defense, destroyOwned, grappleControl, health, hurtbox, life, loadout, look, motionController, operatorMotor, swordControl, weaponControl } from './components'
import { clearEffects, expireAttachedEffects } from './effects'
import { advanceDrones, installDrone, removeDrone } from './drone'
import { accumulateFields, addBody, advanceFreeBodies, expireSpatial, resolveSpatialImpulses } from './spatial'

export interface CombatPolicy {
  allowsDamage(source: string, target: string): boolean
  allowsInfluence?(source: string, target: string): boolean
  respawn(id: string): { spawn: Vec3; yaw: number } | undefined
  refillEquipment?(id: string): void
  respawnTime(id: string): number
  canRespawn?(id: string): boolean
  rewind(source: string, target: Pilot): CombatPose | undefined
  /** Ticks between what the shooter saw and the present, for advancing new bolts. */
  latency?(source: string): number
  damaged(damage: Damage, amount: number): void
  /** A drone dropped what it held: chips and loose modules with their remaining charge. */
  droneSpill?(owner: string, at: Vec3, chips: number, modules: readonly import('./drone').HeldModule[]): void
  /** A drone docked carrying chips. */
  droneDocked?(owner: string, chips: number): void
  /** Chips knocked off the target's plating by this hit, before death is resolved. */
  plated?(damage: Damage, knocked: number, direction: Vec3 | undefined): void
  killed(target: CombatTarget, damage: Damage): void
}

export const practicePolicy: CombatPolicy = {
  allowsDamage: () => true, respawn: () => undefined, respawnTime: () => combatTuning.respawnTime,
  rewind: () => undefined, damaged() {}, killed() {},
}

export interface CombatWorld {
  readonly policy: CombatPolicy
  readonly terrain: RAPIER.World
  readonly arenaBounds?: { x: number; z: number }
  readonly entities: Entities
  readonly events: CombatEventRecord[]
  readonly authoritative: boolean
  readonly prediction: boolean
  readonly mutableTerrain: boolean
  readonly fractures?: FractureState[]
  grappleCooldown: boolean
  tick: number
  salvage?: SalvageRuntime
  lift?: LiftRuntime
}

export function createCombatWorld(solids: StageSource, options: {
  policy?: CombatPolicy
  allowsDamage?: CombatPolicy['allowsDamage']
  authoritative?: boolean
  prediction?: boolean
  breakable?: 'owned' | 'replicated'
  targets?: readonly TargetDefinition[]
  arenaBounds?: CombatWorld['arenaBounds']
} = {}): CombatWorld {
  const world: CombatWorld = {
    policy: options.policy ?? { ...practicePolicy, allowsDamage: options.allowsDamage ?? practicePolicy.allowsDamage,
      allowsInfluence: options.allowsDamage }, terrain: createStage(solids), authoritative: options.authoritative ?? false, tick: 0,
    arenaBounds: options.arenaBounds, entities: new Entities(), events: [], grappleCooldown: true,
    prediction: options.prediction ?? false, mutableTerrain: options.breakable === 'owned', fractures: options.breakable ? freshFractures() : undefined,
  }
  for (const definition of options.targets ?? []) spawnDummy(world, definition)
  return world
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
  world.entities.set(id, grappleControl, { readyAt: 0 })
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
  if (!world.authoritative && world.lift) syncLift(world, world.tick)

  // Sample continuous effects against the same pre-motion state.
  accumulateFields(world)
  stepPracticeTargets(world)
  const ordered = [...turns].sort((a, b) => (a.initiative ?? 0) - (b.initiative ?? 0)
    || compareEntities(a.pilot.id, b.pilot.id))
  const sweptActions = !world.prediction && ordered.some(({ pilot }) =>
    world.entities.get(pilot.id, sweepingStrike) || world.entities.get(pilot.id, directionalCharge))
  const starts = sweptActions ? new Map(ordered.map(({ pilot }) => [pilot.id, pilot.movement.position])) : undefined
  let travels: Map<string, ChargeTravel> | undefined
  const ready = ordered.filter(({ pilot, input }) => {
    if (input.active === false) clearBufferedInput(pilot)
    return movePilot(pilot, input, starts && world.entities.get(pilot.id, directionalCharge)
      ? travel => (travels ??= new Map()).set(pilot.id, travel) : undefined)
  })

  // Capture all melee contacts before resolving any. Rotate action initiative for fairness.
  if (rotate && ready.length > 1) ready.push(...ready.splice(0, world.tick % ready.length))
  const melee = ready.map(({ pilot }) => {
    return world.entities.get(pilot.id, sweepingStrike)
      ? collectSweepingStrike(pilot, starts?.get(pilot.id) ?? pilot.movement.position, starts)
      : collectMelee(pilot)
  })
  const charges = travels && ready.map(({ pilot }) => collectCharge(pilot, travels?.get(pilot.id), starts))
  for (const contact of melee) {
    if (!contact) continue
    if ('profile' in contact) resolveSweepingStrike(contact)
    else resolveMelee(contact)
  }
  for (const contact of charges ?? []) if (contact) resolveCharge(contact)
  for (const { pilot } of ready) resolveActionImpacts(pilot)
  for (const { pilot, input } of ready) resolvePilot(pilot, input.combat)
  advanceDrones(world)

  // Spawns from actions above participate in flight this tick. Fields start at the next sample.
  resolveSpatialImpulses(world)
  advanceFreeBodies(world)
  advanceFlights(world)
  // Late deliveries still share the same character response budget for this tick.
  resolveSpatialImpulses(world)
  expireAttachedEffects(world)
  expireSpatial(world)
}

export function stepPilot(pilot: Pilot, input: ArenaInput & { active?: boolean }) {
  stepCombat(pilot.world, [{ pilot, input }])
}
