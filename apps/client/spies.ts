import { floorPlan } from './spy-map'
import { Client } from '@colyseus/sdk'
import RAPIER from '@dimforge/rapier3d-compat'
import { Color, Scene } from 'three'
import { apexRelay, type Appearance, appearanceForId } from '../../packages/content/cosmetics/appearance'
import { defaultInfiltrationMap, infiltrationMap, rules as r } from '../../packages/content/match/spies'
import { gear, kits, mercWeapons, readLoadout, type Loadout } from '../../packages/content/match/infiltration-gear'
import { directionOf, facingOf } from '../../packages/shared/combat/aim'
import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import {
  behind,
  type Command,
  eye,
  idle,
  Infiltration,
  move,
  setGate,
  type SpyFrame,
} from '../../packages/shared/match/spies'
import { readProfiles } from '../../packages/shared/match/profiles'
import { confirmationKind, impactFeedback } from './impact-feedback'
import { FixedClock } from '../../packages/shared/movement/clock'
import { createMotor, setHeight, syncCollider } from '../../packages/shared/movement/motor'
import { createStage, groundPosition, hasClearPath } from '../../packages/shared/physics/stage'
import { length, minus, plus, scale, vec, type Vec3 } from '../../packages/shared/movement/math'
import { loadModels } from './assets/models'

import { GameAudio } from './audio'
import { FollowCamera } from './camera'
import { RagdollWorld } from './character/ragdoll-world'
import { interpolateMotion, serverEndpoint } from './network'
import { persistControls } from './developer-ui'
import { buildStation } from './environment/tideworks'
import { makeGameRenderer } from './game-renderer'
import { Input } from './input'
import { Menu } from './menu'
import { PilotView } from './pilot-view'
import { pilots } from './pilots'
import { loadAppearance } from './profile'
import { copyInvite, element, text } from './ui'
import { setupSpyVoice } from './spy-voice'
import './spies.css'

// Anchor the ink, HUD and team roster in Bedlock's pilot palette.
const teamSeat = (spy: boolean, slot: number) => (spy ? [6, 5] : [0, 3])[slot % 2]

function uniform(base: Appearance, spy: boolean): Appearance {
  if (!spy) {
    const relay = apexRelay(base)
    relay.items.shoes = { id: 'sneakers', tints: [5, 21] }
    for (const item of Object.values(relay.items)) item.tints = item.tints.map((t) => t === 7 ? 10 : t)
    return relay
  }
  return {
    ...base,
    base: 5,
    items: {
      top: { id: 'turtleneck', tints: [5, 21, 23] },
      bottoms: { id: 'joggers', tints: [4, 5, 21] },
      shoes: { id: 'sneakers', tints: [5, 21] },
      faceAccessory: { id: 'visor', tints: [23, 5, 21] },
    },
  }
}

function actor(scene: Scene, physics: RagdollWorld, base: Appearance, spy: boolean) {
  // Hide the entire presentation, including detached ink, shadow and weapon effects.
  const layer = new Scene()
  scene.add(layer)
  const view = new PilotView(layer, physics, uniform(base, spy), true)
  return { layer, view, spy, stride: 0, reach: 0, shot: 0, hurt: 0, takedown: 0, footstep: 0 }
}

export async function startSpies(canvas: HTMLCanvasElement, invite: string | null) {
  const menu = new Menu()
  menu.session('lobby', true)
  const brief = element('pause'), note = element('lobby-status'), play = element<HTMLButtonElement>('play')
  element('round-lobby').hidden = element('leave-match').hidden = false
  element('open-developer').hidden = element('pause-settings').hidden = true
  element('frame-counter').hidden = true
  element('leave-match').onclick = () => location.assign('./')
  text(element('pause-title'), 'Spies vs. Mercs')
  text(note, 'Loading infiltration…')
  const loadoutKey = 'bedlock-infiltration-kit'
  let loadout: Loadout = readLoadout(undefined)
  try { loadout = readLoadout(JSON.parse(localStorage.getItem(loadoutKey) ?? 'null')) } catch { /* use defaults */ }
  const params = new URLSearchParams(location.search)
  const role = params.get('role') === 'merc' ? 'merc' : 'spy'
  const skill = params.get('difficulty')
  const difficulty = skill === 'Easy' || skill === 'Hard' ? skill : 'Normal'
  const practice = !invite && params.get('mode') !== 'host'
  const hud = document.createElement('div')
  hud.id = 'ops'
  hud.innerHTML = `
    <canvas class="ops-plan" aria-label="Tactical map" hidden></canvas>
    <div class="ops-location"><b></b><span></span><small>Tab · Map</small></div>
    <div class="ops-round">
      <div><time></time><span></span></div>
      <div class="ops-objective"><b></b><span></span></div>
    </div>
    <div class="ops-link"></div>
    <div class="ops-grid"></div>
    <strong class="ops-prompt"></strong>
    <meter class="ops-progress" min="0" max="1" aria-label="Interaction progress" hidden></meter>
    <aside class="ops-contacts" aria-label="Sensor contacts"></aside>
    <div class="ops-vitals"><span>Health</span><b class="ops-light"></b><meter min="0" max="100" low="25" aria-label="Health"></meter></div>
    <div class="ops-equipment">
      <div class="ops-weapon"><b></b><span></span></div>
      <div class="ops-mode"></div>
      <ol aria-label="Equipment slots"></ol>
    </div>
    <footer></footer>`
  element('game').append(hud)
  const roleLabel = hud.querySelector<HTMLElement>('.ops-location b')!, area = hud.querySelector<HTMLElement>('.ops-location span')!
  const timer = hud.querySelector('time')!, leg = hud.querySelector<HTMLElement>('.ops-round span')!
  const objective = hud.querySelector<HTMLElement>('.ops-objective b')!, lives = hud.querySelector<HTMLElement>('.ops-objective span')!
  const prompt = hud.querySelector<HTMLElement>('.ops-prompt')!, progress = hud.querySelector<HTMLMeterElement>('.ops-progress')!
  const partner = hud.querySelector<HTMLElement>('.ops-link')!
  const grid = hud.querySelector<HTMLElement>('.ops-grid')!
  const sounds = hud.querySelector('aside')!, radio = hud.querySelector('footer')!
  const health = hud.querySelector<HTMLMeterElement>('.ops-vitals meter')!
  const lightStatus = hud.querySelector<HTMLElement>('.ops-light')!
  const equipment = hud.querySelector('.ops-equipment ol')!
  const weaponLabel = hud.querySelector<HTMLElement>('.ops-weapon b')!, ammo = hud.querySelector<HTMLElement>('.ops-weapon span')!
  const modeLabel = hud.querySelector<HTMLElement>('.ops-mode')!
  try {
    await Promise.all([RAPIER.init(), loadModels(['pilot', 'pilot-b', 'hair', 'drone', 'katana', 'rifle', 'smg', 'shotgun'])])
    const appearance = loadAppearance()
    const client = new Client(serverEndpoint())
    const room = practice ? undefined : invite
      ? await client.joinById(invite, { appearance, loadout })
      : await client.create('spies', {
        role, difficulty, appearance, loadout,
        interceptable: params.get('radio') === '1', map: params.get('map'),
      })
    if (room && room.name !== 'spies') {
      await room.leave()
      throw Error('Wrong room type')
    }
    const selectedMap = room ? infiltrationMap(await room.request('infiltration-map'))
      : infiltrationMap(params.get('map')) ?? defaultInfiltrationMap
    if (!selectedMap) {
      await room?.leave()
      throw Error('This infiltration map is unavailable')
    }
    const map = selectedMap
    const plan = hud.querySelector<HTMLCanvasElement>('.ops-plan')!
    const drawPlan = floorPlan(plan, map)
    let nextPlanUpdate = 0
    window.addEventListener('keyup', event => {
      if (event.code === 'Tab') plan.hidden = true
    })
    const { breaker, drop, name: mapName, roomName, sites, solids } = map
    const game = makeGameRenderer(canvas), scene = new Scene(), follow = new FollowCamera(), camera = follow.view
    camera.near = .035
    const station = buildStation(scene, map)

    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const physics = new RagdollWorld(solids), audio = new GameAudio()
    const actors = new Map<string, ReturnType<typeof actor>>()
    let profiles = new Map<string, Appearance>()
    const resize = () => {
      camera.aspect = innerWidth / innerHeight
      camera.updateProjectionMatrix()
      game.resize(innerWidth, innerHeight)
      station.ink?.resize(innerWidth, innerHeight)
    }
    resize()
    window.addEventListener('resize', resize)
    const terrain = createStage(solids), motor = createMotor(terrain, vec())
    const ground = (p: Vec3) => groundPosition(terrain, p, 10)
    const local = practice ? new Infiltration(difficulty, map) : undefined
    const id = room?.sessionId ?? 'local'
    local?.join(id, role === 'spy', loadout)
    const setup = document.createElement('details')
    setup.className = 'ops-kit'
    setup.innerHTML = '<summary>Loadouts</summary>'
    const applyKit = () => {
      localStorage.setItem(loadoutKey, JSON.stringify(loadout))
      local?.loadout(id, loadout)
      room?.send('loadout', loadout)
    }
    for (const role of ['spy', 'merc'] as const) {
      const field = document.createElement('fieldset')
      const legend = document.createElement('legend')
      text(legend, role === 'spy' ? 'Spy' : 'Merc')
      field.append(legend)
      const selects = loadout[role].map((item, i) => {
        const select = document.createElement('select')
        select.setAttribute('aria-label', legend.textContent + ' equipment ' + (i + 1))
        for (const option of kits[role]) select.add(new Option(gear[option].label, option, false, option === item))
        select.onchange = () => {
          const value = kits[role].find((option) => option === select.value)!
          const previous = loadout[role].indexOf(value)
          if (previous >= 0) {
            loadout[role][previous] = loadout[role][i]
            selects[previous].value = loadout[role][i]
          }
          loadout[role][i] = value
          applyKit()
        }
        field.append(select)
        return select
      })
      if (role === 'merc') {
        const select = document.createElement('select')
        select.setAttribute('aria-label', 'Merc weapon')
        for (const [key, w] of Object.entries(mercWeapons)) select.add(new Option(w.label, key, false, key === loadout.weapon))
        select.onchange = () => { loadout.weapon = readLoadout({ weapon: select.value }).weapon; applyKit() }
        field.append(select)
      }
      setup.append(field)
    }
    setup.append('Changes apply on your next spawn.')
    note.after(setup)
    if (room) {
      const showProfiles = (table: unknown) => {
        profiles = readProfiles(table)
        for (const [key, a] of actors) {
          const profile = profiles.get(key)
          if (profile) a.view.setAppearance(uniform(profile, a.spy))
        }
      }
      room.onMessage('profiles', showProfiles)
      void room.request('profiles').then(showProfiles).catch(() => {})
      const url = new URL(location.pathname, location.origin)
      url.searchParams.set('spies', room.roomId)
      history.replaceState(null, '', url)
      element('room-tools').hidden = false
      const copy = element('invite-match')
      copy.onclick = () => copyInvite(url, copy)
    }
    const voice = room && setupSpyVoice(room, setup, hud)
    let frame: SpyFrame | undefined, seq = 0, light = false, closed = false, lastHit = 0
    let vision = 0, gadget = 0, lastSlot = 0, alternate = 0, exit = false, signal = false
    const opened = new Set<string>()
    let pending: Command[] = []
    const heard = new Map<string, number>()
    let lastRoster = '', lastLabels = '', lastSignals = ''
    let previous: SpyFrame | undefined, received = 0
    const input = new Input(canvas, (locked) => {
      brief.hidden = locked
      if (!locked) menu.focus()
    }, (code) => {
      voice?.press(code)
      if (code === 'KeyV') vision = (vision + 1) % 3
      if (/^Digit[1234]$/.test(code)) gadget = lastSlot = Number(code.at(-1))
      if (code === 'KeyF') light = !light
      if (code === 'KeyX') alternate = (alternate + 1) % 3
      if (code === 'KeyG') exit = true
      if (code === 'KeyZ') signal = true
    })
    const sliders = ['sensitivity', 'fov', 'volume'].map((key) => element<HTMLInputElement>(key))
    persistControls('bedlock-player-settings', sliders, () => {
      input.sensitivity = sliders[0].valueAsNumber
      follow.fov = sliders[1].valueAsNumber
      audio.setVolume(sliders[2].valueAsNumber / 100)
    })
    play.onclick = () => {
      audio.resume([
        'gun-pistol',
        'gun-smg',
        'gun-shotgun',
        'blast-small',
        'swing-light',
        'death',
        'confirm-hit',
        'confirm-kill',
        'footstep',
        'footstep-2',
        'footstep-3',
        'footstep-4',
      ])
      void canvas.requestPointerLock()
    }
    room?.onLeave(() => {
      voice?.dispose()
      closed = true
      document.exitPointerLock()
      brief.hidden = false
      play.hidden = element('room-tools').hidden = true
      text(note, 'Disconnected. Reload to rejoin or return to the menu.')
    })
    function receive(s: SpyFrame) {
      const me = s.players.find((p) => p.id === id)!
      voice?.players(s.seats.filter(p => !p.bot && p.id !== id).map(p => ({
        id: p.id, name: profiles.get(p.id)?.callsign || 'Pilot ' + (p.slot + 1),
      })), me.health && !s.winner ? s.life : undefined)
      if (frame?.life !== s.life) {
        pending = []
        input.zoomSensitivity = me.spy ? 1 : r.turnScale
        input.yaw = me.yaw
        input.pitch = me.pitch
        input.clear()
        light = false
        vision = gadget = lastSlot = alternate = 0
        follow.clearMotion()
      }
      if (frame?.view && !s.view) {
        input.yaw = me.yaw
        input.pitch = me.pitch
      }
      previous = room ? frame : undefined
      received = performance.now()
      frame = s
      pending = pending.filter((c) => c.seq > s.ack)
      for (const door of map.doors) {
        const open = s.openDoors.includes(door.id)
        if (opened.has(door.id) === open) continue
        setGate(terrain, door, open)
        setGate(physics.world, door, open)
        if (open) opened.add(door.id)
        else opened.delete(door.id)
      }
      motor.position = { ...me.position }
      motor.velocity = { ...s.velocity }
      motor.grounded = s.grounded
      motor.jumpBuffer = s.jumpHeld
      motor.surfaceNormal = s.surfaceNormal
      setHeight(motor, me.height)
      syncCollider(motor)
      if (me.health && !s.held && s.stun <= 0 && !s.pause && !s.view) {
        for (const c of pending) move(motor, c, me.spy, s.gassed, map)
      }
      if (!input.locked) {
        text(
          note,
          mapName + ' · ' + (me.spy
            ? 'Recover three disks with E and take them to the bank. C crawl · Space climb · Alt walk · click stun.'
            : 'Stop the spies from banking three disks. F flashlight · click fire · right click aim · Q strike · R reload.') +
            ' V optics · 1–4 gear · X mode · G exit feed · Z callout.',
        )
        const roster = s.seats.slice().sort((a, b) => a.slot - b.slot).map((p) => {
          const pilot = pilots[teamSeat(p.spy, p.slot)]
          const label = p.id === id ? 'You' : p.bot ? pilot.name + ' · Bot' : profiles.get(p.id)?.callsign || pilot.name
          return { label, role: p.spy ? 'Spy' : 'Merc', color: pilot.color }
        })
        const signature = JSON.stringify(roster)
        if (signature !== lastRoster) {
          lastRoster = signature
          element('lobby-roster').replaceChildren(...roster.map(({ label, role, color }) => {
            const row = document.createElement('li')
            const tag = document.createElement('span')
            text(row, label)
            text(tag, role)
            tag.style.color = '#' + new Color(color).getHexString()
            row.append(tag)
            return row
          }))
        }
        play.disabled = false
        text(element('play-label'), me.spy ? 'Enter as spy' : 'Enter as merc')
      }
    }
    room?.onMessage('frame', receive)
    if (local) receive(local.snapshot(id))
    const clock = new FixedClock()
    let last = performance.now()
    function render(now: number) {
      if (closed) return
      requestAnimationFrame(render)
      const elapsed = Math.min(.15, (now - last) / 1000)
      last = now
      if (!frame) return
      clock.advance(elapsed, () => {
        const s = frame!
        const me = s.players.find((p) => p.id === id)!
        if (local && !input.locked) return
        if (!s.pause && me.health) {
          const motion = input.sample()
          const command: Command = {
            seq: ++seq,
            yaw: input.yaw,
            pitch: input.pitch,
            ...input.axes(),
            fire: input.sampleCombat().fire,
            vision,
            gadget, alternate, exit, signal, zoom: !me.spy && input.aiming,
            melee: input.held('KeyQ'),
            walk: input.held('AltLeft') || input.held('AltRight'),
            reload: input.held('KeyR'),
            light,
            jump: motion.jump || !!motion.jumpHeld,
            sprint: input.held('ShiftLeft') || input.held('ShiftRight'),
            crouch: input.held('KeyC') || motion.crouch,
            use: input.held('KeyE'),
          }
          gadget = 0
          exit = signal = false
          if (room) {
            room.send('input', { life: s.life, command })
            pending.push(command)
            if (pending.length > 30) pending.shift()
            if (!s.view) move(motor, s.held || s.stun > 0 ? idle : command, me.spy, s.gassed, map)
          } else local!.input(id, s.life, command)
        }
        if (local) {
          local.step()
          receive(local.snapshot(id))
        }
      })
      const s = frame
      const me = s.players.find((p) => p.id === id)!
      const { yaw, pitch } = s.held ? me : input
      const origin = eye(motor), dir = directionOf(yaw, pitch)
      const anchor = me.spy && me.climbing ? plus(origin, vec(0, -.28)) : origin
      const distance = follow.shoulderView(
        motor, anchor, { yaw, pitch: pitch + s.recoil }, !me.spy && !!me.health, elapsed, !me.spy && input.aiming,
      )
      if (s.view) {
        camera.position.copy(s.view.point)
        camera.rotation.set(s.view.pitch, s.view.yaw, 0, 'YXZ')
      }
      physics.step(elapsed)
      station.update(s, me.spy)
      canvas.style.filter = s.blind > 0
        ? 'brightness(0) invert(' + Math.min(.94, .2 + s.blind / 130).toFixed(3) + ')'
        : s.view ? 'contrast(1.08) saturate(.54)' : 'none'
      for (const event of s.evidence) {
        const key = [event.tick, event.kind, event.bearing, event.distance].join('/')
        if (heard.has(key)) continue
        heard.set(key, event.tick)
        const p = plus(plus(origin, scale(facingOf(event.bearing), event.distance)), vec(0, event.elevation * 3))
        audio.infiltration(event.kind, p, origin, dir, event.muffled)
      }
      for (const [key, tick] of heard) if (s.tick - tick > 200) heard.delete(key)
      let beam = 0
      for (const [key, a] of actors) {
        a.layer.visible = false
        if (!s.seats.some((seat) => seat.id === key && seat.spy === a.spy)) {
          scene.remove(a.layer)
          a.view.dispose()
          actors.delete(key)
        }
      }
      const fraction = previous ? Math.min(1, Math.max(0, (now - received) * .06 / (s.tick - previous.tick))) : 1
      // Never interpolate across concealment, replacement, death or a role swap.
      for (const live of s.players) {
        const before = previous?.players.find((p) => p.id === live.id && p.revision === live.revision)
        const p = before && live.id !== id && live.health && before.health
          ? { ...live, ...interpolateMotion(before, live, before, live, fraction) }
          : live
        const own = p.id === id
        let a = actors.get(p.id)
        if (!a) {
          a = actor(scene, physics, own ? appearance : profiles.get(p.id) ?? appearanceForId(p.id), p.spy)
          actors.set(p.id, a)
        }
        a.layer.visible = true
        const pose = own ? motor : p
        const suspended = p.climbing && map.grips.find(grip => Math.abs(p.position.z - grip.z) < grip.depth &&
          Math.abs(p.position.x - grip.x) < grip.half && p.position.y < grip.maxY)
        const gripFacing = suspended ? vec(0, 0, -1) : facingOf(p.yaw)
        const weapon = p.weapon
        const aim = { yaw: own ? yaw : p.yaw, pitch: own ? pitch : p.pitch, ads: !p.spy || s.tick - p.shot < 30 && !!p.shot, shoulder: 1 }
        const facing = own ? dir : directionOf(p.yaw, p.pitch)
        const from = eye(pose)
        if (p.light && beam < station.lamps.length) {
          station.lamps[beam].set(from.x, from.y, from.z, r.beam)
          station.directions[beam++].set(facing.x, facing.y, facing.z, Math.cos(r.beamAngle))
        }
        if (p.footstep && a.footstep !== p.footstep && s.tick - p.footstep < 10) {
          audio.event({ type: 'footstep', point: pose.position }, origin, dir)
          a.footstep = p.footstep
        }
        if (p.takedown && a.takedown !== p.takedown && s.tick - p.takedown < 6) {
          const event: CombatEvent = { type: 'melee', heavy: false, source: p.id, from, to: from }
          a.view.attack(event, p.takedown)
          audio.event(event, origin, dir)
          a.takedown = p.takedown
        }
        if (p.shot && a.shot !== p.shot && s.tick - p.shot < 6) {
          const event: CombatEvent = { type: 'shot', weapon, from, to: from, source: p.id, surface: false }
          a.view.attack(event, p.shot)
          if (own || p.spy === me.spy) audio.event(event, origin, dir)
          a.shot = p.shot
        }
        if (p.hurt && a.hurt !== p.hurt && s.tick - p.hurt < 6) {
          a.view.hurt(impactFeedback.damageFlash.weapon, 1, from)
          if (!p.health) {
            audio.event({ type: 'death', point: from }, origin, dir)
          }
          if (own && !reduced.matches) follow.shake(.045, .18)
          a.hurt = p.hurt
        }
        const speed = Math.hypot(pose.velocity.x, pose.velocity.z)
        a.stride += Math.min(elapsed, .05) * (p.climbing ? Math.abs(pose.velocity.y) : speed) * 4.6
        a.reach = p.working ? Math.min(1, a.reach + elapsed * 6) : 0
        a.view.update(
          {
            ...p,
            tactical: { stride: a.stride, reach: a.reach },
            mantle: p.climbing
              ? {
                progress: suspended || Math.abs(p.velocity.y) < .2 ? .16 : .48 + .16 * Math.sin(a.stride),
                direction: gripFacing,
                grip: suspended
                  ? vec(pose.position.x, suspended.y - .33, suspended.z)
                  : plus(plus(pose.position, vec(0, 1.57 + .12 * Math.cos(a.stride))), scale(gripFacing, .34)),
              }
              : undefined,
            seat: teamSeat(p.spy, p.slot),
            position: pose.position,
            velocity: pose.velocity,
            grounded: pose.grounded,
            height: pose.height,
            aim,
            weapon,
            maxHealth: r.health,
            boost: vec(),
            plunging: false,
            rockets: [],
            pads: [],
            fields: [],
          },
          s.tick,
          elapsed,
          ground,
          own
            ? {
              yaw,
              direction: dir,
              aiming: aim.ads,
              tacticalRaised: aim.ads,
              hideBody: !!me.health && !s.view && distance < .9,
              sights: !me.spy && me.health && !s.view ? { camera, ads: input.aiming ? 1 : .84 } : undefined,
            }
            : undefined,
        )
      }
      if (s.hit && lastHit !== s.hit) {
        audio.queueConfirmation({ headshot: false, killed: s.killed })
        audio.flushConfirmation()
        lastHit = s.hit
      }
      const seconds = Math.ceil(s.remaining / 60)
      hud.hidden = !input.locked
      plan.hidden = !input.held('Tab') || !me.health || !!s.view
      if (plan.hidden) nextPlanUpdate = 0
      else if (now >= nextPlanUpdate) {
        drawPlan(s, id, yaw)
        nextPlanUpdate = now + 80
      }
      element('reticle').hidden = !input.locked || !me.health || !!s.view
      hud.dataset.side = me.spy ? 'spy' : 'merc'
      timer.classList.toggle('urgent', seconds <= 30 && !s.winner)
      text(timer, Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'))
      text(leg, 'Leg ' + ((s.round - 1) % 2 + 1) + '/2')
      text(roleLabel, me.spy ? 'Spy' : 'Merc')
      text(area, roomName(me.position))
      const buddy = s.players.find(p => p.id !== id && p.spy === me.spy)
      const bearingTo = (point: Vec3) => {
        const d = minus(point, origin)
        const angle = yaw - Math.atan2(-d.x, -d.z)
        return '↑↗→↘↓↙←↖'[(Math.round(angle * 4 / Math.PI) % 8 + 8) % 8] + ' ' + Math.ceil(length(d)) + ' m'
      }
      text(partner, !buddy || s.view || !me.health ? '' : !buddy.health ? 'Partner down' :
        (buddy.courier ? 'Carrier' : buddy.working ? 'Partner busy' : 'Partner') + ' · ' +
        roomName(buddy.position) + '  ' + bearingTo(buddy.position) + ' · ' + Math.ceil(buddy.health) + ' HP')
      text(grid, s.outage ? 'Blackout · ' + Math.ceil(s.outage / 60) + 's'
        : s.breaches.length ? 'Rack alarm · ' + s.breaches.map(i => sites[i].name).join(' / ')
        : s.relayCooldown ? 'Relay resets in ' + Math.ceil(s.relayCooldown / 60) + 's' : '')
      text(objective, s.secured + ' / ' + r.required + ' disks banked')
      text(lives, s.lives + ' spy ' + (s.lives === 1 ? 'life' : 'lives'))
      health.value = me.health
      const lightOn = me.spy ? s.inLight : me.light
      lightStatus.classList.toggle('lit', lightOn)
      text(lightStatus, me.health && !s.view ? me.spy ? lightOn ? 'Lit' : 'Shadow' : lightOn ? 'Lamp on' : '' : '')
      text(weaponLabel, s.view ? s.view.mobile ? 'Remote camera' : 'Security feed'
        : me.spy ? 'Stun pistol' : mercWeapons[s.weapon].label)
      text(ammo, s.view || me.spy ? '' : s.ammo + ' / ' + s.reserve)
      const optic = me.spy ? ['Normal', 'Night vision', 'Thermal'][s.vision] : ['Normal', 'Motion', 'EM vision'][s.vision]
      const mode = alternate ? ' · Gear mode ' + (alternate + 1) : ''
      text(modeLabel, s.view ? '' : optic + (s.reload > 0 ? ' · Reloading' : s.gadgetReady > 0 ? ' · Gear cooldown' : mode))
      const kind = confirmationKind({ headshot: false, killed: s.killed })
      element('hit-marker').className = kind
      element('hit-marker').hidden = !s.hit ||
        (s.tick - s.hit) * 1000 / 60 >= impactFeedback.confirmation[kind].visibleMs
      hud.classList.toggle('hurt', !!s.hurt && s.tick - s.hurt < 14)
      const labels = s.kit.map((key, i) =>
        '<li class="' + (lastSlot === i + 1 ? 'selected ' : '') + (!s.charges[i] && key !== 'camnet' ? 'empty' : '') +
        '"><kbd>' + (i + 1) + '</kbd><span>' + gear[key].label + '</span><b>' +
        (key === 'camnet' ? 'Feed' : s.charges[i]) + '</b></li>').join('')
      if (labels !== lastLabels) equipment.innerHTML = lastLabels = labels
      const signals = s.contacts.map(({ bearing, kind, range, elevation }) =>
        '<i class="' + kind + '" style="transform:rotate(' + ((s.view?.yaw ?? yaw) - bearing) +
        'rad)" title="' + range + ' m">' + (elevation > 0 ? '↑' : elevation < 0 ? '↓' : '·') + '</i>').join('')
      if (signals !== lastSignals) sounds.innerHTML = lastSignals = signals
      text(radio, s.callouts.map((call) => (call.intercepted ? 'Intercepted · ' : 'Teammate · ') + call.room).join(' / '))
      const nearDisk = s.disks.findIndex((disk, i) => {
        const p = disk.dropped ?? sites[i].point
        return !disk.carried && !disk.banked && length(minus(origin, p)) <= r.vaultReach && hasClearPath(terrain, origin, p)
      })
      progress.hidden = !me.health || !!s.winner || !(s.recovery || s.assisting)
      progress.value = s.recovery || s.assisting
      const rear = me.spy && s.players.some((p) => !p.spy && p.health && behind(origin, eye(p), p.yaw))
      text(
        prompt,
        s.matchWinner
          ? (s.matchWinner === 'Draw' ? 'Draw' : s.matchWinner + ' wins') + ' · ' + s.legs.map((leg) => leg.count).join('–')
          : s.winner
          ? s.winner + ' win the round · Swap in ' + Math.ceil(s.pause / 60)
          : !me.health
          ? 'Respawn ' + Math.max(0, Math.ceil(s.respawn / 60))
          : s.view
          ? s.view.mobile ? 'Q · Distract     E · Gas     G · Exit feed' : 'G · Exit feed'
          : s.held
          ? 'Grabbed'
          : s.grabbing
          ? 'Hold E · Restrain'
          : s.stun > 0
          ? 'Stunned ' + (s.stun / 60).toFixed(1)
          : s.gassed || s.poisoned
          ? 'Gas exposure'
          : s.alarmed && !me.spy
          ? 'Security alarm'
          : me.spy && !s.opened[1] && length(minus(origin, map.doors[1].solid.center)) < r.reach
          ? 'E · Break grille'
          : me.spy && !s.relayCooldown && length(minus(origin, breaker)) < r.reach
          ? 'E · ' + map.breakerLabel
          : s.carrying
          ? 'Return disk to ' + map.bankLabel + ' · ' + bearingTo(drop)
          : me.spy && nearDisk >= 0
          ? s.recovery ? (s.silent ? 'Silent copy' : 'Copying') + ' · ' + sites[nearDisk].name
            : s.disks[nearDisk].dropped ? 'Hold E · Retrieve disk'
            : s.outage ? 'Hold E · Copy without alarm' : 'Hold E · Fast + alarm    Alt + E · Silent'
          : s.assisting
          ? 'Hold E · Assist teammate'
          : rear
          ? 'Hold E · Grab'
          : '',
      )

      game.render(scene, camera)
    }
    requestAnimationFrame(render)
  } catch (error) {
    console.error(error)
    text(
      note,
      practice
        ? 'Unable to load the map. Check WebGL and reload.'
        : 'Unable to enter. Check the server and invite.',
    )
  }
}
