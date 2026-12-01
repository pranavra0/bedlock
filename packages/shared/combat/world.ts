import type RAPIER from '@dimforge/rapier3d-compat'
import { createStage, type StageSolid } from '../physics/stage'
import type { MatchCombatEvent } from '../match/protocol'
import { CombatArena, type ArenaInput, type ArenaOptions, type CombatPose, type StructureTarget } from './arena'
import type { BouncePad, EasyCastTarget, GravityField } from './abilities'
import type { TargetDefinition } from './targets'
import type { Vec3 } from '../movement/math'

export interface CombatWorld {
  readonly terrain: RAPIER.World
  readonly pilots: Map<string, CombatArena>
  readonly structures: Map<string, StructureTarget>
  readonly events: MatchCombatEvent[]
  readonly authoritative: boolean
  tick: number
  remotePads: readonly BouncePad[]
  remoteFields: readonly GravityField[]
  remoteTargets: readonly EasyCastTarget[]
  rewind?: (source: string, target: CombatArena) => CombatPose | undefined
}

export function createCombatWorld(solids: readonly StageSolid[], authoritative = false): CombatWorld {
  return {
    terrain: createStage(solids), authoritative, tick: 0, pilots: new Map(), structures: new Map(), events: [],
    remotePads: [], remoteFields: [], remoteTargets: [],
  }
}

export function spawnPilot(world: CombatWorld, spawn: Vec3, options: ArenaOptions = {},
  targets: readonly TargetDefinition[] = [], practice = false, seed?: number) {
  const pilot = new CombatArena(world, spawn, targets, practice, seed, options)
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
  world.events.length = 0
}

export interface CombatTurn { pilot: CombatArena; input: ArenaInput & { active?: boolean } }

export function stepCombat(world: CombatWorld, turns: readonly CombatTurn[], active = true, rotate = world.authoritative) {
  world.tick++
  if (!active) return
  const ready = turns.filter(({ pilot, input }) => {
    if (input.active === false) pilot.clearBufferedInput()
    return pilot.advance(input)
  })
  // Move everyone first, then capture all melee contacts before a hit can change a pose or guard.
  if (rotate && ready.length > 1) ready.push(...ready.splice(0, world.tick % ready.length))
  const melee = ready.map(({ pilot }) => pilot.collectMelee())
  for (const contact of melee) contact?.()
  for (const { pilot, input } of ready) pilot.resolve(input.combat)
  for (const { pilot } of turns) pilot.advanceProjectiles()
}
