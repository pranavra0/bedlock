import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { addPatches } from '../combat/patches'
import { applyDamage } from '../combat/damage'
import { respawn } from '../combat/combatant'
import { plus, vec } from '../movement/math'
import { groundPosition } from '../physics/stage'
import { idleFor, queueInput } from './commands'
import { encodeInput } from './protocol'
import { beginRound } from './round'
import { matchSnapshots } from './snapshots'
import { placeServices, visitService } from './services'
import { createMatch, disposeMatch, joinMatch, operators, stepMatch } from './world'

beforeAll(async () => { await RAPIER.init() })

it('applies a private, once-per-pilot visit through the match input and snapshot paths', () => {
  const match = createMatch(undefined, undefined, 1, 42, 'paradiso')
  try {
    joinMatch(match, 'a')
    joinMatch(match, 'b')
    beginRound(match)
    const { position } = match.map.clinic!
    expect(groundPosition(match.terrain, position, 1)?.y).toBeCloseTo(position.y + .12)
    const [a, b] = operators(match)
    const interact = () => {
      const input = idleFor(a)
      const command = encodeInput(a.lastSequence + 1, 0,
        { ...input, combat: { ...input.combat, interactPressed: true } }, true, a.life.revision)
      expect(queueInput(match, a.id, command)).toBe(true)
      stepMatch(match)
    }
    interact()
    expect(a.patches.weight).toBe(0)
    a.movement.position = plus(position, vec(1, .02))
    interact()
    expect(a.patches.weight).toBe(-5)
    const snapshots = matchSnapshots(match)
    expect(snapshots.get('a')!.self.patches.weight).toBe(-5)
    expect(snapshots.get('a')!.operators[0].treated).toBe(true)
    expect(snapshots.get('b')!.progression.some(e => e.type === 'objective')).toBe(false)
    a.life.spawnProtectedUntil = 0
    applyDamage(match, { source: b.id, target: a.id, amount: 9999, delivery: 'weapon' })
    expect(a.vitals.value).toBeLessThanOrEqual(0)
    expect(a.patches.weight).toBe(-5)
    respawn(a)
    a.movement.position = plus(position, vec(1, .02))
    interact()
    expect(a.patches.weight).toBe(-5)
    b.movement.position = plus(position, vec(-1, .02))
    addPatches(b, 'weight', -2, true)
    visitService(b)
    expect(b.patches.weight).toBe(-7)
    expect(addPatches(b, 'weight', -1, true)).toBe(0)
    expect(addPatches(b, 'weight', 1)).toBe(1)
    placeServices(match)
    addPatches(a, 'weight', 11)
    expect(a.patches.weight).toBe(6)
    visitService(a)
    expect(a.patches.weight).toBe(1)
  } finally { disposeMatch(match) }
})
