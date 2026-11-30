import type { MatchEvent } from '../../packages/shared/match/protocol'
import type { CombatEvent } from '../../packages/shared/combat/arena'
import { dot, flat, length, minus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import type { EventPhase } from './scrim'

type Tone = readonly [start: number, end: number, duration: number, gain: number, kind?: OscillatorType]
const sounds = {
  shot: [[140, 48, 0.11, 0.21], [700, 130, 0.045, 0.1, 'triangle']],
  enemyShot: [[370, 79, 0.16, 0.17, 'triangle'], [760, 270, 0.09, 0.07]],
  hit: [[580, 390, 0.07, 0.08, 'triangle']],
  head: [[1210, 750, 0.105, 0.07, 'triangle']],
  kill: [[610, 920, 0.15, 0.1, 'triangle'], [980, 1370, 0.23, 0.07]],
  impact: [[290, 105, 0.08, 0.085, 'triangle']],
  dash: [[210, 62, 0.2, 0.12, 'triangle']],
  foot: [[94, 62, 0.08, 0.045]],
  land: [[91, 45, 0.13, 0.09]],
  melee: [[205, 58, 0.15, 0.16, 'triangle']],
  heavy: [[151, 46, 0.19, 0.25, 'triangle']],
  warning: [[480, 780, 0.21, 0.12, 'triangle']],
  parry: [[500, 680, 0.17, 0.09]],
  parried: [[1200, 710, 0.17, 0.12, 'triangle'], [500, 850, 0.22, 0.06]],
  reload: [[305, 205, 0.095, 0.085, 'triangle']],
  ready: [[670, 870, 0.12, 0.085, 'triangle']],
  shield: [[310, 720, 0.27, 0.08, 'triangle'], [555, 800, 0.29, 0.05]],
  tether: [[750, 330, 0.25, 0.14, 'triangle']],
  blink: [[290, 890, 0.23, 0.14, 'triangle'], [1200, 240, 0.22, 0.04]],
  pickup: [[710, 965, 0.15, 0.09, 'triangle'], [1080, 1290, 0.23, 0.045]],
  patronHit: [[321, 268, 0.46, 0.24, 'triangle'], [517, 305, 0.32, 0.10, 'triangle']],
  patronLost: [[279, 62, 0.85, 0.20, 'triangle'], [415, 215, 0.47, 0.09]],
  phase: [[330, 550, 0.51, 0.11, 'triangle'], [555, 661, 0.65, 0.07]],
  repair: [[255, 520, 0.36, 0.17, 'triangle']],
  overdrive: [[450, 990, 0.43, 0.14, 'triangle']],
  slam: [[480, 53, 0.32, 0.17, 'triangle']],
  area: [[103, 43, 0.49, 0.32, 'triangle'], [290, 90, 0.32, 0.08]],
  hurt: [[158, 64, 0.17, 0.15, 'triangle']],
  death: [[260, 55, 0.46, 0.18, 'triangle']],
  respawn: [[280, 540, 0.27, 0.08, 'triangle']],
} satisfies Record<string, readonly Tone[]>

export class GameAudio {
  private context?: AudioContext
  private output?: GainNode
  private noise?: AudioBuffer
  volume = 0.65

  resume() {
    try {
      if (!this.context) {
        const ctx = new AudioContext()
        this.context = ctx
        this.output = ctx.createGain()
        this.output.gain.value = this.volume
        this.output.connect(ctx.destination)
        const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.22), ctx.sampleRate)
        const data = buffer.getChannelData(0)
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
        this.noise = buffer
      }
      void this.context.resume().catch(() => {})
    } catch {
      // A browser without Web Audio can still play the sandbox.
    }
  }

  setVolume(volume: number) {
    this.volume = volume
    if (this.context && this.output) this.output.gain.setTargetAtTime(volume, this.context.currentTime, 0.04)
  }

  event(event: CombatEvent, listener: Vec3, facing: Vec3, phase?: EventPhase) {
    if (!this.context || this.context.state !== 'running' || this.volume === 0) return
    const origin = phase === 'remote' ? ('from' in event ? event.from : 'point' in event ? event.point : undefined) : undefined
    const play = (name: keyof typeof sounds, point?: Vec3, noise = 0) => {
      const source = point ?? origin
      const offset = source ? minus(source, listener) : vec()
      const pan = dot(unit(flat(offset)), vec(-facing.z, 0, facing.x))
      this.play(sounds[name], length(offset), pan, noise)
    }
    switch (event.type) {
      case 'shot':
        if (phase !== 'confirmed') {
          play(event.source === 'player' ? 'shot' : 'enemyShot', event.source === 'player' ? undefined : event.from, 0.24)
        }
        if (phase !== 'predicted' && event.surface) play('impact', event.to, 0.08)
        break
      case 'hit': play(event.killed ? 'kill' : event.headshot ? 'head' : 'hit'); break
      case 'melee': play(event.heavy ? 'heavy' : 'melee', event.from, 0.09); break
      case 'telegraph': if (event.source !== 'player') play('warning', event.from); break
      case 'reload': play(event.phase === 'start' ? 'reload' : 'ready', undefined, 0.055); break
      case 'ability': play(event.presentation, undefined, 0.09); break
      case 'area': play('area', event.point, 0.25); break
      case 'hurt': play('hurt', event.from); break
      case 'footstep': play('foot', undefined, 0.043); break
      case 'dash': play('dash', undefined, 0.09); break
      case 'land': play('land', undefined, 0.05); break
      case 'parry': case 'parried': case 'shield': case 'death': case 'respawn': play(event.type); break
    }
  }

  match(events: MatchEvent[], now: number) {
    if (this.context?.state !== 'running' || this.volume === 0) return
    if (events.some(event => event.type === 'patronHit') && now > this.warnAt) {
      this.play(sounds.patronHit, 0, 0, 0)
      this.warnAt = now + 2150
    }
    if (events.some(event => event.type === 'patronLost')) this.play(sounds.patronLost, 0, 0, 0.06)
    if (events.some(event => event.type === 'resource')) this.play(sounds.pickup, 0, 0, 0)
    if (events.some(event => event.type === 'phase')) this.play(sounds.phase, 0, 0, 0)
  }

  private warnAt = 0

  private play(tones: readonly Tone[], distance: number, pan: number, noise: number) {
    const ctx = this.context!
    const at = ctx.currentTime
    const panner = ctx.createStereoPanner()
    panner.pan.value = pan * Math.min(0.85, distance / 3)
    panner.connect(this.output!)
    const gainScale = 1 / (1 + distance * 0.07)
    const envelope = (node: AudioNode, duration: number, volume: number) => {
      const gain = ctx.createGain()
      gain.gain.setValueAtTime(0.001, at)
      gain.gain.exponentialRampToValueAtTime(Math.max(0.002, volume * gainScale), at + 0.006)
      gain.gain.exponentialRampToValueAtTime(0.001, at + duration)
      node.connect(gain).connect(panner)
    }
    for (const [start, end, duration, volume, kind] of tones) {
      const osc = ctx.createOscillator()
      osc.type = kind ?? 'sine'
      osc.frequency.setValueAtTime(start, at)
      osc.frequency.exponentialRampToValueAtTime(end, at + duration)
      envelope(osc, duration, volume)
      osc.start(at)
      osc.stop(at + duration)
    }
    if (noise && this.noise) {
      const source = ctx.createBufferSource()
      source.buffer = this.noise
      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = Math.max(400, 3100 - distance * 88)
      source.connect(filter)
      envelope(filter, 0.14, noise)
      source.start(at)
      source.stop(at + 0.15)
    }
    const lifetime = Math.max(0.15, ...tones.map(tone => tone[2]))
    window.setTimeout(() => panner.disconnect(), lifetime * 1000 + 75)
  }
}
