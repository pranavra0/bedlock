import type { Room } from '@colyseus/sdk'
import type { types } from 'mediasoup-client'

type Track = types.ConsumerOptions & { source: string }
type Start = { caps: types.RtpCapabilities; send: types.TransportOptions; recv: types.TransportOptions }
type Playback = { source: string; consumer?: types.Consumer; audio?: HTMLAudioElement }
type Player = { id: string; name: string }

const keyStorage = 'bedlock-radio-key'
const bindable = [...'BIJKLMNOPTUY'].map(letter => 'Key' + letter)

export function setupSpyVoice(room: Room, parent: HTMLElement, hud: HTMLElement) {
  const panel = document.createElement('details')
  panel.className = 'ops-voice'
  panel.innerHTML = `<summary>Voice</summary>
    <label hidden><input type="checkbox"> I accept that spies can hear my radio while I’m tagged as a merc.</label>
    <div><button type="button" disabled>Enable voice</button> <span role="status">Checking voice…</span></div>
    <label>Push-to-talk <select></select></label>
    <div class="ops-voice-players"></div>`
  parent.after(panel)
  const consent = panel.querySelector<HTMLInputElement>('input')!
  const button = panel.querySelector('button')!
  const status = panel.querySelector('span')!
  const binding = panel.querySelector('select')!
  for (const code of bindable) binding.add(new Option(code.slice(3), code))
  binding.value = 'KeyB'
  try {
    const saved = localStorage.getItem(keyStorage)
    if (saved && bindable.includes(saved)) binding.value = saved
  } catch { /* storage is optional */ }

  const indicator = document.createElement('div')
  indicator.className = 'ops-voice-indicator'
  indicator.setAttribute('aria-live', 'polite')
  hud.append(indicator)
  const roster = panel.querySelector('.ops-voice-players')!
  const controls = new Map<string, { row: HTMLDivElement; label: HTMLSpanElement; mute: HTMLInputElement; volume: HTMLInputElement }>()
  const tracks = new Map<string, Playback>()
  let rosterKey = ''
  let config: { interceptable: boolean } | undefined
  let controller = new AbortController()
  const events = new AbortController()
  let mic: MediaStreamTrack | undefined, send: types.Transport | undefined, recv: types.Transport | undefined
  let active = false, starting = false, talking = false, disposed = false, life: number | undefined
  let withKey: number | undefined, flash: number | undefined
  const request = <T = void>(op: string, fields: object = {}) => room.request<object, T>('voice-request', { op, ...fields })

  function remove(id: string) {
    const entry = tracks.get(id)
    if (!entry) return
    tracks.delete(id)
    entry.consumer?.close()
    if (entry.audio) {
      entry.audio.pause()
      entry.audio.srcObject = null
    }
  }
  room.onMessage('voice-close', remove)
  room.onMessage('voice-intercepted', () => {
    if (!active) return
    clearTimeout(flash)
    indicator.textContent = 'Intercepted radio'
    flash = window.setTimeout(() => { indicator.textContent = talking ? 'Mic transmitting' : '' }, 1800)
  })
  function updateVolumes() {
    for (const { audio, source } of tracks.values()) {
      if (!audio) continue
      const row = controls.get(source)
      audio.muted = row?.mute.checked ?? false
      audio.volume = (row?.volume.valueAsNumber ?? 100) / 100
    }
  }
  room.onMessage('voice-track', async (params: Track) => {
    if (!active || !recv) return
    const entry: Playback = { source: params.source }
    tracks.set(params.id, entry)
    try {
      const { id, producerId, kind, rtpParameters } = params
      const consumer = await recv.consume({ id, producerId, kind, rtpParameters })
      if (tracks.get(id) !== entry) { consumer.close(); return }
      entry.consumer = consumer
      const audio = entry.audio = new Audio()
      audio.srcObject = new MediaStream([consumer.track])
      updateVolumes()
      void audio.play().catch(() => {
        if (tracks.get(id) === entry) status.textContent = 'Voice playback blocked. Disable and enable voice to retry.'
      })
      await request('ready', { consumer: id })
    } catch { remove(params.id) }
  })

  function mutePlayers() {
    if (!active) return
    room.send('voice-mute', [...controls].filter(([, row]) => row.mute.checked).map(([id]) => id))
  }

  function setTalk(activeTalk: boolean, notify = true) {
    if (talking === activeTalk) return
    talking = activeTalk
    if (mic) mic.enabled = activeTalk
    clearInterval(withKey)
    const sendTalk = () => {
      if (notify && !disposed) room.send('voice-talk', { active: talking, life })
    }
    sendTalk()
    if (talking) withKey = window.setInterval(sendTalk, 200)
    indicator.textContent = talking ? 'Mic transmitting' : ''
  }

  function refresh() {
    button.disabled = !config || (config.interceptable && !consent.checked && !active && !starting)
    button.textContent = active || starting ? 'Disable voice' : 'Enable voice'
  }

  function stop(message = 'Voice off · Z callout', notify = true) {
    setTalk(false, notify)
    controller.abort()
    active = starting = false
    mic?.stop()
    mic = undefined
    for (const id of tracks.keys()) remove(id)
    send?.close()
    recv?.close()
    send = recv = undefined
    clearTimeout(flash)
    indicator.textContent = ''
    if (notify) void request('stop').catch(() => {})
    status.textContent = message
    refresh()
  }

  async function start() {
    controller = new AbortController()
    const { signal } = controller
    starting = true
    refresh()
    status.textContent = 'Connecting voice…'
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
      const track = stream.getAudioTracks()[0]
      track.enabled = false
      if (signal.aborted) { track.stop(); return }
      mic = track
      track.addEventListener('ended', () => stop('Microphone disconnected · Z callout'), { signal })
      const options = await request<Start>('start', { accept: consent.checked })
      if (signal.aborted) return
      const { Device } = await import('mediasoup-client')
      const device = await Device.factory()
      await device.load({ routerRtpCapabilities: options.caps })
      if (signal.aborted) return
      send = device.createSendTransport(options.send)
      recv = device.createRecvTransport(options.recv)
      for (const [direction, transport] of [['send', send], ['recv', recv]] as const) {
        transport.on('connect', ({ dtlsParameters }, resolve, reject) => {
          request('connect', { direction, dtlsParameters }).then(resolve, reject)
        })
        transport.on('connectionstatechange', state => {
          if (!signal.aborted && state === 'failed') stop('Voice connection failed · Z callout')
        })
      }
      send.on('produce', ({ rtpParameters }, resolve, reject) => {
        request<{ id: string }>('produce', { rtpParameters }).then(resolve, reject)
      })
      await send.produce({ track, stopTracks: false })
      if (signal.aborted) return
      active = true
      mutePlayers()
      await request('listen', { caps: device.recvRtpCapabilities })
      if (signal.aborted) return
      starting = false
      status.textContent = 'Mic ready · Hold ' + binding.value.slice(3)
      refresh()
    } catch {
      if (!signal.aborted) stop('Voice unavailable · Z callout')
    }
  }

  consent.onchange = () => {
    if (!consent.checked && (active || starting)) stop()
    refresh()
  }
  button.onclick = () => {
    if (active || starting) stop()
    else if (config && (!config.interceptable || consent.checked)) void start()
  }
  binding.onchange = () => {
    setTalk(false)
    try { localStorage.setItem(keyStorage, binding.value) } catch { /* storage is optional */ }
    if (active) status.textContent = 'Mic ready · Hold ' + binding.value.slice(3)
  }
  const options = { signal: events.signal }
  window.addEventListener('keyup', event => { if (event.code === binding.value) setTalk(false) }, options)
  window.addEventListener('blur', () => setTalk(false), options)
  document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement) setTalk(false) }, options)
  document.addEventListener('visibilitychange', () => { if (document.hidden) setTalk(false) }, options)
  function dispose() {
    disposed = true
    events.abort()
    stop('Voice disconnected', false)
    button.disabled = true
  }
  room.onDrop(() => stop('Voice disconnected', false))
  room.onMessage('voice-ended', () => stop('Voice connection failed · Z callout', false))
  window.addEventListener('pagehide', dispose, options)
  void request<{ interceptable: boolean }>('config').then(value => {
    config = value
    consent.parentElement!.hidden = !value.interceptable
    status.textContent = 'Voice off · Z callout'
    refresh()
  }).catch(() => { if (!disposed) status.textContent = 'Voice unavailable · Z callout' })

  return {
    dispose,
    press(code: string) {
      if (active && life !== undefined && code === binding.value) setTalk(true)
    },
    players(players: Player[], nextLife: number | undefined) {
      if (nextLife !== life) setTalk(false)
      life = nextLife
      const next = JSON.stringify(players)
      if (next === rosterKey) return
      rosterKey = next
      for (const [id, control] of controls) {
        if (players.some(player => player.id === id)) continue
        control.row.remove()
        controls.delete(id)
      }
      for (const { id, name } of players) {
        let control = controls.get(id)
        if (!control) {
          const row = document.createElement('div')
          row.innerHTML = '<span></span><label><input type="checkbox"> Mute</label><input type="range" min="0" max="100" value="100">'
          const [mute, volume] = row.querySelectorAll('input')
          const label = row.querySelector('span')!
          mute.onchange = () => { updateVolumes(); mutePlayers() }
          volume.oninput = updateVolumes
          roster.append(row)
          control = { row, label, mute, volume }
          controls.set(id, control)
        }
        control.label.textContent = name
        control.mute.setAttribute('aria-label', 'Mute ' + name)
        control.volume.setAttribute('aria-label', 'Voice volume for ' + name)
      }
      updateVolumes()
      mutePlayers()
    },
  }
}
