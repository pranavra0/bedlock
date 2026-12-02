import { Bone, Object3D, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { FootPlant } from './foot-plant'

it('adjusts a grounded ankle without changing bone lengths or accumulating on the next pose', () => {
  const root = new Object3D()
  const hip = new Bone()
  const knee = new Bone()
  const ankle = new Bone()
  hip.name = 'hip'
  knee.name = 'knee'
  ankle.name = 'ankle'
  hip.position.set(0, 1.1, 0)
  knee.position.set(0, -0.49, 0.18)
  ankle.position.set(0, -0.51, -0.18)
  root.add(hip)
  hip.add(knee)
  knee.add(ankle)

  const ik = new FootPlant(root, [['hip', 'knee', 'ankle']])
  const initial = ankle.getWorldPosition(new Vector3())
  const lengths = [knee.position.length(), ankle.position.length()]
  ik.apply(({ x, z }) => ({ x, y: 0.26, z }), 0, 0.34, 0, 1)
  const planted = ankle.getWorldPosition(new Vector3())
  expect(planted.y).toBeCloseTo(initial.y + 0.155, 3)
  expect(planted.z).toBeCloseTo(initial.z, 3)
  expect([knee.position.length(), ankle.position.length()]).toEqual(lengths)
  ik.restore()
  expect(ankle.getWorldPosition(new Vector3()).distanceTo(initial)).toBeLessThan(1e-6)
})
