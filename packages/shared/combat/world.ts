import { advanceProjectiles } from './projectiles'
import { clearBufferedInput, createPilot, type Pilot, type ArenaOptions } from './combatant'
import { movePilot, resolvePilot } from './motion'
import { collectMelee, resolveMelee } from './weapons'
import type { ArenaInput, CombatEventRecord } from './combat-input'
import type { CombatPose, StructureTarget } from './hitboxes'
import type RAPIER from '@dimforge/rapier3d-compat'
import { createStage, type StageSolid } from '../physics/stage'
import type { BouncePad, EasyCastTarget, GravityField } from './abilities'
import { TargetDummy, type TargetDefinition } from './targets'
import type { Vec3 } from '../movement/math'

export interface CombatWorld {
  readonly terrain: RAPIER.World
  readonly pilots: Map<string, Pilot>
  readonly dummies: TargetDummy[]
  readonly structures: Map<string, StructureTarget>
  readonly events: CombatEventRecord[]
  readonly authoritative: boolean
  tick: number
  remotePads: readonly BouncePad[]
  remoteFields: readonly GravityField[]
  remoteTargets: readonly EasyCastTarget[]
  rewind?: (source: string, target: Pilot) => CombatPose | undefined
}

export function createCombatWorld(solids: readonly StageSolid[], authoritative = false): CombatWorld {
  return {
    terrain: createStage(solids), authoritative, tick: 0, pilots: new Map(), dummies: [], structures: new Map(), events: [],
    remotePads: [], remoteFields: [], remoteTargets: [],
  }
}

export function spawnPilot(world: CombatWorld, spawn: Vec3, options: ArenaOptions = {},
  targets: readonly TargetDefinition[] = [], practice = false, seed?: number) {
  const pilot = createPilot(world, spawn, practice, seed, options)
  for (const definition of targets) world.dummies.push(new TargetDummy(definition))
  world.pilots.set(pilot.id, pilot)
  return pilot
}

export function removePilot(world: CombatWorld, id: string) {
  const pilot = world.pilots.get(id)
  if (!pilot) return
  pilot.movement.dispose()
  world.pilots.delete(id)
}

export function disposeCombatWorld(world: CombatWorld) {
  world.terrain.free()
  world.pilots.clear()
  world.structures.clear()
  world.dummies.length = 0
  world.events.length = 0
}

export interface CombatTurn { pilot: Pilot; input: ArenaInput & { active?: boolean } }

export function stepCombat(world: CombatWorld, turns: readonly CombatTurn[], active = true, rotate = world.authoritative) {
  world.tick++
  if (!active) return
  const ready = turns.filter(({ pilot, input }) => {
    if (input.active === false) clearBufferedInput(pilot)
    return movePilot(pilot, input)
  })
  // Move everyone first, then capture all melee contacts before a hit can change a pose or guard.
  if (rotate && ready.length > 1) ready.push(...ready.splice(0, world.tick % ready.length))
  const melee = ready.map(({ pilot }) => collectMelee(pilot))
  for (const contact of melee) if (contact) resolveMelee(contact)
  for (const { pilot, input } of ready) resolvePilot(pilot, input.combat)
  for (const { pilot } of turns) advanceProjectiles(pilot)
}
