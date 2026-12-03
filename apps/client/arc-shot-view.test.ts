import { expect, it } from 'vitest'
import { Mesh, PerspectiveCamera, Scene, type BufferGeometry, type InstancedBufferGeometry } from 'three'
import type { FlightCue } from '../../packages/shared/combat/combat-input'
import { vec } from '../../packages/shared/movement/math'
import { ArcShotView } from './arc-shot-view'

const style = { kind: 'ability', ability: 'arcShot' } as const
const direction = vec(1)
const shot = (x: number, distance: number, discontinuity?: { index: number; point: ReturnType<typeof vec>; distance: number }) =>
  ({ id: 'arc', position: vec(x), distance, direction, ability: 'arcShot' as const, discontinuity })

function fixture() {
  const scene = new Scene()
  const camera = new PerspectiveCamera(70, 1, 0.09, 120)
  camera.position.set(0, 0, 10)
  const effect = new ArcShotView(scene, 'low')
  const draw = (time: number, abilities: ReturnType<typeof shot>[] = [], blend = 1) =>
    effect.update(time, camera, 720, false, { abilities }, [], blend)
  const cue = (beat: FlightCue['beat'], time: number, flightId = 'arc') =>
    effect.event({ type: 'flight', style, flightId, point: vec(), direction, beat }, 'test', time, false, camera.position)
  function geometry(order: number) {
    return scene.children.find((object): object is Mesh<BufferGeometry> => object instanceof Mesh && object.renderOrder === order)!.geometry
  }
  return { camera, effect, draw, cue, geometry }
}

it('splits reflected and reconciled rendered paths and ages out stationary ribbon samples', () => {
  const { effect, draw, geometry } = fixture()
  const reflected = { index: 1, point: vec(1.4), distance: 1.4 }
  draw(0, [shot(0, 0)])
  draw(0.02, [shot(1, 1)])
  draw(0.04, [shot(2, 2, reflected)])
  const mesh = geometry(7)
  expect(mesh.drawRange.count).toBe(18)
  const positions = mesh.getAttribute('position')
  // Each strip has its own endpoint vertices at the reflection, with zero tail width on the new strip.
  expect(positions.getX(11)).toBeCloseTo(1.4)
  expect(positions.getX(12)).toBeCloseTo(1.4)
  expect(positions.getY(12)).toBe(positions.getY(13))
  effect.reconcile(['arc'])
  draw(0.06, [shot(5, 3, reflected)])
  draw(0.08, [shot(6, 4, reflected)])
  expect(mesh.drawRange.count).toBe(24)
  expect(positions.getX(18)).toBeCloseTo(5)
  draw(0.1)
  expect(mesh.drawRange.count).toBe(24)
  draw(0.45)
  expect(mesh.drawRange.count).toBe(0)
})

it('deduplicates flight cues, preserves a CSS-sized distant head, and keeps primary impacts in a saturated pool', () => {
  const { camera, draw, cue, geometry } = fixture()
  camera.position.z = 58
  expect(cue('launch', 0)).toBe(true)
  expect(draw(0, [shot(0.82, 0.82)], 0)[0].position.x).toBe(0)
  expect(cue('launch', 0.03)).toBe(false)
  expect(cue('turn', 0.04)).toBe(true)
  expect(cue('turn', 0.05)).toBe(false)
  draw(0.12, [shot(0, 0)])
  const head = geometry(10) as InstancedBufferGeometry
  const pixels = head.getAttribute('shape').getY(0) * camera.projectionMatrix.elements[5] * 720 / 58
  expect(pixels).toBeGreaterThanOrEqual(8.49)
  expect(cue('direct', 0.13)).toBe(true)
  expect(cue('terrain', 0.14)).toBe(false)
  expect(draw(0.18, [shot(0, 0)])).toHaveLength(0)
  expect(head.instanceCount).toBe(0)
  for (let i = 0; i < 90; i++) cue('launch', 0.15, 'other/' + i)
  draw(0.18)
  const burst = geometry(12) as InstancedBufferGeometry
  const shapes = burst.getAttribute('shape')
  expect(burst.instanceCount).toBeLessThanOrEqual(shapes.count)
  const longest = Math.max(...Array.from({ length: burst.instanceCount }, (_, i) => shapes.getY(i) * 2))
  expect(longest).toBeCloseTo(2.04, 1)
})

it('pinches the last head on expiry without creating an impact glint', () => {
  const { draw, cue, geometry } = fixture()
  draw(0, [shot(0, 0)])
  draw(0.02, [shot(1, 1)])
  expect(cue('expire', 0.021)).toBe(true)
  draw(0.04)
  expect((geometry(10) as InstancedBufferGeometry).instanceCount).toBe(1)
  expect((geometry(12) as InstancedBufferGeometry).instanceCount).toBe(0)
  expect(geometry(7).drawRange.count).toBeGreaterThan(0)
  draw(0.115)
  expect((geometry(10) as InstancedBufferGeometry).instanceCount).toBe(0)
  expect(geometry(7).drawRange.count).toBeGreaterThan(0)
})
