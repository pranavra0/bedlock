import { setSecondary } from '../../packages/shared/combat/weapons'
import { stepPilot } from '../../packages/shared/combat/world'
import { isDead } from "../../packages/shared/combat/rules"
import { projectilesFor } from '../../packages/shared/combat/world'
import { chargingMelee, reloadRemaining } from '../../packages/shared/combat/weapons'
import { clearBufferedInput, type Pilot } from '../../packages/shared/combat/combatant'
import { groundPosition } from '../../packages/shared/combat/terrain'
import { practiceEasyCastTargets, resetRange as resetPractice, setPracticeAbility } from '../../packages/shared/combat/practice'
import { solveCast } from '../../packages/shared/combat/casting'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import './style.css'
import RAPIER from '@dimforge/rapier3d-compat'
import { Vector3 } from 'three'
import { sluicePracticeStarts, sluiceRangeSpawn, sluiceRangeTargets, sluiceSolids } from '../../packages/content/maps/sluice'
import { pilotWeapons, secondaryWeapons, type SecondaryWeapon } from '../../packages/content/weapons/pilot'
import { abilityIds, abilitySlotCount, isAbility, pilotAbilities } from '../../packages/content/abilities/pilot'
import { easyCastPoint, type EasyCastTarget } from '../../packages/shared/combat/abilities'
import { facingOf } from '../../packages/shared/combat/aim'
import { activeSlot } from '../../packages/shared/combat/pilot'
import { clamp } from '../../packages/shared/combat/rules'
import { botDifficulties, type FfaState, type SoloOptions } from '../../packages/shared/match/ffa'
import { FixedClock } from '../../packages/shared/movement/clock'
import { length, minus, vec, type Vec3 } from '../../packages/shared/movement/math'
import { pilotMovement } from '../../packages/shared/movement/pilot'
import { createCombatWorld, spawnPilot } from '../../packages/shared/combat/world'
import type { OperatorState, MatchSnapshot } from '../../packages/shared/match/protocol'
import { loadModels } from './assets/models'
import { GameAudio } from './audio'
import { AbilityView } from './ability-view'
import { FollowCamera } from './camera'
import { CombatView } from './combat-view'
import { buildSluice, addSluiceModules } from './environment/sluice'
import { reviewView } from './environment/lookdev'
import { makeStage } from './environment/stage'
import { loadSpillgate } from './environment/spillway'
import { FlightView } from './flight-view'
import { Input, castModes } from './input'
import { pilotName, pilots } from './pilots'
import { Runner } from './rendering'
import { OpponentViews } from './opponent-view'
import { MechView } from './mech-view'
import { predicts, MatchConnection, type EventPhase } from './connection'
import { botTable, DeathShop, element, Hud, text } from './ui'

const canvas = element<HTMLCanvasElement>('view')
const play = element<HTMLButtonElement>('play')
const playLabel = element('play-label')
const pause = element('pause')
const message = element('pause-message')
const search = new URL(location.href).searchParams

async function start() {
  if (search.get('lookdev') === 'character') {
    const { startCharacterLookdev } = await import('./character/lookdev')
    await startCharacterLookdev(canvas, search)
    return
  }
  const review = import.meta.env.DEV ? reviewView(search.get('lookdev')) : undefined
  const graybox = import.meta.env.DEV && search.has('graybox')
  const [, , gate] = await Promise.all([RAPIER.init(), loadModels(), graybox ? undefined : loadSpillgate()])
  const stage = makeStage(canvas, (kit, tier) => buildSluice(kit, gate, tier), [0, 0, 0])
  const { scene, renderer } = stage
  if (!graybox) addSluiceModules(scene)
  const rangeWorld = createCombatWorld(sluiceSolids, { targets: sluiceRangeTargets })
  const rangeTuning = { ...pilotMovement, rocket: { ...pilotMovement.rocket } }
  const range = spawnPilot(rangeWorld, sluiceRangeSpawn, { pilotTuning: rangeTuning })
  let arena = range
  let connection: MatchConnection | undefined
  const runner = new Runner(scene)
  const opponents = new OpponentViews(scene)
  const effects = new CombatView(scene, arena)
  const abilityView = new AbilityView(scene)
  const hud = new Hud(arena)
  const field = new FlightView(scene)
  const audio = new GameAudio()
  const mechView = new MechView(scene)
  const camera = new FollowCamera()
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
  const practiceWeapon = element<HTMLSelectElement>('practice-secondary')
  for (const id of secondaryWeapons) practiceWeapon.add(new Option(pilotWeapons[id].name, id))
  const practiceAbilities = Array.from({ length: abilitySlotCount }, (_, slot) => {
    const label = document.createElement('label')
    label.textContent = `Slot ${slot + 1}`
    const select = document.createElement('select')
    select.add(new Option('Empty', ''))
    for (const ability of abilityIds) select.add(new Option(pilotAbilities[ability].name, ability))
    select.onchange = () => {
      if (!practice) return
      setPracticeAbility(range, slot, isAbility(select.value) ? select.value : null)
      practiceAbilities.forEach((control, index) => { control.value = range.abilities.slots[index] ?? '' })
      hud.update()
    }
    label.append(select)
    element('practice-abilities').append(label)
    return select
  })
  const restart = element<HTMLButtonElement>('restart-solo')
  const seed = element<HTMLInputElement>('solo-seed')
  const experimental = element<HTMLInputElement>('solo-experimental')
  const botMelee = element<HTMLSelectElement>('solo-bot-melee')
  const starter = element<HTMLSelectElement>('solo-starter')
  const botCount = element<HTMLInputElement>('solo-count')
  const difficulty = element<HTMLSelectElement>('solo-difficulty')
  const speed = element<HTMLSelectElement>('solo-speed')
  const debug = element<HTMLInputElement>('solo-debug')
  const ready = element<HTMLButtonElement>('round-ready')
  const netStatus = element('network-status')
  const death = new DeathShop(item => connection?.shop(item) ?? Promise.resolve(false))
  const pilotInvite = search.get('ffa')
  const newSeed = () => String(crypto.getRandomValues(new Uint32Array(1))[0])
  const settingsKey = 'bedlock-solo'
  let practice = false
  let watching = false
  let showRoutes = false
  let entered = false
  let skipElapsed = true
  let followed: string | undefined
  let spectating: OperatorState | undefined
  let options: SoloOptions | undefined
  let priorStatus: FfaState['status'] | undefined
  let round = 0
  let rosterSignature = ''
  let deathKiller: string | undefined

  seed.value = newSeed()
  try {
    const saved = JSON.parse(localStorage.getItem(settingsKey) ?? '{}')
    if (typeof saved.seed === 'number') seed.value = saved.seed
    if (typeof saved.bots === 'number') botCount.value = saved.bots
    if (botDifficulties.includes(saved.difficulty)) difficulty.value = saved.difficulty
    if ([0.5, 1, 2, 4, 8, 16, 32].includes(saved.speed)) speed.value = saved.speed
    debug.checked = saved.debug === true
    experimental.checked = saved.experimentalAbilities === true
    starter.value = saved.defensiveStarter ? 'mirror' : 'meteor'
    if (['off', 'light', 'mixed'].includes(saved.botMelee)) botMelee.value = saved.botMelee
  } catch { /* Settings are optional. */ }

  function readOptions(): SoloOptions {
    const selected: SoloOptions = {
      experimentalAbilities: experimental.checked,
      defensiveStarter: starter.value === 'mirror',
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

  const availableSpectators = () => connection?.operators.filter(player => player.id !== arena.id && player.health > 0)
    .sort((a, b) => a.seat - b.seat) ?? []

  const input = new Input(canvas, locked => {
    clock.reset()
    previous.copy(current)
    skipElapsed = true
    if (!connection || connection.isSolo) clearBufferedInput(arena)
    if (locked) {
      entered = true
      play.blur()
      message.hidden = true
    } else if (entered && !isDead(arena.vitals) && priorStatus !== 'finished') {
      text(playLabel, 'Resume')
      if (!play.hidden) play.focus()
    }
    hud.showScore(false)
  }, code => {
    if (code === 'KeyC') input.shoulder *= -1
    if (code === 'KeyH') element('telemetry').hidden = !element('telemetry').hidden
    if (code === 'Tab' && priorStatus !== 'finished') hud.showScore(true)
    if (/^Digit[1-4]$/.test(code)) death.choose(Number(code.at(-1)) - 1)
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
    if (code === 'KeyM' && debug.checked) showRoutes = !showRoutes
    if (watching && (code === 'BracketLeft' || code === 'BracketRight')) {
      const players = availableSpectators()
      if (!players.length) return
      const index = players.findIndex(player => player.id === followed)
      const offset = code === 'BracketLeft' ? -1 : 1
      followed = players[(Math.max(0, index) + players.length + offset) % players.length].id
    }
  })

  window.addEventListener('keyup', event => { if (event.code === 'Tab') hud.showScore(false) })
  window.addEventListener('blur', () => {
    clearBufferedInput(arena)
    if (input.locked) document.exitPointerLock()
  })

  async function lock() {
    if (input.locked) return
    audio.resume()
    try {
      await canvas.requestPointerLock()
    } catch {
      message.hidden = false
      message.textContent = 'Pointer lock unavailable. Click to retry.'
    }
  }

  const readyCast = () => !isDead(arena.vitals) && arena.role === 'pilot'
    && (practice || connection?.ffa?.status === 'live' || connection?.ffa?.status === 'boss')
  const updateCastContext = () => input.updateCastContext(
    `${arena.life.revision}/${arena.role}/${readyCast()}/${connection?.ffa?.status}/${arena.abilities.slots.join('/')}`)
  const lockCandidates = (actors: readonly OperatorState[]): EasyCastTarget[] => [
    ...practiceEasyCastTargets(arena),
    ...actors.filter(actor => actor.id !== arena.id && actor.health > 0
      && (connection?.ffa?.status !== 'boss' || actor.role === 'mech')).map(actor => ({
        id: actor.id, point: easyCastPoint(actor.position, actor.height), availableAt: actor.knockdownAvailableAt ?? 0,
      })),
  ]
  input.abilityAt = slot => readyCast() ? arena.abilities.slots[slot] : null
  input.targetAt = aim => solveCast(arena, 'knockdown', aim, lockCandidates(connection?.remoteOperators() ?? [])).target?.id
  input.beforeAbility = updateCastContext

  function playerLabel(id: string) {
    const actor = connection?.operators.find(player => player.id === id)
    return actor ? pilotName(actor.seat, id, arena.id) : undefined
  }

  function handleEvent(event: CombatEvent, now: number, phase?: EventPhase, owner?: string) {
    const own = phase !== 'remote'
    // Pilot melee is predicted locally. Mech attacks are resolved by the match
    // server, so their confirmed event must reach the view to play the swing.
    if (phase === 'confirmed' && event.type !== 'shot' && predicts(event)
      && !(arena.role === 'mech' && event.type === 'melee')) return
    const sourceIsSelf = 'source' in event && (event.source === owner || event.source === 'player')
    if (own && 'source' in event && sourceIsSelf) event = { ...event, source: 'player' }
    if (own && (event.type === 'death' || event.type === 'respawn')) updateCastContext()
    if (own && event.type === 'respawn') {
      deathKiller = undefined
      input.yaw = arena.aim.input.yaw
      input.pitch = arena.spawn.pitch
      previous.copy(arena.movement.position)
      current.copy(previous)
      runner.resetCombatPose()
    }
    if (own && phase !== 'confirmed' && sourceIsSelf) {
      if (arena.role === 'mech') {
        if (event.type === 'shot') mechView.event('shot')
        if (event.type === 'melee') mechView.event('melee')
      } else {
        if (event.type === 'shot') runner.fire()
        if (event.type === 'melee') runner.melee(event.heavy)
      }
    }
    if (own && phase === 'confirmed' && sourceIsSelf && arena.role === 'mech') {
      if (event.type === 'shot') mechView.event('shot')
      if (event.type === 'melee') mechView.event('melee')
    }
    if (own && phase !== 'predicted' && event.type === 'hit' && event.heavy && arena.role === 'pilot') {
      runner.confirmMelee()
      if (input.locked && !spectating && !input.aiming) camera.confirmMelee()
    }
    if (own && event.type === 'hurt') {
      if (arena.role !== 'mech') runner.hurt()
    }
    if (phase === 'remote' && owner) opponents.event(owner, event)
    effects.event(event, phase)
    if (own) hud.event(event, input.facing(), now)
    audio.event(event, spectating?.position ?? arena.movement.position,
      spectating ? facingOf(spectating.aim.yaw) : input.facing(), phase)
  }

  const groundAt = (position: Vec3) => groundPosition(arena, position, 3.4)

  function switchArena(next: Pilot) {
    arena = next
    const online = Boolean(connection && !connection.isSolo)
    input.clear()
    input.yaw = next.aim.input.yaw
    input.pitch = next.aim.input.pitch
    opponents.update([], camera.view.quaternion, 0, groundAt)
    field.update([], [], [], [], 0, 0, camera.view.quaternion)
    showRoutes = watching = entered = false
    rosterSignature = ''
    priorStatus = undefined
    round = 0
    deathKiller = undefined
    spectating = followed = undefined
    previous.copy(next.movement.position)
    current.copy(previous)
    clock.reset()
    skipElapsed = true
    rangeWorld.events.length = 0
    runner.resetCombatPose()
    mechView.hide()
    effects.setArena(next, next === range)
    abilityView.clear()
    hud.setArena(next, Boolean(connection))
    death.update(arena, false)
    element('game').dataset.mode = connection ? 'ffa' : practice ? 'practice' : 'menu'
    text(element('pause-title'), online ? 'Multiplayer' : practice ? 'Practice' : 'Bedlock')
    element('room-tools').hidden = !online
    element('round-lobby').hidden = ready.hidden = !online
    element('invite-field').hidden = true
    invite.textContent = 'Copy invite'
    join.hidden = practiceButton.hidden = practiceBattle.hidden = Boolean(connection) || practice
    element('practice-side-label').hidden = Boolean(connection) || practice
    reset.hidden = element('practice-drill-control').hidden = element('practice-sparring-control').hidden = element('practice-weapon').hidden = element('practice-abilities').hidden = element('pilot-tuning').hidden = !practice
    practiceWeapon.value = next.weapon.arsenal.secondary?.weapon ?? ''
    practiceAbilities.forEach((select, index) => { select.value = next.abilities.slots[index] ?? '' })
    restart.hidden = !connection?.isSolo
    leave.hidden = !connection && !practice
    netStatus.hidden = !online
    text(playLabel, connection || practice ? 'Resume' : 'Play')
    play.hidden = online
    element('solo-settings').hidden = online || practice
    play.disabled = reset.disabled = join.disabled = practiceButton.disabled = practiceBattle.disabled = false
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
    text(element('pause-title'), finished ? name ? `${name} earned the mech` : 'Round complete'
      : solo ? 'Paused' : 'Multiplayer')
    text(element('lobby-status'), counting ? `Round begins in ${Math.ceil(state.remaining)}`
      : finished ? state.result ? `${state.result.winner === 'pilots' ? 'Pilots win' : state.result.winner === 'mech' ? 'Mech wins' : 'Draw'} · ${name ?? 'Pilot'} as mech · ${state.result.mechKills} mech kills`
        : 'Round complete'
        : selecting ? name ? `${name} · transformation` : 'Mech transformation'
        : `${players.length} / 8 connected · ${state.ready.length} ready`)
    text(element('selection-name'), selecting ? name ? `${name} earned the mech` : 'Round complete' : '')
    element('selection').hidden = !selecting
    text(playLabel, entered ? 'Resume' : 'Enter match')
    text(ready, finished ? hasVoted ? 'Cancel rematch vote' : 'Vote rematch' : hasVoted ? 'Cancel ready' : 'Ready')
    if (roster.hidden || state.status === 'live' || boss) return
    const signature = state.ranking.map(({ id, chips, kills, deaths }) =>
      `${id}/${chips}/${kills}/${deaths}/${state.ready.includes(id)}`).join(',') + '/' + state.status
    if (signature === rosterSignature) return
    rosterSignature = signature
    roster.replaceChildren(...state.ranking.map(rank => {
      const row = document.createElement('li')
      const label = document.createElement('strong')
      const value = document.createElement('span')
      label.textContent = playerLabel(rank.id) ?? rank.id
      value.textContent = finished ? `${rank.chips} chips · ${rank.kills} K / ${rank.deaths} D · ${Math.round(state.result?.damage[rank.id] ?? 0)} boss dmg`
        : state.ready.includes(rank.id) ? 'Ready' : 'Joined'
      row.append(label, value)
      return row
    }))
  }

  function receive(snapshot: MatchSnapshot, snapped: boolean) {
    if (snapped) previous.copy(arena.movement.position)
    else previous.add(arena.movement.position).sub(current)
    current.copy(arena.movement.position)
    const state = snapshot.ffa
    if (round !== state.round) {
      round = state.round
      followed = undefined
      input.yaw = arena.aim.input.yaw
      input.pitch = arena.aim.input.pitch
      runner.resetCombatPose()
      field.update([], [], [], [], 0, 0, camera.view.quaternion)
      field.deliveries([], 0, 0, 0)
    }
    hud.score(state.ranking, snapshot.operators, arena.id, state.result?.damage)
    hud.match(state, snapshot.credits)
    if (debug.checked && state.bots) botTable(state.bots)
    deathKiller = arena.life.killer === 'fall' ? 'Fall' : arena.life.killer === arena.id ? 'Self damage'
      : arena.life.killer ? playerLabel(arena.life.killer) ?? 'Opponent' : undefined
    for (const event of snapshot.progression) {
      field.event(event)
      audio.progression(event, spectating?.position ?? arena.movement.position, input.facing())
      if (event.type === 'pickup') {
        hud.showNotice(event.kind === 'chip' ? 'Upgrade chip collected' : event.kind === 'credits' ? 'Credits collected'
          : event.kind === 'health' ? 'Health restored' : event.kind === 'ability'
            ? pilotAbilities[event.ability].name + ' equipped' : 'Secondary equipped', performance.now())
      }
    }
    syncLobby(state, snapshot.operators)
    if (priorStatus !== state.status && state.status === 'finished') {
      if (input.locked) document.exitPointerLock()
      hud.showScore(false)
      const action = connection?.isSolo ? restart : ready
      action.focus()
    }
    priorStatus = state.status
  }

  function handlers(): Parameters<typeof MatchConnection.solo>[0] {
    return {
      ready(next) {
        const player = connection?.operators.find(actor => actor.id === next.id)
        switchArena(next)
        text(element('room-code'), 'Room ' + (connection?.code ?? ''))
        if (connection && !connection.isSolo) ready.focus()
      },
      snapshot: receive,
      event(event, phase, owner) {
        if (connection?.isSolo && connection.speed > 4 && phase === 'remote') return
        handleEvent(event, performance.now(), phase, owner)
      },
      closed() { exit(true) },
    }
  }

  function restartSolo() {
    if (!connection?.isSolo) return
    void lock()
    options = readOptions()
    updateSettings()
    message.hidden = true
    clock.reset()
    input.clear()
    connection.restart(options)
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
    play.focus()
  }

  function resetJoin() { text(joinLabel, pilotInvite ? 'Join multiplayer invite' : 'Multiplayer') }

  play.onclick = () => {
    if (connection || practice) {
      void lock()
      return
    }
    connection = MatchConnection.solo(handlers())
    restartSolo()
  }
  practiceButton.onclick = () => {
    practice = true
    switchArena(range)
    void lock()
  }
  practiceBattle.onclick = () => {
    practice = false
    connection = MatchConnection.practiceBattle(handlers(), practiceSide.value as 'pilot' | 'mech')
    options = undefined
    if (connection.arena) switchArena(connection.arena)
    void lock()
  }
  practiceWeapon.onchange = () => {
    if (!practice) return
    setSecondary(range, practiceWeapon.value ? practiceWeapon.value as SecondaryWeapon : undefined)
    hud.update()
  }
  const resetRange = () => {
    resetPractice(range)
    for (const { event } of rangeWorld.events.splice(0)) handleEvent(event, performance.now())
    hud.update()
  }
  reset.onclick = resetRange
  const practiceDrill = element<HTMLSelectElement>('practice-drill')
  practiceDrill.onchange = () => {
    if (!Object.hasOwn(sluicePracticeStarts, practiceDrill.value)) return
    const { spawn, yaw } = sluicePracticeStarts[practiceDrill.value as keyof typeof sluicePracticeStarts]
    range.spawn.position = spawn
    range.spawn.yaw = yaw
    resetRange()
  }
  const practiceSparring = element<HTMLSelectElement>('practice-sparring')
  practiceSparring.onchange = () => {
    range.world.dummies.get('range')!.practiceBehavior = practiceSparring.value === 'sparring' ? 'sparring' : 'static'
    resetRange()
  }
  restart.onclick = restartSolo
  element('new-seed').onclick = () => { seed.value = newSeed(); updateSettings() }
  for (const control of [seed, starter, experimental, botCount, botMelee, difficulty, speed, debug]) control.onchange = updateSettings
  ready.onclick = () => { if (connection?.ffa) connection.ready(!connection.ffa.ready.includes(arena.id)) }
  leave.onclick = () => exit(false)

  join.onclick = async () => {
    play.disabled = join.disabled = practiceButton.disabled = true
    text(joinLabel, 'Connecting…')
    message.hidden = true
    try {
      const endpoint = import.meta.env.VITE_BEDLOCK_ENDPOINT || `${location.protocol}//${location.hostname}:2567`
      const callbacks = handlers()
      let joining: MatchConnection | undefined
      joining = await MatchConnection.connect(endpoint, pilotInvite, {
        ...callbacks, closed() { if (connection === joining) callbacks.closed() },
      })
      connection = joining
    } catch {
      message.hidden = false
      message.textContent = pilotInvite ? 'Could not join this room.' : 'Could not connect to the game server.'
      play.disabled = join.disabled = practiceButton.disabled = false
      resetJoin()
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
    if (typeof saved.parry === 'string' && /^Key[A-Z]$/.test(saved.parry)) input.parryCode = saved.parry
    if (typeof saved.cancel === 'string' && /^Key[A-Z]$/.test(saved.cancel)) input.cancelCode = saved.cancel
    input.castModes.forEach((_, index) => {
      if (castModes.includes(saved.modes?.[index])) input.castModes[index] = saved.modes[index]
    })
  } catch { /* Use defaults when settings cannot be read. */ }
  function saveCasting() {
    try {
      localStorage.setItem(castSettingsKey, JSON.stringify({
        parry: input.parryCode, cancel: input.cancelCode, modes: input.castModes,
      }))
    } catch { /* The bindings still apply to this session. */ }
  }
  for (const [action, control, hint] of [
    ['parryCode', 'bind-parry', 'parry-key'], ['cancelCode', 'bind-cancel', 'cancel-key'],
  ] as const) {
    const button = element<HTMLButtonElement>(control)
    const update = (code: string) => {
      text(button, code.slice(3))
      text(element(hint), code.slice(3))
      if (action === 'parryCode') hud.parryKey = code.slice(3)
    }
    update(input[action])
    button.onclick = () => {
      text(button, 'Press an unused letter')
      input.bind(action, code => { update(code); saveCasting() })
    }
  }
  input.castModes.forEach((mode, slot) => {
    const label = document.createElement('label')
    label.textContent = `Slot ${slot + 1}`
    const select = document.createElement('select')
    castModes.forEach((value, index) => {
      select.add(new Option(['Hold and release', 'Instant cast', 'Press twice'][index], value))
    })
    select.value = mode
    select.onchange = () => {
      const value = castModes.find(value => value === select.value)
      if (!value) return
      input.clearAim()
      input.castModes[slot] = value
      saveCasting()
    }
    label.append(select)
    element('cast-settings').append(label)
  })
  slider('pilot-gravity', value => {
    rangeTuning.gravity = value
    rangeTuning.jumpHeight = 49 / (2 * value)
    return `${value} m/s²`
  })
  slider('pilot-thrust', value => {
    rangeTuning.rocket.acceleration = value
    return `${value} m/s²`
  })

  const resize = () => {
    camera.view.aspect = canvas.clientWidth / canvas.clientHeight
    camera.view.updateProjectionMatrix()
    stage.resize(canvas.clientWidth, canvas.clientHeight)
  }
  window.addEventListener('resize', resize)
  resize()
  switchArena(range)
  resetJoin()
  if (review) {
    connection = MatchConnection.practiceBattle(handlers(), 'pilot')
    if (connection.arena) switchArena(connection.arena)
    input.yaw = review.yaw
    element('player-hud').hidden = true
  }

  let last = performance.now()
  let lastHud = last
  let reviewFramed = false
  renderer.setAnimationLoop(now => {
    const elapsed = skipElapsed ? 0 : Math.min(0.15, Math.max(0, (now - last) / 1000))
    skipElapsed = false
    last = now
    connection?.advanceView(now)
    const state = connection?.ffa
    const live = state?.status === 'live'
    const boss = state?.status === 'boss'
    const selecting = state?.status === 'transition'
    const dead = isDead(arena.vitals)
    const simulate = connection?.isSolo ? Boolean(selecting || (live || boss) && (input.locked || dead))
      : Boolean(connection?.arena || practice && (input.locked || dead))
    const blend = simulate && !review ? clock.advance(elapsed, () => {
      previous.copy(current)
      const warps = arena.abilities.warps
      updateCastContext()
      const command = { movement: input.sample(), combat: input.sampleCombat(), aim: input.sampleAim() }
      if (connection) connection.step(command, input.locked && !watching)
      else stepPilot(arena, command)
      current.copy(arena.movement.position)
      if (arena.abilities.warps !== warps || length(minus(current, previous)) > 2) previous.copy(current)
      for (const { event } of rangeWorld.events.splice(0)) handleEvent(event, now)
    }, connection?.speed) : 1
    connection?.flushSolo()
    const remote = connection?.remoteOperators() ?? []
    rendered.lerpVectors(previous, current, blend)
    connection?.applyCorrection(rendered, elapsed)
    const candidates = watching && live ? availableSpectators() : []
    const target = candidates.find(player => player.id === followed) ?? candidates[0]
    followed = target?.id
    spectating = target && (remote.find(player => player.id === target.id && player.health > 0) ?? target)
    const weapon = activeSlot(arena.weapon.arsenal).weapon
    const aim = camera.update(rendered, arena, input, elapsed, weapon)
    if (spectating) camera.spectate(spectating, arena, elapsed)
    let viewElapsed = elapsed
    if (review) {
      viewElapsed = reviewFramed ? 0 : 1
      reviewFramed = true
      review.frame(camera.view)
      rendered.fromArray(review.pilot)
    }
    const m = arena.movement
    const rocket = m.rocket
    const alive = !isDead(arena.vitals)
    if (arena.role === 'mech') {
      runner.visible(false)
      mechView.update({ position: rendered, velocity: m.velocity, aim: arena.aim.input, health: arena.vitals.value,
        maxHealth: arena.vitals.max }, elapsed)
    } else {
      if (mechView.root.visible) mechView.hide()
      runner.visible(true)
      runner.setWeapon(weapon)
      runner.update(rendered, { height: m.height, velocity: m.velocity, grounded: review?.grounded ?? m.grounded,
        boost: rocket.direction,
        plunging: rocket.plunge > 0 }, input.yaw, aim, viewElapsed, alive, reloadRemaining(arena) > 0, chargingMelee(arena),
      m.grounded ? rendered : groundAt(rendered), input.aiming, groundAt)
    }
    opponents.update(remote, camera.view.quaternion, viewElapsed, groundAt)
    abilityView.update(arena, rendered, remote, now, connection?.presentationTick ?? arena.world.tick)
    effects.update(elapsed, camera.view.quaternion, blend)
    const fieldState = connection?.ffa
    field.deliveries(fieldState?.deliveries ?? [], now,
      review || connection?.isSolo && !simulate ? 0 : elapsed * (connection?.speed ?? 1), elapsed)
    field.update(fieldState?.pickups ?? [], fieldState?.supplies ?? [], remote,
      projectilesFor(arena).launcher, now, elapsed, camera.view.quaternion, projectilesFor(arena).mech)
    const debugVisible = Boolean(connection?.isSolo && debug.checked && input.locked)
    element('bot-debug').hidden = !debugVisible
    field.routes(debugVisible && showRoutes ? state?.bots : undefined)
    if (debugVisible) text(element('debug-match'), `Seed ${options?.seed} · ${options?.difficulty} · ${connection?.speed}×`)

    const gameplay = !review && (live || boss || practice) && alive && input.locked && !spectating
    hud.visible(Boolean(gameplay), arena.role === 'mech')
    updateCastContext()
    const pending = gameplay ? input.pending : undefined
    const previewAim = input.sampleAim()
    const targetsInView = pending?.ability === 'knockdown' ? lockCandidates(remote) : []
    const pinned = input.targetHint
    let preview = pending && solveCast(arena, pending.ability, previewAim, targetsInView, pinned)
    if (pinned && !preview?.target) preview = pending && solveCast(arena, pending.ability, previewAim, targetsInView)
    const shownTarget = hud.abilityTarget(pending?.slot ?? -1, preview?.target, camera.view, preview?.reason)
    input.targetHint = shownTarget?.id
    abilityView.preview(arena, preview)
    const estimate = preview?.damage === undefined ? undefined : `Estimated slam damage · ${preview.damage}`
    hud.casting(pending?.slot, preview?.reason ?? estimate)
    element('game').dataset.spectating = String(Boolean(spectating))
    element('pilot-round').hidden = !(live || selecting) || (!input.locked && !dead && !selecting)
    element('boss-hud').hidden = !boss || Boolean(review)
    if (boss && state) {
      const mech = connection?.operators.find(player => player.id === state.candidate)
      const remaining = Math.ceil(state.remaining)
      text(element('boss-time'), `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`)
      text(element('boss-health-number'), `${Math.ceil(state.bossHealth)} / ${state.bossMaxHealth}`)
      element<HTMLElement>('boss-health-fill').style.scale = `${state.bossMaxHealth ? state.bossHealth / state.bossMaxHealth : 0} 1`
      const cooldown = (seconds: number) => seconds > 0 ? `${seconds.toFixed(1)}s` : 'ready'
      const heat = Math.round(state.mechHeat)
      text(element('mech-heat'), `${heat}%`)
      element<HTMLElement>('mech-heat-fill').style.scale = `${heat / 100} 1`
      text(element('mech-volley'), cooldown(state.mechVolleyReady).toUpperCase())
      text(element('mech-melee'), cooldown(state.mechCloseReady).toUpperCase())
      text(element('boss-role'), arena.id === state.candidate
        ? 'LMB cannon · RMB volley · F melee · Shift boost'
        : (() => {
          const target = mech && vec(mech.position.x - rendered.x, 0, mech.position.z - rendered.z)
          const degrees = target ? (Math.atan2(-target.x, -target.z) - input.yaw) * 180 / Math.PI : 0
          const bearing = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((degrees + 360) % 360) / 45) % 8]
          const range = mech ? Math.round(Math.hypot(mech.position.x - rendered.x, mech.position.z - rendered.z)) : 0
          return `PILOT TEAM · Boss ${bearing} / ${range} m · Mech damage is shared`
        })())
      text(element('boss-label'), mech ? `${pilotName(mech.seat, mech.id, arena.id)} · MECH` : 'MECH')
    }
    death.update(arena, Boolean(live || boss || practice), live ? connection?.credits : undefined, deathKiller, state?.experimentalAbilities)
    pause.hidden = Boolean(review) || (input.locked || !death.panel.hidden) && priorStatus !== 'finished'
    hud.animate(now, camera.view.fov, canvas.clientHeight, input.aiming, weapon)
    audio.updateBoost(Boolean(input.locked && alive && rocket.boosting && !spectating && (live || practice)))
    if (now - lastHud > 42) {
      hud.update()
      hud.abilityPickup(fieldState?.pickups ?? [])
      if (connection && !connection.isSolo) {
        text(element('network-population'), live ? 'Match in progress' : `${connection.operators.length} / 8 · Round ${state?.round ?? 1}`)
        netStatus.dataset.ready = String(Boolean(live))
        text(element('network-rtt'), connection.rtt === undefined ? '' : `${connection.rtt} ms`)
      }
      lastHud = now
    }
    stage.render(camera.view, now * .001)
  })
}

start().catch(error => {
  console.error(error)
  if (search.get('lookdev') === 'character') {
    const status = document.createElement('p')
    status.className = 'character-controls'
    status.setAttribute('role', 'alert')
    status.textContent = 'Could not initialize character look development. Check WebGL 2 support and reload.'
    canvas.parentElement!.append(status)
    return
  }
  playLabel.textContent = 'Unavailable'
  message.hidden = false
  message.textContent = 'Could not initialize the arena. Check WebGL 2 support and reload the game.'
})
