import RAPIER from '@dimforge/rapier3d-compat'
import { expect, it } from 'vitest'
import { vec } from '../movement/math'
import { addPropHurtbox, sphereShape } from './hitboxes'
import { setPracticeLoadout } from './practice'
import { createVitals } from './rules'
import { addBody } from './spatial'
import { createCombatWorld, disposeCombatWorld, spawnPilot, stepPilot } from './world'
import { placeable } from './placeables'

it('runs through a prop, burns a late arrival and loses the boost after expiry', async () => {
  await RAPIER.init()
  const world = createCombatWorld([{ center: vec(0,-.5), size: vec(800,1,800), tone: 'floor' }])
  try {
    const pilot = spawnPilot(world, vec(0,.018), { id: 'runner' })
    function target(id: string, x: number) {
      const vitals = createVitals()
      world.entities.create(id)
      addBody(world,id,{ position: vec(x,1) },{ velocity: vec() },{})
      addPropHurtbox(world,id,[{ center: vec(), shape: sphereShape(.3) }],vitals)
      return vitals
    }
    const first = target('bell', 6)
    setPracticeLoadout(pilot, { ability: 'firebird' })
    const run = (deployPressed = false) => stepPilot(pilot, {
      aim: { yaw: 0, pitch: 0, shoulder: 1, ads: false },
      movement: { wish: vec(1), facing: vec(1), jump: false, crouch: false },
      combat: { fire: false, melee: false, meleePressed: false, deployPressed },
    })
    run(true)
    pilot.movement.rocket.fuel = 0
    for (let i=0;i<35;i++) run()
    expect(pilot.movement.velocity.x).toBeGreaterThan(20)
    expect(pilot.movement.rocket.fuel).toBe(pilot.movement.tuning.rocket.capacity)
    const late = target('lantern', 6)
    const before = late.value
    run()
    expect(first.value).toBeLessThan(before)
    expect(late.value).toBeLessThan(before)
    for (let i=0;i<690;i++) run()
    expect(pilot.movement.velocity.x).toBeCloseTo(pilot.movement.tuning.runSpeed)
    expect([...world.entities.values(placeable)]).toHaveLength(0)
  } finally { disposeCombatWorld(world) }
})
