import './style.css'
import RAPIER from '@dimforge/rapier3d-compat'
import { Vector3 } from 'three'
import { sandboxItems } from '../../packages/content/items/sandbox'
import { playground, spawn, trainingTargets } from '../../packages/content/maps/playground'
import { CombatArena, type CombatEvent } from '../../packages/shared/combat/arena'
import { length, minus } from '../../packages/shared/movement/math'
import { FixedClock } from '../../packages/shared/movement/clock'
import { createStage } from '../../packages/shared/physics/stage'
import { scrimSeats } from '../../packages/shared/scrim/protocol'
import { GameAudio } from './audio'
import { FollowCamera } from './camera'
import { CombatView } from './combat-view'
import { Input } from './input'
import { makeStage } from './environment/stage'
import { buildYard } from './environment/yard'
import { Runner } from './rendering'
import { OpponentViews } from './scrim-view'
import { predictedEvents, ScrimConnection, type EventPhase } from './scrim'
import { Shop } from './shop'
import { element, Hud } from './ui'

const canvas = element<HTMLCanvasElement>('view')
const play = element<HTMLButtonElement>('play')
const pause = element('pause')
const message = element('pause-message')

async function start() {
  await RAPIER.init()
  const stage = makeStage(canvas, buildYard, [0, 0, -10])
  const { scene, renderer } = stage
  const events: CombatEvent[] = []
  const solo = new CombatArena(createStage(playground), spawn, trainingTargets, sandboxItems,
    event => events.push(event), true)
  let arena = solo
  let online: ScrimConnection | undefined
  const runner = new Runner(scene)
  const effects = new CombatView(scene, arena)
  const hud = new Hud(arena)
  const opponents = new OpponentViews(scene, solo.loadout.catalog)
  const shop = new Shop(arena, command => online?.shop(command) ?? arena.shop(command), () => {
    hud.update()
    runner.equip(arena.loadout.items)
  })
  const audio = new GameAudio()
  const camera = new FollowCamera()
  const clock = new FixedClock()
  const previous = new Vector3().copy(arena.movement.position)
  const current = previous.clone()
  const rendered = previous.clone()
  const open = element<HTMLButtonElement>('open-shop')
  const reset = element<HTMLButtonElement>('reset-range')
  const join = element<HTMLButtonElement>('join-scrim')
  const leave = element<HTMLButtonElement>('leave-scrim')
  const invite = element<HTMLButtonElement>('invite-scrim')
  const invitesFromUrl = new URL(location.href).searchParams.get('scrim')
  const netStatus = element('scrim-status')
  const population = element('scrim-population')
  const rtt = element('scrim-rtt')
  let entered = false
  let ignoreElapsed = true
  let openedFromPlay = false
  let soloAim = arena.aimInput

  const input = new Input(canvas, locked => {
    if (!online) {
      clock.reset()
      ignoreElapsed = true
      previous.copy(current)
      arena.clearBufferedInput()
    }
    pause.hidden = locked || !shop.panel.hidden
    hud.visible(locked)
    if (locked) {
      entered = true
      play.blur()
      message.hidden = true
      return
    }
    if (entered) {
      element('pause-title').textContent = online ? 'Scrim menu' : 'Paused'
      play.textContent = online ? 'Return to scrim' : 'Resume'
      if (shop.panel.hidden) play.focus()
    }
  }, code => {
    if (code === 'KeyC') input.shoulder *= -1
    if (code === 'KeyH') element('telemetry').hidden = !element('telemetry').hidden
    if (code === 'KeyB') openShop()
    if (code === 'Tab') hud.showScore(true)
  })

  window.addEventListener('keyup', event => {
    if (event.code === 'Tab') hud.showScore(false)
  })
  window.addEventListener('blur', () => {
    arena.clearBufferedInput()
    if (input.locked) document.exitPointerLock()
  })
  window.addEventListener('keydown', event => {
    if (input.locked || event.repeat) return
    if (shop.panel.hidden && event.code === 'KeyB' && !pause.hidden && !open.disabled) {
      event.preventDefault()
      openShop()
    } else if (!shop.panel.hidden && event.code === 'Escape') {
      event.preventDefault()
      closeShop(false)
    } else if (!shop.panel.hidden && event.code === 'Tab') {
      const focusable = [...shop.panel.querySelectorAll<HTMLElement>('button:not(:disabled), select, input')]
      const edge = event.shiftKey ? focusable[0] : focusable.at(-1)
      if (document.activeElement === edge) {
        event.preventDefault()
        const next = event.shiftKey ? focusable.at(-1) : focusable[0]
        next?.focus()
      }
    }
  })

  function openShop() {
    openedFromPlay = input.locked
    pause.hidden = true
    shop.open()
    if (input.locked) document.exitPointerLock()
  }

  function closeShop(resume: boolean) {
    shop.close()
    pause.hidden = false
    play.focus()
    if (resume && openedFromPlay) void lock()
  }

  async function lock() {
    audio.resume()
    try {
      await canvas.requestPointerLock()
    } catch {
      message.hidden = false
      message.textContent = 'Pointer lock unavailable. Click to retry.'
    }
  }

  function handleEvent(event: CombatEvent, now: number, phase?: EventPhase, owner?: string) {
    const own = phase !== 'remote'
    const movement = arena.movement
    if (phase === 'confirmed' && event.type !== 'shot' && predictedEvents.has(event.type)) return
    if (own && 'source' in event && event.source === owner) event = { ...event, source: 'player' }
    if (own && event.type === 'respawn') {
      input.yaw = arena.spawnYaw
      input.pitch = arena.spawnPitch
      previous.copy(movement.position)
      current.copy(movement.position)
      runner.resetCombatPose()
    }
    if (own && event.type === 'ability' && event.presentation === 'blink') previous.copy(movement.position)
    if (own && phase !== 'confirmed') {
      if (event.type === 'shot' && event.source === 'player') runner.fire()
      if (event.type === 'melee' && event.source === 'player') runner.melee(event.heavy)
      if (event.type === 'reload') runner.reload(event.phase === 'start')
    }
    if (phase === 'remote' && owner) opponents.event(owner, event)
    effects.event(event, phase)
    if (own) hud.event(event, input.facing(), now)
    audio.event(event, movement.position, input.facing(), phase)
  }

  function switchArena(next: CombatArena, faction?: number) {
    arena = next
    const scrim = next !== solo
    const aim = scrim ? next.aimInput : soloAim
    input.yaw = aim.yaw
    input.pitch = aim.pitch
    previous.copy(next.movement.position)
    current.copy(previous)
    clock.reset()
    ignoreElapsed = true
    entered = false
    events.length = 0
    runner.resetCombatPose()
    runner.setFaction(faction)
    runner.equip(next.loadout.items)
    effects.setArena(next, !scrim)
    hud.setArena(next, scrim)
    shop.setArena(next)
    document.querySelector('main')!.dataset.mode = scrim ? 'scrim' : 'yard'
    element('mode-label').textContent = scrim ? 'Online scrim' : 'Combat yard'
    element('launch-eyebrow').textContent = scrim ? 'Two-player scrim' : 'Training facility'
    element('shop-mode').textContent = scrim ? 'Online scrim' : 'Combat yard'
    element('close-shop').textContent = scrim ? 'Return to scrim' : 'Return to yard'
    element('pause-title').textContent = 'Vesper Relay'
    element('launch-copy').textContent = scrim
      ? 'Fight across the yard and test any build. The scrim stays live while you’re in the menu.'
      : 'Track patrols, fight through the terraces, and swap gear freely between runs.'
    element('room-tools').hidden = !scrim
    element('invite-field').hidden = true
    invite.textContent = 'Copy invite'
    join.hidden = reset.hidden = scrim
    leave.hidden = netStatus.hidden = !scrim
    play.textContent = scrim ? 'Enter scrim' : 'Enter yard'
    play.disabled = open.disabled = reset.disabled = join.disabled = false
    if (!scrim) opponents.update([], camera.view.quaternion, 0)
  }

  async function joinScrim() {
    play.disabled = open.disabled = reset.disabled = join.disabled = true
    join.textContent = 'Connecting…'
    message.hidden = true
    soloAim = input.sampleAim()
    try {
      const endpoint = import.meta.env.VITE_SCRIM_ENDPOINT || `${location.protocol}//${location.hostname}:2567`
      let connection: ScrimConnection | undefined
      connection = await ScrimConnection.connect(endpoint, invitesFromUrl, {
        ready(next) {
          if (!connection || online !== connection) return
          const own = connection.operators.find(operator => operator.id === next.id)!
          switchArena(next, scrimSeats[own.seat].color)
          element('room-code').textContent = 'Room ' + connection.code
          play.focus()
        },
        snapshot(snapshot, snapped) {
          if (snapped) previous.copy(arena.movement.position)
          else previous.add(arena.movement.position).sub(current)
          current.copy(arena.movement.position)
          hud.updateScrimScore(snapshot.operators, arena.id)
        },
        event(event, phase, owner) { handleEvent(event, performance.now(), phase, owner) },
        closed() { if (connection && online === connection) exitScrim(true) },
      })
      online = connection
    } catch {
      message.hidden = false
      message.textContent = invitesFromUrl ? 'This scrim is full, closed, or unreachable.' : 'Couldn’t connect to the scrim server.'
      play.disabled = open.disabled = reset.disabled = join.disabled = false
      join.textContent = invitesFromUrl ? 'Join invite' : 'Online scrim'
    }
  }

  function exitScrim(disconnected: boolean) {
    const connection = online
    if (!connection) return
    online = undefined
    if (!disconnected) void connection.leave()
    if (input.locked) document.exitPointerLock()
    shop.close()
    pause.hidden = false
    switchArena(solo)
    join.textContent = invitesFromUrl ? 'Join invite' : 'Online scrim'
    message.hidden = !disconnected
    message.textContent = 'Lost connection to the scrim.'
    play.focus()
  }

  play.addEventListener('click', lock)
  join.addEventListener('click', () => { void joinScrim() })
  leave.addEventListener('click', () => exitScrim(false))
  invite.addEventListener('click', async () => {
    if (!online) return
    const url = new URL(location.href)
    url.searchParams.set('scrim', online.code)
    try {
      await navigator.clipboard.writeText(url.href)
      invite.textContent = 'Invite copied'
    } catch {
      const field = element<HTMLInputElement>('invite-link')
      element('invite-field').hidden = false
      field.value = url.href
      field.select()
    }
  })
  open.addEventListener('click', openShop)
  element('close-shop').addEventListener('click', () => closeShop(true))
  reset.addEventListener('click', () => {
    arena.resetRange()
    for (const event of events.splice(0)) handleEvent(event, performance.now())
    hud.update()
  })

  function slider(id: string, update: (value: number) => string) {
    const control = element<HTMLInputElement>(id)
    control.addEventListener('input', () => {
      element(id + '-value').textContent = update(control.valueAsNumber)
    })
  }
  slider('sensitivity', value => {
    input.sensitivity = value
    return value.toFixed(1) + '×'
  })
  slider('fov', value => {
    camera.fov = value
    return value + '°'
  })
  slider('volume', value => {
    audio.setVolume(value / 100)
    return value + '%'
  })
  const recoil = element<HTMLInputElement>('recoil')
  recoil.addEventListener('change', () => { camera.recoil = recoil.checked })

  const resize = () => {
    camera.view.aspect = canvas.clientWidth / canvas.clientHeight
    camera.view.updateProjectionMatrix()
    stage.resize(canvas.clientWidth, canvas.clientHeight)
  }
  window.addEventListener('resize', resize)
  resize()
  hud.update()
  play.disabled = open.disabled = reset.disabled = join.disabled = false
  play.textContent = 'Enter yard'
  join.textContent = invitesFromUrl ? 'Join invite' : 'Online scrim'

  let last = performance.now()
  let lastHud = last
  renderer.setAnimationLoop(now => {
    const elapsed = ignoreElapsed ? 0 : Math.min(0.15, Math.max(0, (now - last) / 1000))
    ignoreElapsed = false
    last = now
    if (online?.arena) online.advanceView(now)
    const blend = input.locked || online?.arena ? clock.advance(elapsed, () => {
      previous.copy(current)
      const command = { movement: input.sample(), combat: input.sampleCombat(), aim: input.sampleAim() }
      if (online) online.step(command, input.locked)
      else arena.step(command)
      current.copy(arena.movement.position)
      if (length(minus(current, previous)) > 2) previous.copy(current)
      for (const event of events.splice(0)) handleEvent(event, now)
    }) : 1
    rendered.lerpVectors(previous, current, blend)
    online?.applyCorrection(rendered, elapsed)
    const aim = camera.update(rendered, arena, input, elapsed)
    runner.reload(arena.reloadRemaining > 0)
    runner.update(rendered, arena.movement, aim, elapsed, camera.view.position.distanceTo(rendered),
      !arena.player.dead, arena.parrying, arena.chargingMelee)
    if (online?.arena) opponents.update(online.remoteOperators(), camera.view.quaternion, elapsed)
    effects.update(elapsed, camera.view.quaternion, blend, rendered)
    hud.animate(now, camera.view.fov, canvas.clientHeight, input.yaw, input.aiming)
    if (now - lastHud > 42) {
      hud.update()
      if (online?.arena) {
        const ready = online.operators.length === 2
        const state = ready ? 'Opponent connected' : 'Waiting for opponent'
        const ping = online.rtt === undefined ? '' : `${online.rtt} ms`
        if (population.textContent !== state) {
          population.textContent = state
          netStatus.dataset.ready = String(ready)
        }
        if (rtt.textContent !== ping) rtt.textContent = ping
      }
      lastHud = now
    }
    stage.render(camera.view, now)
  })
}

start().catch(error => {
  console.error(error)
  play.textContent = 'Unavailable'
  message.hidden = false
  message.textContent = 'Could not initialize the 3D arena. A WebGL 2 browser is required.'
})
