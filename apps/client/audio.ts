import type { CombatEvent } from '../../packages/shared/combat/combat-input'
import type { Ability } from '../../packages/content/abilities/pilot'
import { swordTuning } from '../../packages/content/weapons/pilot'
import type { LootContents, ProgressEvent } from '../../packages/shared/match/ffa'
import { seededRandom } from '../../packages/shared/match/random'
import { dot, length, minus, unit, vec, type Vec3 } from '../../packages/shared/movement/math'
import type { EventPhase } from './connection'
import { explosionPresets, type ExplosionKind } from './explosion-presets'
import { confirmationKind, impactFeedback, type ConfirmationKind, type Hit } from './impact-feedback'
import { impactSample, impactSamples, type ImpactSample } from './impact-audio'
import { rewardSample, rewardSamples, type RewardSample } from './reward-audio'
import { spaceImpulse } from './atmosphere'
import { dropImpact, renderCinematic, type CinematicSounds } from './cinematic-audio'
import type { PilotWeapon } from '../../packages/content/weapons/pilot'

const cues = ['rifle', 'smg', 'shotgun', 'precision', 'launcher', 'reload', 'footstep', 'footstep-2', 'footstep-3',
  'footstep-4', 'land', 'impact', 'supply', 'orbital-blast', 'orbital-theme'] as const
/** Footsteps rotate through recorded variants so a run never repeats the same step. */
const footsteps = ['footstep', 'footstep-2', 'footstep-3', 'footstep-4'] as const satisfies readonly Cue[]
type Cue = typeof cues[number]
type Tone = readonly [wave: OscillatorType, from: number, to: number, length: number, delay?: number, wobble?: number]
/** A bounty is posted: a low, distant two-note horn the whole arena hears. */
const bountyTones: readonly Tone[] = [['sawtooth', 98, 98, 1.1], ['sawtooth', 147, 147, 1.3, 0.3]]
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
/** Air melee reads. The tech glint is a clean high ping both players can time against. */
const airTones: Record<'tech' | 'open' | 'hang' | 'spike' | 'knockdown', readonly Tone[]> = {
  tech: [['sine', 2480, 2480, 0.07], ['sine', 3720, 3720, 0.05, 0.02]],
  open: [['square', 330, 196, 0.16, 0, 6], ['triangle', 165, 98, 0.2]],
  hang: [['sine', 520, 610, 0.18]],
  spike: [['triangle', 660, 140, 0.18]],
  knockdown: [['sine', 110, 50, 0.22]],
}
/** The parry is the loudest moment in a fight: a struck bell over a deep drop. */
const parryTones: readonly Tone[] = [
  ['sine', 2093, 2093, 0.55, 0, 0.02], ['sine', 3136, 3136, 0.4, 0, 0.02], ['triangle', 1046, 1046, 0.45],
  ['sine', 196, 49, 0.35],
]
/** The dash's body: a quick low thump under the whoosh. */
const dashTones: readonly Tone[] = [['sine', 150, 55, 0.12]]

/** Filtered-noise one-shots: a band sweep from one center to another. */
interface Sweep { from: number; to: number; length: number; q: number; volume: number; attack?: number; kind?: BiquadFilterType }
const sweeps = {
  light: { from: 900, to: 3600, length: 0.13, q: 1.4, volume: 0.36, attack: 0.012 },
  heavy: { from: 380, to: 1900, length: 0.24, q: 1.1, volume: 0.5, attack: 0.02 },
  lunge: { from: 260, to: 2400, length: 0.2, q: 0.9, volume: 0.42, attack: 0.008 },
  whiff: { from: 1500, to: 240, length: 0.28, q: 1.6, volume: 0.24, attack: 0.01 },
  deflection: { from: 600, to: 5200, length: 0.22, q: 3.5, volume: 0.42, attack: 0.004 },
  guard: { from: 3400, to: 2600, length: 0.12, q: 5, volume: 0.16, attack: 0.004 },
  dash: { from: 420, to: 3000, length: 0.22, q: 0.8, volume: 0.42, attack: 0.006 },
  /** A thin bright edge on each swing: the blade cutting air. */
  lightEdge: { from: 2600, to: 6800, length: 0.09, q: 2.2, volume: 0.16, attack: 0.006 },
  heavyEdge: { from: 1800, to: 5600, length: 0.16, q: 2, volume: 0.2, attack: 0.01 },
  /** The heavy's windup: air drawn in, rising toward the strike. */
  charge: { from: 300, to: 2400, length: swordTuning.heavyWindup - swordTuning.heavyCue, q: 1.1, volume: 0.22, attack: 0.25 },
  ready: { from: 700, to: 1600, length: 0.12, q: 1.2, volume: 0.14, attack: 0.02 },
} satisfies Record<string, Sweep>

function noiseSample(context: AudioContext) {
  const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate)
  const samples = buffer.getChannelData(0)
  const random = seededRandom(0x6a657470)
  for (let i = 0; i < samples.length; i++) samples[i] = random() * 2 - 1
  return buffer
}

/** The local jetpack: a filtered noise roar with a low rumble, opened by thrust and choked as fuel runs low. */
interface JetVoice { source: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode }
/** Air rushing past at speed: deep, soft brown noise that opens and swells with velocity, like a fast swing. */
interface RushVoice { source: AudioBufferSourceNode; body: BiquadFilterNode; air: BiquadFilterNode; gain: GainNode; airGain: GainNode }
/** The whole mix sits lower so the guns can hit hard without the limiter flattening them. */
const headroom = 0.7
const rush = { from: 11, full: 42, gain: 0.3 }

/** Brown noise: integrated white noise, deep and smooth with no hiss. */
function brownNoise(context: BaseAudioContext) {
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * 6.1), context.sampleRate)
  const samples = buffer.getChannelData(0)
  const random = seededRandom(0x53776e67)
  let value = 0, peak = 0
  for (let i = 0; i < samples.length; i++) {
    value = (value + (random() * 2 - 1) * 0.02) * 0.998
    samples[i] = value
    peak = Math.max(peak, Math.abs(value))
  }
  for (let i = 0; i < samples.length; i++) samples[i] /= peak
  return buffer
}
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

/** Casts are air and weight, not beeps: a shaped noise gesture over a low body. */
const abilityVoices: Record<Ability, { sweep: Sweep; tones: readonly Tone[] }> = {
  twister: {
    sweep: { from: 600, to: 2600, length: 0.7, q: 2.2, volume: 0.34, attack: 0.1, kind: 'bandpass' },
    tones: [['triangle', 220, 440, 0.5, 0, 9], ['sine', 110, 160, 0.6]],
  },
  wheel: {
    sweep: { from: 200, to: 900, length: 0.4, q: 1.4, volume: 0.3, attack: 0.02 },
    tones: [['sawtooth', 70, 180, 0.45, 0, 16], ['square', 140, 260, 0.3, 0.12]],
  },
  goose: {
    sweep: { from: 900, to: 1800, length: 0.18, q: 3, volume: 0.22, attack: 0.005, kind: 'bandpass' },
    // A honk, twice.
    tones: [['square', 392, 349, 0.16, 0, 6], ['sawtooth', 196, 175, 0.16], ['square', 392, 330, 0.22, 0.2, 6], ['sawtooth', 196, 165, 0.22, 0.2]],
  },
  boombox: {
    sweep: { from: 3000, to: 300, length: 0.4, q: 0.8, volume: 0.38, attack: 0.004, kind: 'lowpass' },
    // A brassy blare: a major chord with a little growl.
    tones: [['square', 262, 247, 0.4, 0, 8], ['square', 330, 311, 0.4, 0, 8], ['sawtooth', 392, 370, 0.4, 0, 8], ['sine', 131, 110, 0.45]],
  },
  meteor: {
    sweep: { from: 4000, to: 260, length: 0.8, q: 0.6, volume: 0.36, attack: 0.14, kind: 'lowpass' },
    tones: [['sine', 160, 45, 0.75], ['triangle', 90, 38, 0.6, 0.1]],
  },
  dodgeball: {
    sweep: { from: 500, to: 2200, length: 0.2, q: 1, volume: 0.26, attack: 0.008 },
    tones: [['triangle', 130, 200, 0.16]],
  },
}

/** How much sub sits under each weapon's report, and how far its distant echo carries. */
const weaponWeight: Record<PilotWeapon, number> = { pistol: 0.35, smg: 0.25, shotgun: 0.9, sniper: 0.8, launcher: 0.7 }

/** Where a sound sits: level and pan, a distance lowpass, and its send into the shared space. */
interface Placement { gain: number; pan: number; cutoff: number; send: number }
const here: Placement = { gain: 1, pan: 0, cutoff: 20000, send: 0.12 }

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
  /** Most of the world: ducked under big moments. */
  private mix?: GainNode
  /** The big moments themselves (explosions, kill confirmations), never ducked. */
  private front?: GainNode
  /** Send into the shared reverb that makes the arena sound large. */
  private space?: GainNode
  private readonly rewards = new Map<RewardSample, AudioBuffer>()
  private chipStreak = { count: 0, at: -Infinity }
  private step = 0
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
  private rushVoice?: RushVoice
  private lastSpeed = 0
  private duckUntil = 0
  private readonly rockets = new Map<string, RocketVoice>()
  private cinematic?: CinematicSounds
  private theme?: AudioBufferSourceNode

  resume() {
    if (!this.context) {
      const context = new AudioContext()
      this.context = context
      this.master = context.createGain()
      this.master.gain.value = this.volume * headroom
      // Glue first so layers sit together, then a hard ceiling.
      const glue = context.createDynamicsCompressor()
      glue.threshold.value = -20
      glue.knee.value = 10
      glue.ratio.value = 2.5
      glue.attack.value = 0.012
      glue.release.value = 0.18
      const limiter = context.createDynamicsCompressor()
      limiter.threshold.value = -6
      limiter.knee.value = 4
      limiter.ratio.value = 20
      limiter.attack.value = 0.002
      limiter.release.value = 0.1
      this.master.connect(glue).connect(limiter).connect(context.destination)
      this.mix = context.createGain()
      this.mix.connect(this.master)
      this.front = context.createGain()
      this.front.connect(this.master)
      this.space = context.createGain()
      const reverb = context.createConvolver()
      reverb.buffer = spaceImpulse(context)
      const reverbTone = context.createBiquadFilter()
      reverbTone.type = 'highpass'
      reverbTone.frequency.value = 110
      const reverbReturn = context.createGain()
      reverbReturn.gain.value = 0.3
      this.space.connect(reverb).connect(reverbTone).connect(reverbReturn).connect(this.master)
      for (const kind of rewardSamples) this.rewards.set(kind, rewardSample(context, kind))
      for (const kind of Object.keys(impactSamples) as ImpactSample[]) {
        this.impactSounds.set(kind, impactSample(context, kind))
      }
      for (const cue of cues) {
        void fetch(import.meta.env.BASE_URL + 'sfx/' + cue + '.ogg').then(response => response.arrayBuffer())
          .then(data => context.decodeAudioData(data)).then(buffer => {
            this.sounds.set(cue, buffer)
            // The barrage's cinematic cuts are built around the recorded blast.
            if (cue === 'orbital-blast') {
              void renderCinematic(context.sampleRate, buffer).then(sounds => { this.cinematic = sounds })
                .catch(error => console.warn('Cinematic audio unavailable', error))
            }
          })
          .catch(error => console.warn('Audio sample unavailable', cue, error))
      }
    }
    void this.context.resume()
  }

  setVolume(value: number) {
    this.volume = value
    if (this.master && this.context) this.master.gain.setTargetAtTime(value * headroom, this.context.currentTime, 0.05)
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
    const { input, release } = this.route(here, 1, this.front)
    voice.gain.connect(input)
    voice.source.onended = () => {
      if (this.confirmationVoice === voice) this.confirmationVoice = undefined
      voice.source.disconnect()
      voice.gain.disconnect()
      release()
    }
    voice.source.start()
    if (kind === 'kill' || kind === 'criticalKill') {
      this.layer('thump', here, 0.32, 0.85, this.front)
      this.duck(0.55, 0.16)
    }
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
    const placement = this.place(point, listener, facing, 60, 0.15)
    if (!placement) return
    this.lastContact = { owner, cue, at }
    const { source, gain } = this.impactVoice(context, cue)
    source.playbackRate.value *= rate
    const { input, release } = this.route(placement, 1)
    gain.connect(input)
    this.contactVoices++
    source.onended = () => {
      this.contactVoices--
      source.disconnect()
      gain.disconnect()
      release()
    }
    source.start()
    // Melee contact gets body: a sub thump, heavier for heavy hits.
    this.layer('thump', placement, cue === 'heavy' ? 0.22 : cue === 'parry' || cue === 'deflection' ? 0.14 : 0.1, rate)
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
        this.shotWeight(event.weapon, point, listener, facing)
        break
      }
      case 'reload':
        this.play('reload', point, listener, facing, 0.23, event.phase === 'start' ? 0.83 : 1)
        break
      case 'melee':
        this.sweep(event.heavy ? sweeps.heavy : sweeps.light, point, listener, facing)
        this.sweep(event.heavy ? sweeps.heavyEdge : sweeps.lightEdge, point, listener, facing)
        break
      case 'lunge':
        this.sweep(sweeps.lunge, point, listener, facing)
        break
      case 'drone': this.playTones(droneTones[event.phase] ?? [], point, listener, facing, 0.3, 60, 0.005); break
      case 'parry':
        this.duckJet()
        this.contactSound('parry', owner, point, listener, facing)
        this.playTones(parryTones, point, listener, facing, 0.42, 80, 0.002)
        break
      case 'action':
        if (event.action === 'strike') this.playTones(heavyMeleeTones, point, listener, facing, 0.2, 80, 0.008)
        else if (event.action === 'pounce') this.playTones(titanTones[event.phase === 'windup' ? 'pounceAim' : 'pounce'], point, listener, facing, 0.4, 80, 0.01)
        else if (event.action === 'roar') this.playTones(titanTones[event.phase === 'windup' ? 'roarWindup' : 'roar'], point, listener, facing, 0.55, 60, 0.02)
        else this.dash(point, listener, facing)
        break
      case 'grab':
        this.playTones(titanTones[event.phase === 'hold' ? 'grab' : event.phase], point, listener, facing, 0.45, 80, 0.01)
        break
      case 'dash': this.dash(point, listener, facing); break
      case 'tether': if (event.phase !== 'release') this.dash(point, listener, facing); break
      case 'launch': this.dash(point, listener, facing); break
      case 'hit':
        if (event.melee) this.contactSound(event.heavy || event.titan ? 'heavy' : 'light', owner, point, listener, facing, event.titan ? 0.78 : 1)
        break
      case 'footstep': {
        const step = footsteps[this.step = (this.step + 1 + Math.floor(Math.random() * 2)) % footsteps.length]
        this.play(step, point, listener, facing, event.heavy ? 0.4 : 0.17, (event.heavy ? 0.62 : 1) * (0.95 + Math.random() * 0.1))
        break
      }
      case 'land': {
        this.play('land', point, listener, facing, 0.3, 0.95 + Math.random() * 0.1)
        const placement = this.place(point, listener, facing, 40, 0.15)
        if (placement) this.layer('thump', placement, 0.16, 0.8)
        break
      }
      case 'area':
        if (!event.authoritative) this.play('impact', point, listener, facing, 0.32)
        break
      case 'death':
        this.play('impact', point, listener, facing, event.mech ? 0.55 : 0.28, event.mech ? 0.73 : 1.3)
        break
      case 'telegraph':
        this.duckJet()
        if (event.attack === 'heavy') {
          this.sweep(sweeps.charge, point, listener, facing)
          this.playTones(heavyMeleeTones, point, listener, facing, 0.12)
        }
        else if (event.attack === 'commit') this.playTones(commitTones, point, listener, facing, 0.3, 65, 0.004)
        else if (event.attack === 'guard') {
          this.playTones(guardTones, point, listener, facing, 0.26, 65, 0.003)
          this.sweep(sweeps.guard, point, listener, facing)
        } else if (event.attack === 'feint') this.playTones(feintTones, point, listener, facing, 0.22, 65, 0.004)
        else if (event.attack === 'whiff') this.sweep(sweeps.whiff, point, listener, facing)
        else if (event.attack in airTones) this.playTones(airTones[event.attack as keyof typeof airTones], point, listener, facing,
          event.attack === 'tech' ? 0.28 : 0.22, 65, 0.003)
        else this.sweep(sweeps.ready, point, listener, facing)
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
    const { ability, cue, point } = event
    if (ability === 'dodgeball' && (cue === 'bounce' || cue === 'impact')) {
      this.playTones(dodgeballBoing, point, listener, facing, cue === 'bounce' ? 0.47 : 0.40, 76)
      return
    }
    if (cue === 'impact') {
      const heavy = ability === 'meteor' || ability === 'goose'
      const placement = this.place(point, listener, facing, heavy ? 120 : 60, 0.1)
      if (!placement) return
      this.layer('thump', placement, heavy ? 0.55 : 0.35, heavy ? 0.6 : 0.8)
      if (heavy) this.layer('report', placement, 0.35, 0.8)
      return
    }
    const voice = abilityVoices[ability]
    this.sweep(voice.sweep, point, listener, facing, 70)
    this.playTones(voice.tones, point, listener, facing, 0.24, 70, 0.02, 900)
  }

  /**
   * Past mid range a shot also sends a dull report that rolls back off the terrain, heard much farther
   * than the shot itself. The close-up punch is in the recordings.
   */
  private shotWeight(weapon: PilotWeapon, point: Vec3, listener: Vec3, facing: Vec3) {
    const context = this.context
    if (!context || context.state !== 'running') return
    const weight = weaponWeight[weapon]
    const far = this.place(point, listener, facing, 80 + weight * 120, 0.03)
    const distance = length(minus(point, listener))
    if (!far || distance < 18) return
    const fade = Math.min(1, (distance - 18) / 20)
    // Sound takes time to cross the arena; the delay sells the distance.
    this.layer('report', { ...far, send: 0.9 }, 0.28 * weight * fade, 0.85 + Math.random() * 0.2, this.mix, Math.min(0.35, distance / 343))
  }

  /** Synth tones, softened: a lowpass takes the edge off square and saw harmonics. */
  private playTones(tones: readonly Tone[], point: Vec3, listener: Vec3, facing: Vec3, volume: number, range = 65, attack = 0.02,
    cutoff = 3200) {
    const context = this.context
    if (!context || context.state !== 'running') return
    const placement = this.place(point, listener, facing, range, range > 100 ? 0.035 : 0.16)
    if (!placement) return
    const { input: pan, release } = this.route(placement, 1, this.mix, cutoff)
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
      gain.gain.exponentialRampToValueAtTime(volume / tones.length, at + attack)
      gain.gain.exponentialRampToValueAtTime(0.0001, at + duration)
      oscillator.connect(gain).connect(pan)
      oscillator.start(at)
      oscillator.stop(at + duration)
      oscillator.onended = () => {
        oscillator.disconnect()
        gain.disconnect()
        if (--remaining === 0) release()
      }
    }
  }

  /** A rocket that met an airborne pilot directly: a deep thunk under a dry crack, for the shooter. */
  airshot() {
    if (!this.context || this.context.state !== 'running') return
    this.layer('airshot', here, 0.38, 1, this.front)
    this.duck(0.7, 0.08)
  }

  private sweep(shape: Sweep, point: Vec3, listener: Vec3, facing: Vec3, range = 60) {
    const context = this.context
    if (!context || context.state !== 'running') return
    const placement = this.place(point, listener, facing, range, 0.15)
    if (!placement) return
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
    gain.gain.exponentialRampToValueAtTime(shape.volume, at + (shape.attack ?? 0.01))
    gain.gain.exponentialRampToValueAtTime(0.0001, at + shape.length)
    const { input, release } = this.route(placement, 1)
    source.connect(filter).connect(gain).connect(input)
    source.start(at, Math.random() * 1.5)
    source.stop(at + shape.length + 0.02)
    source.onended = () => {
      source.disconnect()
      filter.disconnect()
      gain.disconnect()
      release()
    }
  }

  /** A short burst: a rising noise whoosh over a low thump. */
  private dash(point: Vec3, listener: Vec3, facing: Vec3) {
    this.sweep(sweeps.dash, point, listener, facing)
    this.playTones(dashTones, point, listener, facing, 0.3, 60, 0.005)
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
      const gain = context.createGain()
      gain.gain.value = 0.0001
      source.connect(filter).connect(gain)
      gain.connect(this.mix!)
      source.start()
      voice = this.jetVoice = { source, filter, gain }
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
    } else if (this.jetOn) {
      // Cutoff: a fast choke rather than a long fade.
      voice.filter.frequency.setTargetAtTime(300, at, 0.04)
      voice.gain.gain.setTargetAtTime(0.0001, at, 0.04)
    }
    this.jetOn = on
  }

  /**
   * Per frame: wind rushing past the local pilot's ears, silent at run speed and full at flight speed.
   * Deep and soft like a fast swing: slow uneven buffeting, a swell while speeding up, and only a
   * little air on top at the very fastest.
   */
  motion(speed: number) {
    const context = this.context
    if (!context || context.state !== 'running') return
    const at = context.currentTime
    let voice = this.rushVoice
    if (!voice) {
      const source = context.createBufferSource()
      source.buffer = brownNoise(context)
      source.loop = true
      const body = context.createBiquadFilter()
      body.type = 'lowpass'
      body.Q.value = 0.6
      body.frequency.value = 200
      const air = context.createBiquadFilter()
      air.type = 'bandpass'
      air.Q.value = 0.7
      air.frequency.value = 700
      const gain = context.createGain()
      gain.gain.value = 0
      const airGain = context.createGain()
      airGain.gain.value = 0
      source.connect(body).connect(gain)
      source.connect(air).connect(airGain).connect(gain)
      gain.connect(this.mix!)
      source.start()
      voice = this.rushVoice = { source, body, air, gain, airGain }
    }
    const amount = Math.max(0, Math.min(1, (speed - rush.from) / (rush.full - rush.from)))
    const gaining = Math.max(0, Math.min(1, (speed - this.lastSpeed) * 2))
    this.lastSpeed = speed
    // Uneven buffeting from a few slow, unrelated waves.
    const buffet = 1 + 0.22 * (Math.sin(at * 0.9) * 0.5 + Math.sin(at * 1.7 + 1.3) * 0.3 + Math.sin(at * 2.9 + 0.4) * 0.2)
    voice.gain.gain.setTargetAtTime(rush.gain * amount * amount * buffet * (1 + gaining * 0.35), at, 0.18)
    voice.body.frequency.setTargetAtTime(160 + amount * 420 * buffet, at, 0.2)
    voice.air.frequency.setTargetAtTime(500 + amount * 500, at, 0.2)
    voice.airGain.gain.setTargetAtTime(0.35 * amount * amount, at, 0.2)
  }

  /** Stops the jet loop outright, for death, reset and menus. */
  stopJet() {
    const voice = this.jetVoice
    this.jetVoice = undefined
    this.jetOn = false
    if (!voice) return
    voice.source.stop()
    voice.source.disconnect()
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
        source.connect(filter).connect(gain).connect(pan).connect(this.mix!)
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

  /**
   * The first beam of a barrage coming down: the arena drops out to near silence under a sub drop, a reversed
   * boom sucks in toward the beam, and a dead beat of silence lands on the blast. Heard everywhere.
   */
  orbitalDrop(point: Vec3, listener: Vec3, impactIn: number) {
    const context = this.context
    const buffer = this.cinematic?.drop
    if (!context || context.state !== 'running' || !buffer) return
    this.duck(0.08, impactIn + 0.05)
    this.playCinematic(buffer, this.cinematicLevel(point, listener) * 0.8, Math.max(0, dropImpact - impactIn))
  }

  /**
   * A barrage blast: the recorded explosion, across the whole map. The first blast of a barrage also
   * starts the orchestral theme and pulls the arena right down under it; the rest hit under the music.
   */
  orbitalBlast(point: Vec3, listener: Vec3, first: boolean) {
    const blast = this.cinematic?.blast
    const context = this.context
    if (!context || context.state !== 'running' || !blast) return
    this.playCinematic(blast, this.cinematicLevel(point, listener) * (first ? 1 : 0.7))
    const theme = this.sounds.get('orbital-theme')
    if (first && theme) {
      this.theme?.stop()
      this.theme = this.playCinematic(theme, 0.72)
    }
    this.duck(first ? 0.2 : 0.5, first ? 3 : 0.7)
  }

  private playCinematic(buffer: AudioBuffer, level: number, offset = 0) {
    const context = this.context!
    const source = context.createBufferSource()
    source.buffer = buffer
    // The hall is baked in; only a touch goes to the arena's own space.
    const { input, release } = this.route({ ...here, send: 0.06 }, level, this.front)
    source.connect(input)
    source.onended = () => { source.disconnect(); release() }
    source.start(context.currentTime, offset)
    return source
  }

  /** Map-wide moments: full level at the mark, never quieter than half across the arena. */
  private cinematicLevel(point: Vec3, listener: Vec3) {
    return 0.5 + 0.5 / (1 + length(minus(point, listener)) * 0.012)
  }


  /** The Prism breaking: a glassy shatter that sparkles upward for the whole arena. */
  prismBreak(point: Vec3, listener: Vec3, facing: Vec3, own: boolean) {
    const tones: readonly Tone[] = [['sine', 1760, 2640, 0.5], ['triangle', 2217, 3520, 0.42, 0.05],
      ['sine', 2637, 3951, 0.6, 0.1], ['sine', 3520, 5274, 0.5, 0.16], ['triangle', 1319, 1976, 0.8, 0.22]]
    this.playTones(tones, point, listener, facing, own ? 0.55 : 0.4, 400, 0.01, 9000)
    if (own && this.context?.state === 'running') this.layer('ability', here, 0.4, 1.2)
  }

  /** The Prism entering the arena: a falling chime. */
  prismArrival(point: Vec3, listener: Vec3, facing: Vec3) {
    this.playTones([['sine', 2637, 1760, 0.7], ['sine', 1976, 1319, 0.8, 0.12], ['triangle', 1568, 1047, 0.9, 0.24]],
      point, listener, facing, 0.36, 400, 0.02, 8000)
  }

  progression(event: ProgressEvent, listener: Vec3, facing: Vec3) {
    switch (event.type) {
      case 'supplyArrival': this.play('supply', event.position, listener, facing, 0.5); break
      case 'pickup': this.pickup(event.kind, event.kind === 'patch' && event.down); break
      case 'steal': this.pickup('patch'); break
      case 'bounty': this.playTones(bountyTones, event.position, listener, facing, 0.4, 260, 0.12, 700); break
    }
  }

  /** Things landing in the pilot's hands. Patches in quick succession climb slightly, never into a melody. */
  private pickup(kind: LootContents['kind'], down = false) {
    const context = this.context
    if (!context || context.state !== 'running') return
    const jitter = 0.97 + Math.random() * 0.06
    switch (kind) {
      case 'patch': {
        const at = context.currentTime
        const streak = this.chipStreak = { count: at - this.chipStreak.at < 0.6 ? this.chipStreak.count + 1 : 0, at }
        // A down-patch lands an octave-ish low.
        this.layer('chip', here, 0.26, (down ? 0.62 : 1 + Math.min(streak.count, 6) * 0.02) * jitter)
        break
      }
      case 'weapon': this.layer('weapon', here, 0.38, jitter); break
      case 'ability': this.layer('ability', here, 0.26, jitter); break
      default: this.layer('satchel', here, 0.3, (kind === 'armor' ? 0.9 : 1) * jitter)
    }
  }

  explosion(kind: ExplosionKind, point: Vec3, listener: Vec3, facing: Vec3, seed: number) {
    const context = this.context
    if (!context || context.state !== 'running') return
    const { sound, pitch, priority } = explosionPresets[kind]
    const distance = length(minus(point, listener))
    const range = priority >= 6 ? 360 : priority >= 5 ? 140 : 38 + sound * 54
    const placement = this.place(point, listener, facing, range, priority >= 5 ? 0.05 : 0.12)
    if (!placement || this.blastVoices >= 8 + priority * 2) return
    const source = context.createBufferSource()
    source.buffer = this.blastSample ??= explosionSample(context)
    source.playbackRate.value = pitch * (0.93 + (seed % 257) / 256 * 0.14)
    // Blasts fill the space: they send more and keep more of their highs at range.
    const level = sound * (1 - distance / range)
    const blast = { ...placement, send: placement.send * 1.4, cutoff: Math.max(placement.cutoff, 1800) }
    const { input, release } = this.route(blast, level, this.front)
    source.connect(input)
    this.blastVoices++
    source.onended = () => {
      this.blastVoices--
      source.disconnect()
      release()
    }
    source.start()
    const felt = level * placement.gain
    if (felt > 0.12) {
      this.layer('thump', blast, Math.min(0.55, felt), pitch * 0.8, this.front)
      this.duck(Math.max(0.4, 1 - felt), 0.1 + Math.min(0.2, felt * 0.3))
    }
  }

  private play(cue: Cue, point: Vec3, listener: Vec3, facing: Vec3, volume: number, rate = 1) {
    const context = this.context
    const buffer = this.sounds.get(cue)
    if (!context || context.state !== 'running' || !buffer) return
    const placement = this.place(point, listener, facing, 85, 0.15)
    if (!placement) return
    const source = context.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = rate
    const { input, release } = this.route(placement, volume)
    source.connect(input)
    source.onended = () => { source.disconnect(); release() }
    source.start()
  }

  /** A synthesized layer: rewards, sub thumps, distant reports. */
  private layer(kind: RewardSample, placement: Placement, volume: number, rate = 1, bus = this.mix!, delay = 0) {
    const context = this.context
    const buffer = this.rewards.get(kind)
    if (!context || context.state !== 'running' || !buffer || !this.mix) return
    const source = context.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = rate
    const { input, release } = this.route(placement, volume, bus)
    source.connect(input)
    source.onended = () => { source.disconnect(); release() }
    source.start(context.currentTime + delay)
  }

  /**
   * Distance shapes a sound three ways: it gets quieter, loses its highs, and more of what's heard
   * comes from the space rather than the source.
   */
  private place(point: Vec3, listener: Vec3, facing: Vec3, range: number, falloff: number): Placement | undefined {
    const offset = minus(point, listener)
    const distance = length(offset)
    if (distance > range) return
    return {
      gain: 1 / (1 + distance * falloff),
      pan: distance > 1e-3 ? dot(unit(offset), vec(-facing.z, 0, facing.x)) * Math.min(0.95, distance * 0.15) : 0,
      cutoff: Math.max(650, 20000 * Math.exp(-distance / 38)),
      send: 0.12 + 0.55 * Math.min(1, distance / 60),
    }
  }

  /** Builds level → distance lowpass → pan → bus, with a post-pan send into the space. */
  private route(placement: Placement, volume: number, bus = this.mix!, cutoff = 20000) {
    const context = this.context!
    const input = context.createGain()
    input.gain.value = volume * placement.gain
    const filter = context.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = Math.min(cutoff, placement.cutoff)
    filter.Q.value = 0.5
    const pan = context.createStereoPanner()
    pan.pan.value = placement.pan
    const send = context.createGain()
    send.gain.value = placement.send
    input.connect(filter).connect(pan).connect(bus)
    pan.connect(send).connect(this.space!)
    return {
      input, release: () => {
        input.disconnect()
        filter.disconnect()
        pan.disconnect()
        send.disconnect()
      },
    }
  }

  /** Pulls the world down for a beat so a big moment lands. */
  private duck(depth: number, hold: number) {
    const context = this.context
    if (!context || !this.mix) return
    const at = context.currentTime
    const gain = this.mix.gain
    gain.cancelScheduledValues(at)
    gain.setTargetAtTime(Math.min(depth, gain.value), at, 0.008)
    gain.setTargetAtTime(1, at + hold, 0.18)
  }
}
