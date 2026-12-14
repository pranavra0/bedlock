import { expect, it } from 'vitest'
import { Color, Mesh, MeshBasicMaterial } from 'three'
import { noPatches, patchCap } from '../../../packages/content/patches/pilot'
import { vec } from '../../../packages/shared/movement/math'
import { PilotInk } from './pilot-ink'

const pose = { position: vec(), velocity: vec(), health: 100, maxHealth: 100 }

it('keeps a hit on the moving pilot and roughens the stroke below 35% health', () => {
  const ink = new PilotInk()
  ink.update(pose, 0, 0)
  ink.ripple(vec(.25, 1, 0))
  ink.update({ ...pose, position: vec(3, 0, 0), health: 15 }, .1, .1)
  expect(ink.hit.toArray()).toEqual([3.25, 1, 0, .1])
  expect(ink.damage.value).toBeGreaterThan(0)
  ink.update(pose, 1, .9)
  expect(ink.damage.value).toBe(0)
})

it('pulses for a ready parry or the shared patch cap', () => {
  const ink = new PilotInk()
  const time = .14 / .72
  const patches = { ...noPatches(), lift: patchCap - 1 }
  ink.update({ ...pose, patches, rig: 'kite' }, time, 0)
  const base = ink.border.value
  patches.lift++
  ink.update({ ...pose, patches }, time, 0)
  expect(ink.border.value).toBeGreaterThan(base)
  ink.update({ ...pose, parryReady: true }, time, 0)
  expect(ink.border.value).toBeGreaterThan(base)
})

it('flickers gently at full health and strongly at critical health', () => {
  const ink = new PilotInk()
  const sample = (health: number) => {
    ink.reset()
    return Array.from({ length: 30 }, () => {
      ink.update({ ...pose, health }, 0, 1 / 60)
      return ink.flicker.clone()
    })
  }
  const healthy = sample(100)
  expect(healthy[0]).not.toEqual(healthy[1])
  expect(Math.min(...healthy.map(frame => frame.w))).toBeGreaterThan(.87)

  const critical = sample(5)
  expect(Math.max(...critical.map(frame => Math.hypot(frame.x, frame.y)))).toBeGreaterThan(4)
  expect(Math.max(...critical.map(frame => frame.z))).toBeGreaterThan(3)
  expect(Math.min(...critical.map(frame => frame.w))).toBeLessThan(.12)
  ink.update({ ...pose, health: 0 }, 0, 1 / 60)
  expect(ink.flicker.toArray()).toEqual([0, 0, 1, 1])
})

it('isolates shared hull materials and restores them on restyle', () => {
  const source = new MeshBasicMaterial({ name: 'Actor outline' })
  const mesh = new Mesh(undefined, source)
  const ink = new PilotInk()
  ink.install(mesh)
  expect(mesh.material).not.toBe(source)
  expect(mesh.geometry).toMatchObject({ instanceCount: 2 })
  ink.dispose()
  expect(mesh.geometry).not.toHaveProperty('instanceCount')
  expect(mesh.material).toBe(source)
})

it('flashes the defender, returns to seat colour and clears dash strokes on respawn', () => {
  const ink = new PilotInk()
  ink.update(pose, 0, 0)
  const base = ink.color.clone()
  ink.parry(vec(0, 1, 0))
  ink.update(pose, 0, 0)
  expect(ink.color.getHex()).toBe(0xfff9dd)
  ink.update(pose, .13, .13)
  expect(ink.color).toEqual(base.clone().lerp(new Color(0xffce48), 1 - .13 / .32))
  ink.update(pose, .33, .2)
  expect(ink.color).toEqual(base)
  ink.dash(vec(-1, 0, 0))
  ink.update(pose, .53, .2)
  expect(ink.dashStroke.toArray()).toEqual([-1, 0, 0, .5])
  ink.reset()
  expect(ink.dashStroke.w).toBe(0)
  expect(ink.hit.w).toBe(1)
})

it('holds forward dash spikes through the first 100 ms and lets them decay', () => {
  const ink = new PilotInk()
  ink.dash(vec(0, 0, -1))
  ink.update(pose, .1, .1)
  expect(ink.dashStroke.w).toBeGreaterThan(.72)
  ink.update(pose, .41, .31)
  expect(ink.dashStroke.w).toBe(0)
})

it('keeps the damaged silhouette without speed trails or flashes in reduced motion', () => {
  const ink = new PilotInk()
  ink.dash(vec(0, 0, -1))
  ink.parry(vec(0, 1, 0))
  ink.update({ ...pose, velocity: vec(0, 0, -24), health: 12 }, 0, 0, true)
  expect(ink.velocity.length()).toBe(0)
  expect(ink.dashStroke.w).toBe(0)
  expect(ink.hit.w).toBe(1)
  expect(ink.damage.value).toBeGreaterThan(.75)
  expect(ink.flicker.toArray()).toEqual([0, 0, 1, 1])
})
