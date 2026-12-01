import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import type { Ability } from '../../packages/content/abilities/pilot'
import { swordTuning } from '../../packages/content/weapons/pilot'
import type { ProgressEvent } from '../../packages/shared/match/ffa'
import { dot, length, minus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import type { EventPhase } from './connection'

const cues = ['rifle', 'smg', 'shotgun', 'precision', 'launcher', 'reload', 'footstep', 'land', 'boost', 'boost-loop',
  'sword', 'impact', 'pickup', 'supply', 'bounty', 'selection'] as const
type Cue = typeof cues[number]
type Tone = readonly [wave: OscillatorType, from: number, to: number, length: number, delay?: number]
const heavyMeleeTones: readonly Tone[] = [
  ['triangle', 268, 720, swordTuning.heavyWindup - swordTuning.heavyCue],
  ['sine', 920, 1410, 0.15],
]
const abilityTones: Record<Ability, readonly Tone[]> = {
  rail: [['sawtooth', 164, 64, 0.26], ['triangle', 980, 530, 0.15]],
  mirror: [['sine', 1540, 920, 0.21], ['triangle', 620, 1200, 0.16, 0.04]],
  kickback: [['sine', 103, 226, 0.1], ['triangle', 220, 53, 0.34, 0.075]],
  gravity: [['sine', 82, 52, 0.58], ['triangle', 340, 149, 0.43], ['sine', 410, 100, 0.47, 0.12]],
  knockdown: [['triangle', 960, 300, 0.15], ['square', 380, 180, 0.1, 0.11]],
  rift: [['sine', 450, 1400, 0.13], ['triangle', 950, 136, 0.20, 0.11]],
  bouncePad: [['triangle', 200, 980, 0.2]],
  bankShot: [['sine', 490, 140, 0.15], ['triangle', 360, 740, 0.13, 0.04]],
  meteor: [['sine', 1100, 98, 0.58], ['triangle', 200, 50, 0.47]],
}

export class GameAudio {
  private context?: AudioContext
  private master?: GainNode
  private volume = 0.65
  private readonly sounds = new Map<Cue, AudioBuffer>()
  private boost?: AudioBufferSourceNode
  private boostGain?: GainNode
  private lastShot?: { source: string; at: number }

  resume() {
    if (!this.context) {
      const context = new AudioContext()
      this.context = context
      this.master = context.createGain()
      this.master.gain.value = this.volume
      this.master.connect(context.destination)
      for (const cue of cues) {
        void fetch(import.meta.env.BASE_URL + 'sfx/' + cue + '.ogg').then(response => response.arrayBuffer())
          .then(data => context.decodeAudioData(data)).then(buffer => this.sounds.set(cue, buffer))
          .catch(error => console.warn('Audio sample unavailable', cue, error))
      }
    }
    void this.context.resume()
  }

  setVolume(value: number) {
    this.volume = value
    if (this.master && this.context) this.master.gain.setTargetAtTime(value, this.context.currentTime, 0.05)
  }

  updateBoost(active: boolean) {
    const context = this.context
    const buffer = this.sounds.get('boost-loop')
    if (!context || !buffer) return
    if (active && !this.boost) {
      const source = context.createBufferSource()
      const gain = context.createGain()
      source.buffer = buffer
      source.loop = true
      gain.gain.value = 0
      source.connect(gain).connect(this.master!)
      gain.gain.setTargetAtTime(0.26, context.currentTime, 0.08)
      source.start()
      this.boost = source
      this.boostGain = gain
    } else if (!active && this.boost) {
      this.boostGain!.gain.setTargetAtTime(0, context.currentTime, 0.04)
      this.boost.stop(context.currentTime + 0.17)
      this.boost = this.boostGain = undefined
    }
  }

  event(event: CombatEvent, listener: Vec3, facing: Vec3, phase?: EventPhase) {
    if (phase === 'confirmed' && event.type === 'shot') return
    const point = 'point' in event ? event.point : 'from' in event ? event.from : listener
    switch (event.type) {
      case 'shot': {
        const at = performance.now()
        if (this.lastShot?.source === event.source && at - this.lastShot.at < 30) return
        this.lastShot = { source: event.source, at }
        this.play(event.weapon, point, listener, facing, 0.42)
        break
      }
      case 'reload':
        this.play('reload', point, listener, facing, 0.23, event.phase === 'start' ? 0.83 : 1)
        break
      case 'melee': this.play('sword', point, listener, facing, 0.37, event.heavy ? 0.75 : 1.15); break
      case 'parry':
        this.play('sword', point, listener, facing, 0.7, 1.75)
        this.play('impact', point, listener, facing, 0.36, 1.42)
        break
      case 'rebound': this.play('impact', point, listener, facing, 0.34, 1.24); break
      case 'launch': this.play('boost', point, listener, facing, 0.26, 1.4); break
      case 'hit':
        if (event.melee) this.play('impact', point, listener, facing, 0.62, event.heavy ? 0.72 : 1.15)
        break
      case 'footstep': this.play('footstep', point, listener, facing, event.heavy ? 0.34 : 0.13, event.heavy ? 0.58 : 1); break
      case 'land': this.play('land', point, listener, facing, 0.24); break
      case 'boost': this.play('boost', point, listener, facing, 0.27); break
      case 'area': this.play('impact', point, listener, facing, 0.51); break
      case 'death': this.play('impact', point, listener, facing, 0.28, 1.3); break
      case 'telegraph':
        if (event.attack === 'heavy') this.playTones(heavyMeleeTones, point, listener, facing, 0.34)
        else this.play('sword', point, listener, facing, 0.17, 0.68)
        break
      case 'ability': this.playAbility(event, listener, facing); break
    }
  }

  private playAbility(event: Extract<CombatEvent, { type: 'ability' }>, listener: Vec3, facing: Vec3) {
    const { ability, cue } = event
    if (ability === 'kickback' && cue === 'impact') return
    let tones = abilityTones[ability]
    let volume = 0.19
    if (cue === 'charge') {
      tones = [['triangle', 100, 890, event.duration ?? 0.65], ['sine', 146, 1120, 0.48, 0.12]]
    } else if (cue === 'reflect') {
      tones = [['triangle', 820, 1660, 0.17], ['sine', 1440, 1220, 0.22, 0.05]]
    } else if (cue === 'impact') {
      if (ability === 'meteor') {
        tones = [['triangle', 130, 38, 0.44], ['square', 190, 62, 0.17]]
        this.play('impact', event.point, listener, facing, 0.65, 0.63)
      } else {
        tones = [['triangle', ability === 'rail' ? 620 : 420, 90, 0.1]]
        volume = 0.09
      }
    }
    this.playTones(tones, event.point, listener, facing, volume)
  }

  private playTones(tones: readonly Tone[], point: Vec3, listener: Vec3, facing: Vec3, volume: number) {
    const context = this.context
    if (!context || context.state !== 'running') return
    const offset = minus(point, listener)
    const distance = length(offset)
    if (distance > 65) return
    const pan = context.createStereoPanner()
    pan.pan.value = dot(unit(offset), vec(-facing.z, 0, facing.x)) * Math.min(0.95, distance * 0.15)
    pan.connect(this.master!)
    let remaining = tones.length
    for (const [wave, from, to, duration, delay = 0] of tones) {
      const at = context.currentTime + delay
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      oscillator.type = wave
      oscillator.frequency.setValueAtTime(from, at)
      oscillator.frequency.exponentialRampToValueAtTime(to, at + duration)
      gain.gain.setValueAtTime(0.0001, at)
      gain.gain.exponentialRampToValueAtTime(volume / (tones.length * (1 + distance * 0.16)), at + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, at + duration)
      oscillator.connect(gain).connect(pan)
      oscillator.start(at)
      oscillator.stop(at + duration)
      oscillator.onended = () => {
        oscillator.disconnect()
        gain.disconnect()
        if (--remaining === 0) pan.disconnect()
      }
    }
  }

  progression(event: ProgressEvent, listener: Vec3, facing: Vec3) {
    switch (event.type) {
      case 'supplyArrival': this.play('supply', event.position, listener, facing, 0.5); break
      case 'supplyBreak': this.play('impact', event.position, listener, facing, 0.55); break
      case 'pickup': this.play('pickup', listener, listener, facing, 0.3, event.kind === 'chip' ? 1.24 : 1); break
      case 'bounty': this.play('bounty', event.position, listener, facing, 0.4); break
      case 'selection': this.play('selection', listener, listener, facing, 0.34); break
    }
  }

  private play(cue: Cue, point: Vec3, listener: Vec3, facing: Vec3, volume: number, rate = 1) {
    const context = this.context
    const buffer = this.sounds.get(cue)
    if (!context || context.state !== 'running' || !buffer) return
    const offset = minus(point, listener)
    const distance = length(offset)
    if (distance > 85) return
    const source = context.createBufferSource()
    const gain = context.createGain()
    const pan = context.createStereoPanner()
    source.buffer = buffer
    source.playbackRate.value = rate
    gain.gain.value = volume / (1 + distance * 0.15)
    pan.pan.value = dot(unit(offset), vec(-facing.z, 0, facing.x)) * Math.min(0.95, distance * 0.15)
    source.connect(gain).connect(pan).connect(this.master!)
    source.start()
  }
}
