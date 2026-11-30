import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { sandboxItems } from '../../content/items/sandbox'
import { playground, spawn, trainingTargets } from '../../content/maps/playground'
import type { ItemDefinition } from '../items/loadout'
import { FixedClock } from '../movement/clock'
import { flat, length, vec } from '../movement/math'
import { createStage, type StageBox } from '../physics/stage'
import { CombatArena, type ArenaInput, type CombatEvent } from './arena'
import { combatTuning, ticks, Vitals, type Damage } from './rules'
import type { TargetDefinition } from './targets'

beforeAll(async () => { await RAPIER.init() })

const floor: StageBox = { center: vec(0, -0.5), size: vec(150, 1, 150), tone: 'floor' }
const spawnPoint = vec(0, 0.016, 0)
const wall = (x: number, z: number, width = 4, height = 4, depth = 0.5): StageBox => ({
  center: vec(x, height / 2, z), size: vec(width, height, depth), tone: 'wall',
})
const standingShot = { id: 'practice', position: vec(0.65, 0, -8) }
const idle: ArenaInput = {
  movement: { wish: vec(), facing: vec(0, 0, -1), jump: false, dash: false, crouch: false },
  combat: { fire: false, reload: false, melee: false, meleePressed: false, parry: false, abilities: [] },
  aim: { yaw: 0, pitch: -0.1, shoulder: 1, ads: true },
}
type Controls = { [K in keyof ArenaInput]?: Partial<ArenaInput[K]> }

function yard(definitions: TargetDefinition[] = [], stage = [floor], at = spawnPoint, items = sandboxItems) {
  const world = createStage(stage)
  const events: CombatEvent[] = []
  const arena = new CombatArena(world, at, definitions, items, event => events.push(event), true)
  const step = (input: Controls = {}, count = 1) => {
    for (let i = 0; i < count; i++) arena.step({
      movement: { ...idle.movement, ...input.movement },
      combat: { ...idle.combat, ...input.combat },
      aim: { ...idle.aim, ...input.aim },
    })
  }
  const equip = (...items: string[]) => expect(arena.shop({ type: 'replace', items }).ok).toBe(true)
  return { arena, events, step, equip }
}

describe('fixed-tick combat', () => {
  it('keeps firing, recoil and reload independent of movement and rendering', () => {
    const { arena, events, step } = yard([standingShot])
    step({ combat: { fire: true } }, 24)
    expect(arena.ammo).toBe(20)
    expect(events.filter(event => event.type === 'shot')).toHaveLength(4)
    expect(arena.targets[0].health.value).toBe(252)
    expect(arena.recoil).toBeGreaterThan(0)
    step({ combat: { reload: true }, movement: { wish: vec(0, 0, -1), dash: true } })
    expect(arena.reloadRemaining).toBeCloseTo(1.8)
    expect(arena.movement.mode).toBe('Dash')
    step({ combat: { fire: true }, movement: { wish: vec(0, 0, -1) } }, 30)
    expect(arena.ammo).toBe(20)
    expect(arena.movement.position.z).toBeLessThan(-4)
    expect(arena.recoil).toBe(0)
    step({}, 78)
    expect(arena.ammo).toBe(24)
  })

  it('applies headshot and range scaling', () => {
    const head = yard([standingShot])
    head.step({ combat: { fire: true }, aim: { pitch: -0.016 } })
    expect(head.arena.targets[0].health.value).toBe(282)
    expect(head.events).toContainEqual(expect.objectContaining({ type: 'hit', headshot: true, amount: 18 }))

    const far = yard([{ ...standingShot, position: vec(0.68, 0, -59) }])
    far.step({ combat: { fire: true }, aim: { pitch: -0.015 } })
    expect(far.arena.targets[0].health.value).toBeCloseTo(293.4, 1)
  })

  it('rejects shoulder-peeking shots with a blocked muzzle and honors walls on melee', () => {
    const peek = yard([{ ...standingShot, position: vec(0.72, 0, -5) }], [floor, wall(0, -0.7, 0.99)])
    peek.step({ combat: { fire: true } })
    expect(peek.events).toContainEqual(expect.objectContaining({ type: 'shot', surface: true }))
    expect(peek.arena.targets[0].health.value).toBe(300)

    const melee = yard([{ ...standingShot, position: vec(0, 0, -1.8) }], [floor, wall(0, -0.9)])
    melee.step({ combat: { meleePressed: true } })
    expect(melee.arena.targets[0].health.value).toBe(300)
  })

  it('resolves light melee and a charged heavy with reliable knockback', () => {
    const { arena, events, step } = yard([{ ...standingShot, position: vec(0, 0, -1.7) }])
    step({ combat: { meleePressed: true } })
    expect(arena.targets[0].health.value).toBe(255)
    step({}, 35)
    step({ combat: { melee: true } }, 20)
    expect(arena.chargingMelee).toBe(true)
    expect(arena.targets[0].health.value).toBe(255)
    step({ combat: { melee: true } }, 6)
    expect(arena.targets[0].health.value).toBe(173)
    expect(arena.targets[0].velocity.z).toBeLessThan(-5)
    expect(events).toContainEqual(expect.objectContaining({ type: 'melee', heavy: true }))
  })

  it('requires a timed, facing parry and lets the sparring dummy kill and respawn the player', () => {
    const spar = { id: 'spar', behavior: 'sparring' as const, position: vec(0, 0, -1.7) }
    const good = yard([spar])
    good.step({}, 72)
    good.step({ combat: { parry: true } }, 7)
    expect(good.arena.player.value).toBe(300)
    expect(good.events.some(event => event.type === 'parried')).toBe(true)
    expect(good.arena.targets[0].health.hasStatus('stun')).toBe(true)

    const wrong = yard([spar])
    wrong.step({}, 72)
    wrong.step({ aim: { yaw: Math.PI }, combat: { parry: true } }, 7)
    expect(wrong.arena.player.value).toBe(240)
    for (let i = 0; i < 480 && !wrong.arena.player.dead; i++) wrong.step()
    expect(wrong.arena.player.dead).toBe(true)
    expect(wrong.arena.deaths).toBe(1)
    expect(wrong.arena.respawnRemaining).toBeGreaterThan(0)
    wrong.step({}, ticks(3))
    expect(wrong.arena.player.value).toBe(300)
    expect(wrong.events.some(event => event.type === 'respawn')).toBe(true)
  })

  it('telegraphs a patrolling drone shot, which can be dodged or blocked by cover', () => {
    const drone = { id: 'drone', behavior: 'drone' as const, position: vec(0, 0, -8),
      patrol: { offset: vec(2, 0, 0), period: 4 } }
    const open = yard([drone])
    open.step({}, 46)
    expect(open.arena.targets[0].position.x).toBeGreaterThan(1)
    expect(open.events).toContainEqual(expect.objectContaining({ type: 'telegraph', attack: 'rifle' }))
    open.step({}, 45)
    expect(open.arena.player.value).toBe(274)
    const evade = yard([drone])
    evade.step({}, 46)
    evade.step({ movement: { wish: vec(1, 0, 0), dash: true } }, 45)
    expect(evade.arena.player.value).toBe(300)
    const hidden = yard([drone], [floor, wall(0, -4, 10)])
    hidden.step({}, 230)
    expect(hidden.arena.player.value).toBe(300)
    expect(hidden.events.some(event => event.type === 'telegraph')).toBe(false)
  })

  it('replays the sandbox deterministically at different render rates', () => {
    const replay = (fps: number) => {
      const { arena, events, step, equip } = yard(trainingTargets, playground, spawn)
      equip(...sandboxItems.map(item => item.id))
      const clock = new FixedClock()
      for (let frame = 0; frame < fps * 5; frame++) clock.advance(1 / fps, () => {
        const now = arena.tick
        step({
          movement: { wish: vec(0, 0, -1), dash: now === 12, crouch: now >= 24 && now < 60,
            jump: now === 68 },
          combat: { fire: now < 100, reload: now === 125, abilities: now === 74 ? [2] : now === 105 ? [1] : [] },
          aim: { pitch: -0.07, ads: true },
        })
      })
      const { lastWall: _, ...movement } = arena.movement.getSnapshot()
      return { tick: arena.tick, movement, health: arena.player.value, ammo: arena.ammo, events,
        enemies: arena.targets.map(target => [target.position, target.health.value]) }
    }
    expect(replay(30)).toEqual(replay(144))
  })
})

describe('sandbox effects in combat', () => {
  it('changes capacity, armor, slide carry and moving bullet damage through equipment', () => {
    const make = (...items: string[]) => {
      const result = yard([standingShot])
      result.equip(...items)
      result.step({ movement: { wish: vec(0, 0, -1), dash: true } })
      result.step({ movement: { wish: vec(0, 0, -1), crouch: true }, combat: { fire: true } })
      result.step({ movement: { wish: vec(0, 0, -1), crouch: true } }, 55)
      return result.arena
    }
    const base = make()
    const boosted = make('extra-stamina', 'reinforced-armor', 'frictionless-soles', 'momentum-rounds')
    expect(boosted.player.max).toBe(365)
    expect(boosted.player.value).toBe(365)
    expect(boosted.movement.staminaCapacity).toBe(4)
    expect(boosted.movement.stamina).toBe(3)
    expect(length(flat(boosted.movement.velocity))).toBeGreaterThan(length(flat(base.movement.velocity)) + 1)
    expect(boosted.targets[0].health.value).toBeLessThan(base.targets[0].health.value)
  })

  it('grapples upward, keeps exit speed and can combine with Blink', () => {
    const { arena, step, equip } = yard([], [floor, wall(0, -13, 8, 8)])
    equip('grappling-hook', 'blink')
    step({ aim: { pitch: 0.31 }, combat: { abilities: [0] } })
    expect(arena.effects.tether).toBeDefined()
    step({ aim: { pitch: 0.31 } }, 17)
    expect(arena.movement.position.y).toBeGreaterThan(0.2)
    expect(arena.movement.velocity.z).toBeLessThan(-5)
    const before = arena.movement.position
    const speed = length(flat(arena.movement.velocity))
    step({ aim: { yaw: -Math.PI / 2, pitch: 0.09 }, combat: { abilities: [1] } })
    expect(arena.movement.position.x - before.x).toBeGreaterThan(7.7)
    expect(length(flat(arena.movement.velocity))).toBeGreaterThan(speed * 0.8)
    step({ movement: { dash: true } })
    expect(arena.effects.tether).toBeUndefined()
  })

  it('clips Blink at walls, rejects blocked casts, and does not refresh cooldowns when swapped', () => {
    const { arena, equip, events, step } = yard([], [floor, wall(0, -3)])
    equip('blink')
    step({ aim: { pitch: 0 }, combat: { abilities: [0] } })
    expect(arena.movement.position.z).toBeLessThan(-2)
    expect(arena.movement.position.z).toBeGreaterThan(-2.74)
    expect(arena.effects.cooldown('blink')).toBeCloseTo(8)
    equip()
    equip('blink')
    expect(arena.effects.cooldown('blink')).toBeCloseTo(8)
    arena.resetRange()
    arena.movement.reposition(vec(0, 0.017, -2.1))
    step({ aim: { pitch: 0 }, combat: { abilities: [0] } })
    expect(events).toContainEqual({ type: 'abilityDenied', message: 'Path blocked.' })
    expect(arena.effects.cooldown('blink')).toBe(0)
  })

  it('blinks from a resting capsule while aiming slightly down on the combat floor', () => {
    const { arena, equip, step } = yard(trainingTargets, playground, spawn)
    equip('blink')
    step({ aim: { ads: false, pitch: -0.07 } }, 45)
    step({ aim: { ads: false, pitch: -0.07 }, combat: { abilities: [0] } })
    expect(arena.movement.position.z).toBeCloseTo(spawn.z - 8, 1)
    expect(arena.movement.grounded).toBe(true)
    expect(arena.effects.cooldown('blink')).toBeCloseTo(8)
  })

  it('rejects grounded Meteor, hits on landing once and pushes only enemies with line of sight', () => {
    const { arena, step, events, equip } = yard([
      { id: 'near', position: vec(0, 0, -2) },
      { id: 'hidden', position: vec(2.2, 0, 0) },
      { id: 'far', position: vec(0, 0, -6) },
    ], [floor, wall(1.2, 0, 0.3, 2, 2)])
    equip('meteor-drive')
    step({ combat: { abilities: [0] } })
    expect(arena.effects.cooldown('meteor-drive')).toBe(0)
    step({ movement: { jump: true } })
    step({}, 11)
    step({ combat: { abilities: [0] } })
    expect(arena.effects.diving).toBe(true)
    expect(arena.movement.velocity.y).toBeLessThan(-23)
    step({}, 12)
    expect(events.filter(event => event.type === 'area')).toHaveLength(1)
    expect(arena.targets.map(target => target.health.value)).toEqual([220, 300, 300])
    expect(arena.targets[0].position.z).toBeLessThan(-2.35)
    expect(arena.effects.diving).toBe(false)
  })

  it('converts a real burst into a temporary, internally cooled shield', () => {
    const { arena, step, events, equip } = yard([{ id: 'spar', behavior: 'sparring', position: vec(0, 0, -1.7) }])
    equip('reactive-shield')
    step({}, 78)
    expect(arena.player.value).toBe(240)
    expect(arena.player.shield).toBe(65)
    step({}, 105)
    expect(arena.player.value).toBe(240)
    expect(arena.player.shield).toBe(5)
    step({}, 105)
    expect(arena.player.value).toBe(185)
    expect(arena.player.shield).toBe(0)
    expect(events.filter(event => event.type === 'shield')).toHaveLength(1)
  })

  it('handles typed resistances, shield expiry and capped status stacks', () => {
    const stats = new Vitals(100, { ballistic: 0.25, spirit: 0.1, true: 0.5 })
    const deal = (damageType: Damage['damageType']) =>
      stats.damage({ amount: 20, source: 'a', target: 'b', damageType, delivery: 'weapon' }, 1)
    stats.addShield('test', 10, 20)
    expect(deal('ballistic')).toEqual({ health: 5, absorbed: 10 })
    expect(deal('spirit').health).toBe(18)
    expect(deal('true').health).toBe(20)
    stats.addShield('test', 10, 20)
    const status = { source: 'a', kind: 'burn' as const, until: 21, nextTick: 10, strength: 5, interval: 10 }
    stats.addStatus(status, 2)
    stats.addStatus(status, 2)
    stats.addStatus(status, 2)
    const periodic: number[] = []
    for (let tick = 1; tick <= 21; tick++) stats.advance(tick, value => periodic.push(value.strength * value.stacks))
    expect(periodic).toEqual([10, 10])
    expect(stats.shield).toBe(0)
    expect(stats.statuses).toHaveLength(0)
  })

  it('supports data-authored lifesteal, burning hits and bounded follow-up procs', () => {
    const testItem: ItemDefinition = {
      ...sandboxItems[0], id: 'test-passives', statModifiers: [],
      passiveEffects: [
        { id: 'lifesteal', trigger: 'damageDealt', effects: [{ kind: 'heal', amount: 0, damageFraction: 0.5 }] },
        { id: 'burning-hit', trigger: 'hit', delivery: 'weapon', effects: [
          { kind: 'status', status: 'burn', duration: 0.6, strength: 5, interval: 0.25 },
        ] },
        { id: 'aftershock', trigger: 'hit', effects: [
          { kind: 'areaDamage', damage: 4, damageType: 'spirit', radius: 2, proc: 0.5 },
        ] },
      ],
    }
    const { arena, equip, step, events } = yard([standingShot,
      { id: 'spar', behavior: 'sparring', position: vec(-1.5, 0, -1) },
    ], [floor], spawnPoint, [testItem])
    equip(testItem.id)
    step({}, 78)
    expect(arena.player.value).toBe(240)
    step({ combat: { fire: true } })
    expect(arena.player.value).toBe(247)
    expect(arena.targets[0].health.value).toBe(284)
    step({}, 32)
    expect(arena.targets[0].health.value).toBe(274)
    expect(arena.player.value).toBe(247)
    expect(events.filter(event => event.type === 'area')).toHaveLength(1)
  })
})
