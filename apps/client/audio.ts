import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import type { Ability } from '../../packages/content/abilities/pilot'
import { swordTuning } from '../../packages/content/weapons/pilot'
import type { ChipTransfer, ProgressEvent } from '../../packages/shared/match/ffa'
import { seededRandom } from '../../packages/shared/match/random'
import { dot, length, minus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import type { EventPhase } from './connection'
import { explosionPresets, type ExplosionKind } from './explosion-presets'
import type { TrailPose } from './trail-view'
import { confirmationKind, impactFeedback, type ConfirmationKind, type Hit } from './impact-feedback'
import { impactSample, impactSamples, type ImpactSample } from './impact-audio'

const cues = ['rifle', 'smg', 'shotgun', 'precision', 'launcher', 'reload', 'footstep', 'land', 'boost', 'boost-loop',
  'sword', 'impact', 'pickup', 'supply'] as const
type Cue = typeof cues[number]
type Tone = readonly [wave: OscillatorType, from: number, to: number, length: number, delay?: number, wobble?: number]
// Steals ring like a register, spills tinkle outward, bursts crash, and banking ticks upward.
const chipTones: Record<ChipTransfer, (count: number) => readonly Tone[]> = {
  steal: count => [['square', 1568, 1568, 0.07], ['triangle', 2093, 2093, 0.22, 0.06],
    ...Array.from({ length: Math.min(3, count) }, (_, i): Tone => ['sine', 2637, 2794, 0.09, 0.1 + i * 0.05])],
  strip: count => Array.from({ length: Math.min(5, count + 1) }, (_, i): Tone => ['triangle', 2400 - i * 180, 1900 - i * 160, 0.08, i * 0.035]),
  burst: count => [['triangle', 420, 140, 0.4],
    ...Array.from({ length: Math.min(7, 2 + Math.floor(count / 4)) }, (_, i): Tone => ['triangle', 2600 - i * 150, 1700, 0.1, 0.03 + i * 0.03])],
  bank: () => [['sine', 1318, 1760, 0.09]],
  drone: count => Array.from({ length: Math.min(4, count) }, (_, i): Tone => ['sine', 1975 + i * 130, 2217 + i * 130, 0.07, i * 0.045]),
}
// Deploys chirp up, recalls chirp down, and a destroyed drone sputters out.
const droneTones: Record<string, readonly Tone[]> = {
  deploy: [['square', 660, 1320, 0.09], ['sine', 1320, 1760, 0.06, 0.07]],
  recall: [['square', 1100, 620, 0.09]],
  dock: [['triangle', 880, 880, 0.05], ['sine', 1320, 1320, 0.07, 0.05]],
  destroyed: [['sawtooth', 520, 90, 0.45, 0, 18], ['triangle', 300, 60, 0.35, 0.05]],
  reboot: [['sine', 440, 880, 0.18], ['sine', 880, 1175, 0.12, 0.18]],
  burnout: [['square', 520, 260, 0.22, 0, 9]],
}
const liftBeaconTones: readonly Tone[] = [['sine', 523, 523, 0.35], ['sine', 659, 659, 0.35, 0.38], ['sine', 784, 784, 0.6, 0.76]]
const liftHornTones: readonly Tone[] = [['sawtooth', 98, 104, 1.1], ['sawtooth', 147, 155, 1.1], ['triangle', 196, 196, 0.9, 0.1]]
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
  arcShot: [['triangle', 2320, 1690, 0.039], ['sine', 3140, 2990, 0.031]],
  meteor: [['sine', 1100, 98, 0.58], ['triangle', 200, 50, 0.47]],
  dodgeball: [['triangle', 190, 315, 0.17, 0, 0.23], ['sine', 355, 174, 0.24, 0.06, 0.24]],
  grapple: [['triangle', 920, 265, 0.13, 0, 0.1], ['sine', 1410, 780, 0.11, 0.06]],
}

const dodgeballBoing: readonly Tone[] = [
  ['triangle', 330, 116, 0.43, 0, 0.62],
  ['sine', 544, 194, 0.34, 0.024, 0.48],
  ['sine', 95, 42, 0.12],
]
const arcDirect: readonly Tone[] = [['triangle', 1490, 1470, 0.089], ['sine', 2220, 2200, 0.106, 0.009], ['sine', 3770, 3250, 0.032]]
const arcTerrain: readonly Tone[] = [['triangle', 1230, 640, 0.054]]
const hissRange = 22

interface HissVoice {
  source: AudioBufferSourceNode
  filter: BiquadFilterNode
  gain: GainNode
  pan: StereoPannerNode
}

function explosionSample(context: AudioContext) {
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * 1.3), context.sampleRate)
  const samples = buffer.getChannelData(0)
  const random = seededRandom(0x426c6173)
  let bass = 0, body = 0, angle = 0
  for (let i = 0; i < samples.length; i++) {
    const t = i / buffer.sampleRate
    const noise = random() * 2 - 1
    bass += (noise - bass) * (1 - Math.exp(-620 / buffer.sampleRate))
    body += (noise - body) * (1 - Math.exp(-5200 / buffer.sampleRate))
    angle += 2 * Math.PI * (31 + 116 * Math.exp(-t * 21)) / buffer.sampleRate
    const thump = (Math.sin(angle) * 0.32 + bass * 1.36) * Math.exp(-t * 5.5)
    const crack = (body - bass) * 1.29 * Math.exp(-t * 26)
    const tail = body * Math.pow(0.52 + 0.48 * Math.sin(t * 83 + 2.0 * Math.sin(t * 43)), 5) * Math.exp(-t * 4.8)
    samples[i] = Math.tanh((thump + crack + 0.44 * tail) * Math.min(1, t * 480))
  }
  return buffer
}

export class GameAudio {
  private context?: AudioContext
  private master?: GainNode
  private volume = 0.65
  private readonly sounds = new Map<Cue, AudioBuffer>()
  private boost?: AudioBufferSourceNode
  private boostGain?: GainNode
  private lastShot?: { source: string; at: number }
  private blastSample?: AudioBuffer
  private blastVoices = 0
  private flightNoise?: AudioBuffer
  private readonly hiss = new Map<string, HissVoice>()
  private readonly impactSounds = new Map<ImpactSample, AudioBuffer>()
  private pendingConfirmation?: ConfirmationKind
  private confirmationVoice?: { kind: ConfirmationKind; source: AudioBufferSourceNode; gain: GainNode }
  private contactVoices = 0
  private lastContact?: { owner: string; cue: ImpactSample; at: number }
  private lastConfirmation = -Infinity

  resume() {
    if (!this.context) {
      const context = new AudioContext()
      this.context = context
      this.master = context.createGain()
      this.master.gain.value = this.volume
      const limiter = context.createDynamicsCompressor()
      limiter.threshold.value = -8
      limiter.knee.value = 12
      limiter.ratio.value = 8
      this.master.connect(limiter).connect(context.destination)
      for (const kind of Object.keys(impactSamples) as ImpactSample[]) {
        this.impactSounds.set(kind, impactSample(context, kind))
      }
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

  queueConfirmation(event: Hit) {
    if (event.melee && !event.killed) return
    const kind = confirmationKind(event)
    const pending = this.pendingConfirmation
    if (!pending || impactFeedback.confirmation[kind].priority > impactFeedback.confirmation[pending].priority) {
      this.pendingConfirmation = kind
    }
  }

  flushConfirmation() {
    const kind = this.pendingConfirmation
    this.pendingConfirmation = undefined
    const context = this.context
    if (!kind || !context || context.state !== 'running') return
    const now = context.currentTime
    const previous = this.confirmationVoice
    if (kind === 'hit' && now - this.lastConfirmation < impactFeedback.confirmationInterval) return
    if (previous && impactFeedback.confirmation[kind].priority <= impactFeedback.confirmation[previous.kind].priority) return
    if (previous) {
      previous.gain.gain.setTargetAtTime(0, now, 0.008)
      previous.source.stop(now + 0.026)
    }
    const voice = this.confirmationVoice = { kind, ...this.impactVoice(context, kind) }
    this.lastConfirmation = now
    voice.gain.connect(this.master!)
    voice.source.onended = () => {
      if (this.confirmationVoice === voice) this.confirmationVoice = undefined
      voice.source.disconnect()
      voice.gain.disconnect()
    }
    voice.source.start()
  }

  private impactVoice(context: AudioContext, kind: ImpactSample) {
    const source = context.createBufferSource()
    const gain = context.createGain()
    source.buffer = this.impactSounds.get(kind)!
    source.playbackRate.value = 0.96 + Math.random() * 0.08
    gain.gain.value = impactSamples[kind].gain
    source.connect(gain)
    return { source, gain }
  }

  private contactSound(cue: ImpactSample, owner: string, point: Vec3, listener: Vec3, facing: Vec3, rate = 1) {
    const context = this.context
    if (!context || context.state !== 'running' || this.contactVoices >= 5) return
    const at = context.currentTime
    const last = this.lastContact
    if (last?.owner === owner && last.cue === cue && at - last.at < 0.045) return
    const offset = minus(point, listener)
    const distance = length(offset)
    if (distance > 60) return
    this.lastContact = { owner, cue, at }
    const { source, gain } = this.impactVoice(context, cue)
    const pan = context.createStereoPanner()
    source.playbackRate.value *= rate
    gain.gain.value /= 1 + distance * 0.15
    pan.pan.value = dot(unit(offset), vec(-facing.z, 0, facing.x)) * Math.min(0.95, distance * 0.15)
    gain.connect(pan).connect(this.master!)
    this.contactVoices++
    source.onended = () => {
      this.contactVoices--
      source.disconnect()
      gain.disconnect()
      pan.disconnect()
    }
    source.start()
  }

  updateBoost(active: boolean, speed = 0, vertical = 0) {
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
    } else if (active && this.boost) {
      this.boost.playbackRate.setTargetAtTime(0.72 + Math.min(0.87, speed / 70 + Math.abs(vertical) / 140), context.currentTime, 0.11)
    } else if (!active && this.boost) {
      this.boostGain!.gain.setTargetAtTime(0, context.currentTime, 0.04)
      this.boost.stop(context.currentTime + 0.17)
      this.boost = this.boostGain = undefined
    }
  }

  updateArcFlights(flights: readonly TrailPose[], listener: Vec3, facing: Vec3) {
    const context = this.context
    if (!context || context.state !== 'running') return
    for (const id of this.hiss.keys()) {
      const flight = flights.find(row => row.id === id)
      if (!flight || length(minus(flight.position, listener)) >= hissRange) this.stopHiss(id)
    }
    const right = vec(-facing.z, 0, facing.x)
    for (const flight of flights) {
      const offset = minus(flight.position, listener)
      const distance = length(offset)
      if (distance >= hissRange) continue
      let voice = this.hiss.get(flight.id)
      if (!voice) {
        if (this.hiss.size >= 8) continue
        if (!this.flightNoise) {
          this.flightNoise = context.createBuffer(1, Math.floor(context.sampleRate * 0.5), context.sampleRate)
          const frames = this.flightNoise.getChannelData(0)
          const random = seededRandom(0x417263)
          for (let i = 0; i < frames.length; i++) frames[i] = random() * 2 - 1
        }
        const source = context.createBufferSource()
        const filter = context.createBiquadFilter()
        const gain = context.createGain()
        const pan = context.createStereoPanner()
        source.buffer = this.flightNoise
        source.loop = true
        filter.type = 'bandpass'
        filter.Q.value = 0.85
        gain.gain.value = 0
        source.connect(filter).connect(gain).connect(pan).connect(this.master!)
        source.start()
        voice = { source, filter, gain, pan }
        this.hiss.set(flight.id, voice)
      }
      const toward = unit(offset)
      voice.gain.gain.setTargetAtTime(0.12 * (1 - distance / hissRange) ** 2, context.currentTime, 0.024)
      voice.pan.pan.setTargetAtTime(dot(toward, right) * Math.min(0.9, distance * 0.21), context.currentTime, 0.024)
      voice.filter.frequency.setTargetAtTime(2900 - dot(flight.direction, toward) * 800, context.currentTime, 0.038)
    }
  }

  private stopHiss(id: string) {
    const voice = this.hiss.get(id)
    if (!voice || !this.context) return
    this.hiss.delete(id)
    const at = this.context.currentTime
    voice.gain.gain.setTargetAtTime(0, at, 0.012)
    voice.source.onended = () => {
      voice.source.disconnect()
      voice.filter.disconnect()
      voice.gain.disconnect()
      voice.pan.disconnect()
    }
    voice.source.stop(at + 0.06)
  }

  clearArcFlights() {
    for (const id of this.hiss.keys()) this.stopHiss(id)
  }

  event(event: CombatEvent, listener: Vec3, facing: Vec3, phase?: EventPhase,
    owner = 'source' in event ? event.source : '') {
    if (phase === 'confirmed' && event.type === 'shot') return
    const point = 'point' in event ? event.point : 'from' in event ? event.from : listener
    switch (event.type) {
      case 'shot': {
        const at = performance.now()
        if (this.lastShot?.source === event.source && at - this.lastShot.at < 30) return
        this.lastShot = { source: event.source, at }
        this.play(event.weapon === 'pistol' ? 'rifle' : event.weapon === 'revolver' ? 'precision' : event.weapon === 'pipe' ? 'launcher' : event.weapon, point, listener, facing, 0.42)
        break
      }
      case 'reload':
        this.play('reload', point, listener, facing, 0.23, event.phase === 'start' ? 0.83 : 1)
        break
      case 'melee': this.play('sword', point, listener, facing, 0.37, event.heavy ? 0.75 : 1.15); break
      case 'lunge': this.play('boost', point, listener, facing, 0.3, 1.75); break
      case 'pin': this.play('impact', point, listener, facing, 0.62, 0.7); break
      case 'drone': this.playTones(droneTones[event.phase] ?? [], point, listener, facing, 0.3, 60, 0.005); break
      case 'parry':
        this.contactSound('parry', owner, point, listener, facing)
        break
      case 'action':
        if (event.action === 'seismic' || event.action === 'overdrive' || event.action === 'charge' && event.phase === 'windup') {
          this.playTones(heavyMeleeTones, point, listener, facing, 0.33, 80, 0.008)
        } else if (event.action === 'slam') this.play('sword', point, listener, facing, 0.35, 0.57)
        else if (event.action !== 'strike') this.play('boost', point, listener, facing, 0.35, 0.84)
        break
      case 'rebound': this.play('impact', point, listener, facing, 0.54, 1.24); break
      case 'dash':
        this.play('boost', point, listener, facing, 0.4, 1.36)
        break
      case 'launch': this.play('boost', point, listener, facing, 0.26, 1.4); break
      case 'hit':
        if (event.melee) this.contactSound(event.heavy || event.titan ? 'heavy' : 'light', owner, point, listener, facing, event.titan ? 0.78 : 1)
        break
      case 'footstep': this.play('footstep', point, listener, facing, event.heavy ? 0.34 : 0.13, event.heavy ? 0.58 : 1); break
      case 'land': this.play('land', point, listener, facing, 0.24); break
      case 'boost': this.play('boost', point, listener, facing, 0.27); break
      case 'area':
        if (!event.authoritative) this.play('impact', point, listener, facing, 0.32)
        break
      case 'death':
        this.play('impact', point, listener, facing, event.mech ? 0.55 : 0.28, event.mech ? 0.73 : 1.3)
        break
      case 'telegraph':
        if (event.attack === 'heavy') this.playTones(heavyMeleeTones, point, listener, facing, 0.34)
        else this.play('sword', point, listener, facing, 0.17, 0.68)
        break
      case 'impact':
        if (event.deflection) this.contactSound('deflection', owner, point, listener, facing)
        break
      case 'ability':
        if (event.cue === 'reflect') this.contactSound('deflection', owner, point, listener, facing)
        else this.playAbility(event, listener, facing)
        break
      case 'flight':
        if (event.style.kind !== 'ability' || event.style.ability !== 'arcShot') break
        if (event.beat === 'launch') this.playTones(abilityTones.arcShot, point, listener, facing, 0.23, 65, 0.005)
        if (event.beat === 'direct') this.playTones(arcDirect, point, listener, facing, 0.26, 65, 0.004)
        if (event.beat === 'terrain') this.playTones(arcTerrain, point, listener, facing, 0.12, 65, 0.006)
        if (event.beat !== 'launch' && event.beat !== 'turn') this.stopHiss(event.flightId)
        break
    }
  }

  private playAbility(event: Extract<CombatEvent, { type: 'ability' }>, listener: Vec3, facing: Vec3) {
    const { ability, cue } = event
    if (ability === 'dodgeball' && (cue === 'bounce' || cue === 'impact')) {
      this.playTones(dodgeballBoing, event.point, listener, facing, cue === 'bounce' ? 0.47 : 0.40, 76)
      return
    }
    if (ability === 'kickback' && cue === 'impact') return
    let tones = abilityTones[ability]
    let volume = 0.19
    if (cue === 'release') {
      tones = [['triangle', 590, 180, 0.12, 0, 0.2]]
      volume = 0.14
    } else if (cue === 'charge') {
      tones = [['triangle', 100, 890, event.duration ?? 0.65], ['sine', 146, 1120, 0.48, 0.12]]
    } else if (cue === 'impact') {
      if (ability === 'meteor') {
        tones = [['triangle', 130, 38, 0.44], ['square', 190, 62, 0.17]]
      } else {
        tones = [['triangle', ability === 'rail' ? 620 : 420, 90, 0.1]]
        volume = 0.09
      }
    }
    this.playTones(tones, event.point, listener, facing, volume)
  }

  private playTones(tones: readonly Tone[], point: Vec3, listener: Vec3, facing: Vec3, volume: number, range = 65, attack = 0.02) {
    const context = this.context
    if (!context || context.state !== 'running') return
    const offset = minus(point, listener)
    const distance = length(offset)
    if (distance > range) return
    const pan = context.createStereoPanner()
    pan.pan.value = dot(unit(offset), vec(-facing.z, 0, facing.x)) * Math.min(0.95, distance * 0.15)
    pan.connect(this.master!)
    let remaining = tones.length
    for (const [wave, from, to, duration, delay = 0, wobble = 0] of tones) {
      const at = context.currentTime + delay
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      oscillator.type = wave
      if (wobble) {
        const pitch = Float32Array.from({ length: 64 }, (_, i) => {
          const progress = i / 63
          const spring = Math.sin(progress * Math.PI * 8) * Math.exp(-progress * 3)
          return from * Math.pow(to / from, progress) * (1 + wobble * spring)
        })
        oscillator.frequency.setValueCurveAtTime(pitch, at, duration)
      } else {
        oscillator.frequency.setValueAtTime(from, at)
        oscillator.frequency.exponentialRampToValueAtTime(to, at + duration)
      }
      gain.gain.setValueAtTime(0.0001, at)
      gain.gain.exponentialRampToValueAtTime(volume / (tones.length * (1 + distance * (range > 100 ? 0.035 : 0.16))), at + attack)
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

  fracture(point: Vec3, listener: Vec3, facing: Vec3, fallen: boolean) {
    const tones: readonly Tone[] = fallen
      ? [['triangle', 90, 24, 1.3], ['sine', 111, 30, 1.65, 0.22], ['triangle', 175, 65, 0.46, 0.29]]
      : [['triangle', 226, 355, 0.39], ['triangle', 355, 226, 0.39, 0.40], ['sine', 284, 291, 0.65, 0.80]]
    this.playTones(tones, point, listener, facing, fallen ? 0.67 : 0.42, 145)
  }

  salvage(point: Vec3, listener: Vec3, facing: Vec3, docked: boolean) {
    if (docked) this.play('impact', point, listener, facing, 0.47, 0.6)
    this.playTones(docked ? [['triangle', 156, 75, 0.62], ['sine', 79, 36, 0.83]]
      : [['triangle', 132, 207, 1.3], ['sine', 228, 348, 0.52, 0.24]], point, listener, facing, 0.37, 120)
  }

  progression(event: ProgressEvent, listener: Vec3, facing: Vec3) {
    switch (event.type) {
      case 'supplyArrival': this.play('supply', event.position, listener, facing, 0.5); break
      case 'pickup': this.play('pickup', listener, listener, facing, 0.3, event.kind === 'chip' ? 1.24 : 1); break
      case 'chips': this.playTones(chipTones[event.transfer](event.count), event.position, listener, facing,
        event.transfer === 'bank' ? 0.22 : 0.42, 70, 0.005); break
      case 'lift': if (event.phase !== 'departed') this.playTones(event.phase === 'beacon' ? liftBeaconTones : liftHornTones,
        event.position, listener, facing, 0.55, 260); break
    }
  }

  explosion(kind: ExplosionKind, point: Vec3, listener: Vec3, facing: Vec3, seed: number) {
    const context = this.context
    if (!context || context.state !== 'running') return
    const { sound, pitch, priority } = explosionPresets[kind]
    const offset = minus(point, listener)
    const distance = length(offset)
    const range = priority >= 5 ? 140 : 38 + sound * 54
    if (distance >= range || this.blastVoices >= 8 + priority * 2) return
    const source = context.createBufferSource()
    const gain = context.createGain()
    const pan = context.createStereoPanner()
    source.buffer = this.blastSample ??= explosionSample(context)
    source.playbackRate.value = pitch * (0.93 + (seed % 257) / 256 * 0.14)
    gain.gain.value = sound * (1 - distance / range) / (1 + distance * (priority >= 5 ? 0.05 : 0.12))
    pan.pan.value = dot(unit(offset), vec(-facing.z, 0, facing.x)) * Math.min(0.95, distance * 0.15)
    source.connect(gain).connect(pan).connect(this.master!)
    this.blastVoices++
    source.onended = () => {
      this.blastVoices--
      source.disconnect()
      gain.disconnect()
      pan.disconnect()
    }
    source.start()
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
