import './lookdev.css'
import RAPIER from '@dimforge/rapier3d-compat'
import { BoxGeometry, Color, Mesh, MeshBasicMaterial, Scene, Vector3 } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { swordTuning } from '../../../packages/content/weapons/pilot'
import { pilotMovement } from '../../../packages/shared/movement/pilot'
import { vec, type Vec3 } from '../../../packages/shared/movement/math'
import { loadModels } from '../assets/models'
import { RagdollWorld } from './ragdoll-world'
import { FollowCamera } from '../camera'
import { makeGameRenderer } from '../game-renderer'
import { Runner } from '../rendering'
import { isRig, type Rig } from '../../../packages/content/rigs/pilot'
import { characterLooks, setCharacterLook, type CharacterLook, type CharacterLookName } from './lighting'
import { apexRelay, decodeAppearance, defaultAppearance, randomAppearance, type Appearance } from '../../../packages/content/cosmetics/appearance'
import { expressions, type Expression } from './outfit/face'
import { hairStyles, type HairStyle } from '../../../packages/content/cosmetics/catalog'
import { frame, swingPoses } from './poses'

const cameraViews = {
  front: [0, 1.14, -3.65], rear: [0, 1.14, 3.65], side: [-3.65, 1.14, 0],
  'three-quarter': [-1.94, 1.18, -3.12], gameplay: [0.66, 1.68, 3.45],
  face: [0, 1.62, -1.05], 'face-side': [-0.78, 1.62, -0.72], 'face-rear': [0.55, 1.75, 0.95],
  'face-profile': [-1.15, 1.6, 0], 'face-back': [0, 1.66, 1.15],
  feet: [-0.55, 0.45, -1.15], waist: [-0.9, 1.0, -1.9],
} as const

/** `wall` is the flat direction from the pilot to the wall face. `kick` previews the push-off from it. */
interface PreviewMotion {
  label: string; air?: boolean; velocity?: number[]; thrust?: number[]; replay?: number; wall?: [number, number]; kick?: boolean
  /** Fires a dash at the start, for rig bursts and darts. `tether` is a Tether line's far end. */
  dash?: boolean; tether?: [number, number, number]
}

const motions = {
  idle: { label: 'Idle' }, run: { label: 'Run', velocity: [0, 0, -6] },
  jump: { label: 'Launch', air: true, velocity: [0, 5, -4], replay: 1.1 },
  drift: { label: 'Drift', air: true, velocity: [0, -1, -5] },
  fall: { label: 'Descent', air: true, velocity: [0, -8, -4] },
  land: { label: 'Land', replay: 1.1 },
  boost: { label: 'Forward boost', air: true, velocity: [0, 0, -17], thrust: [0, 0, -1] },
  fuel: { label: 'Fuel out transition', air: true, velocity: [0, 4, -5], thrust: [0, 0, -1], replay: 2.25 },
  climb: { label: 'Climbing boost', air: true, velocity: [0, 14, -5], thrust: [0, 0.94, -0.34] },
  strafe: { label: 'Lateral boost', air: true, velocity: [-16, 0, -4], thrust: [-0.97, 0, -0.24] },
  slash: { label: 'Sword slash', replay: 1.25 },
  slashAlt: { label: 'Alternate slash', replay: 1.25 },
  heavy: { label: 'Heavy melee', replay: 1.5 },
  plunge: { label: 'Sword dive', air: true, velocity: [0, -12, -6], replay: 1.25 },
  impact: { label: 'Hit reaction', replay: 1.1 },
  death: { label: 'Knockout', replay: 2.3 },
  wallRight: { label: 'Wall cling (right)', air: true, velocity: [0, -3, 0], wall: [1, 0] },
  wallLeft: { label: 'Wall cling (left)', air: true, velocity: [0, -3, 0], wall: [-1, 0] },
  wallAhead: { label: 'Wall cling (ahead)', air: true, velocity: [0, -3, 0], wall: [0, -1] },
  wallDiagonal: { label: 'Wall cling (ahead right)', air: true, velocity: [0, -3, 0], wall: [0.7, -0.7] },
  wallRun: { label: 'Wall approach', air: true, velocity: [4, -1, -6], wall: [1, 0] },
  wallKick: { label: 'Wall jump', air: true, velocity: [-6, 7, 0], wall: [1, 0], kick: true, replay: 1.1 },
  glide: { label: 'Rig: glide', air: true, velocity: [0, -1, -16] },
  hover: { label: 'Rig: hover', air: true, velocity: [0, 0, 0], thrust: [0, 1, 0] },
  burst: { label: 'Rig: burst or dart', air: true, velocity: [0, 0, -20], dash: true, replay: 4 },
  line: { label: 'Rig: line out', air: true, velocity: [0, 2, -8], tether: [3, 6, -9] },
} satisfies Record<string, PreviewMotion>

const controlsSpec = [
  ['keyAzimuth', 'Key azimuth', -180, 180, 1],
  ['keyElevation', 'Key elevation', -30, 85, 1],
  ['rimAzimuth', 'Rim azimuth', -180, 180, 1],
  ['rimElevation', 'Rim elevation', -30, 85, 1],
  ['threshold', 'Shadow cutoff', -0.25, 0.55, 0.01],
  ['fill', 'Shadow fill', 0.15, 0.8, 0.01],
  ['softness', 'Edge softness', 0, 0.16, 0.002],
  ['rim', 'Rim intensity', 0, 1, 0.01],
  ['specular', 'Specular intensity', 0, 1.4, 0.01],
  ['outline', 'Outline width', 0, 2, 0.01],
] as const

type ViewName = keyof typeof cameraViews
type MotionName = keyof typeof motions

function selected<T extends object>(options: T, value: string | null, fallback: keyof T): keyof T {
  return value && Object.hasOwn(options, value) ? value as keyof T : fallback
}

export async function startCharacterLookdev(canvas: HTMLCanvasElement, query: URLSearchParams) {
  await RAPIER.init()
  const ragdollWorld = new RagdollWorld([{ center: vec(0, -0.1, 0), size: vec(200, 0.2, 200), tone: 'floor' }])
  const game = canvas.parentElement!
  game.classList.add('character-lookdev')
  game.querySelectorAll<HTMLElement>(':scope > :not(canvas)').forEach(element => { element.hidden = true })
  const panel = document.createElement('aside')
  panel.className = 'character-controls'
  panel.setAttribute('aria-label', 'Character look development controls')
  const title = document.createElement('h1')
  title.textContent = 'Character look development'
  panel.append(title)
  game.append(panel)

  const capture = query.get('capture') === '1'
  panel.hidden = capture
  canvas.setAttribute('aria-label', 'Orbitable pilot preview')
  const scene = new Scene()
  scene.background = new Color(0x626c78)
  const display = makeGameRenderer(canvas)
  const camera = new FollowCamera().view
  const gameFov = camera.fov
  const orbit = new OrbitControls(camera, canvas)
  orbit.enablePan = false
  orbit.enableDamping = true
  orbit.minDistance = 0.58
  orbit.maxDistance = 9
  orbit.minPolarAngle = 0.16
  orbit.maxPolarAngle = Math.PI - 0.16

  let view = selected(cameraViews, query.get('view'), 'three-quarter')
  let motion = selected(motions, query.get('motion'), 'idle')
  let treatment = selected(characterLooks, query.get('light'), 'production')
  let look: CharacterLook = { ...characterLooks[treatment] }
  let playing = !capture
  let showCompanion = view === 'gameplay'
  let runner: Runner
  let age = 0
  // ?outfit=<encoded appearance>, ?seed=<n> for a random one, ?body=a|b, ?hair=<style>, ?dye=<hair>,<tips>, ?bare=1 for no gear,
  // ?expression=<name>, ?grid=<count> for a line-up.
  const seed = query.get('seed')
  const outfitQuery = query.get('outfit')
  let appearance: Appearance = outfitQuery ? decodeAppearance(outfitQuery) : seed ? randomAppearance(Number(seed)) : defaultAppearance
  if (query.get('kit') === 'apex-relay' && !outfitQuery) {
    appearance = apexRelay({ ...appearance, hairColor: 5, hairTip: 7 })
  }
  const bodyQuery = query.get('body')
  if (bodyQuery === 'a' || bodyQuery === 'b') appearance = { ...appearance, body: bodyQuery }
  const hairQuery = query.get('hair')
  if (hairQuery && (hairStyles as readonly string[]).includes(hairQuery)) appearance = { ...appearance, hair: hairQuery as HairStyle }
  if (query.get('bare') === '1') appearance = { ...appearance, items: {} }
  // ?dye=<hair>,<tips> as dye indices.
  const [hairDye, tipDye] = query.get('dye')?.split(',').map(Number) ?? []
  if (Number.isInteger(hairDye)) appearance = { ...appearance, hairColor: hairDye, hairTip: Number.isInteger(tipDye) ? tipDye : hairDye }
  const expressionQuery = query.get('expression') as Expression | null
  const held = expressionQuery && (expressions as readonly string[]).includes(expressionQuery) ? expressionQuery : undefined
  // ?rig=kite|anchor|tether|comet straps a flight rig on.
  const rigQuery = isRig(query.get('rig')) ? query.get('rig') as Rig : undefined
  // ?sheet=slash|slashAlt|heavy lays a pose list out left to right: the loaded pose, then each key.
  const sheetQuery = query.get('sheet')
  const sheet = sheetQuery && Object.hasOwn(swingPoses, sheetQuery) ? sheetQuery as keyof typeof swingPoses : undefined
  if (sheet) playing = false
  const gridCount = sheet ? swingPoses[sheet].keys.length + 1 : Math.min(12, Number(query.get('grid') ?? 0))
  const lineup: Runner[] = []
  const makeRunner = () => {
    const made = new Runner(scene, ragdollWorld, showCompanion, false, appearance)
    if (held) made.express(held, Infinity)
    if (rigQuery) made.setRig(rigQuery)
    return made
  }
  const velocity = new Vector3()
  const boost = new Vector3()
  const position = new Vector3()
  const facing = new Vector3(0, 0, -1)
  const origin = new Vector3()
  const pose: { height: number; velocity: Vector3; grounded: boolean; boost: Vector3; plunging: boolean
    wall?: { normal: Vec3; gap: number }; wallKick?: Vec3; tether?: Vec3 } = { height: pilotMovement.standingHeight, velocity, grounded: true, boost, plunging: false }
  const gap = 0.05
  const wallMesh = new Mesh(new BoxGeometry(0.2, 6, 6), new MeshBasicMaterial({ color: 0xc9d3dc }))
  wallMesh.visible = false
  scene.add(wallMesh)

  function step(elapsed: number) {
    // A pose sheet is posed once and held.
    if (sheet) return
    ragdollWorld.step(elapsed)
    if (age === 0) {
      const animation: PreviewMotion = motions[motion]
      pose.grounded = !animation.air
      pose.plunging = motion === 'plunge'
      velocity.fromArray(animation.velocity ?? [0, 0, 0])
      boost.fromArray(animation.thrust ?? [0, 0, 0])
      position.set(0, animation.air ? 0.15 : 0, 0)
      wallMesh.visible = Boolean(animation.wall)
      pose.wall = pose.wallKick = undefined
      if (animation.wall) {
        const length = Math.hypot(...animation.wall)
        const [x, z] = animation.wall.map(value => value / length)
        const normal = vec(-x, 0, -z)
        if (animation.kick) pose.wallKick = normal
        else pose.wall = { normal, gap }
        wallMesh.position.set(x * (pilotMovement.radius + gap + 0.1), 3, z * (pilotMovement.radius + gap + 0.1))
        wallMesh.rotation.y = -Math.atan2(z, x)
      }
      if (motion === 'jump' || motion === 'land') {
        runner.update(origin, { ...pose, grounded: !pose.grounded }, 0, facing, 0, true, undefined)
      }
      if (motion === 'impact') runner.hurt()
      if (animation.dash) runner.dash(vec(0, 0, -1))
      pose.tether = animation.tether && vec(...animation.tether)
    }
    if (motion === 'fuel') {
      if (age < 0.58) {
        velocity.set(0, 4, -7)
        boost.set(0, 0, -1)
      } else if (age < 1.36) {
        velocity.set(0, -1.4, -5)
        boost.set(0, 0, 0)
      } else {
        velocity.set(0, -7, -4)
        boost.set(0, 0, 0)
      }
    }
    let windup: { age: number; heavy: boolean } | undefined
    if (motion === 'slash' || motion === 'slashAlt' || motion === 'heavy') {
      const heavy = motion === 'heavy'
      const strikeAt = heavy ? swordTuning.heavyWindup : swordTuning.lightWindup
      if (age + elapsed < strikeAt) windup = { age: age + elapsed, heavy }
      else if (age < strikeAt) runner.melee(heavy, motion === 'slashAlt')
    }
    runner.update(position, pose, 0, facing, elapsed, motion !== 'death', undefined, windup)
    lineup.forEach((pilot, index) => {
      const spot = new Vector3((index + 1) * 0.95 * (index % 2 ? -1 : 1) * Math.ceil((index + 1) / 2) / ((index + 1)), 0, 0)
      spot.x = (index % 2 ? -1 : 1) * Math.ceil((index + 1) / 2) * 0.95
      pilot.update(spot, pose, 0, facing, elapsed, motion !== 'death', undefined, windup)
    })
    age += elapsed
  }

  function restart() {
    runner.resetCombatPose()
    if (held) runner.express(held, Infinity)
    age = 0
    // When paused, sample past the transition so a newly selected pose is visible.
    const frames = !playing && !capture ? 10 : 1
    for (let i = 0; i < frames; i++) step(1 / 60)
  }

  function setView(name: ViewName) {
    view = name
    camera.fov = view === 'gameplay' ? gameFov : 35
    camera.position.fromArray(cameraViews[view])
    if (gridCount) camera.position.multiplyScalar(1 + gridCount * 0.28)
    if (view === 'gameplay') orbit.target.set(0.66, 1.46, -4)
    else if (view.startsWith('face')) orbit.target.set(0, 1.58, 0)
    else if (view === 'feet') orbit.target.set(0, 0.12, 0)
    else if (view === 'waist') orbit.target.set(0, 0.95, 0)
    else orbit.target.set(0, 1.03, 0)
    camera.updateProjectionMatrix()
    orbit.update()
  }

  function choice<T extends string>(label: string, options: readonly [T, string][], value: T, change: (next: T) => void) {
    const input = document.createElement('select')
    options.forEach(([key, name]) => input.add(new Option(name, key)))
    input.value = value
    input.addEventListener('change', () => change(input.value as T))
    const field = document.createElement('label')
    field.append(label, input)
    panel.append(field)
    return input
  }

  const resize = () => {
    display.resize(game.clientWidth, game.clientHeight)
    camera.aspect = game.clientWidth / game.clientHeight
    camera.updateProjectionMatrix()
  }
  window.addEventListener('resize', resize)
  resize()

  await loadModels(['pilot', 'pilot-b', 'hair', 'drone', 'katana', 'rifle', 'rigs'])
  runner = makeRunner()
  if (sheet) {
    const { keys } = swingPoses[sheet]
    const heavy = sheet === 'heavy'
    const strikeAt = heavy ? swordTuning.heavyWindup : swordTuning.lightWindup
    const dt = 1 / 60
    let keyStart = 0
    for (let index = 0; index < gridCount; index++) {
      const pilot = makeRunner()
      const spot = new Vector3(-(index - (gridCount - 1) / 2) * 1.15, 0, 0)
      for (let at = dt; at < strikeAt; at += dt) pilot.update(spot, pose, 0, facing, dt, true, undefined, { age: at, heavy })
      if (index > 0) {
        pilot.melee(heavy, sheet === 'slashAlt')
        // Late in the hold, once the smear frame has passed.
        const until = keyStart + keys[index - 1].hold * frame - 0.004
        for (let at = 0; at < until; at += dt) pilot.update(spot, pose, 0, facing, Math.min(dt, until - at), true, undefined)
        keyStart += keys[index - 1].hold * frame
      }
      lineup.push(pilot)
    }
    runner.visible(false)
  }
  for (let index = 0; index < (sheet ? 0 : gridCount); index++) {
    const pilot = new Runner(scene, ragdollWorld, showCompanion, false, randomAppearance(Number(seed ?? 1) * 31 + index + 1))
    if (rigQuery) pilot.setRig(rigQuery)
    lineup.push(pilot)
  }
  if (!sheet) restart()
  setView(view)
  setCharacterLook(look)

  if (!capture) {
    const viewSelect = choice('Camera', [['three-quarter', 'Three-quarter'], ['front', 'Front'], ['rear', 'Rear'],
      ['side', 'Side'], ['gameplay', 'Gameplay distance']], view, next => {
      setView(next)
      if ((next === 'gameplay') !== showCompanion) companion.click()
    })
    choice('Animation', (Object.keys(motions) as MotionName[]).map(name => [name, motions[name].label]), motion, next => {
      motion = next
      restart()
    })
    const playback = document.createElement('div')
    playback.className = 'character-playback'
    const play = document.createElement('button')
    play.type = 'button'
    play.textContent = 'Pause'
    play.onclick = () => { playing = !playing; play.textContent = playing ? 'Pause' : 'Play' }
    const reset = document.createElement('button')
    reset.type = 'button'
    reset.textContent = 'Replay'
    reset.onclick = restart
    const recenter = document.createElement('button')
    recenter.type = 'button'
    recenter.textContent = 'Reset camera'
    recenter.onclick = () => setView(viewSelect.value as ViewName)
    playback.append(play, reset, recenter)
    panel.append(playback)
    const companion = document.createElement('input')
    companion.type = 'checkbox'
    companion.checked = showCompanion
    companion.onchange = () => {
      showCompanion = companion.checked
      runner.dispose()
      runner = makeRunner()
      restart()
    }
    const companionLabel = document.createElement('label')
    companionLabel.className = 'character-companion'
    companionLabel.append(companion, 'Show gunbot')
    panel.append(companionLabel)

    const presets: [CharacterLookName, string][] = [
      ['production', 'Production'], ['soft', 'Soft fill'], ['hard', 'Hard key'],
    ]
    const preset = choice('Lighting', presets, treatment, next => {
      if (!Object.hasOwn(characterLooks, next)) return
      treatment = next
      look = { ...characterLooks[treatment] }
      setCharacterLook(look)
      syncSliders()
    })
    const custom = new Option('Custom', 'custom')
    custom.disabled = true
    preset.add(custom)
    const ranges = controlsSpec.map(([key, name, min, max, increment]) => {
      const label = document.createElement('label')
      const value = document.createElement('output')
      const input = document.createElement('input')
      input.id = 'character-' + key
      input.type = 'range'
      input.min = String(min)
      input.max = String(max)
      input.step = String(increment)
      value.htmlFor = input.id
      input.oninput = () => {
        look[key] = Number(input.value)
        setCharacterLook(look)
        value.value = input.value
        preset.value = 'custom'
      }
      label.className = 'character-range'
      label.append(name, value, input)
      panel.append(label)
      return { key, input, value }
    })
    function syncSliders() {
      for (const { key, input, value } of ranges) input.value = value.value = String(look[key])
    }
    syncSliders()
  } else if (!sheet) {
    const frames = motion === 'fuel' ? 90 : motion === 'heavy' ? 20
      : motion === 'jump' || motion === 'slash' || motion === 'slashAlt' || motion === 'land' || motion === 'impact' ? 11 : 36
    for (let i = 1; i < frames; i++) step(1 / 60)
    // Frame-by-frame stepping for temporal-stability captures (scripts/look-shots.ts).
    window.bedlockLookdev = {
      advance(seconds, orbitDegrees) {
        if (seconds > 0) step(seconds)
        if (orbitDegrees) camera.position.sub(orbit.target)
          .applyAxisAngle(camera.up, orbitDegrees * Math.PI / 180).add(orbit.target)
        orbit.update()
        display.render(scene, camera)
      },
    }
  }

  let last = performance.now()
  display.renderer.setAnimationLoop(now => {
    const elapsed = Math.min(0.05, Math.max(0, (now - last) / 1000))
    last = now
    if (playing && elapsed > 0) {
      const animation: PreviewMotion = motions[motion]
      if (animation.replay && age > animation.replay) restart()
      else step(elapsed)
    }
    orbit.update()
    display.render(scene, camera)
    if (!document.body.dataset.ready) document.body.dataset.ready = 'true'
  })
}

declare global {
  interface Window {
    bedlockLookdev?: { advance(seconds: number, orbitDegrees?: number): void }
  }
}
