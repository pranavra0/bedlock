import { drop, ductRoute, patrolRoutes, rules as r, stations, upperRoute } from '../../content/match/spies'
import { directionOf, facingOf } from '../combat/aim'
import { ticks } from '../combat/rules'
import { dot, flat, length, minus, plus, unit, vec, type Vec3 } from '../movement/math'
import { botNavigation } from '../../content/match/bots'
import { createBot, inBurst, trackAim } from './bot'
import type { BotDifficulty } from './ffa'
import { routeOnGraph } from './navigation'
import type { Infiltration, SpyFrame } from './spies'

export function infiltrator(slot: number, difficulty: BotDifficulty, life: number) {
  const brain = createBot(slot, life, difficulty)
  let scoutUntil = 0, scouted = false
  let onShelf = false
  let goal: Vec3 | undefined, route: Vec3[] = []
  let target = '', acquired = 0, investigateUntil = 0
  let bearing = 0, avoidUntil = 0, lastAdvance = 0
  let lastPosition: Vec3 | undefined, disturbance: Vec3 | undefined
  const lane = slot % 2
  return (game: Infiltration, frame: SpyFrame, id: string) => {
    const { tick, players, progress, sounds } = frame
    const me = players.find((p) => p.id === id)!
    const at = me.position
    const distance = (p: Vec3) => length(minus(p, at))
    const foe = players.filter((p) => p.spy !== me.spy && p.health)
      .sort((a, b) => distance(a.position) - distance(b.position))[0]
    if (target !== (foe?.id ?? '')) {
      target = foe?.id ?? ''
      acquired = tick
      brain.aimError = (brain.random() * 2 - 1) * brain.skill.error
    }
    const open = [0, 2, 1].filter((i) => progress[i] < 1 && (!frame.purging || i !== 2) && (!frame.stolen || i !== 1))
    if (!open.length) open.push(1)
    const alerts = open.filter((i) => progress[i] > 0)
    const patrol = Math.floor(tick / ticks(r.patrol))
    const current = stations.findIndex((p) => p === goal)
    let index = me.spy
      ? open.includes(current) ? current : open[(lane + life - 1) % open.length]
      : alerts.length
      ? alerts[lane % alerts.length]
      : open[(patrol + lane) % open.length]
    // A visible guard sweeping a distant console is a reason to divert, never
    // abandon a hack already under way. No access to hidden opponents.
    if (
      me.spy && foe?.light && tick >= avoidUntil && distance(stations[index]) > r.guardRadius &&
      length(minus(foe.position, stations[index])) < r.guardRadius && !progress[index]
    ) {
      const alternate = open.find((i) => i !== index && !progress[i])
      if (alternate !== undefined) {
        avoidUntil = tick + ticks(r.evade)
        index = alternate
      }
    }
    const destination = frame.carrying || !me.spy && frame.stolen && lane === 0 ? drop : stations[index]
    if (!me.spy && sounds.length && !alerts.length && !foe && tick >= investigateUntil) {
      bearing = sounds[0]
      // Only a coarse direction is audible. Search the nearest patrol lane
      // along that bearing instead of following the hidden player's position.
      const score = (point: Vec3) => dot(facingOf(bearing), unit(flat(minus(point, at)))) - distance(point) / r.hearing
      disturbance = patrolRoutes.map((node) => node.position).filter((point) => distance(point) > r.darkSight)
        .sort((a, b) => score(b) - score(a))[0]
      investigateUntil = tick + ticks(r.investigate)
    }
    const searching = !me.spy && !alerts.length && !foe && tick < investigateUntil
    const objective = searching && disturbance ? disturbance : destination
    if (!lastPosition || distance(lastPosition) > r.waypoint) {
      lastAdvance = tick
      lastPosition = at
    }
    const stuck = route.length > 0 && tick - lastAdvance > ticks(botNavigation.stallTime)
    if (stuck || goal !== objective || !route.length && distance(objective) > r.consoleStop) {
      lastAdvance = tick
      goal = objective
      onShelf = me.spy && !frame.carrying && index === 1 && at.x < 0 && at.z > 18
      route = onShelf
        ? [...upperRoute]
        : me.spy && !frame.carrying && index === 2 && at.x > 0 && at.z >= 19 && life % 2 === 1
        ? [...ductRoute]
        : routeOnGraph(game, patrolRoutes, at, goal).map((step) => step.position)
    }
    while (route.length && distance(route[0]) < r.waypoint) route.shift()
    const ascending = onShelf && at.y < 4.05 && Math.abs(at.x + 6) < .65 && at.z < 7.3 && at.z > 4
    const wish = unit(flat(minus(route[0] ?? objective, at)))
    const hack = me.spy && !frame.carrying && distance(destination) < r.consoleStop
    if (me.spy && !scouted && !frame.carrying && !foe && at.y < 1 && distance(destination) < r.guardRadius && !hack) {
      scouted = true
      scoutUntil = tick + ticks(r.scout)
    }
    const scouting = !foe && tick < scoutUntil
    const combat = foe && distance(foe.position) <= (me.spy ? r.zapRange : r.rifleRange)
    const look = combat
      ? minus(plus(foe.position, vec(0, foe.height * .63)), plus(at, vec(0, me.height - .19)))
      : scouting
      ? minus(destination, at)
      : searching
      ? facingOf(bearing)
      : !route.length
      ? facingOf(me.yaw + .1)
      : wish
    const aim = trackAim(
      brain,
      me,
      Math.atan2(-look.x, -look.z) + (combat ? brain.aimError : 0),
      Math.atan2(look.y, length(flat(look))),
      false,
    )
    const rear = me.spy && foe && distance(foe.position) < r.rearRange &&
      dot(unit(flat(minus(foe.position, at))), facingOf(foe.yaw)) > r.rearDot
    const fire = !!combat && !rear && (!hack || !progress[index]) && !foe.staggered &&
      frame.ready <= 0 && tick - acquired >= brain.skill.reaction &&
      inBurst(brain, tick) && dot(directionOf(aim.yaw, aim.pitch), unit(look)) > .98
    const axis = (yaw: number) => {
      const amount = dot(wish, facingOf(yaw))
      return scouting || hack || !route.length || Math.abs(amount) < .38 ? 0 : Math.sign(amount)
    }
    return {
      ...aim,
      seq: tick,
      x: axis(aim.yaw - Math.PI / 2),
      z: axis(aim.yaw),
      light: !me.spy,
      vision: me.spy ? (combat ? 0 : 1) : searching ? 1 : patrol % 3,
      gadget: me.spy && combat && !hack && frame.ready > 0
        ? (frame.charges[0] ? 1 : 2)
        : !me.spy && !route.length && !combat
        ? 1
        : 0,
      reload: !me.spy && frame.ammo < 6 && !combat,
      use: !!rear || hack && !fire,
      fire,
      jump: ascending,
      crouch: me.spy && (Math.abs(at.x) > 25 && at.z < 21 || onShelf && at.y > 3.8 && at.z < 2 && at.z > -6),
      sprint: me.spy && !!combat && frame.ready > 0 && !hack || !me.spy && !!alerts.length && !combat,
    }
  }
}
