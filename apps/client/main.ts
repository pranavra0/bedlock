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
import { equipment, equipmentIds, isEquipment } from '../../packages/content/combat/equipment'
import { applyPilotBuild } from '../../packages/shared/combat/modifications'
import { stepPilot, createCombatWorld, spawnPilot } from '../../packages/shared/combat/world'
import { isDead, clamp } from '../../packages/shared/combat/rules'
import { pilotView } from '../../packages/shared/combat/presentation'
import { clearBufferedInput, type Pilot } from '../../packages/shared/combat/combatant'
import { groundPosition, stageSurface } from '../../packages/shared/physics/stage'
import { practiceEasyCastTargets, refillPracticeVitals, resetRange as resetPractice, setPracticeBuild, setPracticeCards, setPracticeGrappleCooldown } from '../../packages/shared/combat/practice'
import { solveCast } from '../../packages/shared/combat/casting'
import { solveGrapple } from '../../packages/shared/combat/grapple'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import RAPIER from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import { sluiceFailures } from '../../packages/content/maps/failures'
import { sluiceBounds, sluicePracticeStarts, sluiceRangeSpawn, sluiceRangeTargets, createSluiceStage } from '../../packages/content/maps/sluice'
import { pilotWeapons } from '../../packages/content/weapons/pilot'
import { pilotAbilities } from '../../packages/content/abilities/pilot'
import { facingOf } from '../../packages/shared/combat/aim'
import { activeWeapon } from '../../packages/shared/combat/pilot'
import { botDifficulties, type FfaState, type SoloOptions } from '../../packages/shared/match/ffa'
import { FixedClock } from '../../packages/shared/movement/clock'
import { dot, length, minus, plus, scale, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import { pilotMovement } from '../../packages/shared/movement/pilot'
import type { OperatorState, MatchSnapshot } from '../../packages/shared/match/protocol'
import { loadModels } from './assets/models'
import { GameAudio } from './audio'
import { AbilityView } from './ability-view'
import { ArcShotView } from './arc-shot-view'
import { loadDodgeball } from './dodgeball-view'
import { FollowCamera } from './camera'
import { CombatView } from './combat-view'
import { combatExplosion, type ExplosionCue } from './explosion-presets'
import { ExplosionView } from './explosion-view'
import { buildSluice, addSluiceModules } from './environment/sluice'
import { reviewView } from './environment/lookdev'
import { makeStage } from './environment/stage'
import { loadSpillgate } from './environment/spillway'
import { FlightView } from './flight-view'
import { Input, castModes, meleeCode } from './input'
import { pilotName } from './pilots'
import { PilotView } from './pilot-view'
import { RagdollWorld } from './character/ragdoll-world'
import { OpponentViews } from './opponent-view'
import { knockdownCandidate, MatchConnection, type EventPhase, type PresentedMatch } from './connection'
import { contactFor, impactFeedback, type ContactPose } from './impact-feedback'
import { botTable, cardChoices, DeathShop, element, Hud, practiceBuildControls, showDeathStatus, showPauseBuild, text } from './ui'
import { persistControls } from './developer-ui'
import { Menu } from './menu'
import { createMenuCamera } from './menu-scene'
import './style.css'
import './menu.css'

const canvas = element<HTMLCanvasElement>('view')
const play = element<HTMLButtonElement>('play')
const playLabel = element('play-label')
const pause = element('pause')
const message = element('pause-message')
const search = new URL(location.href).searchParams

async function start() {
  if (search.get('lookdev') === 'arc-shot') {
    const { startArcShotLookdev } = await import('./arc-shot-lookdev')
    await startArcShotLookdev(canvas, search)
    return
  }
  if (search.get('lookdev') === 'character') {
    const { startCharacterLookdev } = await import('./character/lookdev')
    await startCharacterLookdev(canvas, search)
    return
  }
  const menu = new Menu()
  const benchmarkBuild = import.meta.env.MODE === 'benchmark'
  const capture = (import.meta.env.DEV || benchmarkBuild) && search.has('capture')
  const captureEvents: CombatEvent[] = []
  let captureNow = 0
  const review = import.meta.env.DEV ? reviewView(search.get('lookdev')) : undefined
  const graybox = import.meta.env.DEV && search.has('graybox')
  const [, , gate, dodgeball] = await Promise.all([RAPIER.init(), loadModels(), graybox ? undefined : loadSpillgate(), loadDodgeball()])
  const stage = makeStage(canvas, (kit, tier) => buildSluice(kit, gate, tier), [0, 0, 0])
  const ragdollWorld = new RagdollWorld(createSluiceStage, sluiceFailures)
  const { scene, renderer } = stage
  const benchmark = benchmarkBuild ? new BrowserBenchmark(renderer, scene, MatchConnection) : undefined
  if (!graybox) {
    addSluiceModules(scene)
  }
  const wakes = new WakeView(scene, stage.tier)
  const salvage = new SalvageView(scene, stage.materials, graybox)
  let salvagePhase: 'lifting' | 'docked' | undefined
  const fractures = new FailureView(scene, stage.materials, stage.tier, graybox)
  const rangeWorld = createCombatWorld(createSluiceStage, { targets: sluiceRangeTargets, breakable: 'owned', arenaBounds: sluiceBounds })
  const rangeTuning = { ...pilotMovement, rocket: { ...pilotMovement.rocket } }
  const range = spawnPilot(rangeWorld, sluiceRangeSpawn, { pilotTuning: rangeTuning })
  setPracticeCards(range, ['shotgun', 'meteor'])
  let arena = range
  let connection: MatchConnection | undefined
  const ownView = new PilotView(scene, ragdollWorld)
  const opponents = new OpponentViews(scene, ragdollWorld)
  const effects = new CombatView(scene, arena, ragdollWorld)
  const hud = new Hud(arena)
  const field = new FlightView(scene)
  const audio = new GameAudio()
  const arcShots = new ArcShotView(scene, stage.tier)
  const camera = new FollowCamera()
  const menuCamera = createMenuCamera()
  const explosions = new ExplosionView(scene, stage.tier, ({ kind, point, seed }) => {
    audio.explosion(kind, point, spectating?.position ?? arena.movement.position,
      spectating ? facingOf(spectating.aim.yaw) : input.facing(), seed)
  })
  const abilityView = new AbilityView(scene, dodgeball.mesh, stage.tier,
    (point, tint, energy, radius) => explosions.flash(point, tint, energy, radius),
    (id, target) => id === arena.id ? ownView.grappleOrigin(target) : opponents.grappleOrigin(id, target))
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
  const practiceBattle = element<HTMLButtonElement>('practice-battle')
  const practiceSide = element<HTMLSelectElement>('practice-side')
  const practiceCooldowns = element<HTMLInputElement>('practice-grapple-cooldown')
  const practiceCards = cardChoices('practice-cards', [
    ['Empty', ''], ...equipmentIds.map(id => {
      const { weapon, sacrifice, available } = equipment[id]
      return [pilotWeapons[weapon].name + ' / ' + pilotAbilities[sacrifice].name + (available ? '' : ' (experimental)'), id] as const
    }),
  ], () => { applyPracticeCards(); if (practice) hud.update() })
  const practiceCardChoices = () => practiceCards.map(({ value }) => isEquipment(value) ? value : undefined)
  function applyPracticeCards() { setPracticeCards(range, practiceCardChoices()) }
  function syncPracticeCards() {
    practiceCards.forEach((control, slot) => { control.value = range.weaponControl.arsenal.cards[slot]?.equipment ?? '' })
  }
  const restart = element<HTMLButtonElement>('restart-solo')
  const seed = element<HTMLInputElement>('solo-seed')
  const botMelee = element<HTMLSelectElement>('solo-bot-melee')
  const botCount = element<HTMLInputElement>('solo-count')
  const difficulty = element<HTMLSelectElement>('solo-difficulty')
  const speed = element<HTMLSelectElement>('solo-speed')
  const debug = element<HTMLInputElement>('solo-debug')
  const ready = element<HTMLButtonElement>('round-ready')
  const netStatus = element('network-status')
  const pilotInvite = search.get('ffa')
  const newSeed = () => String(crypto.getRandomValues(new Uint32Array(1))[0])
  const settingsKey = 'bedlock-solo'
  let titanSetup: { side: 'pilot' | 'mech'; bots: number } | undefined
  let joiningRoom = false
  let practice = false
  let watching = false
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
  let deathKiller: string | undefined
  let shopRevision: number | undefined
  let focusResume = false
  const deathShop = new DeathShop(id => connection?.shop(id) ?? Promise.resolve(undefined))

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
      bots: Math.trunc(clamp(botCount.valueAsNumber || 7, 1, 7)),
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

  const eliminatedInFinale = () => connection?.ffa?.status === 'boss'
    && isDead(arena.vitals) && arena.vitals.respawnAt === 0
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

  const input = new Input(canvas, locked => {
    clock.reset()
    previous.copy(current)
    skipElapsed = true
    if (!connection || connection.isSolo) clearBufferedInput(arena)
    if (!locked) connection?.clearSoloDashInput()
    if (locked) {
      if (connection?.deathStore) {
        document.exitPointerLock()
        return
      }
      if (!forwardKeyLocked) window.addEventListener('beforeunload', confirmLeave)
      entered = true
      play.blur()
      message.hidden = true
    } else {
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
    if (code === 'KeyC') input.shoulder *= -1
    if (code === 'KeyH') {
      telemetry.checked = !telemetry.checked
      syncDebug()
      devPreferences.save()
    }
    if (code === 'Tab' && priorStatus !== 'finished') hud.showScore(true)
    if ((watching || eliminatedInFinale()) && (code === 'BracketLeft' || code === 'BracketRight')) {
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
    if (capture || review || connection?.deathStore || event.defaultPrevented || event.repeat) return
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
    if (input.locked || capturePending || connection?.deathStore) return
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

  const readyCast = () => !isDead(arena.vitals) && arena.role === 'pilot'
    && (practice || connection?.ffa?.status === 'live' || connection?.ffa?.status === 'boss')
  let lifeContext = ''
  let grappleContext = ''
  const updateCastContext = () => {
    const life = `${arena.life.revision}/${arena.role}/${isDead(arena.vitals)}`
    if (lifeContext && lifeContext !== life) input.clear()
    lifeContext = life
    const actions = `${life}/${readyCast()}/${connection?.ffa?.status}`
    if (grappleContext !== actions) input.clearGrapple()
    grappleContext = actions
    input.updateCastContext(`${actions}/${arena.weaponControl.arsenal.selected}`)
  }
  const lockCandidates = (actors: readonly OperatorState[]) => [
    ...practiceEasyCastTargets(arena),
    ...actors.flatMap(actor => knockdownCandidate(actor, connection?.ffa?.status) ?? []),
  ]
  input.inventory = () => readyCast() ? arena.weaponControl.arsenal : undefined
  input.targetAt = aim => solveCast(arena, 'knockdown', aim, lockCandidates(connection?.remoteOperators() ?? [])).target?.id
  input.beforeAbility = updateCastContext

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
    explosions.emit(cue, spectating?.position ?? arena.movement.position, key)
  }

  function sameLife(id: string, expected?: number) {
    return expected === undefined
      || expected === (id === arena.id ? arena.life.revision : connection?.operators.find(actor => actor.id === id)?.revision)
  }

  function handleEvent(event: CombatEvent, now: number, phase: EventPhase | undefined, owner: string, tick: number, revision: number) {
    if (!arcShots.event(event, `${tick}/${owner}/${event.type}`, now * 0.001, reducedMotion.matches, camera.view.position)) return false
    const own = owner === arena.id
    const sourceIsSelf = 'source' in event && event.source === arena.id
    if (phase !== 'predicted' || event.type === 'ability') {
      const cue = combatExplosion(event)
      if (cue) presentExplosion(cue, `${tick}/${owner}`)
    }
    if (event.type === 'ability') abilityView.event(arena, event)
    if (own && sourceIsSelf && 'source' in event) event = { ...event, source: 'player' }
    if (own && (event.type === 'death' || event.type === 'respawn')) updateCastContext()
    if (own && event.type === 'respawn') {
      deathKiller = undefined
      input.yaw = arena.look.aim.yaw
      input.pitch = arena.spawn.pitch
      previous.copy(arena.movement.position)
      current.copy(previous)
      ownView.resetPose()
      camera.clearImpact()
    }
    if (own && sourceIsSelf && (phase !== 'confirmed' || event.type === 'melee')) ownView.attack(event, arena.role)
    if (own && event.type === 'dash') {
      ownView.attack(event, arena.role)
      if (input.locked && !spectating && !reducedMotion.matches) camera.dash(event.empowered)
    }
    if (own && event.type === 'hurt') ownView.hurt(0.035, 0.65)
    if (event.type === 'parry') {
      if (sameLife(event.attacker, event.attackerRevision)) {
        if (event.attacker === arena.id) ownView.parried()
        else opponents.parried(event.attacker)
      }
    }
    if (phase === 'remote') opponents.event(owner, event)
    const contact = phase === 'predicted' ? undefined : contactFor(event)
    if (contact) {
      const hold = (id: string, pose: ContactPose, position?: Vec3) => {
        if (id === arena.id) ownView.holdContact(contact.duration, pose, position)
        else {
          opponents.holdContact(id, contact.duration, pose, position)
          effects.holdContact(id, contact.duration, pose, position)
        }
      }
      if (!connection || sameLife(owner, revision)) hold(owner, contact.pose, contact.sourcePosition)
      const localVictim = contact.target === arena.id && sameLife(arena.id, contact.targetRevision)
      if (localVictim && event.type === 'hit') {
        const duration = event.killed ? 0.14 : event.titan ? 0.12 : event.melee ? event.heavy ? 0.1 : 0.06 : 0.035
        const fullStrength = event.titan ? 160 : event.heavy ? 100 : 75
        const strength = Math.max(0.65, Math.min(1, (event.strength ?? event.amount) / fullStrength))
        ownView.hurt(duration, strength)
      }
      if (contact.target && sameLife(contact.target, contact.targetRevision)) {
        hold(contact.target, 'reaction', contact.targetPosition)
      }
      if (!reducedMotion.matches && (own && sameLife(owner, revision) || localVictim)
        && input.locked && !spectating && (!input.aiming || arena.role === 'mech')) {
        camera.confirmImpact(impactFeedback.camera[contact.kind] * (localVictim ? 0.65 : 1), contact.duration,
          'direction' in event ? event.direction : undefined)
      }
    }
    const shotOrigin = event.type === 'shot'
      ? own && sourceIsSelf ? ownView.shotOrigin(new Vector3())
        : phase === 'remote' ? opponents.shotOrigin(event.source, new Vector3()) : undefined
      : undefined
    if (phase !== 'predicted') {
      arcShots.impact(event, contact, `${tick}/${owner}/${event.type}`, now * 0.001, reducedMotion.matches, camera.view.position)
    }
    effects.event(event, phase, shotOrigin)
    if (own) hud.event(event, input.facing(), now, reducedMotion.matches)
    audio.event(event, spectating?.position ?? arena.movement.position,
      spectating ? facingOf(spectating.aim.yaw) : input.facing(), phase, owner)
    if (own && phase !== 'predicted' && event.type === 'hit') audio.queueConfirmation(event)
    return true
  }

  function clearArcShots() {
    arcShots.clear()
    audio.clearArcFlights()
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
    priorStatus = undefined
    round = 0
    deathKiller = undefined
    shopRevision = undefined
    focusResume = false
    spectating = followed = undefined
    previous.copy(next.movement.position)
    current.copy(previous)
    clock.reset()
    skipElapsed = true
    rangeWorld.events.length = 0
    ownView.resetPose()
    camera.clearImpact()
    effects.setArena(next, next === range)
    abilityView.clear()
    clearArcShots()
    explosions.clear()
    fractures.clearCues()
    hud.setArena(next, Boolean(connection))
    hud.survivorReveal(undefined, camera.view)
    showDeathStatus(arena, false)
    deathShop.update()
    element('game').dataset.mode = connection ? 'ffa' : practice ? 'practice' : 'menu'
    menu.session(online ? 'lobby' : connection || practice ? 'pause' : 'home', true)
    element('room-tools').hidden = !online
    element('round-lobby').hidden = ready.hidden = !online
    element('invite-field').hidden = true
    invite.textContent = 'Invite'
    join.hidden = practiceButton.hidden = Boolean(connection) || practice
    practiceBattle.disabled = online || joiningRoom
    element('experimental-settings').hidden = online
    element('practice-settings').hidden = !practice
    element('practice-build').hidden = !practice
    showPauseBuild(next, Boolean(connection || practice))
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
    const selecting = state.status === 'transition'
    const boss = state.status === 'boss'
    const waiting = state.status === 'lobby'
    const counting = state.status === 'countdown'
    const hasVoted = state.ready.includes(arena.id)
    const name = state.candidate === arena.id ? 'You' : state.candidate && playerLabel(state.candidate)
    const roster = element('lobby-roster')
    element('round-lobby').hidden = !(finished || selecting || waiting || counting)
    roster.hidden = selecting || solo && !finished
    ready.hidden = solo || !(waiting || finished)
    play.hidden = waiting || finished || selecting
    menu.session(finished ? 'results' : !solo && (waiting || counting) ? 'lobby' : 'pause')
    text(restart, finished ? 'Replay' : 'Restart')
    text(element('lobby-status'), counting ? `Round begins in ${Math.ceil(state.remaining)}`
      : finished ? state.result ? `${state.result.winner === 'pilots' ? 'Pilots win' : state.result.winner === 'mech' ? 'Titan wins' : 'Draw'} · ${name ?? 'Pilot'} as Titan · ${state.result.mechKills} Titan kills`
        : 'Round complete'
        : selecting ? name ? `${name} · transformation` : 'Titan transformation'
        : '')
    text(element('selection-name'), selecting ? name ? `${name} earned the Titan` : 'Round complete' : '')
    element('selection').hidden = !selecting
    text(playLabel, solo || entered ? 'Resume' : 'Enter match')
    text(ready, finished ? hasVoted ? 'Cancel rematch vote' : 'Vote rematch' : hasVoted ? 'Cancel ready' : 'Ready')
    if (roster.hidden || state.status === 'live' || boss) return
    const signature = players.map(player => player.id).join(',') + '/' + state.ready.join(',') + '/' + state.ranking.map(({ id, chips, kills, deaths }) =>
      `${id}/${chips}/${kills}/${deaths}/${state.ready.includes(id)}`).join(',') + '/' + state.status
    if (signature === rosterSignature) return
    rosterSignature = signature
    roster.replaceChildren(...(finished ? state.ranking : players.map(({ id }) => ({ id, chips: 0, kills: 0, deaths: 0 }))).map((rank, index) => {
      const row = document.createElement('li')
      const label = document.createElement('strong')
      const value = document.createElement('span')
      label.textContent = (finished ? `${index + 1}. ` : '') + (playerLabel(rank.id) ?? rank.id)
      value.textContent = finished ? `${rank.chips} chips · ${rank.kills} K / ${rank.deaths} D · ${Math.round(state.result?.damage[rank.id] ?? 0)} boss dmg`
        : state.ready.includes(rank.id) ? 'Ready' : 'Not ready'
      row.append(label, value)
      return row
    }))
  }

  function receive(snapshot: PresentedMatch, snapped: boolean, correctedFlights: readonly string[]) {
    arcShots.reconcile(correctedFlights)
    if (snapped) {
      previous.copy(arena.movement.position)
      showPauseBuild(arena, true)
    } else previous.add(arena.movement.position).sub(current)
    current.copy(arena.movement.position)
    const state = snapshot.ffa
    if (priorStatus !== state.status && (state.status === 'transition' || state.status === 'boss')) {
      input.clear()
      input.yaw = arena.look.aim.yaw
      input.pitch = arena.look.aim.pitch
    }
    if (round !== state.round) {
      round = state.round
      followed = undefined
      input.yaw = arena.look.aim.yaw
      input.pitch = arena.look.aim.pitch
      ownView.resetPose()
      camera.clearImpact()
      abilityView.clear()
      clearArcShots()
      explosions.clear()
      fractures.clearCues()
      field.update([], [], [], 0, 0, camera.view.quaternion)
      field.deliveries([], 0, 0, 0)
    }
    hud.score(state.ranking, snapshot.operators, arena.id, state.result?.damage)
    hud.match(state, snapshot.credits)
    if (debug.checked && state.bots) botTable(state.bots)
    deathKiller = arena.life.killer === 'fall' ? 'Fall' : arena.life.killer === arena.id ? 'Self damage'
      : arena.life.killer ? playerLabel(arena.life.killer) ?? 'Opponent' : undefined
    const store = connection?.deathStore
    if (store && shopRevision !== store.revision) {
      menu.session('pause', true)
      pause.hidden = true
      input.clear()
      hud.showScore(false)
      if (document.pointerLockElement === canvas) document.exitPointerLock()
      text(playLabel, 'Resume')
    }
    if (!store && shopRevision !== undefined && state.status === 'live') focusResume = true
    shopRevision = store?.revision
    deathShop.update(store, deathKiller)
    for (const event of snapshot.progression) {
      if (event.type === 'supplyArrival' || event.type === 'supplyBreak') {
        const landed = event.type === 'supplyArrival'
        presentExplosion({ kind: landed ? 'capsuleLand' : 'capsuleBreak',
          point: landed ? event.position : plus(event.position, vec(0, 0.56)) }, `${snapshot.tick}/supply`)
      }
      audio.progression(event, spectating?.position ?? arena.movement.position, input.facing())
      if (event.type === 'pickup') {
        const notice = event.kind === 'chip' ? 'Chip collected' : event.kind === 'credits' ? 'Credits collected' : event.kind === 'health' ? 'Health restored'
          : event.kind === 'card' ? pilotWeapons[equipment[event.equipment].weapon].name + ' acquired' : ''
        hud.showNotice(notice, performance.now())
      }
    }
    syncLobby(state, snapshot.operators)
    if (priorStatus !== state.status && state.status === 'finished') {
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
      if (played && capture && (phase !== 'predicted' || event.type === 'ability' || event.type === 'melee' || event.type === 'flight' || event.type === 'dash')) captureEvents.push(event)
    },
    closed() { exit(true) },
  }

  function restartSolo() {
    if (!connection?.isSolo) return
    void lock()
    options = readOptions()
    if (titanSetup) {
      titanSetup = selectedTitanSetup()
      options.bots = titanSetup.bots
    }
    updateSettings()
    message.hidden = true
    clock.reset()
    input.clear()
    connection.restart(options, titanSetup?.side)
  }

  function exit(disconnected: boolean) {
    const prior = connection
    connection = undefined
    practice = false
    titanSetup = undefined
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
    connection = MatchConnection.solo(handlers)
    restartSolo()
  }
  practiceButton.onclick = () => {
    practice = true
    resetRange()
    switchArena(range)
    void lock()
  }
  function enterPracticeBattle(side: 'pilot' | 'mech', bots = 1) {
    practice = false
    titanSetup = { side, bots }
    if (!connection?.isSolo) connection = MatchConnection.solo(handlers)
    options = { ...readOptions(), bots }
    updateSettings()
    connection.restart(options, side)
  }
  function selectedTitanSetup() {
    return {
      side: practiceSide.value === 'pilot' ? 'pilot' as const : 'mech' as const,
      bots: practiceSide.value === 'squad' ? 4 : 1,
    }
  }
  practiceBattle.onclick = () => {
    if (joiningRoom || connection && !connection.isSolo) return
    const { side, bots } = selectedTitanSetup()
    enterPracticeBattle(side, bots)
    void lock()
  }
  practiceBuildControls(build => {
    if (!practice) return
    setPracticeBuild(range, build)
    showPauseBuild(range, true)
    hud.update()
  })
  element('refill-practice-vitals').onclick = () => {
    if (!practice) return
    refillPracticeVitals(range)
    hud.update()
  }
  element('refill-practice-cards').onclick = () => { applyPracticeCards(); if (practice) hud.update() }
  practiceCooldowns.onchange = () => {
    setPracticeGrappleCooldown(rangeWorld, practiceCooldowns.checked)
    if (practice) hud.update()
  }
  const resetRange = () => {
    resetPractice(range, practiceCardChoices())
    input.clear()
    input.yaw = range.look.aim.yaw
    input.pitch = range.look.aim.pitch
    current.copy(range.movement.position)
    previous.copy(current)
    clock.reset()
    skipElapsed = true
    abilityView.clear()
    clearArcShots()
    explosions.clear()
    for (const { event, tick, owner, revision } of rangeWorld.events.splice(0)) handleEvent(event, performance.now(), undefined, owner, tick, revision)
    hud.update()
  }
  reset.onclick = resetRange
  const practiceDrill = element<HTMLSelectElement>('practice-drill')
  practiceDrill.onchange = () => {
    if (!Object.hasOwn(sluicePracticeStarts, practiceDrill.value)) return
    const { spawn, yaw } = sluicePracticeStarts[practiceDrill.value as keyof typeof sluicePracticeStarts]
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
    play.disabled = join.disabled = practiceButton.disabled = practiceBattle.disabled = true
    text(joinLabel, 'Connecting…')
    message.hidden = true
    try {
      const endpoint = import.meta.env.VITE_BEDLOCK_ENDPOINT
        || (import.meta.env.DEV ? `${location.protocol}//${location.hostname}:2567` : location.origin)
      let joining: MatchConnection | undefined
      joining = await MatchConnection.connect(endpoint, pilotInvite, {
        ...handlers, closed() { if (connection === joining) handlers.closed() },
      })
      connection = joining
    } catch {
      message.hidden = false
      message.textContent = pilotInvite ? 'Could not join this room.' : 'Could not connect to the game server.'
      play.disabled = join.disabled = practiceButton.disabled = false
      resetJoin()
    } finally {
      joiningRoom = false
      practiceBattle.disabled = Boolean(connection && !connection.isSolo)
    }
  }

  invite.onclick = async () => {
    if (!connection) return
    const url = new URL(location.href)
    url.searchParams.set('ffa', connection.code)
    try {
      await navigator.clipboard.writeText(url.href)
      invite.textContent = 'Invite copied'
    } catch {
      const field = element<HTMLInputElement>('invite-link')
      element('invite-field').hidden = false
      field.value = url.href
      field.select()
    }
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
    input.restoreBindings(saved.parry, saved.cancel, saved.dash)
    const mode = saved.mode ?? saved.modes?.[0]
    if (castModes.includes(mode)) input.castMode = mode
  } catch { /* Use defaults when settings cannot be read. */ }
  function saveCasting() {
    try {
      localStorage.setItem(castSettingsKey, JSON.stringify({
        parry: input.parryCode, cancel: input.cancelCode, dash: input.dashCode, mode: input.castMode,
      }))
    } catch { /* The bindings still apply to this session. */ }
  }
  for (const [action, control, hint] of [
    ['parryCode', 'bind-parry', 'parry-key'], ['cancelCode', 'bind-cancel', 'cancel-key'],
    ['dashCode', 'bind-dash', 'dash-key'],
  ] as const) {
    const button = element<HTMLButtonElement>(control)
    const update = (code: string | undefined) => {
      const label = code?.slice(3) ?? 'Unbound'
      const dashHint = code ? `${label} / Shift tap` : 'Shift tap'
      text(button, label)
      text(element(hint), action === 'dashCode' ? dashHint : label)
      if (action === 'parryCode' && code) hud.parryKey = label
      if (action === 'dashCode') text(element('dash-hud-key'), dashHint)
    }
    update(input[action])
    button.onclick = () => {
      text(button, action === 'dashCode' ? 'Letter / Esc unbind' : 'Press unused letter')
      input.bind(action, code => { update(code); saveCasting() })
    }
  }
  const castControl = element<HTMLSelectElement>('cast-mode')
  castControl.value = input.castMode
  castControl.onchange = () => {
    const mode = castModes.find(value => value === castControl.value)
    if (!mode) return
    input.clearAim()
    input.castMode = mode
    saveCasting()
  }
  slider('pilot-gravity', value => {
    rangeTuning.gravity = value
    rangeTuning.jumpHeight = 49 / (2 * value)
    applyPilotBuild(range)
    return `${value} m/s²`
  })
  slider('pilot-thrust', value => {
    rangeTuning.rocket.acceleration = value
    applyPilotBuild(range)
    return `${value} m/s²`
  })

  const tuning = ['pilot-gravity', 'pilot-thrust'].map(id => element<HTMLInputElement>(id))
  const playerSliders = ['sensitivity', 'fov', 'volume'].map(id => element<HTMLInputElement>(id))
  const applySliders = (sliders: HTMLInputElement[]) => {
    for (const control of sliders) control.dispatchEvent(new Event('input'))
  }
  persistControls('bedlock-player-settings', playerSliders, () => applySliders(playerSliders))

  const devPreferences = persistControls('bedlock-developer-settings', [practiceSide, ...tuning, telemetry, routes], () => {
    applySliders(tuning)
    syncDebug()
  })
  telemetry.onchange = routes.onchange = syncDebug

  practiceCooldowns.checked = rangeWorld.grappleCooldown
  syncPracticeCards()
  const practicePreferences = persistControls('bedlock-card-practice-settings', [
    practiceDrill, practiceSparring, practiceCooldowns, ...practiceCards,
  ], () => {
    practiceDrill.dispatchEvent(new Event('change'))
    practiceSparring.dispatchEvent(new Event('change'))
    practiceCooldowns.dispatchEvent(new Event('change'))
    applyPracticeCards()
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
  switchArena(range)
  resetJoin()
  if (review) {
    enterPracticeBattle('pilot')
    input.yaw = review.yaw
  }

  let last = performance.now()
  let lastHud = last
  let reviewFramed = false
  let simulationMs = 0
  let presentationMs = 0
  let renderMs = 0
  let capturedMatch: Match | undefined
  function draw(now: number, shot?: CaptureFrame) {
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
    const boss = state?.status === 'boss'
    const selecting = state?.status === 'transition'
    const dead = isDead(arena.vitals)
    const engaged = input.locked || capture
    const simStart = capture || benchmark ? performance.now() : 0
    let edge = true
    const simulate = connection?.isSolo ? Boolean(selecting || (live || boss) && (engaged || dead))
      : Boolean(connection?.arena || practice && (input.locked || dead || Boolean(benchmark && capture)))
    const blend = simulate && !review ? clock.advance(elapsed, () => {
      const tickStart = benchmark?.beginTick() ?? 0
      previous.copy(current)
      const warps = arena.abilities.warps
      updateCastContext()
      const recorded = shot?.input
      const arsenal = arena.weaponControl.arsenal
      const command = recorded ? { ...recorded,
        combat: edge ? { ...recorded.combat, cardId: arsenal.selected || undefined }
          : { ...recorded.combat, cardId: arsenal.selected || undefined, castCard: false, selectCard: undefined, meleePressed: false,
            parryPressed: false, dashPressed: false, chargePressed: false, slamPressed: false, overdrivePressed: false, reload: false,
            grapplePressed: false, grappleReleased: false },
        movement: edge ? recorded.movement : { ...recorded.movement, jump: false, boostPressed: false },
      } : { movement: input.sample(), combat: input.sampleCombat(), aim: input.sampleAim() }
      edge = false
      arcShots.samplePreviousTick(arena.world, arena.id)
      if (connection) connection.step(command, engaged && !watching)
      else stepPilot(arena, command)
      current.copy(arena.movement.position)
      if (arena.abilities.warps !== warps || length(minus(current, previous)) > 2) previous.copy(current)
      for (const { event, tick, owner, revision } of rangeWorld.events.splice(0)) handleEvent(event, now, undefined, owner, tick, revision)
      benchmark?.endTick(tickStart)
    }, connection?.speed) : 1
    connection?.flushSolo()
    audio.flushConfirmation()
    if (capture || benchmark) simulationMs = performance.now() - simStart
    const load = arena.world.salvage?.pose
    ragdollWorld.step(elapsed, arena.world.fractures, load)
    const remote = connection?.remoteOperators() ?? []
    rendered.lerpVectors(previous, current, blend)
    connection?.applyCorrection(rendered, elapsed)
    const candidates = (watching && live || eliminatedInFinale()) ? availableSpectators() : []
    const target = candidates.find(player => player.id === followed) ?? candidates[0]
    followed = target?.id
    spectating = target && (remote.find(player => player.id === target.id && player.health > 0) ?? target)
    const weapon = activeWeapon(arena.weaponControl.arsenal)
    const aim = camera.update(rendered, arena, input, elapsed, weapon)

    if (spectating) camera.spectate(spectating, arena, elapsed)
    if (shot?.eye && shot.focus) {
      camera.view.position.copy(shot.eye)
      camera.view.lookAt(shot.focus.x, shot.focus.y, shot.focus.z)
    }
    let viewElapsed = elapsed
    if (review) {
      viewElapsed = reviewFramed ? 0 : 1
      reviewFramed = true
      review.frame(camera.view)
      rendered.fromArray(review.pilot)
    }
    element('game').classList.toggle('wide-shot', Boolean(shot?.eye))
    const local = pilotView(arena)
    local.position = rendered
    if (!capture && !input.grappleHeld) local.grapple = undefined
    if (local.mirror) local.mirror = { ...local.mirror,
      point: plus(local.mirror.point, minus(rendered, arena.movement.position)) }
    const alive = local.health > 0
    const viewTick = connection?.presentationTick ?? arena.world.tick
    ownView.update(local, arena.world.tick, viewElapsed, groundAt, {
      yaw: input.yaw, direction: aim, aiming: input.aiming, grounded: review?.grounded,
    })
    const ragdollPosition = ownView.ragdollPosition
    if (ragdollPosition && !spectating && !review && !shot?.eye) camera.spectate(local, arena, elapsed, ragdollPosition)
    salvage.update(load, now * 0.001)
    if (load && load.phase !== salvagePhase && engaged) audio.salvage(load.position, camera.view.position, input.facing(), load.phase === 'docked')
    salvagePhase = load?.phase
    fractures.update(arena.world.fractures, arena.world.tick, now * 0.001, (part, index, state) => {
      audio.fracture(part.bounds, camera.view.position, input.facing(), state.fallen)
      if (state.fallen) {
        presentExplosion({ kind: part.reach.y < 1.2 ? 'collapse' : 'baffle', point: part.bounds },
          `${state.collapseAt}/fracture/${index}`)
      }
    })
    opponents.update(remote, viewTick, camera.view.quaternion, viewElapsed, groundAt)
    wakes.update([local, ...remote], arena.id)
    abilityView.update(arena, local, remote, elapsed, viewTick)
    const arcFlights = arcShots.update(now * 0.001, camera.view, canvas.clientHeight, reducedMotion.matches, local, remote, blend)
    audio.updateArcFlights(arcFlights, spectating?.position ?? arena.movement.position,
      spectating ? facingOf(spectating.aim.yaw) : input.facing())
    effects.update(elapsed, camera.view.quaternion, blend)
    explosions.update(elapsed, camera.view)
    const fieldState = connection?.ffa
    field.deliveries(fieldState?.deliveries ?? [], now,
      review || connection?.isSolo && !simulate ? 0 : elapsed * (connection?.speed ?? 1), elapsed)
    field.update(fieldState?.pickups ?? [], fieldState?.supplies ?? [], [local, ...remote], now, elapsed, camera.view.quaternion)
    const debugVisible = Boolean(connection?.isSolo && debug.checked && input.locked)
    element('bot-debug').hidden = !debugVisible
    field.routes(debugVisible && showRoutes ? state?.bots : undefined)
    if (debugVisible) text(element('debug-match'), `Seed ${options?.seed} · ${options?.difficulty} · ${connection?.speed}×`)

    const gameplay = !review && (live || boss || practice) && alive && engaged && !spectating && !shot?.eye
    hud.visible(Boolean(gameplay), arena.role === 'mech')
    updateCastContext()
    const pending = gameplay ? input.pending : undefined
    const previewAim = input.sampleAim()
    const targetsInView = pending?.ability === 'knockdown' ? lockCandidates(remote) : []
    const pinned = input.targetHint
    let preview = pending && solveCast(arena, pending.ability, previewAim, targetsInView, pinned)
    if (pinned && !preview?.target) preview = pending && solveCast(arena, pending.ability, previewAim, targetsInView)
    const shownTarget = hud.abilityTarget(preview?.target, camera.view, preview?.reason)
    input.targetHint = shownTarget
    const anchor = gameplay && !pending && !input.grappleHeld ? solveGrapple(arena, previewAim) : undefined
    abilityView.preview(arena, preview ?? (anchor?.reason ? undefined : anchor))
    const estimate = preview?.damage === undefined ? undefined : `Estimated slam damage · ${preview.damage}`
    hud.casting(Boolean(pending), preview?.reason ?? estimate)
    element('game').dataset.spectating = String(Boolean(spectating))
    element('pilot-round').hidden = !(live || selecting) || (!engaged && !dead && !selecting) || Boolean(shot?.eye)
    element('boss-hud').hidden = !boss || Boolean(review || shot?.eye)
    if (boss && state) {
      const mech = connection?.operators.find(player => player.id === state.candidate)
      const remaining = Math.ceil(state.remaining)
      text(element('boss-time'), `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`)
      text(element('boss-health-number'), `${Math.ceil(state.bossHealth)} / ${state.bossMaxHealth}`)
      element<HTMLElement>('boss-health-fill').style.scale = `${state.bossMaxHealth ? state.bossHealth / state.bossMaxHealth : 0} 1`
      text(element('boss-survivors'), state.survivors === undefined ? '' : `${state.survivors} ${state.survivors === 1 ? "pilot" : "pilots"} alive`)
      const actions = local.titan
      if (actions) {
        const cooldown = (ticks: number) => ticks > 0 ? `${(ticks / 60).toFixed(1)}s` : 'Ready'
        text(element('titan-strike'), cooldown(actions.strike))
        text(element('titan-charge'), cooldown(actions.charge))
        text(element('titan-slam'), cooldown(actions.slam))
        text(element('titan-leap'), actions.leap ? 'Ready' : 'Used')
        text(element('titan-seismic'), cooldown(actions.seismic))
        text(element('titan-overdrive'), actions.overdrive ? `${(actions.overdrive / 60).toFixed(1)}s active`
          : actions.energy >= 100 ? 'Ready' : `${Math.floor(actions.energy)}%`)
      }
      text(element('boss-role'), arena.id === state.candidate
        ? `LMB / ${meleeCode.slice(3)} Strike · Space Leap · RMB Charge · Ctrl Cataclysm · R Overdrive`
        : (() => {
          const target = mech && vec(mech.position.x - rendered.x, 0, mech.position.z - rendered.z)
          const degrees = target ? (Math.atan2(-target.x, -target.z) - input.yaw) * 180 / Math.PI : 0
          const bearing = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((degrees + 360) % 360) / 45) % 8]
          const range = mech ? Math.round(Math.hypot(mech.position.x - rendered.x, mech.position.z - rendered.z)) : 0
          return `PILOT TEAM · Titan ${bearing} / ${range} m`
        })())
      text(element('boss-label'), mech ? `${pilotName(mech.seat, mech.id, arena.id)} · TITAN` : 'TITAN')
    }
    hud.survivorReveal(boss && gameplay ? state?.survivorReveal : undefined, camera.view)
    const store = connection?.deathStore
    if (!store) showDeathStatus(arena, Boolean(boss || practice), deathKiller)
    pause.hidden = capture || Boolean(review) || Boolean(store) || !menu.developerOpen
      && (input.locked || !element('respawn').hidden) && priorStatus !== 'finished'
    if (focusResume && !pause.hidden && !play.hidden) {
      focusResume = false
      play.focus()
    }
    hud.animate(now, camera.view.fov, canvas.clientHeight, input.aiming, weapon)
    audio.updateBoost(Boolean(engaged && alive && arena.movement.rocket.boosting && !spectating && (live || practice)), length(arena.movement.velocity), arena.movement.velocity.y)
    if (now - lastHud > 42) {
      hud.update(Boolean(local.grapple))
      hud.nearbyPickup(fieldState?.pickups ?? [])
      if (connection && !connection.isSolo) {
        text(element('network-population'), live ? 'Match in progress' : `${connection.operators.length} / 8 · Round ${state?.round ?? 1}`)
        netStatus.dataset.ready = String(Boolean(live))
        text(element('network-rtt'), connection.rtt === undefined ? '' : `${connection.rtt} ms`)
      }
      lastHud = now
    }
    const renderStart = capture || benchmark ? performance.now() : 0
    unshaken.copy(camera.view.quaternion)
    if ((connection || practice) && !shot?.eye && !review && !reducedMotion.matches) {
      explosions.shake(camera.view, input.aiming ? 0.28 : 1)
    }
    benchmark?.beginRender()
    stage.render(!connection && !practice && !review && !shot?.eye ? menuCamera : camera.view, now * .001)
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
        connection = MatchConnection.solo(handlers, benchmark ? () => captureNow : undefined)
        connection.restart({ seed: setup.seed, bots: setup.bots, difficulty: 'Hard' }, setup.mech ? 'mech' : undefined, match => {
          if (benchmark) capturedMatch = match
          for (const pilot of operators(match)) {
            const mark = pilot.brain ? setup.seats?.[pilot.seat - 1] : setup.spawn
            if (mark) resetMovement(pilot.movement, mark)
            if (pilot.brain) continue
            setAim(pilot, { yaw: setup.yaw, pitch: 0, ads: false, shoulder: 1 })
            setPracticeCards(pilot, setup.cards)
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
          for (const part of sluiceFailures) stressTerrain(capturedMatch, part.bounds, part.health)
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
