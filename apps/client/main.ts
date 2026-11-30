import './style.css'
import RAPIER from '@dimforge/rapier3d-compat'
import { Vector3 } from 'three'
import { vesperItems } from '../../packages/content/items/vesper'
import { botDifficulties, type MatchState, type SoloOptions } from '../../packages/shared/match/protocol'
import { clamp } from '../../packages/shared/combat/rules'
import { facingOf } from '../../packages/shared/combat/aim'
import { sandboxItems } from '../../packages/content/items/sandbox'
import { playground, spawn, trainingTargets } from '../../packages/content/maps/playground'
import { pilotRangeSpawn, pilotRangeTargets, yardBoxes } from '../../packages/content/maps/yard'
import { pilotWeapons, type SecondaryWeapon } from '../../packages/content/weapons/pilot'
import { activeSlot } from '../../packages/shared/combat/pilot'
import type { FfaState } from '../../packages/shared/match/ffa'
import { CombatArena, type CombatEvent } from '../../packages/shared/combat/arena'
import { length, minus } from '../../packages/shared/movement/math'
import { FixedClock } from '../../packages/shared/movement/clock'
import { pilotMovement } from '../../packages/shared/movement/pilot'
import { createStage } from '../../packages/shared/physics/stage'
import { scrimSeats, type OperatorState } from '../../packages/shared/scrim/protocol'
import { GameAudio } from './audio'
import { FollowCamera } from './camera'
import { CombatView } from './combat-view'
import { Input } from './input'
import { makeStage } from './environment/stage'
import { style } from './environment/palette'
import { buildVesper, factions } from './environment/vesper'
import { MatchHud } from './match-ui'
import { MatchWorld } from './match-world'
import { buildYard } from './environment/yard'
import { buildFlightYard } from './environment/flight-yard'
import { FlightView } from './flight-view'
import { drawRunners, Runner } from './rendering'
import { OpponentViews } from './scrim-view'
import { predicts, ScrimConnection, type EventPhase, type OnlineMode } from './scrim'
import { Shop } from './shop'
import { element, Hud } from './ui'

const canvas = element<HTMLCanvasElement>('view')
const play = element<HTMLButtonElement>('play')
const playLabel = element('play-label')
const pause = element('pause')
const message = element('pause-message')
const search = new URL(location.href).searchParams
const legacy = search.get('mode') === 'patron' || search.has('match')
const defaultMode = legacy ? 'match' : 'ffa'
const setText = (node: HTMLElement, value: string) => { if (node.textContent !== value) node.textContent = value }

async function start() {
  await RAPIER.init()
  const stage = makeStage(canvas, legacy ? buildYard : buildFlightYard, legacy ? [0, 0, -10] : [0, 0, 0])
  const { scene, renderer } = stage
  const events: CombatEvent[] = []
  const legacyRange = new CombatArena(createStage(playground), spawn, trainingTargets, sandboxItems,
    event => events.push(event), true)
  const rangeTuning = { ...pilotMovement, rocket: { ...pilotMovement.rocket } }
  const flightRange = new CombatArena(createStage(yardBoxes), pilotRangeSpawn, pilotRangeTargets, [],
    event => events.push(event), true, undefined, { pilot: true, pilotTuning: rangeTuning })
  const solo = legacy ? legacyRange : flightRange
  let arena = solo
  let online: ScrimConnection | undefined
  const runner = new Runner(scene)
  const effects = new CombatView(scene, arena)
  const hud = new Hud(arena)
  const scrimOpponents = new OpponentViews(scene, legacyRange.loadout.catalog)
  const matchOpponents = new OpponentViews(scene, new Map(vesperItems.map(item => [item.id, item])), true)
  const flightOpponents = new OpponentViews(scene, new Map(), true)
  let opponents = scrimOpponents
  const matchHud = new MatchHud()
  const matchWorld = new MatchWorld(scene, stage.materials)
  const flightWorld = new FlightView(scene)
  const pilotRound = element('pilot-round')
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
  const joinLabel = element('join-label')
  const leave = element<HTMLButtonElement>('leave-scrim')
  const invite = element<HTMLButtonElement>('invite-scrim')
  const joinMatch = element<HTMLButtonElement>('join-match')
  const matchLabel = element('join-match-label')
  const practiceButton = element<HTMLButtonElement>('practice')
  const rangeSwitch = element<HTMLButtonElement>('range-switch')
  const practiceWeapon = element<HTMLSelectElement>('practice-secondary')
  for (const [id, weapon] of Object.entries(pilotWeapons)) {
    if (id !== 'rifle') practiceWeapon.add(new Option(weapon.name, id))
  }
  const restartButton = element<HTMLButtonElement>('restart-solo')
  const seed = element<HTMLInputElement>('solo-seed')
  const botCount = element<HTMLInputElement>('solo-count')
  const difficulty = element<HTMLSelectElement>('solo-difficulty')
  const speed = element<HTMLSelectElement>('solo-speed')
  const botDebug = element<HTMLInputElement>('solo-debug')
  let practice = false
  let watchingBots = false
  let showingRoutes = false
  let soloOptions: SoloOptions | undefined
  const newSeed = () => String(crypto.getRandomValues(new Uint32Array(1))[0])
  seed.value = newSeed()
  try {
    const saved = JSON.parse(localStorage.getItem('bedlock-solo') ?? '{}')
    if (typeof saved.seed === 'number') seed.value = saved.seed
    if (typeof saved.bots === 'number') botCount.value = saved.bots
    if (botDifficulties.includes(saved.difficulty)) difficulty.value = saved.difficulty
    if ([0.5, 1, 2, 4, 8, 16, 32].includes(saved.speed)) speed.value = saved.speed
    botDebug.checked = saved.debug === true
  } catch { /* Settings are optional if storage is unavailable. */ }

  function readSoloOptions(): SoloOptions {
    const options = {
      seed: Math.trunc(clamp(seed.valueAsNumber || 0, 0, 0xffffffff)),
      bots: Math.trunc(clamp(botCount.valueAsNumber || 7, 1, 7)),
      difficulty: botDifficulties.find(value => value === difficulty.value) ?? 'Normal',
    } satisfies SoloOptions
    seed.value = String(options.seed)
    botCount.value = String(options.bots)
    return options
  }

  function saveSettings() {
    const selected = readSoloOptions()
    try {
      localStorage.setItem('bedlock-solo', JSON.stringify({ ...selected, speed: Number(speed.value), debug: botDebug.checked }))
    } catch { /* The current session can still use these settings. */ }
  }

  const roundReady = element<HTMLButtonElement>('round-ready')
  const scrimInvite = search.get('scrim')
  const matchInvite = search.get('match')
  const pilotInvite = search.get('ffa')
  const netStatus = element('scrim-status')
  const population = element('scrim-population')
  const rtt = element('scrim-rtt')
  let entered = false
  let ignoreElapsed = true
  let openedFromPlay = false
  let soloAim = arena.aimInput
  let spectating: OperatorState | undefined
  let followed: string | undefined
  let matchRound = 0
  let priorStatus: MatchState['status'] | undefined
  let ownSeat = 0
  let rosterSignature = ''

  function availableSpectators() {
    return online?.operators.filter(player => player.id !== online?.id && player.health > 0)
      .sort((a, b) => a.seat - b.seat) ?? []
  }

  function cycleSpectator(direction: number) {
    if ((!arena.player.dead && !watchingBots) || (online?.ffa ?? online?.match)?.status !== 'live') return
    const candidates = availableSpectators()
    if (!candidates.length) return
    const index = candidates.findIndex(player => player.id === followed)
    followed = candidates[(Math.max(0, index) + direction + candidates.length) % candidates.length].id
  }

  const input = new Input(canvas, locked => {
    if (!online || online.isSolo) {
      clock.reset()
      ignoreElapsed = true
      previous.copy(current)
      arena.clearBufferedInput()
    }
    pause.hidden = locked || !shop.panel.hidden
    hud.visible(locked && !spectating)
    if (locked) {
      entered = true
      play.blur()
      message.hidden = true
      return
    }
    if (entered) {
      if (online?.match) syncLobby(online.match)
      else if (online?.ffa) syncPilotLobby(online.ffa, online.operators)
      else {
        element('pause-title').textContent = online ? 'Scrim' : 'Paused'
        playLabel.textContent = 'Resume'
      }
      if (shop.panel.hidden) (play.hidden && online?.isSolo ? restartButton : play).focus()
    }
  }, code => {
    if (code === 'KeyC') input.shoulder *= -1
    if (code === 'KeyH') element('telemetry').hidden = !element('telemetry').hidden
    if (!arena.arsenal && (code === 'KeyB' || code === 'KeyE' && online?.match?.shop)) openShop()
    if (online?.isSolo) {
      if (code === 'F2') {
        botDebug.checked = !botDebug.checked
        updateSoloTools()
      }
      if (code === 'F3') restartSolo()
      if (code === 'F4') {
        watchingBots = !watchingBots
        if (watchingBots && !botDebug.checked) {
          botDebug.checked = true
          updateSoloTools()
        }
      }
    }
    if (code === 'KeyM' && online?.match) matchHud.toggleMap()
    if (code === 'KeyM' && online?.ffa && botDebug.checked) showingRoutes = !showingRoutes
    if (code === 'BracketLeft') cycleSpectator(-1)
    if (code === 'BracketRight') cycleSpectator(1)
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
    if (online?.match && !online.match.shop) {
      if (input.locked && online.match.status === 'live' && !arena.player.dead) {
        matchHud.notice('Visit your base shop or a neutral shop', performance.now())
      }
      return
    }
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
    if (phase === 'confirmed' && event.type !== 'shot' && predicts(event)) return
    if (own && 'source' in event && event.source === owner) event = { ...event, source: 'player' }
    if (own && event.type === 'respawn') {
      input.yaw = arena.arsenal ? arena.aimInput.yaw : arena.spawnYaw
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
    audio.event(event, spectating?.position ?? movement.position, spectating ? facingOf(spectating.aim.yaw) : input.facing(), phase)
  }

  function switchArena(next: CombatArena, faction?: number) {
    arena = next
    const connected = Boolean(online)
    const relay = connected && online?.mode === 'match'
    const pilot = Boolean(next.arsenal)
    const aim = connected || practice ? next.aimInput : soloAim
    input.pilot = pilot
    input.clear()
    opponents.update([], camera.view.quaternion, 0)
    opponents = pilot ? flightOpponents : relay ? matchOpponents : scrimOpponents
    stage.setLevel(pilot ? buildFlightYard : relay ? buildVesper : buildYard, pilot || relay ? [0, 0, 0] : [0, 0, -10],
      relay ? 175 : pilot ? 61 : undefined, relay ? style.shadow.cityResolution : undefined)
    matchHud.reset()
    showingRoutes = false
    rosterSignature = ''
    flightWorld.update([], [], [], 0)
    matchRound = 0
    priorStatus = undefined
    spectating = followed = undefined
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
    runner.outlined = Boolean(relay)
    runner.equip(next.loadout.items)
    effects.setArena(next, !connected)
    hud.setArena(next, connected, Boolean(relay))
    shop.setArena(next)
    element('game').dataset.mode = pilot ? 'ffa' : relay ? 'match' : connected ? 'scrim' : 'yard'
    element('pause-title').textContent = pilot && connected ? 'Free-for-all' : relay ? 'Match' : connected ? 'Scrim' : practice ? 'Practice' : 'Bedlock'
    element('pilot-controls').hidden = !pilot
    element('legacy-controls').hidden = pilot
    element('room-tools').hidden = !connected || Boolean(online?.isSolo)
    element('round-lobby').hidden = roundReady.hidden = !relay && !(pilot && connected && !online?.isSolo)
    pilotRound.hidden = true
    element('lobby-roster').hidden = Boolean(online?.isSolo)
    element('invite-field').hidden = true
    invite.textContent = 'Copy invite'
    joinMatch.hidden = practiceButton.hidden = connected || practice
    join.hidden = connected || practice || !legacy && !scrimInvite
    reset.hidden = !practice || connected
    rangeSwitch.hidden = !practice || connected
    rangeSwitch.textContent = pilot ? 'Training sandbox' : 'Pilot range'
    element('practice-weapon').hidden = !practice || !pilot || connected
    element('pilot-tuning').hidden = !practice || !pilot || connected
    if (practice && next.arsenal) practiceWeapon.value = next.arsenal.secondary?.weapon ?? ''
    restartButton.hidden = !online?.isSolo
    leave.hidden = !connected && !practice
    netStatus.hidden = !connected || Boolean(online?.isSolo)
    leave.textContent = 'Main menu'
    playLabel.textContent = connected || practice ? 'Resume' : 'Play'
    play.hidden = Boolean(relay || pilot && connected && !online?.isSolo)
    open.hidden = pilot || Boolean(relay) || (!connected && !practice)
    element('solo-settings').hidden = connected && !online?.isSolo
    play.disabled = open.disabled = reset.disabled = join.disabled = joinMatch.disabled = practiceButton.disabled = false
    element('game').dataset.spectating = 'false'
  }

  function syncLobby(state: MatchState) {
    const self = state.seats.find(player => player.id === arena.id)!
    const count = state.seats.filter(player => player.connected).length
    const ready = state.seats.filter(player => player.ready && player.connected).length
    const waiting = state.status === 'lobby'
    const counting = state.status === 'countdown'
    const finished = state.status === 'finished'
    ownSeat = self.seat
    if (online?.isSolo) {
      element('round-lobby').hidden = !finished
      element('lobby-roster').hidden = true
      roundReady.hidden = true
      play.hidden = finished
      open.hidden = finished
      open.disabled = !state.shop
      setText(playLabel, self.status === 'eliminated' ? 'Spectate' : 'Resume')
      setText(element('pause-title'), finished ? resultTitle(state, self.seat) : 'Paused')
      setText(element('lobby-status'), state.result === 'limit' ? 'Time limit' : 'Match complete')
      return
    }
    element('lobby-roster').hidden = false
    element('round-lobby').hidden = !(waiting || counting || finished)
    roundReady.hidden = !waiting && !finished
    play.hidden = waiting || finished
    open.hidden = state.status !== 'live'
    open.disabled = !state.shop
    setText(roundReady, finished ? self.ready ? 'Cancel rematch vote' : 'Vote rematch'
      : self.ready ? 'Cancel ready' : 'Ready')
    setText(playLabel, self.status === 'eliminated' ? 'Spectate' : entered ? 'Resume' : 'Enter match')
    if (waiting || counting) {
      setText(element('pause-title'), 'Multiplayer')
      setText(element('lobby-status'), counting ? 'Round begins in ' + Math.ceil(state.countdown)
        : `${count} / 8 connected · ${ready} ready`)
    } else if (finished) {
      const title = resultTitle(state, self.seat)
      setText(element('pause-title'), title)
      const faction = state.winner === null ? 'No survivors' : factions[state.winner].marker + ' ' + factions[state.winner].name
      setText(element('lobby-status'), `${faction} · ${state.result === 'limit' ? 'Time limit' : 'Round complete'} · Rematch ${ready} / ${count}`)
    } else setText(element('pause-title'), 'Multiplayer')
  }

  function resultTitle(state: MatchState, seat: number) {
    return state.winner === null ? 'Draw' : state.winner === seat ? 'Victory' : factions[state.winner].name + ' wins'
  }

  function syncPilotLobby(state: FfaState, players: readonly OperatorState[]) {
    const solo = Boolean(online?.isSolo)
    const finished = state.status === 'finished'
    const waiting = state.status === 'lobby'
    const counting = state.status === 'countdown'
    const ready = state.ready.includes(arena.id)
    const winner = players.find(player => player.id === state.winner)
    const roster = element('lobby-roster')
    element('round-lobby').hidden = solo ? !finished : !(waiting || counting || finished)
    roster.hidden = solo && !finished
    roundReady.hidden = solo || !(waiting || finished)
    play.hidden = waiting || finished
    open.hidden = true
    setText(element('pause-title'), finished ? state.winner === arena.id ? 'Victory' : winner ? factions[winner.seat].name + ' wins' : 'Draw'
      : solo ? 'Paused' : 'Multiplayer')
    setText(element('lobby-status'), counting ? `Round begins in ${Math.ceil(state.countdown)}`
      : finished ? 'Free-for-all complete' : `${players.length} / 8 connected · ${state.ready.length} ready`)
    setText(playLabel, entered ? 'Resume' : 'Enter match')
    setText(roundReady, finished ? ready ? 'Cancel rematch vote' : 'Vote rematch' : ready ? 'Cancel ready' : 'Ready')
    if (roster.hidden || state.status === 'live') return
    const signature = players.map(player => `${player.id}/${player.kills}/${player.deaths}/${state.ready.includes(player.id)}`).join(',')
      + '/' + state.status
    if (signature === rosterSignature) return
    rosterSignature = signature
    roster.replaceChildren(...players.map(player => {
      const row = document.createElement('li')
      const name = document.createElement('strong')
      const value = document.createElement('span')
      name.textContent = factions[player.seat].name + (player.id === arena.id ? ' · You' : player.id.startsWith('bot-') ? ' · Bot' : '')
      value.textContent = finished ? `${player.kills} K / ${player.deaths} D` : state.ready.includes(player.id) ? 'Ready' : 'Joined'
      row.append(name, value)
      return row
    }))
  }

  function connectionHandlers(mode: OnlineMode): Parameters<typeof ScrimConnection.solo>[0] {
    const relay = mode === 'match'
    const pilot = mode === 'ffa'
    return {
      ready(next) {
        const connection = online
        if (!connection) return
        const own = connection.operators.find(operator => operator.id === next.id)!
        switchArena(next, (relay || pilot ? factions : scrimSeats)[own.seat].color)
        element('room-code').textContent = 'Room ' + connection.code
        if (!connection.isSolo) (relay || pilot ? roundReady : play).focus()
      },
      snapshot(snapshot, snapped) {
        if (snapped) previous.copy(arena.movement.position)
        else previous.add(arena.movement.position).sub(current)
        current.copy(arena.movement.position)
        if (snapshot.ffa) {
          const state = snapshot.ffa
          if (state.round !== matchRound) {
            matchRound = state.round
            followed = undefined
            input.yaw = arena.aimInput.yaw
            input.pitch = arena.aimInput.pitch
            runner.resetCombatPose()
            flightWorld.update([], [], [], 0)
          }
          const ranked = [...snapshot.operators].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.seat - b.seat)
          hud.updateScrimScore(ranked, arena.id)
          const rank = ranked.findIndex(player => player.id === arena.id) + 1
          const seconds = Math.ceil(state.remaining)
          setText(element('pilot-time'), `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`)
          setText(element('pilot-rank'), `${rank} / ${ranked.length} · ${arena.kills} K`)
          matchHud.debug(state)
          if (priorStatus !== state.status && state.status === 'finished') {
            if (input.locked) document.exitPointerLock()
            pause.hidden = false
          }
          const finished = priorStatus !== state.status && state.status === 'finished'
          priorStatus = state.status
          syncPilotLobby(state, ranked)
          if (finished) (online?.isSolo ? restartButton : roundReady).focus()
          return
        }
        if (!snapshot.match) {
          hud.updateScrimScore(snapshot.operators, arena.id)
          return
        }
        const state = snapshot.match
        if (state.round !== matchRound) {
          matchRound = state.round
          matchHud.reset()
          followed = undefined
          input.yaw = arena.spawnYaw
          input.pitch = arena.spawnPitch
          runner.resetCombatPose()
          runner.equip(arena.loadout.items)
          shop.setArena(arena)
          if (!shop.panel.hidden) closeShop(false)
          if (state.status === 'lobby' && input.locked) document.exitPointerLock()
        }
        matchHud.score(state, arena.id, arena)
        matchHud.debug(state)
        const now = performance.now()
        matchHud.messagesFor(state.events, now)
        audio.match(state.events, now)
        if (priorStatus !== state.status && state.status === 'finished') {
          if (input.locked) document.exitPointerLock()
          shop.close()
          pause.hidden = false
          const action = online?.isSolo ? restartButton : roundReady
          action.focus()
        }
        priorStatus = state.status
        syncLobby(state)
        if (!shop.panel.hidden) {
          if (arena.player.dead) closeShop(false)
          else shop.updateWallet()
        }
      },
      event(event, phase, owner) {
        if (online?.isSolo && online.speed > 4 && phase === 'remote') return
        handleEvent(event, performance.now(), phase, owner)
      },
      closed() { exitOnline(true) },
    }
  }

  async function joinOnline(mode: OnlineMode) {
    play.disabled = open.disabled = reset.disabled = join.disabled = joinMatch.disabled = practiceButton.disabled = true
    const label = mode === 'scrim' ? joinLabel : matchLabel
    const code = mode === 'ffa' ? pilotInvite : mode === 'match' ? matchInvite : scrimInvite
    label.textContent = 'Connecting…'
    message.hidden = true
    soloAim = input.sampleAim()
    try {
      const endpoint = import.meta.env.VITE_BEDLOCK_ENDPOINT || import.meta.env.VITE_SCRIM_ENDPOINT
        || `${location.protocol}//${location.hostname}:2567`
      let connection: ScrimConnection | undefined
      const handlers = connectionHandlers(mode)
      connection = await ScrimConnection.connect(endpoint, code, {
        ...handlers,
        closed() { if (connection && online === connection) handlers.closed() },
      }, mode)
      online = connection
    } catch {
      message.hidden = false
      message.textContent = code ? 'Could not join this room.' : 'Could not connect to the game server.'
      play.disabled = open.disabled = reset.disabled = join.disabled = joinMatch.disabled = practiceButton.disabled = false
      resetJoinLabels()
    }
  }

  function updateSoloTools() {
    if (online?.isSolo) {
      online.speed = Number(speed.value)
      online.setBotDebug(botDebug.checked)
      if (!botDebug.checked) watchingBots = false
      element('bot-debug').hidden = !botDebug.checked
    }
    saveSettings()
  }

  function restartSolo() {
    if (!online?.isSolo) return
    if (!input.locked) void lock()
    soloOptions = readSoloOptions()
    updateSoloTools()
    message.hidden = true
    clock.reset()
    input.clear()
    online.restart(soloOptions)
  }

  function resetJoinLabels() {
    joinLabel.textContent = scrimInvite ? 'Join scrim invite' : 'Scrim'
    matchLabel.textContent = matchInvite || pilotInvite ? 'Join multiplayer invite' : 'Multiplayer'
  }

  function exitOnline(disconnected: boolean) {
    const connection = online
    if (!connection && !practice) return
    online = undefined
    practice = watchingBots = false
    soloOptions = undefined
    element('bot-debug').hidden = true
    if (!disconnected) void connection?.leave()
    if (input.locked) document.exitPointerLock()
    shop.close()
    pause.hidden = false
    switchArena(solo)
    resetJoinLabels()
    message.hidden = !disconnected
    message.textContent = 'Lost connection to the ' + (connection?.mode === 'scrim' ? 'scrim.' : 'match.')
    play.focus()
  }

  play.addEventListener('click', () => {
    if (online || practice) {
      void lock()
      return
    }
    message.hidden = true
    soloAim = input.sampleAim()
    online = ScrimConnection.solo(connectionHandlers(defaultMode), defaultMode)
    restartSolo()
  })
  practiceButton.addEventListener('click', () => {
    practice = true
    switchArena(solo)
    void lock()
  })
  rangeSwitch.addEventListener('click', () => switchArena(arena === flightRange ? legacyRange : flightRange))
  practiceWeapon.addEventListener('change', () => {
    if (arena !== flightRange || !practice) return
    flightRange.setPracticeSecondary(practiceWeapon.value ? practiceWeapon.value as SecondaryWeapon : undefined)
    hud.update()
  })
  restartButton.addEventListener('click', restartSolo)
  element('new-seed').addEventListener('click', () => {
    seed.value = newSeed()
    saveSettings()
  })
  for (const control of [seed, botCount, difficulty]) control.addEventListener('change', saveSettings)
  for (const control of [speed, botDebug]) control.addEventListener('change', updateSoloTools)
  join.addEventListener('click', () => { void joinOnline('scrim') })
  joinMatch.addEventListener('click', () => { void joinOnline(defaultMode) })
  roundReady.addEventListener('click', () => {
    const self = online?.match?.seats.find(player => player.id === arena.id)
    if (self) online?.ready(!self.ready)
    if (online?.ffa) online.ready(!online.ffa.ready.includes(arena.id))
  })
  leave.addEventListener('click', () => exitOnline(false))
  invite.addEventListener('click', async () => {
    if (!online) return
    const url = new URL(location.href)
    url.searchParams.delete('scrim')
    url.searchParams.delete('match')
    url.searchParams.delete('ffa')
    url.searchParams.set(online.mode, online.code)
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
  slider('pilot-gravity', value => {
    rangeTuning.gravity = value
    rangeTuning.jumpHeight = 49 / (2 * value)
    return `${value} m/s²`
  })
  slider('pilot-thrust', value => {
    rangeTuning.rocket.acceleration = value
    return `${value} m/s²`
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
  switchArena(solo)
  resetJoinLabels()

  let last = performance.now()
  let lastHud = last
  renderer.setAnimationLoop(now => {
    const elapsed = ignoreElapsed ? 0 : Math.min(0.15, Math.max(0, (now - last) / 1000))
    ignoreElapsed = false
    last = now
    if (online?.arena) online.advanceView(now)
    const round = online?.ffa ?? online?.match
    const localActive = online?.isSolo && round?.status === 'live' && (input.locked || !shop.panel.hidden)
    const simulate = online?.isSolo ? localActive : input.locked || online?.arena
    const blend = simulate ? clock.advance(elapsed, () => {
      previous.copy(current)
      const command = { movement: input.sample(), combat: input.sampleCombat(), aim: input.sampleAim() }
      if (online) online.step(command, input.locked && !watchingBots)
      else arena.step(command)
      current.copy(arena.movement.position)
      if (length(minus(current, previous)) > 2) previous.copy(current)
      for (const event of events.splice(0)) handleEvent(event, now)
    }, online?.speed) : 1
    online?.flushSolo()
    rendered.lerpVectors(previous, current, blend)
    online?.applyCorrection(rendered, elapsed)
    const match = online?.match
    const ffa = online?.ffa
    const remote = online?.remoteOperators() ?? []
    if (round?.status === 'live' && (watchingBots || match && arena.player.dead && !arena.player.respawnAt)) {
      const candidates = availableSpectators()
      const target = candidates.find(player => player.id === followed) ?? candidates[0]
      followed = target?.id
      spectating = target && (remote.find(player => player.id === target.id && player.health > 0) ?? target)
    } else spectating = undefined
    element('game').dataset.spectating = String(Boolean(spectating))
    const aim = camera.update(rendered, arena, input, elapsed)
    const activePosition = spectating?.position ?? rendered
    const activeYaw = spectating?.aim.yaw ?? input.yaw
    if (spectating) camera.spectate(spectating, arena, elapsed)
    runner.reload(arena.reloadRemaining > 0)
    runner.pilotWeapon = arena.arsenal && activeSlot(arena.arsenal).weapon
    runner.update(rendered, arena.movement, aim, elapsed, camera.view.position.distanceTo(rendered),
      !arena.player.dead, arena.parrying, arena.chargingMelee)
    if (online?.arena) opponents.update(remote, camera.view.quaternion, elapsed)
    effects.update(elapsed, camera.view.quaternion, blend, rendered)
    matchWorld.update(match, now)
    flightWorld.update(ffa?.pickups ?? [], ffa ? remote : [], arena.arsenal?.projectiles ?? [], now)
    hud.animate(now, camera.view.fov, canvas.clientHeight, activeYaw, input.aiming)
    if (match) {
      const active = input.locked && match.status !== 'finished'
      const aimHud = element('aim-hud')
      const reticle = element('reticle')
      aimHud.hidden = reticle.hidden = !active || Boolean(spectating) || match.status !== 'live'
      matchHud.update(match, arena.id, arena, active, now, spectating?.seat)
      camera.view.updateMatrixWorld()
      if (active) matchHud.draw(match, ownSeat, camera.view, arena, activePosition, activeYaw)
    }
    if (ffa) {
      const live = input.locked && ffa.status === 'live'
      pilotRound.hidden = !live
      element('aim-hud').hidden = element('reticle').hidden = !live || Boolean(spectating) || arena.player.dead
    }
    if (now - lastHud > 42) {
      hud.update()
      if (online?.arena) {
        const ready = round ? round.status === 'live' : online.operators.length === 2
        const state = round ? round.status === 'live' ? 'Match in progress' : `${online.operators.length} / 8 · Round ${round.round}`
          : ready ? 'Opponent connected' : 'Waiting for opponent'
        const ping = online.rtt === undefined ? '' : `${online.rtt} ms`
        if (population.textContent !== state) population.textContent = state
        netStatus.dataset.ready = String(ready)
        if (rtt.textContent !== ping) rtt.textContent = ping
      }
      lastHud = now
    }
    const debug = online?.isSolo && botDebug.checked && input.locked
    flightWorld.routes(debug && showingRoutes ? ffa?.bots : undefined)
    element('bot-debug').hidden = !debug
    if (debug) setText(element('debug-match'), `Seed ${soloOptions?.seed} · ${soloOptions?.difficulty} · ${online?.speed}×`)
    drawRunners(scene)
    stage.render(camera.view, now)
  })
}

start().catch(error => {
  console.error(error)
  playLabel.textContent = 'Unavailable'
  message.hidden = false
  message.textContent = 'Could not initialize the 3D arena. A WebGL 2 browser is required.'
})
