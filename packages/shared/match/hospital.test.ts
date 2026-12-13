import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { hospital } from '../../content/match/hospital'
import { health } from '../combat/components'
import { combatTargets, traceShot } from '../combat/hitboxes'
import { applyDamage } from '../combat/damage'
import { ticks } from '../combat/rules'
import { plus, vec } from '../movement/math'
import { beginFinal } from './final'
import { advanceHospital, hospitalState, responder } from './hospital'
import { hasBounty } from './loot'
import { beginRound } from './round'
import { patchService, visitService } from './services'
import { matchSnapshots } from './snapshots'
import { createMatch, disposeMatch, joinMatch, operators, stepMatch } from './world'

beforeAll(async () => { await RAPIER.init() })

it('dispatches harmless surgeons, awards one bounty and reopens the clinic without refreshing visits', () => {
  const match = createMatch(undefined, undefined, 1, 42, 'paradiso')
  try {
    joinMatch(match, 'patient')
    joinMatch(match, 'hunter')
    beginRound(match)
    const [a, b] = operators(match)
    const [[clinic]] = match.entities.query(patchService)
    const site = match.map.clinic!.position
    a.movement.position = plus(site, vec(1, .02))
    expect(visitService(a)).toBeDefined()
    const aim = () => traceShot(a, plus(site, vec(1, 1)), vec(-1), 2, combatTargets(a)).target?.id
    expect(aim()).toBe(clinic)
    const kill = () => applyDamage(match, { source: a.id, target: clinic, amount: 999, delivery: 'weapon' })
    kill()
    expect(aim()).toBeUndefined()
    expect(a.life.kills).toBe(0)
    expect(hasBounty(match, a)).toBe(true)
    const start = match.tick
    stepMatch(match)
    const snapshot = matchSnapshots(match).get(b.id)!.ffa.hospital!
    expect(snapshot.target).toBe(a.id)
    const [first] = match.entities.values(responder)
    first.motor.position = plus(a.movement.position, vec(1))
    const hp = a.vitals.value
    advanceHospital(match)
    expect(a.movement.velocity.x).toBeLessThan(-1)
    expect(a.vitals.value).toBe(hp)
    for (let i = 0; i < ticks(5); i++) {
      match.tick++
      advanceHospital(match)
    }
    expect(hospitalState(match)?.crowd).toHaveLength(hospital.count)
    expect(snapshot.crowd).toHaveLength(1)
    expect(a.vitals.value).toBe(hp)
    a.life.spawnProtectedUntil = 0
    applyDamage(match, { source: b.id, target: a.id, amount: 999, delivery: 'weapon' })
    advanceHospital(match)
    expect(b.patches.lift).toBe(hospital.reward)
    expect(hasBounty(match, a)).toBe(false)
    expect(match.entities.values(responder)).toHaveLength(0)
    b.movement.position = plus(site, vec(-1))
    expect(visitService(b)).toBeUndefined()
    match.tick = start + ticks(hospital.seconds)
    advanceHospital(match)
    expect(hospitalState(match)).toBeUndefined()
    expect(match.entities.get(clinic, health)?.value).toBe(hospital.health)
    expect(visitService(b)).toBeDefined()
    a.vitals.value = hp
    expect(visitService(a)).toBeUndefined()
    kill()
    advanceHospital(match)
    expect(match.entities.values(responder)).toHaveLength(1)
    match.tick += ticks(hospital.seconds)
    advanceHospital(match)
    expect(hasBounty(match, a)).toBe(false)
    expect(match.entities.values(responder)).toHaveLength(0)
    expect(b.patches.lift).toBe(hospital.reward)
    kill()
    advanceHospital(match)
    beginFinal(match)
    expect(match.entities.values(responder)).toHaveLength(0)
    expect(match.entities.values(patchService)).toHaveLength(0)
  } finally { disposeMatch(match) }
})
