import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { arenaMaps } from '../../packages/content/maps'
import { mapIds } from '../../packages/content/maps/arena'
import { rigIds } from '../../packages/content/rigs/pilot'
import { placeRigStands, touchRigStands } from '../../packages/shared/combat/practice'
import { createCombatWorld, disposeCombatWorld, practicePolicy, spawnPilot } from '../../packages/shared/combat/world'
import { flat, length, minus, plus, vec } from '../../packages/shared/movement/math'
import { hasClearPath } from '../../packages/shared/physics/stage'

beforeAll(async () => { await RAPIER.init() })

it.each(mapIds)('stands every rig on open ground a short trip from the %s practice start', id => {
  const map = arenaMaps[id]
  const world = createCombatWorld(map, { targets: map.practice.targets, breakable: 'owned', policy: practicePolicy })
  try {
    expect(map.practice.rigs.map(stand => stand.rig).sort()).toEqual([...rigIds].sort())
    const stands = placeRigStands(world, map.practice.rigs)
    stands.forEach((stand, index) => {
      const drop = map.practice.rigs[index].position.y - stand.position.y
      // Found the ground just under the authored point, not some floor far below.
      expect(drop, stand.rig).toBeGreaterThan(-0.5)
      expect(drop, stand.rig).toBeLessThan(2.5)
      expect(length(flat(minus(stand.position, map.practice.spawn))), stand.rig).toBeLessThan(45)
      // Open sky above: a pilot can fly in.
      expect(hasClearPath(world.terrain, plus(stand.position, vec(0, 0.4)), plus(stand.position, vec(0, 6))), stand.rig).toBe(true)
    })
  } finally { disposeCombatWorld(world) }
})

it('installs a stand\'s rig on the pilot who reaches it, and leaves the stand there', () => {
  const map = arenaMaps.dunes
  const world = createCombatWorld(map, { targets: map.practice.targets, breakable: 'owned', policy: practicePolicy })
  try {
    const pilot = spawnPilot(world, map.practice.spawn)
    const stands = placeRigStands(world, map.practice.rigs)
    expect(touchRigStands(pilot, stands)).toBeUndefined()
    const comet = stands.find(stand => stand.rig === 'comet')!
    pilot.movement.position = plus(comet.position, vec(0, 1, 0))
    expect(touchRigStands(pilot, stands)).toBe('comet')
    expect(pilot.rig.id).toBe('comet')
    expect(touchRigStands(pilot, stands)).toBeUndefined()
    expect(stands).toHaveLength(rigIds.length)
  } finally { disposeCombatWorld(world) }
})
