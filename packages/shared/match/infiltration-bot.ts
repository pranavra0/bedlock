import { rules as r, type InfiltrationMap } from '../../content/match/spies'
import { directionOf, facingOf } from '../combat/aim'
import { ticks } from '../combat/rules'
import { dot, flat, length, minus, plus, unit, vec, type Vec3 } from '../movement/math'
import { botNavigation } from '../../content/match/bots'
import { createBot, inBurst, trackAim } from './bot-brain'
import type { BotDifficulty } from './ffa'
import { routeOnGraph } from './navigation'
import { idle, type Infiltration, type SpyFrame } from './spies'

export function infiltrator(slot: number, difficulty: BotDifficulty, life: number) {
  const brain = createBot(slot, life, difficulty)
  let scoutUntil = 0, scouted = false
  let shortcut: InfiltrationMap["bots"]["shortcuts"][number] | undefined
  let goal: Vec3 | undefined, route: Vec3[] = []
  let target = '', acquired = 0, investigateUntil = 0, nextGadget = 0
  let bearing = 0, avoidUntil = 0, lastAdvance = 0
  let lastPosition: Vec3 | undefined, disturbance: Vec3 | undefined
  const lane = slot % 2
  return (game: Infiltration, frame: SpyFrame, id: string) => {
    const { tick, players, disks, sounds } = frame
    const { stations, sites, routes, doors, bots } = game.map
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
    const order = me.spy ? bots.objectiveOrder : bots.patrolOrder ?? bots.objectiveOrder
    const open = order.filter((i) => !disks[i].banked && !disks[i].carried)
    if (!open.length) open.push(order[2] ?? order[0])
    const alerts = open.filter((i) => disks[i].dropped)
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
      length(minus(foe.position, stations[index])) < r.guardRadius && !frame.recovery
    ) {
      const alternate = open.find((i) => i !== index && !disks[i].dropped)
      if (alternate !== undefined) {
        avoidUntil = tick + ticks(r.evade)
        index = alternate
      }
    }
    const destination = frame.carrying
      ? bots.bank
      : !me.spy && disks.some((d) => d.carried) && lane === 0
      ? bots.bankGuard
      : disks[index].dropped ? { ...disks[index].dropped!, y: disks[index].dropped!.y - .26 } : stations[index]
    if (!me.spy && sounds.length && !alerts.length && !foe && tick >= investigateUntil) {
      bearing = sounds[0]
      // Only a coarse direction is audible. Search the nearest patrol lane
      // along that bearing instead of following the hidden player's position.
      const score = (point: Vec3) => dot(facingOf(bearing), unit(flat(minus(point, at)))) - distance(point) / r.hearing
      disturbance = routes.map((node) => node.position).filter((point) => distance(point) > r.darkSight)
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
    const changed = !goal || length(minus(goal, objective)) > .25
    if (stuck && shortcut?.commit) lastAdvance = tick
    if (stuck && !shortcut?.commit || changed || !route.length && distance(objective) > r.consoleStop) {
      lastAdvance = tick
      goal = objective
      shortcut = me.spy ? bots.shortcuts.find(path =>
        (!stuck || path.commit) && path.enters(at, sites[index].id, frame.carrying, life)) : undefined
      route = shortcut ? [...shortcut.route] : routeOnGraph(game, routes, at, goal).map((step) => step.position)
    }
    while (route.length && distance(route[0]) < r.waypoint) route.shift()
    if (!route.length && shortcut?.commit) shortcut = undefined
    const ascending = shortcut?.climb?.(at) ?? false
    const offset = flat(minus(route[0] ?? objective, at))
    const wish = unit(offset)
    const hack = me.spy && !frame.carrying && distance(destination) < r.consoleStop + .08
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
    const fire = !!combat && !rear && (!hack || !frame.recovery) && !foe.staggered &&
      frame.ready <= 0 && tick - acquired >= brain.skill.reaction &&
      inBurst(brain, tick) && dot(directionOf(aim.yaw, aim.pitch), unit(look)) > .98
    const axis = (yaw: number) => {
      const amount = dot(wish, facingOf(yaw))
      return scouting || hack || !route.length ? 0 : amount
    }
    const slotOf = (preferred: typeof frame.kit) => {
      for (const item of preferred) {
        const slot = frame.kit.indexOf(item)
        if (slot >= 0 && frame.charges[slot]) return slot + 1
      }
      return 0
    }
    const shortcutDoor = shortcut?.door
    const useDoor = shortcutDoor !== undefined && !frame.opened[shortcutDoor] && distance(doors[shortcutDoor].solid.center) < r.reach
    const gadget = frame.gadgetReady > 0 || tick < nextGadget ? 0
      : frame.gassed ? slotOf(['mask'])
      : me.spy && combat && !hack && frame.ready > 0 ? slotOf(['smoke', 'flash', 'cloak'])
      : me.spy && scouting ? slotOf(['pulse'])
      : !me.spy && combat && distance(foe.position) < 3.5 ? slotOf(['taser'])
      : !me.spy && !route.length && !combat ? slotOf(['finder', 'mine', 'flare'])
      : 0
    if (gadget) nextGadget = tick + ticks(3.5)
    return {
      ...idle,
      ...aim,
      seq: tick,
      x: axis(aim.yaw - Math.PI / 2),
      z: axis(aim.yaw),
      light: !me.spy,
      vision: me.spy ? (scouting ? 2 : combat || frame.carrying ? 0 : 1) : searching ? 1 : patrol % 3,
      gadget,
      alternate: 1,
      reload: !me.spy && frame.ammo < 5 && !combat,
      use: !!rear || hack && !fire || useDoor,
      fire,
      jump: ascending,
      walk: me.spy && !combat && tick < scoutUntil,
      crouch: shortcut?.crouch?.(at) ?? false,
      sprint: me.spy && !!combat && frame.ready > 0 && !hack || !me.spy && !!alerts.length && !combat,
    }
  }
}
