import './style.css'
import RAPIER from '@dimforge/rapier3d-compat'
import { Vector3 } from 'three'
import { playground, spawn } from '../../packages/content/maps/playground'
import { FixedClock } from '../../packages/shared/movement/clock'
import { MovementController } from '../../packages/shared/movement/controller'
import { createStage } from '../../packages/shared/physics/stage'
import { FollowCamera } from './camera'
import { Input } from './input'
import { makeStage, Runner } from './rendering'

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}

const canvas = element<HTMLCanvasElement>('view')
const play = element<HTMLButtonElement>('play')
const pause = element('pause')
const message = element('pause-message')
const telemetry = element('telemetry')
const speed = element('speed')
const velocity = element('velocity')
const grounded = element('grounded')
const mode = element('mode')
const debugStamina = element('debug-stamina')
const staminaCount = element('stamina-count')
const reticle = element('reticle')

async function start() {
  await RAPIER.init()
  const { scene, renderer } = makeStage(canvas)
  const controller = new MovementController(createStage(playground), spawn)
  const runner = new Runner(scene)
  const camera = new FollowCamera()
  const clock = new FixedClock()
  const previous = new Vector3(spawn.x, spawn.y, spawn.z)
  const current = previous.clone()
  const rendered = previous.clone()
  let entered = false

  const charges = Array.from({ length: controller.tuning.staminaCharges }, () => {
    const bar = document.createElement('span')
    bar.className = 'charge'
    const fill = document.createElement('i')
    bar.append(fill)
    element('charges').append(bar)
    return fill
  })

  const input = new Input(canvas, (locked) => {
    clock.reset()
    previous.copy(current)
    pause.hidden = locked
    reticle.hidden = !locked
    if (locked) {
      entered = true
      play.blur()
    } else if (entered) {
      element('pause-title').textContent = 'Paused'
      play.textContent = 'Resume run'
      play.focus()
    }
  }, (code) => {
    if (code === 'KeyC') camera.shoulder *= -1
    if (code === 'KeyH') telemetry.hidden = !telemetry.hidden
    if (code === 'KeyR') respawn()
  })

  function respawn() {
    controller.reset(spawn)
    input.yaw = 0
    input.pitch = -0.16
    current.set(spawn.x, spawn.y, spawn.z)
    previous.copy(current)
    camera.reset()
  }

  play.addEventListener('click', async () => {
    try {
      await canvas.requestPointerLock()
    } catch {
      message.textContent = 'Mouse capture was blocked. Click Enter yard to try again.'
    }
  })
  const sensitivity = element<HTMLInputElement>('sensitivity')
  sensitivity.addEventListener('input', () => {
    input.sensitivity = sensitivity.valueAsNumber
    element('sensitivity-value').textContent = input.sensitivity.toFixed(1) + '×'
  })
  const fov = element<HTMLInputElement>('fov')
  fov.addEventListener('input', () => {
    camera.fov = fov.valueAsNumber
    element('fov-value').textContent = camera.fov + '°'
  })

  function updateHud() {
    const { x, y, z } = controller.velocity
    speed.textContent = Math.hypot(x, z).toFixed(1)
    const format = (component: number) => (Math.abs(component) < 0.05 ? 0 : component).toFixed(1)
    velocity.textContent = [x, y, z].map(format).join(' / ')
    grounded.textContent = controller.grounded ? 'Yes' : 'No'
    mode.textContent = controller.mode
    const max = controller.tuning.staminaCharges
    const count = controller.stamina + ' / ' + max
    staminaCount.textContent = count
    debugStamina.textContent = count
    for (const [index, fill] of charges.entries()) {
      const fraction = index < controller.stamina ? 1 : index === controller.stamina
        ? controller.recharge / controller.tuning.staminaRecharge : 0
      fill.style.transform = `scaleX(${fraction})`
    }
  }

  const resize = () => {
    camera.view.aspect = canvas.clientWidth / canvas.clientHeight
    camera.view.updateProjectionMatrix()
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
  }
  window.addEventListener('resize', resize)
  resize()

  controller.step(input.sample())
  current.copy(controller.position)
  previous.copy(current)
  updateHud()
  play.disabled = false
  play.textContent = 'Enter yard'

  let last = performance.now()
  let lastHud = last
  renderer.setAnimationLoop((now) => {
    const elapsed = Math.min(0.15, Math.max(0, (now - last) / 1000))
    last = now
    const blend = input.locked ? clock.advance(elapsed, () => {
      previous.copy(current)
      controller.step(input.sample())
      if (controller.position.y < -10) respawn()
      current.copy(controller.position)
    }) : 1
    rendered.lerpVectors(previous, current, blend)
    camera.update(rendered, controller, input, elapsed)
    runner.update(rendered, controller, elapsed, camera.view.position.distanceTo(rendered))
    if (now - lastHud > 60) {
      updateHud()
      lastHud = now
    }
    renderer.render(scene, camera.view)
  })
}

start().catch((error) => {
  console.error(error)
  play.textContent = 'Yard unavailable'
  message.textContent = 'The 3D yard could not start. Open Bedlock in a desktop browser with WebGL 2 enabled.'
})
