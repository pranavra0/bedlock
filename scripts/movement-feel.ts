/** Deterministic traversal probes, without opponents: npx tsx scripts/movement-feel.ts */
import RAPIER from '@dimforge/rapier3d-compat'
import { createStage } from '../packages/shared/physics/stage'
import { createMotor } from '../packages/shared/movement/motor'
import { stepMovement } from '../packages/shared/movement/locomotion'
import { pilotMovement } from '../packages/content/movement/pilot'
import { patchedMovement } from '../packages/shared/combat/patches'
import { noPatches } from '../packages/content/patches/pilot'
import { vec } from '../packages/shared/movement/math'

await RAPIER.init()
const rows = []
for (const gravity of [22, 25, 28]) {
  for (const upgraded of [false, true]) {
    const base = { ...pilotMovement, gravity, rocket: { ...pilotMovement.rocket, acceleration: gravity + 29 } }
    const profile = patchedMovement(base, undefined, { ...noPatches(), ...(upgraded ? { lift: 4, thrust: 4, turn: 4 } : {}) })
    const world = createStage([])
    const motor = createMotor(world, vec(0, 30), profile)
    const input = { wish: vec(0, 0, -1), facing: vec(0, 0, -1), jump: false, crouch: false, boost: true, pitch: 0 }
    const step = (ticks: number) => { for (let i = 0; i < ticks; i++) stepMovement(motor, input) }
    step(60)
    const cruise = -motor.velocity.z
    const levelDrift = motor.position.y - 30
    input.pitch = 0.75
    step(30)
    const climb = motor.velocity.y
    input.boost = false
    input.wish = vec()
    step(30)
    const coast = -motor.velocity.z
    const falling = motor.velocity.y
    input.boost = true
    input.pitch = 0
    input.wish = vec(0, 0, 1)
    let brakeTicks = 0
    while (motor.velocity.z < 0 && brakeTicks < 120) { step(1); brakeTicks++ }
    rows.push({ gravity, build: upgraded ? '4 Lift/Thrust/Turn' : 'stock', cruise: cruise.toFixed(2), levelDrift: levelDrift.toFixed(3), climb: climb.toFixed(2), coast: coast.toFixed(2), falling: falling.toFixed(2), reverseSeconds: (brakeTicks / 60).toFixed(2), fuel: motor.rocket.fuel.toFixed(1) })
    world.free()
  }
}
console.table(rows)
