import './character/lookdev.css'
import './arc-shot-lookdev.css'
import RAPIER from '@dimforge/rapier3d-compat'
import { BoxGeometry, Group, Mesh, Vector3 } from 'three'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import { addGuidanceTarget } from '../../packages/shared/combat/guidance'
import { addPropHurtbox, sphereShape } from '../../packages/shared/combat/hitboxes'
import { advanceFlights, flightViews, spawnFlight } from '../../packages/shared/combat/projectiles'
import { createVitals } from '../../packages/shared/combat/rules'
import { addBody } from '../../packages/shared/combat/spatial'
import { createCombatWorld, disposeCombatWorld } from '../../packages/shared/combat/world'
import { vec } from '../../packages/shared/movement/math'
import { pilotMovement } from '../../packages/shared/movement/pilot'
import type { StageBox } from '../../packages/shared/physics/stage'
import { ArcShotView, arcShotPresets } from './arc-shot-view'
import { GameAudio } from './audio'
import { loadModels } from './assets/models'
import { FollowCamera } from './camera'
import { RagdollWorld } from './character/ragdoll-world'
import type { Finish } from './environment/materials'
import { makeStage } from './environment/stage'
import { Runner } from './rendering'
import type { TrailPose } from './trail-view'

const sequences = {
  cast: 'Release',
  flight: 'Flight',
  correction: 'Terminal correction',
  direct: 'Direct hit',
  terrain: 'Terrain hit',
  expiry: 'Expiry',
}
const backgrounds = { concrete: 'Bright concrete', sky: 'Pale sky', steel: 'Dark industrial steel' }
const cameras = { side: 'Side · follows shot', overview: 'Side · whole arc', player: 'Player perspective', head: 'Head-on approach' }
type Sequence = keyof typeof sequences
type Background = keyof typeof backgrounds
type View = keyof typeof cameras

const spawn = vec(-31, 1.15, 0)
const heading = vec(Math.cos(0.24), Math.sin(0.24), 0)
const directTarget = vec(8, 4.15, 0)
const terminalTarget = vec(28, 0.82, 0.82)
const terrain: StageBox = { center: vec(16, 2.2, 0.75), size: vec(0.70, 4.4, 1.9), tone: 'wall' }
const leadIn = 0.095
const end = 1.75
const displayStep = 1 / 120

interface TimedCue { at: number; event: CombatEvent }
type Pose = ReturnType<typeof flightViews>[number] & { ability: 'arcShot' }

function record(sequence: Sequence) {
  const world = createCombatWorld(sequence === 'terrain' ? [terrain] : [])
  const target = sequence === 'correction' ? terminalTarget : sequence === 'direct' ? directTarget : undefined
  if (target) {
    const id = world.entities.create('review target')
    addBody(world, id, { position: target }, { velocity: vec() }, {})
    addPropHurtbox(world, id, [{ center: vec(), shape: sphereShape(0.38) }], createVitals())
    if (sequence === 'correction') addGuidanceTarget(world, id, () => target)
  }
  const style = { kind: 'ability', ability: 'arcShot' } as const
  spawnFlight(world, 'arc-lookdev', spawn, heading, pilotAbilities.arcShot, style, { origin: 'review' })
  const cues: TimedCue[] = world.events.splice(0).map(({ event }) => ({ at: leadIn, event }))
  const frames: (Pose | undefined)[] = []
  function sample() {
    const pose = flightViews(world)[0]
    frames.push(pose && { ...pose, ability: 'arcShot' })
  }
  sample()
  while (frames.at(-1)) {
    const at = leadIn + world.tick / 60
    advanceFlights(world)
    world.tick++
    for (const { event } of world.events.splice(0)) {
      const cueTime = event.type === 'flight' && event.beat === 'turn' ? at : at + 1 / 60
      cues.push({ at: cueTime, event })
    }
    sample()
  }
  disposeCombatWorld(world)
  const last = cues.at(-1)?.event
  return { frames, cues, finish: last?.type === 'flight' ? last.point : spawn }
}

export async function startArcShotLookdev(canvas: HTMLCanvasElement, query: URLSearchParams) {
  await Promise.all([RAPIER.init(), loadModels(['pilot', 'hair', 'katana', 'drone', 'rifle'])])
  const game = canvas.parentElement!
  for (const element of game.querySelectorAll<HTMLElement>(':scope > :not(canvas)')) element.hidden = true
  const panel = document.createElement('aside')
  panel.className = 'character-controls arc-controls'
  panel.setAttribute('aria-label', 'Arc Shot look development')
  const title = document.createElement('h1')
  title.textContent = 'Arc Shot look development'
  panel.append(title)
  game.append(panel)
  canvas.setAttribute('aria-label', 'Arc Shot projectile preview')

  const camera = new FollowCamera().view
  const presets = arcShotPresets()
  const stage = makeStage(canvas, kit => {
    const frame = kit.frame(0, 0, 0)
    frame.part('asphalt', [0, -1.25, 0], [94, 0.5, 13], true)
    for (let x = -36; x <= 36; x += 6) frame.part('roadPaint', [x, -0.992, 2.7], [2.1, 0.016, 0.08])
    frame.part('concrete', [0, -0.88, -5.9], [94, 0.72, 0.52], true)
    return false
  }, [0, 0, 0])
  const effect = new ArcShotView(stage.scene, stage.tier, presets)
  const geometry = new BoxGeometry(1, 1, 1)
  const concrete = new Group()
  concrete.rotation.y = Math.PI
  const steel = new Group()
  const wall = new Group()
  const stands = new Group()
  stage.scene.add(concrete, steel, wall, stands)

  function part(group: Group, finish: Finish, x: number, y: number, z: number, width: number, height: number, depth: number) {
    const mesh = new Mesh(geometry, stage.materials.get(finish))
    mesh.position.set(x, y, z)
    mesh.scale.set(width, height, depth)
    group.add(mesh)
  }
  part(concrete, 'trim', 0, 6.4, -5.5, 92, 15, 0.65)
  part(concrete, 'trim', 43, 6.4, 2, 0.65, 15, 14)
  part(concrete, 'trim', -43, 6.4, 2, 0.65, 15, 14)
  for (let x = -40; x <= 40; x += 8) part(concrete, 'concrete', x, 5.6, -5.15, 0.09, 19, 0.06)
  for (const y of [0.25, 3.25, 6.25, 9.25]) part(concrete, 'concrete', 0, y, -5.15, 92, 0.06, 0.05)

  part(steel, 'recess', 0, 6, -5.5, 94, 15, 0.6)
  part(steel, 'recess', 43, 6, 2, 0.6, 15, 14)
  part(steel, 'recess', -43, 6, 2, 0.6, 15, 14)
  for (let x = -40; x <= 40; x += 8) {
    part(steel, 'steel', x, 6, -5.14, 0.15, 15, 0.20)
    part(steel, 'plainSteel', x + 3.8, 8.2, -5.16, 7.3, 0.12, 0.12)
  }
  part(steel, 'steel', 0, -0.05, -5.02, 94, 0.3, 0.48)
  part(steel, 'plainOxide', 0, 0.17, -5.04, 94, 0.07, 0.38)
  const { center, size } = terrain
  part(wall, 'concrete', center.x, center.y, center.z, size.x, size.y, size.z)
  part(wall, 'steel', center.x, center.y + size.y / 2 + 0.02, center.z, size.x + 0.05, 0.05, size.z + 0.04)
  part(wall, 'hazard', center.x - size.x / 2 - 0.008, 1.9, center.z, 0.012, 0.16, size.z * 0.96)
  part(stands, 'concrete', 0, 0, 0, 1.45, 1, 1.45)
  part(stands, 'steel', 0, 0.54, 0, 1.61, 0.09, 1.61)

  const ragdolls = new RagdollWorld([])
  const shooter = new Runner(stage.scene, ragdolls, false, false)
  const opponent = new Runner(stage.scene, ragdolls, false, false)
  const still = { height: pilotMovement.standingHeight, grounded: true, velocity: vec(), boost: vec(), plunging: false }
  shooter.update(vec(spawn.x - 0.45, 0, 0), still, -Math.PI / 2, heading, 0, true, undefined)
  const audio = new GameAudio()
  const prefersReduced = matchMedia('(prefers-reduced-motion: reduce)')
  let reduced = prefersReduced.matches || query.get('motion') === 'reduced'
  const capture = query.get('capture') === '1'
  panel.hidden = capture
  const read = <T extends string>(choices: Record<T, string>, key: string, fallback: T) => {
    const value = query.get(key)
    return value && Object.hasOwn(choices, value) ? value as T : fallback
  }
  let sequence: Sequence = read(sequences, 'sequence', 'flight')
  let background: Background = read(backgrounds, 'background', 'concrete')
  let view: View = read(cameras, 'view', 'side')
  let distance = 10
  let playing = !capture && !query.has('time') && !query.has('time')
  let tempo = 1
  let sound = false
  let dirty = true
  let time = 0
  let replayTime = -displayStep
  let cueIndex = 0
  let timeline = record(sequence)
  const point = new Vector3()
  const cameraFacing = new Vector3()
  const pose = { id: 'arc-lookdev', ability: 'arcShot' as const, position: new Vector3(), direction: new Vector3(), distance: 0 }
  const actor = { abilities: [] as (typeof pose)[] }
  let visible: readonly TrailPose[] = []

  const playback = document.createElement('div')
  playback.className = 'character-playback'
  const button = (label: string, action: () => void, parent = playback) => {
    const element = document.createElement('button')
    element.type = 'button'
    element.textContent = label
    element.onclick = action
    parent.append(element)
    return element
  }
  const play = button(playing ? 'Pause' : 'Play', () => {
    playing = !playing
    if (!playing) audio.clearArcFlights()
    play.textContent = playing ? 'Pause' : 'Play'
  })
  button('Replay', () => seek(0))
  const speed = button('1× speed', () => {
    tempo = tempo === 1 ? 0.25 : 1
    speed.textContent = tempo === 1 ? '1× speed' : '¼× speed'
  })
  const soundButton = button('Enable audio', () => {
    sound = !sound
    if (sound) audio.resume()
    else audio.clearArcFlights()
    soundButton.textContent = sound ? 'Mute audio' : 'Enable audio'
  })

  function choice<T extends string>(name: string, choices: Record<T, string>, value: T, change: (next: T) => void) {
    const label = document.createElement('label')
    const select = document.createElement('select')
    select.setAttribute('aria-label', name)
    for (const key of Object.keys(choices) as T[]) select.add(new Option(choices[key], key))
    select.value = value
    select.onchange = () => change(select.value as T)
    label.append(name, select)
    panel.append(label)
  }
  function range(parent: HTMLElement, name: string, value: number, min: number, max: number, step: number,
    change: (next: number) => void, format = (number: number) => number.toFixed(2)) {
    const label = document.createElement('label')
    const output = document.createElement('span')
    output.className = 'arc-value'
    output.setAttribute('aria-hidden', 'true')
    const input = document.createElement('input')
    input.type = 'range'
    input.setAttribute('aria-label', name)
    input.min = String(min)
    input.max = String(max)
    input.step = String(step)
    const sync = (next: number) => {
      input.value = String(next)
      output.textContent = format(next)
      input.setAttribute('aria-valuetext', output.textContent)
    }
    sync(value)
    input.oninput = () => { const next = input.valueAsNumber; sync(next); change(next) }
    label.append(name, output, input)
    parent.append(label)
    return sync
  }
  choice('Sequence', sequences, sequence, next => {
    sequence = next
    timeline = record(next)
    layout()
    seek(0)
  })
  choice('Background', backgrounds, background, next => { background = next; layout(); seek(time) })
  choice('Camera', cameras, view, next => { view = next; seek(time) })
  panel.append(playback)
  const scrub = range(panel, 'Frame', 0, 0, end, 0.001, value => {
    playing = false
    play.textContent = 'Play'
    seek(value)
  }, value => `${Math.round(value * 1000)} ms`)
  const cueLabel = document.createElement('output')
  cueLabel.className = 'arc-cue'
  panel.append(cueLabel)
  const markers = document.createElement('div')
  markers.className = 'character-playback'
  panel.append(markers)
  const motion = document.createElement('label')
  motion.className = 'character-companion'
  const checkbox = document.createElement('input')
  checkbox.type = 'checkbox'
  checkbox.checked = reduced
  checkbox.onchange = () => { reduced = checkbox.checked; seek(time) }
  motion.append(checkbox, 'Reduced motion')
  panel.append(motion)
  prefersReduced.addEventListener('change', event => { checkbox.checked = event.matches; checkbox.onchange!(event) })

  const tuning = document.createElement('details')
  const summary = document.createElement('summary')
  summary.textContent = 'Preset parameters'
  tuning.append(summary)
  const controls = document.createElement('div')
  controls.className = 'arc-ranges'
  tuning.append(controls)
  const scales: (() => void)[] = []
  function parameter(name: string, get: () => number, set: (next: number) => void, min: number, max: number, step: number) {
    const sync = range(controls, name, get(), min, max, step, next => { set(next); seek(time) })
    scales.push(() => sync(get()))
  }
  parameter('Side camera distance (m)', () => distance, v => { distance = v }, 5, 55, 0.5)
  const ribbonFields = [
    ['headSize', 'Head length (m)', 0.40, 1.20, 0.01],
    ['headWidth', 'Head width (m)', 0.20, 0.48, 0.01],
    ['coreWidth', 'White ribbon (m)', 0.05, 0.20, 0.01],
    ['mainWidth', 'Violet ribbon (m)', 0.25, 0.54, 0.01],
    ['outerWidth', 'Outer ribbon (m)', 0.55, 0.90, 0.01],
    ['age', 'Ribbon lifetime (s)', 0.08, 0.34, 0.01],
    ['length', 'Ribbon length (m)', 4, 17, 0.25],
  ] as const
  for (const [key, label, min, max, step] of ribbonFields) {
    parameter(label, () => presets.ribbon[key], v => { presets.ribbon[key] = v }, min, max, step)
  }
  for (const [key, label] of [['arcLaunch', 'Release'], ['arcWake', 'Wake'], ['arcTurn', 'Correction'],
    ['arcDirect', 'Actor impact'], ['arcTerrain', 'Terrain impact']] as const) {
    parameter(label + ' length (m)', () => presets.sparkles[key].size, v => { presets.sparkles[key].size = v }, 0.2, 3, 0.02)
  }
  button('Reset preset', () => {
    const original = arcShotPresets()
    Object.assign(presets.ribbon, original.ribbon)
    for (const key of Object.keys(presets.sparkles) as (keyof typeof presets.sparkles)[]) {
      Object.assign(presets.sparkles[key], original.sparkles[key])
    }
    distance = 10
    scales.forEach(sync => sync())
    seek(time)
  }, controls)
  panel.append(tuning)

  function layout() {
    concrete.visible = background === 'concrete'
    steel.visible = background === 'steel'
    wall.visible = sequence === 'terrain'
    const target = sequence === 'direct' ? directTarget : sequence === 'correction' ? terminalTarget : undefined
    stands.visible = Boolean(target && target.y > 2)
    if (target) {
      const feet = vec(target.x, target.y - 1.1, target.z)
      stands.position.set(feet.x, feet.y - 0.585, feet.z)
      opponent.update(feet, still, Math.PI / 2, vec(-1), 0, true, undefined)
    } else opponent.update(vec(0, -100, 0), still, 0, heading, 0, true, undefined)
    markers.replaceChildren()
    const stopAt = (at: number) => {
      playing = false
      play.textContent = 'Play'
      seek(at)
    }
    button('Release', () => stopAt(leadIn + 0.024), markers)
    button('In flight', () => stopAt(leadIn + 0.42), markers)
    for (const { at, event } of timeline.cues) {
      if (event.type !== 'flight' || event.beat === 'launch') continue
      const label = { turn: 'Correction', direct: 'Actor hit', terrain: 'Terrain contact', expire: 'Expiry' }[event.beat]
      button(label, () => stopAt(at + (event.beat === 'direct' ? 0.071 : 0.026)), markers)
    }
  }

  function frame(at: number) {
    const index = (at - leadIn) * 60
    const a = timeline.frames[Math.floor(Math.max(0, index))]
    const b = timeline.frames[Math.floor(Math.max(0, index)) + 1]
    point.copy(a?.position ?? timeline.finish)
    actor.abilities.length = 0
    if (index < 0) point.copy(spawn)
    else if (a) {
      if (b) point.lerp(b.position, index - Math.floor(index))
      pose.position.copy(point)
      pose.direction.copy(a.direction)
      if (b) pose.direction.lerp(b.direction, index - Math.floor(index)).normalize()
      pose.distance = b ? a.distance + (b.distance - a.distance) * (index - Math.floor(index)) : a.distance
      actor.abilities.push(pose)
    }
    const side = background === 'concrete' ? -1 : 1
    if (view === 'side') {
      const lead = Math.min(4.2, Math.max(0, (point.x - spawn.x) * 0.21))
      camera.position.set(point.x - lead - 0.24, point.y + 0.72, distance * side)
      camera.lookAt(point.x - lead, point.y - 0.22, 0)
    } else if (view === 'overview') {
      camera.position.set(0, 6.6, 52 * side)
      camera.lookAt(0, 2.2, 0)
    } else if (view === 'player') {
      camera.position.set(spawn.x - 0.8, 1.44, 0.52)
      camera.lookAt(3, 4.25, 0.52)
    } else {
      const x = sequence === 'terrain' ? 13.8 : sequence === 'direct' ? 16.6 : 35.3
      camera.position.set(x, sequence === 'correction' ? 1.3 : 2.5, 1.34)
      camera.lookAt(-29, 2.4, 0)
    }
  }

  function present(at: number, withAudio: boolean) {
    frame(at)
    camera.getWorldDirection(cameraFacing)
    while (timeline.cues[cueIndex] && timeline.cues[cueIndex].at <= at + 1e-8) {
      const { at: born, event } = timeline.cues[cueIndex++]
      const accepted = effect.event(event, 'arc-lookdev', born, reduced, camera.position)
      if (withAudio && accepted) audio.event(event, camera.position, cameraFacing)
      if (event.type === 'flight') cueLabel.value = event.beat === 'direct' ? 'Confirmed actor contact'
        : { launch: 'Released', turn: 'Guidance turned', terrain: 'Terrain contact', expire: 'Expired' }[event.beat]
    }
    visible = effect.update(at, camera, canvas.clientHeight, reduced, actor, [], 1)
  }

  function advance(at: number, withAudio: boolean) {
    replayTime = Math.max(replayTime, Math.floor(time / displayStep + 1e-8) * displayStep)
    while (replayTime + displayStep < at - 1e-8) {
      replayTime += displayStep
      if (replayTime > time) present(replayTime, withAudio)
    }
    present(at, withAudio)
    if (withAudio) audio.updateArcFlights(visible, camera.position, cameraFacing)
    time = at
    dirty = true
    scrub(at)
  }

  function seek(at: number) {
    effect.clear()
    audio.clearArcFlights()
    cueLabel.value = 'Ready'
    cueIndex = 0
    replayTime = -displayStep
    time = -displayStep
    advance(at, false)
  }

  function resize() {
    const width = canvas.clientWidth, height = Math.max(1, canvas.clientHeight)
    stage.resize(width, height)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    dirty = true
  }

  layout()
  resize()
  addEventListener('resize', resize)
  const at = Number(query.get('time'))
  seek(query.has('time') && Number.isFinite(at) ? Math.min(end, Math.max(0, at)) : 0)
  let last = 0
  stage.renderer.setAnimationLoop(now => {
    if (last && playing) {
      const next = time + Math.min(0.05, (now - last) * 0.001) * tempo
      if (next > end) seek(0)
      else advance(next, sound)
    }
    last = now
    if (!dirty) return
    dirty = false
    stage.render(camera, time)
    document.body.dataset.ready = 'true'
  })
}
