import type { CombatEvent } from '../../packages/shared/combat/arena'
import type { ProgressEvent } from '../../packages/shared/match/ffa'
import { dot, length, minus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import type { EventPhase } from './connection'

const cues = ['rifle', 'smg', 'shotgun', 'precision', 'launcher', 'reload', 'footstep', 'land', 'boost', 'boost-loop',
  'sword', 'impact', 'pickup', 'supply', 'bounty', 'selection'] as const
type Cue = typeof cues[number]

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
      case 'hit':
        if (event.melee) this.play('impact', point, listener, facing, 0.62, event.killed ? 0.83 : 1.13)
        break
      case 'footstep': this.play('footstep', point, listener, facing, event.heavy ? 0.34 : 0.13, event.heavy ? 0.58 : 1); break
      case 'land': this.play('land', point, listener, facing, 0.24); break
      case 'boost': this.play('boost', point, listener, facing, 0.27); break
      case 'area': this.play('impact', point, listener, facing, 0.51); break
      case 'death': this.play('impact', point, listener, facing, 0.28, 1.3); break
      case 'telegraph': this.play('sword', point, listener, facing, 0.17, 0.68); break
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
