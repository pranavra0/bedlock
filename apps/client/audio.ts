import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import type { Ability } from '../../packages/content/abilities/pilot'
import { swordTuning } from '../../packages/content/weapons/pilot'
import type { ProgressEvent } from '../../packages/shared/match/ffa'
import { seededRandom } from '../../packages/shared/match/random'
import { dot, length, minus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import type { EventPhase } from './connection'
import { explosionPresets, type ExplosionKind } from './explosion-presets'
import { confirmationKind, impactFeedback, type ConfirmationKind, type Hit } from './impact-feedback'
import { impactSample, impactSamples, type ImpactSample } from './impact-audio'

const cues = ['rifle', 'smg', 'shotgun', 'precision', 'launcher', 'reload', 'footstep', 'land', 'boost',
  'sword', 'impact', 'pickup', 'supply'] as const
type Cue = typeof cues[number]
type Tone = readonly [wave: OscillatorType, from: number, to: number, length: number, delay?: number, wobble?: number]
const bountyTones: readonly Tone[] = [['sine', 523, 523, 0.18], ['sine', 784, 784, 0.3, 0.16]]
// Bridge: a short blip for chips until pickup audio gets a proper pass.
const chipTones: readonly Tone[] = [['sine', 1320, 1480, 0.06]]
// Deploys chirp up, recalls chirp down, and a destroyed drone sputters out.
const droneTones: Record<string, readonly Tone[]> = {
  deploy: [['square', 660, 1320, 0.09], ['sine', 1320, 1760, 0.06, 0.07]],
  recall: [['square', 1100, 620, 0.09]],
  dock: [['triangle', 880, 880, 0.05], ['sine', 1320, 1320, 0.07, 0.05]],
  destroyed: [['sawtooth', 520, 90, 0.45, 0, 18], ['triangle', 300, 60, 0.35, 0.05]],
  reboot: [['sine', 440, 880, 0.18], ['sine', 880, 1175, 0.12, 0.18]],
}
/** The heavy's preparation: a rising swell from the cue to the strike, its pitch climbing through the commit. */
const heavyMeleeTones: readonly Tone[] = [
  ['triangle', 220, 520, swordTuning.heavyWindup - swordTuning.heavyCue],
]
/** The point of no return: a short bright ping layered on the swell. */
const commitTones: readonly Tone[] = [['sine', 1240, 1660, 0.09], ['triangle', 620, 830, 0.12]]
const guardTones: readonly Tone[] = [['sine', 1880, 1720, 0.22, 0, 0.04], ['triangle', 940, 900, 0.18]]
const feintTones: readonly Tone[] = [['triangle', 520, 240, 0.12]]
const airshotTones: readonly Tone[] = [['sine', 1568, 1568, 0.09], ['sine', 2093, 2093, 0.16, 0.07], ['triangle', 3136, 3136, 0.12, 0.12]]

/** Filtered-noise one-shots: a band sweep from one center to another. */
interface Sweep { from: number; to: number; length: number; q: number; volume: number; attack?: number; kind?: BiquadFilterType }
const sweeps = {
  light: { from: 900, to: 3600, length: 0.13, q: 1.4, volume: 0.36, attack: 0.012 },
  heavy: { from: 380, to: 1900, length: 0.24, q: 1.1, volume: 0.5, attack: 0.02 },
  lunge: { from: 260, to: 2400, length: 0.2, q: 0.9, volume: 0.42, attack: 0.008 },
  whiff: { from: 1500, to: 240, length: 0.28, q: 1.6, volume: 0.24, attack: 0.01 },
  deflection: { from: 600, to: 5200, length: 0.22, q: 3.5, volume: 0.42, attack: 0.004 },
  guard: { from: 3400, to: 2600, length: 0.12, q: 5, volume: 0.16, attack: 0.004 },
} satisfies Record<string, Sweep>

function noiseSample(context: AudioContext) {
  const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate)
  const samples = buffer.getChannelData(0)
  const random = seededRandom(0x6a657470)
  for (let i = 0; i < samples.length; i++) samples[i] = random() * 2 - 1
  return buffer
}

/** The local jetpack: a filtered noise roar with a low rumble, opened by thrust and choked as fuel runs low. */
interface JetVoice { source: AudioBufferSourceNode; filter: BiquadFilterNode; rumble: OscillatorNode; gain: GainNode }
interface RocketVoice { source: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode; pan: StereoPannerNode }
const rocketVoiceLimit = 4
/** The Titan's tells: a rising crouch for the pounce aim, a low swell for the Roar windup, and a growl as it grows. */
const titanTones: Record<string, readonly Tone[]> = {
  pounceAim: [['triangle', 110, 220, 0.4]],
  pounce: [['sawtooth', 160, 70, 0.32, 0, 10], ['sine', 90, 50, 0.3]],
  roarWindup: [['sawtooth', 70, 140, 0.3, 0, 14], ['triangle', 140, 280, 0.3]],
  roar: [['sawtooth', 140, 45, 0.9, 0, 22], ['sine', 60, 30, 1.1], ['triangle', 280, 90, 0.7, 0.05]],
  grab: [['square', 220, 110, 0.12], ['sine', 120, 70, 0.2]],
  throw: [['sawtooth', 240, 80, 0.25, 0, 12]],
  rescue: [['triangle', 520, 1040, 0.18], ['sine', 1040, 1560, 0.14, 0.12]],
  growth: [['sawtooth', 40, 150, 4.6, 0, 18], ['sine', 55, 220, 4.8, 0.2]],
}

const abilityTones: Record<Ability, readonly Tone[]> = {
  gravity: [['sine', 82, 52, 0.58], ['triangle', 340, 149, 0.43], ['sine', 410, 100, 0.47, 0.12]],
  rift: [['sine', 450, 1400, 0.13], ['triangle', 950, 136, 0.20, 0.11]],
  bouncePad: [['triangle', 200, 980, 0.2]],
  meteor: [['sine', 1100, 98, 0.58], ['triangle', 200, 50, 0.47]],
  dodgeball: [['triangle', 190, 315, 0.17, 0, 0.23], ['sine', 355, 174, 0.24, 0.06, 0.24]],
}

const dodgeballBoing: readonly Tone[] = [
  ['triangle', 330, 116, 0.43, 0, 0.62],
  ['sine', 544, 194, 0.34, 0.024, 0.48],
  ['sine', 95, 42, 0.12],
]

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
  private lastShot?: { source: string; at: number }
  private blastSample?: AudioBuffer
  private blastVoices = 0
  private readonly impactSounds = new Map<ImpactSample, AudioBuffer>()
  private pendingConfirmation?: ConfirmationKind
  private confirmationVoice?: { kind: ConfirmationKind; source: AudioBufferSourceNode; gain: GainNode }
  private contactVoices = 0
  private lastContact?: { owner: string; cue: ImpactSample; at: number }
  private lastConfirmation = -Infinity
  private noise?: AudioBuffer
  private jetVoice?: JetVoice
  private jetOn = false
  private duckUntil = 0
  private readonly rockets = new Map<string, RocketVoice>()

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

  event(event: CombatEvent, listener: Vec3, facing: Vec3, phase?: EventPhase,
    owner = 'source' in event ? event.source : '') {
    if (phase === 'confirmed' && event.type === 'shot') return
    const point = 'point' in event ? event.point : 'from' in event ? event.from : listener
    switch (event.type) {
      case 'shot': {
        const at = performance.now()
        if (this.lastShot?.source === event.source && at - this.lastShot.at < 30) return
        this.lastShot = { source: event.source, at }
        this.play(event.weapon === 'pistol' ? 'rifle' : event.weapon === 'sniper' ? 'precision' : event.weapon, point, listener, facing, 0.42)
        break
      }
      case 'reload':
        this.play('reload', point, listener, facing, 0.23, event.phase === 'start' ? 0.83 : 1)
        break
      case 'melee':
        this.play('sword', point, listener, facing, 0.3, event.heavy ? 0.75 : 1.15)
        this.sweep(event.heavy ? sweeps.heavy : sweeps.light, point, listener, facing)
        break
      case 'lunge':
        this.play('boost', point, listener, facing, 0.24, 1.75)
        this.sweep(sweeps.lunge, point, listener, facing)
        break
      case 'drone': this.playTones(droneTones[event.phase] ?? [], point, listener, facing, 0.3, 60, 0.005); break
      case 'parry':
        this.duckJet()
        this.contactSound('parry', owner, point, listener, facing)
        break
      case 'action':
        if (event.action === 'strike') this.playTones(heavyMeleeTones, point, listener, facing, 0.2, 80, 0.008)
        else if (event.action === 'pounce') this.playTones(titanTones[event.phase === 'windup' ? 'pounceAim' : 'pounce'], point, listener, facing, 0.4, 80, 0.01)
        else if (event.action === 'roar') this.playTones(titanTones[event.phase === 'windup' ? 'roarWindup' : 'roar'], point, listener, facing, 0.55, 60, 0.02)
        else this.play('boost', point, listener, facing, 0.35, 0.84)
        break
      case 'grab':
        this.playTones(titanTones[event.phase === 'hold' ? 'grab' : event.phase], point, listener, facing, 0.45, 80, 0.01)
        break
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
        this.duckJet()
        if (event.attack === 'heavy') this.playTones(heavyMeleeTones, point, listener, facing, 0.34)
        else if (event.attack === 'commit') this.playTones(commitTones, point, listener, facing, 0.3, 65, 0.004)
        else if (event.attack === 'guard') {
          this.playTones(guardTones, point, listener, facing, 0.26, 65, 0.003)
          this.sweep(sweeps.guard, point, listener, facing)
        } else if (event.attack === 'feint') this.playTones(feintTones, point, listener, facing, 0.22, 65, 0.004)
        else if (event.attack === 'whiff') this.sweep(sweeps.whiff, point, listener, facing)
        else this.play('sword', point, listener, facing, 0.17, 0.68)
        break
      case 'impact':
        if (event.deflection) {
          this.contactSound('deflection', owner, point, listener, facing)
          this.sweep(sweeps.deflection, point, listener, facing)
        }
        break
      case 'ability': this.playAbility(event, listener, facing); break
    }
  }

  private playAbility(event: Extract<CombatEvent, { type: 'ability' }>, listener: Vec3, facing: Vec3) {
    const { ability, cue } = event
    if (ability === 'dodgeball' && (cue === 'bounce' || cue === 'impact')) {
      this.playTones(dodgeballBoing, event.point, listener, facing, cue === 'bounce' ? 0.47 : 0.40, 76)
      return
    }
    let tones = abilityTones[ability]
    let volume = 0.19
    if (cue === 'impact') {
      if (ability === 'meteor') {
        tones = [['triangle', 130, 38, 0.44], ['square', 190, 62, 0.17]]
      } else {
        tones = [['triangle', 420, 90, 0.1]]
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

  /** A rocket that met an airborne pilot directly: a bright three-note chime for the shooter. */
  airshot() {
    if (!this.context) return
    this.playTones(airshotTones, vec(), vec(), vec(0, 0, -1), 0.34, 65, 0.004)
  }

  private sweep(shape: Sweep, point: Vec3, listener: Vec3, facing: Vec3, range = 60) {
    const context = this.context
    if (!context || context.state !== 'running') return
    const offset = minus(point, listener)
    const distance = length(offset)
    if (distance > range) return
    const at = context.currentTime
    const source = context.createBufferSource()
    source.buffer = this.noise ??= noiseSample(context)
    const filter = context.createBiquadFilter()
    filter.type = shape.kind ?? 'bandpass'
    filter.Q.value = shape.q
    filter.frequency.setValueAtTime(shape.from, at)
    filter.frequency.exponentialRampToValueAtTime(shape.to, at + shape.length)
    const gain = context.createGain()
    gain.gain.setValueAtTime(0.0001, at)
    gain.gain.exponentialRampToValueAtTime(shape.volume / (1 + distance * 0.15), at + (shape.attack ?? 0.01))
    gain.gain.exponentialRampToValueAtTime(0.0001, at + shape.length)
    const pan = context.createStereoPanner()
    pan.pan.value = dot(unit(offset), vec(-facing.z, 0, facing.x)) * Math.min(0.95, distance * 0.15)
    source.connect(filter).connect(gain).connect(pan).connect(this.master!)
    source.start(at, Math.random() * 1.5)
    source.stop(at + shape.length + 0.02)
    source.onended = () => {
      source.disconnect()
      filter.disconnect()
      gain.disconnect()
      pan.disconnect()
    }
  }

  private duckJet() { this.duckUntil = (this.context?.currentTime ?? 0) + 0.35 }

  /**
   * The local jetpack loop: ignition swell, a sustained roar that opens with thrust,
   * a clipped cutoff on release, and a sputter when the tank is nearly dry. Silent when dead or in menus.
   */
  jet(state: { boosting: boolean; fuel: number; alive: boolean }) {
    const context = this.context
    if (!context || context.state !== 'running') return
    const on = state.boosting && state.alive
    const at = context.currentTime
    let voice = this.jetVoice
    if (on && !voice) {
      const source = context.createBufferSource()
      source.buffer = this.noise ??= noiseSample(context)
      source.loop = true
      const filter = context.createBiquadFilter()
      filter.type = 'lowpass'
      filter.Q.value = 0.8
      filter.frequency.value = 500
      const rumble = context.createOscillator()
      rumble.type = 'sawtooth'
      rumble.frequency.value = 46
      const rumbleGain = context.createGain()
      rumbleGain.gain.value = 0.12
      const gain = context.createGain()
      gain.gain.value = 0.0001
      source.connect(filter).connect(gain)
      rumble.connect(rumbleGain).connect(filter)
      gain.connect(this.master!)
      source.start()
      rumble.start()
      voice = this.jetVoice = { source, filter, rumble, gain }
    }
    if (!voice) return
    if (on) {
      if (!this.jetOn) {
        // Ignition: a quick bright swell that settles into the sustain.
        voice.filter.frequency.cancelScheduledValues(at)
        voice.filter.frequency.setValueAtTime(2600, at)
        voice.filter.frequency.setTargetAtTime(1100, at + 0.05, 0.12)
        voice.gain.gain.cancelScheduledValues(at)
        voice.gain.gain.setTargetAtTime(0.26, at, 0.025)
      }
      const low = state.fuel < 0.2
      // Low fuel sputters: the roar gutters on an irregular beat and narrows.
      const sputter = low ? 0.35 + 0.65 * Math.abs(Math.sin(at * 23 + Math.sin(at * 7) * 3)) : 1
      const duck = at < this.duckUntil ? 0.45 : 1
      voice.gain.gain.setTargetAtTime(0.2 * sputter * duck, at, 0.03)
      voice.filter.frequency.setTargetAtTime((low ? 650 : 1000) + sputter * 250, at, 0.06)
      voice.rumble.frequency.setTargetAtTime(low ? 38 : 46, at, 0.1)
    } else if (this.jetOn) {
      // Cutoff: a fast choke rather than a long fade.
      voice.filter.frequency.setTargetAtTime(300, at, 0.04)
      voice.gain.gain.setTargetAtTime(0.0001, at, 0.04)
    }
    this.jetOn = on
  }

  /** Stops the jet loop outright, for death, reset and menus. */
  stopJet() {
    const voice = this.jetVoice
    this.jetVoice = undefined
    this.jetOn = false
    if (!voice) return
    voice.source.stop()
    voice.rumble.stop()
    voice.source.disconnect()
    voice.rumble.disconnect()
    voice.filter.disconnect()
    voice.gain.disconnect()
  }

  /** Spatial flight loops for the nearest few rockets: a hissing whistle that pans and Doppler-bends as it passes. */
  rocketLoops(rockets: readonly { id: string; position: Vec3; velocity?: Vec3 }[], listener: Vec3, facing: Vec3) {
    const context = this.context
    if (!context || context.state !== 'running') return
    const nearest = rockets.map(rocket => ({ rocket, distance: length(minus(rocket.position, listener)) }))
      .filter(({ distance }) => distance < 70).sort((a, b) => a.distance - b.distance).slice(0, rocketVoiceLimit)
    const keep = new Set(nearest.map(({ rocket }) => rocket.id))
    for (const [id, voice] of this.rockets) {
      if (keep.has(id)) continue
      voice.gain.gain.setTargetAtTime(0.0001, context.currentTime, 0.03)
      voice.source.stop(context.currentTime + 0.15)
      this.rockets.delete(id)
    }
    const at = context.currentTime
    for (const { rocket, distance } of nearest) {
      let voice = this.rockets.get(rocket.id)
      if (!voice) {
        const source = context.createBufferSource()
        source.buffer = this.noise ??= noiseSample(context)
        source.loop = true
        const filter = context.createBiquadFilter()
        filter.type = 'bandpass'
        filter.Q.value = 4
        filter.frequency.value = 1400
        const gain = context.createGain()
        gain.gain.value = 0.0001
        const pan = context.createStereoPanner()
        source.connect(filter).connect(gain).connect(pan).connect(this.master!)
        source.start(at, Math.random() * 1.5)
        source.onended = () => {
          source.disconnect()
          filter.disconnect()
          gain.disconnect()
          pan.disconnect()
        }
        voice = { source, filter, gain, pan }
        this.rockets.set(rocket.id, voice)
      }
      const offset = minus(rocket.position, listener)
      // Approaching rockets whistle higher, receding ones drop.
      const closing = rocket.velocity ? -dot(rocket.velocity, unit(offset)) : 0
      voice.filter.frequency.setTargetAtTime(1400 * Math.pow(2, Math.max(-1, Math.min(1, closing / 60))), at, 0.05)
      voice.gain.gain.setTargetAtTime(0.22 / (1 + distance * 0.12), at, 0.04)
      voice.pan.pan.setTargetAtTime(dot(unit(offset), vec(-facing.z, 0, facing.x)) * Math.min(0.95, distance * 0.15), at, 0.04)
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

  /** The selected pilot's growth into the Titan: a long rising growl the whole arena hears. */
  titanGrowth(point: Vec3, listener: Vec3, facing: Vec3) {
    this.playTones(titanTones.growth, point, listener, facing, 0.6, 400, 0.3)
  }

  progression(event: ProgressEvent, listener: Vec3, facing: Vec3) {
    switch (event.type) {
      case 'supplyArrival': this.play('supply', event.position, listener, facing, 0.5); break
      case 'pickup':
        if (event.kind === 'chip') this.playTones(chipTones, listener, listener, facing, 0.12, 65, 0.004)
        else this.play('pickup', listener, listener, facing, 0.3)
        break
      case 'bounty': this.playTones(bountyTones, event.position, listener, facing, 0.4, 260); break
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
