import { meteorEvent as tuning, meteorFlights, type MeteorSize } from '../../content/match/meteor'
import { patchIds } from '../../content/patches/pilot'
import { impactReceipt, impactReward } from '../combat/impact-rewards'
import { transform } from '../combat/components'
import { spawnFlight } from '../combat/projectiles'
import { ticks } from '../combat/rules'
import { groundPosition, canPlace } from '../physics/stage'
import { plus, scale, unit, vec, type Vec3 } from '../movement/math'
import { seededRandom } from './random'
import { spawnPickup } from './loot'
import { pickup, type Match } from './world'

export interface MeteorStrike {
  id: string
  position: Vec3
  /** Unit flight direction, shared by the shower so the whole sky slants one way. */
  direction: Vec3
  launch: number
  impactAt: number
  size: MeteorSize
  giant: boolean
  launched: boolean
  impact?: { id: string; position: Vec3; tick: number }
}

export interface MeteorSequence {
  id: string
  start: number
  end: number
  name: string
  strikes: MeteorStrike[]
}

const patchCount: Record<MeteorSize, number> = { small: 0, large: 1, giant: tuning.giantPatches }

/** Site, scatter and schedule draws happen once. No per-frame randomness is used. */
export function startMeteorEvent(match: Match, tick = match.tick) {
  const sites = match.map.meteorSites
  if (!sites?.length || match.status !== 'live') return
  clearMeteorEvent(match)
  match.meteorStarted = true
  const random = seededRandom(match.seed ^ Math.imul(match.round, 0x6d2b79f5) ^ tick)
  const pool = [...sites]
  const ordered = Array.from({ length: sites.length }, () => pool.splice(Math.floor(random() * pool.length), 1)[0])
  const finalSite = ordered[0]
  const id = `meteor/${match.round}/${tick}`
  const heading = random() * Math.PI * 2
  const slant = (amount: number) => unit(vec(Math.cos(heading) * amount, -1, Math.sin(heading) * amount))
  // Look down from open sky, so sheltered tunnels are never selected.
  const land = (point: Vec3) => {
    const ground = groundPosition(match.terrain, plus(point, vec(0, 300)), 600)
    return ground && match.map.contains(ground) ? ground : undefined
  }
  const scattered = (site: Vec3) => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const angle = random() * Math.PI * 2
      const reach = Math.sqrt(random()) * tuning.scatter
      const ground = land(plus(site, vec(Math.cos(angle) * reach, 0, Math.sin(angle) * reach)))
      if (ground) return ground
    }
    return land(site) ?? site
  }

  const total = tuning.smallCount + tuning.largeCount
  const sizes: MeteorSize[] = Array.from({ length: total }, () => 'small')
  for (let index = 0; index < tuning.largeCount; index++) sizes[Math.floor((index + 0.5) * total / tuning.largeCount)] = 'large'
  const strikes: MeteorStrike[] = sizes.map((size, index) => {
    const site = ordered[(index + 1) % ordered.length].position
    const descent = tuning.descent[size as 'small' | 'large']
    const window = tuning.shower - descent
    const launch = tick + ticks(tuning.warning + Math.min(window, (index + random() * 0.9) / total * window))
    return { id: `${id}/${index}`, position: scattered(site), direction: slant(tuning.slant * (0.8 + random() * 0.4)),
      launch, impactAt: launch + ticks(descent), size, giant: false, launched: false }
  })
  const finale = tick + ticks(tuning.warning + tuning.shower)
  strikes.push({ id: `${id}/${total}`, position: land(finalSite.position) ?? finalSite.position, direction: slant(tuning.slant * 0.5),
    launch: finale, impactAt: finale + ticks(tuning.finale), size: 'giant', giant: true, launched: false })
  match.meteor = { id, start: tick, end: finale + ticks(tuning.finale + tuning.recovery), name: finalSite.name, strikes }
  match.notices.push({ event: { type: 'fieldEvent', name: 'Meteor shower incoming!', position: finalSite.position, warning: true } })
}

export function clearMeteorEvent(match: Match) {
  for (const [id] of match.entities.query(impactReward)) match.entities.destroy(id)
  for (const [id] of match.entities.query(impactReceipt)) match.entities.destroy(id)
  match.meteor = undefined
}

/** Where a strike's body is centered `seconds` before impact. Shared by the server spawn and the client view. */
export function meteorPosition(strike: MeteorStrike, seconds: number): Vec3 {
  const { radius, speed } = meteorFlights[strike.size]
  return plus(plus(strike.position, vec(0, radius)), scale(strike.direction, -speed * seconds))
}

export function advanceMeteorEvent(match: Match, tick: number) {
  if (match.status !== 'live') { if (match.meteor) clearMeteorEvent(match); return }
  const scheduled = match.endAt - ticks(match.rules.duration * (1 - tuning.at))
  if (!match.meteorStarted && tick === scheduled) startMeteorEvent(match, tick)
  const sequence = match.meteor
  if (!sequence) return
  if (tick >= sequence.end) { clearMeteorEvent(match); return }
  for (const [index, strike] of sequence.strikes.entries()) {
    if (strike.launched || tick < strike.launch) continue
    strike.launched = true
    const model = meteorFlights[strike.size]
    const seconds = (strike.impactAt - strike.launch) / 60
    spawnFlight(match, strike.id, meteorPosition(strike, seconds), strike.direction,
      { ...model, duration: seconds + 5 }, { kind: 'meteor', size: strike.size })
    match.entities.set(strike.id, impactReward, { sequence: sequence.id, index, count: patchCount[strike.size], giant: strike.giant })
    if (strike.giant) match.notices.push({ event: { type: 'fieldEvent',
      name: `Giant meteor! ${sequence.name}`, position: strike.position, warning: false } })
  }
}

/** Receipts are collected after all flight contacts, once, at the match phase boundary. */
export function awardMeteorImpacts(match: Match) {
  for (const [id, receipt, pose] of match.entities.query(impactReceipt, transform)) {
    const sequence = match.meteor
    const strike = sequence?.id === receipt.sequence ? sequence.strikes[receipt.index] : undefined
    if (strike && !strike.impact) {
      const radius = meteorFlights[strike.size].radius
      const center = plus(pose.position, vec(0, -radius + 0.15))
      strike.impact = { id, position: center, tick: receipt.tick }
      if (strike.giant && sequence) sequence.end = receipt.tick + ticks(tuning.recovery)
      for (let index = 0; index < receipt.count; index++) {
        const angle = index / receipt.count * Math.PI * 2 + receipt.index * 1.7
        const reach = receipt.giant ? tuning.ringMin + (tuning.ringMax - tuning.ringMin) * (index % 3) / 2 : 2
        const target = plus(center, vec(Math.cos(angle) * reach, 6, Math.sin(angle) * reach))
        const ground = groundPosition(match.terrain, target, 16)
        const fallback = groundPosition(match.terrain, plus(center, vec(0, 8)), 24)
        const at = ground && match.map.contains(ground) && canPlace(match.terrain, ground, 0.1) ? ground : fallback
        if (!at) continue
        const key = spawnPickup(match, plus(at, vec(0, 0.6)), { kind: 'patch', patch: patchIds[(receipt.index + index) % patchIds.length] },
          undefined, vec(Math.cos(angle) * 2.4, 5, Math.sin(angle) * 2.4))
        const loot = match.entities.get('pickup-' + key, pickup)
        if (loot) loot.looseUntil = match.tick + ticks(tuning.lockout)
      }
    }
    match.entities.destroy(id)
  }
}
