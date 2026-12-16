import { IslandMap } from './island-map'
import { MilestoneView } from './milestone-view'
import { renderFinalIntro } from './final-intro'
import { renderFeed, renderAwards } from './rivalries'
import { surgeonView } from './surgeon-view'
import { hospitalGown, hospitalView } from './hospital-view'
import { advanceHospital, hospitalState, postBill } from '../../packages/shared/match/hospital'
import { patchService, placeServices, treatment, visitService } from '../../packages/shared/match/services'
import { createObjectiveView } from './objective-view'
import { syncRings } from '../../packages/shared/physics/collapse'
import { createBellView } from './bell-view'
import { finals } from '../../packages/content/match/finals'
import { FinalView } from './final-view'
import { MeteorView } from './meteor-view'
import { triggerFieldEvent } from '../../packages/shared/match/field-events'
import type { FieldEventId } from '../../packages/content/match/events'
import { practiceMotor } from '../../packages/shared/combat/components'
import { operators } from '../../packages/shared/match/world'
import { BrowserBenchmark } from './environment/benchmark'
import { environmentDamage } from '../../packages/shared/combat/damage'
import { stressTerrain } from '../../packages/shared/combat/fracture'
import type { Match } from '../../packages/shared/match/world'
import { SalvageView } from './environment/salvage-view'
import type { CaptureFrame, CaptureReport } from './environment/capture'
import { resetMovement } from '../../packages/shared/movement/motor'
import { setAim } from '../../packages/shared/combat/combatant'
import { WakeView } from './wake-view'
import { FailureView } from './environment/failure-view'
import { stepPilot, createCombatWorld, practicePolicy, spawnPilot } from '../../packages/shared/combat/world'
import { isDead, clamp } from '../../packages/shared/combat/rules'
import { pilotView } from '../../packages/shared/combat/presentation'
import { clearBufferedInput, type Pilot } from '../../packages/shared/combat/combatant'
import { groundPosition, hasClearPath, stageSurface } from '../../packages/shared/physics/stage'
import { tetherAnchor } from '../../packages/shared/combat/rig'
import { claimPracticePrize, keepPracticePrism, placeRigStands, practiceLoadout, refillPracticeVitals, resetRange as resetPractice, setPracticeLoadout,
  touchRigStands,
  type PracticeLoadout } from '../../packages/shared/combat/practice'
import { prismState, strikeStates } from '../../packages/shared/match/prism'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import RAPIER from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import { arenaMaps, defaultMapId, isMapId } from '../../packages/content/maps'
import { fieldWeapons, isWeapon, pilotWeapons } from '../../packages/content/weapons/pilot'
import { abilityIds, isAbility, pilotAbilities } from '../../packages/content/abilities/pilot'
import { isRig, pilotRigs, allRigIds } from '../../packages/content/rigs/pilot'
import { directionOf, facingOf } from '../../packages/shared/combat/aim'
import { droneOf } from '../../packages/shared/combat/drone'
import { activeWeapon, shouldTopOff } from '../../packages/shared/combat/weapons'
import { botDifficulties, type FfaState, type Loot, type ProgressEvent, type SoloOptions } from '../../packages/shared/match/ffa'
import { allPatch, isPatch, patchCap, patchIds, patchSummary, pilotPatches } from '../../packages/content/patches/pilot'
import { FixedClock } from '../../packages/shared/movement/clock'
import { dot, length, minus, plus, scale, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import { pilotMovement } from '../../packages/shared/movement/pilot'
import type { OperatorState } from '../../packages/shared/match/protocol'
import { loadModels } from './assets/models'
import { loadScenery } from './assets/scenery'
import { GameAudio } from './audio'
import { AbilityView } from './ability-view'
import { loadDodgeball } from './dodgeball-view'
import { SpeedLines } from './speed-lines'
import { FollowCamera, nearestRival } from './camera'
import { LookBack } from './look-back'
import { CombatView } from './combat-view'
import { combatExplosion, type ExplosionCue } from './explosion-presets'
import { ExplosionView } from './explosion-view'
import { Sparkles } from './sparkles'
import { OrbitalView } from './orbital-view'
import { setHoles } from './environment/materials'
import { powers } from '../../packages/content/match/prism'
import { SingularityView } from './singularity-view'
import { barrage, solidGround, strikeTarget } from '../../packages/shared/combat/orbital'
import { sameHoles, type TerrainHole } from '../../packages/shared/physics/holes'
import { arenaScenes } from './environment/arenas'
import { withCourseStage } from './environment/courses'
import { reviewView } from './environment/lookdev'
import { makeStage } from './environment/stage'
import { palette } from './environment/palette'
import { FlightView } from './flight-view'
import { Input, emoteCodes } from './input'
import { canEmote, emoteCooldown, emotes } from '../../packages/shared/match/emote'
import { ToyEffects } from './toy-effects'
import { pilots, pilotName, useCallsigns } from './pilots'
import { PilotView } from './pilot-view'
import { RagdollWorld } from './character/ragdoll-world'
import { OpponentViews } from './opponent-view'
import { serverEndpoint, MatchConnection, type EventPhase, type PresentedMatch } from './connection'
import { contactFor, impactFeedback, type ContactPose } from './impact-feedback'
import { AnimeImpact } from './anime-impact'
import { botTable, copyInvite, element, Hud, lifeCount, showDeathStatus, text } from './ui'
import { persistControls } from './developer-ui'
import { Menu } from './menu'
import { createMenuCamera, MenuStage } from './menu-stage'
import { PilotEditor, type EditorFocus } from './pilot-editor'
import { loadAppearance, loadLastMatch, saveAppearance, saveLastMatch } from './profile'
import { appearanceForId } from '../../packages/content/cosmetics/appearance'
import './style.css'
import './menu.css'

const canvas = element<HTMLCanvasElement>('view')
const play = element<HTMLButtonElement>('play')
const playLabel = element('play-label')
const pause = element('pause')
const message = element('pause-message')
const search = new URL(location.href).searchParams

async function start() {
  if (search.has('spies')) {
    const { startSpies } = await import('./spies')
    await startSpies(canvas, search.get('spies'))
    return
  }
  for (const mode of ['practice', 'host']) {
    element('ops-' + mode).onclick = () => {
      location.search = new URLSearchParams({
        spies: '', mode, role: element<HTMLSelectElement>('ops-role').value,
        difficulty: element<HTMLSelectElement>('ops-skill').value,
        ...(mode === 'host' && element<HTMLInputElement>('ops-radio').checked ? { radio: '1' } : {}),
      }).toString()
    }
  }
  if (search.has('editor')) {
    const { startWorldEditor } = await import('./world-editor/editor')
    await startWorldEditor(canvas)
    return
  }
  if (search.get('lookdev') === 'character') {
    const { startCharacterLookdev } = await import('./character/lookdev')
    await startCharacterLookdev(canvas, search)
    return
  }
  const menu = new Menu()
  element<HTMLButtonElement>('open-play').disabled = false
  const benchmarkBuild = import.meta.env.MODE === 'benchmark'
  const capture = (import.meta.env.DEV || benchmarkBuild) && search.has('capture')
  const captureEvents: CombatEvent[] = []
  let captureNow = 0
  const review = import.meta.env.DEV ? reviewView(search.get('lookdev')) : undefined
  const [, , dodgeball] = await Promise.all([RAPIER.init(), loadModels(), loadDodgeball()])
  // One map per page load: a room on another map reloads the page on that map.
  const requestedMap = search.get('map')
  const map = arenaMaps[isMapId(requestedMap) ? requestedMap : defaultMapId]
  const graybox = (map.id === 'paradiso' || import.meta.env.DEV) && search.has('graybox')
  const practiceMap = map.id === 'paradiso' && search.get('traversal') === 'off' ? { ...map, traversal: undefined } : map
  const arenaScene = arenaScenes[map.id]
  if (!graybox && arenaScene.scenery) await loadScenery(arenaScene.scenery)
  const stage = makeStage(canvas, withCourseStage(arenaScene.stage(!graybox), map), [0, 0, 0], undefined, arenaScene.shadowSpan)
  const ragdollWorld = new RagdollWorld(map.createStage, map.failures)
  const { scene, renderer } = stage
  const benchmark = benchmarkBuild ? new BrowserBenchmark(renderer, scene, MatchConnection) : undefined
  if (!graybox) arenaScene.modules?.(scene)
  const showBell = createBellView(scene)
  const showObjectives = createObjectiveView(scene, map.objectives)
  const showSurgeon = map.clinic && surgeonView(scene, ragdollWorld, map.clinic)
  const milestones = new MilestoneView(scene)
  const wakes = new WakeView(scene, stage.tier)
  const salvage = map.salvage && new SalvageView(scene, stage.materials, graybox)
  let salvagePhase: 'lifting' | 'docked' | undefined
  const fractures = map.failures.length ? new FailureView(scene, stage.materials, stage.tier, graybox, map.failures) : undefined
  const rangeWorld = createCombatWorld(practiceMap, { targets: map.practice.targets, breakable: 'owned', policy: { ...practicePolicy,
    respawn: id => id === range.id ? { spawn: solidGround(rangeWorld, range.spawn.position), yaw: range.spawn.yaw } : undefined,
    killed(target, damage) {
      if (rangeWorld.entities.get(target.id, patchService)) {
        postBill(rangeWorld, target.id, damage.source)
        return
      }
      const broke = claimPracticePrize(rangeWorld, target.id, damage.source)
      if (!broke) return
      orbital.shatter(broke)
      explosions.flash(broke, 0xffffff, 4, 18)
      audio.prismBreak(broke, arena.movement.position, input.facing(), damage.source === range.id)
      if (damage.source === range.id) {
        const held = rangeWorld.entities.get(range.id, barrage)
        if (held) hud.showNotice(powers[held.power].name + ' · Press T', performance.now())
      }
    },
  } })
  /** The range keeps a Prism hovering off its start; a fresh one appears as soon as the last breaks. */
  function keepRangePrism() {
    const arrived = keepPracticePrism(rangeWorld, range.spawn.position)
    if (!arrived) return
    orbital.arrive(arrived)
    audio.prismArrival(arrived, arena.movement.position, input.facing())
  }
  /** Rig stands on the range: fly into one to take its rig. Drawn as the match's rig pickups. */
  const rigStands = placeRigStands(rangeWorld, map.practice.rigs)
  const rigStandLoot: Loot[] = rigStands.map(({ rig, position }, index) => ({ id: -1 - index, kind: 'rig', rig, position }))
  function touchRangeRigs() {
    const rig = touchRigStands(range, rigStands)
    if (!rig) return
    const stand = rigStands.find(item => item.rig === rig)
    const target = new Vector3()
    field.collectRig(rig, stand?.position ?? range.movement.position, undefined, () => ownView.rigMountPosition(target))
    ownView.prepareRigPickup(rig)
    ownView.pickup()
    syncPracticeLoadout()
    hud.showNotice(pilotRigs[rig].name + ' rig · ' + pilotRigs[rig].description, performance.now())
    audio.progression({ type: 'pickup', kind: 'rig', rig, position: range.movement.position }, arena.movement.position, input.facing())
  }
  const rangeTuning = { ...pilotMovement, rocket: { ...pilotMovement.rocket } }
  const range = spawnPilot(rangeWorld, map.practice.spawn, { pilotTuning: rangeTuning })
  let arena = range
  let connection: MatchConnection | undefined
  let appearance = loadAppearance()
  const ownView = new PilotView(scene, ragdollWorld, appearance)
  const opponents = new OpponentViews(scene, ragdollWorld, id => connection?.appearanceOf(id) ?? appearanceForId(id))
  const effects = new CombatView(scene, arena, ragdollWorld)
  const hud = new Hud(arena)
  const field = new FlightView(scene, stage.tier)
  const audio = new GameAudio()
  const toys = new ToyEffects(scene)
  let lastEmoteAt = -Infinity
  let relayedEmote = false
  let interruptEmote = false
  function stopRelayedEmote() {
    if (!relayedEmote) return
    relayedEmote = false
    if (arena.world.tick < lastEmoteAt + emoteCooldown) connection?.emote('stop')
  }
  const camera = new FollowCamera()
  const grappleMarker = element('grapple-marker')
  const grappleProjection = new Vector3()
  const speedLines = new SpeedLines(canvas, scene)
  const finalView = new FinalView(scene, map)
  if (arenaScene.farPlane) {
    camera.view.far = arenaScene.farPlane
    camera.view.updateProjectionMatrix()
  }
  const lookBack = new LookBack()
  const menuCamera = createMenuCamera()
  const menuStage = new MenuStage(scene, ragdollWorld, menuCamera, appearance, canvas)
  let editorFocus: EditorFocus = 'body'
  const editor = new PilotEditor(appearance, next => {
    appearance = next
    saveAppearance(next)
    ownView.setAppearance(next)
    menuStage.setAppearance(next)
    connection?.setAppearance(next)
    showIdentity()
  }, focus => {
    editorFocus = focus
    if (menu.current.page === 'pilot') menuStage.show(true, focus)
  })
  function showIdentity() {
    const name = appearance.callsign || 'Unnamed pilot'
    text(element('home-callsign'), name)
    rosterSignature = ''
  }
  function showLastMatch() {
    const last = loadLastMatch()
    if (last) text(element('home-last'), `· last match #${last.place} of ${last.pilots}`)
  }
  menu.onChange = (page, context) => {
    const front = context === 'home' && !connection && !practice
    menuStage.show(front, page === 'pilot' ? editorFocus : 'home')
    if (front && page === 'pilot') editor.shown()
  }
  useCallsigns(id => id === arena.id ? appearance.callsign || undefined : connection?.callsignOf(id))
  const explosions = new ExplosionView(scene, stage.tier, ({ kind, point, seed }) => {
    audio.explosion(kind, point, spectating?.position ?? (kind === 'goose' ? camera.view.position : arena.movement.position),
      spectating ? facingOf(spectating.aim.yaw) : input.facing(), seed)
  })
  // A batted rocket flashes in the batter's cool color where its wake kinks.
  field.onDeflect = point => explosions.flash(point, palette.deflected, 2.4, 7)
  const abilityView = new AbilityView(scene, dodgeball.mesh, stage.tier,
    (point, tint, energy, radius) => explosions.flash(point, tint, energy, radius))
  // Meteor shake per size: [strength at point blank, reach in world units]. Strength fades to 40% at the edge of
  // the reach, and nothing beyond it. Strength 1 is about a 1.1 degree first-frame pitch.
  const meteorShake = { small: [1.3, 180], large: [1.5, 180], giant: [2.6, 260] } as const
  const meteors = new MeteorView(scene, stage.tier, {
    explode: (kind, point, radius, key) => presentExplosion({ kind, point, radius }, key),
    impact: (point, size) => {
      const [strength, reach] = meteorShake[size]
      explosions.flash(point, 0xffa860, size === 'giant' ? 16 : size === 'large' ? 6 : 3, size === 'giant' ? 140 : size === 'large' ? 40 : 18)
      const distance = length(minus(point, spectating?.position ?? arena.movement.position))
      if (distance >= reach) return 0
      const near = 1 - distance / reach
      if (size === 'giant') camera.blast(near)
      return strength * (0.4 + 0.6 * near)
    },
    fall: (point, size) => audio.meteorFall(point, spectating?.position ?? arena.movement.position, size),
    warn: seconds => audio.meteorWarning(camera.view.position, camera.view.position, seconds),
  })
  const sparkles = new Sparkles(scene, 10000)
  const showHospital = map.clinic && hospitalView(scene, ragdollWorld, sparkles)
  const anime = new AnimeImpact(scene, canvas)
  const singularities = new SingularityView(scene, sparkles, (point, release) => {
    const listener = spectating?.position ?? arena.movement.position
    if (release) audio.orbitalBlast(point, listener, false)
    else audio.singularity(point, listener, input.facing())
  })
  const orbital = new OrbitalView(scene, sparkles, map, () => arena.world.terrain, {
    descent: (point, impactIn) => audio.orbitalDrop(point, spectating?.position ?? arena.movement.position, impactIn),
    boom: (point, first) => audio.orbitalBlast(point, spectating?.position ?? arena.movement.position, first),
  })
  let shownHoles: readonly TerrainHole[] = []
  renderer.initTexture(dodgeball.texture)
  await Promise.all([
    renderer.compileAsync(dodgeball.mesh, camera.view, scene),
    effects.prepareEffects(renderer, camera.view, scene),
    abilityView.prepare(renderer, camera.view),
  ])
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  const unshaken = new Quaternion()
  const clock = new FixedClock()
  const previous = new Vector3().copy(arena.movement.position)
  const current = previous.clone()
  const rendered = previous.clone()
  const reset = element<HTMLButtonElement>('reset-range')
  const leave = element<HTMLButtonElement>('leave-match')
  const invite = element<HTMLButtonElement>('invite-match')
  const join = element<HTMLButtonElement>('join-match')
  const joinLabel = element('join-match-label')
  const practiceButton = element<HTMLButtonElement>('practice')
  const practiceWeapon = element<HTMLSelectElement>('practice-weapon')
  const practiceAbility = element<HTMLSelectElement>('practice-ability')
  const practiceRig = element<HTMLSelectElement>('practice-rig')
  const practiceHealth = element<HTMLSelectElement>('practice-health')
  const practicePatch = element<HTMLSelectElement>('practice-patch')
  const practiceStacks = element<HTMLSelectElement>('practice-stacks')
  practiceStacks.replaceChildren(...Array.from({ length: patchCap }, (_, i) => new Option(String(i + 1))))
  practiceRig.replaceChildren(new Option('Standard', ''), ...allRigIds.map(id => new Option(pilotRigs[id].name, id)))
  practiceWeapon.replaceChildren(new Option('Pistol only', ''), ...fieldWeapons.map(id => new Option(pilotWeapons[id].name, id)))
  practiceAbility.replaceChildren(new Option('None', ''), ...abilityIds.map(id => new Option(pilotAbilities[id].name, id)))
  practiceHealth.replaceChildren(...[100, 160, range.baseline.health, 200].map(value => new Option(`${value} HP`, String(value))))
  practicePatch.replaceChildren(new Option('None', ''), ...patchIds.map(id => new Option(pilotPatches[id].name, id)))
  const practiceChoice = (): PracticeLoadout => {
    const patch = practicePatch.value
    return {
      weapon: isWeapon(practiceWeapon.value) ? practiceWeapon.value : undefined,
      ability: isAbility(practiceAbility.value) ? practiceAbility.value : undefined,
      rig: isRig(practiceRig.value) ? practiceRig.value : undefined,
      health: Number(practiceHealth.value),
      patch: isPatch(patch) ? { kind: patch, count: Number(practiceStacks.value) } : null,
    }
  }
  function applyPracticeLoadout() {
    practiceStacks.disabled = !practicePatch.value
    setPracticeLoadout(range, practiceChoice())
    if (practice) hud.update()
  }
  for (const control of [practiceWeapon, practiceAbility, practiceRig, practiceHealth, practicePatch, practiceStacks]) {
    control.onchange = applyPracticeLoadout
  }
  function syncPracticeLoadout() {
    const { weapon, ability, rig, health } = practiceLoadout(range)
    practiceWeapon.value = weapon ?? ''
    practiceAbility.value = ability ?? ''
    practiceRig.value = rig ?? ''
    practiceHealth.value = String(health)
    practiceStacks.disabled = !practicePatch.value
  }
  const restart = element<HTMLButtonElement>('restart-solo')
  const seed = element<HTMLInputElement>('solo-seed')
  const botMelee = element<HTMLSelectElement>('solo-bot-melee')
  const botCount = element<HTMLInputElement>('solo-count')
  const maxBots = map.seats.length + (map.extraSeats?.length ?? 0) - 1
  botCount.max = String(maxBots)
  const difficulty = element<HTMLSelectElement>('solo-difficulty')
  const speed = element<HTMLSelectElement>('solo-speed')
  const debug = element<HTMLInputElement>('solo-debug')
  const ready = element<HTMLButtonElement>('round-ready')
  const netStatus = element('network-status')
  const pilotInvite = search.get('ffa')
  const newSeed = () => String(crypto.getRandomValues(new Uint32Array(1))[0])
  const settingsKey = 'bedlock-solo'
  let joiningRoom = false
  let practice = false
  let watching = false
  const eliminated = () => isDead(arena.vitals) && arena.vitals.respawnAt === 0
  let showRoutes = false
  const telemetry = element<HTMLInputElement>('dev-telemetry')
  const routes = element<HTMLInputElement>('dev-routes')
  const syncDebug = () => {
    element('telemetry').hidden = !telemetry.checked
    showRoutes = routes.checked
  }
  let entered = false
  let skipElapsed = true
  let followed: string | undefined
  let spectating: OperatorState | undefined
  let options: SoloOptions | undefined
  let priorStatus: FfaState['status'] | undefined
  let round = 0
  let rosterSignature = ''
  showIdentity()
  showLastMatch()
  let deathKiller: string | undefined

  seed.value = newSeed()
  try {
    const saved = JSON.parse(localStorage.getItem(settingsKey) ?? '{}')
    if (typeof saved.seed === 'number') seed.value = saved.seed
    if (typeof saved.bots === 'number') botCount.value = saved.bots
    if (botDifficulties.includes(saved.difficulty)) difficulty.value = saved.difficulty
    if ([0.5, 1, 2, 4, 8, 16, 32].includes(saved.speed)) speed.value = saved.speed
    debug.checked = saved.debug === true
    if (['off', 'light', 'mixed'].includes(saved.botMelee)) botMelee.value = saved.botMelee
  } catch { /* Settings are optional. */ }

  function readOptions(): SoloOptions {
    const selected: SoloOptions = {
      botMelee: botMelee.value === 'off' || botMelee.value === 'light' ? botMelee.value : 'mixed' as const,
      seed: Math.trunc(clamp(seed.valueAsNumber || 0, 0, 0xffffffff)),
      bots: Math.trunc(clamp(botCount.valueAsNumber || 7, 1, maxBots)),
      difficulty: botDifficulties.find(value => value === difficulty.value) ?? 'Normal',
    }
    seed.value = String(selected.seed)
    botCount.value = String(selected.bots)
    return selected
  }

  function updateSettings() {
    if (connection?.isSolo) {
      connection.speed = Number(speed.value)
      connection.setBotDebug(debug.checked)
      if (!debug.checked) watching = false
    }
    try {
      localStorage.setItem(settingsKey, JSON.stringify({ ...readOptions(), speed: Number(speed.value), debug: debug.checked }))
    } catch { /* The current session can use these settings. */ }
  }

  const availableSpectators = () => connection?.operators.filter(player => player.id !== arena.id && player.health > 0)
    .sort((a, b) => a.seat - b.seat) ?? []

  const keyboard = window.top === window ? (navigator as Navigator & {
    keyboard?: { lock(keys: string[]): Promise<void>; unlock(): void }
  }).keyboard : undefined
  let capturePending = false
  let ownsFullscreen = false
  let forwardKeyLocked = false

  function confirmLeave(event: BeforeUnloadEvent) {
    if (document.pointerLockElement !== canvas) return
    event.preventDefault()
    event.returnValue = 'Gameplay in progress'
  }

  function releaseFullscreen() {
    if (!ownsFullscreen) return
    ownsFullscreen = false
    if (document.fullscreenElement === document.documentElement) void document.exitFullscreen().catch(() => {})
  }

  const chart = map.id === 'paradiso' ? new IslandMap(map) : undefined
  const input = new Input(canvas, locked => {
    clock.reset()
    previous.copy(current)
    skipElapsed = true
    if (!connection || connection.isSolo) clearBufferedInput(arena)
    if (locked) {
      if (!forwardKeyLocked) window.addEventListener('beforeunload', confirmLeave)
      entered = true
      if (!menu.developerOpen && priorStatus !== 'finished') pause.hidden = true
      play.blur()
      message.hidden = true
    } else {
      stopRelayedEmote()
      window.removeEventListener('beforeunload', confirmLeave)
      if (forwardKeyLocked) keyboard?.unlock()
      forwardKeyLocked = false
      releaseFullscreen()
      if (entered && !isDead(arena.vitals) && priorStatus !== 'finished') {
        text(playLabel, 'Resume')
        if (!play.hidden) play.focus()
      }
    }
    hud.showScore(false)
  }, code => {
    if (code === 'KeyM' && chart && !(connection?.isSolo && debug.checked)) {
      chart.toggle()
      input.clear()
      return
    }
    const emote = emotes[emoteCodes.indexOf(code)]
    if (emote && !watching && !spectating && !input.interruptEmote
      && canEmote(connection?.ffa?.status ?? (practice ? 'live' : 'lobby'), arena)
      && arena.world.tick >= lastEmoteAt + emoteCooldown) {
      lastEmoteAt = arena.world.tick
      ownView.emote(emote)
      connection?.emote(emote)
      relayedEmote = Boolean(connection && !connection.isSolo)
      audio.toyCue(emote, arena.movement.position, arena.movement.position, input.facing())
    }
    if (code === 'KeyC') input.shoulder *= -1
    if (code === 'KeyH') {
      telemetry.checked = !telemetry.checked
      syncDebug()
      devPreferences.save()
    }
    if (code === 'Tab' && priorStatus !== 'finished') hud.showScore(true)
    if ((watching || eliminated()) && (code === 'BracketLeft' || code === 'BracketRight')) {
      const players = availableSpectators()
      if (!players.length) return
      const index = players.findIndex(player => player.id === followed)
      const offset = code === 'BracketLeft' ? -1 : 1
      followed = players[(Math.max(0, index) + players.length + offset) % players.length].id
    }
    if (!connection?.isSolo) return
    if (code === 'F2') {
      debug.checked = !debug.checked
      updateSettings()
    }
    if (code === 'F3') restartSolo()
    if (code === 'F4') {
      watching = !watching
      if (watching) {
        debug.checked = true
        updateSettings()
      }
    }
    if (code === 'KeyM' && debug.checked) {
      routes.checked = !routes.checked
      syncDebug()
      devPreferences.save()
    }
  })

  window.addEventListener('keydown', event => {
    if (capture || review || event.defaultPrevented || event.repeat) return
    if (event.code === 'F1') {
      event.preventDefault()
      if (input.locked) document.exitPointerLock()
      if (!menu.developerOpen) pause.hidden = false
      menu.toggleDeveloper()
    } else if (event.code === 'Escape' && !input.locked && !pause.hidden && menu.back()) {
      event.preventDefault()
    }
  })

  window.addEventListener('keyup', event => { if (event.code === 'Tab') hud.showScore(false) })
  window.addEventListener('blur', () => {
    clearBufferedInput(arena)
    if (input.locked) document.exitPointerLock()
  })
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && document.pointerLockElement === canvas) document.exitPointerLock()
  })

  async function lock() {
    if (input.locked || capturePending) return
    audio.resume()
    capturePending = true
    try {
      // Fullscreen consumes the click activation, so request pointer lock first.
      const pointer = canvas.requestPointerLock()
      const fullscreen = keyboard?.lock && document.fullscreenEnabled && !document.fullscreenElement
        ? document.documentElement.requestFullscreen().then(() => { ownsFullscreen = true }, () => {})
        : undefined
      const [pointerResult] = await Promise.allSettled([pointer, fullscreen])
      if (pointerResult.status === 'rejected') throw pointerResult.reason
      if (keyboard?.lock && document.fullscreenElement && document.pointerLockElement === canvas) {
        const captured = await keyboard.lock(['KeyW']).then(() => true, () => false)
        if (captured && document.pointerLockElement === canvas && document.fullscreenElement) {
          forwardKeyLocked = true
          window.removeEventListener('beforeunload', confirmLeave)
        } else if (captured) keyboard.unlock()
      }
    } catch {
      message.hidden = false
      message.textContent = 'Pointer lock unavailable. Click to retry.'
    } finally {
      capturePending = false
      if (document.pointerLockElement !== canvas) releaseFullscreen()
    }
  }

  const readyCast = () => !isDead(arena.vitals)
    && (practice || connection?.ffa?.status === 'live')
  let lifeContext = ''
  const updateCastContext = () => {
    const life = `${arena.life.revision}/${isDead(arena.vitals)}/${readyCast()}`
    if (lifeContext && lifeContext !== life) input.clear()
    lifeContext = life
  }

  function playerLabel(id: string) {
    const actor = connection?.operators.find(player => player.id === id)
    return actor ? pilotName(actor.seat, id, arena.id) : undefined
  }

  function presentExplosion(cue: ExplosionCue, key: string) {
    if (cue.surfaceShot) {
      const direction = unit(minus(cue.point, cue.surfaceShot.from))
      const reverse = scale(direction, -1)
      const hit = length(direction) > 0.1
        && stageSurface(arena.world.terrain, plus(cue.point, scale(reverse, 0.42)), direction, 0.57, false)
      cue = { ...cue, normal: hit && dot(hit.normal, direction) < -0.1 ? hit.normal : reverse }
    }
    explosions.emit(cue, spectating?.position ?? (cue.kind === 'goose' ? camera.view.position : arena.movement.position), key)
  }

  function sameLife(id: string, expected?: number) {
    return expected === undefined
      || expected === (id === arena.id ? arena.life.revision : connection?.operators.find(actor => actor.id === id)?.revision)
  }

  function handleEvent(event: CombatEvent, now: number, phase: EventPhase | undefined, owner: string, tick: number, revision: number) {
    if (event.type === 'milestone') milestones.emit(event)
    const own = owner === arena.id
    const actor = own ? undefined : connection?.operators.find(actor => actor.id === owner)
    const sourceIsSelf = 'source' in event && event.source === arena.id
    if (phase !== 'predicted' || event.type === 'ability') {
      const cue = combatExplosion(event)
      if (cue) presentExplosion(cue, `${tick}/${owner}`)
    }
    if (event.type === 'ability') {
      if (own && event.ability === 'goose' && event.cue === 'impact' && sameLife(owner, revision)) camera.gooseImpact(event.point)
      abilityView.event(arena, event, own && input.locked && !spectating && !review ? camera.view : undefined)
    }
    if (own && sourceIsSelf && 'source' in event) event = { ...event, source: 'player' }
    if (own && (event.type === 'death' || event.type === 'respawn')) updateCastContext()
    if (own && event.type === 'respawn') {
      relayedEmote = false
      deathKiller = undefined
      input.yaw = arena.look.aim.yaw
      input.pitch = arena.spawn.pitch
      previous.copy(arena.movement.position)
      current.copy(previous)
      ownView.resetPose()
      camera.clearImpact()
      camera.clearMotion()
    }
    let fired = false
    if (own && sameLife(owner, revision) && (sourceIsSelf || event.type === 'reload'
      || event.type === 'tether')
      && (phase !== 'confirmed' || event.type !== 'shot')) fired = ownView.attack(event, tick)
    if (own && event.type === 'dash') {
      ownView.attack(event, tick)
      if (input.locked && !spectating) { camera.dash(event.direction) }
    }
    if (own && event.type === 'hurt') {
      const { position, height } = arena.movement
      const direction = minus(plus(position, vec(0, height * 0.55)), event.from)
      ownView.hurt(0.035, 0.65, undefined, undefined, false, { direction, yaw: input.yaw, fallback: true })
    }
    if (event.type === 'death' && sameLife(owner, revision)) {
      const venue = map.finals?.sumo
      const state = connection?.ffa
      const view = own ? ownView : opponents.pilot(owner)
      if (venue && state?.final?.id === 'sumo' && (state.status === 'final' || state.status === 'finished') && view) {
        view.ringOut(event.point, actor?.velocity ?? arena.movement.velocity, venue.center, point => {
          toys.twinkle(point)
          audio.toyCue('twinkle', point, camera.view.position, input.facing())
        })
      }
    }
    const feel = input.locked && !spectating
    if (own && feel && event.type === 'ability' && event.ability === 'railgun' && sameLife(owner, revision)) {
      if (event.cue === 'fire') {
        camera.shake(.48, .2)
        camera.blast(.52)
      } else if (event.cue === 'impact') {
        camera.shake(1.08, .34)
        camera.blast(.92)
        if (!input.aiming) camera.confirmImpact(1.1, .094, event.to && unit(minus(event.to, event.point)))
      }
    }
    if (own && feel && event.type === 'shot' && phase !== 'confirmed') camera.weaponKick(event.weapon)
    if (own && feel && phase !== 'confirmed' && event.type === 'melee' && event.charge) camera.blast(event.charge * 0.38)
    // A rocket that meets an airborne pilot directly gets its own bright pop and chime for the shooter.
    if (event.type === 'area' && event.airshot && own) {
      explosions.flash(event.point, 0xffffff, 3.2, 9)
      audio.airshot()
    }
    if (event.type === 'area' && event.blast === 'orbital') {
      orbital.impact(event.point, event.radius)
      explosions.flash(event.point, 0xffd2a0, 18, 180)
      // A long, heavy shake and a punch of the field of view for anyone in range of the blast.
      const distance = length(minus(event.point, spectating?.position ?? arena.movement.position))
      if (feel && distance < 170) {
        camera.shake(1.6 * (1 - distance / 170), 1.1)
        camera.blast(1 - distance / 170)
      }
    }
    if (feel && event.type === 'area' && (event.blast === 'cataclysm' || event.blast === 'overdrive')) {
      const distance = length(minus(event.point, arena.movement.position))
      const reach = event.radius * 2.5
      if (distance < reach) camera.shake((event.blast === 'overdrive' ? 0.5 : 0.25 + event.radius * 0.02) * (1 - distance / reach))
    }
    if (event.type === 'parry') {
      if (sameLife(event.attacker, event.attackerRevision)) {
        if (event.attacker === arena.id) ownView.parried()
        else opponents.parried(event.attacker)
      }
    }
    const accent = event.type === 'hit' ? pilots[connection?.operators.find(actor => actor.id === owner)?.seat ?? 0]?.color : undefined
    // Hits belong to the attacker in the event stream, but the victim wears the ripple.
    if (event.type === 'hit') {
      if (phase !== 'predicted' && event.target !== arena.id && sameLife(event.target, event.targetRevision)) {
        const victim = connection?.operators.find(actor => actor.id === event.target)
        opponents.event(event.target, event, tick, accent, victim?.aim.yaw)
      }
      if (phase !== 'predicted' && event.target === arena.id && sameLife(arena.id, event.targetRevision)) {
        const duration = event.killed ? 0.14 : event.melee ? event.heavy ? 0.1 : 0.06 : 0.035
        const strength = clamp((event.strength ?? event.amount) / (event.heavy ? 100 : 75), 0.65, 1)
        ownView.hurt(duration, strength, event.point, accent, event.headshot, event.direction && { direction: event.direction, yaw: input.yaw })
      }
    } else if (phase === 'remote') fired = opponents.event(owner, event, tick) ?? false
    const contact = phase === 'predicted' ? undefined : contactFor(event)
    if (contact) {
      const hold = (id: string, pose: ContactPose) => {
        if (id === arena.id) ownView.holdContact(contact.duration, pose)
        else {
          opponents.holdContact(id, contact.duration, pose)
          effects.holdContact(id, contact.duration, pose)
        }
      }
      if (!connection || sameLife(owner, revision)) hold(owner, contact.pose)
      const localVictim = contact.target === arena.id && sameLife(arena.id, contact.targetRevision)
      if (contact.target && sameLife(contact.target, contact.targetRevision)) {
        hold(contact.target, event.type === 'hit' && !event.melee && event.delivery === 'weapon' && !event.killed ? 'current' : 'reaction')
      }
      if ((own && sameLife(owner, revision) || localVictim)
        && input.locked && !spectating && !input.aiming) {
        camera.confirmImpact(impactFeedback.camera[contact.kind] * (localVictim ? 0.65 : 1), contact.duration,
          'direction' in event ? event.direction : event.type === 'impact' ? event.deflection?.direction : undefined)
      }
    }
    const shotOrigin = event.type === 'shot'
      ? own && sourceIsSelf ? ownView.shotOrigin(new Vector3())
        : phase === 'remote' ? opponents.shotOrigin(event.source, new Vector3()) : undefined
      : undefined
    if (event.type === 'shot' && fired) {
      const view = own ? ownView : opponents.pilot(owner)
      const direction = unit(minus(event.to, event.from))
      const breech = view?.casingOrigin(new Vector3()) ?? plus(event.from, scale(direction, -0.4))
      toys.eject(event.weapon, breech, direction, own ? arena.movement.velocity : actor?.velocity)
    }
    effects.event(event, phase, shotOrigin, tick)
    if (phase !== 'predicted') {
      const involved = own && sourceIsSelf || 'target' in event && event.target === arena.id
        || event.type === 'parry' && event.attacker === arena.id
      anime.event(event, { involved, reduced: false })
    }
    if (own) hud.event(event, input.facing(), now, reducedMotion.matches)
    audio.event(event, spectating?.position ?? (event.type === 'ability' && event.ability === 'goose' ? camera.view.position : arena.movement.position),
      spectating ? facingOf(spectating.aim.yaw) : input.facing(), phase, owner)
    if (own && phase !== 'predicted' && event.type === 'hit') audio.queueConfirmation(event)
    return true
  }

  const groundAt = (position: Vec3) => groundPosition(arena.world.terrain, position, 3.4)

  function switchArena(next: Pilot) {
    arena = next
    const online = Boolean(connection && !connection.isSolo)
    input.clear()
    input.yaw = next.look.aim.yaw
    input.pitch = next.look.aim.pitch
    opponents.update([], next.world.tick, camera.view.quaternion, 0, groundAt)
    field.update([], [], [], 0, 0, camera.view.quaternion)
    watching = entered = false
    rosterSignature = ''
    element('final-intro').hidden = true
    priorStatus = undefined
    round = 0
    deathKiller = undefined
    spectating = followed = undefined
    previous.copy(next.movement.position)
    current.copy(previous)
    clock.reset()
    skipElapsed = true
    rangeWorld.events.length = 0
    ownView.resetPose()
    camera.clearImpact()
    camera.clearChase()
    effects.setArena(next, next === range)
    abilityView.clear()
    explosions.clear()
    anime.clear()
    orbital.clear()
    singularities.clear()
    field.clearWake()
    toys.clear()
    lastEmoteAt = -Infinity
    relayedEmote = false
    audio.stopJet()
    fractures?.clearCues()
    hud.setArena(next, Boolean(connection))
    showDeathStatus(arena, false)
    element('game').dataset.mode = connection ? 'ffa' : practice ? 'practice' : 'menu'
    menu.session(online ? 'lobby' : connection || practice ? 'pause' : 'home', true)
    element('room-tools').hidden = !online
    element('round-lobby').hidden = ready.hidden = !online
    element('invite-field').hidden = true
    invite.textContent = 'Invite'
    join.hidden = practiceButton.hidden = Boolean(connection) || practice
    element('practice-settings').hidden = !practice
    element('dev-restart').hidden = online
    text(element('dev-restart'), practice ? 'Restart practice' : connection ? 'Restart match' : 'Start solo')
    text(leave, online ? 'Leave' : 'Return to menu')
    element('pilot-tuning').hidden = !practice
    restart.hidden = !connection?.isSolo && !practice
    leave.hidden = !connection && !practice
    netStatus.hidden = !online
    text(playLabel, connection || practice ? 'Resume' : 'Solo')
    play.hidden = online
    play.disabled = join.disabled = practiceButton.disabled = false
  }

  function syncLobby(state: FfaState, players: OperatorState[]) {
    const solo = Boolean(connection?.isSolo)
    const finished = state.status === 'finished'
    const final = state.status === 'final'
    const waiting = state.status === 'lobby'
    const counting = state.status === 'countdown'
    const hasVoted = state.ready.includes(arena.id)
    const result = state.result
    const label = (id: string | null) => id === arena.id ? 'You' : id && playerLabel(id)
    const roster = element('lobby-roster')
    element('round-lobby').hidden = !(finished || waiting || counting)
    roster.hidden = solo && !finished
    ready.hidden = solo || !(waiting || finished)
    play.hidden = waiting || finished
    menu.session(finished ? 'results' : !solo && (waiting || counting) ? 'lobby' : 'pause')
    text(restart, finished ? 'Replay' : 'Restart')
    text(element('lobby-status'), counting ? `Round begins in ${Math.ceil(state.remaining)}`
      : finished ? result?.winner ? `${label(result.winner) ?? result.winner} ${result.winner === arena.id ? 'win' : 'wins'} · ${finals[result.final ?? 'sumo'].name}` : 'Round complete'
        : '')
    text(playLabel, solo || entered ? 'Resume' : 'Enter match')
    text(ready, finished ? hasVoted ? 'Cancel rematch vote' : 'Vote rematch' : hasVoted ? 'Cancel ready' : 'Ready')
    if (roster.hidden || state.status === 'live' || final) return
    const signature = players.map(player => player.id).join(',') + '/' + state.ready.join(',') + '/' + JSON.stringify(result?.placement) + '/' + state.status
    if (signature === rosterSignature) return
    rosterSignature = signature
    roster.replaceChildren(...(finished ? result?.placement ?? [] : players).map((rank, index) => {
      const row = document.createElement('li')
      const label = document.createElement('strong')
      const value = document.createElement('span')
      label.textContent = (finished ? `${index + 1}. ` : '') + (playerLabel(rank.id) ?? pilotName(rank.seat, rank.id, arena.id))
      value.textContent = 'score' in rank ? `${result?.final === 'lastStand' ? lifeCount(rank.score) : `${rank.score} pts`} · ${rank.patches} patches (${rank.peakPatches} peak) · ${rank.stolen} stolen · ${rank.spilled} spilled`
        : state.ready.includes(rank.id) ? 'Ready' : 'Not ready'
      row.append(label, value)
      return row
    }))
  }

  /** Tells the local pilot what it collected or spilled, and when a bounty goes up. */
  function progressNotice(event: ProgressEvent) {
    if (event.type === 'objective') return (event.owner ? (event.owner === arena.id ? 'You' : playerLabel(event.owner) ?? 'A pilot') + ' ' : '') + event.message
    if (event.type === 'bounty') return 'Bounty posted'
    if (event.type === 'fieldEvent') return event.name + (event.warning ? ` in ${Math.round(event.seconds ?? 5)} seconds` : ' is live')
    if (event.type === 'spill') return pilotPatches[event.patch].name + ' patch knocked out'
    if (event.type === 'steal') return 'Stole ' + patchSummary(event.patch, false, arena.rig.id)
    if (event.type === 'prismBreak') return event.owner === arena.id ? powers[event.power].name + ' · Press T'
      : (playerLabel(event.owner) ?? 'A pilot') + ' holds ' + powers[event.power].name
    if (event.type !== 'pickup') return
    switch (event.kind) {
      case 'patch': return patchSummary(event.patch, event.down, arena.rig.id)
      case 'allPatch': return allPatch.name + ' patch · ' + allPatch.describe
      case 'health': return 'Health restored'
      case 'armor': return 'Armor +' + event.amount
      case 'ammo': return 'Ammo collected'
      case 'weapon': return pilotWeapons[event.weapon].name + ' acquired'
      case 'ability': return pilotAbilities[event.ability].name + ' equipped'
      case 'relic': return arena.rig.id === 'seraph' ? undefined : 'Seraph ' + event.relic + ' · ' + (arena.rig.relics?.length ?? 0) + '/3'
      case 'rig': return pilotRigs[event.rig].name + ' rig · ' + pilotRigs[event.rig].description
    }
  }

  function receive(snapshot: PresentedMatch, snapped: boolean) {
    if (snapped) {
      previous.copy(arena.movement.position)
    } else previous.add(arena.movement.position).sub(current)
    current.copy(arena.movement.position)
    const state = snapshot.ffa
    if (priorStatus !== state.status && state.status === 'final') {
      input.clear()
      input.yaw = arena.look.aim.yaw
      input.pitch = arena.look.aim.pitch
    }
    if (round !== state.round) {
      round = state.round
      chart?.reset()
      followed = undefined
      input.yaw = arena.look.aim.yaw
      input.pitch = arena.look.aim.pitch
      ownView.resetPose()
      camera.clearImpact()
      camera.clearChase()
      abilityView.clear()
      explosions.clear()
      anime.clear()
      orbital.clear()
      singularities.clear()
      field.clearWake()
      toys.clear()
      lastEmoteAt = -Infinity
      relayedEmote = false
      audio.stopJet()
      fractures?.clearCues()
      field.update([], [], [], 0, 0, camera.view.quaternion)
      field.deliveries([], 0, 0, 0)
    }
    hud.score(state.result?.placement ?? (state.status === 'final' ? state.final?.ranking ?? [] : state.ranking), arena.id, state.final?.id === 'lastStand')
    hud.match(state, snapshot.operators)
    if (debug.checked && state.bots) botTable(state.bots)
    deathKiller = arena.life.killer === 'fall' ? 'Fall' : arena.life.killer === 'ring-out' ? 'Ring-out' : arena.life.killer === 'splat' ? 'Splat' : arena.life.killer === arena.id ? 'Self damage'
      : arena.life.killer ? playerLabel(arena.life.killer) ?? 'Opponent' : undefined
    for (const { collector, revision } of snapshot.pickupCues ?? []) {
      if (sameLife(collector, revision)) (collector === arena.id ? ownView : opponents.pilot(collector))?.pickup()
    }
    for (const event of snapshot.progression) {
      if (event.type === 'supplyArrival' || event.type === 'supplyBreak') {
        const landed = event.type === 'supplyArrival'
        presentExplosion({ kind: landed ? 'capsuleLand' : 'capsuleBreak',
          point: landed ? event.position : plus(event.position, vec(0, 0.56)) }, `${snapshot.tick}/supply`)
      }
      const listener = spectating?.position ?? arena.movement.position
      if (event.type === 'pickup' && event.kind === 'rig') {
        const target = new Vector3()
        field.collectRig(event.rig, event.position, ownView.currentRig, () => ownView.rigMountPosition(target))
        ownView.prepareRigPickup(event.rig)
      }
      if (event.type === 'legendary') {
        hud.announceLegendary(event.owner === arena.id ? 'You' : playerLabel(event.owner) ?? 'A pilot', event.owner === arena.id)
        explosions.flash(event.position, 0xffcf48, 7, 32)
        if (event.owner === arena.id) ownView.prepareRigPickup('seraph')
      }
      if (event.type === 'prismArrival') {
        orbital.arrive(event.position)
        audio.prismArrival(event.position, listener, input.facing())
      }
      if (event.type === 'prismBreak') {
        orbital.shatter(event.position)
        explosions.flash(event.position, 0xffffff, 4, 18)
        audio.prismBreak(event.position, listener, input.facing(), event.owner === arena.id)
      }
      audio.progression(event, listener, input.facing())
      const notice = progressNotice(event)
      if (notice) hud.showNotice(notice, performance.now())
    }
    renderFinalIntro(state, snapshot.operators, arena.id)
    renderFeed(state.status === 'live' || state.status === 'final' ? snapshot.feed ?? [] : [], arena.id, playerLabel)
    if (state.status !== priorStatus) renderAwards(snapshot.awards ?? [], playerLabel)
    syncLobby(state, snapshot.operators)
    if (priorStatus !== state.status && state.status === 'finished') {
      const placement = state.result?.placement ?? []
      const place = placement.findIndex(rank => rank.id === arena.id)
      const mine = placement[place]
      if (mine) {
        saveLastMatch({ place: place + 1, pilots: placement.length, patches: mine.patches, kills: mine.kills, deaths: mine.deaths, at: Date.now() })
        showLastMatch()
      }
      pause.hidden = capture || Boolean(review)
      if (input.locked) document.exitPointerLock()
      hud.showScore(false)
      const action = connection?.isSolo ? restart : ready
      action.focus()
    }
    priorStatus = state.status
  }

  const handlers: Parameters<typeof MatchConnection.solo>[0] = {
    ready(next) {
      switchArena(next)
      if (connection && !connection.isSolo) ready.focus()
    },
    snapshot: receive,
    event(event, phase, owner, tick, revision) {
      const played = handleEvent(event, capture ? captureNow : performance.now(), phase, owner, tick, revision)
      if (played && capture && (phase !== 'predicted' || event.type === 'ability' || event.type === 'melee'
        || event.type === 'dash' || event.type === 'maneuver' || event.type === 'tether')) captureEvents.push(event)
    },
    closed() { exit(true) },
    wrongMap(id) {
      // Rebuild the page on the room's map and rejoin the same room.
      const url = new URL(location.href)
      url.searchParams.set('map', id)
      if (connection?.code) url.searchParams.set('ffa', connection.code)
      location.replace(url)
    },
    profiles() { rosterSignature = '' },
    emote({ id, emote }) {
      if (emote === 'stop') {
        opponents.pilot(id)?.stopActing()
        return
      }
      const actor = connection?.operators.find(actor => actor.id === id)
      if (!actor) return
      opponents.emote(id, emote)
      audio.toyCue(emote, actor.position, camera.view.position, input.facing())
    },
  }

  function restartSolo(configure?: Parameters<MatchConnection['restart']>[1]) {
    if (!connection?.isSolo) return
    void lock()
    options = readOptions()
    updateSettings()
    message.hidden = true
    clock.reset()
    input.clear()
    connection.restart(options, configure)
  }

  function exit(disconnected: boolean) {
    const prior = connection
    connection = undefined
    practice = false
    options = undefined
    if (!disconnected) void prior?.leave()
    if (input.locked) document.exitPointerLock()
    switchArena(range)
    resetJoin()
    message.hidden = !disconnected
    message.textContent = 'Lost connection to the match.'
    element('open-play').focus()
  }

  function resetJoin() { text(joinLabel, pilotInvite ? 'Join multiplayer invite' : 'Multiplayer') }

  play.onclick = () => {
    if (joiningRoom) return
    if (connection || practice) {
      void lock()
      return
    }
    connection = MatchConnection.solo(handlers, map)
    restartSolo()
  }
  practiceButton.onclick = () => {
    practice = true
    resetRange()
    switchArena(range)
    void lock()
  }
  function practiceEvent(event: FieldEventId) {
    if (joiningRoom || connection && !connection.isSolo) return
    practice = false
    if (!connection?.isSolo) connection = MatchConnection.solo(handlers, map)
    restartSolo(match => { triggerFieldEvent(match, event) })
  }
  element<HTMLButtonElement>('practice-meteor').onclick = () => practiceEvent('meteorShower')
  element<HTMLButtonElement>('practice-bell').onclick = () => practiceEvent('heavensBell')
  element<HTMLButtonElement>('practice-fog').onclick = () => practiceEvent('fogBank')
  element<HTMLButtonElement>('practice-meteor').hidden = !map.meteorSites?.length
  element('refill-practice-vitals').onclick = () => {
    if (!practice) return
    refillPracticeVitals(range)
    hud.update()
  }
  element('refill-practice-loadout').onclick = applyPracticeLoadout
  const resetRange = () => {
    resetPractice(range, practiceChoice())
    placeServices(rangeWorld)
    input.clear()
    input.yaw = range.look.aim.yaw
    input.pitch = range.look.aim.pitch
    current.copy(range.movement.position)
    previous.copy(current)
    clock.reset()
    skipElapsed = true
    camera.clearChase()
    abilityView.clear()
    explosions.clear()
    anime.clear()
    orbital.clear()
    singularities.clear()
    field.clearWake()
    toys.clear()
    lastEmoteAt = -Infinity
    relayedEmote = false
    audio.stopJet()
    for (const { event, tick, owner, revision } of rangeWorld.events.splice(0)) handleEvent(event, performance.now(), undefined, owner, tick, revision)
    keepRangePrism()
    hud.update()
  }
  reset.onclick = resetRange
  const practiceDrill = element<HTMLSelectElement>('practice-drill')
  const excursions = map.practice.excursions ?? {}
  for (const label of Object.keys(excursions)) practiceDrill.add(new Option(label, label))
  practiceDrill.onchange = () => {
    const { starts } = map.practice
    const drill = practiceDrill.value
    const seat = excursions[drill] ?? starts[drill as keyof typeof starts]
    if (!seat) return
    const { spawn, yaw } = seat
    range.spawn.position = spawn
    range.spawn.yaw = yaw
    if (practice) resetRange()
  }
  const practiceSparring = element<HTMLSelectElement>('practice-sparring')
  practiceSparring.onchange = () => {
    range.world.entities.get('range', practiceMotor)!.practiceBehavior = practiceSparring.value === 'sparring' ? 'sparring' : 'static'
    if (practice) resetRange()
  }
  restart.onclick = element('dev-restart').onclick = () => {
    if (practice) {
      resetRange()
      menu.session('pause', true)
      void lock()
    } else if (connection) restartSolo()
    else play.click()
  }
  element('new-seed').onclick = () => { seed.value = newSeed(); updateSettings() }
  for (const control of [seed, botCount, botMelee, difficulty, speed, debug]) control.onchange = updateSettings
  ready.onclick = () => { if (connection?.ffa) connection.ready(!connection.ffa.ready.includes(arena.id)) }
  leave.onclick = () => exit(false)

  join.onclick = async () => {
    joiningRoom = true
    play.disabled = join.disabled = practiceButton.disabled = true
    text(joinLabel, 'Connecting…')
    message.hidden = true
    try {
      const endpoint = serverEndpoint()
      let joining: MatchConnection | undefined
      joining = await MatchConnection.connect(endpoint, pilotInvite, {
        ...handlers, closed() { if (connection === joining) handlers.closed() },
      }, map, appearance)
      connection = joining
    } catch {
      message.hidden = false
      message.textContent = pilotInvite ? 'Could not join this room.' : 'Could not connect to the game server.'
      play.disabled = join.disabled = practiceButton.disabled = false
      resetJoin()
    } finally {
      joiningRoom = false
    }
  }

  invite.onclick = async () => {
    if (!connection) return
    const url = new URL(location.href)
    url.searchParams.set('ffa', connection.code)
    url.searchParams.set('map', map.id)
    await copyInvite(url, invite)
  }

  function slider(id: string, update: (value: number) => string) {
    const control = element<HTMLInputElement>(id)
    control.oninput = () => text(element(id + '-value'), update(control.valueAsNumber))
  }
  slider('sensitivity', value => { input.sensitivity = value; return value.toFixed(1) + '×' })
  slider('fov', value => { camera.fov = value; return value + '°' })
  slider('volume', value => { audio.setVolume(value / 100); return value + '%' })
  const castSettingsKey = 'bedlock-casting'
  try {
    const saved = JSON.parse(localStorage.getItem(castSettingsKey) ?? '{}')
    input.restoreBindings(saved.parry, saved.dash, saved.grapple)
  } catch { /* Use defaults when settings cannot be read. */ }
  function saveCasting() {
    try {
      localStorage.setItem(castSettingsKey, JSON.stringify({
        parry: input.parryCode, dash: input.dashCode, grapple: input.grappleCode,
      }))
    } catch { /* The bindings still apply to this session. */ }
  }
  for (const [action, control, hint] of [
    ['parryCode', 'bind-parry', 'parry-key'], ['dashCode', 'bind-dash', 'dash-key'], ['grappleCode', 'bind-grapple', 'grapple-key'],
  ] as const) {
    const button = element<HTMLButtonElement>(control)
    const update = (code: string | undefined) => {
      const label = code?.slice(3) ?? 'Unbound'
      const dashHint = code ? label : 'Shift tap'
      text(button, label)
      text(element(hint), action === 'dashCode' ? dashHint : label)
      if (action === 'parryCode' && code) hud.parryKey = label
      if (action === 'grappleCode') {
        hud.grappleKey = label
        grappleMarker.querySelector('kbd')!.textContent = label
      }
    }
    update(input[action])
    button.onclick = () => {
      text(button, action === 'dashCode' ? 'Letter / Esc unbind' : 'Press unused letter')
      input.bind(action, code => { update(code); saveCasting() })
    }
  }
  for (const [id, value] of [
    ['pilot-gravity', pilotMovement.gravity], ['pilot-thrust', pilotMovement.rocket.acceleration],
  ] as const) {
    const control = element<HTMLInputElement>(id)
    control.defaultValue = control.value = String(value)
  }
  slider('pilot-gravity', value => {
    rangeTuning.gravity = value
    rangeTuning.jumpHeight = pilotMovement.jumpHeight
    return `${value} m/s²`
  })
  slider('pilot-thrust', value => {
    rangeTuning.rocket.acceleration = value
    return `${value} m/s²`
  })

  const tuning = ['pilot-gravity', 'pilot-thrust'].map(id => element<HTMLInputElement>(id))
  const playerSliders = ['sensitivity', 'fov', 'volume'].map(id => element<HTMLInputElement>(id))
  const applySliders = (sliders: HTMLInputElement[]) => {
    for (const control of sliders) control.dispatchEvent(new Event('input'))
  }
  persistControls('bedlock-player-settings', playerSliders, () => applySliders(playerSliders))

  // Practice overrides are session-only; each load starts from shared content defaults.
  applySliders(tuning)
  const devPreferences = persistControls('bedlock-developer-settings-v2', [telemetry, routes], () => {
    applySliders(tuning)
    syncDebug()
  })
  telemetry.onchange = routes.onchange = syncDebug

  syncPracticeLoadout()
  const practicePreferences = persistControls('bedlock-practice-loadout', [
    practiceDrill, practiceSparring, practiceWeapon, practiceAbility, practiceHealth, practicePatch, practiceStacks,
  ], () => {
    practiceDrill.dispatchEvent(new Event('change'))
    practiceSparring.dispatchEvent(new Event('change'))
    applyPracticeLoadout()
    if (practice) hud.update()
  })

  element('dev-defaults').onclick = () => {
    seed.value = newSeed()
    botCount.value = botCount.defaultValue
    difficulty.value = 'Normal'
    botMelee.value = 'mixed'
    speed.value = '1'
    debug.checked = false
    updateSettings()
    for (const control of tuning) control.value = control.defaultValue
    devPreferences.reset()
    practicePreferences.reset()
    if (practice) element<HTMLButtonElement>('reset-build').click()
  }

  const resize = () => {
    camera.view.aspect = canvas.clientWidth / canvas.clientHeight
    camera.view.updateProjectionMatrix()
    menuCamera.aspect = camera.view.aspect
    menuCamera.updateProjectionMatrix()
    stage.resize(canvas.clientWidth, canvas.clientHeight)
  }
  window.addEventListener('resize', resize)
  resize()
  // The front menu can open while the arena assets are loading.
  const initialPage = menu.current.page
  switchArena(range)
  if (initialPage === 'play' || initialPage === 'spies') menu.open('play')
  if (initialPage === 'spies') menu.open('spies')
  resetJoin()
  if (review) {
    connection = MatchConnection.solo(handlers, map)
    connection.restart({ ...readOptions(), bots: 1 })
    input.yaw = review.yaw
  }

  let last = performance.now()
  let lastHud = last
  let lastMenuRender = -Infinity
  let reviewFramed = false
  let simulationMs = 0
  let presentationMs = 0
  let renderMs = 0
  let capturedMatch: Match | undefined
  function draw(now: number, shot?: CaptureFrame) {
    // Leave time for menu input when the island preview is expensive to render.
    const menuPreview = !connection && !practice && !review && !shot?.eye
    if (menuPreview && map.id === 'paradiso' && !capture) {
      if (now - lastMenuRender < 100) return
      lastMenuRender = now
    }
    hud.frame(now)
    const drawStart = benchmark ? performance.now() : 0
    benchmark?.beginFrame()
    if (capture) captureNow = now
    const elapsed = skipElapsed ? 0 : Math.min(0.15, Math.max(0, (now - last) / 1000))
    skipElapsed = false
    last = now
    connection?.advanceView(now)
    const state = connection?.ffa
    const live = state?.status === 'live'
    const final = state?.status === 'final'
    const dead = isDead(arena.vitals)
    const engaged = input.locked || capture
    const simStart = capture || benchmark ? performance.now() : 0
    interruptEmote = input.interruptEmote
    let edge = true
    const simulate = connection?.isSolo ? Boolean((live || final || state?.status === 'finalIntro') && (engaged || dead))
      : Boolean(connection?.arena || practice && (input.locked || dead || Boolean(benchmark && capture)))
    const blend = simulate && !review ? clock.advance(elapsed, () => {
      const tickStart = benchmark?.beginTick() ?? 0
      previous.copy(current)
      const warps = arena.abilities.warps
      updateCastContext()
      const recorded = shot?.input
      const command = recorded ? { ...recorded,
        combat: edge ? recorded.combat
          : { ...recorded.combat, interactPressed: false, deployPressed: false, meleePressed: false,
            parryPressed: false, dashPressed: false, grapplePressed: false,
            reload: false, cycleWeapon: false, dropWeapon: false, selectSlot: undefined },
        movement: edge ? recorded.movement : { ...recorded.movement, jump: false, boostPressed: false },
      } : { movement: input.sample(), combat: input.sampleCombat(), aim: input.sampleAim() }
      interruptEmote ||= Boolean(command.movement.wish.x || command.movement.wish.z || command.movement.jump
        || command.movement.boost || command.movement.crouch || command.aim.ads || command.combat.fire || command.combat.melee
        || command.combat.reload || command.combat.dashPressed || command.combat.deployPressed || command.combat.parryPressed
        || command.combat.grappleHeld || command.combat.strikePressed || command.combat.cycleWeapon
        || command.combat.dropWeapon || command.combat.selectSlot !== undefined)
      if (!recorded && !command.combat.fire && shouldTopOff(arena)) command.combat.reload = true
      edge = false
      if (connection) connection.step(command, engaged && !watching)
      else {
        stepPilot(arena, command)
        if (practice && arena === range) {
          advanceHospital(rangeWorld)
          const visit = command.combat.interactPressed && visitService(range)
          if (visit) hud.showNotice('Surgeon · ' + visit.amount + ' ' + pilotPatches[visit.patch].name, now)
          keepRangePrism()
          touchRangeRigs()
        }
      }
      current.copy(arena.movement.position)
      if (arena.abilities.warps !== warps || length(minus(current, previous)) > 2) previous.copy(current)
      for (const { event, tick, owner, revision } of rangeWorld.events.splice(0)) handleEvent(event, now, undefined, owner, tick, revision)
      benchmark?.endTick(tickStart)
    }, connection?.speed) : 1
    connection?.flushSolo()
    audio.flushConfirmation()
    if (capture || benchmark) simulationMs = performance.now() - simStart
    const load = arena.world.salvage?.pose
    syncRings(ragdollWorld.world, map.finals?.lastStand, connection?.ffa?.final?.collapse?.fallen)
    ragdollWorld.step(elapsed, arena.world.fractures, load)
    const remote = connection?.remoteOperators() ?? []
    rendered.lerpVectors(previous, current, blend)
    connection?.applyCorrection(rendered, elapsed)
    const candidates = ((watching || eliminated()) && (live || final)) ? availableSpectators() : []
    const target = candidates.find(player => player.id === followed) ?? candidates[0]
    followed = target?.id
    spectating = target && (remote.find(player => player.id === target.id && player.health > 0) ?? target)
    const weapon = activeWeapon(arena)
    const drone = droneOf(arena)
    const canChase = !spectating && !review && !shot?.eye && !isDead(arena.vitals)
    const flying = canChase && drone?.phase === 'deployed' && drone.ability === 'goose'
    if (!canChase) camera.clearChase()
    const aftermath = canChase && !flying && camera.gooseAftermath(arena, elapsed,
      drone?.phase === 'recalling' && drone.ability === 'goose', false)
    const glance = !spectating && !flying && !aftermath
      ? lookBack.update(rendered, arena.movement.velocity, remote, elapsed) : undefined
    const aim = flying || aftermath ? directionOf(input.yaw, input.pitch)
      : camera.update(rendered, arena, input, elapsed, weapon, glance, nearestRival(rendered, remote))
    // Match screen-space mouse travel at the reticle throughout the zoom transition.
    const lens = Math.min(camera.fov, camera.view.fov)
    input.zoomSensitivity = canChase && !flying && !aftermath && arena.look.aimRig.ads > 0.001
      ? Math.tan(lens * Math.PI / 360) / Math.tan(camera.fov * Math.PI / 360) : 1
    if (spectating) camera.spectate(spectating, arena, elapsed)
    else if (flying) {
      const { cruiseSpeed, topSpeed } = pilotAbilities.goose
      const boost = clamp((length(drone.motion.velocity) - cruiseSpeed) / (topSpeed - cruiseSpeed), 0, 1)
      camera.chase(drone.pose.position, aim, arena, elapsed, boost, false)
    }
    if (shot?.eye && shot.focus) {
      camera.view.position.copy(shot.eye)
      camera.view.lookAt(shot.focus.x, shot.focus.y, shot.focus.z)
    }
    let viewElapsed = elapsed
    if (!connection && !practice && !review) menuStage.update(elapsed)
    if (review) {
      viewElapsed = reviewFramed ? 0 : 1
      reviewFramed = true
      review.frame(camera.view)
      rendered.fromArray(review.pilot)
    }
    element('game').classList.toggle('wide-shot', Boolean(shot?.eye))
    const local = pilotView(arena)
    local.position = rendered
    const alive = local.health > 0
    const anchor = engaged && alive && !spectating && !review && !shot?.eye && !flying && !aftermath
      ? tetherAnchor(arena, input.sampleAim()) : undefined
    grappleMarker.hidden = true
    if (anchor && hasClearPath(arena.world.terrain, camera.view.position, anchor)) {
      camera.view.updateMatrixWorld()
      const projected = grappleProjection.copy(anchor).project(camera.view)
      if (projected.z >= -1 && projected.z <= 1 && Math.abs(projected.x) < 0.96 && Math.abs(projected.y) < 0.94) {
        grappleMarker.style.left = (projected.x + 1) * 50 + '%'
        grappleMarker.style.top = (1 - projected.y) * 50 + '%'
        grappleMarker.hidden = false
      }
    }
    if (interruptEmote || !alive || !input.locked) stopRelayedEmote()
    const viewTick = connection?.presentationTick ?? arena.world.tick
    const ranged = practice && !connection
    const bill = ranged ? hospitalState(rangeWorld) : connection?.ffa?.hospital
    const patient = bill?.target
    const mine = patient === arena.id
    ownView.setAppearance(mine ? hospitalGown(appearance) : appearance)
    ownView.update({ ...local, seat: connection?.operators.find(actor => actor.id === arena.id)?.seat, patches: arena.patches }, arena.world.tick, viewElapsed, groundAt, {
      yaw: input.yaw, direction: aim, interrupt: interruptEmote, aiming: input.aiming && !flying && !aftermath, grounded: review?.grounded,
      sights: spectating || review || shot?.eye || flying || aftermath ? undefined : { camera: camera.view, ads: arena.look.aimRig.ads },
    })
    const ragdollPosition = ownView.ragdollPosition
    if (ragdollPosition && !spectating && !review && !shot?.eye) camera.spectate(local, arena, elapsed, ragdollPosition)
    salvage?.update(load, now * 0.001)
    if (load && load.phase !== salvagePhase && engaged) audio.salvage(load.position, camera.view.position, input.facing(), load.phase === 'docked')
    salvagePhase = load?.phase
    fractures?.update(arena.world.fractures, arena.world.tick, now * 0.001, (part, index, state) => {
      audio.fracture(part.bounds, camera.view.position, input.facing(), state.fallen)
      if (state.fallen) {
        presentExplosion({ kind: part.reach.y < 1.2 ? 'collapse' : 'baffle', point: part.bounds },
          `${state.collapseAt}/fracture/${index}`)
      }
    })
    opponents.update(remote, viewTick, camera.view.quaternion, viewElapsed, groundAt, patient)
    showHospital?.(bill, viewTick, camera.view, elapsed, mine ? rendered : remote.find(p => p.id === patient)?.position,
      patient && playerLabel(patient) || 'Patient', mine, engaged, at => audio.ambulance(at, camera.view.position, input.facing()))
    wakes.update([local, ...remote], arena.id, camera.view.position)
    stage.water?.update(local, remote, now * .001)
    abilityView.update(arena, local, remote, elapsed, viewTick, input.locked && !spectating && !review && !shot?.eye ? camera.view : undefined, connection?.fieldProjectiles())
    milestones.update(elapsed)
    effects.update(elapsed, camera.view.quaternion, blend)
    explosions.update(elapsed, camera.view)
    toys.update(elapsed, camera.view.quaternion,
      (point, heading, range) => stageSurface(arena.world.terrain, point, heading, range, false) ?? undefined,
      point => audio.toyCue('clink', point, camera.view.position, input.facing()))
    const holes = connection?.holes ?? (ranged ? rangeWorld.holes : [])
    if (!sameHoles(shownHoles, holes)) {
      shownHoles = holes.map(hole => ({ ...hole }))
      setHoles(shownHoles)
    }
    ragdollWorld.carve(map.solids, shownHoles)
    const presented = connection?.operators ?? []
    const held = ranged ? rangeWorld.entities.get(range.id, barrage) : undefined
    const self = presented.find(actor => actor.id === arena.id)
    const charges = (held?.charges ?? self?.barrage) ?? 0
    const power = held?.power ?? self?.power
    showSurgeon?.(camera.view, rendered, !bill && (ranged || connection?.ffa?.status === 'live'),
      ranged ? Boolean(rangeWorld.entities.get(range.id, treatment)) : Boolean(self?.treated), engaged && alive, elapsed)
    showObjectives(connection?.ffa?.objectives, camera.view, arena.id, rendered, remote, playerLabel, engaged)
    showBell(arena.world, camera.view, rendered, engaged, (point, fall) => {
      audio.gong(camera.view.position, input.facing(), fall)
      if (reducedMotion.matches) return
      if (engaged && !review) {
        anime.resonance(point, fall)
        camera.shake(fall ? 0.85 : 1.45, fall ? 0.55 : 0.85)
        camera.blast(fall ? 0.7 : 1)
      }
      explosions.flash(point, fall ? 0x8ffaff : 0xffde82, 20, 160)
      sparkles.burst(point, { count: 520, radius: 4, speed: [22, 95], hue: 'rainbow',
        size: [0.45, 1.6], life: [0.7, 2.2], gravity: 3, drag: 1.2 })
      sparkles.burst(rendered, { count: 110, radius: 1.6, speed: [7, 30], hue: fall ? 0.52 : 0.12,
        size: [0.16, 0.5], life: [0.3, 0.85], gravity: 0, drag: 1.8, shape: 'ring' })
    })
    singularities.update(arena.world, elapsed, camera.view)
    const holders = [...(charges && alive ? [rendered] : []),
      ...remote.filter(actor => actor.barrage && actor.health > 0).map(actor => actor.position)]
    const aiming = charges > 0 && alive && engaged && !spectating && !review && !shot?.eye
    orbital.update({ prism: ranged ? prismState(rangeWorld) : connection?.ffa?.prism,
      strikes: ranged ? strikeStates(rangeWorld) : connection?.ffa?.strikes ?? [], holes: shownHoles, holders,
      preview: aiming && power === 'orbital' ? strikeTarget(arena) : undefined }, elapsed, camera.view)
    stage.meteorTint(meteors.update(connection?.ffa?.meteor, viewTick, elapsed, camera.view))
    stage.fieldFog(connection?.ffa?.fog, viewTick)
    finalView.update(connection?.ffa?.final, connection?.ffa?.status === 'final', arena.id)
    finalView.percents(remote)
    sparkles.resize(canvas.clientHeight, camera.view.fov)
    speedLines.update(!spectating && !review && !flying && !aftermath ? camera.speedFeel : 0, elapsed, camera.view, arena.movement.velocity)
    sparkles.update(elapsed)
    anime.update(elapsed, camera.view, [{ ...local, id: arena.id, position: rendered }, ...remote])
    hud.barrage((connection || ranged) && alive ? charges : 0, power)
    const fieldState = connection?.ffa
    field.deliveries(fieldState?.deliveries ?? [], now,
      review || connection?.isSolo && !simulate ? 0 : elapsed * (connection?.speed ?? 1), elapsed)
    camera.view.getWorldPosition(field.eye)
    field.viewHeight = 2 * Math.tan(camera.view.fov * Math.PI / 180 / 2)
    field.update(ranged ? rigStandLoot : fieldState?.pickups ?? [], fieldState?.supplies ?? [], [local, ...remote], now, elapsed, camera.view.quaternion,
      id => id === arena.id ? ownView.shotOrigin(new Vector3()) : opponents.shotOrigin(id, new Vector3()))
    if (engaged && !review) {
      const rocket = arena.movement.rocket
      audio.jet({ boosting: rocket.boosting && !spectating, fuel: rocket.fuel / arena.movement.tuning.rocket.capacity,
        alive: !dead, load: Math.min(1.4, Math.hypot(arena.movement.acceleration.x,
          arena.movement.acceleration.y + arena.movement.tuning.gravity, arena.movement.acceleration.z)
          / arena.movement.tuning.rocket.acceleration) })
      const threats = [local, ...remote].flatMap(actor => [...actor.rockets.filter(flight => flight.model !== 'bolt'),
        ...(actor.abilities?.filter(flight => flight.ability === 'dodgeball') ?? [])])
      threats.push(...connection?.fieldProjectiles().filter(flight => flight.ability === 'dodgeball') ?? [])
      audio.rocketLoops(threats, camera.view.position, input.facing())
      const { x, y, z } = arena.movement.velocity
      audio.motion(dead || spectating ? 0 : Math.hypot(x, y, z))
    } else {
      audio.motion(0)
      audio.stopJet()
      audio.rocketLoops([], camera.view.position, input.facing())
    }
    const debugVisible = Boolean(connection?.isSolo && debug.checked && input.locked)
    element('bot-debug').hidden = !debugVisible
    field.routes(debugVisible && showRoutes ? state?.bots : undefined)
    if (debugVisible) text(element('debug-match'), `Seed ${options?.seed} · ${options?.difficulty} · ${connection?.speed}×`)

    const gameplay = !review && (live || final || practice) && alive && engaged && !spectating && !shot?.eye
    hud.visible(Boolean(gameplay), flying, aftermath)
    updateCastContext()
    element('game').dataset.spectating = String(Boolean(spectating))
    element('pilot-round').hidden = !(live || final) || (!engaged && !dead) || Boolean(shot?.eye)
    showDeathStatus(arena, Boolean(live || final || practice), deathKiller)
    pause.hidden = capture || Boolean(review) || !menu.developerOpen
      && (input.locked || !element('respawn').hidden) && priorStatus !== 'finished'
    chart?.draw(Boolean(gameplay && !final && input.locked), camera.view, { id: arena.id, position: rendered }, remote, fieldState, arena.patches)
    hud.animate(now, camera.view.fov, canvas.clientHeight, arena.look.aimRig.ads, weapon)
    if (now - lastHud > 42) {
      hud.update()
      hud.nearbyPickup(fieldState?.pickups ?? [])
      if (connection && !connection.isSolo) {
        text(element('network-population'), live || final ? 'Match in progress' : `${connection.operators.length} / ${state?.capacity ?? map.seats.length} · Round ${state?.round ?? 1}`)
        netStatus.dataset.ready = String(live || final)
        text(element('network-rtt'), connection.rtt === undefined ? '' : `${connection.rtt} ms`)
      }
      lastHud = now
    }
    const renderStart = capture || benchmark ? performance.now() : 0
    unshaken.copy(camera.view.quaternion)
    if ((connection || practice) && !shot?.eye && !review) {
      explosions.shake(camera.view, input.aiming ? 0.28 : 1)
      meteors.shake(camera.view, input.aiming ? 0.35 : 1)
    }
    benchmark?.beginRender()
    stage.render(menuPreview ? menuCamera : camera.view, now * .001)
    camera.view.quaternion.copy(unshaken)
    if (capture || benchmark) {
      if (shot?.finishGpu) renderer.getContext().finish()
      renderMs = performance.now() - renderStart
      presentationMs = renderStart - (benchmark ? drawStart : simStart) - simulationMs
      benchmark?.endFrame(simulationMs, presentationMs, renderMs)
    }
  }

  if (benchmark) window.bedlockBenchmark = benchmark
  if (capture) {
    window.bedlockCapture = {
      start(setup) {
        if (connection || practice) exit(false)
        if (benchmark) lastHud = last = captureNow = 0
        capturedMatch = undefined
        if (benchmark && setup.mode === 'menu') return
        if (benchmark && setup.mode === 'practice') {
          practice = true
          switchArena(range)
          resetMovement(range.movement, setup.spawn)
          previous.copy(range.movement.position)
          current.copy(previous)
          return
        }
        connection = MatchConnection.solo(handlers, map, benchmark ? () => captureNow : undefined)
        connection.restart({ seed: setup.seed, bots: setup.bots, difficulty: 'Hard' }, match => {
          if (benchmark) capturedMatch = match
          for (const pilot of operators(match)) {
            const mark = pilot.brain ? setup.seats?.[pilot.seat - 1] : setup.spawn
            if (mark) resetMovement(pilot.movement, mark)
            if (pilot.brain) continue
            setAim(pilot, { yaw: setup.yaw, pitch: 0, ads: false, shoulder: 1 })
            setPracticeLoadout(pilot, setup.loadout ?? {})
          }
        })
        clock.reset()
        skipElapsed = false
        captureEvents.length = 0
      },
      frame(shot: CaptureFrame = {}): CaptureReport {
        if (shot.input) {
          input.yaw = shot.input.aim.yaw
          input.pitch = shot.input.aim.pitch
        }
        if (benchmark && capturedMatch && shot.fixture === 'collapse') {
          for (const part of map.failures) stressTerrain(capturedMatch, part.bounds, part.health)
        }
        if (benchmark && capturedMatch && shot.fixture === 'deaths') {
          for (const pilot of operators(capturedMatch)) {
            if (pilot.brain) environmentDamage(pilot, 'benchmark', pilot.vitals.max)
          }
        }
        draw(last + (benchmark ? shot.elapsedMs ?? 1000 / 60 : 1000 / 30), shot)
        return {
          actors: connection?.operators ?? [], fractures: arena.world.fractures ?? [],
          tick: arena.world.tick, events: captureEvents.splice(0),
          simulationMs, presentationMs, renderMs, draws: renderer.info.render.calls, triangles: renderer.info.render.triangles,
        }
      },
    }
  } else renderer.setAnimationLoop(now => draw(now))
}

start().catch(error => {
  console.error(error)
  if (['character', 'arc-shot'].includes(search.get('lookdev') ?? '')) {
    const status = document.createElement('p')
    status.className = 'character-controls'
    status.setAttribute('role', 'alert')
    status.textContent = 'Could not initialize look development. Check WebGL 2 support and reload.'
    canvas.parentElement!.append(status)
    return
  }
  playLabel.textContent = 'Unavailable'
  message.hidden = false
  message.textContent = 'Could not initialize the arena. Check WebGL 2 support and reload the game.'
})
