import './style.css'
import RAPIER from '@dimforge/rapier3d-compat'
import { Vector3 } from 'three'
import { sandboxItems } from '../../packages/content/items/sandbox'
import { playground, spawn, trainingTargets } from '../../packages/content/maps/playground'
import { CombatArena, type CombatEvent } from '../../packages/shared/combat/arena'
import { length, minus } from '../../packages/shared/movement/math'
import { FixedClock } from '../../packages/shared/movement/clock'
import { createStage } from '../../packages/shared/physics/stage'
import { GameAudio } from './audio'
import { FollowCamera } from './camera'
import { CombatView } from './combat-view'
import { Input } from './input'
import { makeStage } from './environment/stage'
import { buildYard } from './environment/yard'
import { Runner } from './rendering'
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
  const arena = new CombatArena(createStage(playground), spawn, trainingTargets, sandboxItems,
    event => events.push(event), true)
  const movement = arena.movement
  const runner = new Runner(scene)
  const effects = new CombatView(scene, arena)
  const hud = new Hud(arena)
  const shop = new Shop(arena, () => {
    hud.update()
    runner.equip(arena.loadout.items)
  })
  const audio = new GameAudio()
  const camera = new FollowCamera()
  const clock = new FixedClock()
  const previous = new Vector3().copy(movement.position)
  const current = previous.clone()
  const rendered = previous.clone()
  let entered = false
  let ignoreElapsed = true
  let openedFromPlay = false

  const input = new Input(canvas, locked => {
    clock.reset()
    ignoreElapsed = true
    previous.copy(current)
    arena.clearBufferedInput()
    pause.hidden = locked || !shop.panel.hidden
    hud.visible(locked)
    if (locked) {
      entered = true
      play.blur()
      message.hidden = true
      return
    }
    if (entered) {
      element('pause-title').textContent = 'Paused'
      play.textContent = 'Resume'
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
    if (shop.panel.hidden && event.code === 'KeyB' && !pause.hidden) {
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

  function handleEvents(now: number) {
    for (const event of events.splice(0)) {
      if (event.type === 'respawn') {
        input.yaw = 0
        input.pitch = -0.07
        previous.copy(movement.position)
        current.copy(movement.position)
        runner.resetCombatPose()
      }
      if (event.type === 'ability' && event.presentation === 'blink') previous.copy(movement.position)
      if (event.type === 'shot' && event.source === 'player') runner.fire()
      if (event.type === 'melee' && event.source === 'player') runner.melee(event.heavy)
      if (event.type === 'reload') runner.reload(event.phase === 'start')
      effects.event(event)
      hud.event(event, input.facing(), now)
      audio.event(event, movement.position, input.facing())
    }
  }

  play.addEventListener('click', lock)
  const open = element<HTMLButtonElement>('open-shop')
  const reset = element<HTMLButtonElement>('reset-range')
  open.addEventListener('click', openShop)
  element('close-shop').addEventListener('click', () => closeShop(true))
  reset.addEventListener('click', () => {
    arena.resetRange()
    handleEvents(performance.now())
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
  play.disabled = open.disabled = reset.disabled = false
  play.textContent = 'Enter yard'

  let last = performance.now()
  let lastHud = last
  renderer.setAnimationLoop(now => {
    const elapsed = ignoreElapsed ? 0 : Math.min(0.15, Math.max(0, (now - last) / 1000))
    ignoreElapsed = false
    last = now
    const blend = input.locked ? clock.advance(elapsed, () => {
      previous.copy(current)
      arena.step({ movement: input.sample(), combat: input.sampleCombat(), aim: input.sampleAim() })
      current.copy(movement.position)
      if (length(minus(current, previous)) > 2) previous.copy(current)
      handleEvents(now)
    }) : 1
    rendered.lerpVectors(previous, current, blend)
    const aim = camera.update(rendered, arena, input, elapsed)
    runner.update(rendered, movement, aim, elapsed, camera.view.position.distanceTo(rendered),
      !arena.player.dead, arena.parrying, arena.chargingMelee)
    effects.update(elapsed, camera.view.quaternion, blend, rendered)
    hud.animate(now, camera.view.fov, canvas.clientHeight, input.yaw, input.aiming)
    if (now - lastHud > 42) {
      hud.update()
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
