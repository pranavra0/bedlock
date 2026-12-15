import { Client } from '@colyseus/sdk'
import RAPIER from '@dimforge/rapier3d-compat'
import { Color, Scene } from 'three'
import { apexRelay, type Appearance, appearanceForId } from '../../packages/content/cosmetics/appearance'
import { drop, gates, pipe, rules as r, sites, solids } from '../../packages/content/match/spies'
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
import { interpolateMotion, serverEndpoint } from './connection'
import { persistControls } from './developer-ui'
import { buildStation } from './environment/tideworks'
import { makeGameRenderer } from './game-renderer'
import { Input } from './input'
import { Menu } from './menu'
import { PilotView } from './pilot-view'
import { pilots } from './pilots'
import { loadAppearance } from './profile'
import { copyInvite, element, renderHealth, text } from './ui'
import './spies.css'

// Anchor the ink, HUD and team roster in Bedlock's pilot palette.
const teamSeat = (spy: boolean, slot: number) => (spy ? [6, 5] : [0, 3])[slot % 2]

function uniform(base: Appearance, spy: boolean): Appearance {
  if (!spy) {
    const relay = apexRelay(base)
    for (const item of Object.values(relay.items)) item.tints = item.tints.map((t) => t === 7 ? 10 : t)
    return relay
  }
  return {
    ...base,
    base: 5,
    items: {
      top: { id: 'turtleneck', tints: [5, 21, 23] },
      bottoms: { id: 'joggers', tints: [4, 5, 21] },
      shoes: { id: 'relay-boots', tints: [5, 21, 23] },
      faceAccessory: { id: 'visor', tints: [23, 5, 21] },
    },
  }
}

function actor(scene: Scene, physics: RagdollWorld, base: Appearance, spy: boolean) {
  // Hide the entire presentation, including detached ink, shadow and weapon effects.
  const layer = new Scene()
  scene.add(layer)
  const view = new PilotView(layer, physics, uniform(base, spy), true)
  return { layer, view, spy, shot: 0, hurt: 0, takedown: 0, footstep: 0 }
}

export async function startSpies(canvas: HTMLCanvasElement, invite: string | null) {
  const menu = new Menu()
  menu.session('lobby', true)
  const brief = element('pause'), note = element('lobby-status'), play = element<HTMLButtonElement>('play')
  element('round-lobby').hidden = element('leave-match').hidden = false
  element('open-developer').hidden = element('pause-settings').hidden = true
  element('leave-match').onclick = () => location.assign('./')
  text(element('pause-title'), 'Spies vs. Mercs')
  text(note, 'Loading Pelagic Museum…')
  const params = new URLSearchParams(location.search)
  const role = params.get('role') === 'merc' ? 'merc' : 'spy'
  const skill = params.get('difficulty')
  const difficulty = skill === 'Easy' || skill === 'Hard' ? skill : 'Normal'
  const practice = !invite && params.get('mode') !== 'host'
  const hud = document.createElement('div')
  hud.id = 'ops'
  hud.innerHTML = '<section></section><strong></strong><aside></aside>'
  element('game').append(hud)
  const objectives = hud.querySelector('section')!,
    prompt = hud.querySelector('strong')!,
    sounds = hud.querySelector('aside')!
  try {
    await Promise.all([RAPIER.init(), loadModels()])
    const game = makeGameRenderer(canvas), scene = new Scene(), follow = new FollowCamera(), camera = follow.view
    camera.near = .035
    const station = buildStation(scene)

    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const physics = new RagdollWorld(solids), audio = new GameAudio()
    const actors = new Map<string, ReturnType<typeof actor>>()
    const appearance = loadAppearance()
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
    const local = practice ? new Infiltration(difficulty) : undefined
    const client = new Client(serverEndpoint())
    const room = practice
      ? undefined
      : invite
      ? await client.joinById(invite, { appearance })
      : await client.create('spies', { role, difficulty, appearance })
    const id = room?.sessionId ?? 'local'
    local?.join(id, role === 'spy')
    if (room) {
      if (room.name !== 'spies') {
        await room.leave()
        throw Error('Wrong room type')
      }
      room.onMessage('profiles', (table) => {
        profiles = readProfiles(table)
        for (const [key, a] of actors) {
          const profile = profiles.get(key)
          if (profile) a.view.setAppearance(uniform(profile, a.spy))
        }
      })
      const url = new URL(location.pathname, location.origin)
      url.searchParams.set('spies', room.roomId)
      history.replaceState(null, '', url)
      element('room-tools').hidden = false
      const copy = element('invite-match')
      copy.onclick = () => copyInvite(url, copy)
    }
    let frame: SpyFrame | undefined, seq = 0, light = false, closed = false, lastHit = 0
    let vision = 0, gadget = 0
    const opened = [false, false]
    let pending: Command[] = []
    let heardThrough = 0
    let lastRoster = '', lastLabels = '', lastSounds = ''
    let previous: SpyFrame | undefined, received = 0
    const input = new Input(canvas, (locked) => {
      brief.hidden = locked
      if (!locked) menu.focus()
    }, (code) => {
      if (code === 'KeyV') vision = (vision + 1) % 3
      if (/^Digit[123]$/.test(code)) gadget = Number(code.at(-1))
      if (code === 'KeyF') light = !light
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
      closed = true
      document.exitPointerLock()
      brief.hidden = false
      play.hidden = element('room-tools').hidden = true
      text(note, 'Disconnected. Reload to rejoin or return to the menu.')
    })
    function receive(s: SpyFrame) {
      const me = s.players.find((p) => p.id === id)!
      if (frame?.life !== s.life) {
        pending = []
        input.zoomSensitivity = me.spy ? 1 : r.turnScale
        input.yaw = me.yaw
        input.pitch = me.pitch
        input.clear()
        light = false
        vision = gadget = 0
        follow.clearMotion()
      }
      previous = room ? frame : undefined
      received = performance.now()
      frame = s
      pending = pending.filter((c) => c.seq > s.ack)
      s.opened.forEach((open, i) => {
        if (opened[i] !== open) {
          setGate(terrain, i, open)
          opened[i] = open
        }
      })
      motor.position = { ...me.position }
      motor.velocity = { ...s.velocity }
      motor.grounded = s.grounded
      motor.jumpBuffer = s.jumpHeld
      motor.surfaceNormal = s.surfaceNormal
      setHeight(motor, me.height)
      syncCollider(motor)
      if (me.health && !s.held && s.stun <= 0 && !s.pause) {
        for (const c of pending) move(motor, c, me.spy)
      }
      if (!input.locked) {
        text(
          note,
          'Pelagic Museum · ' + s.difficulty + ' bots · ' +
            (me.spy
              ? 'Hold E at two sites. Return B to tickets. C crawls, Space grips, click stuns, E takes down. V cycles optics. 1 smoke · 2 flash · 3 chaff.'
              : 'Defend two sites. F light · V motion / EM · 1 sensor · 2 flash · click fire · R reload.'),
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
          const command = {
            seq: ++seq,
            yaw: input.yaw,
            pitch: input.pitch,
            ...input.axes(),
            fire: input.sampleCombat().fire,
            vision,
            gadget,
            reload: input.held('KeyR'),
            light,
            jump: motion.jump || !!motion.jumpHeld,
            sprint: input.held('ShiftLeft') || input.held('ShiftRight'),
            crouch: input.held('KeyC') || motion.crouch,
            use: input.held('KeyE'),
          }
          gadget = 0
          if (room) {
            room.send('input', { life: s.life, command })
            pending.push(command)
            if (pending.length > 30) pending.shift()
            move(motor, s.held || s.stun > 0 ? idle : command, me.spy)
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
        motor,
        anchor,
        { yaw, pitch: pitch + s.recoil },
        !me.spy && !!me.health,
        elapsed,
      )
      physics.step(elapsed)
      station.update(s, me.spy)
      canvas.style.filter = s.blind > 0
        ? 'brightness(0) invert(.85)'
        : !me.spy && s.vision === 1
        ? 'grayscale(1) contrast(1.45)'
        : !me.spy && s.vision === 2
        ? 'sepia(1)'
        : me.spy && s.vision === 2
        ? 'contrast(1.3)'
        : 'none'
      // The listener receives only a sector for hostile sprints, even through cover.
      for (const step of s.audibleSteps) {
        if (step.tick <= heardThrough) continue
        const point = plus(origin, scale(facingOf(step.bearing), r.hearing / 2))
        audio.event({ type: 'footstep', point, heavy: true }, origin, dir)
      }
      heardThrough = s.tick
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
        const suspended = p.climbing && Math.abs(p.position.z - pipe.z) < .52 &&
          Math.abs(p.position.x - pipe.x) < pipe.half && p.position.y < 2.3
        const gripFacing = suspended ? vec(0, 0, -1) : facingOf(p.yaw)
        const weapon = p.spy ? 'pistol' : 'smg'
        const aim = { yaw: own ? yaw : p.yaw, pitch: own ? pitch : p.pitch, ads: true, shoulder: 1 }
        const facing = own ? dir : directionOf(p.yaw, p.pitch)
        const from = eye(pose)
        if (p.light) {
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
          audio.event(event, origin, dir)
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
        a.view.update(
          {
            ...p,
            mantle: p.climbing
              ? {
                progress: Math.abs(p.velocity.y) < .2 ? .16 : .55,
                direction: gripFacing,
                grip: suspended
                  ? vec(pose.position.x, pipe.y - .33, pipe.z)
                  : plus(plus(pose.position, vec(0, 1.57)), scale(gripFacing, .34)),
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
              aiming: true,
              hideBody: !!me.health && distance < .9,
              sights: !me.spy && me.health ? { camera, ads: 1 } : undefined,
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
      for (const key of ['pilot-round', 'player-hud', 'aim-hud', 'reticle']) element(key).hidden = !input.locked
      hud.hidden = !input.locked
      text(element('pilot-time'), Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'))
      text(element('pilot-phase'), 'R' + s.round + ' · ' + s.lives + ' spy lives')
      renderHealth(me.health, r.health)
      text(
        element('pilot-weapon'),
        (me.spy ? ['Stun', 'Night', 'Thermal'] : ['Rifle', 'Motion', 'EM'])[s.vision] + (me.spy ? '' : ' · ' + s.ammo),
      )
      text(
        element('weapon-state'),
        s.reload > 0
          ? 'Reloading'
          : s.ready > 0
          ? (s.ready / 60).toFixed(1) + 's'
          : s.gadgetReady > 0
          ? 'Cooling'
          : (me.spy ? 'S F C · ' : 'T F · ') + s.charges.slice(0, me.spy ? 3 : 2).join(' / '),
      )
      const kind = confirmationKind({ headshot: false, killed: s.killed })
      element('hit-marker').className = kind
      element('hit-marker').hidden = !s.hit ||
        (s.tick - s.hit) * 1000 / 60 >= impactFeedback.confirmation[kind].visibleMs
      hud.classList.toggle('hurt', !!s.hurt && s.tick - s.hurt < 14)
      const labels = sites.map(({ point, name, color }, i) => {
        if (i === 1 && s.stolen) {
          point = drop
          name = 'B · Return disk'
        }
        const fraction = s.progress[i], d = minus(point, origin), angle = yaw - Math.atan2(-d.x, -d.z)
        const arrow = Math.cos(angle) < -.7
          ? '↓'
          : Math.abs(Math.sin(angle)) < .25
          ? '↑'
          : Math.sin(angle) > 0
          ? '→'
          : '←'
        const near = length(d) <= r.reach && hasClearPath(terrain, origin, point)
        const label = fraction >= 1
          ? 'Done'
          : i === 2 && s.purging
          ? 'Venting'
          : fraction
          ? 'Alert ' + Math.floor(fraction * 100) + '%'
          : near && me.spy
          ? ['E · Hack', 'E · Steal', 'E · Prime'][i]
          : arrow + ' ' + Math.ceil(length(d)) + 'm'
        return '<div style="color:#' + new Color(color).getHexString() + '">' + name + '<b>' + label + '</b></div>'
      }).join('')
      if (labels !== lastLabels) objectives.innerHTML = lastLabels = labels
      const directions = s.sounds.map((a) => '<i style="transform:rotate(' + (yaw - a) + 'rad)">▲</i>').join('')
      if (directions !== lastSounds) sounds.innerHTML = lastSounds = directions
      const rear = me.spy && s.players.some((p) => !p.spy && p.health && behind(origin, eye(p), p.yaw))
      text(
        prompt,
        s.winner
          ? s.winner + ' win · Swap in ' + Math.ceil(s.pause / 60)
          : !me.health
          ? 'Respawn ' + Math.ceil(s.respawn / 60)
          : s.held
          ? 'Grabbed'
          : s.grabbing
          ? 'Hold E · Restrain'
          : s.alarmed
          ? 'Sensor tripped'
          : s.stun > 0
          ? 'Stunned ' + (s.stun / 60).toFixed(1)
          : me.spy && !s.opened[1] && length(minus(origin, gates[1].center)) < r.reach
          ? 'E · Break grille'
          : s.purging && me.spy && length(minus(origin, sites[2].point)) < r.reach
          ? 'Valve primed · Move away'
          : s.carrying
          ? 'Return disk to tickets'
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
        ? 'Unable to load Pelagic Museum. Check WebGL and reload.'
        : 'Unable to enter. Check the server and invite.',
    )
  }
}
